/* House Rips service worker: network-first for our own files so new code always wins,
   cache only as an offline fallback. Cross-origin (the database) is never touched. */
const CACHE = 'houserips-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => k.startsWith('houserips-') && k !== CACHE).map(k => caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    try { const r = await fetch(e.request); if (r && r.ok) { const c = await caches.open(CACHE); c.put(e.request, r.clone()); } return r; }
    catch (_) { const m = await caches.match(e.request); return m || Response.error(); }
  })());
});
