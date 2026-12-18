/**
 * MangaSuphan Stockstore Cloudflare Worker + D1 API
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
   if (url.pathname==="/health") return json({ok:true,service:"Stockstore D1 API"});
   if (!env.API_TOKEN || request.headers.get("Authorization") !== "Bearer "+env.API_TOKEN) return json({error:"Unauthorized"},401);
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
