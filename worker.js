/**
 * MangaSuphan Stockstore Cloudflare Worker + D1 + R2 API
 * v2 — รองรับ batch items, /upload, และรูปอ่านได้โดยไม่ต้องใส่ token ใน <img>
 *
 * ต้องตั้งค่า:
 * - Worker secret: API_TOKEN
 * - D1 binding: DB
 * - R2 binding: BOOK-IMAGES
 */

const ALLOWED_ORIGIN = "https://mangasuphan.github.io";

function corsHeaders(request) {
  const origin = request.headers.get("Origin");
  const headers = {
    "access-control-allow-headers": "Content-Type, Authorization",
    "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    "vary": "Origin"
  };
  if (origin === ALLOWED_ORIGIN || !origin) {
    headers["access-control-allow-origin"] = origin || ALLOWED_ORIGIN;
  }
  return headers;
}

function json(data, status = 200, request = null) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    ...(request ? corsHeaders(request) : {})
  };
  return new Response(JSON.stringify(data), { status, headers });
}

function getPublicBase(request) {
  const url = new URL(request.url);
  return `\( {url.protocol}// \){url.host}`;
}

function requireAuth(request, env) {
  if (!env.API_TOKEN) return { ok: false, res: json({ error: "API_TOKEN not configured" }, 500, request) };
  const auth = request.headers.get("Authorization") || "";
  if (auth !== "Bearer " + env.API_TOKEN) {
    return { ok: false, res: json({ error: "Unauthorized" }, 401, request) };
  }
  return { ok: true };
}

async function saveOneItem(env, item) {
  if (!item || !item.id || !item.sku || !item.title) {
    return { ok: false, error: "id, sku, title required" };
  }
  const updatedAt = item.updatedAt || new Date().toISOString();
  item.updatedAt = updatedAt;
  await env.DB.prepare(
    `INSERT INTO products(id, sku, title, data, updated_at)
     VALUES(?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       sku = excluded.sku,
       title = excluded.title,
       data = excluded.data,
       updated_at = excluded.updated_at`
  ).bind(
    String(item.id),
    String(item.sku),
    String(item.title),
    JSON.stringify(item),
    updatedAt
  ).run();
  return { ok: true, item };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // ---------- Public routes (ไม่ต้อง token) ----------
    if (path === "/health") {
      return json({ ok: true, service: "Stockstore D1 + R2 API", version: 2 }, 200, request);
    }

    // รูปต้องอ่านได้โดยไม่ใส่ token เพื่อใช้ใน <img src="...">
    if (request.method === "GET" && path.startsWith("/images/")) {
      if (!env["BOOK-IMAGES"]) return json({ error: "R2 binding BOOK-IMAGES missing" }, 500, request);
      const key = decodeURIComponent(path.slice(8));
      if (!key || key.includes("..")) return json({ error: "Invalid image key" }, 400, request);

      const object = await env["BOOK-IMAGES"].get(key);
      if (!object) return json({ error: "Image not found" }, 404, request);

      const headers = new Headers();
      object.writeHttpMetadata(headers);
      headers.set("etag", object.httpEtag);
      headers.set("cache-control", "public, max-age=86400");
      headers.set("access-control-allow-origin", "*");
      return new Response(object.body, { headers });
    }

    // ---------- Protected routes (ต้องมี token) ----------
    const auth = requireAuth(request, env);
    if (!auth.ok) return auth.res;

    if (!env["BOOK-IMAGES"]) return json({ error: "R2 binding BOOK-IMAGES missing" }, 500, request);
    if (!env.DB) return json({ error: "D1 binding DB missing" }, 500, request);

    // --- อัปโหลดรูปแบบเดิม: POST /images (raw body) ---
    if (request.method === "POST" && path === "/images") {
      const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
      if (!["image/jpeg", "image/png", "image/webp"].includes(type)) {
        return json({ error: "Only JPEG, PNG or WebP images allowed" }, 415, request);
      }
      const body = await request.arrayBuffer();
      if (!body.byteLength || body.byteLength > 5 * 1024 * 1024) {
        return json({ error: "Image must be between 1 byte and 5 MB" }, 413, request);
      }
      const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
      const key = "covers/" + crypto.randomUUID() + "." + ext;
      await env["BOOK-IMAGES"].put(key, body, {
        httpMetadata: { contentType: type, cacheControl: "public, max-age=86400" }
      });
      const publicUrl = `\( {getPublicBase(request)}/images/ \){key}`;
      return json({ ok: true, key, url: publicUrl, size: body.byteLength }, 200, request);
    }

    // --- อัปโหลดรูปแบบที่แอปเรียก: POST /upload (FormData) ---
    if (request.method === "POST" && path === "/upload") {
      try {
        const form = await request.formData();
        const file = form.get("file");
        if (!file || typeof file.arrayBuffer !== "function") {
          return json({ error: "Missing file field" }, 400, request);
        }
        const type = (file.type || "image/jpeg").split(";")[0].trim().toLowerCase();
        if (!["image/jpeg", "image/png", "image/webp"].includes(type)) {
          return json({ error: "Only JPEG, PNG or WebP images allowed" }, 415, request);
        }
        const body = await file.arrayBuffer();
        if (!body.byteLength || body.byteLength > 5 * 1024 * 1024) {
          return json({ error: "Image must be between 1 byte and 5 MB" }, 413, request);
        }
        const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
        const key = "covers/" + crypto.randomUUID() + "." + ext;
        await env["BOOK-IMAGES"].put(key, body, {
          httpMetadata: { contentType: type, cacheControl: "public, max-age=86400" }
        });
        const publicUrl = `\( {getPublicBase(request)}/images/ \){key}`;
        return json({ ok: true, key, url: publicUrl, size: body.byteLength }, 200, request);
      } catch (e) {
        return json({ error: "Upload failed", detail: String(e) }, 500, request);
      }
    }

    // --- ลบรูป ---
    if (request.method === "DELETE" && path.startsWith("/images/")) {
      const key = decodeURIComponent(path.slice(8));
      if (!key || key.includes("..")) return json({ error: "Invalid image key" }, 400, request);
      await env["BOOK-IMAGES"].delete(key);
      return json({ ok: true }, 200, request);
    }

    // --- รายการสินค้า ---
    try {
      if (request.method === "GET" && path === "/items") {
        const { results } = await env.DB.prepare(
          "SELECT data FROM products ORDER BY updated_at DESC"
        ).all();
        return json({ items: results.map(r => JSON.parse(r.data)) }, 200, request);
      }

      // POST /items → รับได้ทั้งรายการเดียว และทั้งก้อน { items: [...] }
      if (request.method === "POST" && path === "/items") {
        const body = await request.json();

        if (body && Array.isArray(body.items)) {
          let saved = 0;
          const errors = [];
          for (const it of body.items) {
            const result = await saveOneItem(env, it);
            if (result.ok) saved++;
            else errors.push({ id: it && it.id, error: result.error });
          }
          return json({
            ok: true,
            saved,
            total: body.items.length,
            errors: errors.length ? errors : undefined
          }, 200, request);
        }

        const result = await saveOneItem(env, body);
        if (!result.ok) return json({ error: result.error }, 400, request);
        return json({ ok: true, item: result.item }, 200, request);
      }

      if (request.method === "DELETE" && path.startsWith("/items/")) {
        const id = decodeURIComponent(path.slice(7));
        await env.DB.prepare("DELETE FROM products WHERE id = ?").bind(id).run();
        return json({ ok: true }, 200, request);
      }

      return json({ error: "Not found" }, 404, request);
    } catch (e) {
      return json({ error: "Server error", detail: String(e) }, 500, request);
    }
  }
};