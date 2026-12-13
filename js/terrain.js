// Ground height from open terrain tiles (AWS Terrain Tiles, Terrarium encoding),
// plus helpers for stitching raster map tiles into one image for the 3D ground.

const TERRAIN_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const tileCache = new Map();

export function lonLatToTile(lon, lat, z) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  return [x, y];
}
export function tileToLonLat(x, y, z) {
  const n = 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return [lon, lat];
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('tile failed ' + url));
    img.src = url;
  });
}

async function terrainTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!tileCache.has(key)) {
    const url = TERRAIN_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    tileCache.set(key, (async () => {
      let img;
      try { img = await loadImage(url); }
      catch { await new Promise((r) => setTimeout(r, 700)); img = await loadImage(url + '?retry=1'); }
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, 256, 256).data;
    })().catch(() => { tileCache.delete(key); return null; }));
  }
  return tileCache.get(key);
}

function decode(d, px, py) {
  const i = (py * 256 + px) * 4;
  return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
}

/** Ground height (m above sea level) at many points. Returns null entries if unavailable. */
export async function elevations(points, z = 13) {
  const need = new Map();
  const loc = points.map(([lon, lat]) => {
    const [tx, ty] = lonLatToTile(lon, lat, z);
    const x = Math.floor(tx), y = Math.floor(ty);
    const key = `${x}/${y}`;
    if (!need.has(key)) need.set(key, terrainTile(z, x, y));
    return { key, px: Math.min(255, Math.floor((tx - x) * 256)), py: Math.min(255, Math.floor((ty - y) * 256)) };
  });
  const tiles = {};
  await Promise.all([...need.entries()].map(async ([k, p]) => { tiles[k] = await p; }));
  return loc.map(({ key, px, py }) => {
    const d = tiles[key];
    if (!d) return null;
    // small 3x3 average to calm building noise
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = Math.max(0, Math.min(255, px + dx)), y = Math.max(0, Math.min(255, py + dy));
      s += decode(d, x, y); n++;
    }
    return s / n;
  });
}

/** Stitch raster tiles covering a lon/lat box into a canvas. */
export async function stitchTiles(urlTemplate, bbox, z, onProgress) {
  const [x0f, y0f] = lonLatToTile(bbox[0], bbox[3], z);
  const [x1f, y1f] = lonLatToTile(bbox[2], bbox[1], z);
  const x0 = Math.floor(x0f), y0 = Math.floor(y0f), x1 = Math.floor(x1f), y1 = Math.floor(y1f);
  const W = (x1 - x0 + 1) * 256, H = (y1 - y0 + 1) * 256;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e9e4d8';
  ctx.fillRect(0, 0, W, H);
  const jobs = [];
  let done = 0; const total = (x1 - x0 + 1) * (y1 - y0 + 1);
  const subs = ['a', 'b', 'c', 'd'];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const url = urlTemplate.replace('{s}', subs[(x + y) % 4]).replace('{z}', z).replace('{x}', x).replace('{y}', y);
    jobs.push(loadImage(url).then((img) => ctx.drawImage(img, (x - x0) * 256, (y - y0) * 256)).catch(() => {})
      .finally(() => onProgress && onProgress(++done / total)));
  }
  await Promise.all(jobs);
  // exact lon/lat of canvas edges (tile aligned)
  const [west, north] = tileToLonLat(x0, y0, z);
  const [east, south] = tileToLonLat(x1 + 1, y1 + 1, z);
  return { canvas, west, north, east, south, x0, y0, z };
}

/** Render a MapLibre style for an exact lon/lat box into a canvas (for 3D ground textures). */
export async function renderStyleImage(style, bbox, maxPx = 3072) {
  const [x0, y0] = lonLatToTile(bbox[0], bbox[3], 0), [x1, y1] = lonLatToTile(bbox[2], bbox[1], 0);
  const aspect = (x1 - x0) / (y1 - y0);
  const W = aspect >= 1 ? maxPx : Math.round(maxPx * aspect), H = aspect >= 1 ? Math.round(maxPx / aspect) : maxPx;
  const div = document.createElement('div');
  div.style.cssText = `position:fixed;left:-${W + 100}px;top:0;width:${W}px;height:${H}px;pointer-events:none`;
  document.body.appendChild(div);
  const m = new maplibregl.Map({
    container: div, style, bounds: [[bbox[0], bbox[1]], [bbox[2], bbox[3]]], fitBoundsOptions: { padding: 0 },
    interactive: false, attributionControl: false, preserveDrawingBuffer: true, pixelRatio: 1, fadeDuration: 0,
  });
  await new Promise((res) => m.once('load', res));
  const t0 = performance.now();
  while (!m.loaded() && performance.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 150));
  await new Promise((res) => { m.once('render', res); m.triggerRepaint(); });
  const b = m.getBounds();
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.getContext('2d').drawImage(m.getCanvas(), 0, 0, W, H);
  m.remove(); div.remove();
  return { canvas, west: b.getWest(), east: b.getEast(), north: b.getNorth(), south: b.getSouth() };
}
