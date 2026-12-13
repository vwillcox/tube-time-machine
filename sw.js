// Tube Time Machine service worker: keeps map tiles, fonts, terrain heights and the historic map images in the
// browser's Cache Storage, so places you've been load from disk next time and flying around gets smoother with use.
//
// What it never touches:
// - the live TfL feed (api.tfl.gov.uk): always fresh
// - the app's own code and pages (HTML, JS, CSS): always from the server, so a new version never mixes with an old one
// - anything that isn't a plain GET
const VERSION = 1;
const TILES = `tt-tiles-v${VERSION}`;     // immutable things from other servers: map tiles, glyphs, sprites, terrain, fonts, libraries
const STATIC = `tt-static-v${VERSION}`;   // our own big files (map scans, overlays, images) and other servers' style files
const DATA = `tt-data-v${VERSION}`;       // our own data files: fresh when online, cached copy when offline
const MAX_TILES = 12000;                  // entries; the oldest go first (roughly 0.5-1 GB at most)
const MAX_STATIC = 1500;

// cache-first: these URLs never change their content
const IMMUTABLE = [
  /^https:\/\/tiles\.openfreemap\.org\/(planet\/[^/]+\/|fonts\/|sprites\/)/,   // versioned tiles, glyphs, sprites
  /^https:\/\/api\.maptiler\.com\/tiles\//,                                     // NLS historic OS maps
  /^https:\/\/s3\.amazonaws\.com\/elevation-tiles-prod\//,                       // terrain heights for 3D
  /^https:\/\/fonts\.gstatic\.com\//,
  /^https:\/\/(unpkg\.com|cdn\.jsdelivr\.net)\/[^/]+@\d/,                       // version-pinned libraries
];
// stale-while-revalidate: shown at once from cache, refreshed in the background
const REVALIDATE = [
  /^https:\/\/tiles\.openfreemap\.org\//,                                       // styles, TileJSON
  /^https:\/\/api\.maptiler\.com\//,
  /^https:\/\/fonts\.googleapis\.com\//,
];
const NEVER = [/^https:\/\/api\.tfl\.gov\.uk\//, /^https:\/\/api-portal\.tfl\.gov\.uk\//];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const keep = new Set([TILES, STATIC, DATA]);
  for (const k of await caches.keys()) if (k.startsWith('tt-') && !keep.has(k)) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = req.url;
  if (NEVER.some((r) => r.test(url))) return;
  const u = new URL(url);
  if (u.origin === self.location.origin) {
    if (/^\/(maps|img)\//.test(u.pathname)) return e.respondWith(revalidate(req, STATIC, MAX_STATIC, e));
    if (/^\/data\/.+\.json$/.test(u.pathname)) return e.respondWith(networkFirst(req, DATA));
    return;                                                   // code and pages: straight to the server
  }
  if (IMMUTABLE.some((r) => r.test(url))) return e.respondWith(cacheFirst(req, TILES, MAX_TILES, e));
  if (REVALIDATE.some((r) => r.test(url))) return e.respondWith(revalidate(req, STATIC, MAX_STATIC, e));
});

// only keep complete, readable answers (an opaque or failed response would take quota and break things later)
const keepable = (res) => res && res.ok && res.status === 200 && res.type !== 'opaque';

async function cacheFirst(req, name, max, e) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (keepable(res)) e.waitUntil(cache.put(req, res.clone()).then(() => trim(name, max)).catch(() => {}));
  return res;
}

async function revalidate(req, name, max, e) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const fresh = fetch(req).then((res) => {
    if (keepable(res)) return cache.put(req, res.clone()).then(() => trim(name, max)).catch(() => {}).then(() => res);
    return res;
  });
  if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
  return fresh;
}

async function networkFirst(req, name) {
  const cache = await caches.open(name);
  try {
    const res = await fetch(req);
    if (keepable(res)) cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw err;
  }
}

// keep each cache under its cap, dropping the oldest entries; checked every so often rather than on every put
const puts = {};
async function trim(name, max) {
  puts[name] = (puts[name] || 0) + 1;
  if (puts[name] % 100) return;
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

// the page can ask how big the caches are, or clear them
self.addEventListener('message', (e) => {
  const port = e.ports && e.ports[0];
  if (!port) return;
  (async () => {
    if (e.data === 'clear') { for (const k of await caches.keys()) if (k.startsWith('tt-')) await caches.delete(k); }
    const out = {};
    for (const k of [TILES, STATIC, DATA]) out[k.replace(/-v\d+$/, '')] = (await (await caches.open(k)).keys()).length;
    port.postMessage(out);
  })().catch((err) => port.postMessage({ error: String(err) }));
});
