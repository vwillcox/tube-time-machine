// Live trains: where one line's trains are right now, estimated from TfL's arrival predictions and
// run along the app's own track, with a card for each train and a camera that can follow one.
//
// The data is TfL's Unified API, /Line/{id}/Arrivals: one row for every station each train is
// predicted to call at, with a countdown. It is about a minute old when it arrives, so each train
// gets a timetable from those rows (leave the last station, arrive at the next, wait, go on) and is
// drawn where that timetable puts it now. Every 30 s a fresh poll gives a fresh timetable; the train
// glides onto it, never backwards. Nothing is asked of TfL until Live is switched on, and polling
// stops while the tab is hidden, the timeline leaves today, or Live is off.
// Powered by TfL Open Data. Not affiliated with or endorsed by TfL.

import { morph, isOpen } from './network.js';
import { hub } from './hub.js';

const API = 'https://api.tfl.gov.uk';
const POLL_MS = 30000;            // TfL caches arrivals for 30 s: asking more often gets nothing newer
const STATUS_MS = 3 * 60000;
const DWELL = 25000;              // ms a train waits at a station, when the countdowns leave room for it
const FEED_LAG = 75000;           // how old the data typically is when it arrives (55–95 s)
const STALE_MS = 150000;          // no fresh data for this long: draw the trains faded
const KEY_STORE = 'tt-tfl-key', LINE_STORE = 'tt-live-line';
const SAMPLE_DIR = 'tools/live/samples/';
const SAMPLES = { victoria: 3, central: 3, northern: 3, district: 3, elizabeth: 3, mildmay: 3, dlr: 1 };

/** The lines Live can show: the app's id, TfL's, a name, the network group (for the chips), and
 *  how good TfL's train numbers are: 'patchy' (sub-surface lines), 'journey' (a number per trip,
 *  not per train) or 'approx' (the DLR: no numbers or locations at all, so only rough dots). */
export const LIVE_LINES = [
  ['bakerloo', 'bakerloo', 'Bakerloo', 'tube'],
  ['central', 'central', 'Central', 'tube'],
  ['circle', 'circle', 'Circle', 'tube', 'patchy'],
  ['district', 'district', 'District', 'tube', 'patchy'],
  ['hammersmith', 'hammersmith-city', 'Hammersmith & City', 'tube', 'patchy'],
  ['jubilee', 'jubilee', 'Jubilee', 'tube'],
  ['metropolitan', 'metropolitan', 'Metropolitan', 'tube', 'patchy'],
  ['northern', 'northern', 'Northern', 'tube'],
  ['piccadilly', 'piccadilly', 'Piccadilly', 'tube'],
  ['victoria', 'victoria', 'Victoria', 'tube'],
  ['waterloo', 'waterloo-city', 'Waterloo & City', 'tube'],
  ['elizabeth', 'elizabeth', 'Elizabeth line', 'elizabeth', 'journey'],
  ['liberty', 'liberty', 'Liberty', 'overground', 'journey'],
  ['lioness', 'lioness', 'Lioness', 'overground', 'journey'],
  ['mildmay', 'mildmay', 'Mildmay', 'overground', 'journey'],
  ['suffragette', 'suffragette', 'Suffragette', 'overground', 'journey'],
  ['weaver', 'weaver', 'Weaver', 'overground', 'journey'],
  ['windrush', 'windrush', 'Windrush', 'overground', 'journey'],
  ['dlr', 'dlr', 'DLR', 'dlr', 'approx'],
].map(([id, tfl, name, group, quality = 'good']) => ({ id, tfl, name, group, quality }));
const INFO = Object.fromEntries(LIVE_LINES.map((l) => [l.id, l]));

// Stations whose TfL id differs from the app's (most others are found by name, see LineModel.resolve)
const ALIAS = {
  '940GZZBPSUST': '940GZZLU991',   // Battersea Power Station
  '940GZZNEUGST': '940GZZLU990',   // Nine Elms
  '910GPADTON': '910GPADTLL',      // Paddington (the Elizabeth line has two ids there)
  '910GFRNDXR': '910GFNTLSR', '910GFRNDNLT': '910GFNTLSR',   // Farringdon
  '910GHTRWAPT': '940GZZLUHRC', '910GHTRWTM4': '940GZZLUHR4', '910GHTRWTM5': '940GZZLUHR5',   // Heathrow
  '910GWCHAPXR': '910GWCHAPEL', '910GCANWHRF': '910G950', '910GABWDXR': '910GABWD',
  '910GCLPHMJC': '910GCLPHMJ1',    // Clapham Junction
  '910GRICHMND': '940GZZLURMD', '910GKEWGRDN': '940GZZLUKWG', '910GGNRSBRY': '940GZZLUGBY',
  '910GWBRMPTN': '940GZZLUWBN', '910GKENOLYM': '940GZZLUKOY', '910GWLSDJHL': '940GZZLUWJN',
};

// ------------------------------------------------------------------ small helpers
const KX = Math.cos(51.5 * Math.PI / 180) * 111320, KY = 110540;   // metres per degree, in London
const dist = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);
const bearingOf = (a, b) => (Math.atan2((b[0] - a[0]) * KX, (b[1] - a[1]) * KY) * 180 / Math.PI + 360) % 360;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** A station name boiled down for matching: "King's Cross St. Pancras Underground Station" -> "kingscrossstpancras". */
export function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/\s+platform\s+\w+$/, '')
    .replace(/ (underground|rail|dlr|tram|overground|elizabeth line) (station|stop)$/, '')
    .replace(/\(.*?\)/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}
const shortName = (s) => String(s || '').replace(/ (Underground|Rail|DLR) Station$/, '').replace(/^London (?=\w)/, '');

/** TfL's currentLocation text ("Between Euston and Warren Street", "At Oxford Circus Platform 2",
 *  "Left Pimlico", "Brixton Area") as { kind, a, splits }, with raw station-name tokens. */
export function parseLocation(text) {
  const t = String(text || '').trim().replace(/\s+Platform\s+\w+$/i, '');
  let m;
  if (!t) return { kind: 'none' };
  if (/^At Platform$/i.test(t)) return { kind: 'atPlatform' };
  if (/sidings|depot/i.test(t)) return { kind: 'depot', raw: t };
  if ((m = t.match(/^At (.+)$/i))) return { kind: 'at', a: m[1] };
  if ((m = t.match(/^Approaching (.+)$/i))) return { kind: 'approaching', a: m[1] };
  if ((m = t.match(/^(?:Departed|Left|Leaving) (.+)$/i))) return { kind: 'departed', a: m[1] };
  if ((m = t.match(/^Between (.+)$/i))) {
    // names can contain " and " (Elephant and Castle): try every split
    const parts = m[1].split(' and '), splits = [];
    for (let i = 1; i < parts.length; i++) splits.push([parts.slice(0, i).join(' and '), parts.slice(i).join(' and ')]);
    return { kind: 'between', splits };
  }
  if ((m = t.match(/^(?:North|South|East|West) of (.+)$/i))) return { kind: 'near', a: m[1] };
  if ((m = t.match(/^(?:Near )?(.+?) Area$/i))) return { kind: 'near', a: m[1] };
  if (/junction/i.test(t)) return { kind: 'depot', raw: t };
  return { kind: 'unknown', raw: t };
}

/** Nearest point of polyline c to p: { k (end of its segment), t, d (m), p }. */
function nearestOn(c, p) {
  let best = { k: 1, t: 0, d: Infinity, p: c[0] };
  for (let k = 1; k < c.length; k++) {
    const ax = (c[k - 1][0] - p[0]) * KX, ay = (c[k - 1][1] - p[1]) * KY;
    const dx = (c[k][0] - c[k - 1][0]) * KX, dy = (c[k][1] - c[k - 1][1]) * KY, L2 = dx * dx + dy * dy;
    const t = L2 ? clamp(-(ax * dx + ay * dy) / L2, 0, 1) : 0;
    const d = Math.hypot(ax + dx * t, ay + dy * t);
    if (d < best.d) best = { k, t, d, p: [c[k - 1][0] + (c[k][0] - c[k - 1][0]) * t, c[k - 1][1] + (c[k][1] - c[k - 1][1]) * t] };
  }
  return best;
}

// a binary heap of [distance, node], for Dijkstra
function hpush(h, x) { h.push(x); let i = h.length - 1; while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } }
function hpop(h) {
  const top = h[0], last = h.pop();
  if (h.length) {
    h[0] = last;
    for (let i = 0; ;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (r < h.length && h[r][0] < h[m][0]) m = r;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]]; i = m;
    }
  }
  return top;
}
function dijkstra(adj, src, { target = -1, maxD = Infinity, stop = null } = {}) {
  const D = new Float64Array(adj.length).fill(Infinity), prev = new Int32Array(adj.length).fill(-1);
  const h = [[0, src]];
  D[src] = 0;
  while (h.length) {
    const [d, u] = hpop(h);
    if (d > D[u]) continue;
    if (u === target || d > maxD) break;
    if (stop && u !== src && stop(u, d)) continue;
    for (const [v, w] of adj[u]) {
      const nd = d + w;
      if (nd < D[v]) { D[v] = nd; prev[v] = u; hpush(h, [nd, v]); }
    }
  }
  return { D, prev };
}

// ------------------------------------------------------------------ one line's track and stations
/** A line as a graph: its track today (the app's own geometry), its stations snapped onto it, which
 *  stations are next to which, and the track between any two of them. */
export class LineModel {
  constructor(net, line, year) {
    this.net = net; this.line = line;
    this.st = new Map();
    net.stations.forEach((s, idx) => {
      if ((s.o[line] || []).some(([a, b]) => isOpen(a, b, year))) this.st.set(s.id, { id: s.id, name: s.n, ll: s.ll, idx });
    });
    this.names = new Map();
    for (const s of this.st.values()) this.names.set(norm(s.name), s.id);
    // stations sharing a name on this line (Liverpool Street, Paddington on the Circle): id -> the others
    this.twins = new Map();
    for (const s of this.st.values()) {
      const tw = [...this.st.values()].filter((o) => o.id !== s.id && o.name === s.name).map((o) => o.id);
      if (tw.length) this.twins.set(s.id, tw);
    }
    this._ids = new Map(); this._legs = new Map(); this._hops = new Map();
    this.runs = new Map();           // "a>b" -> observed arrival-to-arrival times (ms)
    this._build(year);
  }

  _build(year) {
    const F = this.net.features.filter((f) => f.o.some(([id, a, b]) => id === this.line && isOpen(a, b, year)));
    const P = [], adj = [];
    const node = (p) => { P.push(p); adj.push([]); return P.length - 1; };
    const link = (a, b, w) => { if (a === b) return; w ??= dist(P[a], P[b]); adj[a].push([b, w]); adj[b].push([a, w]); };
    const feats = F.map((f) => {
      const ids = f.c.map(node);
      for (let k = 1; k < ids.length; k++) link(ids[k - 1], ids[k]);
      return { c: f.c, ids };
    });
    // pieces of track meet end to end (within a few metres), or a branch joins the middle of another
    const ends = feats.flatMap((f, j) => [{ j, n: f.ids[0], p: f.c[0] }, { j, n: f.ids[f.ids.length - 1], p: f.c[f.c.length - 1] }]);
    for (const e of ends) {
      const near = ends.filter((o) => o.j !== e.j && dist(o.p, e.p) < 15);
      if (near.length) { for (const o of near) link(e.n, o.n); continue; }
      let best = null;
      for (const o of ends) if (o.j !== e.j) { const d = dist(o.p, e.p); if (d < 40 && (!best || d < best.d)) best = { d, o }; }
      if (best) { link(e.n, best.o.n); continue; }
      let foot = null;
      feats.forEach((f, j) => { if (j === e.j) return; const q = nearestOn(f.c, e.p); if (q.d < 15 && (!foot || q.d < foot.d)) foot = { ...q, f }; });
      if (foot) { link(e.n, foot.f.ids[foot.k - 1]); link(e.n, foot.f.ids[foot.k]); }
    }
    // stations: a hub node joined (at no cost) to its foot on each track that passes close by
    this.snode = new Map(); this.hub = new Map(); this.foot = new Map();
    const cuts = new Map();   // "feature:segment" -> feet to put into that segment
    for (const s of this.st.values()) {
      const sn = node(s.ll);
      this.snode.set(s.id, sn); this.hub.set(sn, s.id);
      const hits = feats.map((f, j) => ({ j, ...nearestOn(f.c, s.ll) })).sort((a, b) => a.d - b.d);
      if (!hits.length) continue;
      const lim = Math.min(250, Math.max(70, hits[0].d + 45));
      for (const h of hits) {
        if (h.d > lim) break;
        const fn = node(h.p);
        link(sn, fn, 0.01);
        this.foot.set(fn, s.id);
        const k = h.j + ':' + h.k;
        if (!cuts.has(k)) cuts.set(k, []);
        cuts.get(k).push({ fn, t: h.t });
      }
    }
    // the feet go into the track itself (a train can't slip past a station between them)
    for (const [k, feet] of cuts) {
      const [j, s] = k.split(':').map(Number), a = feats[j].ids[s - 1], b = feats[j].ids[s];
      adj[a] = adj[a].filter(([v]) => v !== b);
      adj[b] = adj[b].filter(([v]) => v !== a);
      const seq = [a, ...feet.sort((x, y) => x.t - y.t).map((f) => f.fn), b];
      for (let i = 1; i < seq.length; i++) link(seq[i - 1], seq[i]);
    }
    this.P = P; this.adj = adj;
    // neighbours: the stations reached along the track without passing another of this line's stations
    this.nbrs = new Map();
    for (const s of this.st.values()) {
      const m = new Map();
      dijkstra(adj, this.snode.get(s.id), { maxD: 30000, stop: (u, d) => {
        const id = this.foot.get(u) ?? this.hub.get(u);
        // its twin (the other Liverpool Street) shares its tunnels: look past it
        if (id === undefined || id === s.id || this.twins.get(s.id)?.includes(id)) return false;
        if (!m.has(id) || m.get(id) > d) m.set(id, d);
        return true;
      } });
      this.nbrs.set(s.id, m);
    }
    for (const [a, m] of this.nbrs) for (const [b, d] of m) if (!this.nbrs.get(b).has(a)) this.nbrs.get(b).set(a, d);
    // a station the track data doesn't reach (the Windrush line's Canonbury and Clapham Junction):
    // join it to its nearest station on the line, and the nearest one the other way, in straight lines
    for (const s of this.st.values()) {
      if (this.nbrs.get(s.id).size) continue;
      const near = [...this.st.values()].filter((o) => o.id !== s.id).map((o) => [o, dist(o.ll, s.ll)]).sort((a, b) => a[1] - b[1]);
      if (!near.length) continue;
      const pick = [near[0]], u = near[0][0].ll;
      const away = near.slice(1, 5).find(([o, d]) => {
        const ax = (u[0] - s.ll[0]) * KX, ay = (u[1] - s.ll[1]) * KY, bx = (o.ll[0] - s.ll[0]) * KX, by = (o.ll[1] - s.ll[1]) * KY;
        return (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by)) < -0.2 && d < 2.5 * near[0][1];
      });
      if (away) pick.push(away);
      for (const [o, d] of pick) { this.nbrs.get(s.id).set(o.id, d); this.nbrs.get(o.id).set(s.id, d); }
    }
  }

  adjacent(a, b) { return !!this.nbrs.get(a)?.has(b); }

  /** The app's station id for a TfL row's station (by id, alias or name), or null. */
  resolve(naptan, name) {
    const k = naptan || name;
    if (this._ids.has(k)) return this._ids.get(k);
    let id = null;
    if (this.st.has(naptan)) id = naptan;
    else if (ALIAS[naptan] && this.st.has(ALIAS[naptan])) id = ALIAS[naptan];
    else id = this.lookup(name) || this.lookup(String(name || '').replace(/^London /i, ''));
    this._ids.set(k, id);
    return id;
  }
  /** A station id for a name, which TfL may have cut short ("Kings Cross St. P"), or null. */
  lookup(token) {
    const n = norm(token);
    if (!n) return null;
    if (this.names.has(n)) return this.names.get(n);
    let best = null, len = 0;
    for (const [name, id] of this.names) {
      if (name.startsWith(n) || n.startsWith(name)) {
        const l = Math.min(n.length, name.length);
        if (l > len && l >= 4) { best = id; len = l; }
      }
    }
    return best;
  }

  /** The track from station a to station b: { c: [[lon, lat]…], cum: [m…], L } (a straight line if
   *  the track graph has no sensible way there). */
  leg(a, b) {
    const key = a + '>' + b;
    let g = this._legs.get(key);
    if (g) return g;
    const back = this._legs.get(b + '>' + a);
    if (back) {
      const c = back.c.slice().reverse();
      g = { c, cum: c.map((_, i) => back.L - back.cum[back.c.length - 1 - i]), L: back.L };
      this._legs.set(key, g);
      return g;
    }
    const A = this.st.get(a), B = this.st.get(b);
    let c = null;
    const src = this.snode.get(a), dst = this.snode.get(b);
    if (src !== undefined && dst !== undefined) {
      const { D, prev } = dijkstra(this.adj, src, { target: dst, maxD: 80000 });
      if (D[dst] < 3 * dist(A.ll, B.ll) + 3000) {
        const path = [];
        for (let u = dst; u !== -1; u = prev[u]) path.push(u);
        // trains run on the track beside the station dots, not through them
        c = path.reverse().filter((u) => !this.hub.has(u)).map((u) => this.P[u]);
      }
    }
    if (!c || c.length < 2) c = [A.ll, B.ll];
    c = c.filter((p, i) => i === 0 || p[0] !== c[i - 1][0] || p[1] !== c[i - 1][1]);
    if (c.length < 2) c = [A.ll, B.ll];
    const cum = [0];
    for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + dist(c[i - 1], c[i]));
    g = { c, cum, L: Math.max(1, cum[cum.length - 1]) };
    this._legs.set(key, g);
    return g;
  }

  /** Remember how long trains took between neighbouring stations in this poll. */
  observe(ests) {
    for (const e of ests) {
      const ch = e.chain;
      for (let i = 0; i + 1 < ch.length; i++) {
        const a = ch[i].st, b = ch[i + 1].st, dt = ch[i + 1].t - ch[i].t;
        if (dt < 20000 || dt > 15 * 60000) continue;
        if (!this.adjacent(a, b)) {
          // trains run straight from a to b, though the track passes another station's platforms
          // (the Northern line's Bank branch skirts Mornington Crescent): they're neighbours too
          if (dt > 5 * 60000 || this.leg(a, b).L > 4000) continue;
          const d = this.leg(a, b).L;
          this.nbrs.get(a).set(b, d); this.nbrs.get(b).set(a, d);
          this._hops.clear();
        }
        const k = a + '>' + b, xs = this.runs.get(k) || [];
        xs.push(dt);
        if (xs.length > 12) xs.shift();
        this.runs.set(k, xs);
      }
    }
  }
  /** Running time from a to b (ms, not counting the wait at a): what trains did, or a guess from the distance. */
  runTime(a, b) {
    const xs = this.runs.get(a + '>' + b) || this.runs.get(b + '>' + a);
    if (xs?.length) return Math.max(25000, median(xs) - DWELL);
    return (this.leg(a, b).L / 12 + 12) * 1000;
  }

  /** Stations' hop counts from station d along the line (for which way is "towards d"). */
  hops(d) {
    let h = this._hops.get(d);
    if (h) return h;
    h = new Map([[d, 0]]);
    const q = [d];
    while (q.length) { const u = q.shift(); for (const v of this.nbrs.get(u)?.keys() || []) if (!h.has(v)) { h.set(v, h.get(u) + 1); q.push(v); } }
    this._hops.set(d, h);
    return h;
  }
}

// ------------------------------------------------------------------ from TfL rows to trains
const trainNumber = (vid, info) => (info.quality === 'journey' ? String(vid).replace(/^20\d{6}/, '') : String(vid));

/** Group a poll's rows into trains, keyed line|vehicleId|destination (ids are only unique within a
 *  line, and one id can carry two destinations), each with its calling points in time order. */
export function groupTrains(rows, model) {
  const groups = new Map();
  let anon = 0, unmatched = 0;
  for (const r of rows) {
    const vid = String(r.vehicleId || '').trim();
    if (!vid || /^0+$/.test(vid)) { anon++; continue; }
    const dest = r.destinationNaptanId || ('?' + (r.towards || r.destinationName || ''));
    const key = `${model.line}|${vid}|${dest}`;
    const st = model.resolve(r.naptanId, r.stationName);
    if (!st) { unmatched++; continue; }
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, vid, dest, rows: [] }));
    g.rows.push({ st, t: Date.parse(r.expectedArrival), r });
  }
  const out = [];
  for (const g of groups.values()) {
    // one row per station (the soonest), in time order, cut at a long gap or an impossible speed
    const by = new Map();
    for (const x of g.rows) if (!by.has(x.st) || by.get(x.st).t > x.t) by.set(x.st, x);
    const sorted = [...by.values()].sort((a, b) => a.t - b.t);
    // Liverpool Street is two stations in the app (main line and Elizabeth line platforms) and TfL
    // uses either id, or both: take the one on the track between the train's calls either side
    for (let i = 0; i < sorted.length; i++) {
      const tw = model.twins.get(sorted[i].st);
      if (!tw) continue;
      const p = sorted[i - 1]?.st, n = sorted[i + 1]?.st;
      const score = (x) => (p && p !== x && model.adjacent(p, x) ? 1 : 0) + (n && n !== x && model.adjacent(x, n) ? 1 : 0);
      for (const x of tw) if (score(x) > score(sorted[i].st)) sorted[i] = { ...sorted[i], st: x };
    }
    for (let i = 1; i < sorted.length; i++) if (sorted[i].st === sorted[i - 1].st) sorted.splice(i--, 1);
    const chain = [];
    for (const x of sorted) {
      const last = chain[chain.length - 1];
      if (last) {
        const dt = (x.t - last.t) / 1000, d = dist(model.st.get(last.st).ll, model.st.get(x.st).ll);
        if (dt > 15 * 60 || d / Math.max(dt, 1) > 45) break;
      }
      chain.push(x);
    }
    if (!chain.length) continue;
    // the rows' location texts often disagree (each station's board is refreshed on its own): vote
    const votes = new Map();
    for (const x of g.rows) {
      const txt = String(x.r.currentLocation || '').trim().replace(/\s+Platform\s+\w+$/i, '');
      if (txt && !/^At Platform$/i.test(txt)) votes.set(txt, (votes.get(txt) || 0) + 1);
    }
    const text = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const r0 = chain[0].r;
    out.push({
      key: g.key, vid: g.vid, dest: g.dest,
      destName: shortName(r0.destinationName) || r0.towards || '',
      towards: r0.towards || '', platform: r0.platformName || '', direction: r0.direction || '',
      feedTs: Math.max(...g.rows.map((x) => Date.parse(x.r.timestamp) || 0)),
      chain: chain.map((x) => ({ st: x.st, t: x.t })), text,
    });
  }
  return { ests: out, anon, unmatched };
}

/** Work out where each train has come from (the station before its next one): from TfL's text if
 *  it names it, else from the track (one way back), else from where other trains going the same way
 *  came from. Also drops rows for stations the text says it has already passed. */
export function placeTrains(ests, model) {
  const bump = (m, k, a) => { let x = m.get(k); if (!x) m.set(k, (x = new Map())); x.set(a, (x.get(a) || 0) + 1); };
  const into = new Map(), into1 = new Map();
  for (const e of ests) {
    const ch = e.chain;
    for (let i = 0; i + 1 < ch.length; i++) {
      const a = ch[i].st, b = ch[i + 1].st;
      if (!model.adjacent(a, b)) continue;
      bump(into1, b, a);
      if (ch[i + 2]) bump(into, b + '>' + ch[i + 2].st, a);
    }
  }
  for (const e of ests) {
    const loc = parseLocation(e.text);
    e.loc = loc;
    const look = (x) => (x ? model.lookup(x) : null);
    let from = null, to = null;
    if (loc.kind === 'between') for (const [x, y] of loc.splits) { const a = look(x), b = look(y); if (a && b) { from = a; to = b; break; } }
    else if (loc.a) from = look(loc.a);
    let ch = e.chain;
    const at = (id) => ch.findIndex((c) => c.st === id);
    if (to && at(to) > 0 && at(to) <= 2) ch = ch.slice(at(to));                                   // between X and a later row's station
    else if (from && loc.kind === 'departed' && at(from) >= 0 && at(from) <= 1 && ch.length > at(from) + 1) ch = ch.slice(at(from) + 1);
    else if (from && loc.kind === 'at' && at(from) > 0 && at(from) <= 2) ch = ch.slice(at(from));  // already at a later station
    e.chain = ch;
    e.depot = loc.kind === 'depot';
    const n1 = ch[0].st, n2 = ch[1]?.st;
    const cands = [...(model.nbrs.get(n1)?.keys() || [])].filter((x) => x !== n2 && !ch.some((c) => c.st === x));
    e.prev = null;
    if (!cands.length) continue;                                                          // it starts here
    if (from && cands.includes(from) && (loc.kind !== 'between' || to === n1)) { e.prev = from; continue; }
    if (cands.length === 1) { e.prev = cands[0]; continue; }
    const v = (n2 && into.get(n1 + '>' + n2)) || into1.get(n1);
    const voted = v && cands.filter((c) => v.has(c)).sort((a, b) => v.get(b) - v.get(a))[0];
    if (voted) { e.prev = voted; continue; }
    // the neighbour on the far side from where it's heading
    const P = model.st.get(n1).ll, Q = n2 ? model.st.get(n2).ll : null;
    e.prev = !Q ? cands[0] : cands.map((c) => {
      const C = model.st.get(c).ll;
      const ux = (C[0] - P[0]) * KX, uy = (C[1] - P[1]) * KY, vx = (Q[0] - P[0]) * KX, vy = (Q[1] - P[1]) * KY;
      return [c, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)];
    }).sort((a, b) => a[1] - b[1])[0][0];
  }
  return ests;
}

/** The DLR has no train numbers and no locations: each station's soonest train to each destination,
 *  if it's due within one hop's running time, is a train between the station before and that one. */
export function approxTrains(rows, model, now) {
  const soon = new Map();
  for (const r of rows) {
    const st = model.resolve(r.naptanId, r.stationName), d = model.resolve(r.destinationNaptanId, r.destinationName);
    if (!st || !d) continue;
    const t = Date.parse(r.expectedArrival), k = st + '|' + d;
    if (!soon.has(k) || soon.get(k).t > t) soon.set(k, { st, d, t, r });
  }
  const out = [];
  for (const x of soon.values()) {
    const h = model.hops(x.d), hs = h.get(x.st);
    if (hs === undefined) continue;
    const behind = [...(model.nbrs.get(x.st)?.keys() || [])].filter((n) => h.get(n) === hs + 1);
    if (!behind.length) continue;
    // on a branch, the station whose next train is furthest off is likelier the one this train just left
    const prev = behind.sort((a, b) => (soon.get(b + '|' + x.d)?.t ?? Infinity) - (soon.get(a + '|' + x.d)?.t ?? Infinity))[0];
    const tt = x.t - now;
    if (tt < -20000 || tt > model.runTime(prev, x.st) + 10000) continue;
    const chain = [{ st: x.st, t: x.t }];
    for (let cur = x.st, t = x.t, i = 0; i < 3; i++) {
      const nxt = [...(model.nbrs.get(cur)?.keys() || [])].find((n) => h.get(n) === h.get(cur) - 1);
      if (!nxt) break;
      const row = soon.get(nxt + '|' + x.d);
      t = row && row.t > t + 30000 && row.t < t + 6 * 60000 ? row.t : t + DWELL + model.runTime(cur, nxt);
      chain.push({ st: nxt, t });
      cur = nxt;
    }
    out.push({ key: null, approx: true, vid: '', dest: x.d, destName: shortName(x.r.destinationName), towards: '', platform: x.r.platformName || '',
      direction: x.r.direction || '', feedTs: Date.parse(x.r.timestamp) || 0, chain, text: '', loc: { kind: 'none' }, prev });
  }
  return out;
}

// ------------------------------------------------------------------ one train on the move
// distance fraction for a time fraction u along a leg: pull away, run, brake (a trapezoid of speed)
function profile(u) {
  const a = 0.22;
  u = clamp(u, 0, 1);
  const d = u < a ? (u * u) / (2 * a) : u > 1 - a ? 1 - a - ((1 - u) * (1 - u)) / (2 * a) : u - a / 2;
  return d / (1 - a);
}

export class Train {
  constructor(key, line) { this.key = key; this.line = line; this.s = null; this.missing = 0; this.fade0 = -Infinity; this.brg = 0; }

  /** A new timetable from a fresh poll: the route from the station before to its later calls, the
   *  time it leaves or reaches each, and where on that route the train now drawn sits. */
  plan(est, model, now) {
    const oldLL = this.s !== null && this.route ? this.llAt(this.s) : null;
    const prevNext = this.est?.chain[0];
    this.est = est; this.missing = 0;
    const R = [], arr = [];
    if (est.prev) R.push(est.prev);
    for (const c of est.chain.slice(0, 8)) { R.push(c.st); arr.push(c.t); }
    const off = est.prev ? 1 : 0;
    const legs = [];
    for (let i = 0; i + 1 < R.length; i++) legs.push(model.leg(R[i], R[i + 1]));
    // the legs joined into one line; at[i] is where station i sits on it
    const c = [], at = [];
    legs.forEach((g, i) => g.c.forEach((p, k) => {
      if (c.length && dist(c[c.length - 1], p) < 0.5) { if (k === 0) at[i] = c.length - 1; return; }
      if (k === 0) at[i] = c.length;
      c.push(p);
    }));
    if (c.length < 2) { const p = model.st.get(R[0]).ll; c.length = 0; c.push(p, p); at.length = 0; at[0] = 0; }
    at[legs.length] = c.length - 1;
    const cum = [0];
    for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + dist(c[i - 1], c[i]));
    const S = at.map((k) => cum[k]);
    // times: arrive at each call, wait a little if there's room, leave
    const n = R.length, A = new Array(n), Dp = new Array(n);
    for (let i = off; i < n; i++) A[i] = arr[i - off];
    if (off) A[0] = Dp[0] = A[1] - model.runTime(R[0], R[1]);
    for (let i = off; i < n; i++) {
      if (i === n - 1) { Dp[i] = Infinity; break; }
      const minRun = (legs[i].L / 22 + 10) * 1000;
      Dp[i] = A[i] + clamp(A[i + 1] - A[i] - minRun, 0, DWELL);
    }
    // running late? the next call slipped since the last poll
    this.slip = prevNext && est.chain[0] && prevNext.st === est.chain[0].st ? est.chain[0].t - prevNext.t : 0;
    this.route = { R, A, D: Dp, S, c, cum, L: cum[cum.length - 1] };
    // where the train on the map is, on the new route (if it isn't on it, it'll fade in at the new spot)
    if (oldLL && !this.adopt(oldLL, undefined, now)) this.s = null;
  }

  /** Put the drawn train at ll, if its route passes there: true if it does. */
  adopt(ll, fade0, now) {
    const { c, cum } = this.route;
    // the closest point of each stretch of the route that passes within 40 m (a route can come back near
    // itself); if there's more than one, the one nearest where the timetable has the train
    const runs = [];
    let best = null, run = null;
    for (let k = 1; k < c.length; k++) {
      const x = nearestOn([c[k - 1], c[k]], ll);
      const p = { d: x.d, s: cum[k - 1] + (cum[k] - cum[k - 1]) * x.t };
      if (!best || p.d < best.d) best = p;
      if (p.d < 40) { if (!run || p.d < run.d) run = p; } else if (run) { runs.push(run); run = null; }
    }
    if (run) runs.push(run);
    let q = runs[0] || best;
    if (runs.length > 1 && now !== undefined) {
      const tgt = this.sAt(now);
      q = runs.reduce((a, r) => (Math.abs(r.s - tgt) < Math.abs(a.s - tgt) ? r : a));
    }
    if (!q || q.d > 150) return false;   // not on it: better to fade in at the new spot than slide sideways
    this.s = q.s;
    if (fade0 !== undefined) this.fade0 = fade0;
    return true;
  }

  /** Where the timetable puts the train at time t: metres along the route. */
  sAt(t) {
    const { A, D, S } = this.route, n = S.length;
    for (let i = 0; i < n - 1; i++) {
      if (t <= D[i]) return S[i];
      if (t < A[i + 1]) return S[i] + profile((t - D[i]) / Math.max(1, A[i + 1] - D[i])) * (S[i + 1] - S[i]);
    }
    return S[n - 1];
  }

  /** Move the drawn train towards the timetable: glide to catch up, never go back; a big jump fades in instead. */
  step(now) {
    if (!this.route) return;
    const tgt = this.sAt(now);
    const dt = this.t === undefined ? 0 : now - this.t;
    this.t = now;
    if (this.s === null) { this.s = tgt; this.fade0 = now; }
    else if (dt > 5000 || dt < 0) {
      // back after a while (a hidden tab): no gliding to catch up, and still never backwards
      if (tgt > this.s + 700) this.fade0 = now;
      this.s = Math.max(this.s, tgt);
    } else {
      const gap = tgt - this.s;
      // catching up looks like a train: no faster than the timetable's own speed plus 12 m/s (at least 30 m/s)
      const vt = dt > 0 && this.tgt0 !== undefined ? Math.max(0, (tgt - this.tgt0) / (dt / 1000)) : 0;
      if (gap > 700 || gap < -1500) { this.s = tgt; this.fade0 = now; }
      else if (gap > 0) this.s += Math.min(gap, gap * (1 - Math.exp(-dt / 1400)) + (dt / 1000) * 2, (dt / 1000) * Math.max(30, vt + 12));
    }
    this.tgt0 = tgt;
    this.s = clamp(this.s, 0, this.route.L);
    const b = this._heading(this.s);
    if (b !== null) this.brg = b;
  }

  llAt(s) {
    const { c, cum } = this.route;
    if (c.length < 2) return c[0];
    let lo = 1, hi = c.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < s) lo = m + 1; else hi = m; }
    const k = lo, L = cum[k] - cum[k - 1], t = L ? clamp((s - cum[k - 1]) / L, 0, 1) : 0;
    return [c[k - 1][0] + (c[k][0] - c[k - 1][0]) * t, c[k - 1][1] + (c[k][1] - c[k - 1][1]) * t];
  }
  _heading(s) {
    const L = this.route.L;
    if (L < 5) return null;
    const a = this.llAt(clamp(s - 15, 0, L - 30)), b = this.llAt(clamp(s + 15, 30, L));
    return dist(a, b) > 1 ? bearingOf(a, b) : null;
  }
  get ll() { return this.route ? this.llAt(this.s ?? 0) : null; }
  opacity(now) { return clamp((now - this.fade0) / 700, 0, 1) * (this.missing ? 0.45 : 1); }

  /** Where it is, in words: { kind: 'at' | 'between' | 'approaching' | 'waiting', a, b } (station ids). */
  where(now) {
    const { R, S, A } = this.route, s = this.s ?? 0;
    let i = 0;
    while (i < S.length - 1 && S[i + 1] <= s + 0.5) i++;
    if (i >= S.length - 1) return { kind: 'at', a: R[R.length - 1] };
    if (s - S[i] < 25) return { kind: !this.est.prev && i === 0 && A[0] > now + 60000 ? 'waiting' : 'at', a: R[i], b: R[i + 1] };
    if (S[i + 1] - s < 25) return { kind: 'at', a: R[i + 1], b: R[i + 2] };
    if (S[i + 1] - s < 300 && (s - S[i]) / (S[i + 1] - S[i]) > 0.6) return { kind: 'approaching', a: R[i], b: R[i + 1] };
    return { kind: 'between', a: R[i], b: R[i + 1] };
  }

  /** The calls still to come: [{ st, t }] (from all of TfL's rows for it, not just the drawn route). */
  upcoming(now) {
    const w = this.where(now);
    const passed = new Set();
    const { R } = this.route;
    const here = w.kind === 'at' || w.kind === 'waiting' ? w.a : w.b;
    for (const id of R) { if (id === here) break; passed.add(id); }
    return this.est.chain.filter((c) => !passed.has(c.st));
  }
}

// ------------------------------------------------------------------ the feature: panel, map, card, follow
const $ = (s) => document.querySelector(s);
const NO_FEATURES = { type: 'FeatureCollection', features: [] };
const lum = (hex) => {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
const mins = (ms) => (ms < 30000 ? 'due' : `${Math.round(ms / 60000)} min`);
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const ago = (ms) => (ms < 90000 ? `${Math.max(0, Math.round(ms / 1000))} s` : `${Math.round(ms / 60000)} min`);

/** Make el's children the given [key, html] parts (each one element, or '' for none), touching only the
 *  ones whose HTML changed. If a replaced part held keyboard focus, focus goes to its new version. */
function patchChildren(el, parts) {
  const old = new Map([...el.children].map((n) => [n.dataset.k, n]));
  let prev = null;
  for (const [k, html] of parts) {
    if (!html) continue;
    let n = old.get(k);
    old.delete(k);
    if (!n || n._h !== html) {
      const t = document.createElement('template');
      t.innerHTML = html;
      const fresh = t.content.firstElementChild;
      if (!fresh) continue;
      fresh.dataset.k = k; fresh._h = html;
      const focused = n && n.contains(document.activeElement) ? document.activeElement : null;
      if (n) n.replaceWith(fresh); else if (prev) prev.after(fresh); else el.prepend(fresh);
      if (focused) {
        const act = focused.dataset?.act;
        (fresh.querySelector(act ? `[data-act="${act}"]` : 'button') || fresh.querySelector('button'))?.focus({ preventScroll: true });
      }
      n = fresh;
    } else if (n.previousElementSibling !== prev) {
      if (prev) prev.after(n); else el.prepend(n);
    }
    prev = n;
  }
  for (const n of old.values()) n.remove();
}

export class Live {
  /** deps: { net, map2d, state, getDepth, setYear(y), setMode(m), toast(msg, ms), today } */
  constructor(deps) {
    Object.assign(this, deps);
    this.trains = new Map();
    this.models = new Map();
    this.on = false; this.paused = null; this.sample = null;
    this.sel = null; this.followKey = null;
    this.feedTs = 0; this.fetchedAt = 0; this.clockFix = 0; this.err = null; this.fails = 0;
    this.lineStatus = null; this.counts = null;
    this._seq = 0; this._raf = 0; this._push = 0; this._approxN = 0;
    this._pick = (key) => this.select(key, { from3d: true });
    // the 3D chase camera stopped by itself (the user took the camera, the train left the area…)
    this._followEnd = (key) => { if (key === this.followKey && this.state.mode === 'depth') { this.followKey = null; this._card(); } };
    this.el = {
      sec: $('#live-sec'), on: $('#live-on'), line: $('#live-line'), status: $('#live-status'), msg: $('#live-msg'),
      key: $('#tfl-key'), card: $('#live-card'), badge: $('#live-badge'),
    };
    this.line = 'victoria';
    try { const l = localStorage.getItem(LINE_STORE); if (INFO[l]) this.line = l; } catch {}
    this._ui();
    this._bindMap();
    this._text();
    // the card grew or shrank (or just opened): keep the selected train out from under it
    if (this.el.card && window.ResizeObserver) new ResizeObserver(() => { if (this.sel) this._revealSoon(); }).observe(this.el.card);
    document.addEventListener('visibilitychange', () => this._visibility());
    this.api = {
      start: (line) => this.start(line), stop: () => this.stop(), useSamples: (line, o) => this.useSamples(line, o),
      seek: (sec) => this.seek(sec), trains: () => this.list(), follow: (key) => this.follow(key), select: (key) => this.select(key),
      status: () => this.statusInfo(), lines: LIVE_LINES.map((l) => l.id), reveal: () => this._reveal(),
    };
  }

  get info() { return INFO[this.line]; }
  now() {
    const s = this.sample;
    return s ? s.v0 + (performance.now() - s.perf0) * s.speed : Date.now() - this.clockFix;
  }
  model(line = this.line) {
    let m = this.models.get(line);
    if (!m) { m = new LineModel(this.net, line, this.today); this.models.set(line, m); }
    return m;
  }

  // ---------------------------------------------------------------- the panel
  _ui() {
    const { on, line, key, card } = this.el;
    if (!on) return;
    const groups = [['Underground', 'tube'], ['Elizabeth line', 'elizabeth'], ['London Overground', 'overground'], ['DLR', 'dlr']];
    line.innerHTML = groups.map(([label, g]) => `<optgroup label="${label}">${LIVE_LINES.filter((l) => l.group === g)
      .map((l) => `<option value="${l.id}">${esc(l.name)}${l.quality === 'approx' ? ' (approximate)' : l.quality === 'patchy' ? ' (patchy numbers)' : ''}</option>`).join('')}</optgroup>`).join('');
    line.value = this.line;
    line.style.setProperty('--c', this.net.color(this.line));
    on.addEventListener('change', () => (on.checked ? this.start() : this.stop()));
    let t = 0;
    line.addEventListener('change', () => {
      line.style.setProperty('--c', this.net.color(line.value));
      clearTimeout(t);
      t = setTimeout(() => this.setLine(line.value), 350);   // arrowing through the list shouldn't fire a request per line
    });
    try { if (key) key.value = localStorage.getItem(KEY_STORE) || ''; } catch {}
    key?.addEventListener('change', () => {
      try { localStorage.setItem(KEY_STORE, key.value.trim()); } catch {}
      if (this.on && !this.sample && this.err) this._poll();
    });
    this.el.msg?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      if (b.dataset.act === 'today') this.setYear(this.today);
      if (b.dataset.act === 'group') this._ensureGroup();
      if (b.dataset.act === 'map') this.setMode('map');
      if (b.dataset.act === 'golive') { this.sample = null; this.start(); }
      if (b.dataset.act === 'retry') { this.err = null; this._text(); this._poll(); }
    });
    // back online after a failed request: ask again at once rather than wait out the back-off
    window.addEventListener('online', () => {
      if (this.on && !this.sample && this.err?.kind === 'fail') { this.err = null; this.fails = 0; this._text(); this._poll(); }
    });
    card?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'close') this.select(null);
      else if (act === 'follow') this.follow(this.sel);
      else if (act === 'unfollow') this.follow(null);
    });
  }

  /** Switch Live on, for a line (or the one picked). Moves the timeline to today. */
  start(line) {
    // rolling-stock facts for the card (a local file, loaded once; the card manages without it)
    this._stock ??= import('./stock.js').then(async (m) => ((await m.loadStock()) ? m : null))
      .then((m) => { this.stockMod = m; this._card(); }).catch(() => {});
    if (line && INFO[line]) this._setLineQuiet(line);
    if (this.sample && this.sample.line !== this.line) this.sample = null;
    this.on = true;
    if (this.el.on) this.el.on.checked = true;
    this.el.sec?.classList.add('is-on');
    this._reset();
    if (this.state.year !== this.today) this.setYear(this.today);
    this._ensureGroup();
    if (this.state.mode === 'archive') this.setMode('map');
    this.paused = this._why();
    this._fit();
    this._tuck();
    this._poll();
    this._pollStatus();
    clearInterval(this._tick);
    this._tick = setInterval(() => this._everySecond(), 1000);
    this._text();
  }

  stop() {
    this.on = false; this.sample = null;
    if (this.el.on) this.el.on.checked = false;
    this.el.sec?.classList.remove('is-on');
    this._seq++;
    clearTimeout(this._pt); clearTimeout(this._st); clearInterval(this._tick);
    this.follow(null);
    this.select(null);
    this._reset();
    this.lineStatus = null; this.err = null;
    this._text();
  }

  /** Replay recorded polls (tools/live/samples) instead of asking TfL: for testing and showing off. */
  async useSamples(line = 'northern', { speed = 1 } = {}) {
    if (!SAMPLES[line]) throw new Error(`No recorded sample for ${line}. There are: ${Object.keys(SAMPLES).join(', ')}`);
    const get = async (f) => (await fetch(SAMPLE_DIR + f)).json();
    const polls = await Promise.all(Array.from({ length: SAMPLES[line] }, (_, i) => get(SAMPLES[line] > 1 ? `${line}_poll${i + 1}.json` : `${line}_1.json`)));
    let status = [];
    try { status = await get('status.json'); } catch {}
    const ts = polls.map((rows) => Math.max(...rows.map((r) => Date.parse(r.timestamp) || 0)));
    const due = ts.map((t) => t + FEED_LAG);
    this.sample = { line, polls, status, ts, due, next: 0, speed, v0: due[0], perf0: performance.now() };
    this.start(line);
    return true;
  }
  /** Sample mode: jump to `sec` seconds after the first recorded poll arrived. */
  seek(sec) {
    const s = this.sample;
    if (!s) return false;
    s.v0 = s.due[0] + sec * 1000; s.perf0 = performance.now();
    while (s.next < s.polls.length && s.due[s.next] <= this.now()) this._ingest(s.polls[s.next++]);
    for (const tr of this.trains.values()) tr.step(this.now());
    this._draw(true);
    clearTimeout(this._pt);
    this._schedule();
    return true;
  }

  setLine(line) {
    if (!INFO[line] || line === this.line) return;
    this._setLineQuiet(line);
    if (!this.on) return this._text();
    if (this.sample) {
      if (SAMPLES[line]) return void this.useSamples(line, { speed: this.sample.speed });
      this.sample = null;
    }
    this.start();
  }
  _setLineQuiet(line) {
    this.line = line;
    try { localStorage.setItem(LINE_STORE, line); } catch {}
    if (this.el.line) { this.el.line.value = line; this.el.line.style.setProperty('--c', this.net.color(line)); }
  }

  _reset() {
    this._seq++;
    clearTimeout(this._pt); clearTimeout(this._st);
    this.trains.clear();
    this.feedTs = 0; this.fetchedAt = 0; this.counts = null; this.err = null; this.fails = 0; this.lineStatus = null;
    if (this.followKey) this.follow(null);
    this.sel = null;
    this._draw(true);
    this._card();
  }

  /** Why trains can't be shown right now (null if they can). */
  _why() {
    if (!this.on) return 'off';
    if (this.state.year !== this.today) return 'year';
    if (!this.state.groups.has(this.info.group)) return 'group';
    if (this.state.mode === 'archive') return 'archive';
    return null;
  }
  /** From main's render(): the year, chips or view may have changed. */
  onRender() {
    if (!this.on) return;
    const why = this._why();
    if (why === this.paused) return;
    const was = this.paused;
    this.paused = why;
    if (why) {
      clearTimeout(this._pt); clearTimeout(this._st);
      if (this.followKey) this.follow(null, { quiet: true });
      this._draw(true);
    } else if (was) this._resume();
    this._card();
    this._text();
  }
  /** Carry on after a pause: ask for fresh data if what we have is due for renewal (a recording keeps its own times). */
  _resume() {
    if (!this.sample && this.now() - this.fetchedAt > POLL_MS - 3000) this._poll(); else this._schedule();
    const since = Date.now() - (this._statusAt || 0);
    if (this.sample || since > STATUS_MS) this._pollStatus();
    else { clearTimeout(this._st); this._st = setTimeout(() => this._pollStatus(), STATUS_MS - since); }
    this._kick();
  }
  onMode(mode) {
    this.onRender();
    const d = this.getDepth?.();
    if (mode === 'depth' && this.followKey && d?.follow) { this._feed3D(this.now()); d.follow(this.followKey); }
    if (mode === 'map' && this.followKey) { d?.follow?.(null); this._glide = 0; this._followCam(true); }
    this._kick();
    this._card();
  }

  _ensureGroup() {
    const g = this.info.group;
    if (this.state.groups.has(g)) return;
    const cb = document.querySelector(`#group-chips input[data-group="${g}"]`);
    if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); } else this.state.groups.add(g);
  }

  // on a phone the panel covers the map: put it away so the trains can be seen
  _tuck() {
    if (window.innerWidth >= 760 || $('#panel')?.classList.contains('collapsed')) return;
    $('#btn-panel')?.click();
  }

  /** Show the whole line. */
  _fit() {
    if (this.state.mode !== 'map') return;
    const m = this.model(), lls = [...m.st.values()].map((s) => s.ll);
    if (!lls.length) return;
    const xs = lls.map((p) => p[0]), ys = lls.map((p) => p[1]);
    const pad = this._pad(40);
    this.map2d.map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: pad, duration: 900, maxZoom: 13.5 });
  }
  /** The part of the map not under the top bar, timeline, panel or train card, as padding (px). */
  _pad(extra = 0) {
    const m = this.map2d.map, box = m.getContainer().getBoundingClientRect();
    const bottomOf = (n) => (n && !n.hidden && n.offsetParent ? n.getBoundingClientRect().bottom : 0);
    const pad = { top: Math.max(bottomOf($('.topbar')) - box.top, 0), bottom: box.bottom - $('#timeline').getBoundingClientRect().top, left: 0, right: 0 };
    const panel = $('#panel');
    if (panel && !panel.classList.contains('collapsed') && box.width > 760) pad.right = box.right - panel.getBoundingClientRect().left;
    const card = this.el.card;
    if (card && !card.hidden && card.offsetParent) {
      const r = card.getBoundingClientRect();
      if (box.width > 760) pad.left = r.right - box.left; else pad.bottom = Math.max(pad.bottom, box.bottom - r.top);
    }
    const profile = $('#profile');
    if (profile && !profile.hidden) pad.bottom = Math.max(pad.bottom, box.bottom - profile.getBoundingClientRect().top);
    for (const k in pad) pad[k] = Math.max(0, pad[k]) + extra;
    // never ask for more margin than the map has
    const kx = Math.min(1, (box.width - 60) / (pad.left + pad.right || 1)), ky = Math.min(1, (box.height - 60) / (pad.top + pad.bottom || 1));
    pad.left *= kx; pad.right *= kx; pad.top *= ky; pad.bottom *= ky;
    return pad;
  }

  // ---------------------------------------------------------------- polling TfL (or the samples)
  _key() { try { return (localStorage.getItem(KEY_STORE) || '').trim(); } catch { return ''; } }

  async _get(path) {
    const k = this._key();
    // nothing about the user goes to TfL: no cookies, no referrer, only the (optional) key they gave
    const r = await fetch(`${API}${path}${k ? `?app_key=${encodeURIComponent(k)}` : ''}`, { credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors' });
    if (!r.ok) {
      const e = new Error(`HTTP ${r.status}`);
      e.status = r.status;
      if (r.status === 429) { const txt = await r.text().catch(() => ''); e.retry = +(txt.match(/(\d+)\s*second/i)?.[1] || 60); }
      throw e;
    }
    return r.json();
  }

  _active() { return this.on && !this.paused && document.visibilityState === 'visible'; }

  async _poll() {
    clearTimeout(this._pt);
    if (!this._active()) return;
    const seq = ++this._seq, line = this.line;
    if (this.sample) {
      const s = this.sample;
      if (s.next >= s.polls.length) {
        // the recording has run out: start it again
        s.next = 0; s.v0 = s.due[0]; s.perf0 = performance.now();
        this.follow(null, { quiet: true });
        this.sel = null;
        this.trains.clear();
      }
      this._ingest(s.polls[s.next++]);
      return this._schedule();
    }
    if (!this.counts) this._text('loading');
    let rows;
    try {
      rows = await this._get(`/Line/${this.info.tfl}/Arrivals`);
    } catch (e) {
      if (seq !== this._seq || line !== this.line) return;
      this.fails++;
      this.err = e.status === 429 ? { kind: 'slow', wait: e.retry } : { kind: 'fail', msg: e.status ? `HTTP ${e.status}` : 'no connection', wait: Math.min(300, 30 * 2 ** Math.min(this.fails - 1, 3)) };
      this.err.at = Date.now();
      this._text();
      // the panel's put away (on a phone it always is, once Live is on): say it once where it can be seen
      if (this.fails === 1 && ($('#panel')?.classList.contains('collapsed') || !this.el.status?.offsetParent)) {
        this.toast(this.err.kind === 'slow' ? `Live trains: TfL asked us to slow down. Trying again in ${this.err.wait} s.`
          : 'Live trains: couldn\'t reach TfL. It will keep trying; details are in the controls, under Live trains.', 7000);
      }
      if (this._active()) this._pt = setTimeout(() => this._poll(), this.err.wait * 1000);
      return;
    }
    if (seq !== this._seq || line !== this.line || !this.on) return;
    this.err = null; this.fails = 0;
    this._ingest(rows);
    this._schedule();
  }
  _schedule() {
    clearTimeout(this._pt);
    if (!this._active()) return;
    let wait = POLL_MS;
    if (this.sample) {
      const s = this.sample, at = s.next < s.polls.length ? s.due[s.next] : s.due[s.due.length - 1] + 90000;
      wait = Math.max(200, (at - this.now()) / s.speed);
    }
    this._pt = setTimeout(() => this._poll(), wait);
  }

  async _pollStatus() {
    clearTimeout(this._st);
    if (!this._active()) return;
    const id = this.info.tfl, line = this.line;
    this._statusAt = Date.now();
    try {
      const all = this.sample ? this.sample.status : await this._get(`/Line/${id}/Status`);
      if (line !== this.line) return;
      const l = all.find((x) => x.id === id);
      const ss = l?.lineStatuses || [];
      if (ss.length) {
        const worst = ss.reduce((a, b) => (b.statusSeverity < a.statusSeverity ? b : a));
        this.lineStatus = { sev: worst.statusSeverity, desc: [...new Set(ss.map((s) => s.statusSeverityDescription))].join(', '),
          reason: [...new Set(ss.map((s) => s.reason).filter(Boolean))].join(' ').replace(/\s+/g, ' ').trim() };
      }
      this._text();
      this._card();
    } catch { /* the status is a nicety: try again next time */ }
    if (!this.sample && this._active()) this._st = setTimeout(() => this._pollStatus(), STATUS_MS);
  }

  /** A poll's rows: turn them into trains and give each its new timetable. */
  _ingest(rows) {
    const model = this.model();
    if (!Array.isArray(rows)) rows = [];
    const feedTs = rows.reduce((m, r) => Math.max(m, Date.parse(r.timestamp) || 0), 0);
    if (!this.sample) {
      // a computer whose clock is off would put every train in the wrong place: trust TfL's
      const age = Date.now() - feedTs;
      this.clockFix = feedTs && (age < -10000 || age > 10 * 60000) ? age - FEED_LAG : 0;
    }
    const now = this.now();
    this.feedTs = feedTs || now;
    this.fetchedAt = now;
    const info = this.info;
    let ests, anon = 0, unmatched = 0;
    if (info.quality === 'approx') ests = approxTrains(rows, model, now);
    else {
      ({ ests, anon, unmatched } = groupTrains(rows, model));
      model.observe(ests);
      placeTrains(ests, model);
    }
    // trains not yet in service (in sidings, or waiting a long time at the start) aren't drawn
    let sidings = 0;
    ests = ests.filter((e) => {
      const wait = e.chain[0].t - now;
      if (wait > 10 * 60000 || (!e.prev && wait > 6 * 60000) || (e.depot && wait > 2 * 60000)) { sidings++; return false; }
      return true;
    });
    if (info.quality === 'approx') this._matchApprox(ests, model, now);
    const seen = new Set();
    for (const e of ests) {
      let tr = this.trains.get(e.key);
      if (!tr) this.trains.set(e.key, (tr = new Train(e.key, this.line)));
      tr.plan(e, model, now);
      seen.add(e.key);
    }
    // gone from the feed: keep it (faded) for one more poll, in case it's a blip
    for (const [k, tr] of this.trains) {
      if (seen.has(k)) continue;
      tr.missing++;
      if (tr.missing > 1 || info.quality === 'approx') {
        if (k === this.followKey || k === this.sel) { if (this._reidentify(k)) continue; }
        this.trains.delete(k);
        if (k === this.followKey) { this.follow(null, { quiet: true }); this.toast(`Lost ${this._num(tr)}: it's no longer in TfL's data. It may have gone out of service or changed its number.`, 6000); }
        if (k === this.sel) this.sel = null;
      } else if (k === this.followKey || k === this.sel) this._reidentify(k);
    }
    this.counts = { trains: ests.length, sidings, anon, unmatched };
    this._draw(true);
    this._text();
    this._card();
    this._kick();
  }

  /** DLR dots have no identity: carry each on from the nearest old one heading the same way. */
  _matchApprox(ests, model, now) {
    const olds = [...this.trains.values()];
    const used = new Set();
    const pairs = [];
    for (const e of ests) {
      const t = new Train('', this.line);
      t.plan(e, model, now); t.step(now);
      e._ll = t.ll;
      for (const o of olds) if (o.est.dest === e.dest && o.ll) { const d = dist(o.ll, e._ll); if (d < 1200) pairs.push([d, e, o]); }
    }
    pairs.sort((a, b) => a[0] - b[0]);
    for (const [, e, o] of pairs) if (!e.key && !used.has(o.key)) { e.key = o.key; used.add(o.key); }
    for (const e of ests) if (!e.key) e.key = `${this.line}|~${++this._approxN}`;
  }

  /** The train being followed has vanished: the same train number nearby, with a new destination, is
   *  it after reversing. Switch to that one. */
  _reidentify(oldKey) {
    const old = this.trains.get(oldKey);
    if (!old?.ll || !old.est.vid) return null;
    let best = null;
    for (const tr of this.trains.values()) {
      if (tr.key === oldKey || tr.missing || tr.est.vid !== old.est.vid || !tr.route) continue;
      const d = dist(tr.llAt(tr.sAt(this.now())), old.ll);
      if (d < 1500 && (!best || d < best.d)) best = { tr, d };
    }
    if (!best) return null;
    const nk = best.tr.key;
    best.tr.adopt(old.ll, old.fade0, this.now());   // carry on from where it's drawn, rather than fading in afresh
    this.trains.delete(oldKey);
    if (this.sel === oldKey) this.sel = nk;
    if (this.followKey === oldKey) {
      this.followKey = nk;
      this.getDepth?.()?.follow?.(nk);
      this.toast(`${this._num(best.tr)} has reversed: now heading for ${best.tr.est.destName || 'a new destination'}.`, 5000);
    }
    return nk;
  }

  _visibility() {
    if (!this.on) return;
    if (document.visibilityState === 'visible') {
      if (!this.paused) this._resume();
    } else {
      clearTimeout(this._pt); clearTimeout(this._st);
    }
  }

  // ---------------------------------------------------------------- drawing
  _kick() {
    if (!this._raf && this._animating()) this._raf = requestAnimationFrame(() => this._frame());
  }
  _animating() { return this.on && !this.paused && document.visibilityState === 'visible' && this.trains.size > 0 && (this.state.mode === 'map' || this.state.mode === 'depth'); }

  _frame() {
    this._raf = 0;
    if (!this._animating()) return;
    this._raf = requestAnimationFrame(() => this._frame());
    const now = this.now();
    for (const tr of this.trains.values()) tr.step(now);
    if (this.state.mode === 'depth') this._feed3D(now);
    else this._draw(false);
  }

  /** Hand the trains to the 2D map (about 20 times a second, 30 while following). */
  _draw(force) {
    const wall = Date.now();
    if (!force && wall - this._push < (this.followKey ? 30 : 50)) return;
    this._push = wall;
    if (!this.on || this.paused || !this.trains.size) {
      if (this._drawn !== false) { this.map2d.setLiveTrains?.(NO_FEATURES); this._drawn = false; }
      const d = this.getDepth?.();
      if (d?.setTrains && this._fed !== false) { d.setTrains([]); this._fed = false; }
      return;
    }
    if (this.state.mode !== 'map') return;
    const now = this.now(), m = this.state.morph, stale = now - this.fetchedAt > STALE_MS ? 0.5 : 1;
    const col = this.net.color(this.line), chev = lum(col) > 0.4 ? '#1b1d22' : '#ffffff';
    const approx = this.info.quality === 'approx' ? 1 : 0;
    const feats = [];
    for (const tr of this.trains.values()) {
      const ll = tr.ll;
      if (!ll) continue;
      const sel = tr.key === this.sel ? 1 : 0;
      feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: m > 0 ? morph(ll[0], ll[1], m) : ll },
        properties: { key: tr.key, color: col, chev, brg: Math.round(tr.brg), op: +(tr.opacity(now) * stale).toFixed(2), sel, approx,
          num: approx ? '' : this._short(tr), label: sel ? this._label(tr) : '', z: sel } });
    }
    // Trains creep: at most zooms one moves well under a pixel between pushes, and many stand at platforms.
    // Each push is a worker round trip and a reload of the trains' tiles, so only push when something would
    // show: a move of a third of a pixel, or a new heading, fade, selection or label.
    const q = 360 / (512 * 2 ** this.map2d.map.getZoom()) / 3;
    const sig = feats.map(({ geometry: { coordinates: [x, y] }, properties: p }) =>
      `${p.key},${Math.round(x / q)},${Math.round(y / (q * 0.62))},${p.brg},${p.op},${p.sel},${p.num},${p.label}`).join('|');
    if (!force && this._drawn && sig === this._sig) { this.map2d.liveRetip?.(); return; }
    this._sig = sig;
    this.map2d.setLiveTrains?.({ type: 'FeatureCollection', features: feats });
    this._drawn = true;
    if (this.followKey) this._followCam();
  }

  _feed3D(now) {
    const d = this.getDepth?.();
    if (!d) return;
    if (d.onTrainPick !== this._pick) d.onTrainPick = this._pick;
    if (d.onFollowEnd !== this._followEnd) d.onFollowEnd = this._followEnd;
    if (!d.setTrains) return;
    const col = this.net.color(this.line), approx = this.info.quality === 'approx';
    d.setTrains([...this.trains.values()].filter((t) => t.route).map((t) => ({
      key: t.key, line: this.line, color: col, ll: t.ll, heading: t.brg,
      label: approx ? `${this.info.name} train to ${t.est.destName}` : `${this._num(t)} → ${t.est.destName || '?'}`,
      followable: !approx, opacity: t.opacity(now),
    })));
    this._fed = true;
  }

  _num(tr) { return this.info.quality === 'journey' ? `Journey ${trainNumber(tr.est.vid, this.info)}` : this.info.quality === 'approx' ? 'DLR train' : `Train ${tr.est.vid}`; }
  _short(tr) { const n = trainNumber(tr.est.vid, this.info); return this.info.quality === 'journey' ? n.slice(-4) : n; }
  _name(id) { return this.model().st.get(id)?.name || '?'; }

  // ---------------------------------------------------------------- picking and following
  _bindMap() {
    const m = this.map2d;
    m.onLiveClick = (key) => this.select(key);
    m.liveTip = (key) => this.tipHTML(key);
    // any drag or zoom by the user ends following, and so does another part of the app flying the
    // camera somewhere (a search); a plain resize (the panel opening) doesn't
    m.map.on('movestart', (e) => {
      if (!this.followKey || this.state.mode !== 'map' || this._myMove) return;
      if (e.originalEvent) return this.follow(null, { why: 'moved' });
      setTimeout(() => { if (this.followKey && m.map.isEasing() && Date.now() > this._glide) this.follow(null, { quiet: true }); }, 0);
    });
    // The follow camera moves the map every frame, and each move cancels MapLibre's own drag and zoom
    // handlers before they report anything: so watch the user's input itself. A press that moves more
    // than 5 px, a wheel, a second finger or a map key ends following; a plain click (on a train) doesn't.
    const canvas = m.map.getCanvasContainer();
    const end = () => { if (this.followKey && this.state.mode === 'map') this.follow(null, { why: 'moved' }); };
    let down = null;
    canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; this._ptrDown = true; }, true);
    canvas.addEventListener('pointermove', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; end(); }
    }, true);
    const up = () => { down = null; this._ptrDown = false; };
    for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, up, true);
    canvas.addEventListener('wheel', end, { capture: true, passive: true });
    canvas.addEventListener('touchstart', (e) => { if (e.touches.length > 1) end(); }, { capture: true, passive: true });
    m.map.getContainer().addEventListener('keydown', (e) => {
      if (/^(Arrow(Up|Down|Left|Right)|\+|-|=|_|PageUp|PageDown)$/.test(e.key) && !/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) end();
    }, true);
  }

  select(key, { from3d } = {}) {
    if (key && !this.trains.has(key)) return false;
    if (key !== this.sel && this.followKey && this.followKey !== key) this.follow(null, { quiet: true });
    this.sel = key || null;
    this._card();
    this._draw(true);
    if (from3d && key && this.state.mode === 'depth') this._feed3D(this.now());
    if (key) this._revealSoon();
    return true;
  }

  /** The selected train is under its own card (on a phone the card covers the bottom of the map), the top
   *  bar or the panel: slide the map just enough to bring it into the clear. Doesn't move otherwise. */
  _reveal() {
    const tr = this.sel && this.trains.get(this.sel);
    if (!tr?.ll) return 'none';
    if (this.followKey) return 'following';
    if (this.state.mode !== 'map' || this.el.card?.hidden) return 'no card';
    const m = this.map2d.map, ll = this.state.morph > 0 ? morph(tr.ll[0], tr.ll[1], this.state.morph) : tr.ll;
    const p = m.project(ll), c = m.getContainer(), pad = this._pad(0), margin = 36;
    // room for the train's name to the right of its dot (no more than the clear part of the map can give)
    const labelW = Math.max(0, Math.min(this._labelRoom(tr), c.clientWidth - pad.left - pad.right - 2 * margin));
    const box = { l: pad.left, r: c.clientWidth - pad.right - labelW, t: pad.top, b: c.clientHeight - pad.bottom };
    if (p.x >= box.l && p.x <= box.r && p.y >= box.t && p.y <= box.b) return 'clear';
    const to = (v, lo, hi) => (hi - lo < 2 * margin ? (lo + hi) / 2 : clamp(v, lo + margin, hi - margin));
    const dx = p.x - to(p.x, box.l, box.r), dy = p.y - to(p.y, box.t, box.b);
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return 'clear';
    m.panBy([dx, dy], { duration: 450 });
    return `moved ${Math.round(dx)},${Math.round(dy)} (clear area ${JSON.stringify(box)})`;
  }
  /** The selected train's name on the map ("Train 210 → Walthamstow Central"): on one line, or broken into two or
   *  three where the clear part of the map is narrow (about 900 px with the card and the panel out), so the panel
   *  doesn't cover it. */
  _label(tr) {
    const num = this._num(tr), to = `→ ${tr.est.destName || '?'}`, one = `${num} ${to}`;
    const w = this.map2d.map.getContainer().clientWidth;
    if (w <= 760) return one;
    const p = this._pad(0), room = w - p.left - p.right - 72;          // 72: the dot and its offset, and a margin
    if (34 + 8 * one.length <= room) return one;
    const i = to.lastIndexOf(' ');
    return 34 + 8 * Math.max(num.length, to.length) > room + 40 && i > 1 ? `${num}\n${to.slice(0, i)}\n${to.slice(i + 1)}` : `${num}\n${to}`;
  }
  /** Width taken to the right of the selected train's dot by its name, on a desktop (map2d's live-sel-label, about
   *  8 px a letter, and its offset). */
  _labelRoom(tr) {
    if (this.map2d.map.getContainer().clientWidth <= 760) return 0;
    return 42 + 8 * Math.max(...this._label(tr).split('\n').map((l) => l.length));
  }
  _revealSoon() {
    clearTimeout(this._rv);
    this._rv = setTimeout(() => this._reveal(), 60);
  }

  /** Follow a train (null stops): the 2D camera glides along with it, or the 3D chase camera. */
  follow(key, { quiet, why } = {}) {
    const d = this.getDepth?.();
    if (!key) {
      if (!this.followKey) return;
      this.followKey = null;
      this._glide = 0;
      d?.follow?.(null);
      if (why === 'moved' && !quiet) this.toast('Stopped following: you moved the map.', 2500);
      this._card();
      return;
    }
    const tr = this.trains.get(key);
    if (!tr || this.info.quality === 'approx') return;
    this.sel = key;
    this.followKey = key;
    hub.emit('live-follow', { key, mode: this.state.mode });
    if (this.state.mode === 'depth') {
      if (d?.follow) d.follow(key); else this.toast('The 3D view cannot follow trains yet.', 3000);
    } else this._followCam(true);
    this._card();
    this._draw(true);
  }

  _followCam(first) {
    const tr = this.trains.get(this.followKey);
    if (!tr?.ll || this.state.mode !== 'map') return;
    const m = this.map2d.map, ll = this.state.morph > 0 ? morph(tr.ll[0], tr.ll[1], this.state.morph) : tr.ll;
    const p = this._pad(0), W = m.getContainer().clientWidth, right = W - p.right, mid = (p.left + right) / 2;
    // in the middle of the clear part of the map, or left of it if its name would run under the side panel
    const x = Math.max(Math.min(mid, right - this._labelRoom(tr)), Math.min(p.left + 36, mid));
    const offset = [x - W / 2, (p.top - p.bottom) / 2];
    this._myMove = true;
    try {
      if (first) {
        const z = m.getZoom() < 13.5 ? 14.5 : m.getZoom();
        this._glide = Date.now() + 1300;
        m.easeTo({ center: ll, zoom: z, offset, duration: 1200 });
      } else if (Date.now() >= this._glide && !m.isEasing() && !this._ptrDown) m.easeTo({ center: ll, offset, duration: 0 });   // (not while still gliding there, or another part of the app is flying the camera)
    } finally { this._myMove = false; }
  }

  // ---------------------------------------------------------------- words
  _whereText(tr, now) {
    const w = tr.where(now), n = (id) => esc(this._name(id));
    if (w.kind === 'waiting') return `Waiting at ${n(w.a)}`;
    if (w.kind === 'at') return `At ${n(w.a)}`;
    if (w.kind === 'approaching') return `Approaching ${n(w.b)}`;
    return `Between ${n(w.a)} and ${n(w.b)}`;
  }

  tipHTML(key) {
    const tr = this.trains.get(key);
    if (!tr?.route) return '';
    const now = this.now(), next = tr.upcoming(now)[0];
    const head = this.info.quality === 'approx' ? `${esc(this.info.name)} train` : esc(this._num(tr));
    return `<b>${head}</b> · ${esc(this.info.name)} → ${esc(tr.est.destName || '?')}<div>${this._whereText(tr, now)}</div>`
      + (next ? `<div class="live-tip-next">${esc(this._name(next.st))} <b>${mins(next.t - now)}</b></div>` : '');
  }

  _card() {
    const c = this.el.card;
    if (!c) return;
    const tr = this.sel && this.trains.get(this.sel);
    if (!tr?.route || !this.on || this.paused || (this.state.mode !== 'map' && this.state.mode !== 'depth')) {
      if (!c.hidden) { c.hidden = true; c.innerHTML = ''; }
      return;
    }
    const now = this.now(), info = this.info, e = tr.est, col = this.net.color(this.line);
    c.style.setProperty('--c', col);
    const up = tr.upcoming(now), w = tr.where(now), r = tr.route;
    const stops = up.slice(0, 6);
    const last = up[up.length - 1];
    if (last && !stops.includes(last)) stops.push(last);
    const here = w.kind === 'at' || w.kind === 'waiting' ? w.a : null;
    // live-far: the list ends at the train's destination (a terminus bar); live-skip: stops left out before it
    const skipped = up.length - stops.length;
    const destId = this.model().resolve(e.dest, e.destName);
    const stopsHTML = stops.map((s, i) => {
      const cls = i === stops.length - 1 && i > 0 ? [s.st === destId || s.st === e.dest ? 'live-far' : '', skipped > 0 ? 'live-skip' : ''].filter(Boolean) : [];
      return `<li${cls.length ? ` class="${cls.join(' ')}"` : ''}${skipped > 0 && cls.includes('live-skip') ? ` title="${skipped} more stop${skipped > 1 ? 's' : ''} before this"` : ''}><span>${esc(this._name(s.st))}</span>`
        + `<b>${s.st === here && s.t <= now + 30000 ? 'here' : mins(s.t - now)}</b><small>${clock(s.t)}</small></li>`;
    }).join('');
    // the leg it's on: how far, and how fast on average
    let leg = '';
    const i = r.R.indexOf(w.a);
    if (i >= 0 && i + 1 < r.R.length && w.kind !== 'waiting') {
      const L = r.S[i + 1] - r.S[i], T = (r.A[i + 1] - r.D[i]) / 1000;
      if (L > 50 && T > 10) leg = `${esc(this._name(r.R[i]))} → ${esc(this._name(r.R[i + 1]))} · ${(L / 1000).toFixed(1)} km · ~${Math.round((L / T) * 3.6)} km/h`;
    }
    const age = now - (e.feedTs || this.feedTs);
    const following = this.followKey === tr.key;
    const is3d = this.state.mode === 'depth', can3d = !!this.getDepth?.()?.follow;
    // the line's status, kept short (the panel has it in full): TfL starts reasons with "Northern Line: "
    let st = '';
    if (this.lineStatus && this.lineStatus.sev < 10) {
      const why = (this.lineStatus.reason || '').replace(/^[^:]{2,40}\b(line|railway|DLR)s?:\s*/i, '');
      const short = why.length > 120 ? `${why.slice(0, 115).replace(/\s+\S*$/, '')}…` : why;
      st = `<p class="live-card-status sev-${this._sevClass()}"${short !== why ? ` title="${esc(why)}"` : ''}>${esc(this.lineStatus.desc)}${short ? `: ${esc(short)}` : ''}</p>`;
    }
    const notes = [];
    if (tr.missing) notes.push('Not in TfL\'s latest data: it may have gone out of service, or changed its number.');
    if (tr.slip > 45000) notes.push(`Running late: its next arrival slipped ${Math.round(tr.slip / 1000)} s since the last update.`);
    if (info.quality === 'approx') notes.push('DLR data has no train numbers or locations, so this dot is a rough guess from arrival times.');
    else if (info.quality === 'patchy') notes.push(`${esc(info.name)} line train numbers are patchy in TfL's data, so trains can blink in and out.`);
    const actions = info.quality === 'approx' ? '' : following
      ? `<button type="button" class="btn small" data-act="unfollow">Stop following</button><span class="live-following">${is3d ? 'Chase camera on' : 'Following · drag the map to stop'}</span>`
      : `<button type="button" class="btn small primary" data-act="follow"${is3d && !can3d ? ' disabled title="Coming soon to the 3D view"' : ''}>${is3d ? 'Follow in 3D' : 'Follow'}</button>`;
    const sub = [e.platform, e.towards && e.towards !== e.destName ? `via ${e.towards.replace(/^.*?\bvia\s+/i, '')}` : ''].filter((x) => x && !/^via .*\b(Check|Front)\b/i.test(x));
    // the line's trains: TfL doesn't say which fleet a train is, so a mixed fleet is described as the line's
    let stock = '', fact = '';
    try {
      const sf = this.stockMod?.stockFor(this.line), stx = sf && this.stockMod.stockText(this.line);
      if (stx) {
        const mixed = sf.fleets.length > 1;
        stock = `<div class="live-leg live-stock">${mixed ? 'Trains on this line' : 'Train type'}: ${esc(stx)}${mixed ? ' <small>(TfL doesn\'t say which this one is)</small>' : ''}</div>`;
        fact = sf.note && sf.note.length <= 90 ? `<p class="live-note live-fact">${esc(sf.note)}</p>` : '';
      }
    } catch { stock = fact = ''; }
    // one top-level element per entry; only the ones that changed are rewritten (the card updates every
    // second, and rewriting it all would take keyboard focus off its buttons)
    const parts = [
      ['x', `<button type="button" class="live-card-x" data-act="close" aria-label="Close train card" title="Close">✕</button>`],
      ['head', `<div class="live-card-head"><span class="live-roundel" aria-hidden="true"></span><span>${esc(info.name)}${/line$/.test(info.name) ? '' : info.group === 'dlr' ? '' : ' line'}</span>`
        + `${info.quality === 'approx' ? '' : `<span class="live-num">${esc(info.quality === 'journey' ? trainNumber(e.vid, info) : '#' + e.vid)}</span>`}</div>`],
      ['dest', `<div class="live-dest">to <b>${esc(e.destName || 'Check front of train')}</b></div>`],
      ['sub', sub.length ? `<div class="live-sub">${esc(sub.join(' · '))}</div>` : ''],
      ['where', `<div class="live-where"><i aria-hidden="true"></i>${this._whereText(tr, now)}</div>`],
      ['leg', leg ? `<div class="live-leg">${leg}</div>` : ''],
      ['tfl', e.text ? `<div class="live-tfl">TfL: “${esc(e.text)}”</div>` : ''],
      ['stops-h', stopsHTML ? '<h3>Next stops</h3>' : ''],
      ['stops', stopsHTML ? `<ol class="live-stops">${stopsHTML}</ol>` : ''],
      ['stock', stock],
      ['fact', fact],
      ...notes.map((n, k) => [`note${k}`, `<p class="live-note">${n}</p>`]),
      ['status', st],
      ['acts', `<div class="live-acts">${actions}<span class="live-age" title="TfL's predictions are about a minute old when they arrive; positions are projected forward from them"></span></div>`],
    ];
    patchChildren(c, parts);
    const ageEl = c.querySelector('.live-age'), ageText = `data ${ago(age)} old`;
    if (ageEl && ageEl.textContent !== ageText) ageEl.textContent = ageText;
    c.hidden = false;
  }

  _sevClass() {
    const s = this.lineStatus?.sev ?? 10;
    return s >= 10 ? 'good' : s >= 7 ? 'minor' : s === 20 ? 'closed' : 'bad';
  }

  _everySecond() {
    this._text();
    this._card();
  }

  /** The status line under the switch, and the message under that. */
  _text(phase) {
    const { status, msg, badge } = this.el;
    if (!status) return;
    const info = this.info;
    let s = '', m = '';
    const retry = '<button type="button" class="live-link" data-act="retry">Try now</button>';
    if (badge) { badge.hidden = !this.on || !!this.paused; badge.textContent = this.sample ? 'Sample' : 'Live'; badge.classList.toggle('is-sample', !!this.sample); }
    if (!this.on) {
      s = 'Off. Switch on to see where trains are right now.';
    } else if (this.paused === 'year') {
      s = `Paused: the map is showing ${this.state.year}.`;
      m = `<button type="button" class="live-link" data-act="today">Back to ${this.today}</button> to see trains running today.`;
    } else if (this.paused === 'group') {
      s = `Paused: ${esc(info.group === 'tube' ? 'the Underground' : info.group === 'dlr' ? 'the DLR' : info.group === 'overground' ? 'the Overground' : 'the Elizabeth line')} is switched off.`;
      m = '<button type="button" class="live-link" data-act="group">Switch it back on</button>';
    } else if (this.paused === 'archive') {
      s = 'Paused while the map archive is open.';
      m = '<button type="button" class="live-link" data-act="map">Back to the map</button>';
    } else if (this.err && !this.counts) {
      s = this.err.kind === 'slow' ? 'TfL asked us to slow down.' : `Couldn't reach TfL (${esc(this.err.msg)}).`;
      // (the seconds are filled in below, so the button isn't replaced under the pointer every second)
      m = `Trying again in <span class="live-wait"></span> s. ${this.err.kind === 'slow' ? 'A free TfL key (below) raises the limit.' : retry}`;
    } else if (!this.counts || phase === 'loading') {
      s = this.sample ? 'Loading the recorded sample…' : `Asking TfL for ${esc(info.name)}${/line$/.test(info.name) ? '' : info.group === 'dlr' ? '' : ' line'} trains…`;
    } else {
      const n = this.counts.trains, now = this.now();
      const upd = this.sample ? now - this.sample.due[Math.max(0, this.sample.next - 1)] : Date.now() - (this.fetchedAt + this.clockFix);
      s = `${info.quality === 'approx' ? '≈ ' : ''}${n} train${n === 1 ? '' : 's'} · updated ${ago(upd)} ago`;
      const ls = this.lineStatus;
      if (ls) s += ` · <span class="live-sev sev-${this._sevClass()}">${esc(ls.desc)}</span>`;
      const bits = [];
      if (this.sample) bits.push(`Replaying a recording from ${clock(this.sample.ts[0])}, ${new Date(this.sample.ts[0]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' })} (poll ${this.sample.next}/${this.sample.polls.length}). <button type="button" class="live-link" data-act="golive">Go live</button>`);
      if (ls && ls.sev < 10 && ls.reason) bits.push(esc(ls.reason));
      if (this.err) bits.push(this.err.kind === 'slow' ? 'TfL asked us to slow down: these positions are getting old.' : `Couldn't reach TfL (${esc(this.err.msg)}): retrying. ${retry}`);
      if (now - this.fetchedAt > STALE_MS) bits.push('No fresh data for a while: trains are shown faded.');
      if (info.quality === 'approx') bits.push('The DLR feed has no train numbers or locations, so these dots are rough guesses.');
      if (this.counts.sidings) bits.push(`${this.counts.sidings} more not in service yet.`);
      m = bits.join(' ');
    }
    if (status._s !== s) { status.innerHTML = s; status._s = s; }
    if (msg && msg._m !== m) { msg.innerHTML = m; msg.hidden = !m; msg._m = m; }
    const wait = this.err && msg?.querySelector('.live-wait');
    if (wait) wait.textContent = Math.max(0, Math.round(this.err.wait - (Date.now() - this.err.at) / 1000));
  }

  // ---------------------------------------------------------------- test hook
  list() {
    const now = this.now();
    return [...this.trains.values()].filter((t) => t.route).map((t) => ({
      key: t.key, num: t.est.vid, dest: t.est.destName, where: this._whereText(t, now).replace(/&amp;/g, '&'),
      ll: t.ll.map((x) => +x.toFixed(5)), heading: Math.round(t.brg), next: t.upcoming(now).slice(0, 3).map((c) => [this._name(c.st), Math.round((c.t - now) / 1000)]),
      text: t.est.text, missing: t.missing, s: Math.round(t.s), routeM: Math.round(t.route.L), shownSince: Math.round(t.fade0 ?? 0),
    }));
  }
  statusInfo() {
    return { on: this.on, line: this.line, sample: !!this.sample, paused: this.paused, trains: this.trains.size, counts: this.counts,
      feedAgeSec: this.feedTs ? Math.round((this.now() - this.feedTs) / 1000) : null, lineStatus: this.lineStatus, error: this.err,
      selected: this.sel, following: this.followKey, samplePoll: this.sample ? this.sample.next : null };
  }
}
