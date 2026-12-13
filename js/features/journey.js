// Journey through time: plan a trip between two stations in any year since 1863, on that year's network,
// and see how the same trip changed as the network grew ("Through the years").
//
// How it works
// - Once, in idle slices the first time it's opened: each line's track (the stretches in data/network.json,
//   joined end to end) becomes a small graph, with every station that line ever served placed along it.
// - Per year, cached by "epoch" (the network only changes in years when something opens or closes): from each
//   station, follow the track open that year to the next open station on the same line. Junctions are only
//   followed the way a train can take them (no hairpins); stations closed that year are run through, and
//   closed ("ghost") stations are ordinary stops in the years they were open.
// - Routing: Dijkstra with a binary heap over "arrived at a station along stretch E" states, so changing line,
//   or changing direction or branch on the same line, counts as a change.
// - Times come from the simple model below. They are estimates, never timetables, and labelled so.
import { morph, isOpen } from '../network.js';

// ------------------------------------------------------------------ the time model
// Each kind of train: v = running speed between stations (km/h); stop = seconds lost braking and pulling away
// at each stop; dwell = seconds standing at each station; wait = average wait for a train (min, half the gap).
export const KINDS = {
  steam: { v: 34, stop: 30, dwell: 40, wait: 5, name: 'steam trains' },
  country: { v: 50, stop: 40, dwell: 45, wait: 15, name: 'steam out in the country' },
  tram: { v: 18, stop: 30, dwell: 60, wait: 40, name: 'the Brill Tramway' },
  loco: { v: 26, stop: 25, dwell: 40, wait: 4, name: 'early electric locomotives' },
  early: { v: 40, stop: 25, dwell: 35, wait: 3, name: 'early electric trains' },
  sub: { v: 45, stop: 20, dwell: 30, wait: 3, name: 'modern sub-surface trains' },
  tube: { v: 50, stop: 20, dwell: 30, wait: 2.5, name: 'modern tube trains' },
  fast: { v: 60, stop: 20, dwell: 30, wait: 2, name: 'automatic trains' },
  dlr: { v: 40, stop: 15, dwell: 25, wait: 4, name: 'DLR trains' },
  over: { v: 55, stop: 25, dwell: 35, wait: 6, name: 'Overground trains' },
  rail: { v: 80, stop: 30, dwell: 45, wait: 3, name: 'Elizabeth line trains' },
};
// Changing trains: walking between platforms (min), then the wait for the next train (its kind's wait).
export const CHANGE = {
  level: 1.5,       // platforms at the same level (often across the platform)
  base: 2.5,        // otherwise...
  mPerMin: 12,      // ...plus a minute for every 12 m of height between them (stairs, escalators)
  climbMax: 3,
  unknown: 3,       // when the platform levels aren't known
  lifts: 1.5,       // extra before 1930 at deep tube stations: waiting for the lift (escalators spread from 1911)
  liftsUntil: 1930,
  platform: 1.5,    // same line, other direction or branch
  bias: 3,          // added only when choosing: a route with fewer changes wins when times are close
};
// Walking between nearby stations: on foot at 4.5 km/h, streets 30% longer than the crow flies, plus a minute
export const WALK = { kmh: 4.5, detour: 1.3, extra: 1 };
// a train carries on through a station if it turns less than ~120° there (the drawn track can kink at a station:
// the Northern's Bank branch turns ~100° at Euston); changing branch or direction turns ~145° or more
const TURN_OK = -0.5;
// ...and where stretches meet only some of the others (Kennington: f.joins, from history.py JOINS), only on to those
const joins = (f, g) => f === g || !f.joins || !g.joins || f.joins.includes(g.id);
const SUBSURFACE = new Set(['metropolitan', 'district', 'circle', 'hammersmith', 'eastlondon']);
const OVER = new Set(['overground', 'lioness', 'mildmay', 'windrush', 'weaver', 'suffragette', 'liberty']);
const TRAM = new Set(['Brill', 'Wood Siding', 'Wotton', 'Westcott', 'Waddesdon Road']);

/** Which kind of train ran on stretch e in a year. */
export function kindOf(L, y, mid = 0, tram = false) {
  if (tram) return KINDS.tram;
  if (L === 'dlr') return KINDS.dlr;
  if (L === 'elizabeth' || L === 'tflrail') return KINDS.rail;
  if (OVER.has(L)) return KINDS.over;
  if (SUBSURFACE.has(L)) {
    // the Metropolitan's country lines: electric to Rickmansworth from 1925, steam beyond it until 1961
    if (L === 'metropolitan' && ((mid < -0.47 && y < 1961) || (mid < -0.34 && y < 1925))) return KINDS.country;
    if (y < (L === 'eastlondon' ? 1913 : 1905)) return KINDS.steam;
    return y < 1938 ? KINDS.early : KINDS.sub;
  }
  if (L === 'csl' || (L === 'central' && y < 1903)) return KINDS.loco;
  if ((L === 'victoria' && y >= 1968) || (L === 'jubilee' && y >= 1999)) return KINDS.fast;
  return y < 1938 ? KINDS.early : KINDS.tube;
}
const ERA_YEARS = [1903, 1905, 1913, 1925, 1930, 1938, 1961, 1968, 1999];
const kindE = (e, y) => kindOf(e.L, y, e.mid, e.tram);
const rideMin = (e, k) => (e.len / k.v) * 60 + k.stop / 60;
const walkMin = (km) => (km * WALK.detour / WALK.kmh) * 60 + WALK.extra;

// ------------------------------------------------------------------ geometry
const KX = Math.cos(51.5 * Math.PI / 180) * 111.32, KY = 110.54;   // km per degree
const dkm = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);
const SNAP = 0.03, NEAR = 0.15, END = 0.05;

// steps for Dijkstra's states: how each one was reached
const START = 0, START_WALK = 1, CONT = 2, CHANGE_LINE = 3, REVERSE = 4, PLATFORM = 5, WALKED = 6, ARRIVE = 7, END_WALK = 8, TRAIN = 9;

class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(id, c) {
    const k = this.k, v = this.v;
    let i = k.length; k.push(id); v.push(c);
    while (i > 0) { const p = (i - 1) >> 1; if (v[p] <= c) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = id; v[i] = c;
  }
  pop() {
    const k = this.k, v = this.v, top = k[0];
    this.cost = v[0];
    const lk = k.pop(), lc = v.pop(), n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let l = 2 * i + 1;
        if (l >= n) break;
        if (l + 1 < n && v[l + 1] < v[l]) l++;
        if (v[l] >= lc) break;
        k[i] = k[l]; v[i] = v[l]; i = l;
      }
      k[i] = lk; v[i] = lc;
    }
    return top;
  }
}

// ------------------------------------------------------------------ the engine (no DOM: also runs in Node for tests)
export class Engine {
  constructor(net, { yearMin = 1863, today = 2026 } = {}) {
    this.net = net; this.yearMin = yearMin; this.today = today;
    this.ready = false;
    this.E = []; this.Ekey = new Map();       // every station-to-station stretch ever found, shared by all years
    this.graphs = new Map();                  // `${epoch}|${mode}` -> { out: per station, the stretches leaving it }
  }

  /** The one-off work, as a generator: each yield is a safe place to pause (see drive()). */
  *prep() {
    if (this.ready) return;
    const F = this.net.features, S = this.net.stations;
    this.cum = new Array(F.length); this.box = new Array(F.length); this.len = new Float64Array(F.length);
    for (let fi = 0; fi < F.length; fi++) {
      const c = F[fi].c, cum = new Float64Array(c.length);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < c.length; i++) {
        if (i) cum[i] = cum[i - 1] + dkm(c[i - 1], c[i]);
        const [x, y] = c[i];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      this.cum[fi] = cum; this.len[fi] = cum[c.length - 1]; this.box[fi] = [x0, y0, x1, y1];
      if ((fi & 127) === 127) yield;
    }
    yield* this._places();
    yield* this._links();
    this.lineIds = [...new Set(F.flatMap((f) => f.o.map((o) => o[0])))];
    this.geo = {};
    for (const L of this.lineIds) { this.geo[L] = yield* this._lineGeo(L); yield; }
    const ys = new Set([this.yearMin]);
    const add = (a, b) => { if (a > this.yearMin) ys.add(a); if (b != null) ys.add(b); };
    for (const f of F) for (const o of f.o) add(o[1], o[2]);
    for (const st of S) for (const ivs of Object.values(st.o)) for (const [a, b] of ivs) add(a, b);
    this.epochs = [...ys].sort((a, b) => a - b);
    this.ready = true;
  }

  // ---- track geometry
  _project(fi, ll) {
    const c = this.net.features[fi].c, cum = this.cum[fi];
    let best = Infinity, at = 0;
    for (let i = 1; i < c.length; i++) {
      const ax = (ll[0] - c[i - 1][0]) * KX, ay = (ll[1] - c[i - 1][1]) * KY;
      const dx = (c[i][0] - c[i - 1][0]) * KX, dy = (c[i][1] - c[i - 1][1]) * KY, L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, (ax * dx + ay * dy) / L2)) : 0;
      const d = Math.hypot(ax - dx * t, ay - dy * t);
      if (d < best) { best = d; at = cum[i - 1] + (cum[i] - cum[i - 1]) * t; }
    }
    return [best, at];
  }
  _at(fi, pos) {
    const c = this.net.features[fi].c, cum = this.cum[fi], n = c.length;
    if (pos <= 0) return c[0];
    if (pos >= cum[n - 1]) return c[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= pos) lo = m; else hi = m; }
    const t = (pos - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
    return [c[lo][0] + (c[hi][0] - c[lo][0]) * t, c[lo][1] + (c[hi][1] - c[lo][1]) * t];
  }
  /** Unit heading (km space) leaving position pos of feature fi, forwards (s = 1) or backwards (s = -1). */
  _heading(fi, pos, s) {
    const len = this.len[fi], LOOK = 0.12;
    let a = this._at(fi, pos), b;
    const q = Math.max(0, Math.min(len, pos + s * LOOK));
    if (Math.abs(q - pos) >= 0.02) b = this._at(fi, q);
    else { b = a; a = this._at(fi, Math.max(0, Math.min(len, pos - s * LOOK))); }   // at the very end: carry on
    const x = (b[0] - a[0]) * KX, y = (b[1] - a[1]) * KY, m = Math.hypot(x, y) || 1;
    return [x / m, y / m];
  }
  /** The track of feature fi from position p0 to p1 (backwards if p1 < p0), as [lon, lat]s. */
  _slice(fi, p0, p1) {
    const c = this.net.features[fi].c, cum = this.cum[fi];
    const lo = Math.min(p0, p1), hi = Math.max(p0, p1), out = [this._at(fi, lo)];
    for (let i = 0; i < c.length; i++) if (cum[i] > lo && cum[i] < hi) out.push(c[i]);
    out.push(this._at(fi, hi));
    return p0 <= p1 ? out : out.reverse();
  }

  /** One line's track as a graph: nodes are stretch ends (joined where they meet) and stations along them.
   *  A generator (it yields now and then), returning the graph. */
  *_lineGeo(L) {
    const F = this.net.features, S = this.net.stations;
    const nodes = [], edges = [], feats = [], ends = [];
    for (let fi = 0; fi < F.length; fi++) {
      const ivs = F[fi].o.filter((o) => o[0] === L).map((o) => [o[1], o[2]]);
      if (ivs.length) feats.push({ fi, ivs, stops: [] });
    }
    const grid = new Map();   // ~40 m cells, so joining the ends is quick
    const clusterAt = (ll) => {
      const cx = Math.round(ll[0] / 0.0006), cy = Math.round(ll[1] / 0.0004);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const k of grid.get((cx + dx) + ',' + (cy + dy)) || []) if (dkm(nodes[k].ll, ll) < SNAP) return k;
      }
      const k = nodes.length, key = cx + ',' + cy;
      nodes.push({ ll, st: -1, e: [], deg: 0 });
      ends.push(k);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(k);
      return k;
    };
    for (const ft of feats) {
      const c = F[ft.fi].c, a = clusterAt(c[0]), b = clusterAt(c[c.length - 1]);
      nodes[a].deg++; nodes[b].deg++;
      ft.stops.push({ pos: 0, n: a }, { pos: this.len[ft.fi], n: b });
    }
    yield;
    // a branch that leaves part-way along another stretch: join it there
    let dangling = 0;
    for (const k of ends) {
      if (nodes[k].deg !== 1) continue;
      if (++dangling % 12 === 0) yield;
      const [x, y] = nodes[k].ll;
      for (const ft of feats) {
        if (ft.stops[0].n === k || ft.stops[1].n === k) continue;
        const bx = this.box[ft.fi];
        if (x < bx[0] - 0.001 || x > bx[2] + 0.001 || y < bx[1] - 0.001 || y > bx[3] + 0.001) continue;
        const [d, pos] = this._project(ft.fi, nodes[k].ll);
        if (d < SNAP && pos > SNAP && pos < this.len[ft.fi] - SNAP) ft.stops.push({ pos, n: k });
      }
    }
    yield;
    // every station this line ever served, where it sits along each stretch beside it. Part-way along a stretch,
    // only the stretches nearly as close as its nearest: a branch running past a station doesn't call there (the
    // Richmond line by Chiswick Park); the ends of stretches near it are its platforms, though (a terminus)
    for (let si = 0, done = 0; si < S.length; si++) {
      const st = S[si];
      if (!st.o[L]) continue;
      if (++done % 24 === 0) yield;
      const [x, y] = st.ll, near = [];
      let dmin = Infinity;
      for (const ft of feats) {
        const bx = this.box[ft.fi];
        if (x < bx[0] - 0.0025 || x > bx[2] + 0.0025 || y < bx[1] - 0.0015 || y > bx[3] + 0.0015) continue;
        const [d, pos] = this._project(ft.fi, st.ll);
        if (d > NEAR) continue;
        near.push([ft, d, pos]);
        if (d < dmin) dmin = d;
      }
      for (const [ft, d, pos] of near) {
        const len = this.len[ft.fi];
        const end = pos < END ? ft.stops[0] : pos > len - END ? ft.stops[1] : null;
        if (end && (nodes[end.n].st === -1 || nodes[end.n].st === si)) { nodes[end.n].st = si; continue; }
        if (d > dmin + 0.05) continue;
        nodes.push({ ll: st.ll, st: si, e: [] });
        ft.stops.push({ pos, n: nodes.length - 1 });
      }
    }
    for (const ft of feats) {
      ft.stops.sort((p, q) => p.pos - q.pos);
      for (let k = 1; k < ft.stops.length; k++) {
        const s0 = ft.stops[k - 1], s1 = ft.stops[k];
        if (s0.n === s1.n) continue;
        const id = edges.length;
        edges.push({ a: s0.n, b: s1.n, fi: ft.fi, p0: s0.pos, p1: s1.pos, len: s1.pos - s0.pos, ivs: ft.ivs,
          ha: this._heading(ft.fi, s0.pos, 1), hb: this._heading(ft.fi, s1.pos, -1) });
        nodes[s0.n].e.push(id); nodes[s1.n].e.push(id);
      }
    }
    // all of a station's places on this line's track are its platforms; whether a train can carry on through
    // or you must change is decided by the way it turns (see route())
    const grp = new Int32Array(nodes.length).fill(-1), groups = [], byStation = new Map();
    for (let n = 0; n < nodes.length; n++) {
      const st = nodes[n].st;
      if (st < 0) continue;
      if (!byStation.has(st)) { byStation.set(st, groups.length); groups.push({ st, nodes: [] }); }
      grp[n] = byStation.get(st);
      groups[grp[n]].nodes.push(n);
    }
    return { L, nodes, edges, groups, grp };
  }

  // ---- places (what you type: one name, maybe several station records) and walking links
  *_places() {
    const S = this.net.stations, places = [], placeOf = new Int32Array(S.length).fill(-1), byName = new Map();
    S.forEach((st, i) => { const b = baseName(st.n); if (!byName.has(b)) byName.set(b, []); byName.get(b).push(i); });
    for (const [name, ids] of byName) {
      // records with one name are one place, unless they're far apart (the two Bethnal Greens)
      const groups = [];
      for (const i of ids) {
        const g = groups.find((g) => g.some((j) => dkm(S[i].ll, S[j].ll) < 0.5));
        if (g) g.push(i); else groups.push([i]);
      }
      for (const g of groups) {
        g.sort((a, b) => (S[a].n === name ? 0 : 1) - (S[b].n === name ? 0 : 1) || Object.keys(S[b].o).length - Object.keys(S[a].o).length);
        const p = places.length;
        const ivs = g.flatMap((i) => Object.values(S[i].o).flat());
        places.push({ p, name, st: g, main: g[0], twin: groups.length > 1, id: S[g[0]].id,
          opened: Math.min(...ivs.map((v) => v[0])), closed: ivs.every((v) => v[1] != null) ? Math.max(...ivs.map((v) => v[1])) : null });
        for (const i of g) placeOf[i] = p;
      }
      if (places.length % 64 === 0) yield;
    }
    this.places = places; this.placeOf = placeOf;
    this.placeById = new Map(); for (const pl of places) for (const i of pl.st) this.placeById.set(S[i].id, pl.p);
  }
  *_links() {
    const S = this.net.stations, n = S.length, LISTED = [['Bank', 'Monument']];   // joined underground since 1933
    this.links = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) {
      const [x, y] = S[i].ll;
      for (let j = i + 1; j < n; j++) {
        const q = S[j].ll;
        if (Math.abs(q[0] - x) > 0.008 || Math.abs(q[1] - y) > 0.005) continue;
        const d = dkm(S[i].ll, q);
        if (d > 0.5) continue;
        const listed = LISTED.some(([a, b]) => (S[i].n === a && S[j].n === b) || (S[i].n === b && S[j].n === a));
        if (d < 0.25 || this.placeOf[i] === this.placeOf[j] || listed) {
          const w = walkMin(d);
          this.links[i].push([j, w]); this.links[j].push([i, w]);
        }
      }
      if (i % 40 === 39) yield;
    }
  }
  linkMin(a, b) { for (const [j, w] of this.links[a]) if (j === b) return w; return walkMin(dkm(this.net.stations[a].ll, this.net.stations[b].ll)); }

  // ---- a year's network
  epochOf(y) {
    const E = this.epochs;
    let lo = 0, hi = E.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (E[m] <= y) lo = m; else hi = m - 1; }
    return E[lo];
  }
  allowed(L, mode) { return mode !== 'tube' || this.net.group(L) === 'tube'; }
  cachedGraph(year, mode) { return this.graphs.get(this.epochOf(year) + '|' + mode) || null; }

  /** The network open in a year, as stretches from station to station (a generator: yields between lines). */
  *buildGraph(year, mode = 'all') {
    const ep = this.epochOf(year), key = ep + '|' + mode;
    if (this.graphs.has(key)) return this.graphs.get(key);
    const S = this.net.stations, y = ep;
    const out = Array.from({ length: S.length }, () => []);
    for (const L of this.lineIds) {
      if (!this.allowed(L, mode)) continue;
      const G = this.geo[L];
      const stOpen = (si) => S[si].o[L]?.some(([a, b]) => isOpen(a, b, y));
      const open = (ivs) => ivs.some(([a, b]) => isOpen(a, b, y));
      const best = new Map();
      G.groups.forEach((g, gi) => {
        if (!stOpen(g.st)) return;
        for (const n0 of g.nodes) for (const e0 of G.nodes[n0].e) {
          const e = G.edges[e0];
          if (open(e.ivs)) this._walk(L, G, gi, n0, e0, e.a === n0 ? e.ha : e.hb, stOpen, open, best);
        }
      });
      for (const list of best.values()) for (const E of list) out[E.s0].push(E.id);
      yield;
    }
    const g = { epoch: ep, mode, out };
    if (this.graphs.size > 400) this.graphs.clear();
    this.graphs.set(key, g);
    return g;
  }
  graph(year, mode = 'all') { const it = this.buildGraph(year, mode); let r; do r = it.next(); while (!r.done); return r.value; }

  /** From one set of platforms, follow the open track to the next open stations on line L. */
  _walk(L, G, gi, n0, e0, dep, stOpen, open, best) {
    const s0 = G.groups[gi].st, p0 = this.placeOf[s0], path = [], seen = new Set([n0]);
    const go = (from, eid, len) => {
      const e = G.edges[eid], fwd = e.a === from, to = fwd ? e.b : e.a, h = fwd ? e.hb : e.ha, arr = [-h[0], -h[1]];
      len += e.len;
      path.push(fwd ? eid : ~eid);
      const nd = G.nodes[to], gT = G.grp[to];
      // (a second record of the same station, such as the Elizabeth line's two at Liverpool Street, is run through)
      if (nd.st >= 0 && nd.st !== s0 && this.placeOf[nd.st] !== p0 && stOpen(nd.st)) {
        // between two stations, keep the shortest way for each pair of directions (parallel branches that
        // leave or arrive differently are different ways)
        const k = gi + '>' + gT;
        if (!best.has(k)) best.set(k, []);
        const list = best.get(k), same = list.findIndex((o) => o.dep[0] * dep[0] + o.dep[1] * dep[1] > 0.9 && o.arr[0] * arr[0] + o.arr[1] * arr[1] > 0.9);
        if (same < 0) list.push(this._intern(L, G, gi, gT, len, path, dep, arr));
        else if (len < list[same].len) list[same] = this._intern(L, G, gi, gT, len, path, dep, arr);
      } else if (!(nd.st === s0 && gT !== gi) && !seen.has(to) && path.length < 150 && len < 45) {
        seen.add(to);
        for (const e2 of nd.e) {
          if (e2 === eid || !open(G.edges[e2].ivs)) continue;
          const f = G.edges[e2], d2 = f.a === to ? f.ha : f.hb;
          if (arr[0] * d2[0] + arr[1] * d2[1] > 0) go(to, e2, len);   // junctions: no hairpins
        }
        seen.delete(to);
      }
      path.pop();
    };
    go(n0, e0, 0);
  }
  _intern(L, G, g0, g1, len, path, dep, arr) {
    const key = L + '|' + g0 + '|' + g1 + '|' + path.join(',');
    let E = this.Ekey.get(key);
    if (E) return E;
    const S = this.net.stations, s0 = G.groups[g0].st, s1 = G.groups[g1].st;
    const ft = (p) => this.net.features[G.edges[p < 0 ? ~p : p].fi];   // the stretch it leaves on (fa) and arrives on (fb)
    E = { id: this.E.length, L, g0, g1, s0, s1, len, path: path.slice(), dep, arr, fa: ft(path[0]), fb: ft(path[path.length - 1]),
      mid: (S[s0].ll[0] + S[s1].ll[0]) / 2, tram: TRAM.has(S[s0].n) || TRAM.has(S[s1].n) };
    this.E.push(E); this.Ekey.set(key, E);
    return E;
  }

  // ---- changing trains
  changeMin(s, a, b, y) {
    const st = this.net.stations[s];
    const lv = (L) => { for (const p of st.pl || []) if (p[0] === L && isOpen(p[1], p[2], y)) return p[3]; return st.lv?.[L]; };
    const la = lv(a), lb = lv(b);
    let m = CHANGE.unknown;
    if (la != null && lb != null) {
      const dz = Math.abs(la - lb);
      m = dz < 1 ? CHANGE.level : CHANGE.base + Math.min(CHANGE.climbMax, dz / CHANGE.mPerMin);
    }
    const deep = (L) => !SUBSURFACE.has(L) && !OVER.has(L) && L !== 'dlr' && L !== 'elizabeth' && L !== 'tflrail';
    if (y < CHANGE.liftsUntil && (deep(a) || deep(b))) m += CHANGE.lifts;
    return m;
  }

  /** Is place p open in year y (on lines allowed in this mode)? With when it opens or closed otherwise. */
  placeStatus(p, y, mode = 'all') {
    const S = this.net.stations;
    let open = false, next = Infinity, nextLine = null, last = -Infinity;
    for (const s of this.places[p].st) for (const [L, ivs] of Object.entries(S[s].o)) {
      if (!this.allowed(L, mode)) continue;
      for (const [a, b] of ivs) {
        if (isOpen(a, b, y)) open = true;
        if (a > y && a < next) { next = a; nextLine = L; }
        if (b != null && b <= y && b > last) last = b;
      }
    }
    return { open, next: next < Infinity ? next : null, nextLine, closed: last > -Infinity ? last : null };
  }
  /** The nearest station to place p that's on the network in a year: { p, km, walk }. */
  nearestOpen(p, y, mode, G) {
    const S = this.net.stations, from = S[this.places[p].main].ll;
    let best = null;
    for (let s = 0; s < S.length; s++) {
      if (this.placeOf[s] === p || !G.out[s].length) continue;
      const d = dkm(from, S[s].ll);
      if (!best || d < best.km) best = { p: this.placeOf[s], km: d };
    }
    if (best) best.walk = walkMin(best.km) - WALK.extra;
    return best;
  }

  /** The quickest trip (by the time model, nudged towards fewer changes) from place a to place b in year y on
   *  graph G. Returns null if there's no way. opts.light skips the "towards" names (for the yearly chart). */
  route(a, b, y, G, opts = {}) {
    const E = this.E, N = E.length, SINK = N;
    const cost = new Float64Array(N + 1).fill(Infinity), time = new Float64Array(N + 1);
    const prev = new Int32Array(N + 1).fill(-1), how = new Uint8Array(N + 1), via = new Int32Array(N + 1).fill(-1);
    const heap = new Heap(), dest = new Map(), A = this.places[a], B = this.places[b];
    for (const s of B.st) dest.set(s, [0, s]);
    for (const s of B.st) for (const [t, w] of this.links[s]) if (!dest.has(t) || dest.get(t)[0] > w) dest.set(t, [w, s]);
    const push = (id, c, t, p, h, v) => {
      if (c >= cost[id] - 1e-9) return;
      cost[id] = c; time[id] = t; prev[id] = p; how[id] = h; via[id] = v;
      heap.push(id, c);
    };
    const board = (s, t0, h, v) => {
      for (const id of G.out[s]) {
        const e = E[id], k = kindE(e, y), t = t0 + k.wait + rideMin(e, k);
        push(id, t + (h === START_WALK ? CHANGE.bias : 0), t, -1, h, v);
      }
    };
    for (const s of A.st) {
      board(s, 0, START, s);
      for (const [t, w] of this.links[s]) if (this.placeOf[t] !== a) board(t, w, START_WALK, s);
    }
    while (heap.size) {
      const id = heap.pop(), c = heap.cost;
      if (c > cost[id] + 1e-9) continue;
      if (id === SINK) break;
      const e = E[id], T = e.s1, d = dest.get(T);
      if (d) push(SINK, c + d[0], time[id] + d[0], id, d[0] ? END_WALK : ARRIVE, d[1]);
      for (const id2 of G.out[T]) {
        const f = E[id2], k2 = kindE(f, y);
        let dt, h;
        if (f.L === e.L && f.g0 === e.g1) {
          if (f.s1 === e.s0 && f.g1 === e.g0) continue;           // straight back the way it came
          if (f.tram !== e.tram) { dt = CHANGE.platform + k2.wait + rideMin(f, k2); h = TRAIN; }   // off the tramway
          else if (e.arr[0] * f.dep[0] + e.arr[1] * f.dep[1] > TURN_OK && joins(e.fb, f.fa)) { dt = k2.dwell / 60 + rideMin(f, k2); h = CONT; }
          else { dt = CHANGE.platform + k2.wait + rideMin(f, k2); h = e.arr[0] * f.dep[0] + e.arr[1] * f.dep[1] > TURN_OK ? PLATFORM : REVERSE; }   // (no train runs that way: the other branch)
        } else if (f.L === e.L) { dt = CHANGE.platform + k2.wait + rideMin(f, k2); h = PLATFORM; }
        else { dt = this.changeMin(T, e.L, f.L, y) + k2.wait + rideMin(f, k2); h = CHANGE_LINE; }
        push(id2, c + dt + (h === CONT ? 0 : CHANGE.bias), time[id] + dt, id, h, T);
      }
      for (const [T2, w] of this.links[T]) for (const id2 of G.out[T2]) {
        const f = E[id2], k2 = kindE(f, y), dt = w + k2.wait + rideMin(f, k2);
        push(id2, c + dt + CHANGE.bias, time[id] + dt, id, WALKED, T);
      }
    }
    if (prev[SINK] < 0) return null;
    const chain = [];
    for (let id = prev[SINK]; id >= 0; id = prev[id]) chain.push(id);
    chain.reverse();
    // into legs: rides on one train, and the changes and walks between them
    const steps = [];
    let leg = null, changes = 0;
    chain.forEach((id, k) => {
      const e = E[id], h = how[id], kd = kindE(e, y);
      if (k > 0 && h === CONT) { leg.edges.push(id); leg.b = e.s1; leg.min += kd.dwell / 60 + rideMin(e, kd); return; }
      const lost = time[id] - (k ? time[chain[k - 1]] : 0) - rideMin(e, kd);   // walking, changing and waiting
      if (h === START_WALK) steps.push({ walk: true, a: via[id], b: e.s0, min: this.linkMin(via[id], e.s0) });
      else if (k > 0) {
        changes++;
        // (between two records of one station, such as the Elizabeth line's own Bond Street, it's just a change)
        if (h === WALKED && this.placeOf[via[id]] === this.placeOf[e.s0]) steps.push({ change: 'line', at: via[id], to: e.s0, walk: false, min: lost, walkMin: this.linkMin(via[id], e.s0) });
        else if (h === WALKED) steps.push({ walk: true, a: via[id], b: e.s0, min: this.linkMin(via[id], e.s0), wait: kd.wait });
        else steps.push({ change: h === CHANGE_LINE ? 'line' : h === REVERSE ? 'reverse' : h === TRAIN ? 'train' : 'platform', at: e.s0, min: lost });
      }
      leg = { ride: true, L: e.L, a: e.s0, b: e.s1, edges: [id], min: rideMin(e, kd), wait: kd.wait, kind: kd };
      steps.push(leg);
    });
    if (how[SINK] === END_WALK) steps.push({ walk: true, a: E[chain[chain.length - 1]].s1, b: via[SINK], min: time[SINK] - time[chain[chain.length - 1]] });
    const rides = steps.filter((s) => s.ride);
    if (!opts.light) for (const r of rides) r.towards = this.towards(E[r.edges[r.edges.length - 1]], G, this.legStops(r));
    return {
      year: y, minutes: time[SINK], changes, steps, wait: rides[0].wait,
      from: steps[0].ride ? rides[0].a : steps[0].a, to: steps[steps.length - 1].b,
      lines: rides.map((r) => r.L), stops: rides.reduce((n, r) => n + r.edges.length, 0),
      km: rides.reduce((n, r) => n + r.edges.reduce((m, id) => m + E[id].len, 0), 0),
    };
  }

  /** Where a train on stretch e is heading: follow it on to the end of the line, taking the branch with the
   *  longer run to a terminus at forks (round a loop doesn't count). Null on a pure loop (the old Circle). */
  towards(e, G, passed = []) {
    const E = this.E;
    let budget = 3000;
    const seen = new Set([e.s0, e.s1, ...passed]);
    // { len, st, end }: end = it reached a terminus rather than running back into itself
    const best = (x) => {
      let out = null, blocked = false;
      if (--budget <= 0) return { len: 0, st: x.s1, end: false };
      for (const id of G.out[x.s1]) {
        const f = E[id];
        if (f.L !== x.L || f.g0 !== x.g1 || f.tram !== x.tram || x.arr[0] * f.dep[0] + x.arr[1] * f.dep[1] <= TURN_OK || !joins(x.fb, f.fa)) continue;
        if (seen.has(f.s1)) { blocked = true; continue; }
        seen.add(f.s1);
        const r = best(f);
        seen.delete(f.s1);
        const c = { len: r.len + f.len, st: r.st, end: r.end };
        if (!out || (c.end && !out.end) || (c.end === out.end && c.len > out.len)) out = c;
      }
      return out || { len: 0, st: x.s1, end: !blocked };
    };
    const r = best(e);
    return r.end ? r.st : null;
  }

  /** A ride's track as [lon, lat]s. */
  legCoords(leg) {
    const out = [];
    for (const id of leg.edges) {
      const e = this.E[id], G = this.geo[e.L];
      for (const p of e.path) {
        const g = G.edges[p >= 0 ? p : ~p];
        const pts = p >= 0 ? this._slice(g.fi, g.p0, g.p1) : this._slice(g.fi, g.p1, g.p0);
        for (const q of pts) {
          const last = out[out.length - 1];
          if (!last || Math.abs(last[0] - q[0]) > 1e-7 || Math.abs(last[1] - q[1]) > 1e-7) out.push(q);
        }
      }
    }
    return out;
  }
  /** The stations a ride calls at, in order (its ends included). */
  legStops(leg) { return [leg.a, ...leg.edges.map((id) => this.E[id].s1)]; }

  /** The same trip in every year from..to, as a generator yielding after each year's work.
   *  Years with the same network and the same kinds of train share one answer. */
  *series(a, b, mode, from, to, sink) {
    let lastKey = null, last = null;
    for (let y = from; y <= to; y++) {
      const ep = this.epochOf(y), era = ERA_YEARS.filter((e) => e <= y).length;
      const key = ep + '|' + era;
      if (key !== lastKey) {
        const G = this.cachedGraph(y, mode) || (yield* this.buildGraph(y, mode));
        const ok = this.placeStatus(a, y, mode).open && this.placeStatus(b, y, mode).open;
        const r = ok ? this.route(a, b, y, G, { light: true }) : null;
        last = r ? { minutes: r.minutes, changes: r.changes, lines: r.lines } : null;
        lastKey = key;
        yield;
      }
      sink(y, last);
    }
  }
}

/** "Farringdon (Rail)" -> "Farringdon": records of one station split by the source data. */
export const baseName = (n) => n.replace(/\s*\((?:Rail|DLR(?: \d)?|Met)\)$/, '');

// ------------------------------------------------------------------ slices of work
const NOW = () => (globalThis.performance ? performance.now() : Date.now());
/** Run a generator to the end in slices of at most `budget` ms, so the page never stalls. `idle`: use idle time
 *  (background work); otherwise the next task (something the user is waiting for). Resolves with its value. */
function drive(gen, { idle = false, budget = 8, cancelled = () => false } = {}) {
  return new Promise((resolve, reject) => {
    const next = idle && globalThis.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 150 }) : (f) => setTimeout(f, 0);
    const tick = () => {
      if (cancelled()) return resolve(CANCELLED);
      const t0 = NOW();
      try {
        for (;;) {
          const r = gen.next();
          if (r.done) return resolve(r.value);
          if (NOW() - t0 > budget) break;
        }
      } catch (e) { return reject(e); }
      next(tick);
    };
    next(tick);
  });
}
const CANCELLED = Symbol('cancelled');

// ------------------------------------------------------------------ the feature
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (s) => fold(s).replace(/['’‘`]/g, '').replace(/&/g, ' and ').split(/[^a-z0-9]+/).filter(Boolean)
  .map((w) => (w === 'street' || w === 'saint' ? 'st' : w));
function score(N, Q) {
  const k = Q.length, wm = (w, q, typing) => w === q || (typing && (w.startsWith(q) || (w === 'st' && q.length > 1 && ('street'.startsWith(q) || 'saint'.startsWith(q)))));
  const runAt = (p) => Q.every((q, i) => p + i < N.length && wm(N[p + i], q, i === k - 1));
  if (runAt(0)) return N[k - 1] !== Q[k - 1] ? 90 : k === N.length ? 100 : 95;
  for (let p = 1; p + k <= N.length; p++) if (runAt(p)) return 70;
  if (Q.every((q) => N.some((w) => wm(w, q, true)))) return 55;
  return N.join('').includes(Q.join('')) ? 40 : 0;
}
const fmtMin = (m) => (m < 1.5 ? '1 min' : m < 90 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}`);
const plural = (n, w, ws = w + 's') => `${n} ${n === 1 ? w : ws}`;
const changesTxt = (n) => (n === 0 ? 'direct' : `with ${plural(n, 'change')}`);
const NONE = { type: 'FeatureCollection', features: [] };
const SRC = 'journey';
const LAYERS = ['journey-glow', 'journey-casing', 'journey-line', 'journey-walk', 'journey-stops', 'journey-labels'];
const LOOK = {
  light: { casing: '#ffffff', glow: 0.22, walk: '#3b3f46', label: '#15171c', halo: 'rgba(255,255,255,0.95)' },
  voyager: { casing: '#ffffff', glow: 0.22, walk: '#3b3f46', label: '#15171c', halo: 'rgba(255,255,255,0.95)' },
  vintage: { casing: '#fbf6ea', glow: 0.2, walk: '#4a3a29', label: '#2e2418', halo: 'rgba(247,240,222,0.95)' },
  dark: { casing: '#e9ebef', glow: 0.55, walk: '#d7dae0', label: '#f4f5f7', halo: 'rgba(10,12,16,0.9)' },
};
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 19c0-6 12-4 12-11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="0.1 4.2"/>'
  + '<circle cx="6" cy="19" r="2.6" fill="currentColor"/><circle cx="18" cy="6" r="3.2" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>';
const SWAP = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M8 4v15M4 15l4 4 4-4M16 20V5M12 9l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// some trips worth trying: [from, to, year, why]
const TRIES = [
  ['Baker Street', 'Farringdon', 1863, 'the first Underground ride'],
  ['Bank', 'Waterloo', 1898, 'on “the Drain”'],
  ['Paddington', 'Whitechapel', 1900, 'then and now'],
  ["King's Cross St. Pancras", 'Brixton', 1965, 'before the Victoria line'],
  ['Brill', 'Baker Street', 1910, 'by country tramway'],
  ['Stratford', 'Heathrow Terminals 2 & 3', 2026, 'across London today'],
];

export default function setup(hub) {
  hub.css('css/features/journey.css');
  const J = new Journey(hub);
  hub.register({ id: 'journey', group: 'explore', title: 'Journey through time', icon: ICON, order: 10,
    blurb: 'Plan a trip in any year since 1863 and watch it get faster.', open: () => J.open() });
  hub.on('station-card', ({ i, card }) => J.cardButtons(i, card));
  hub.on('render', ({ state }) => J.onRender(state));
  hub.on('mode', () => J.stopRide());
  J.fromLink();
}

class Journey {
  constructor(hub) {
    this.hub = hub;
    this.app = hub.app;
    this.net = hub.app.net;
    this.eng = null;
    this.prepping = null;
    this.sheet = null;
    this.from = null; this.to = null;
    this.mode = hub.store.get('journey-mode', 'all') === 'tube' ? 'tube' : 'all';
    this.year = this.clampYear(hub.app.state.year);
    this.res = null; this.today = null; this.err = null;
    this.series = null; this.seriesKey = null; this.seriesStop = null;
    this.seq = 0;
    this.ride = null;
    this.fc = NONE;
    this.layersOn = false;
  }
  get map() { return this.app.map2d.map; }
  clampYear(y) { return Math.max(this.app.YEAR_MIN, Math.min(this.app.YEAR_MAX, Math.round(y))); }

  // ---------------------------------------------------------------- the engine, made the first time it's needed
  ensureEngine() {
    if (this.eng?.ready) return Promise.resolve(this.eng);
    if (!this.prepping) {
      this.eng = new Engine(this.net, { yearMin: this.app.YEAR_MIN, today: this.app.YEAR_MAX });
      this.prepping = drive(this.eng.prep()).then(() => this.eng);
    }
    return this.prepping;
  }
  placeName(p, y = this.year) {
    const pl = this.eng.places[p];
    return baseName(this.net.stationName(this.net.stations[pl.main], y));
  }
  stName(s, y = this.year) { return baseName(this.net.stationName(this.net.stations[s], y)); }
  lineName(L, y = this.year) { return this.net.lineName(L, y); }

  // ---------------------------------------------------------------- station card: "Journey from here / to here"
  cardButtons(i, card) {
    if (!card || card.querySelector('.jr-card')) return;
    const div = document.createElement('div');
    div.className = 'jr-card';
    div.innerHTML = '<button type="button" data-k="from" title="Plan a journey from this station">Journey from here</button>'
      + '<button type="button" data-k="to" title="Plan a journey to this station">To here</button>';
    div.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) this.fromCard(i, b.dataset.k);
    });
    card.appendChild(div);
  }
  async fromCard(i, k) {
    if (!this.sheet) this.open();
    await this.ensureEngine();
    if (!this.sheet) return;
    const p = this.eng.placeOf[i];
    if (k === 'from') { this.from = p; if (this.to === p) this.to = null; } else { this.to = p; if (this.from === p) this.from = null; }
    this.syncInputs();
    if (this.from != null && this.to != null) this.plan({ fit: true, user: true });
    else this.el[this.from == null ? 'from' : 'to'].focus();
  }

  // ---------------------------------------------------------------- a shared link: ?j=<from id>,<to id>#y=1910
  fromLink() {
    let j = null;
    try { j = new URLSearchParams(location.search).get('j') || new URLSearchParams(location.hash.slice(1)).get('j'); } catch {}
    if (!j) return;
    const [a, b] = j.split(',');
    try {
      const q = new URLSearchParams(location.search); q.delete('j');
      history.replaceState(history.state, '', location.pathname + (q.size ? '?' + q : '') + location.hash);
    } catch {}
    this.open();
    this.ensureEngine().then(() => {
      if (!this.sheet) return;
      const pa = this.eng.placeById.get(a), pb = this.eng.placeById.get(b);
      if (pa != null) this.from = pa;
      if (pb != null) this.to = pb;
      this.syncInputs();
      if (this.from != null && this.to != null) this.plan({ fit: true, user: true });
    });
  }
  shareURL() {
    const S = this.net.stations, A = this.eng.places[this.from], B = this.eng.places[this.to];
    return `${location.origin}${location.pathname}?j=${encodeURIComponent(S[A.main].id)},${encodeURIComponent(S[B.main].id)}#y=${this.year}`;
  }

  // ---------------------------------------------------------------- the sheet
  open() {
    if (this.sheet) { this.el.from.focus(); return; }
    this.year = this.clampYear(this.app.state.year);
    const s = this.hub.sheet({ id: 'journey', title: 'Journey through time', wide: true, onClose: () => this.closed() });
    this.sheet = s;
    s.body.innerHTML = `<div class="jr">
      <div class="jr-trip">
        <div class="jr-rail" aria-hidden="true"><i class="jr-pin is-a"></i><i class="jr-track"></i><i class="jr-pin is-b"></i></div>
        <div class="jr-inputs">
          ${['from', 'to'].map((k) => `<div class="jr-field" data-k="${k}">
            <input id="jr-${k}" type="text" placeholder="${k === 'from' ? 'From: any station, old names too' : 'To'}" autocomplete="off" spellcheck="false"
              role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="jr-list-${k}" aria-label="${k === 'from' ? 'From station' : 'To station'}">
            <ul class="jr-list" id="jr-list-${k}" role="listbox" hidden></ul></div>`).join('')}
        </div>
        <button type="button" class="jr-swap" title="Swap" aria-label="Swap from and to">${SWAP}</button>
      </div>
      <div class="jr-when">
        <span class="jr-in">In</span>
        <button type="button" class="jr-step" data-d="-1" aria-label="A year earlier">‹</button>
        <input type="number" class="jr-year" inputmode="numeric" min="${this.app.YEAR_MIN}" max="${this.app.YEAR_MAX}" aria-label="Year of the journey">
        <button type="button" class="jr-step" data-d="1" aria-label="A year later">›</button>
        <button type="button" class="jr-today">Today</button>
        <label class="jr-tube" title="Leave out the DLR, Overground and Elizabeth line"><input type="checkbox"> Tube only</label>
      </div>
      <p class="jr-fut" hidden></p>
      <div class="jr-out" aria-live="polite"></div>
      <section class="jr-years" hidden>
        <header><h3>Through the years</h3><span class="jr-read"></span></header>
        <svg class="jr-chart" tabindex="0" role="slider" aria-label="Estimated journey time by year: use the arrow keys to change the year"></svg>
        <p class="jr-insight"></p>
      </section>
      <div class="jr-more"></div>
      <details class="jr-how"><summary>How are the times estimated?</summary>
        <p>They come from a simple model, not from timetables, so treat them as rough estimates. Each stretch takes its length at the trains' running speed, plus time to brake and pull away; each station passed adds a stop; you wait about half the usual gap for a train; and each change adds a walk between platforms (longer where they're further apart in height) and another wait.</p>
        <table><thead><tr><th>Trains</th><th>Speed</th><th>Wait</th></tr></thead><tbody>
          ${['steam', 'country', 'loco', 'early', 'sub', 'tube', 'fast', 'dlr', 'over', 'rail', 'tram'].map((k) => `<tr><td>${KINDS[k].name}</td><td>${KINDS[k].v} km/h</td><td>${KINDS[k].wait} min</td></tr>`).join('')}
        </tbody></table>
        <p>Stops add about half a minute (40 s in steam days), changes ${CHANGE.level}–${CHANGE.base + CHANGE.climbMax} min plus the wait (more for lifts before ${CHANGE.liftsUntil}), and walks between nearby stations go at ${WALK.kmh} km/h. Every train is assumed to stop everywhere.</p>
      </details>
    </div>`;
    // on a phone the sheet can fold down to the answer, to leave room for the map
    const mini = document.createElement('button');
    mini.type = 'button'; mini.className = 'jr-mini'; mini.setAttribute('aria-expanded', 'true');
    mini.title = 'Fold away, to see the map'; mini.setAttribute('aria-label', mini.title);
    mini.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    mini.addEventListener('click', () => this.fold(!s.el.classList.contains('jr-folded')));
    s.el.querySelector('.hub-sheet-x')?.before(mini);
    const $ = (q) => s.body.querySelector(q);
    this.el = { from: $('#jr-from'), to: $('#jr-to'), year: $('.jr-year'), out: $('.jr-out'), years: $('.jr-years'), chart: $('.jr-chart'),
      read: $('.jr-read'), insight: $('.jr-insight'), more: $('.jr-more'), tube: $('.jr-tube input'), fut: $('.jr-fut') };
    this.el.tube.checked = this.mode === 'tube';
    this.bindForm();
    this.syncYear();
    this.el.out.innerHTML = '<p class="jr-wait">Getting the network ready…</p>';
    this.ensureEngine().then(() => {
      if (!this.sheet) return;
      this.el.out.innerHTML = '';
      this.syncInputs();
      if (this.from != null && this.to != null) this.plan({ fit: true });
      else { this.drawMore(); requestAnimationFrame(() => this.el?.from && !matchMedia('(pointer: coarse)').matches && this.el.from.focus()); }
    }).catch((e) => { console.error('[journey]', e); if (this.el) this.el.out.innerHTML = '<p class="jr-err">Sorry, the journey planner could not start.</p>'; });
    this.onFuture(this.app.state.year);
  }

  /** Fold the sheet down to the answer (phones), or open it out again. */
  fold(on) {
    const el = this.sheet?.el;
    if (!el) return;
    el.classList.toggle('jr-folded', on);
    const b = el.querySelector('.jr-mini');
    if (b) { b.setAttribute('aria-expanded', String(!on)); b.title = on ? 'Show the details' : 'Fold away, to see the map'; b.setAttribute('aria-label', b.title); }
    if (this.ride && !this.ride.fin) this.ride.pad = this.pads() || this.ride.pad;
  }
  closed() {
    this.sheet = null; this.el = null;
    this.seq++;
    this.seriesStop?.();
    // a chart cut short would never be finished: work it out again next time
    if (!this.seriesDone) this.series = null;
    this.stopRide();
    clearTimeout(this.emitT);
    this.fc = NONE;
    this.map.getSource(SRC)?.setData(NONE);
  }

  bindForm() {
    const { from, to } = this.el;
    for (const input of [from, to]) this.bindAuto(input);
    this.sheet.body.querySelector('.jr-swap').addEventListener('click', () => {
      [this.from, this.to] = [this.to, this.from];
      this.syncInputs();
      if (this.from != null && this.to != null) this.plan({ fit: false, user: true });
    });
    this.sheet.body.querySelectorAll('.jr-step').forEach((b) => b.addEventListener('click', () => this.setYear(this.year + +b.dataset.d)));
    this.sheet.body.querySelector('.jr-today').addEventListener('click', () => this.setYear(this.app.YEAR_MAX));
    this.el.year.addEventListener('change', () => { const v = +this.el.year.value; if (Number.isFinite(v) && v > 0) this.setYear(v); else this.syncYear(); });
    this.el.year.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.el.year.blur(); } });
    this.el.tube.addEventListener('change', () => {
      this.mode = this.el.tube.checked ? 'tube' : 'all';
      this.hub.store.set('journey-mode', this.mode);
      if (this.from != null && this.to != null) this.plan({ fit: false });
      else this.clearTrip();
    });
    this.el.out.addEventListener('click', (e) => this.onOutClick(e));
    this.el.more.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]');
      if (!b) return;
      const pa = this.eng.placeById.get(b.dataset.a), pb = this.eng.placeById.get(b.dataset.b);
      if (pa == null || pb == null) return;
      this.from = pa; this.to = pb;
      this.syncInputs();
      if (b.dataset.y) this.setYear(+b.dataset.y, { plan: false });
      this.plan({ fit: true, user: true });
    });
    this.bindChart();
  }

  // ---------------------------------------------------------------- station inputs with suggestions
  bindAuto(input) {
    const k = input.id === 'jr-from' ? 'from' : 'to', list = input.parentElement.querySelector('.jr-list');
    let hits = [], active = -1;
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
    const mark = () => {
      [...list.children].forEach((li, n) => li.setAttribute('aria-selected', String(n === active)));
      const li = list.children[active];
      if (li) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); }
    };
    const pick = (n) => {
      const h = hits[n];
      if (!h) return;
      this[k] = h.p;
      const other = k === 'from' ? 'to' : 'from';
      if (this[other] === h.p) this[other] = null;
      close();
      this.syncInputs();
      if (this.from != null && this.to != null) { input.blur(); this.plan({ fit: true, user: true }); }
      else { this.clearTrip(); this.el[other].focus(); }
    };
    const show = () => {
      if (!this.eng?.ready) return;
      hits = this.find(input.value);
      list.innerHTML = hits.map((h, n) => this.optionHTML(h, n, k)).join('')
        || `<li class="jr-none" role="presentation">No station matches “${esc(input.value.trim())}”.</li>`;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      active = hits.length ? 0 : -1;
      mark();
    };
    input.addEventListener('input', () => {
      this[k] = null;
      if (input.value.trim()) show(); else close();
    });
    input.addEventListener('focus', () => { if (input.value.trim() && this[k] == null) show(); else input.select(); });
    input.addEventListener('blur', () => setTimeout(close, 120));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (list.hidden) { if (input.value.trim()) show(); return; }
        if (!hits.length) return;
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
        mark();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (!list.hidden && hits[active]) pick(active);
        else if (this.from != null && this.to != null) this.plan({ fit: true, user: true });
      } else if (e.key === 'Escape') {
        // the sheet closes on Esc only once the box is empty
        if (!list.hidden) { close(); e.stopPropagation(); } else if (input.value) { input.value = ''; this[k] = null; }
      }
    });
    list.addEventListener('mousedown', (e) => e.preventDefault());
    list.addEventListener('click', (e) => { const li = e.target.closest('[data-n]'); if (li) pick(+li.dataset.n); });
  }
  find(q) {
    const Q = words(q);
    if (!Q.length || !this.eng?.ready) return [];
    if (!this.index) {
      const S = this.net.stations;
      this.index = this.eng.places.map((pl) => {
        const names = [{ text: pl.name, now: true }];
        for (const s of pl.st) for (const [until, text] of S[s].old || []) if (!names.some((n) => n.text === baseName(text))) names.push({ text: baseName(text), until });
        for (const n of names) n.words = words(n.text);
        return { p: pl.p, names };
      });
    }
    const hits = [];
    for (const e of this.index) {
      let best = null;
      for (const nm of e.names) {
        const sc = score(nm.words, Q) - (nm.now ? 0 : 5);
        if (sc > 0 && (!best || sc > best.s)) best = { s: sc, nm };
      }
      if (best) hits.push({ p: e.p, s: best.s, via: best.nm.now ? null : best.nm });
    }
    const pl = this.eng.places;
    hits.sort((a, b) => b.s - a.s || pl[a.p].name.length - pl[b.p].name.length || pl[a.p].st.length - pl[b.p].st.length || a.p - b.p);
    return hits.slice(0, 8);
  }
  optionHTML(h, n, k) {
    const pl = this.eng.places[h.p], S = this.net.stations;
    const y = this.year;
    let ids = [...new Set(pl.st.flatMap((s) => this.net.stationLines(S[s], y, new Set(['tube', 'dlr', 'overground', 'elizabeth']))))];
    const st = this.eng.placeStatus(h.p, y, this.mode);
    const note = st.open ? '' : st.next && (st.closed == null || st.next - y <= y - st.closed) ? `opens ${st.next}` : st.closed ? `closed ${st.closed}` : '';
    if (!ids.length) ids = [...new Set(pl.st.flatMap((s) => Object.keys(S[s].o)))];
    const dots = ids.slice(0, 6).map((L) => `<i style="background:${this.net.color(L)}"></i>`).join('');
    const then = this.placeName(h.p, y);
    const sub = h.via ? `Called ${esc(h.via.text)} until ${h.via.until}` : then !== pl.name ? `${esc(then)} in ${y}` : pl.twin ? esc(ids.map((L) => this.lineName(L, Math.max(y, pl.opened))).join(', ')) : '';
    const years = pl.closed ? `${pl.opened}–${pl.closed}` : `since ${pl.opened}`;
    return `<li class="jr-opt${st.open ? '' : ' is-shut'}" id="jr-${k}-opt-${n}" role="option" data-n="${n}" aria-selected="false">`
      + `<span class="jr-dots" aria-hidden="true">${dots}</span><span class="jr-nm"><b>${esc(pl.name)}</b>${sub ? `<small>${sub}</small>` : ''}</span>`
      + `<span class="jr-yrs">${note ? `<em>${note}</em>` : years}</span></li>`;
  }
  syncInputs() {
    if (!this.el || !this.eng?.ready) return;
    for (const k of ['from', 'to']) {
      const p = this[k], input = this.el[k];
      if (p == null) { if (document.activeElement !== input) input.value = ''; continue; }
      input.value = this.placeName(p);
      const now = this.eng.places[p].name;
      input.title = input.value !== now ? `Now called ${now}` : '';
    }
  }

  // ---------------------------------------------------------------- the year
  setYear(y, { plan = true } = {}) {
    y = this.clampYear(y);
    const changed = y !== this.year;
    this.year = y;
    this.syncYear();
    if (this.app.state.year !== y) this.app.setYear(y);
    if (changed && plan && this.from != null && this.to != null) this.plan({ fit: false });
    else if (changed && plan) { this.clearTrip(); this.syncInputs(); }
    else if (changed) this.syncInputs();
  }
  /** One end of the trip is missing or changed: take away the old answer, so it isn't read as this one's. */
  clearTrip() {
    if (!this.el || !this.eng?.ready) return;
    if (!this.res && !this.el.out.firstElementChild && this.el.years.hidden) return;
    this.seq++;
    this.stopRide();
    clearTimeout(this.emitT);
    this.res = null;
    this.draw();
    this.el.out.innerHTML = '';
    this.el.years.hidden = true;
    this.drawMore();
  }
  syncYear() {
    if (!this.el) return;
    this.el.year.value = this.year;
    this.sheet.body.querySelector('.jr-step[data-d="-1"]').disabled = this.year <= this.app.YEAR_MIN;
    this.sheet.body.querySelector('.jr-step[data-d="1"]').disabled = this.year >= this.app.YEAR_MAX;
  }
  onFuture(y) {
    if (!this.el) return;
    this.el.fut.hidden = y <= this.app.YEAR_MAX;
    if (y > this.app.YEAR_MAX) this.el.fut.textContent = `Journeys use today's network: proposed lines aren't included, so ${y} is planned as ${this.app.YEAR_MAX}.`;
  }
  /** The app redrew: follow its year (the timeline, ▶ play) and the diagram morph. No work while closed. */
  onRender(state) {
    if (!this.sheet) return;
    this.onFuture(state.year);
    if (state.morph !== this.morphShown && this.res) this.draw();
    const y = this.clampYear(state.year);
    if (y === this.year) return;
    this.year = y;
    this.syncYear();
    if (this.from != null && this.to != null) this.plan({ fit: false });
    else { this.clearTrip(); this.syncInputs(); }
  }

  // ---------------------------------------------------------------- planning
  async plan({ fit = false, user = false } = {}) {
    if (!this.sheet || this.from == null || this.to == null) return;
    const seq = ++this.seq;
    await this.ensureEngine();
    if (seq !== this.seq || !this.sheet) return;
    const { from: a, to: b, year: y, mode } = this;
    this.stopRide();
    this.syncInputs();
    if (a === b) {   // (only a link can ask for this: the boxes clear the other end)
      this.res = null;
      this.draw();
      this.el.years.hidden = true;
      this.show({ kind: 'same' });
      return;
    }
    const G = this.eng.cachedGraph(y, mode) || await drive(this.eng.buildGraph(y, mode), { cancelled: () => seq !== this.seq });
    if (G === CANCELLED || seq !== this.seq || !this.sheet) return;
    const T = this.eng.cachedGraph(this.app.YEAR_MAX, mode) || await drive(this.eng.buildGraph(this.app.YEAR_MAX, mode), { cancelled: () => seq !== this.seq });
    if (T === CANCELLED || seq !== this.seq || !this.sheet) return;
    const sa = this.eng.placeStatus(a, y, mode), sb = this.eng.placeStatus(b, y, mode);
    this.today = this.eng.placeStatus(a, this.app.YEAR_MAX, mode).open && this.eng.placeStatus(b, this.app.YEAR_MAX, mode).open
      ? this.eng.route(a, b, this.app.YEAR_MAX, T) : null;
    if (!sa.open || !sb.open) {
      const which = !sa.open ? 'from' : 'to', p = !sa.open ? a : b, st = !sa.open ? sa : sb;
      this.res = null;
      this.show({ kind: 'shut', which, p, st, near: this.eng.nearestOpen(p, y, mode, G) });
    } else {
      const r = this.eng.route(a, b, y, G);
      this.res = r;
      this.show(r ? { kind: 'ok', r } : { kind: 'none' });
      if (r) this.emitPlanned(r, user);
    }
    this.draw();
    // fit the map to a new trip the first time it has a route (not every year the timeline passes through)
    const key = `${a}|${b}`;
    if (this.res && (fit || this.fitted !== key)) { this.fitted = key; this.fit(); }
    this.startSeries();
  }
  emitPlanned(r, user) {
    if (user) {
      const S = this.net.stations, A = this.eng.places[this.from], B = this.eng.places[this.to];
      const rec = { a: S[A.main].id, b: S[B.main].id, y: this.year };
      const list = this.hub.store.get('journey-recent', []).filter((x) => x && !(x.a === rec.a && x.b === rec.b));
      this.hub.store.set('journey-recent', [rec, ...list].slice(0, 6));
    }
    // once the year has settled (not for every year the timeline passes through)
    clearTimeout(this.emitT);
    const detail = { from: this.placeName(this.from), to: this.placeName(this.to), year: this.year, minutes: Math.round(r.minutes), changes: r.changes };
    this.emitT = setTimeout(() => {
      const key = `${detail.from}|${detail.to}|${detail.year}`;
      if (key === this.emitted) return;
      this.emitted = key;
      this.hub.emit('journey-planned', detail);
    }, user ? 300 : 1500);
  }

  show(o) {
    if (!this.el) return;
    this.showOut(o);
    this.drawMore();
  }
  showOut(o) {
    const out = this.el.out, y = this.year;
    if (o.kind === 'same') { out.innerHTML = '<p class="jr-msg">That’s the same station: you’re already there!</p>'; return; }
    if (o.kind === 'shut') {
      const name = this.placeName(o.p, o.st.next && o.st.next > y ? o.st.next : y);
      const later = o.st.next && (o.st.closed == null || o.st.next - y <= y - o.st.closed);
      const what = later
        ? `<b>${esc(name)}</b> wasn’t open yet in ${y}: it opened in ${o.st.next}${o.st.nextLine ? ` with the ${esc(this.lineName(o.st.nextLine, o.st.next))}` : ''}.`
        // (the data's closing year is the year it shut: it isn't drawn open that year, though trains ran for part of it)
        : o.st.closed ? `<b>${esc(name)}</b> had closed by ${y}: it shut in ${o.st.closed}.` : `<b>${esc(name)}</b> isn’t on the network in ${y}.`;
      const jump = later ? o.st.next : o.st.closed ? o.st.closed - 1 : null;
      // (only somewhere you might really walk: not Whitechapel for Ongar)
      const near = o.near && o.near.walk <= 60 && o.near.p !== this.from && o.near.p !== this.to ? o.near : null;
      out.innerHTML = `<div class="jr-msg is-shut"><p>${what}</p><div class="jr-acts">
        ${jump ? `<button type="button" class="jr-btn" data-year="${jump}">Go to ${jump}</button>` : ''}
        ${near ? `<button type="button" class="jr-btn is-ghost" data-near="${near.p}" data-which="${o.which}">Use ${esc(this.placeName(near.p))} instead <small>~${fmtMin(near.walk)} walk away</small></button>` : ''}
      </div></div>` + this.todayLine(null);
      return;
    }
    if (o.kind === 'none') {
      out.innerHTML = `<div class="jr-msg is-shut"><p>Both stations were open in ${y}, but the lines didn’t join up yet: there was no way between them on the ${this.mode === 'tube' ? 'Tube' : 'network'}.</p>
        <div class="jr-acts" data-later></div></div>` + this.todayLine(null);
      this.fillLater();
      return;
    }
    const r = o.r, S = this.net.stations;
    const rides = r.steps.filter((s) => s.ride);
    const legHTML = [];
    const stop = (s, cls, small) => `<li class="jr-s is-stop ${cls}"><i class="jr-node" aria-hidden="true"></i><div><b>${esc(this.stName(s))}</b>${small ? `<small>${small}</small>` : ''}</div></li>`;
    const nowName = (s) => (this.stName(s) !== baseName(S[s].n) ? `Now ${esc(baseName(S[s].n))}` : '');
    const first = r.steps[0];
    legHTML.push(stop(first.a, 'is-a', first.ride ? `Allow about ${fmtMin(rides[0].wait)} for a train` : nowName(first.a)));
    r.steps.forEach((st, n) => {
      const nx = r.steps[n + 1];
      if (st.ride) {
        const stops = this.eng.legStops(st), c = this.net.color(st.L), between = stops.slice(1, -1);
        const tw = st.towards != null && st.towards !== st.b ? ` towards ${esc(this.stName(st.towards))}` : '';
        legHTML.push(`<li class="jr-s is-ride" data-leg="${n}" style="--c:${c}"><i class="jr-bar" aria-hidden="true"></i><div>
          <button type="button" class="jr-legbtn" data-leg="${n}" title="Show this part on the map"><b>${esc(this.lineName(st.L))}</b>${tw}</button>
          ${between.length ? `<details><summary>${plural(st.edges.length, 'stop')} · ${fmtMin(st.min)}</summary><ol class="jr-calls">${between.map((s) => `<li>${esc(this.stName(s))}</li>`).join('')}</ol></details>`
            : `<small>${plural(st.edges.length, 'stop')} · ${fmtMin(st.min)}</small>`}</div></li>`);
        if (!nx) legHTML.push(stop(st.b, 'is-b', nowName(st.b)));
        else if (nx.change) {
          const nl = r.steps[n + 2];
          const txt = nx.change === 'line' ? `Change for the ${esc(this.lineName(nl.L))} · ${fmtMin(nx.min)}`
            : nx.change === 'reverse' ? `Change for a train the other way · ${fmtMin(nx.min)}`
            : nx.change === 'train' ? `Change trains · ${fmtMin(nx.min)}` : `Change platforms for the other branch · ${fmtMin(nx.min)}`;
          legHTML.push(stop(st.b, 'is-x', txt));
        } else if (nx.walk) legHTML.push(stop(st.b, 'is-x', 'Leave the station here'));
      } else if (st.walk) {
        legHTML.push(`<li class="jr-s is-walk" data-leg="${n}"><i class="jr-bar" aria-hidden="true"></i><div><span>Walk to ${esc(this.stName(st.b))}</span><small>about ${fmtMin(st.min)}${st.wait ? `, then about ${fmtMin(st.wait)} for a train` : ''}</small></div></li>`);
        legHTML.push(stop(st.b, nx ? 'is-x' : 'is-b', nx ? (n === 0 ? `Allow about ${fmtMin(rides[0].wait)} for a train` : '') : nowName(st.b)));
      }
    });
    out.innerHTML = `<div class="jr-sum">
        <div class="jr-big"><span class="jr-approx">about</span><span class="jr-num"><b>${Math.round(r.minutes)}</b><span>min</span></span></div>
        <div class="jr-sum-txt"><p class="jr-sum-1">${r.changes ? plural(r.changes, 'change') : 'Direct'} · ${plural(r.stops, 'stop')} · ${r.km.toFixed(1)} km</p>
          <p class="jr-sum-2">An estimate for ${y}, not a timetable</p></div>
        <div class="jr-acts"><button type="button" class="jr-btn jr-ride" aria-pressed="false">▶ Ride it</button>
          <label class="jr-follow"><input type="checkbox"${matchMedia('(prefers-reduced-motion: reduce)').matches ? '' : ' checked'}> Follow</label>
          <button type="button" class="jr-btn is-ghost jr-share" title="Copy a link to this journey">Copy link</button></div>
      </div>
      ${this.todayLine(r)}
      <ol class="jr-steps">${legHTML.join('')}</ol>`;
  }
  todayLine(r) {
    const T = this.today, y = this.year, Y = this.app.YEAR_MAX;
    if (!T) return r ? '' : '';
    const today = `today about ${fmtMin(T.minutes)}, ${changesTxt(T.changes)}`;
    if (!r) return `<p class="jr-cmp">${y === Y ? '' : `Today it takes about ${fmtMin(T.minutes)}, ${changesTxt(T.changes)}.`}</p>`;
    if (y === Y) return `<p class="jr-cmp">Drag the timeline, or tap the chart below, to see how this trip changed over the years.</p>`;
    const k = r.minutes / T.minutes;
    const tail = k > 1.15 ? ` That’s ${k >= 2 ? `${k.toFixed(1)}×` : `${Math.round((k - 1) * 100)}%`} longer.` : k < 0.87 ? ' It was quicker then!' : '';
    return `<p class="jr-cmp">In ${y} this took about ${fmtMin(r.minutes)} ${changesTxt(r.changes)}; ${today}.${tail}</p>`;
  }
  fillLater() {
    const box = this.el?.out.querySelector('[data-later]');
    if (!box || !this.series) return;
    const y = this.year, s = this.series;
    let n = null;
    for (let t = y + 1; t <= this.app.YEAR_MAX; t++) if (s.get(t)) { n = t; break; }
    box.innerHTML = n ? `<button type="button" class="jr-btn" data-year="${n}">First possible in ${n}</button>` : '';
  }
  onOutClick(e) {
    const t = e.target.closest('button, input');
    if (!t) return;
    if (t.dataset.year) this.setYear(+t.dataset.year);
    else if (t.dataset.near) {
      this[t.dataset.which] = +t.dataset.near;
      this.syncInputs();
      this.plan({ fit: true, user: true });
    } else if (t.classList.contains('jr-ride')) this.ride && !this.ride.fin ? this.stopRide() : this.startRide();
    else if (t.classList.contains('jr-share')) this.copyLink(t);
    else if (t.classList.contains('jr-legbtn')) this.fit(+t.dataset.leg);
    else if (t.matches('.jr-follow input') && this.ride) this.ride.follow = t.checked;
  }
  async copyLink(btn) {
    const url = this.shareURL();
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch {}
    if (ok) { this.app.toast('Link copied: it opens this journey.'); btn.textContent = 'Copied'; setTimeout(() => { if (btn.isConnected) btn.textContent = 'Copy link'; }, 1600); }
    else window.prompt('Copy this link:', url);
  }
  drawMore() {
    if (!this.el || !this.eng?.ready) return;
    const S = this.net.stations, here = (id, p) => p != null && this.eng.placeById.get(id) === p;
    const recent = this.hub.store.get('journey-recent', [])
      .filter((r) => r && this.eng.placeById.has(r.a) && this.eng.placeById.has(r.b) && !(here(r.a, this.from) && here(r.b, this.to))).slice(0, 4);
    const chip = (a, b, y, why) => {
      const pa = this.eng.placeById.get(a), pb = this.eng.placeById.get(b);
      return `<button type="button" class="jr-chip" data-a="${esc(a)}" data-b="${esc(b)}" data-y="${y}"><b>${esc(this.placeName(pa, y))} → ${esc(this.placeName(pb, y))}</b><small>${y}${why ? ` · ${esc(why)}` : ''}</small></button>`;
    };
    const idOf = (name) => { const pl = this.eng.places.find((p) => p.name === name); return pl ? S[pl.main].id : null; };
    const tries = TRIES.map(([a, b, y, why]) => [idOf(a), idOf(b), y, why]).filter(([a, b]) => a && b);
    this.el.more.innerHTML = (recent.length ? `<h3>Recent</h3><div class="jr-chips">${recent.map((r) => chip(r.a, r.b, r.y)).join('')}</div>` : '')
      + (this.res ? '' : `<h3>Try one</h3><div class="jr-chips">${tries.map((t) => chip(...t)).join('')}</div>`);
  }

  // ---------------------------------------------------------------- the map
  ensureLayers() {
    const m = this.map;
    if (!m || !this.app.map2d.keepSource) return false;
    if (!this.layersOn) {
      this.layersOn = true;
      this.app.map2d.keepSource(SRC);
      // a new base map keeps my layers (the source is kept): recolour them to suit it
      m.on('style.load', () => {
        try { if (m.getSource(SRC) || this.sheet) { this.addLayers(); this.theme(); m.getSource(SRC)?.setData(this.fc); } } catch (e) { console.warn('[journey]', e); }
      });
    }
    if (m.getLayer('journey-line')) return true;
    try { this.addLayers(); this.theme(); } catch (e) { console.warn('[journey] layers:', e); return false; }
    return true;
  }
  addLayers() {
    const m = this.map;
    if (!m.getSource(SRC)) m.addSource(SRC, { type: 'geojson', data: this.fc });
    if (m.getLayer('journey-line')) return;
    const before = (...ids) => ids.find((id) => m.getLayer(id));
    const W = (a, b, c, d) => ['interpolate', ['exponential', 1.6], ['zoom'], 8, a, 11, b, 14, c, 17, d];
    const isRide = ['==', ['get', 'k'], 'ride'], isPt = ['==', ['geometry-type'], 'Point'], round = { 'line-cap': 'round', 'line-join': 'round' };
    // the route over the other lines but under the station dots, like a line on the map, only bolder
    const under = before('stations');
    m.addLayer({ id: 'journey-glow', type: 'line', source: SRC, filter: isRide, layout: round,
      paint: { 'line-color': '#000000', 'line-opacity': 0.22, 'line-blur': 4, 'line-width': W(9, 14, 24, 38) } }, under);
    m.addLayer({ id: 'journey-casing', type: 'line', source: SRC, filter: isRide, layout: round,
      paint: { 'line-color': '#ffffff', 'line-width': W(5, 8, 14, 23) } }, under);
    m.addLayer({ id: 'journey-line', type: 'line', source: SRC, filter: isRide, layout: round,
      paint: { 'line-color': ['get', 'color'], 'line-width': W(3, 5, 9.5, 16) } }, under);
    m.addLayer({ id: 'journey-walk', type: 'line', source: SRC, filter: ['==', ['get', 'k'], 'walk'], layout: round,
      paint: { 'line-color': '#3b3f46', 'line-width': W(2.2, 3.2, 5, 7), 'line-dasharray': [0.1, 1.8] } }, under);
    const R = (a, b) => ['interpolate', ['linear'], ['zoom'], 8, ['case', ['==', ['get', 'k'], 'x'], a * 0.8, a], 12, ['case', ['==', ['get', 'k'], 'x'], b * 0.8, b], 16, ['case', ['==', ['get', 'k'], 'x'], b * 1.4, b * 1.6]];
    m.addLayer({ id: 'journey-stops', type: 'circle', source: SRC, filter: isPt,
      paint: { 'circle-radius': R(4, 8), 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'color'],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 12, 3.2, 16, 4.5] } }, before('live-sel-ring', 'station-labels'));
    m.addLayer({ id: 'journey-labels', type: 'symbol', source: SRC, filter: isPt,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['literal', ['Noto Sans Bold']],
        'text-size': ['interpolate', ['linear'], ['zoom'], 8, ['case', ['==', ['get', 'k'], 'x'], 11, 12.5], 14, ['case', ['==', ['get', 'k'], 'x'], 13.5, 15.5]],
        'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 1.1, 'text-justify': 'auto',
        'symbol-sort-key': ['get', 'rank'], 'text-padding': 2 },
      paint: { 'text-color': '#15171c', 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 2 } });
  }
  theme() {
    const m = this.map, L = LOOK[this.app.map2d.baseStyle] || LOOK.light;
    if (!m.getLayer('journey-line')) return;
    m.setPaintProperty('journey-casing', 'line-color', L.casing);
    m.setPaintProperty('journey-glow', 'line-opacity', L.glow);
    m.setPaintProperty('journey-walk', 'line-color', L.walk);
    m.setPaintProperty('journey-labels', 'text-color', L.label);
    m.setPaintProperty('journey-labels', 'text-halo-color', L.halo);
  }
  /** Put the route on the map (and keep it in step with the diagram morph). */
  draw() {
    const r = this.res, mo = this.app.state.morph || 0;
    this.morphShown = mo;
    if (!r) { this.fc = NONE; this.map.getSource(SRC)?.setData(NONE); return; }
    if (!this.ensureLayers()) return;
    const at = (p) => (mo > 0 ? morph(p[0], p[1], mo) : p), S = this.net.stations;
    const feats = [], pts = [];
    this.legCoords = [];
    r.steps.forEach((st, n) => {
      let c;
      if (st.ride) {
        c = this.eng.legCoords(st).map(at);
        feats.push({ type: 'Feature', properties: { k: 'ride', color: this.net.color(st.L) }, geometry: { type: 'LineString', coordinates: c } });
      } else if (st.walk) {
        c = [at(S[st.a].ll), at(S[st.b].ll)];
        feats.push({ type: 'Feature', properties: { k: 'walk' }, geometry: { type: 'LineString', coordinates: c } });
      } else if (st.change && st.to != null && st.to !== st.at) {
        feats.push({ type: 'Feature', properties: { k: 'walk' }, geometry: { type: 'LineString', coordinates: [at(S[st.at].ll), at(S[st.to].ll)] } });
      }
      this.legCoords[n] = c || null;
    });
    const rides = r.steps.filter((s) => s.ride);
    const pt = (s, k, color, rank) => pts.push({ type: 'Feature', properties: { k, color, rank, name: this.stName(s) }, geometry: { type: 'Point', coordinates: at(S[s].ll) } });
    r.steps.forEach((st, n) => { if (n > 0 && (st.ride || st.walk)) pt(st.a, 'x', '#111111', 2); });
    pt(r.from, 'a', this.net.color(rides[0].L), 0);
    pt(r.to, 'b', this.net.color(rides[rides.length - 1].L), 1);
    this.fc = { type: 'FeatureCollection', features: [...feats, ...pts] };
    this.map.getSource(SRC)?.setData(this.fc);
  }
  /** Fit the route (or one leg of it) into the part of the map the sheet and panels leave free. */
  fit(leg) {
    const cs = (leg != null ? [this.legCoords?.[leg]] : this.legCoords || []).filter(Boolean).flat();
    if (!cs.length || this.app.state.mode !== 'map') return;
    const m = this.map, pad = this.pads();
    if (!pad) return;
    const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    m.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: pad, maxZoom: 15, duration: reduce ? 0 : 700 });
  }
  /** The map's margins hidden by the top bar, the timeline, this sheet and the side panel (px). */
  pads() {
    const m = this.map, box = m.getContainer().getBoundingClientRect();
    if (!box.width) return null;
    const rect = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && r.width > 0 && r.height > 0 ? r : null; };
    // (the names at each end sit beside their dots: leave room for them too)
    const pad = { top: 40, bottom: 40, left: 40, right: 90 };
    const top = rect('.topbar'), tl = rect('#timeline'), sh = this.sheet?.el.getBoundingClientRect(), panel = rect('#panel');
    if (top) pad.top = Math.max(pad.top, top.bottom - box.top + 24);
    if (tl) pad.bottom = Math.max(pad.bottom, box.bottom - tl.top + 48);
    const phone = box.width <= 760;
    if (sh && phone) pad.bottom = Math.max(pad.bottom, box.bottom - sh.top + 24);
    else if (sh) pad.left = Math.max(pad.left, sh.right - box.left + 40);
    if (panel && !phone && !document.getElementById('panel')?.classList.contains('collapsed')) pad.right = Math.max(pad.right, box.right - panel.left + 90);
    const kx = Math.min(1, (box.width - 60) / (pad.left + pad.right)), ky = Math.min(1, (box.height - 60) / (pad.top + pad.bottom));
    for (const s of ['left', 'right']) pad[s] *= kx;
    for (const s of ['top', 'bottom']) pad[s] *= ky;
    pad.w = box.width; pad.h = box.height;
    return pad;
  }
  /** Move the map so p sits in the middle of the free part of it (no lasting camera padding). */
  follow(p, pad, zoom) {
    const m = this.map;
    if (zoom != null) m.jumpTo({ zoom });
    const at = m.project(p), cx = pad.left + (pad.w - pad.left - pad.right) / 2, cy = pad.top + (pad.h - pad.top - pad.bottom) / 2;
    const dx = at.x - cx, dy = at.y - cy;
    if (Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3) return;
    const c = m.project(m.getCenter());
    m.jumpTo({ center: m.unproject([c.x + dx, c.y + dy]) });
  }

  // ---------------------------------------------------------------- "Ride it"
  startRide() {
    const r = this.res;
    if (!r || !this.legCoords || this.app.state.mode !== 'map') return;
    this.stopRide();
    const S = this.net.stations, mo = this.app.state.morph || 0, at = (p) => (mo > 0 ? morph(p[0], p[1], mo) : p);
    // the journey as moves and pauses on the model's clock (the first wait left out)
    const segs = [];
    let clock = 0;
    const move = (coords, min, color, n, label) => {
      const cum = [0];
      for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + dkm(coords[i - 1], coords[i]));
      segs.push({ t0: clock, t1: clock + min, coords, cum, color, n, label });
      clock += min;
    };
    const pause = (min, color, n, label) => { const p = segs[segs.length - 1]; segs.push({ t0: clock, t1: clock + min, at: p.coords[p.coords.length - 1], color, n, label }); clock += min; };
    r.steps.forEach((st, n) => {
      if (st.walk) { move([at(S[st.a].ll), at(S[st.b].ll)], st.min, '#6b7079', n, `Walking to ${this.stName(st.b)}`); if (st.wait) pause(st.wait, '#6b7079', n, `Waiting at ${this.stName(st.b)}`); return; }
      if (st.change) {
        if (st.to != null && st.to !== st.at) {
          move([at(S[st.at].ll), at(S[st.to].ll)], st.walkMin, '#6b7079', n, `Changing at ${this.stName(st.at)}`);
          pause(Math.max(0, st.min - st.walkMin), '#111111', n, `Changing at ${this.stName(st.at)}`);
        } else pause(st.min, '#111111', n, `Changing at ${this.stName(st.at)}`);
        return;
      }
      if (!st.ride) return;
      const color = this.net.color(st.L), name = this.lineName(st.L);
      st.edges.forEach((id, k) => {
        const e = this.eng.E[id], kd = kindOf(e.L, r.year, e.mid, e.tram);
        if (k) pause(kd.dwell / 60, color, n, `${name} · ${this.stName(e.s0)}`);
        move(this.eng.legCoords({ edges: [id] }).map(at), rideMin(e, kd), color, n, `${name} · to ${this.stName(e.s1)}`);
      });
    });
    const total = clock, secs = Math.max(4, Math.min(12, 3 + total * 0.13));
    const el = document.createElement('div');
    el.className = 'jr-train';
    el.innerHTML = '<i></i><span></span>';
    const marker = new maplibregl.Marker({ element: el }).setLngLat(segs[0].coords[0]).addTo(this.map);
    const followBox = this.sheet?.body.querySelector('.jr-follow input');
    const ride = { segs, total, secs, marker, el, k: 0, t0: 0, raf: 0, follow: !!followBox?.checked, lastN: -1, label: '' };
    this.ride = ride;
    const btn = this.sheet?.body.querySelector('.jr-ride');
    if (btn) { btn.textContent = '■ Stop'; btn.setAttribute('aria-pressed', 'true'); }
    // the camera: close in to the start if following, and stop following if the map is dragged
    ride.onDrag = (e) => { if (e.originalEvent && this.ride) { this.ride.follow = false; if (followBox) followBox.checked = false; } };
    this.map.on('dragstart', ride.onDrag);
    if (matchMedia('(max-width: 760px)').matches) this.fold(true);   // a phone: give the ride the map
    ride.pad = this.pads() || { left: 0, right: 0, top: 0, bottom: 0, w: 0, h: 0 };
    if (ride.follow) this.follow(segs[0].coords[0], ride.pad, Math.max(this.map.getZoom(), 12.5));
    const frame = (now) => {
      if (this.ride !== ride) return;
      if (!ride.t0) ride.t0 = now;
      const t = Math.min(total, ((now - ride.t0) / 1000) * (total / secs));
      while (ride.k < segs.length - 1 && segs[ride.k].t1 < t) ride.k++;
      const s = segs[ride.k];
      let p;
      if (s.at) p = s.at;
      else {
        const L = s.cum[s.cum.length - 1], d = L * Math.max(0, Math.min(1, (t - s.t0) / ((s.t1 - s.t0) || 1)));
        let i = 1;
        while (i < s.cum.length - 1 && s.cum[i] < d) i++;
        const f = (d - s.cum[i - 1]) / ((s.cum[i] - s.cum[i - 1]) || 1);
        p = [s.coords[i - 1][0] + (s.coords[i][0] - s.coords[i - 1][0]) * f, s.coords[i - 1][1] + (s.coords[i][1] - s.coords[i - 1][1]) * f];
      }
      marker.setLngLat(p);
      if (ride.follow) this.follow(p, ride.pad);
      if (s.color !== ride.color) { ride.color = s.color; el.style.setProperty('--c', s.color); }
      const label = `${Math.floor(t)} min`;
      if (label !== ride.label) { ride.label = label; el.lastChild.textContent = label; }
      if (s.n !== ride.lastN) { ride.lastN = s.n; this.markStep(s.n); }
      if (t >= total) { this.endRide(ride); return; }
      ride.raf = requestAnimationFrame(frame);
    };
    ride.raf = requestAnimationFrame(frame);
  }
  markStep(n) {
    const list = this.sheet?.body.querySelectorAll('.jr-s[data-leg]');
    list?.forEach((li) => li.classList.toggle('is-now', +li.dataset.leg === n));
  }
  endRide(ride) {
    cancelAnimationFrame(ride.raf);
    ride.fin = true;
    ride.el.classList.add('is-done');
    ride.el.lastChild.textContent = fmtMin(this.res?.minutes ?? ride.total);
    this.map.off('dragstart', ride.onDrag);
    const btn = this.sheet?.body.querySelector('.jr-ride');
    if (btn) { btn.textContent = '↻ Ride again'; btn.setAttribute('aria-pressed', 'false'); }
    this.markStep(-1);
    // leave the train at the far end for a moment
    ride.fadeT = setTimeout(() => { if (this.ride === ride) this.stopRide(); }, 4000);
  }
  stopRide() {
    const r = this.ride;
    if (!r) return;
    this.ride = null;
    cancelAnimationFrame(r.raf);
    clearTimeout(r.fadeT);
    r.marker?.remove();
    if (r.onDrag) this.map.off('dragstart', r.onDrag);
    const btn = this.sheet?.body.querySelector('.jr-ride');
    if (btn) { btn.textContent = '▶ Ride it'; btn.setAttribute('aria-pressed', 'false'); }
    this.markStep(-1);
  }

  // ---------------------------------------------------------------- "Through the years"
  startSeries() {
    const key = `${this.from}|${this.to}|${this.mode}`;
    if (key === this.seriesKey && this.series) { this.drawChart(); this.fillLater(); return; }
    this.seriesStop?.();
    this.seriesKey = key;
    const series = new Map(), mine = { stop: false };
    this.series = series;
    this.seriesDone = false;
    this.seriesStop = () => { mine.stop = true; };
    let lastDraw = 0;
    const gen = this.eng.series(this.from, this.to, this.mode, this.app.YEAR_MIN, this.app.YEAR_MAX, (y, v) => {
      series.set(y, v);
      const now = NOW();
      if (now - lastDraw > 120) { lastDraw = now; this.drawChart(); }
    });
    drive(gen, { idle: true, cancelled: () => mine.stop || !this.sheet }).then((v) => {
      if (v === CANCELLED || mine.stop || this.series !== series) return;
      this.seriesDone = true;
      this.drawChart();
      this.fillLater();
    }).catch((e) => console.error('[journey] series', e));
  }
  /** Years where the trip got quicker because a line it now uses arrived: [{ y, L, drop }]. */
  milestones() {
    const s = this.series, out = [];
    let prev = null, any = false;
    for (let y = this.app.YEAR_MIN; y <= this.app.YEAR_MAX; y++) {
      const v = s.get(y);
      if (v === undefined) break;
      if (v && !any) { any = true; if (y > this.app.YEAR_MIN) out.push({ y, first: true, L: v.lines[0], drop: 0 }); }
      else if (v && prev) {
        const fresh = v.lines.filter((L) => !prev.lines.includes(L)), drop = prev.minutes - v.minutes;
        if (fresh.length && drop > Math.max(1.5, prev.minutes * 0.06)) out.push({ y, L: fresh[0], drop });
      }
      prev = v;
    }
    // the biggest few, and the first
    const firsts = out.filter((m) => m.first).slice(0, 1);
    const big = out.filter((m) => !m.first).sort((a, b) => b.drop - a.drop).slice(0, 5).sort((a, b) => a.y - b.y);
    return [...firsts, ...big];
  }
  drawChart() {
    if (!this.el || !this.series) return;
    const sec = this.el.years, svg = this.el.chart, s = this.series;
    const Y0 = this.app.YEAR_MIN, Y1 = this.app.YEAR_MAX;
    const vals = [...s.values()].filter(Boolean);
    sec.hidden = false;
    if (!vals.length) {
      svg.innerHTML = '';
      svg.setAttribute('viewBox', '0 0 10 1');
      this.el.read.textContent = this.seriesDone ? '' : 'Working it out…';
      this.el.insight.textContent = this.seriesDone ? 'No year had a way between these two stations.' : '';
      sec.classList.toggle('is-empty', true);
      return;
    }
    sec.classList.remove('is-empty');
    const W = Math.max(260, Math.round(svg.clientWidth || this.el.out.clientWidth || 400)), H = 132;
    const M = { l: 30, r: 10, t: 22, b: 20 };
    const max = Math.max(...vals.map((v) => v.minutes));
    const step = max > 150 ? 60 : max > 80 ? 30 : max > 40 ? 20 : 10;
    const top = Math.ceil(max / step) * step;
    const X = (y) => M.l + ((y - Y0) / (Y1 - Y0)) * (W - M.l - M.r), Yp = (m) => M.t + (1 - m / top) * (H - M.t - M.b);
    let d = '', area = '', run = null;
    const flush = () => { if (run) { area += `M${run.x0},${H - M.b}${run.pts}L${run.x1},${H - M.b}Z`; run = null; } };
    for (let y = Y0; y <= Y1; y++) {
      const v = s.get(y);
      if (!v) { flush(); continue; }
      const x0 = X(y - 0.5 < Y0 ? Y0 : y - 0.5), x1 = X(y + 0.5 > Y1 ? Y1 : y + 0.5), yy = Yp(v.minutes);
      if (!run) { d += `M${x0.toFixed(1)},${yy.toFixed(1)}`; run = { x0: x0.toFixed(1), pts: `L${x0.toFixed(1)},${yy.toFixed(1)}` }; }
      else { d += `L${x0.toFixed(1)},${yy.toFixed(1)}`; run.pts += `L${x0.toFixed(1)},${yy.toFixed(1)}`; }
      d += `L${x1.toFixed(1)},${yy.toFixed(1)}`; run.pts += `L${x1.toFixed(1)},${yy.toFixed(1)}`; run.x1 = x1.toFixed(1);
    }
    flush();
    const grid = [];
    for (let m = 0; m <= top; m += step) grid.push(`<line x1="${M.l}" x2="${W - M.r}" y1="${Yp(m)}" y2="${Yp(m)}" class="jr-g"/><text x="${M.l - 5}" y="${Yp(m) + 3.5}" class="jr-ax" text-anchor="end">${m}</text>`);
    const decades = [];
    const every = W < 340 ? 40 : 20;
    for (let y = 1880; y <= Y1 - 8; y += every) decades.push(`<text x="${X(y)}" y="${H - 5}" class="jr-ax" text-anchor="middle">${y}</text>`);
    decades.push(`<text x="${X(Y1)}" y="${H - 5}" class="jr-ax" text-anchor="end">now</text>`);
    // not possible yet: a hatched stretch
    let first = null;
    for (let y = Y0; y <= Y1; y++) if (s.get(y)) { first = y; break; }
    const none = first && first > Y0 + 2 ? `<rect x="${M.l}" y="${M.t}" width="${X(first) - M.l}" height="${H - M.t - M.b}" class="jr-hatch-bg"/>`
      + (X(first) - M.l > 70 ? `<text x="${(M.l + X(first)) / 2}" y="${(M.t + H - M.b) / 2 + 4}" class="jr-ax" text-anchor="middle">not possible yet</text>` : '') : '';
    const ms = this.seriesDone ? this.milestones() : [];
    const lab = [];
    let lastX = -1e9, row = 0;
    for (const m of ms) {
      const v = s.get(m.y), x = X(m.y), yy = Yp(v.minutes);
      row = x - lastX < 78 ? (row + 1) % 2 : 0;
      lastX = x;
      const ty = Math.max(M.t - 9 + row * 11, 9 + row * 11);
      const anchor = x > W - 70 ? 'end' : x < M.l + 40 ? 'start' : 'middle';
      const nm = m.first ? 'first possible' : this.lineName(m.L, m.y).replace(/ (line|Railway|Tube)$/, '').replace(/^Great Northern, Piccadilly & Brompton$/, 'Piccadilly').replace(/ \(Overground\)$/, '');
      lab.push(`<g class="jr-mk" data-y="${m.y}"><line x1="${x}" x2="${x}" y1="${ty + 3}" y2="${yy - 4}" class="jr-mk-l"/><circle cx="${x}" cy="${yy}" r="3.6" style="fill:${this.net.color(m.L)}"/>`
        + `<text x="${x}" y="${ty}" text-anchor="${anchor}" class="jr-mk-t"><tspan class="jr-mk-y">${m.y}</tspan> ${esc(nm)}</text></g>`);
    }
    const cy = this.year, cv = s.get(cy);
    const cur = `<line x1="${X(cy)}" x2="${X(cy)}" y1="${M.t - 2}" y2="${H - M.b}" class="jr-now-l"/>` + (cv ? `<circle cx="${X(cy)}" cy="${Yp(cv.minutes)}" r="5" class="jr-now-c"/>` : '');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    svg.innerHTML = '<defs><pattern id="jr-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="jr-hatch-l"/></pattern></defs>'
      + `${none}${grid.join('')}<path d="${area}" class="jr-area"/><path d="${d}" class="jr-path"/>${decades.join('')}${lab.join('')}${cur}<rect class="jr-hit" x="${M.l}" y="0" width="${W - M.l - M.r}" height="${H}"/>`;
    this.chartGeom = { X, W, M, Y0, Y1 };
    svg.setAttribute('aria-valuemin', Y0); svg.setAttribute('aria-valuemax', Y1); svg.setAttribute('aria-valuenow', cy);
    svg.setAttribute('aria-valuetext', cv ? `${cy}: about ${fmtMin(cv.minutes)}, ${changesTxt(cv.changes)}` : `${cy}: not possible`);
    this.readout(this.hoverY ?? cy);
    // the story in one line
    const today = s.get(Y1), firstV = first ? s.get(first) : null;
    let worst = null;
    for (const [y, v] of s) if (v && (!worst || v.minutes > worst.v.minutes)) worst = { y, v };
    if (!this.seriesDone) this.el.insight.textContent = 'Working out the other years…';
    else if (today && worst && worst.v.minutes > today.minutes * 1.2) {
      const k = worst.v.minutes / today.minutes;
      this.el.insight.textContent = `Slowest in ${worst.y} at about ${fmtMin(worst.v.minutes)}; today about ${fmtMin(today.minutes)}, ${k >= 1.95 ? `${k.toFixed(1)} times as fast` : `${Math.round((1 - 1 / k) * 100)}% quicker`}.${first > Y0 ? ` First possible in ${first}.` : ''}`;
    } else if (firstV) this.el.insight.textContent = `Possible from ${first}${today ? `; about ${fmtMin(today.minutes)} today` : ''}. It hasn’t changed much since.`;
    else this.el.insight.textContent = '';
  }
  readout(y) {
    if (!this.el || !this.series) return;
    const v = this.series.get(y);
    this.el.read.textContent = v === undefined ? (this.seriesDone ? '' : 'Working it out…') : v ? `${y} · about ${fmtMin(v.minutes)} · ${v.changes ? plural(v.changes, 'change') : 'direct'}` : `${y} · not possible`;
  }
  bindChart() {
    const svg = this.el.chart;
    const yearAt = (e) => {
      const g = this.chartGeom;
      if (!g) return null;
      const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * g.W;
      return Math.max(g.Y0, Math.min(g.Y1, Math.round(g.Y0 + ((x - g.M.l) / (g.W - g.M.l - g.M.r)) * (g.Y1 - g.Y0))));
    };
    let dragging = false;
    svg.addEventListener('pointermove', (e) => {
      const y = yearAt(e);
      if (y == null) return;
      this.hoverY = y;
      this.readout(y);
      if (dragging && y !== this.year) this.setYear(y);
    });
    svg.addEventListener('pointerleave', () => { this.hoverY = null; this.readout(this.year); });
    svg.addEventListener('pointerdown', (e) => {
      const y = yearAt(e);
      if (y == null) return;
      dragging = true;
      svg.setPointerCapture?.(e.pointerId);
      this.setYear(y);
    });
    const up = () => { dragging = false; };
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
    svg.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key];
      if (d) { e.preventDefault(); this.setYear(this.year + d); }
      else if (e.key === 'Home') { e.preventDefault(); this.setYear(this.app.YEAR_MIN); }
      else if (e.key === 'End') { e.preventDefault(); this.setYear(this.app.YEAR_MAX); }
    });
  }
}
