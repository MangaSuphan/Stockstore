const ALLOWED_ORIGIN = "https://mangasuphan.github.io";
const IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_IMAGE = 5 * 1024 * 1024;

function corsHeaders(request) {
  const headers = {
    "access-control-allow-headers": "Content-Type, Authorization",
    "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    "vary": "Origin"
  };
  if (request.headers.get("Origin") === ALLOWED_ORIGIN) headers["access-control-allow-origin"] = ALLOWED_ORIGIN;
  return headers;
}

function json(data, status, request) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders(request) }
  });
}

async function saveImage(env, blob) {
  const type = (blob.type || "").split(";")[0].trim().toLowerCase();
  const ext = IMAGE_TYPES[type];
  if (!ext) return { error: "Only JPEG, PNG or WebP images allowed", status: 415 };
  const body = await blob.arrayBuffer();
  if (!body.byteLength || body.byteLength > MAX_IMAGE) return { error: "Image must be between 1 byte and 5 MB", status: 413 };
  const key = "covers/" + crypto.randomUUID() + "." + ext;
  await env["BOOK-IMAGES"].put(key, body, { httpMetadata: { contentType: type } });
  return { key, size: body.byteLength };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(request) });
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/health") return json({ ok: true, service: "Stockstore D1 + R2 API", version: 5 }, 200, request);

    try {
      // รูปปก: อ่านได้โดยไม่ต้องใช้ token (เฉพาะโฟลเดอร์ covers/)
      if (request.method === "GET" && path.startsWith("/images/")) {
        const key = decodeURIComponent(path.slice(8));
        if (!key.startsWith("covers/") || key.includes("..")) return json({ error: "Invalid image key" }, 400, request);
        const object = await env["BOOK-IMAGES"].get(key);
        if (!object) return json({ error: "Image not found" }, 404, request);
        const headers = new Headers();
        object.writeHttpMetadata(headers);
        headers.set("etag", object.httpEtag);
        headers.set("cache-control", "public, max-age=86400");
        headers.set("access-control-allow-origin", "*");
        return new Response(object.body, { headers });
      }

      // ตั้งแต่ตรงนี้ลงไปต้องใช้ token
      if (!env.API_TOKEN || request.headers.get("Authorization") !== "Bearer " + env.API_TOKEN)
        return json({ error: "Unauthorized" }, 401, request);

      // ดึงรูปจาก Shopee ให้แอพนำไปย่อ (เฉพาะโดเมนนี้ และต้องใช้ token)
      if (request.method === "GET" && path === "/proxy") {
        const src = new URL(url.searchParams.get("url") || "https://invalid.invalid");
        if (src.protocol !== "https:" || src.hostname !== "cf.shopee.co.th" || !src.pathname.startsWith("/file/"))
          return json({ error: "URL not allowed" }, 400, request);
        const up = await fetch(src);
        const type = up.headers.get("content-type") || "";
        if (!up.ok || !type.startsWith("image/")) return json({ error: "Shopee " + up.status + " " + type }, 502, request);
        return new Response(up.body, { headers: { "content-type": type, ...corsHeaders(request) } });
      }

      if (request.method === "POST" && path === "/upload") {
        const file = (await request.formData()).get("file");
        if (!file || typeof file === "string") return json({ error: "file required" }, 400, request);
        const r = await saveImage(env, file);
        if (r.error) return json({ error: r.error }, r.status, request);
        return json({ ok: true, key: r.key, url: url.origin + "/images/" + r.key }, 200, request);
      }

      if (request.method === "POST" && path === "/images") {
        const type = request.headers.get("Content-Type") || "";
        const r = await saveImage(env, new Blob([await request.arrayBuffer()], { type }));
        if (r.error) return json({ error: r.error }, r.status, request);
        return json({ ok: true, key: r.key, size: r.size }, 200, request);
      }

      if (request.method === "DELETE" && path.startsWith("/images/")) {
        const key = decodeURIComponent(path.slice(8));
        if (!key || key.includes("..")) return json({ error: "Invalid image key" }, 400, request);
        await env["BOOK-IMAGES"].delete(key);
        return json({ ok: true }, 200, request);
      }

      if (path === "/sales" || path === "/sales/void") {
        await env.DB.prepare("CREATE TABLE IF NOT EXISTS sales(id TEXT PRIMARY KEY, created_at TEXT NOT NULL, data TEXT NOT NULL, voided INTEGER NOT NULL DEFAULT 0)").run();
        if (request.method === "GET") {
          const { results } = await env.DB.prepare("SELECT data, voided FROM sales ORDER BY created_at DESC LIMIT 200").all();
          return json({ sales: results.map((r) => ({ ...JSON.parse(r.data), voided: !!r.voided })) }, 200, request);
        }
        if (request.method === "POST") {
          const b = await request.json();
          const isVoid = path === "/sales/void";
          const row = isVoid ? await env.DB.prepare("SELECT data, voided FROM sales WHERE id=?").bind(String(b.id)).first() : null;
          if (isVoid && !row) return json({ error: "ไม่พบบิล" }, 404, request);
          const bill = isVoid ? JSON.parse(row.data) : b;
          if (!bill.id || !Array.isArray(bill.lines) || !bill.lines.length || bill.lines.length > 40 ||
              bill.lines.some((l) => !l.id || !(Number.isInteger(l.qty) && l.qty > 0)))
            return json({ error: "Invalid bill" }, 400, request);
          const now = new Date();
          // ตัด/คืนสต๊อกเฉพาะเมื่อบิลยังไม่เคยทำรายการนี้ (ส่งซ้ำไม่ตัดซ้ำ)
          const guard = isVoid ? "EXISTS(SELECT 1 FROM sales WHERE id=?5 AND voided=0)" : "NOT EXISTS(SELECT 1 FROM sales WHERE id=?5)";
          const statements = bill.lines.map((l) => env.DB.prepare(
            `UPDATE products SET data=json_set(data,
               '$.qty', COALESCE(json_extract(data,'$.qty'),0) - ?1,
               '$.price', CASE WHEN COALESCE(json_extract(data,'$.price'),0)=0 THEN ?2 ELSE json_extract(data,'$.price') END,
               '$.posRev', COALESCE(json_extract(data,'$.posRev'),0) + 1,
               '$.updatedMs', ?3, '$.updatedAt', ?4), updated_at=?4
             WHERE id=?6 AND ${guard}`
          ).bind(isVoid ? -l.qty : l.qty, Number(l.price) || 0, now.getTime(), now.toISOString(), String(bill.id), String(l.id)));
          statements.push(isVoid
            ? env.DB.prepare("UPDATE sales SET voided=1 WHERE id=?").bind(String(bill.id))
            : env.DB.prepare("INSERT OR IGNORE INTO sales(id,created_at,data) VALUES(?,?,?)").bind(String(bill.id), String(bill.createdAt || now.toISOString()), JSON.stringify(bill)));
          await env.DB.batch(statements);
          return json({ ok: true }, 200, request);
        }
      }

      if (request.method === "GET" && path === "/items") {
        // ให้ D1 เติมลิงก์รูปของรายการเก่า แล้วต่อข้อความ JSON ตรง ๆ เพื่อประหยัด CPU
        const { results } = await env.DB.prepare(
          `SELECT CASE WHEN json_type(data,'$.imageUrl') IS NULL AND json_extract(data,'$.coverPhotoKey') <> ''
             THEN json_set(data,'$.imageUrl', ?1 || json_extract(data,'$.coverPhotoKey'))
             ELSE data END AS d
           FROM products ORDER BY updated_at DESC`
        ).bind(url.origin + "/images/").all();
        return new Response('{"items":[' + results.map((r) => r.d).join(",") + "]}", {
          headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders(request) }
        });
      }

      if (request.method === "POST" && path === "/items") {
        const input = await request.json();
        const items = input && Array.isArray(input.items) ? input.items : [input];
        if (!items.length || items.some((i) => !i || !i.id || !i.sku || !i.title))
          return json({ error: "id, sku, title required" }, 400, request);
        const now = new Date().toISOString();
        for (const i of items) {
          i.id = String(i.id);
          i.updatedAt = i.updatedAt || now;
        }
        // เขียนเฉพาะรายการใหม่ หรือใหม่กว่าบนคลาวด์
        const sql = `INSERT INTO products(id,sku,title,data,updated_at)
          SELECT json_extract(value,'$.id'), json_extract(value,'$.sku'), json_extract(value,'$.title'),
                 value, json_extract(value,'$.updatedAt')
          FROM json_each(?1) WHERE true
          ON CONFLICT(id) DO UPDATE SET
            sku=excluded.sku, title=excluded.title,
            data=json_patch(products.data, CASE WHEN COALESCE(json_extract(excluded.data,'$.posRev'),0) < COALESCE(json_extract(products.data,'$.posRev'),0)
              THEN json_remove(excluded.data,'$.qty','$.price','$.posRev') ELSE excluded.data END), updated_at=excluded.updated_at
          WHERE excluded.updated_at > products.updated_at`;
        let written = 0;
        for (let n = 0; n < items.length; n += 500) {
          const r = await env.DB.prepare(sql).bind(JSON.stringify(items.slice(n, n + 500))).run();
          written += r.meta.changes || 0;
        }
        return json({ ok: true, count: items.length, written }, 200, request);
      }

      if (request.method === "DELETE" && path.startsWith("/items/")) {
        const id = decodeURIComponent(path.slice(7));
        await env.DB.prepare("DELETE FROM products WHERE id=?").bind(id).run();
        return json({ ok: true }, 200, request);
      }

      return json({ error: "Not found" }, 404, request);
    } catch (e) {
      return json({ error: "Server error", detail: String(e) }, 500, request);
    }
  }
};
