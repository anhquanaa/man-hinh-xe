const SHELL = 'shell-v5', TILES = 'tiles-v1', MAX_TILES = 3000;
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'nav.js', 'data.js', 'manifest.json', 'vendor/leaflet.js', 'vendor/leaflet.css', 'keepawake.mp4', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== SHELL && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trim() {
  const c = await caches.open(TILES), keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname.endsWith('basemaps.cartocdn.com')) {
    // map tiles: network first, fall back to cache (offline / weak signal)
    e.respondWith(fetch(e.request).then(r => {
      if (r.ok || r.type === 'opaque') { const cp = r.clone(); caches.open(TILES).then(c => c.put(e.request, cp)).then(trim); }
      return r;
    }).catch(() => caches.match(e.request)));
    return;
  }
  if (url.origin === location.origin) {
    // app files: network first so updates arrive, cache when offline
    e.respondWith(fetch(e.request).then(r => {
      if (r.ok) { const cp = r.clone(); caches.open(SHELL).then(c => c.put(e.request, cp)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
