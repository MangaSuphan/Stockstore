const CACHE_NAME = 'mangasuphan-stock-v7';
const SCANNER = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
const APP_FILES = ['./', './index.html', SCANNER];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.allSettled(APP_FILES.map(url => cache.add(url)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // ลบเฉพาะแคชเก่าของ Stockstore ไม่แตะของแอพอื่น (เช่น POS)
    await Promise.all(keys.filter(k => k.startsWith('mangasuphan-stock-') && k !== CACHE_NAME).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // ข้อมูลจาก API และรูปต่างโดเมน ไม่เก็บแคช ให้วิ่งไปเซิร์ฟเวอร์ทุกครั้ง
  if (url.origin !== self.location.origin && req.url !== SCANNER) return;

  const base = new URL('./', self.location.href).pathname;
  const isPage = url.origin === self.location.origin && (url.pathname === base || url.pathname === base + 'index.html');

  if (isPage) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req, { cache: 'no-cache' });
        if (fresh.ok) (await caches.open(CACHE_NAME)).put('./index.html', fresh.clone());
        return fresh;
      } catch (e) {
        const cached = await caches.match('./index.html', { ignoreSearch: true });
        if (cached) return cached;
        throw e;
      }
    })());
    return;
  }

  if (req.mode === 'navigate') return;

  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    const fresh = await fetch(req);
    if (fresh && (fresh.ok || fresh.type === 'opaque')) (await caches.open(CACHE_NAME)).put(req, fresh.clone());
    return fresh;
  })());
});
