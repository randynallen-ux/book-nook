// Book Nook service worker: offline shell, push notifications.
const CACHE = 'booknook-v18';
const SHELL = [
  './', './index.html', './css/app.css', './css/intro.css', './css/coloring.css', './manifest.webmanifest',
  './js/app.js', './js/books.js', './js/data.js', './js/scanner.js', './js/push.js', './js/intro.js', './js/intro-audio.js', './js/narration.js', './js/climb.js', './js/coloring.js', './js/coloring-convert.js', './js/coloring-worker.js',
  './art/chest.webp', './art/chest-open.webp', './art/mount.webp', './art/purse.webp', './art/loot.webp', './art/maze.webp',
  './art/stranger1.webp', './art/stranger2.webp', './art/stranger3.webp', './art/stranger4.webp', './art/stranger5.webp', './art/stranger6.webp', './js/config.js',
  './coloring/pack/stranger/thumb.webp', './coloring/pack/chest/thumb.webp', './coloring/pack/mount/thumb.webp', './coloring/pack/maze/thumb.webp', './coloring/pack/bowl/thumb.webp', './coloring/pack/castle/thumb.webp', './coloring/pack/market/thumb.webp', './coloring/pack/daggers/thumb.webp', './coloring/pack/rooftop/thumb.webp', './coloring/pack/crown/thumb.webp', './coloring/pack/nook/thumb.webp',
  './icons/icon-192.png', './icons/badge-96.png',
  './fonts/cinzel.woff2', './fonts/cormorant.woff2', './fonts/cormorant-italic.woff2', './fonts/alegreya.woff2', './fonts/alegreya-italic.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Network first for our own files (so updates show up right away), cache as fallback offline.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      // no-cache = always check GitHub for a newer copy (a cheap 304 when unchanged),
      // so app updates show up on the next open instead of up to 10 minutes later.
      const fresh = req.mode === 'navigate'
        ? new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })
        : new Request(req, { cache: 'no-cache' });
      const res = await fetch(fresh);
      if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    } catch {
      return (await caches.match(req, { ignoreSearch: true })) || (await caches.match('./index.html'));
    }
  })());
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'Book Nook', body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Book Nook', {
    body: d.body || '',
    icon: './icons/icon-192.png',
    badge: './icons/badge-96.png',
    tag: d.tag || undefined,
    data: { tab: d.tab || '' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const tab = e.notification.data?.tab || '';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === location.origin) {
        await w.focus();
        w.postMessage({ tab });
        return;
      }
    }
    await self.clients.openWindow(`./${tab ? '#' + tab : ''}`);
  })());
});
