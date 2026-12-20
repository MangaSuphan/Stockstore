/**
 * MangaSuphan Stockstore Cloudflare Worker + D1 + R2 API
 * Set Worker secret API_TOKEN and bind D1 database as DB.
 */
function json(data, status=200) {
  return new Response(JSON.stringify(data), {status, headers:{
    "content-type":"application/json; charset=utf-8",
    "access-control-allow-origin":"*",
    "access-control-allow-headers":"Content-Type, Authorization",
    "access-control-allow-methods":"GET, POST, DELETE, OPTIONS"
  }});
}
export default {
 async fetch(request, env) {
   if (request.method==="OPTIONS") return new Response(null,{headers:{
     "access-control-allow-origin":"*","access-control-allow-headers":"Content-Type, Authorization",
     "access-control-allow-methods":"GET, POST, DELETE, OPTIONS"
   }});
   const url=new URL(request.url);
   if (url.pathname==="/health") return json({ok:true,service:"Stockstore D1 + R2 API"});
   if (!env.API_TOKEN || request.headers.get("Authorization") !== "Bearer "+env.API_TOKEN) return json({error:"Unauthorized"},401);
   if (!env["BOOK-IMAGES"]) return json({error:"R2 binding BOOK-IMAGES missing"},500);
   if (request.method==="POST" && url.pathname==="/images") {
     const type=(request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
     if (!["image/jpeg","image/png","image/webp"].includes(type)) return json({error:"Only JPEG, PNG or WebP images allowed"},415);
     const body=await request.arrayBuffer();
     if (!body.byteLength || body.byteLength>5*1024*1024) return json({error:"Image must be between 1 byte and 5 MB"},413);
     const ext=type==="image/png"?"png":type==="image/webp"?"webp":"jpg";
     const key="covers/"+crypto.randomUUID()+"."+ext;
     await env["BOOK-IMAGES"].put(key,body,{httpMetadata:{contentType:type,cacheControl:"private, max-age=3600"}});
     return json({ok:true,key,size:body.byteLength});
   }
   if (request.method==="GET" && url.pathname.startsWith("/images/")) {
     const key=decodeURIComponent(url.pathname.slice(8));
     if (!key || key.includes("..")) return json({error:"Invalid image key"},400);
     const object=await env["BOOK-IMAGES"].get(key);
     if (!object) return json({error:"Image not found"},404);
     const headers=new Headers();
     object.writeHttpMetadata(headers);
     headers.set("etag",object.httpEtag);
     headers.set("cache-control","private, max-age=3600");
     headers.set("access-control-allow-origin","*");
     return new Response(object.body,{headers});
   }
   if (request.method==="DELETE" && url.pathname.startsWith("/images/")) {
     const key=decodeURIComponent(url.pathname.slice(8));
     if (!key || key.includes("..")) return json({error:"Invalid image key"},400);
     await env["BOOK-IMAGES"].delete(key);
     return json({ok:true});
   }
   try {
     if (request.method==="GET" && url.pathname==="/items") {
       const {results}=await env.DB.prepare("SELECT data FROM products ORDER BY updated_at DESC").all();
       return json({items:results.map(r=>JSON.parse(r.data))});
     }
     if (request.method==="POST" && url.pathname==="/items") {
       const item=await request.json();
       if (!item || !item.id || !item.sku || !item.title) return json({error:"id, sku, title required"},400);
       const updatedAt=item.updatedAt || new Date().toISOString();
       item.updatedAt=updatedAt;
       await env.DB.prepare("INSERT INTO products(id,sku,title,data,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET sku=excluded.sku,title=excluded.title,data=excluded.data,updated_at=excluded.updated_at")
         .bind(String(item.id),String(item.sku),String(item.title),JSON.stringify(item),updatedAt).run();
       return json({ok:true,item});
     }
     if (request.method==="DELETE" && url.pathname.startsWith("/items/")) {
       const id=decodeURIComponent(url.pathname.slice(7));
       await env.DB.prepare("DELETE FROM products WHERE id=?").bind(id).run();
       return json({ok:true});
     }
     return json({error:"Not found"},404);
   } catch(e) { return json({error:"Server error",detail:String(e)},500); }
 }
};
