// Cross-section through the ground along a user-drawn line.
import { elevations } from './terrain.js';
import { isOpen } from './network.js';

const KX = Math.cos(51.5 * Math.PI / 180) * 111320;
const KY = 110540;

// Simplified central-London geology (m relative to sea level). Illustrative.
export const STRATA = [
  { name: 'Made ground & river gravels', top: null, base: (g) => g - 6, color: '#c9a36b' },
  { name: 'London Clay', top: null, base: () => -18, color: '#7f8a93' },
  { name: 'Lambeth Group', top: -18, base: () => -32, color: '#b98c6a' },
  { name: 'Thanet Sand', top: -32, base: () => -45, color: '#d8c38f' },
  { name: 'Chalk', top: -45, base: () => -400, color: '#ece7d6' },
];
export const LANDMARKS = [
  { h: 4.4, name: 'Double-decker bus' },
  { h: 20, name: '6-storey building' },
  { h: 52, name: "Nelson's Column" },
  { h: 96, name: 'Big Ben clock tower' },
];

export class Slice {
  constructor(pts) {
    this.pts = pts;
    const o = pts[0];
    this.o = o;
    this.xy = pts.map(([lon, lat]) => [(lon - o[0]) * KX, (lat - o[1]) * KY]);
    this.cum = [0];
    for (let i = 1; i < this.xy.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(this.xy[i][0] - this.xy[i - 1][0], this.xy[i][1] - this.xy[i - 1][1]));
    this.L = this.cum[this.cum.length - 1];
  }
  toXY(lon, lat) { return [(lon - this.o[0]) * KX, (lat - this.o[1]) * KY]; }
  /** distance from the slice and position along it */
  project(x, y) {
    let best = { d: Infinity, s: 0, ux: 1, uy: 0 };
    for (let i = 0; i < this.xy.length - 1; i++) {
      const [ax, ay] = this.xy[i], [bx, by] = this.xy[i + 1];
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
      const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
      if (d < best.d) best = { d, s: this.cum[i] + t * Math.sqrt(L2), ux: dx / Math.sqrt(L2), uy: dy / Math.sqrt(L2) };
    }
    return best;
  }
  pointAt(s) {
    for (let i = 0; i < this.xy.length - 1; i++) {
      if (s <= this.cum[i + 1] || i === this.xy.length - 2) {
        const t = (s - this.cum[i]) / ((this.cum[i + 1] - this.cum[i]) || 1);
        const [a, b] = [this.pts[i], this.pts[i + 1]];
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      }
    }
    return this.pts[this.pts.length - 1];
  }
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const ringBox = new WeakMap();      // outer ring → [w, s, e, n]: most polygons are nowhere near the point
function boxOf(ring) {
  let b = ringBox.get(ring);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of ring) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
    ringBox.set(ring, b);
  }
  return b;
}
export function inThames(lon, lat, thames) {
  if (!thames) return false;
  for (const poly of thames) {
    const b = boxOf(poly[0]);
    if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;   // outside its box: outside it
    if (pointInRing(lon, lat, poly[0]) && !poly.slice(1).some((h) => pointInRing(lon, lat, h))) return true;
  }
  return false;
}

const WATER = 1; // rough mean level of the tidal Thames, m above sea level

/** Fill gaps (failed terrain tiles) by linear interpolation; null if there is nothing to go on. */
function fillGaps(v) {
  const ok = (x) => x !== null && Number.isFinite(x);
  if (!v.some(ok)) return null;
  const out = v.slice();
  let last = -1;
  for (let i = 0; i < v.length; i++) {
    if (!ok(v[i])) continue;
    if (last === -1) for (let k = 0; k < i; k++) out[k] = v[i];
    else for (let k = last + 1; k < i; k++) out[k] = v[last] + ((v[i] - v[last]) * (k - last)) / (i - last);
    last = i;
  }
  for (let k = last + 1; k < v.length; k++) out[k] = v[last];
  return out;
}

// ---- Track levels between stations
// The data knows the track level at each station (TfL platform levels) and runs it in a straight line from one
// station to the next. In flat London that is fine, but where the ground between two stations rises far above
// both, the straight line ends up much too deep. Under Hampstead Heath it runs from Hampstead (49.5 m above sea
// level) to Golders Green (73.1 m) at 1 in 100, while the ground rises to 133 m at Jack Straw's Castle: 78 m
// below ground. TfL gives the deepest point on the whole network as 67.4 m (under Holly Bush Hill, Hampstead).
// Real tunnels climb into a hill as steeply as trains allow, so where the straight line would be deeper than
// that record, the track is raised towards it, rising or falling no more steeply than MAX_GRADE and still
// meeting the stations at both ends at their own levels; and nothing is ever left deeper than the record.
// Nowhere else on today's network does the straight line come near the record, so it is kept as it is.
export const DEEPEST = 67.4;  // m below ground: the deepest point on the network (TfL)
const MAX_GRADE = 1 / 30;     // about the steepest gradient on the Underground in passenger use

/** Track levels to draw, from straight-line levels `lv` and ground heights `g` at distances `s` along a track. */
export function trackProfile(s, lv, g) {
  // the track may not be lower than this (using the highest ground nearby, so it holds between samples too)
  const n = s.length, want = g.map((h, k) => Math.max(h, g[k - 1] ?? h, g[k + 1] ?? h) - DEEPEST);
  if (!want.some((w, k) => w > lv[k] + 0.05)) return lv.slice();
  // the lowest line that stays above `want` while rising and falling no faster than MAX_GRADE...
  const lift = want.slice();
  for (let k = 1; k < n; k++) lift[k] = Math.max(lift[k], lift[k - 1] - MAX_GRADE * (s[k] - s[k - 1]));
  for (let k = n - 2; k >= 0; k--) lift[k] = Math.max(lift[k], lift[k + 1] - MAX_GRADE * (s[k + 1] - s[k]));
  // ...as far as it can climb from the stations at each end
  const S = s[n - 1];
  const z = lv.map((v, k) => Math.max(v, Math.min(lift[k], lv[0] + MAX_GRADE * s[k], lv[n - 1] + MAX_GRADE * (S - s[k])), want[k]));
  // tunnels are graded to drain, so a raised stretch must not leave a dip beside it: fill any dip up to the
  // lower of the highest levels on either side (on the Heath this holds the track level past North End)
  const right = z.slice();
  for (let k = n - 2; k >= 0; k--) right[k] = Math.max(z[k], right[k + 1]);
  let left = -Infinity;
  return z.map((v, k) => Math.min((left = Math.max(left, v)), right[k]));
}

const _levels = new Map();
export const DEEPEST_NEAR = 30; // m: only features this close to the record somewhere can need re-levelling
/**
 * Track levels along feature `f` as drawn: a function (segment i, fraction t along it) → m above sea level,
 * or null when the straight-line levels in the data need no change (nearly always). Ground is sampled every
 * ~20 m along the whole feature, from terrain tiles at `zoom` (use the same zoom as the ground it is drawn
 * against). Callers only need to ask for features that get within DEEPEST_NEAR of the record somewhere.
 */
export function featureLevels(f, zoom = 13) {
  if (!f.lv) return Promise.resolve(null);
  const key = `${f.id}|${zoom}`;
  if (!_levels.has(key)) _levels.set(key, (async () => {
    const c = f.c, cum = [0];
    for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + Math.hypot((c[i][0] - c[i - 1][0]) * KX, (c[i][1] - c[i - 1][1]) * KY));
    const L = cum[cum.length - 1] || 1, n = Math.max(2, Math.ceil(L / 20));
    const s = [], lv = [], ll = [];
    for (let k = 0, i = 0; k <= n; k++) {
      const d = (L * k) / n;
      while (i < c.length - 2 && cum[i + 1] < d) i++;
      const t = Math.min(1, (d - cum[i]) / ((cum[i + 1] - cum[i]) || 1));
      s.push(d); lv.push(f.lv[i] + (f.lv[i + 1] - f.lv[i]) * t);
      ll.push([c[i][0] + (c[i + 1][0] - c[i][0]) * t, c[i][1] + (c[i + 1][1] - c[i][1]) * t]);
    }
    const g = fillGaps(await elevations(ll, zoom));
    if (!g) { _levels.delete(key); return null; } // no ground yet: try again next time
    const z = trackProfile(s, lv, g), lift = z.map((v, k) => v - lv[k]);
    if (!lift.some((v) => v > 0.05)) return null;
    return (i, t) => {
      if (i >= c.length - 1) { i = c.length - 2; t = 1; }
      const x = Math.max(0, Math.min(n, ((cum[i] + (cum[i + 1] - cum[i]) * t) / L) * n)), k = Math.min(n - 1, Math.floor(x));
      return f.lv[i] + (f.lv[i + 1] - f.lv[i]) * t + lift[k] + (lift[k + 1] - lift[k]) * (x - k);
    };
  })().catch(() => { _levels.delete(key); return null; }));
  return _levels.get(key);
}

/** Where segment a→b meets c→d: [t along ab, u along cd], or null. */
function segX(a, b, c, d) {
  const rx = b[0] - a[0], ry = b[1] - a[1], qx = d[0] - c[0], qy = d[1] - c[1];
  const den = rx * qy - ry * qx;
  if (Math.abs(den) < 1e-9) return null;
  const wx = c[0] - a[0], wy = c[1] - a[1];
  const t = (wx * qy - wy * qx) / den, u = (wx * ry - wy * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null;
}

/**
 * Collect everything within `corridor` metres of the slice:
 *  - crossings: where a track passes through the slice (drawn as a tunnel end-on), plus tracks that
 *    come close without crossing (`near`), at their closest point;
 *  - bands: stretches of track running roughly along the slice (drawn as long tubes);
 *  - stations, the ground profile and the river.
 * Depths below ground use the ground height above the track itself, not above the slice line.
 */
export async function analyseSlice(net, slice, year, groups, corridor, thames) {
  const L = slice.L;
  const N = Math.max(80, Math.min(500, Math.round(L / 12)));
  const zoom = L < 6000 ? 14 : L < 25000 ? 13 : 12;
  const samplePts = [];
  for (let i = 0; i <= N; i++) samplePts.push(slice.pointAt((L * i) / N));

  // river, with small gaps (bridge piers, holes in the outline) closed
  const river = samplePts.map(([lon, lat]) => inThames(lon, lat, thames));
  for (let i = 1; i < N; i++) {
    if (river[i] || !river[i - 1]) continue;
    let k = i;
    while (k <= N && !river[k] && k - i < 4) k++;
    if (k <= N && river[k]) for (let j = i; j < k; j++) river[j] = true;
  }
  const riverRuns = [];
  for (let i = 0, i0 = -1; i <= N + 1; i++) {
    const w = i <= N && river[i];
    if (w && i0 < 0) i0 = i;
    if (!w && i0 >= 0) { riverRuns.push([i0, i - 1]); i0 = -1; }
  }

  // tracks
  const pad = corridor + 50;
  const sxs = slice.xy.map((p) => p[0]), sys = slice.xy.map((p) => p[1]);
  const box = [Math.min(...sxs) - pad, Math.min(...sys) - pad, Math.max(...sxs) + pad, Math.max(...sys) + pad];
  const segDir = [];
  for (let j = 0; j < slice.xy.length - 1; j++) {
    const dx = slice.xy[j + 1][0] - slice.xy[j][0], dy = slice.xy[j + 1][1] - slice.xy[j][1], dl = Math.hypot(dx, dy) || 1;
    segDir.push([dx / dl, dy / dl]);
  }
  const crossings = [], bands = [];
  for (const f of net.features) {
    const ids = net.active(f, year, groups);
    if (!ids.length) continue;
    const xy = f.c.map(([lon, lat]) => slice.toXY(lon, lat));
    const fx = xy.map((p) => p[0]), fy = xy.map((p) => p[1]);
    if (Math.max(...fx) < box[0] || Math.min(...fx) > box[2] || Math.max(...fy) < box[1] || Math.min(...fy) > box[3]) continue;
    const base = { ids, est: !!f.est, lost: !!f.lost, fid: f.id, surface: !f.lv };
    const at = (i, t) => ({
      lv: f.lv ? f.lv[i] + (f.lv[i + 1] - f.lv[i]) * t : null,
      ll: [f.c[i][0] + (f.c[i + 1][0] - f.c[i][0]) * t, f.c[i][1] + (f.c[i + 1][1] - f.c[i][1]) * t],
      seg: [f, i, t], // where on which feature, for featureLevels()
    });
    const xs = [], runs = [];
    let cur = null;
    const n = xy.length - 1;
    for (let i = 0; i < n; i++) {
      const dx = xy[i + 1][0] - xy[i][0], dy = xy[i + 1][1] - xy[i][1], dl = Math.hypot(dx, dy) || 1;
      // exact crossings of the slice line
      for (let j = 0; j < segDir.length; j++) {
        const h = segX(xy[i], xy[i + 1], slice.xy[j], slice.xy[j + 1]);
        if (!h) continue;
        xs.push({ ...base, ...at(i, h[0]), s: slice.cum[j] + h[1] * (slice.cum[j + 1] - slice.cum[j]), d: 0,
          cos: Math.abs(dx * segDir[j][0] + dy * segDir[j][1]) / dl });
      }
      // walk the track every ~15 m, keeping the stretches inside the corridor
      const steps = Math.max(1, Math.ceil(dl / 15));
      for (let k = 0; k <= steps; k++) {
        if (k === steps && i < n - 1) break; // the next segment starts here
        const t = k / steps;
        const p = slice.project(xy[i][0] + dx * t, xy[i][1] + dy * t);
        const beyondEnd = (p.s < 1e-6 || p.s > L - 1e-6) && p.d > 1;
        if (p.d > corridor || beyondEnd) { if (cur) runs.push(cur); cur = null; continue; }
        (cur ||= []).push({ ...at(i, t), s: p.s, d: p.d, cos: Math.abs(dx * p.ux + dy * p.uy) / dl });
      }
    }
    if (cur) runs.push(cur);
    // stretches running along the slice become bands
    const fb = [];
    for (const run of runs) {
      let par = null;
      const flush = () => {
        if (par && par.length > 1) {
          const ss = par.map((p) => p.s), s0 = Math.min(...ss), s1 = Math.max(...ss);
          if (s1 - s0 >= 60) fb.push({ ...base, pts: par.sort((a, b) => a.s - b.s), s0, s1 });
        }
        par = null;
      };
      for (const p of run) { if (p.cos >= 0.8) (par ||= []).push(p); else flush(); }
      flush();
    }
    // a crossing inside one of this track's own bands adds nothing
    const kept = xs.filter((c) => !fb.some((b) => c.s >= b.s0 - 20 && c.s <= b.s1 + 20));
    // tracks that come close without crossing or running along: show their closest point
    for (const run of runs) {
      const ss = run.map((p) => p.s), r0 = Math.min(...ss), r1 = Math.max(...ss);
      if (kept.some((c) => c.s >= r0 - 20 && c.s <= r1 + 20) || fb.some((b) => b.s1 >= r0 && b.s0 <= r1)) continue;
      kept.push({ ...base, ...run.reduce((a, q) => (q.d < a.d ? q : a)), near: true });
    }
    crossings.push(...kept);
    bands.push(...fb);
  }
  // features meet end to end, so one crossing can be found twice
  let uniq = [];
  for (const c of crossings) {
    if (!uniq.some((u) => u.ids.join() === c.ids.join() && Math.abs(u.s - c.s) < 6 && Math.abs((u.lv ?? 0) - (c.lv ?? 0)) < 1.5)) uniq.push(c);
  }
  // a near miss right next to the same line's band or crossing (a line turning away at a station) is noise
  const sameLine = (a, b) => a.ids[0] === b.ids[0];
  uniq = uniq.filter((c) => !c.near
    || !(bands.some((b) => sameLine(b, c) && c.s >= b.s0 - corridor / 2 && c.s <= b.s1 + corridor / 2)
      || uniq.some((o) => o !== c && !o.near && sameLine(o, c) && Math.abs(o.s - c.s) < corridor)));

  // stations (entries with the same name close together, e.g. separate Elizabeth line halls, are merged)
  const stations = [];
  for (const st of net.stations) {
    const lines = net.stationLines(st, year, groups);
    if (!lines.length) continue;
    const p = slice.project(...slice.toXY(...st.ll));
    if (p.d > corridor) continue;
    const pls = (st.pl || []).filter(([id, a, b]) => isOpen(a, b, year) && groups.has(net.group(id)));
    const name = net.stationName(st, year);
    const twin = stations.find((o) => o.name === name && Math.abs(o.s - p.s) < 400);
    if (twin) {
      twin.lines = [...new Set([...twin.lines, ...lines])];
      twin.pls.push(...pls);
      twin.g0 ??= st.g;
      continue;
    }
    stations.push({ st, s: p.s, d: p.d, name, lines, pls, g0: st.g, ll: st.ll });
  }

  // ground heights: along the slice, above each track point, and at stations (one batch of tiles)
  const trackPts = [...uniq, ...bands.flatMap((b) => b.pts)];
  const elev = await elevations([...samplePts, ...trackPts.map((p) => p.ll), ...stations.map((s) => s.ll)], zoom);
  let ground = fillGaps(elev.slice(0, N + 1));
  const missing = !ground;
  if (missing) {
    const gs = stations.map((s) => s.g0).filter((v) => v !== undefined);
    const g0 = gs.length ? gs.reduce((a, b) => a + b, 0) / gs.length : 15;
    ground = samplePts.map(() => g0);
  }
  // the drawn surface follows the river bed where the slice crosses the Thames
  const surf = ground.slice();
  for (const [i0, i1] of riverRuns) {
    const n = i1 - i0 + 1;
    for (let i = i0; i <= i1; i++) surf[i] = Math.min(ground[i], WATER - 0.5 - 6.5 * Math.sin((Math.PI * (i - i0 + 0.5)) / n) ** 0.6);
  }
  const interp = (arr) => (s) => {
    const f = Math.max(0, Math.min(N, (s / L) * N)), i = Math.min(N - 1, Math.floor(f));
    return arr[i] + (arr[i + 1] - arr[i]) * (f - i);
  };
  const groundAt = interp(ground), surfAt = interp(surf);
  const ok = (v) => v !== null && v !== undefined && Number.isFinite(v);
  trackPts.forEach((p, k) => { const v = elev[N + 1 + k]; p.g = ok(v) ? v : groundAt(p.s); });
  // track levels between stations, re-worked where the straight line runs too deep (see trackProfile)
  const deep = [...new Set(trackPts.filter((p) => p.lv !== null && p.g - p.lv > DEEPEST - DEEPEST_NEAR).map((p) => p.seg[0]))];
  const fixes = new Map(await Promise.all(deep.map(async (f) => [f, await featureLevels(f, zoom)])));
  trackPts.forEach((p) => {
    const [f, i, t] = p.seg, fix = fixes.get(f);
    p.z = p.lv === null ? Math.max(surfAt(p.s), groundAt(p.s)) + 0.6 // no level known: assume it runs at the surface
      : Math.max(fix ? fix(i, t) : p.lv, p.g - DEEPEST); // never deeper than the deepest point on record
  });
  stations.forEach((s, k) => {
    const v = elev[N + 1 + trackPts.length + k];
    s.g = s.g0 ?? (ok(v) ? v : groundAt(s.s));
  });
  return { slice, N, ground, surf, river, riverRuns, crossings: uniq, bands, stations, groundAt, surfAt, year, corridor, missing };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Paler versions of the STRATA colours (shared with the 3D view), so line colours stand out against them.
const SOIL = ['#d9c49b', '#b3ada2', '#cfa88d', '#e6d7a8', '#f3f0e6'];
const SOIL_NAMES = ['Gravels & made ground', 'London Clay', 'Lambeth Group', 'Thanet Sand', 'Chalk'];
const INK = '#1b1d22';
const COMPASS = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
const SHORT = { 'Hammersmith & City': 'H&C', 'Waterloo & City': 'W&C', 'Docklands Light Rly': 'DLR' };
let _measure = null;
function textWidth(text, font = '600 11px') {
  _measure ||= document.createElement('canvas').getContext('2d');
  _measure.font = `${font} Inter, system-ui, sans-serif`;
  return _measure.measureText(text).width;
}
const lineLabel = (net, ids, year) => {
  const names = ids.map((id) => net.lineName(id, year).replace(/ line\b/, '').replace(/ Railway$/, ' Rly'));
  return names.length > 1 ? names.map((n) => SHORT[n] || n).join(', ') : n1(names[0]);
};
const n1 = (n) => (n === 'Docklands Light Rly' ? 'DLR' : n);
const metres = (a, b) => {
  a = Math.max(0, a); b = Math.max(0, b);
  // nearly equal: one figure, the deeper one, so it matches the "deepest" in the title
  return Math.abs(a - b) < 3 ? `${Math.round(Math.max(a, b))}` : `${Math.round(Math.min(a, b))}–${Math.round(Math.max(a, b))}`;
};
let hideTip = null;
if (typeof document !== 'undefined') {
  // touch: the read-out stays up after the finger lifts, until a tap somewhere else
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest?.('#profile-body svg')) hideTip?.(); });
}

/** Draw the cross-section as SVG into `el`. */
export function drawProfile(el, net, A, opts = {}) {
  const W = el.clientWidth || 800, H = el.clientHeight || 300;
  const narrow = W < 640;
  const m = { l: narrow ? 40 : 50, r: narrow ? 22 : 118, t: 6, b: 22 };
  const pw = Math.max(60, W - m.l - m.r), ph = Math.max(60, H - m.t - m.b);
  const L = A.slice.L, N = A.N;
  const mPerPxX = L / pw;
  const gMax = Math.max(...A.surf);
  let zMin = Math.min(0, ...A.surf);
  for (const c of A.crossings) zMin = Math.min(zMin, c.z);
  for (const b of A.bands) for (const p of b.pts) zMin = Math.min(zMin, p.z);
  for (const s of A.stations) for (const pl of s.pls) zMin = Math.min(zMin, pl[3]);
  // leave room above the ground for station names, and below the deepest tunnel for its label
  const kh = Math.min(0.3, 44 / ph), kf = Math.min(0.2, 24 / ph);
  let yTop, yBot, trueScale = !!opts.trueScale;
  if (trueScale) {
    yTop = gMax + 44 * mPerPxX; yBot = yTop - ph * mPerPxX;
    if (yBot > zMin - 5) trueScale = false; // too short a slice to fit at true scale
  }
  if (!trueScale) {
    let R = (gMax - zMin) / (1 - kh - kf);
    yBot = zMin - kf * R;
    if (yBot > -50) { yBot = -50; R = (gMax - yBot) / (1 - kh); }
    yTop = yBot + R;
  }
  const kY = ph / (yTop - yBot); // px per metre, vertically
  const exag = kY * mPerPxX;
  const X0 = m.l, X1 = m.l + pw, Y0 = m.t, Y1 = m.t + ph;
  const sx = (s) => X0 + (s / L) * pw;
  const sy = (z) => Y0 + (yTop - z) * kY;
  const f1 = (v) => (+v).toFixed(1);

  // the deepest thing in the slice (for the title and to pick a landmark for scale)
  let deepest = null;
  for (const st of A.stations) for (const p of st.pls) {
    const d = st.g - p[3];
    if (!deepest || d > deepest.d) deepest = { d, name: st.name, id: p[0] };
  }
  const consider = (p, ids) => { if (p.lv !== null && (!deepest || p.g - p.z > deepest.d)) deepest = { d: p.g - p.z, name: null, id: ids[0] }; };
  for (const c of A.crossings) if (!c.near) consider(c, c.ids);
  for (const b of A.bands) for (const p of b.pts) consider(p, b.ids);

  const xs = A.surf.map((_, i) => sx((L * i) / N));
  const pathOf = (vals) => vals.map((z, i) => `${i ? 'L' : 'M'}${f1(xs[i])},${f1(sy(z))}`).join('');
  const groundPath = pathOf(A.surf);
  const out = [];
  out.push(`<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Cross-section through the ground">`);
  out.push(`<defs><clipPath id="pf-under"><path d="${groundPath}L${X1},${Y1}L${X0},${Y1}Z"/></clipPath>
    <linearGradient id="pf-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d5e3f1"/><stop offset="1" stop-color="#f5f0e6"/></linearGradient>
    <linearGradient id="pf-water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#78aada"/><stop offset="1" stop-color="#2f6aa8"/></linearGradient>
    <pattern id="pf-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="rgba(0,0,0,.05)" stroke-width="2"/></pattern></defs>`);
  out.push(`<rect x="${X0}" y="${Y0}" width="${pw}" height="${ph}" fill="url(#pf-sky)"/>`);
  // strata, clipped to below the ground (simplified: the top layer follows the surface, the rest are flat)
  out.push('<g clip-path="url(#pf-under)">');
  out.push(`<rect x="${X0}" y="${Y0}" width="${pw}" height="${ph}" fill="${SOIL[0]}"/>`);
  out.push(`<path d="${pathOf(A.surf.map((g) => g - 6))}L${X1},${Y1}L${X0},${Y1}Z" fill="${SOIL[1]}"/>`);
  for (const k of [2, 3, 4]) {
    const y = Math.max(Y0, sy(STRATA[k].top));
    if (y < Y1) out.push(`<rect x="${X0}" y="${f1(y)}" width="${pw}" height="${f1(Y1 - y)}" fill="${SOIL[k]}"/>`);
  }
  out.push(`<rect x="${X0}" y="${Y0}" width="${pw}" height="${ph}" fill="url(#pf-hatch)"/>`);
  out.push('</g>');
  // the Thames: water standing on the river bed
  const rivers = [];
  for (const [i0, i1] of A.riverRuns) {
    const xa = sx((L * Math.max(0, i0 - 0.5)) / N), xb = sx((L * Math.min(N, i1 + 0.5)) / N), yw = f1(sy(WATER));
    let d = `M${f1(xa)},${yw}L${f1(xb)},${yw}`;
    for (let i = i1; i >= i0; i--) d += `L${f1(xs[i])},${f1(sy(A.surf[i]))}`;
    out.push(`<path d="${d}Z" fill="url(#pf-water)" opacity=".92"/>`);
    out.push(`<line x1="${f1(xa)}" x2="${f1(xb)}" y1="${yw}" y2="${yw}" stroke="#e4f0fb" stroke-width="1.5"/>`);
    rivers.push({ x: (xa + xb) / 2, w: xb - xa });
  }
  out.push(`<path d="${groundPath}" fill="none" stroke="#4a3b26" stroke-width="1.8" stroke-linejoin="round"/>`);

  // height above sea level on the left, distance along the slice at the bottom, compass at each end
  const yStep = [5, 10, 20, 25, 50, 100, 200, 500, 1000].find((v) => v * kY >= 24) || 2000;
  for (let z = Math.ceil(yBot / yStep) * yStep; z <= yTop; z += yStep) {
    const y = f1(sy(z));
    out.push(`<line x1="${X0 - 4}" x2="${X1}" y1="${y}" y2="${y}" stroke="rgba(0,0,0,${z === 0 ? 0.4 : 0.07})"${z === 0 ? ' stroke-dasharray="5 4"' : ''}/>`);
    if (+y < Y1 - 6) out.push(`<text class="ptext" x="${X0 - 7}" y="${f1(+y + 3.5)}" text-anchor="end">${z > 0 ? '+' : z < 0 ? '−' : ''}${Math.abs(z)} m</text>`);
  }
  const xStep = [50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find((v) => v / mPerPxX >= 70) || 20000;
  for (let s = xStep; s <= L + 1; s += xStep) {
    if (sx(s) > X1 - 22) continue; // keep clear of the compass letter
    const lab = s === 0 ? '0' : xStep < 1000 && s < 1000 ? `${s} m` : `${+(s / 1000).toFixed(2)} km`;
    out.push(`<text class="ptext" x="${f1(sx(s))}" y="${H - 7}" text-anchor="middle">${lab}</text>`);
  }
  const ea = A.slice.xy[0], eb = A.slice.xy[A.slice.xy.length - 1];
  const ang = Math.atan2(eb[1] - ea[1], eb[0] - ea[0]);
  const dir = (t) => COMPASS[((Math.round(t / (Math.PI / 4)) % 8) + 8) % 8];
  out.push(`<text class="ptext pdir" x="${X0 - 7}" y="${H - 7}" text-anchor="end">${dir(ang + Math.PI)}</text>`);
  out.push(`<text class="ptext pdir" x="${X1 + 6}" y="${H - 7}">${dir(ang)}</text>`);

  // ---- stations: shafts and platforms (behind the tunnels)
  const r = trueScale ? 3.5 : Math.max(5, Math.min(11, 1.9 * kY)); // tunnel radius, px
  const bw = Math.max(5, Math.min(1.3 * r, 9)); // width of a tunnel running along the slice, px
  const platW = Math.max(14, Math.min(44, 120 / mPerPxX));
  for (const st of A.stations) {
    st.x = sx(st.s); st.gy = sy(A.surfAt(st.s));
    st.deep = st.pls.length ? Math.min(...st.pls.map((p) => p[3])) : null;
    st.depth = st.deep !== null ? st.g - st.deep : null;
    if (st.depth > 3) {
      const x = f1(st.x), y1 = f1(st.gy), y2 = f1(sy(st.deep));
      out.push(`<line x1="${x}" x2="${x}" y1="${y1}" y2="${y2}" stroke="#fff" stroke-width="4" stroke-opacity=".7"/>`);
      out.push(`<line x1="${x}" x2="${x}" y1="${y1}" y2="${y2}" stroke="${INK}" stroke-width="1.2" stroke-dasharray="3 2"/>`);
    }
    for (const [id, , , lvl, est] of st.pls) {
      out.push(`<rect x="${f1(st.x - platW / 2)}" y="${f1(sy(lvl) - 2.5)}" width="${f1(platW)}" height="5" rx="1.5" fill="${net.color(id)}" stroke="${INK}" stroke-width=".8"${est ? ' stroke-dasharray="2 1.5"' : ''}/>`);
    }
  }

  // ---- tunnels running along the slice, seen side-on: a tube with a pale casing (so even black shows on the
  // clay), a dark outline, the line colour and a highlight along its top. Where a tunnel turns out of the
  // slice its end is drawn as an open tunnel mouth. Estimated levels: faded, with a dashed outline.
  const tubePath = (pts, dy = 0) => 'M' + pts.map(([x, y]) => `${f1(x)},${f1(y + dy)}`).join('L');
  const tubes = [];
  for (const b of [...A.bands].sort((p, q) => p.s0 - q.s0)) {
    const pts = b.pts.map((p) => [sx(p.s), sy(p.z)]);
    if (b.surface) { // no depth data: a dotted line along the surface
      out.push(`<path d="${tubePath(pts)}" fill="none" stroke="${net.color(b.ids[0])}" stroke-width="3.5" stroke-dasharray="0.1 5" stroke-linecap="round"/>`);
      continue;
    }
    // stretches of the same line that meet end to end (at a station, say) are drawn as one tube, without a seam
    const key = b.ids.join() + (b.est ? '~' : '');
    const prev = tubes.find((t) => t.key === key && Math.hypot(t.pts[t.pts.length - 1][0] - pts[0][0], t.pts[t.pts.length - 1][1] - pts[0][1]) < 4);
    if (prev) prev.pts.push(...pts.slice(1)); else tubes.push({ key, ids: b.ids, est: b.est, pts });
  }
  const join = 'stroke-linejoin="round" fill="none"';
  for (const t of tubes) out.push(`<path d="${tubePath(t.pts)}" ${join} stroke-linecap="round" stroke="#fff" stroke-opacity=".85" stroke-width="${f1(bw + 4)}"/>`);
  for (const t of tubes) out.push(`<path d="${tubePath(t.pts)}" ${join} stroke="${INK}" stroke-width="${f1(bw + 1.6)}"${t.est ? ' stroke-dasharray="7 4"' : ''}/>`);
  for (const { ids, est, pts } of tubes) {
    out.push(`<path d="${tubePath(pts)}" ${join} stroke="${net.color(ids[0])}" stroke-width="${f1(bw)}"${est ? ' stroke-opacity=".6"' : ''}/>`);
    if (ids[1]) out.push(`<path d="${tubePath(pts, bw * 0.18)}" ${join} stroke="${net.color(ids[1])}" stroke-width="${f1(bw * 0.36)}"/>`);
    out.push(`<path d="${tubePath(pts, -bw * 0.24)}" ${join} stroke="#fff" stroke-opacity=".42" stroke-width="${f1(Math.max(1, bw * 0.18))}"/>`);
  }
  // open ends where the tunnel turns out of the slice, except where another stretch of the same line carries on
  const ends = tubes.flatMap((t) => [t.pts[0], t.pts[t.pts.length - 1]].map((p) => ({ p, id: t.ids[0], t })));
  for (const e of ends) {
    if (ends.some((o) => o.t !== e.t && o.id === e.id && Math.hypot(o.p[0] - e.p[0], o.p[1] - e.p[1]) < 4)) continue;
    out.push(`<ellipse cx="${f1(e.p[0])}" cy="${f1(e.p[1])}" rx="${f1(bw * 0.3)}" ry="${f1(bw / 2 + 0.8)}" fill="${INK}" fill-opacity=".8" stroke="#fff" stroke-width="1"/>`);
  }

  // ---- tunnels crossing the slice, seen end-on (shared track split into wedges)
  const wedge = (cx, cy, rr, a0, a1) => {
    const p = (a) => `${f1(cx + rr * Math.cos(a))},${f1(cy + rr * Math.sin(a))}`;
    return `M${f1(cx)},${f1(cy)}L${p(a0)}A${f1(rr)},${f1(rr)} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}Z`;
  };
  const circles = [];
  for (const c of A.crossings) {
    const x = sx(c.s), y = sy(c.z);
    if (circles.some((o) => o.c.ids.join() === c.ids.join() && Math.abs(o.x - x) < 1.5 && Math.abs(o.y - y) < 1.5)) continue;
    const rr = c.surface ? 4 : r;
    circles.push({ c, x, y, r: rr });
    const op = c.near ? ' opacity=".75"' : '';
    if (c.surface) {
      out.push(`<circle cx="${f1(x)}" cy="${f1(y)}" r="3.5" fill="#fff" stroke="${net.color(c.ids[0])}" stroke-width="2.2"${op}/>`);
      continue;
    }
    out.push(`<g${op}><circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r + 1.6)}" fill="${INK}" fill-opacity=".6"/>`);
    if (c.ids.length === 1) out.push(`<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}" fill="${net.color(c.ids[0])}"/>`);
    else c.ids.forEach((id, k) => {
      const a0 = -Math.PI / 2 + (2 * Math.PI * k) / c.ids.length;
      out.push(`<path d="${wedge(x, y, r, a0, a0 + (2 * Math.PI) / c.ids.length)}" fill="${net.color(id)}"/>`);
    });
    out.push(`<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}" fill="none" stroke="#fff" stroke-width="1.3"${c.est ? ' stroke-dasharray="2.5 2"' : ''}/></g>`);
  }
  // station markers sit on the ground line
  for (const st of A.stations) out.push(`<circle cx="${f1(st.x)}" cy="${f1(st.gy - 3)}" r="4" fill="#fff" stroke="${INK}" stroke-width="1.6"/>`);

  // ---- labels: each tries a list of positions and takes the first that is free; leader lines when moved away
  const placed = [], leads = [], texts = [];
  const overlaps = (b) => placed.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  const boxOf = (x, y, w, a) => { const x0 = a === 'start' ? x : a === 'end' ? x - w : x - w / 2; return { x0: x0 - 2, x1: x0 + w + 2, y0: y - 9.5, y1: y + 3 }; };
  const inPlot = (b) => b.x0 >= X0 + 1 && b.x1 <= X1 - 1 && b.y0 >= Y0 + 1 && b.y1 <= Y1 - 1;
  const put = (cands, text, cls = 'plabel', font = '600 11px') => {
    const w = textWidth(text, font);
    for (const c of cands) {
      const b = boxOf(c.x, c.y, w, c.a);
      if (!inPlot(b) || overlaps(b)) continue;
      placed.push(b);
      texts.push(`<text class="${cls}" x="${f1(c.x)}" y="${f1(c.y)}" text-anchor="${c.a}">${esc(text)}</text>`);
      if (c.from) {
        const tx = c.a === 'start' ? b.x0 + 1 : c.a === 'end' ? b.x1 - 1 : c.x, ty = c.y < c.from[1] ? b.y1 : b.y0;
        leads.push(`<line x1="${f1(c.from[0])}" y1="${f1(c.from[1])}" x2="${f1(tx)}" y2="${f1(ty)}"/>`);
      }
      return true;
    }
    return false;
  };
  // obstacles: the badge, tunnel ends and station markers
  const badge = trueScale ? 'True scale: London really is this flat'
    : `${opts.trueScale ? 'Too short for true scale · ' : ''}${narrow ? `Depths ×${Math.round(exag)}` : `Depths stretched ${Math.round(exag)}× so you can see them`}`;
  const badgeText = badge + (A.missing ? ' · ground height unavailable' : '');
  const bwid = textWidth(badgeText, '600 11px') + 14;
  out.push(`<rect x="${X0 + 5}" y="${Y0 + 5}" width="${f1(bwid)}" height="19" rx="9.5" fill="#fff" fill-opacity=".82"/><text class="pbadge" x="${X0 + 12}" y="${Y0 + 18.5}">${esc(badgeText)}</text>`);
  placed.push({ x0: X0 + 3, x1: X0 + 7 + bwid, y0: Y0 + 3, y1: Y0 + 26 });
  for (const o of circles) placed.push({ x0: o.x - o.r - 2, x1: o.x + o.r + 2, y0: o.y - o.r - 2, y1: o.y + o.r + 2 });
  for (const st of A.stations) placed.push({ x0: st.x - 5, x1: st.x + 5, y0: st.gy - 8, y1: st.gy + 2 });
  for (const b of A.bands) {
    const half = b.surface ? 3 : bw / 2 + 1.5;
    let lastX = -Infinity;
    for (const p of b.pts) {
      const x = sx(p.s), y = sy(p.z);
      if (x - lastX < 5 && p !== b.pts[b.pts.length - 1]) continue;
      lastX = x;
      placed.push({ x0: x - 4, x1: x + 4, y0: y - half, y1: y + half });
    }
  }

  // stations first (interchanges and deep ones get the best spots)
  for (const st of [...A.stations].sort((a, b) => b.lines.length - a.lines.length || (b.depth ?? 0) - (a.depth ?? 0))) {
    const text = st.depth > 3 ? `${st.name} · ${Math.round(st.depth)} m down` : st.name;
    const w = textWidth(text);
    const cx = Math.max(X0 + w / 2 + 3, Math.min(X1 - w / 2 - 3, st.x));
    const cands = [{ x: cx, y: st.gy - 11, a: 'middle' }, { x: st.x + 7, y: st.gy - 9, a: 'start' }, { x: st.x - 7, y: st.gy - 9, a: 'end' }];
    for (let k = 1; k <= 8; k++) cands.push({ x: cx, y: st.gy - 11 - 13 * k, a: 'middle', from: [st.x, st.gy - 8] });
    put(cands, text, 'plabel pstation');
  }
  // tunnel ends: one label per line per spot (twin bores or stacked pieces share it)
  const groupsX = [];
  for (const o of circles) {
    const key = o.c.ids.join();
    const g = groupsX.find((q) => q.key === key && Math.abs(q.x - o.x) < 4 * r + 8);
    if (g) g.items.push(o); else groupsX.push({ key, x: o.x, items: [o] });
  }
  // tunnel labels are placed deepest first, so the one the title names always gets its label
  const jobs = [];
  for (const g of groupsX) {
    const c0 = g.items[0].c, ys = g.items.map((o) => o.y), x = g.items.reduce((a, o) => a + o.x, 0) / g.items.length;
    const rr = g.items[0].r, yT = Math.min(...ys), yB = Math.max(...ys), yM = (yT + yB) / 2;
    const ds = g.items.map((o) => o.c.g - o.c.z);
    const text = `${lineLabel(net, c0.ids, A.year)}${c0.surface ? '' : ` · ${metres(Math.min(...ds), Math.max(...ds))} m down`}${c0.est ? ' (est.)' : ''}`;
    const cands = [
      { x: x + rr + 5, y: yM + 4, a: 'start' }, { x: x - rr - 5, y: yM + 4, a: 'end' },
      { x, y: yB + rr + 12, a: 'middle' }, { x, y: yT - rr - 5, a: 'middle' },
    ];
    for (let k = 1; k <= 5; k++) {
      cands.push({ x: x + rr + 8, y: yM + 4 + 13 * k, a: 'start', from: [x + rr * 0.7, yM + rr * 0.7] });
      cands.push({ x: x - rr - 8, y: yM + 4 + 13 * k, a: 'end', from: [x - rr * 0.7, yM + rr * 0.7] });
      cands.push({ x: x + rr + 8, y: yM + 4 - 13 * k, a: 'start', from: [x + rr * 0.7, yM - rr * 0.7] });
      cands.push({ x: x - rr - 8, y: yM + 4 - 13 * k, a: 'end', from: [x - rr * 0.7, yM - rr * 0.7] });
    }
    jobs.push({ near: c0.near ? 1 : 0, d: Math.max(...ds), cands, text });
  }
  // tunnels along the slice: one label per line per stretch (pieces where it bends briefly away count as one)
  const runsL = [];
  for (const b of [...A.bands].sort((p, q) => p.s0 - q.s0)) {
    const key = b.ids.join(), last = runsL.find((q) => q.key === key && b.s0 - q.s1 < Math.max(40, A.corridor));
    if (last) { last.pts.push(...b.pts); last.s1 = Math.max(last.s1, b.s1); last.est ||= b.est; } else runsL.push({ key, ids: b.ids, surface: b.surface, est: b.est, s0: b.s0, s1: b.s1, pts: [...b.pts] });
  }
  for (const g of runsL) {
    const ds = g.pts.map((p) => p.g - p.z);
    const text = `${lineLabel(net, g.ids, A.year)}${g.surface ? '' : ` · ${metres(Math.min(...ds), Math.max(...ds))} m down`}${g.est ? ' (est.)' : ''}`;
    const cands = [];
    for (const f of [0.5, 0.3, 0.7, 0.15, 0.85]) {
      const s = g.s0 + (g.s1 - g.s0) * f;
      const p = g.pts.reduce((a, q) => (Math.abs(q.s - s) < Math.abs(a.s - s) ? q : a));
      const x = sx(p.s), y = sy(p.z);
      for (let k = 0; k < 5; k++) cands.push({ x, y: y - bw / 2 - 5 - 7 * k, a: 'middle' }, { x, y: y + bw / 2 + 12 + 7 * k, a: 'middle' });
    }
    jobs.push({ near: 0, d: Math.max(...ds), cands, text });
  }
  jobs.sort((a, b) => a.near - b.near || b.d - a.d);
  for (const j of jobs) put(j.cands, j.text);
  // the river, sea level and the layers of the ground take whatever space is left
  for (const rv of rivers) {
    const text = rv.w > 84 ? 'River Thames' : 'Thames';
    if (rv.w > 40) put([{ x: rv.x, y: sy(WATER) - 5, a: 'middle' }, { x: rv.x, y: sy(WATER) + 13, a: 'middle' }], text, 'priver', 'italic 600 11px');
  }
  if (sy(0) > Y0 + 14 && sy(0) < Y1 - 4) put([{ x: X1 - 5, y: sy(0) - 4, a: 'end' }, { x: X0 + 5, y: sy(0) - 4, a: 'start' }], 'sea level', 'pnote', 'italic 10.5px');
  const layerTop = [(g) => g, (g) => g - 6, () => STRATA[2].top, () => STRATA[3].top, () => STRATA[4].top];
  const layerBase = [(g) => g - 6, () => STRATA[2].top, () => STRATA[3].top, () => STRATA[4].top, () => yBot];
  for (let k = 0; k < 5; k++) {
    const w = textWidth(SOIL_NAMES[k], 'italic 10.5px');
    const cands = [];
    for (const [x, a] of [[X1 - 6, 'end'], [X0 + 6, 'start'], [X0 + pw * 0.5, 'middle'], [X0 + pw * 0.25, 'middle'], [X0 + pw * 0.75, 'middle']]) {
      // the name must sit inside its layer all along its width
      const xa = a === 'end' ? x - w : a === 'start' ? x : x - w / 2;
      const ia = Math.max(0, Math.floor(((xa - X0) / pw) * N)), ib = Math.min(N, Math.ceil(((xa + w - X0) / pw) * N));
      let top = Y0, bot = Y1, wet = false;
      for (let i = ia; i <= ib; i++) {
        top = Math.max(top, sy(layerTop[k](A.surf[i])));
        bot = Math.min(bot, sy(layerBase[k](A.surf[i])));
        wet ||= A.river[i];
      }
      if (!wet && bot - top >= 15) cands.push({ x, y: (top + bot) / 2 + 3.5, a });
    }
    put(cands, SOIL_NAMES[k], 'pnote pstrata', 'italic 10.5px');
  }
  out.push(`<g class="plead">${leads.join('')}</g>`, ...texts);

  // a landmark for scale, hung upside down from the ground at the right-hand end: the one closest in size
  // to the deepest thing here that still fits
  const gEnd = A.surf[N];
  const want = deepest ? deepest.d : 20;
  const lm = narrow ? null : LANDMARKS.filter((l) => l.h * kY >= 26 && sy(gEnd - l.h) <= Y1 - 2)
    .sort((a, b) => Math.abs(a.h - want) - Math.abs(b.h - want))[0];
  if (lm) {
    const x = X1 + 16, y0 = sy(gEnd), y1 = sy(gEnd - lm.h);
    out.push(`<line x1="${X1}" x2="${x + 7}" y1="${f1(y0)}" y2="${f1(y0)}" stroke="#a87412" stroke-width="1" stroke-dasharray="2 2"/>`);
    out.push(`<rect x="${x - 3}" y="${f1(y0)}" width="6" height="${f1(y1 - y0)}" rx="2" fill="#c8901f"/>`);
    out.push(`<line x1="${x - 7}" x2="${x + 7}" y1="${f1(y1)}" y2="${f1(y1)}" stroke="#a87412" stroke-width="2.5" stroke-linecap="round"/>`);
    const lines = [];
    for (const word of lm.name.split(' ')) {
      if (lines.length && (lines[lines.length - 1] + ' ' + word).length <= 13) lines[lines.length - 1] += ' ' + word;
      else lines.push(word);
    }
    lines.push(`${lm.h} m tall,`, 'upside down');
    const ty = Math.min(y0 + 13, H - 6 - 12 * (lines.length - 1));
    lines.forEach((t, i) => out.push(`<text class="plm${i >= lines.length - 2 ? ' plm-note' : ''}" x="${x + 10}" y="${f1(ty + 12 * i)}">${esc(t)}</text>`));
  }
  out.push(`<line id="pcursor" x1="0" x2="0" y1="${Y0}" y2="${Y1}" stroke="#c8102e" stroke-width="1.2" visibility="hidden"/>`);
  out.push('</svg>');
  el.innerHTML = out.join('');

  // hover (or drag a finger) for a read-out, and a marker on the map
  const svg = el.querySelector('svg');
  const cursor = svg.querySelector('#pcursor');
  const tip = document.getElementById('tooltip');
  const tol = Math.max(25, 8 * mPerPxX);
  const hide = () => { cursor.setAttribute('visibility', 'hidden'); tip.hidden = true; opts.onCursor?.(null); };
  hideTip = hide;
  const row = (ids, p, note) => {
    const name = ids.map((id) => net.lineName(id, A.year)).join(' / ');
    const where = p.lv === null ? 'no depth data, shown at street level' : `${Math.max(0, Math.round(p.g - p.z))} m below ground`;
    return { z: p.z, html: `<div class="lv"><i style="background:${net.color(ids[0])}"></i><span>${esc(name)}: ${where}${p.est ? ' (estimate)' : ''}${note ? ` · ${note}` : ''}</span></div>` };
  };
  svg.style.touchAction = 'none';
  svg.onpointermove = svg.onpointerdown = (e) => {
    const rc = svg.getBoundingClientRect();
    const x = ((e.clientX - rc.left) / rc.width) * W;
    if (x < X0 || x > X1) return hide();
    const s = ((x - X0) / pw) * L;
    cursor.setAttribute('x1', f1(x)); cursor.setAttribute('x2', f1(x)); cursor.setAttribute('visibility', 'visible');
    const rows = [];
    for (const c of A.crossings) if (Math.abs(c.s - s) < tol) rows.push(row(c.ids, c, c.near ? 'passes close by' : ''));
    for (const b of A.bands) {
      let best = null;
      for (const p of b.pts) if (Math.abs(p.s - s) < tol && (!best || Math.abs(p.s - s) < Math.abs(best.s - s))) best = p;
      if (best) rows.push(row(b.ids, { ...best, est: b.est }, 'runs along the slice'));
    }
    const seen = new Set();
    const lines = rows.sort((a, b) => b.z - a.z).filter((q) => !seen.has(q.html) && seen.add(q.html)).map((q) => q.html);
    const sts = A.stations.filter((st) => Math.abs(st.s - s) < tol * 1.5)
      .map((st) => `<div class="lv"><i style="background:#fff;box-shadow:inset 0 0 0 2px ${INK}"></i><span><b>${esc(st.name)}</b>${st.depth > 3 ? ` · deepest platform ${Math.round(st.depth)} m down` : ''}</span></div>`);
    const wet = A.river[Math.round((s / L) * N)];
    tip.innerHTML = `<b>${s < 1000 ? Math.round(s) + ' m' : (s / 1000).toFixed(2) + ' km'} along</b><div>${wet ? 'River Thames' : `Ground ${Math.round(A.groundAt(s))} m above sea level`}</div>${sts.join('')}${lines.join('')}`;
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = (e.clientX + 12 + tw > innerWidth - 8 ? Math.max(0, e.clientX - tw - 24) : e.clientX) + 'px';
    tip.style.top = (e.clientY + 12 + th > innerHeight - 8 ? Math.max(0, e.clientY - th - 24) : e.clientY) + 'px';
    opts.onCursor?.(A.slice.pointAt(s));
  };
  svg.onpointerleave = (e) => { if (e.pointerType === 'mouse') hide(); };

  return { L, deepest, exag, trueScale };
}
