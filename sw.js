// Borderline service worker: makes the game work offline after the first visit.
// Strategy: serve from cache immediately, refresh the cache from the network in the background,
// so a new deploy reaches players on their next visit. Bump CACHE when the file list changes.
const CACHE = 'borderline-v2';
const FILES = [
  './',
  'index.html',
  'style.css',
  'game.js',
  'theme-init.js',
  'manifest.webmanifest',
  'favicon.svg',
  'data/countries-110m.json',
  'vendor/topojson-client.min.js',
  'vendor/fonts/fraunces-latin-600-normal.woff2',
  'vendor/fonts/fraunces-latin-700-normal.woff2',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('borderline-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(req, { ignoreSearch: true }).then((cached) => {
        const fresh = fetch(req)
          .then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; })
          .catch(() => cached);
        return cached || fresh;
      })
    )
  );
});
