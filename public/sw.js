const VERSION = 'manjian-v5';
const SHELL = ['/', '/index.html', '/app.css', '/app.js', '/icon.svg', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest'];
self.addEventListener('install', event => { event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => !k.startsWith(VERSION)).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || event.request.method !== 'GET' || url.pathname === '/health') return;
  if (url.pathname === '/api/image') {
    event.respondWith(caches.open(VERSION + '-images').then(async cache => {
      const stored = await cache.match(event.request);
      if (stored) return stored;
      const response = await fetch(event.request);
      if (response.ok) {
        await cache.put(event.request, response.clone());
        const keys = await cache.keys();
        if (keys.length > 240) await cache.delete(keys[0]);
      }
      return response;
    }));
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(caches.open(VERSION + '-api').then(async cache => {
      try {
        const response = await fetch(event.request);
        if (response.ok) await cache.put(event.request, response.clone());
        return response;
      } catch {
        const stored = await cache.match(event.request);
        if (stored) return stored;
        return new Response(JSON.stringify({ error: '当前离线，这条内容还没有缓存', code: 'OFFLINE' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      }
    }));
    return;
  }
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok && SHELL.includes(url.pathname)) {
      const copy = response.clone();
      event.waitUntil(caches.open(VERSION).then(cache => cache.put(event.request, copy)));
    }
    return response;
  }).catch(async () => {
    const cached = await caches.match(event.request);
    if (cached) return cached;
    if (event.request.mode === 'navigate') return caches.match('/index.html');
    return Response.error();
  }));
});
