/* Meteo Parapente — Service Worker v2.2.0
   Estrategias:
   - HTML: network-first → cache fallback → offline.html
   - APIs (open-meteo / nominatim): network-first, sin cache
   - Tiles de mapa: cache-first con límite (200 tiles)
   - Resto (CDNs, fuentes, íconos): cache-first
*/

const CACHE_VERSION = 'v2.1.0';
const STATIC_CACHE  = `meteo-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `meteo-runtime-${CACHE_VERSION}`;
const TILE_CACHE    = `meteo-tiles-${CACHE_VERSION}`;
const MAX_TILES     = 200;

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './offline.html',
  './icono-192.png',
  './icono-512.png',
  'https://cdn.tailwindcss.com',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
  'https://cdn.jsdelivr.net/npm/chart.js',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

// PNG transparente 1x1 como fallback de tiles
const TRANSPARENT_PIXEL = new Uint8Array([
  0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,0x00,0x00,0x00,0x0D,0x49,0x48,0x44,0x52,
  0x00,0x00,0x00,0x01,0x00,0x00,0x00,0x01,0x08,0x06,0x00,0x00,0x00,0x1F,0x15,0xC4,
  0x89,0x00,0x00,0x00,0x0D,0x49,0x44,0x41,0x54,0x78,0x9C,0x63,0x00,0x01,0x00,0x00,
  0x05,0x00,0x01,0x0D,0x0A,0x2D,0xB4,0x00,0x00,0x00,0x00,0x49,0x45,0x4E,0x44,0xAE,
  0x42,0x60,0x82
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(cache => Promise.allSettled(
        PRECACHE_URLS.map(url =>
          cache.add(url).catch(err => console.warn('[SW] precache miss:', url, err.message))
        )
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k.startsWith('meteo-') && ![STATIC_CACHE, RUNTIME_CACHE, TILE_CACHE].includes(k))
            .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!url.protocol.startsWith('http')) return;

  if (isTile(url))  { event.respondWith(tileStrategy(req));    return; }
  if (isApi(url))   { event.respondWith(networkFirst(req, RUNTIME_CACHE)); return; }
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(htmlStrategy(req));
    return;
  }
  event.respondWith(cacheFirst(req, RUNTIME_CACHE));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// ---------- Estrategias ----------
async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res && res.status === 200) cache.put(req, res.clone());
    return res;
  } catch {
    return cached || Response.error();
  }
}

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res && res.status === 200) cache.put(req, res.clone());
    return res;
  } catch {
    const cached = await cache.match(req);
    if (cached) return cached;
    return new Response(JSON.stringify({ error: 'offline' }), {
      status: 503, headers: { 'Content-Type': 'application/json' }
    });
  }
}

async function htmlStrategy(req) {
  try {
    const res = await fetch(req);
    if (res && res.status === 200) {
      const cache = await caches.open(STATIC_CACHE);
      cache.put('./index.html', res.clone());
    }
    return res;
  } catch {
    const cache = await caches.open(STATIC_CACHE);
    return (await cache.match('./index.html'))
        || (await cache.match('./offline.html'))
        || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

async function tileStrategy(req) {
  const cache = await caches.open(TILE_CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res && res.status === 200) {
      const keys = await cache.keys();
      if (keys.length >= MAX_TILES) await cache.delete(keys[0]);
      cache.put(req, res.clone());
    }
    return res;
  } catch {
    return new Response(TRANSPARENT_PIXEL, { headers: { 'Content-Type': 'image/png' } });
  }
}

function isTile(url) {
  const h = url.hostname;
  return h.includes('basemaps.cartocdn.com') ||
         h.includes('tile.openstreetmap.org') ||
         h.includes('server.arcgisonline.com') ||
         h.includes('tile.opentopomap.org');
}
function isApi(url) {
  const h = url.hostname;
  return h.includes('api.open-meteo.com') || h.includes('nominatim.openstreetmap.org');
}
