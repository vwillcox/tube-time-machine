// Keeps map tiles, fonts, terrain and map images on disk between visits (see /sw.js).
// initCache() registers the service worker and asks the browser not to evict the cache under storage pressure.
// cacheStats() / clearCache() report on it or empty it, e.g. from the console: (await import('./js/cache.js')).cacheStats()

export function initCache() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), { scope: new URL('../', import.meta.url).pathname })
    .catch((err) => console.warn('Tile cache unavailable:', err.message));
  navigator.storage?.persist?.().catch(() => {});
}

function ask(msg) {
  const sw = navigator.serviceWorker?.controller;
  if (!sw) return Promise.resolve(null);
  return new Promise((res) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => res(e.data);
    sw.postMessage(msg, [ch.port2]);
    setTimeout(() => res(null), 5000);
  });
}

/** { entries: { 'tt-tiles': n, 'tt-static': n, 'tt-data': n }, usedMB, quotaMB }, or null without a service worker. */
export async function cacheStats() {
  const entries = await ask('stats');
  const est = await navigator.storage?.estimate?.().catch(() => null);
  return entries && { entries, usedMB: est ? Math.round(est.usage / 1e6) : null, quotaMB: est ? Math.round(est.quota / 1e6) : null };
}

export function clearCache() { return ask('clear'); }
