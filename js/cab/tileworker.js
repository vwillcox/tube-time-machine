// Worker for the cab ride's world (js/cab/tiles.js): fetches and decodes OpenFreeMap vector tiles and Terrarium
// terrain tiles off the main thread, keeps only what lies along the ride, and hands it back in the ride's own
// metres (Depth3D's x/z: x east, z south, from the area's centre).
//
// Messages in:  { id, op: 'init', lon0, lat0, KX, KY, corridor: Float32Array (x, z pairs), width, cell }
//               { id, op: 'mvt', url, z, x, y }      { id, op: 'dem', url, z, x, y }
// Messages out: { id, ok, data } or { id, ok: false, error }
import { decodeTile, ringArea } from './mvt.js';

let G = null;   // { lon0, lat0, KX, KY, cells: Set, cell }

const LAYERS = new Set(['transportation', 'building', 'landcover', 'landuse', 'park', 'water']);

function tileLL(tx, ty, z, px, py, ext) {
  const n = 2 ** z, X = tx + px / ext, Y = ty + py / ext;
  return [(X / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / n))) * 180) / Math.PI];
}

// --------------------------------------------------------------------------- clipping to the tile's own square
function clipRing(r, e) {                 // Sutherland–Hodgman against [0, e]²; r: flat [x, y, …] closed or not
  let pts = [];
  for (let i = 0; i + 1 < r.length; i += 2) pts.push([r[i], r[i + 1]]);
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  const edges = [[(p) => p[0] >= 0, (a, b) => { const t = (0 - a[0]) / (b[0] - a[0]); return [0, a[1] + (b[1] - a[1]) * t]; }],
    [(p) => p[0] <= e, (a, b) => { const t = (e - a[0]) / (b[0] - a[0]); return [e, a[1] + (b[1] - a[1]) * t]; }],
    [(p) => p[1] >= 0, (a, b) => { const t = (0 - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, 0]; }],
    [(p) => p[1] <= e, (a, b) => { const t = (e - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, e]; }]];
  for (const [inside, cut] of edges) {
    if (!pts.length) break;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], ia = inside(a), ib = inside(b);
      if (ib) { if (!ia) out.push(cut(a, b)); out.push(b); } else if (ia) out.push(cut(a, b));
    }
    pts = out;
  }
  return pts.length >= 3 ? pts.flat() : null;
}
function clipLine(l, e) {                 // Liang–Barsky per segment; returns pieces [[x, y, …], …]
  const out = [];
  let cur = null;
  for (let i = 0; i + 3 < l.length; i += 2) {
    let x0 = l[i], y0 = l[i + 1], x1 = l[i + 2], y1 = l[i + 3], t0 = 0, t1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    const p = [-dx, dx, -dy, dy], q = [x0, e - x0, y0, e - y0];
    let ok = true;
    for (let k = 0; k < 4 && ok; k++) {
      if (p[k] === 0) { if (q[k] < 0) ok = false; }
      else { const t = q[k] / p[k]; if (p[k] < 0) { if (t > t1) ok = false; else if (t > t0) t0 = t; } else { if (t < t0) ok = false; else if (t < t1) t1 = t; } }
    }
    if (!ok) { cur = null; continue; }
    const ax = x0 + dx * t0, ay = y0 + dy * t0, bx = x0 + dx * t1, by = y0 + dy * t1;
    if (!cur || t0 > 0) { cur = [ax, ay]; out.push(cur); }
    cur.push(bx, by);
    if (t1 < 1) cur = null;
  }
  return out.filter((c) => c.length >= 4);
}

// --------------------------------------------------------------------------- tile → the ride's metres
function toXZ(flat, tx, ty, z, ext) {
  const out = new Float32Array(flat.length);
  for (let i = 0; i < flat.length; i += 2) {
    const [lon, lat] = tileLL(tx, ty, z, flat[i], flat[i + 1], ext);
    out[i] = (lon - G.lon0) * G.KX; out[i + 1] = -(lat - G.lat0) * G.KY;
  }
  return out;
}
const cellOf = (x, z) => Math.floor(x / G.cell) * 100003 + Math.floor(z / G.cell);
/** Does a feature (its points, in metres) come near the ride? Any point in a marked cell, or (a big polygon round
 *  the line) any marked cell inside its box. */
function near(xz, poly) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < xz.length; i += 2) {
    if (G.cells.has(cellOf(xz[i], xz[i + 1]))) return true;
    x0 = Math.min(x0, xz[i]); x1 = Math.max(x1, xz[i]); z0 = Math.min(z0, xz[i + 1]); z1 = Math.max(z1, xz[i + 1]);
  }
  if (!poly) {
    // a long straight piece can cross the corridor between two far points: test along it
    for (let i = 0; i + 3 < xz.length; i += 2) {
      const L = Math.hypot(xz[i + 2] - xz[i], xz[i + 3] - xz[i + 1]), n = Math.floor(L / (G.cell * 0.7));
      for (let k = 1; k <= n; k++) { const t = k / (n + 1); if (G.cells.has(cellOf(xz[i] + (xz[i + 2] - xz[i]) * t, xz[i + 1] + (xz[i + 3] - xz[i + 1]) * t))) return true; }
    }
    return false;
  }
  const c = G.cell;
  if ((x1 - x0) * (z1 - z0) / (c * c) > 4000) return true;   // huge (a park, the river): keep it
  for (let x = Math.floor(x0 / c); x <= Math.floor(x1 / c); x++) for (let z = Math.floor(z0 / c); z <= Math.floor(z1 / c); z++) if (G.cells.has(x * 100003 + z)) return true;
  return false;
}

async function mvt({ url, z, x, y }) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('tile ' + res.status);
  const L = decodeTile(new Uint8Array(await res.arrayBuffer()), LAYERS);
  const out = { tracks: [], roads: [], platforms: [], buildings: [], land: [], water: [] };
  const lines = (f, ext, push) => { for (const g of f.geom) for (const piece of clipLine(g, ext)) { const xz = toXZ(piece, x, y, z, ext); if (near(xz, false)) push(xz); } };
  const polys = (f, ext, push) => {
    for (const g of f.geom) {
      if (ringArea(g) <= 0) continue;                      // holes (courtyards) left out
      const r = clipRing(g, ext);
      if (!r) continue;
      const xz = toXZ(r, x, y, z, ext);
      if (near(xz, true)) push(xz);
    }
  };
  const T = L.transportation;
  if (T) for (const f of T.features) {
    const p = f.props, cls = p.class;
    if (cls === 'rail' || cls === 'transit') {
      if (f.type === 2) lines(f, T.extent, (xz) => out.tracks.push({ xz, cls, sub: p.subclass || '', brunnel: p.brunnel || '', layer: p.layer || 0, service: p.service || '' }));
    } else if (p.subclass === 'platform') {
      if (f.type === 3) polys(f, T.extent, (xz) => out.platforms.push({ xz, layer: p.layer || 0, brunnel: p.brunnel || '' }));
      else if (f.type === 2) lines(f, T.extent, (xz) => out.platforms.push({ xz, line: true, layer: p.layer || 0, brunnel: p.brunnel || '' }));
    } else if (f.type === 2 && cls !== 'ferry' && cls !== 'aerialway') {
      lines(f, T.extent, (xz) => out.roads.push({ xz, cls, sub: p.subclass || '', brunnel: p.brunnel || '', layer: p.layer || 0 }));
    }
  }
  const B = L.building;
  if (B) for (const f of B.features) if (f.type === 3) polys(f, B.extent, (xz) => out.buildings.push({ xz, h: p0(f.props.render_height, 8), mh: p0(f.props.render_min_height, 0), colour: f.props.colour || '' }));
  for (const name of ['landcover', 'landuse', 'park']) {
    const Lr = L[name];
    if (Lr) for (const f of Lr.features) if (f.type === 3) polys(f, Lr.extent, (xz) => out.land.push({ xz, layer: name, cls: f.props.class || name, sub: f.props.subclass || '' }));
  }
  const W = L.water;
  if (W) for (const f of W.features) if (f.type === 3) polys(f, W.extent, (xz) => out.water.push({ xz, cls: f.props.class || '' }));
  return out;
}
const p0 = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

async function dem({ url }) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('dem ' + res.status);
  const bmp = await createImageBitmap(await res.blob());
  const c = new OffscreenCanvas(256, 256), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, 256, 256).data, raw = new Float32Array(256 * 256);
  for (let i = 0; i < raw.length; i++) raw[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
  // a light 3×3 blur, as terrain.js does, to calm the noise
  const h = new Float32Array(256 * 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx > 255 || yy > 255) continue;
      s += raw[yy * 256 + xx]; n++;
    }
    h[y * 256 + x] = s / n;
  }
  return h;
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.op === 'init') {
      const cells = new Set(), c = m.cell, r = Math.ceil(m.width / c), C = m.corridor;
      for (let i = 0; i + 1 < C.length; i += 2) {
        const cx = Math.floor(C[i] / c), cz = Math.floor(C[i + 1] / c);
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if ((dx * dx + dz * dz) * c * c <= (m.width + c) * (m.width + c)) cells.add((cx + dx) * 100003 + (cz + dz));
      }
      G = { lon0: m.lon0, lat0: m.lat0, KX: m.KX, KY: m.KY, cells, cell: c };
      self.postMessage({ id: m.id, ok: true, data: cells.size });
    } else if (m.op === 'mvt') {
      const data = await mvt(m), tr = [];
      for (const k in data) for (const f of data[k]) tr.push(f.xz.buffer);
      self.postMessage({ id: m.id, ok: true, data }, tr);
    } else if (m.op === 'dem') {
      const h = await dem(m);
      self.postMessage({ id: m.id, ok: true, data: h }, [h.buffer]);
    }
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, error: String(err?.message || err) });
  }
};
