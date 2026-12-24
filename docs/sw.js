// Keeps the last loaded version of the page available without internet. Handles only the page itself, no user data.
const CACHE = 'nexus-3af24626fce2';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.add(new Request('./', { cache: 'reload' })))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('nexus-') && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try { const r = await fetch(e.request, { signal: AbortSignal.timeout(6000) }); if (r.ok) await c.put('./', r.clone()); return r; } catch { return await c.match('./') ?? Response.error(); }
  })());
});
