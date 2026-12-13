// Network model: what was open, called what, and coloured how, in any year.

export const LINE_ORDER = [
  'metropolitan', 'hammersmith', 'circle', 'district', 'gncr', 'csl', 'ccehr', 'northern', 'central',
  'bakerloo', 'piccadilly', 'jubilee', 'victoria', 'waterloo', 'eastlondon', 'elizabeth', 'tflrail',
  'dlr', 'overground', 'lioness', 'mildmay', 'windrush', 'weaver', 'suffragette', 'liberty',
];

export const isOpen = (a, b, y) => a <= y && (b === null || b === undefined || y < b);

// Centre of the "diagram" squeeze: roughly between Holborn and Bank.
const C = { lon: -0.1160, lat: 51.5130 };
const KX = Math.cos(51.5 * Math.PI / 180) * 111.32; // km per degree lon
const KY = 110.54;

/** Beck-style distortion: stretch the centre, squash the suburbs. */
export function morph(lon, lat, m) {
  if (m <= 0) return [lon, lat];
  const dx = (lon - C.lon) * KX, dy = (lat - C.lat) * KY;
  const r = Math.hypot(dx, dy);
  if (r < 1e-6) return [lon, lat];
  const f = (2.1 * r) / (1 + r / 6.5);           // km
  const s = 1 + m * (f / r - 1);
  return [C.lon + (dx * s) / KX, C.lat + (dy * s) / KY];
}

// At 100% diagram, bends smaller than this (km, in the stretched diagram) are ironed out,
// so lines run nearly straight from station to station, as on a diagram.
const DIAGRAM_TOL_KM = 0.6;

/** Douglas–Peucker: mark in `keep` the points of p[a..b] needed to stay within tol km. */
function simplify(p, a, b, tol, keep) {
  keep[a] = keep[b] = 1;
  if (b - a < 2) return;
  const dx = (p[b][0] - p[a][0]) * KX, dy = (p[b][1] - p[a][1]) * KY, L = Math.hypot(dx, dy);
  let far = -1, fd = tol;
  for (let i = a + 1; i < b; i++) {
    const px = (p[i][0] - p[a][0]) * KX, py = (p[i][1] - p[a][1]) * KY;
    const d = L ? Math.abs(px * dy - py * dx) / L : Math.hypot(px, py);
    if (d > fd) { fd = d; far = i; }
  }
  if (far > 0) { simplify(p, a, far, tol, keep); simplify(p, far, b, tol, keep); }
}

// Lines side by side. Where several lines share a piece of track, map2d shifts each one sideways by its `off`, in
// line widths (MapLibre's line-offset: to the right of the way the piece is drawn). Pieces are drawn either way
// round, and lines join and leave bundles at the joints between pieces, so the offsets come from the network's
// shape: which ends meet (within SNAP km), which way each end leaves its joint (towards a point TAN km in), and
// which pieces a line runs straight through at a joint (their ends point more than ~100° apart: THRU). Where a line
// has to change its offset, the step is put under a station's dot (one within DOT km of the joint), which hides it.
const SNAP = 0.012, TAN = 0.04, THRU = -0.2, DOT = 0.005;

/** The joints between pieces of track, the through pairs at each, and a flip (s: ±1) for every piece so that its
 *  "right" is the same side as its neighbours' through every joint, as far as the network allows: the joints that
 *  carry the most lines in common are settled first (worked out once). thru[2f+e]: the pieces that run on from
 *  end e of piece f, straightest first, each with rel = ±1, how an offset carries over (in the flipped frames).
 *  dots[2f+e]: when a station's dot covers that end, as [line, from, to] (null: never). */
function bundleTopology(F, stations) {
  const n = F.length, E = 2 * n;
  const ex = new Float64Array(E), ey = new Float64Array(E), tx = new Float64Array(E), ty = new Float64Array(E);
  const len = new Float64Array(n), up = Int32Array.from({ length: E }, (_, i) => i), grid = new Map();
  const find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  F.forEach((f, i) => {
    const c = f.c, m = c.length;
    for (let j = 1; j < m; j++) len[i] += Math.hypot((c[j][0] - c[j - 1][0]) * KX, (c[j][1] - c[j - 1][1]) * KY);
    for (let e = 0; e < 2; e++) {
      const k = 2 * i + e, p = c[e ? m - 1 : 0];
      let q = p;
      for (let j = 1, d = 0; j < m && d < TAN; j++) {
        const a = c[e ? m - j : j - 1]; q = c[e ? m - 1 - j : j];
        d += Math.hypot((q[0] - a[0]) * KX, (q[1] - a[1]) * KY);
      }
      const dx = (q[0] - p[0]) * KX, dy = (q[1] - p[1]) * KY, L = Math.hypot(dx, dy) || 1;
      ex[k] = p[0] * KX; ey[k] = p[1] * KY; tx[k] = dx / L; ty[k] = dy / L;
      const gx = Math.floor(ex[k] / SNAP), gy = Math.floor(ey[k] / SNAP);
      for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) {
        for (const o of grid.get((gx + u) * 1e6 + gy + v) || []) if (Math.hypot(ex[o] - ex[k], ey[o] - ey[k]) < SNAP) up[find(o)] = find(k);
      }
      const gk = gx * 1e6 + gy;
      if (grid.has(gk)) grid.get(gk).push(k); else grid.set(gk, [k]);
    }
  });
  const dots = new Array(E).fill(null);
  for (const st of stations) {
    const x = st.ll[0] * KX, y = st.ll[1] * KY, gx = Math.floor(x / SNAP), gy = Math.floor(y / SNAP);
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) {
      for (const k of grid.get((gx + u) * 1e6 + gy + v) || []) {
        if (Math.hypot(ex[k] - x, ey[k] - y) >= DOT) continue;
        for (const [id, ivs] of Object.entries(st.o)) for (const [a, b] of ivs) (dots[k] ||= []).push([id, a, b]);
      }
    }
  }
  const at = new Map();
  for (let k = 0; k < E; k++) { const r = find(k); if (at.has(r)) at.get(r).push(k); else at.set(r, [k]); }
  const ever = F.map((f) => new Set(f.o.map((o) => o[0])));
  const thru = Array.from({ length: E }, () => []), cons = [];
  for (const ks of at.values()) for (const a of ks) for (const b of ks) {
    const dot = tx[a] * tx[b] + ty[a] * ty[b];
    if (a === b || dot >= THRU) continue;
    // c: how an offset carries over in the pieces' own drawing frames (-1 where both run into, or out of, the joint)
    const c = (a & 1) === (b & 1) ? -1 : 1;
    thru[a].push({ k: b, g: b >> 1, e: b & 1, c, dot, rel: c });
    if (a < b) { let w = 0; for (const id of ever[a >> 1]) if (ever[b >> 1].has(id)) w++; cons.push([a >> 1, b >> 1, c, w - dot * 0.01]); }
  }
  // the flips: a union-find that keeps each piece's parity to its root, taking the heaviest constraints first
  const pu = Int32Array.from({ length: n }, (_, i) => i), par = new Int8Array(n).fill(1);
  const root = (i) => { let s = 1; while (pu[i] !== i) { s *= par[i]; i = pu[i]; } return [i, s]; };
  cons.sort((p, q) => q[3] - p[3]);
  for (const [a, b, c] of cons) {
    const [ra, sa] = root(a), [rb, sb] = root(b);
    if (ra !== rb) { pu[rb] = ra; par[rb] = sa * sb * c; }
  }
  const s = Int8Array.from({ length: n }, (_, i) => root(i)[1]);
  for (let k = 0; k < E; k++) for (const t of thru[k]) { t.rel = t.c * s[k >> 1] * s[t.g]; }
  for (const T of thru) T.sort((p, q) => p.dot - q.dot);
  return { tx, ty, thru, s, len, dots };
}

// relaxing the offsets: at most this many rounds (they stop once nothing moves by 0.002), the pull back towards
// the middle of a bundle per km of piece, the furthest any line may stray from its track (line widths), and how
// many pieces away from a bundle a lone line may still lean. A line holds to its offset on the next piece B_OPEN
// strongly across an open joint, where a step shows, and only B_DOT across a joint under a station's dot
const B_ROUNDS = 14, B_PULL = 0.6, B_MAX = 2, B_HOPS = 6, B_OPEN = 8, B_DOT = 0.6;

/** Each line's offset on each piece of track in one epoch (ids: each piece's lines), in the pieces' drawing frames:
 *  { base, o }, line i of piece f at o[base[f] + i].
 *  Order: each pair of lines sharing a run of pieces keeps the side they part company on (the one that branches
 *  off to the left stays left); if the run's ends disagree the pair has to cross somewhere, and that is where they
 *  part at the gentler angle, never while they run together. Pairs that never part keep LINE_ORDER.
 *  Offsets: a few rounds of moving every line towards the offset it has on the pieces it runs on from (much more
 *  so where no station dot covers the joint: shown(d) says whether an entry of T.dots is showing), then the nearest
 *  offsets in that order at least one line width apart (so where three lines split 2 + 1, the two keep their places
 *  and leave a gap), with a gentle pull back to the middle on long pieces. About 0.15 ms an epoch on a desktop
 *  (0.3 ms for today's network), 0.7 ms on a phone. */
function bundleOffsets(T, ids, order, shown) {
  const { tx, ty, thru, s, len, dots } = T, n = ids.length;
  const base = new Int32Array(n + 1);
  for (let f = 0; f < n; f++) base[f + 1] = base[f] + ids[f].length;
  const N = base[n], o = new Float64Array(N);
  // pref[f][i*m+j]: the sign wanted for o[i] - o[j] on piece f (2: not worked out yet). Each pair of lines is
  // settled once for each run of pieces they share (joined through joints, branches and all): every end where
  // they part votes, by how sharply they part, for the side each leaves on (looking out of the run, the one
  // that turns more to the left goes left), so they never swap places inside the run
  const pref = new Array(n), lone = new Int8Array(n).fill(-1), live = [];
  for (let f = 0; f < n; f++) if (ids[f].length > 1) { pref[f] = new Int8Array(ids[f].length ** 2).fill(2); lone[f] = 0; live.push(f); }
  const run = [];
  for (const f of live) {
    const L = ids[f], m = L.length;
    for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) {
      if (pref[f][i * m + j] !== 2) continue;
      const L1 = L[i], L2 = L[j];
      let vote = 0;
      run.length = 0; run.push(f, 1); pref[f][i * m + j] = 0;
      for (let q = 0; q < run.length; q += 2) {
        const g = run[q], sg = run[q + 1];
        for (let k = 2 * g; k < 2 * g + 2; k++) {
          let c1 = null, c2 = null, on = false;
          for (const t of thru[k]) {
            const I = ids[t.g], a = I.indexOf(L1), b = I.indexOf(L2);
            if (a >= 0 && b >= 0) {
              on = true;
              const P = pref[t.g], mm = I.length;
              if (P[a * mm + b] === 2) { P[a * mm + b] = 0; run.push(t.g, sg * t.rel); }
            } else if (a >= 0) c1 ||= t; else if (b >= 0) c2 ||= t;
          }
          if (on || !c1 || !c2) continue;
          // they part here: the angles each turns through, left positive, looking out of the run
          const wx = -tx[k], wy = -ty[k];
          const d = Math.atan2(wx * ty[c1.k] - wy * tx[c1.k], wx * tx[c1.k] + wy * ty[c1.k])
            - Math.atan2(wx * ty[c2.k] - wy * tx[c2.k], wx * tx[c2.k] + wy * ty[c2.k]);
          // left, looking out, is a smaller offset if that's the way g is drawn
          if (Math.abs(d) > 0.03) vote -= d * (k & 1 ? 1 : -1) * s[g] * sg;
        }
      }
      const p = vote > 1e-9 ? 1 : vote < -1e-9 ? -1 : 0;
      for (let q = 0; q < run.length; q += 2) {
        const g = run[q], I = ids[g], mm = I.length, a = I.indexOf(L1), b = I.indexOf(L2);
        pref[g][a * mm + b] = p * run[q + 1]; pref[g][b * mm + a] = -p * run[q + 1];
      }
    }
  }
  // the pieces worth relaxing: the bundles, and the pieces a few joints out along the lines that leave them
  for (let q = 0; q < live.length; q++) {
    const f = live[q];
    if (lone[f] >= B_HOPS) continue;
    for (let k = 2 * f; k < 2 * f + 2; k++) for (const t of thru[k]) {
      if (lone[t.g] < 0 && ids[t.g].some((id) => ids[f].includes(id))) { lone[t.g] = lone[f] + 1; live.push(t.g); }
    }
  }
  live.sort((a, b) => a - b);
  // each of their entries' neighbours: the same line on the pieces that run on from either end (entry b + i:
  // nbI/nbR/nbW from nbS[b + i] to nbS[b + i + 1]; the other pieces' lines stay on their tracks)
  const nbS = new Int32Array(N + 1), nbI = [], nbR = [], nbW = [];
  for (const f of live) {
    const L = ids[f], d0 = dots[2 * f], d1 = dots[2 * f + 1];
    const w0 = d0 && d0.some(shown) ? B_DOT : B_OPEN, w1 = d1 && d1.some(shown) ? B_DOT : B_OPEN;
    for (let i = 0; i < L.length; i++) {
      nbS[base[f] + i] = nbI.length;
      for (let k = 2 * f; k < 2 * f + 2; k++) for (const t of thru[k]) {
        const j = ids[t.g].indexOf(L[i]);
        if (j >= 0) { nbI.push(base[t.g] + j); nbR.push(t.rel); nbW.push(k & 1 ? w1 : w0); }
      }
      nbS[base[f] + i + 1] = nbI.length;
    }
  }
  // an order for piece f's lines that keeps every pair's side, otherwise by target (t) and then LINE_ORDER
  const t = new Float64Array(8), w = new Float64Array(8), rk = new Int32Array(8), used = new Uint8Array(8);
  const sv = new Float64Array(8), sw = new Float64Array(8), sc = new Int32Array(8), vb = new Float64Array(8);
  const before = (L, i, j) => t[i] < t[j] - 1e-6 || (t[i] <= t[j] + 1e-6 && (order[L[i]] ?? 99) < (order[L[j]] ?? 99));
  const rank = (f, L, m) => {
    const P = pref[f];
    used.fill(0);
    for (let r = 0; r < m; r++) {
      let best = -1, any = -1;
      for (let i = 0; i < m; i++) {
        if (used[i]) continue;
        if (any < 0 || before(L, i, any)) any = i;
        let free = true;
        for (let j = 0; j < m; j++) if (j !== i && !used[j] && P[i * m + j] > 0) { free = false; break; }
        if (free && (best < 0 || before(L, i, best))) best = i;
      }
      if (best < 0) best = any;   // the sides go round in a circle: the best by target
      used[best] = 1; rk[r] = best;
    }
  };
  // start centred, in order; a bundle whose every pair has its side keeps that order (ord) all through
  const ord = new Int8Array(N), fixed = new Uint8Array(n);
  for (const f of live) {
    const L = ids[f], m = L.length, P = pref[f];
    if (m < 2) continue;
    t.fill(0); rank(f, L, m);
    fixed[f] = 1;
    for (let r = 0; r < m; r++) {
      o[base[f] + rk[r]] = r - (m - 1) / 2; ord[base[f] + r] = rk[r];
      for (let r2 = r + 1; r2 < m; r2++) if (P[rk[r] * m + rk[r2]] >= 0) fixed[f] = 0;
    }
  }
  for (let it = 0, moved = 1; it < B_ROUNDS && moved > 0.002; it++) {
    moved = 0;
    for (const f of live) {
      const L = ids[f], m = L.length, b = base[f], lam = B_PULL * len[f];
      for (let i = 0; i < m; i++) {
        let num = 0, den = 0;
        for (let q = nbS[b + i]; q < nbS[b + i + 1]; q++) { num += nbW[q] * nbR[q] * o[nbI[q]]; den += nbW[q]; }
        t[i] = den ? num / den : 0; w[i] = den;
      }
      if (m === 1) {
        const v = Math.max(-B_MAX, Math.min(B_MAX, (w[0] * t[0]) / (w[0] + lam || 1)));
        moved = Math.max(moved, Math.abs(v - o[b])); o[b] = v;
        continue;
      }
      if (fixed[f]) for (let r = 0; r < m; r++) rk[r] = ord[b + r]; else rank(f, L, m);
      // the targets in that order, each mixed with its place in a centred bundle, then the nearest offsets at
      // least 1 apart: x[r] - r is non-decreasing, so pool adjacent violators of (target - r)
      let top = 0;
      for (let r = 0; r < m; r++) {
        const i = rk[r], W = w[i] + lam || 1;
        sv[top] = w[i] * t[i] + lam * (r - (m - 1) / 2) - r * W; sw[top] = W; sc[top] = 1; top++;
        while (top > 1 && sv[top - 2] / sw[top - 2] > sv[top - 1] / sw[top - 1]) {
          top--; sv[top - 1] += sv[top]; sw[top - 1] += sw[top]; sc[top - 1] += sc[top];
        }
      }
      for (let p = 0, r = 0; p < top; p++) for (let c = 0; c < sc[p]; c++, r++) vb[r] = sv[p] / sw[p] + r;
      // and no further than B_MAX from the track
      const sh = vb[m - 1] > B_MAX ? B_MAX - vb[m - 1] : vb[0] < -B_MAX ? -B_MAX - vb[0] : 0;
      for (let r = 0; r < m; r++) { const v = vb[r] + sh; moved = Math.max(moved, Math.abs(v - o[b + rk[r]])); o[b + rk[r]] = v; }
    }
  }
  // back in each piece's own drawing frame, rounded so that a year that changes nothing nearby sends nothing new
  for (const f of live) for (let i = base[f]; i < base[f + 1]; i++) o[i] = Math.round(o[i] * s[f] * 100) / 100 || 0;
  return { base, o };   // line i of piece f: o[base[f] + i]
}

export class Network {
  constructor(data) {
    this.lines = data.lines;
    this.features = data.features;
    this.stations = data.stations;
    this.events = data.events;
    this.attribution = data.attribution;
    this.order = Object.fromEntries(LINE_ORDER.map((k, i) => [k, i]));
    for (const f of this.features) {
      f.o.sort((a, b) => (this.order[a[0]] ?? 99) - (this.order[b[0]] ?? 99));
    }
    // The years in which something changes, for the lines and for the stations (an opening, a closure,
    // a renaming). Between two of them every year looks the same, so per-year work is cached by "epoch":
    // how many change years have come by then. Playing the years only rebuilds when something happens.
    const ly = new Set(), sy = new Set();
    for (const f of this.features) for (const [, a, b] of f.o) { ly.add(a); if (b != null) ly.add(b); }
    // each station's own change years too: its feature in stationsGeoJSON only changes in those (_stationAt)
    this._stOwn = this.stations.map((st) => {
      const s = new Set();
      for (const ivs of Object.values(st.o)) for (const [a, b] of ivs) { s.add(a); if (b != null) s.add(b); }
      for (const [until] of st.old || []) s.add(until);
      for (const y of s) sy.add(y);
      return [...s].sort((a, b) => a - b);
    });
    this._lineYears = [...ly].sort((a, b) => a - b);
    this._stYears = [...sy].sort((a, b) => a - b);
    this._memo = new Map();
  }

  /** Which epoch a year falls in: how many of the (sorted) change years ys are at or before it. */
  _epoch(ys, year) {
    let lo = 0, hi = ys.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ys[mid] <= year) lo = mid + 1; else hi = mid; }
    return lo;
  }
  /** A cache key for the line groups on show (main.js changes its Set in place). */
  _gk(groups) { return [...groups].sort().join(); }
  /** fn() once per key (a small cache of per-year results that don't hold on to much). */
  _cached(key, fn) {
    let v = this._memo.get(key);
    if (v === undefined) {
      if (this._memo.size > 2000) this._memo.clear();
      this._memo.set(key, (v = fn()));
    }
    return v;
  }

  static async load(url) {
    const res = await fetch(url);
    return new Network(await res.json());
  }

  group(id) { return this.lines[id]?.group ?? 'tube'; }
  color(id) { return this.lines[id]?.color ?? '#888'; }

  lineName(id, year) {
    const names = this.lines[id]?.names ?? [[0, id]];
    let n = names[0][1];
    for (const [y, name] of names) if (y <= year) n = name;
    return n;
  }

  stationName(st, year) {
    if (st.old) for (const [until, name] of st.old) if (year < until) return name;
    return st.n;
  }

  /** Identities shown on a feature in a year (deduped, in map order). */
  active(f, year, groups) {
    const out = [];
    for (const [id, a, b] of f.o) {
      if (isOpen(a, b, year) && groups.has(this.group(id)) && !out.includes(id)) out.push(id);
    }
    return out;
  }

  /** Identities that once ran here but have gone (for ghost lines). */
  gone(f, year, groups) {
    const out = [];
    for (const [id, a, b] of f.o) {
      if (b !== null && b <= year && groups.has(this.group(id)) && !out.includes(id)) out.push(id);
    }
    return out;
  }

  /** Of the identities gone from a feature, the one that ran there last (it colours the ghost). */
  lastGone(f, year, groups) {
    let best = null, at = -Infinity;
    for (const [id, , b] of f.o) {
      if (b !== null && b <= year && b > at && groups.has(this.group(id))) { best = id; at = b; }
    }
    return best;
  }

  /** The line a closed station was last served by, in a year (null if none had closed by then). */
  stationLastLine(st, year, groups) {
    let best = null, at = -Infinity;
    for (const [id, ivs] of Object.entries(st.o)) {
      if (!groups.has(this.group(id))) continue;
      for (const [, b] of ivs) if (b !== null && b <= year && b > at) { best = id; at = b; }
    }
    return best;
  }

  stationLines(st, year, groups) {
    const out = [];
    for (const [id, ivs] of Object.entries(st.o)) {
      if (!groups.has(this.group(id))) continue;
      if (ivs.some(([a, b]) => isOpen(a, b, year))) out.push(id);
    }
    return out.sort((a, b) => (this.order[a] ?? 99) - (this.order[b] ?? 99));
  }

  stationEverClosed(st, year, groups) {
    let had = false;
    for (const [id, ivs] of Object.entries(st.o)) {
      if (!groups.has(this.group(id))) continue;
      if (ivs.some(([a, b]) => b !== null && b <= year)) had = true;
    }
    return had;
  }

  /** Where stations sit along a feature, as [segment index, fraction], in order (worked out once). */
  _stops(f) {
    if (f._stops) return f._stops;
    const c = f.c, out = [], pad = 0.003;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of c) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    for (const st of this.stations) {
      const [sx, sy] = st.ll;
      if (sx < x0 - pad || sx > x1 + pad || sy < y0 - pad || sy > y1 + pad) continue;
      let best = null;
      for (let i = 1; i < c.length; i++) {
        const ax = (c[i - 1][0] - sx) * KX, ay = (c[i - 1][1] - sy) * KY;
        const dx = (c[i][0] - c[i - 1][0]) * KX, dy = (c[i][1] - c[i - 1][1]) * KY, L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
        const d = Math.hypot(ax + dx * t, ay + dy * t);
        if (!best || d < best[2]) best = [i, t, d];
      }
      if (best && best[2] < 0.15) out.push(best);
    }
    return (f._stops = out.sort((a, b) => a[0] - b[0] || a[1] - b[1]));
  }

  /** A feature's line for morph m: squeezed like the stations and, the more diagram-like,
   *  the straighter it runs between them (cached, so playing the years at one morph is cheap). */
  diagramCoords(f, m) {
    if (m <= 0) return f.c;
    if (f._dm === m) return f._dc;
    const pts = [], fixed = [], stops = this._stops(f), c = f.c;
    for (let i = 0, k = 0; i < c.length; i++) {
      // the station's foot on the track stays put, so the line still runs through its dot
      for (; k < stops.length && stops[k][0] === i; k++) {
        const t = stops[k][1];
        pts.push(morph(c[i - 1][0] + (c[i][0] - c[i - 1][0]) * t, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t, m));
        fixed.push(true);
      }
      pts.push(morph(c[i][0], c[i][1], m));
      fixed.push(i === 0 || i === c.length - 1);
    }
    const keep = new Uint8Array(pts.length);
    for (let a = 0, b = 1; b < pts.length; b++) if (fixed[b]) { simplify(pts, a, b, DIAGRAM_TOL_KM * m * m, keep); a = b; }
    f._dm = m;
    return (f._dc = pts.filter((_, i) => keep[i]));
  }

  /** The lines open in a year, as GeoJSON (with the ghosts of closed ones). While nothing changes from one year
   *  to the next, the same object comes back, so Map2D can tell there's nothing new to draw. */
  linesGeoJSON(year, groups, m = 0, ghosts = true) {
    const key = `${this._epoch(this._lineYears, year)}|${this._gk(groups)}|${m}|${ghosts ? 1 : 0}`;
    if (this._linesKey !== key) { this._linesKey = key; this._lines = this._linesGeoJSON(year, groups, m, ghosts); }
    return this._lines;
  }
  _linesGeoJSON(year, groups, m, ghosts) {
    const feats = [], all = this.features.map((f) => this.active(f, year, groups)), off = this._offsets(year, groups, all);
    for (let fi = 0; fi < this.features.length; fi++) {
      const f = this.features[fi], ids = all[fi];
      ids.forEach((id, i) => {
        feats.push({ type: 'Feature', properties: { line: id, color: this.color(id), off: off.o[off.base[fi] + i] },
          geometry: { type: 'LineString', coordinates: this.diagramCoords(f, m) } });
      });
      if (ghosts && ids.length === 0) {
        const g = this.lastGone(f, year, groups);
        if (g) feats.push({ type: 'Feature', properties: { line: g, color: this.color(g), ghost: 1, off: 0 },
          geometry: { type: 'LineString', coordinates: this.diagramCoords(f, m) } });
      }
    }
    return { type: 'FeatureCollection', features: feats };
  }
  /** Each piece of track's line offsets in a year (all: each piece's lines then), worked out once per epoch and set
   *  of railways (bundleOffsets; the morph and the ghosts don't change them). The station dots that may hide a step
   *  are those open as the epoch begins, so every year of it gets the same answer. */
  _offsets(year, groups, all) {
    const k = this._epoch(this._lineYears, year), key = `${k}|${this._gk(groups)}`;
    if (this._offKey !== key) {
      this._offKey = key;
      const from = k > 0 ? this._lineYears[k - 1] : year;
      const shown = (d) => isOpen(d[1], d[2], from) && groups.has(this.group(d[0]));
      this._off = bundleOffsets((this._bundles ||= bundleTopology(this.features, this.stations)), all, this.order, shown);
    }
    return this._off;
  }

  /** The stations in a year, as GeoJSON (the same object again while nothing changes, as linesGeoJSON). */
  stationsGeoJSON(year, groups, m = 0, ghosts = true) {
    const key = `${this._epoch(this._stYears, year)}|${this._gk(groups)}|${m}|${ghosts ? 1 : 0}`;
    if (this._stKey !== key) { this._stKey = key; this._sts = this._stationsGeoJSON(year, groups, m, ghosts); }
    return this._sts;
  }
  _stationsGeoJSON(year, groups, m, ghosts) {
    // Playing the years, most stations stay as they were: each one's feature (or its absence) is kept with the span of
    // years it holds for, and only worked out again once the year leaves that span. A kept feature is the same object,
    // so Map2D skips it at once (see _send). All of them start again for other railways, morph or ghosts.
    const ck = `${this._gk(groups)}|${m}|${ghosts ? 1 : 0}`;
    if (this._stCk !== ck) { this._stCk = ck; this._stC = new Array(this.stations.length).fill(null); }
    const C = this._stC, feats = [];
    for (let idx = 0; idx < this.stations.length; idx++) {
      let c = C[idx];
      if (c === null || year < c.lo || year >= c.hi) c = C[idx] = this._stationAt(idx, year, groups, m, ghosts);
      if (c.f) feats.push(c.f);
    }
    return { type: 'FeatureCollection', features: feats };
  }
  /** Station idx's feature in a year (f: null if it isn't shown), and the years [lo, hi) it's the same for. */
  _stationAt(idx, year, groups, m, ghosts) {
    const st = this.stations[idx], ys = this._stOwn[idx], k = this._epoch(ys, year);
    const lo = k > 0 ? ys[k - 1] : -Infinity, hi = k < ys.length ? ys[k] : Infinity;
    const ids = this.stationLines(st, year, groups);
    let ghost = 0;
    if (!ids.length) {
      if (!ghosts || !this.stationEverClosed(st, year, groups)) return { lo, hi, f: null };
      ghost = 1;
    }
    const [x, y] = m > 0 ? morph(st.ll[0], st.ll[1], m) : st.ll;
    const props = { name: this.stationName(st, year), n: ids.length, ghost, color: ids.length ? this.color(ids[0]) : '#999' };
    if (ghost) props.gc = this.color(this.stationLastLine(st, year, groups)); // its ring takes the colour of its last line
    return { lo, hi, f: { type: 'Feature', id: idx, properties: props, geometry: { type: 'Point', coordinates: [x, y] } } };
  }

  activeLineIds(year, groups) {
    const ids = this._cached(`ids|${this._epoch(this._lineYears, year)}|${this._gk(groups)}`, () => {
      const s = new Set();
      for (const f of this.features) for (const id of this.active(f, year, groups)) s.add(id);
      return [...s].sort((a, b) => (this.order[a] ?? 99) - (this.order[b] ?? 99));
    });
    return ids.slice();
  }

  /** The first year a line (an identity) ran anywhere. */
  firstYear(id) {
    this._first ||= new Map();
    let y = this._first.get(id);
    if (y === undefined) {
      y = Infinity;
      for (const f of this.features) for (const o of f.o) if (o[0] === id && o[1] < y) y = o[1];
      this._first.set(id, y);
    }
    return y;
  }

  countStations(year, groups) {
    return this._cached(`ns|${this._epoch(this._stYears, year)}|${this._gk(groups)}`, () => {
      let n = 0;
      for (const st of this.stations) if (this.stationLines(st, year, groups).length) n++;
      return n;
    });
  }

  /** Route length open in a year, km (each piece of track counted once). */
  lengthKm(year, groups) {
    return this._cached(`km|${this._epoch(this._lineYears, year)}|${this._gk(groups)}`, () => this._lengthKm(year, groups));
  }
  _lengthKm(year, groups) {
    let L = 0;
    for (const f of this.features) {
      if (!this.active(f, year, groups).length) continue;
      if (f._len === undefined) {
        f._len = 0;
        for (let i = 1; i < f.c.length; i++) {
          f._len += Math.hypot((f.c[i][0] - f.c[i - 1][0]) * KX, (f.c[i][1] - f.c[i - 1][1]) * KY);
        }
      }
      L += f._len;
    }
    return L;
  }

  eventFor(year) {
    let e = null;
    for (const ev of this.events) if (ev[0] <= year) e = ev;
    return e;
  }
}
