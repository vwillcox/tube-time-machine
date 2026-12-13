// Ghosts: closed routes and stations, where they joined the network that still ran, and what
// is left of them in the year on show. Everything is worked out from data/network.json and
// cached per year: there is no hand-made list of junctions.

import { morph } from './network.js';

const KX = Math.cos(51.5 * Math.PI / 180) * 111320;   // metres per degree of longitude (London)
const KY = 110540;                                    // ...and of latitude
const LIVE_R = 70;       // m: an end of ghost track this near live track may have joined it
const STATION_R = 120;   // m: a junction snaps to a station this near
const OWN_R = 250;       // m: a ghost's own last stop at an end (platforms can sit well off the station's dot)
const MEET_R = 40;       // m: two pieces of ghost track this near meet
const PASS_R = 400;      // m: live track this near a closed station (that carried its trains then) runs through it
                         //    (closed stations on surviving track are only roughly placed: Lord's is 300 m off)
const ON_R = 60;         // m: a closed station this near a piece of ghost track sat on it
const SEARCH_M = 15000;  // m: how far along a line to look for the next open station

// What the data can't say. It only follows the Underground, so it doesn't know which routes kept
// National Rail trains when the Tube left them; and a few lines had names of their own.
const KNOWN = {
  Brill: { name: 'the Brill Tramway', verb: 'met' },
  NorthernCity: { name: 'the Northern City line', handover: true },
  MetAylesbury: { handover: true },
};

// The side-panel tour: [station name, label if not the station's own name]
const TOUR = [
  ['Down Street'], ['British Museum'], ['Aldwych'], ['King William Street'], ['York Road'], ['Brompton Road'],
  ['City Road'], ['South Kentish Town'], ["St Mary's"], ["Lord's"], ['Brill', 'Brill Tramway'], ['Ongar', 'Ongar branch'],
];

// ------------------------------------------------------------------ geometry (metres, locally flat)
const dist = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);

function bbox(f) {
  if (!f._bb) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of f.c) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    f._bb = [x0, y0, x1, y1];
  }
  return f._bb;
}
/** Could feature f come within r metres of p? (a cheap box test before the real one) */
function near(f, p, r) {
  const b = bbox(f);
  return p[0] > b[0] - r / KX && p[0] < b[2] + r / KX && p[1] > b[1] - r / KY && p[1] < b[3] + r / KY;
}
/** Nearest point of polyline c to p: { d: metres away, s: metres along c } */
function project(p, c) {
  let best = { d: Infinity, s: 0 }, s = 0;
  for (let i = 1; i < c.length; i++) {
    const ax = (c[i - 1][0] - p[0]) * KX, ay = (c[i - 1][1] - p[1]) * KY;
    const dx = (c[i][0] - c[i - 1][0]) * KX, dy = (c[i][1] - c[i - 1][1]) * KY, L2 = dx * dx + dy * dy, L = Math.sqrt(L2);
    const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
    const d = Math.hypot(ax + dx * t, ay + dy * t);
    if (d < best.d) best = { d, s: s + L * t };
    s += L;
  }
  return best;
}
const length = (c) => { let L = 0; for (let i = 1; i < c.length; i++) L += dist(c[i - 1], c[i]); return L; };
/** The point m metres along c from its start (e = 0) or its end (e = 1). */
function along(c, e, m) {
  const pts = e ? [...c].reverse() : c;
  for (let i = 1; i < pts.length; i++) {
    const L = dist(pts[i - 1], pts[i]);
    if (L >= m && L > 0) { const t = m / L; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; }
    m -= L;
  }
  return pts[pts.length - 1];
}
/** Whether an identity interval [a, b) of a feature overlaps a station's [c, d) (open ends are null). */
const overlaps = (a, b, c, d) => a < (d ?? Infinity) && c < (b ?? Infinity);

// A coarse grid (about 350 m square) of where every piece of track and every station is, built
// once, so finding what's near a point doesn't mean looking at all of London.
const CX = 0.005, CY = 0.003;
const cell = (x, y) => Math.floor(x / CX) * 1e5 + Math.floor(y / CY);

// ------------------------------------------------------------------ words
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const short = (n) => n.replace(/ line$/, '');                       // "Piccadilly line" -> "Piccadilly" (for "Piccadilly trains")
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export class Ghosts {
  constructor(net) {
    this.net = net;
    this._years = new Map();
    this._geo = new Map();   // junctionsGeoJSON's, by line and station epoch, railways and morph
  }

  // ---------------------------------------------------------------- spatial index
  _index() {
    if (this._fx) return;
    const fx = (this._fx = new Map()), sx = (this._sx = new Map());
    const put = (m, k, v) => { let s = m.get(k); if (!s) m.set(k, (s = new Set())); s.add(v); };
    for (const f of this.net.features) {
      for (let i = 1; i < f.c.length; i++) {
        const [ax, ay] = f.c[i - 1], [bx, by] = f.c[i];
        for (let x = Math.floor(Math.min(ax, bx) / CX); x <= Math.floor(Math.max(ax, bx) / CX); x++) {
          for (let y = Math.floor(Math.min(ay, by) / CY); y <= Math.floor(Math.max(ay, by) / CY); y++) put(fx, x * 1e5 + y, f);
        }
      }
    }
    this.net.stations.forEach((st, i) => put(sx, cell(st.ll[0], st.ll[1]), i));
  }
  /** Everything in grid map m within about r metres of p (a superset: callers measure). */
  _around(m, p, r) {
    const out = new Set(), dx = r / KX, dy = r / KY;
    for (let x = Math.floor((p[0] - dx) / CX); x <= Math.floor((p[0] + dx) / CX); x++) {
      for (let y = Math.floor((p[1] - dy) / CY); y <= Math.floor((p[1] + dy) / CY); y++) for (const v of m.get(x * 1e5 + y) || []) out.add(v);
    }
    return out;
  }
  featuresNear(p, r) { this._index(); return this._around(this._fx, p, r); }
  stationsNear(p, r) { this._index(); return this._around(this._sx, p, r); }

  /** Share of ghost f's length that lies under live track: one a newer line has taken over.
   *  Its sample points, and the track near each, are worked out once; each year just looks them up. */
  _covered(f, liveAct) {
    if (!f._gs) {
      const c = f.c, L = length(c), step = Math.max(25, L / 200);
      f._gs = [];
      for (let m = 0; m <= L; m += step) {
        const p = along(c, 0, m);
        f._gs.push([...this.featuresNear(p, 25)].filter((g) => g !== f && project(p, g.c).d <= 25));
      }
    }
    if (!f._gs.length) return 0;
    let hit = 0;
    for (const gs of f._gs) if (gs.some((g) => liveAct.has(g))) hit++;
    return hit / f._gs.length;
  }

  // ---------------------------------------------------------------- per-year model
  _year(year, groups) {
    const key = `${year}|${[...groups].sort().join()}`;
    let Y = this._years.get(key);
    if (!Y) {
      if (this._years.size > 250) this._years.clear();
      this._years.set(key, (Y = this._build(year, groups)));
    }
    return Y;
  }

  _build(year, groups) {
    const net = this.net, live = [], ghosts = [], open = [];
    for (const f of net.features) {
      const act = net.active(f, year, groups);
      if (act.length) { live.push({ f, act }); continue; }
      let close = -Infinity, last = null, first = Infinity;
      for (const [id, a, b] of f.o) {
        if (!groups.has(net.group(id))) continue;
        first = Math.min(first, a);
        if (b !== null && b <= year && b > close) { close = b; last = id; }
      }
      // the same test as the ghost lines on the map
      if (last) ghosts.push({ f, close, last, first, ids: new Set(f.o.map((o) => o[0])) });
    }
    net.stations.forEach((st, i) => { if (net.stationLines(st, year, groups).length) open.push(i); });
    const liveAct = new Map(live.map((x) => [x.f, x.act]));
    const Y = { year, groups, live, liveAct, ghosts, open, openSet: new Set(open), junctions: [], graphs: new Map() };
    // a ghost drawn underneath a newer line that took its track over is not a lost route
    for (const g of ghosts) g.under = this._covered(g.f, liveAct) >= 0.8;
    for (const g of ghosts) if (!g.under) this._ends(Y, g);
    return Y;
  }

  /** Work out what each end of ghost piece g touched, and record the junctions. */
  _ends(Y, g) {
    const c = g.f.c;
    const info = [0, 1].map((e) => {
      const p = e ? c[c.length - 1] : c[0];
      const own = this._ownStop(g, p);
      if (own !== null) return { e, p, own };                  // its own last stop: the end of the line, not a junction
      const by = [];
      for (const f of this.featuresNear(p, LIVE_R)) {
        const act = Y.liveAct.get(f);
        if (!act) continue;
        const d = project(p, f.c).d;
        if (d <= LIVE_R) by.push({ f, act, d, kin: f.o.some((o) => g.ids.has(o[0])) });
      }
      by.sort((a, b) => a.d - b.d);
      // "kin": live track that once carried this ghost's trains. A tunnel that merely passes by doesn't count.
      let kin = by.filter((x) => x.kin);
      if (!kin.length && Y.ghosts.some((h) => h.under && h.f.o.some((o) => g.ids.has(o[0])) && near(h.f, p, MEET_R) && project(p, h.f.c).d <= MEET_R)) {
        kin = by.filter((x) => x.d <= MEET_R);                 // ...or that lies on a piece of its old track, taken over
      }
      const st = this._nearest(p, Y.openSet, STATION_R);
      if (kin.length || st !== null) return { e, p, kin, st, live: true };
      // ghost track that outlived this piece: a junction while both ran (but not a line merely cut back)
      const other = Y.ghosts.filter((h) => h !== g && !h.under && h.close > g.close && h.first !== g.first
        && near(h.f, p, MEET_R) && project(p, h.f.c).d <= MEET_R).sort((a, b) => a.close - b.close)[0];
      return other ? { e, p, other } : { e, p };
    });
    // joined to live track at both ends with no stop of its own: a service that moved, not a line that closed
    if (info.every((x) => x.live) && !this._hasOwnStops(g)) return;
    for (const x of info) if (x.live || x.other) Y.junctions.push(this._junction(Y, g, x, info[1 - x.e]));
  }

  /** The station nearest p, within r metres, of those in the set `among` (any station if null). */
  _nearest(p, among, r) {
    const S = this.net.stations;
    let best = null, bd = r;
    for (const i of this.stationsNear(p, r)) {
      if (among && !among.has(i)) continue;
      const d = dist(p, S[i].ll);
      if (d <= bd) { best = i; bd = d; }
    }
    return best;
  }

  /** g's own stop at p: a station near p whose service on g's lines ended when g closed. */
  _ownStop(g, p) {
    const S = this.net.stations;
    let best = null, bd = OWN_R;
    for (const i of this.stationsNear(p, OWN_R)) {
      const d = dist(p, S[i].ll);
      if (d > bd) continue;
      if (Object.entries(S[i].o).some(([id, ivs]) => g.ids.has(id) && ivs.some(([, b]) => b === g.close))) { best = i; bd = d; }
    }
    return best;
  }
  _hasOwnStops(g) {
    return this.net.stations.some((st) => near(g.f, st.ll, ON_R)
      && Object.entries(st.o).some(([id, ivs]) => g.ids.has(id) && ivs.some(([, b]) => b === g.close))
      && project(st.ll, g.f.c).d <= ON_R);
  }

  /** Follow ghost pieces that closed with g from point p, to the stop at the far end. */
  _farStop(Y, g, p) {
    const seen = new Set([g]);
    for (let hop = 0; hop < 6; hop++) {
      const h = Y.ghosts.find((k) => !seen.has(k) && k.close === g.close && near(k.f, p, MEET_R)
        && Math.min(dist(p, k.f.c[0]), dist(p, k.f.c[k.f.c.length - 1])) <= MEET_R);
      if (!h) return null;
      seen.add(h);
      const c = h.f.c;
      p = dist(p, c[0]) < dist(p, c[c.length - 1]) ? c[c.length - 1] : c[0];
      const own = this._ownStop(h, p);
      if (own !== null) return own;
    }
    return null;
  }

  /** Ghost pieces that closed with g and join it end to end (g included). */
  _chain(Y, g) {
    const out = new Set([g]), todo = [g];
    while (todo.length) {
      const a = todo.pop(), ends = [a.f.c[0], a.f.c[a.f.c.length - 1]];
      for (const h of Y.ghosts) {
        if (out.has(h) || h.under || h.close !== g.close) continue;
        const he = [h.f.c[0], h.f.c[h.f.c.length - 1]];
        if (ends.some((p) => he.some((q) => dist(p, q) <= MEET_R))) { out.add(h); todo.push(h); }
      }
    }
    return out;
  }

  _junction(Y, g, x, far) {
    const net = this.net, year = Y.year, known = KNOWN[g.f.id] || {};
    const t = far.own ?? this._farStop(Y, g, far.p);
    const T = t !== null ? net.stationName(net.stations[t], g.close - 1) : null;
    let same, phrase, verb = 'left', at = null, ll = x.p;
    if (x.live) {
      const acts = new Set(x.kin.flatMap((k) => k.act));
      same = acts.has(g.last);                                 // its own line still runs here
      const id = same ? g.last : x.kin[0]?.act[0];
      if (id) phrase = `${same ? 'the' : 'what is now the'} ${net.lineName(id, year)}`;
      else {
        verb = 'met';
        const ls = net.stationLines(net.stations[x.st], year, Y.groups).map((l) => short(net.lineName(l, year)));
        phrase = `the ${and(ls)} line${ls.length > 1 ? 's' : ''}`;
      }
      if (x.st !== null) at = x.st;
    } else {
      same = x.other.last === g.last;
      phrase = `the ${net.lineName(x.other.last, g.close - 1)}`;
      at = this._nearest(x.p, null, STATION_R);
    }
    if (at !== null) ll = net.stations[at].ll;
    if (known.verb) verb = known.verb;
    const name = known.name || (T ? (same && !known.handover ? `the ${T} branch` : `the line to ${T}`)
      : `a ${short(net.lineName(g.last, g.close - 1))} line`);
    let text;
    if (known.handover && T) {
      text = `${net.lineName(g.last, g.close - 1)} trains ran on to ${T} from here until ${g.close}. National Rail trains still do.`;
    } else {
      text = `${cap(name)} ${verb} ${phrase} here · closed ${g.close}`;
      if (!x.live) text += `. ${net.lineName(x.other.last, x.other.close - 1)} trains stopped here in ${x.other.close}.`;
    }
    return {
      id: `${g.f.id}:${x.e}`, g, kind: x.live ? 'live' : 'then', at, ll, toward: along(g.f.c, x.e, 250),
      color: net.color(g.last), line: g.last, closed: g.close, name, verb, phrase, terminus: t, text, handover: !!known.handover,
    };
  }

  // ---------------------------------------------------------------- along a live line
  /** A graph of the track a line runs on in a year, with its open stations placed along it. */
  _graph(Y, line) {
    let G = Y.graphs.get(line);
    if (G) return G;
    const net = this.net, nodes = [];
    const node = (p) => {
      for (let i = 0; i < nodes.length; i++) if (dist(p, nodes[i].p) < 25) return i;
      nodes.push({ p, adj: [] });
      return nodes.length - 1;
    };
    const edges = Y.live.filter((x) => x.act.includes(line)).map(({ f }) => {
      const e = { f, len: length(f.c), stops: [], a: node(f.c[0]), b: node(f.c[f.c.length - 1]) };
      nodes[e.a].adj.push(e); nodes[e.b].adj.push(e);
      return e;
    });
    for (const i of Y.open) {
      const st = net.stations[i];
      if (!net.stationLines(st, Y.year, Y.groups).includes(line)) continue;
      let best = null;
      for (const e of edges) {
        if (!near(e.f, st.ll, 150)) continue;
        const pr = project(st.ll, e.f.c);
        if (pr.d < 150 && (!best || pr.d < best.pr.d)) best = { e, pr };
      }
      if (best) best.e.stops.push({ i, s: best.pr.s });
    }
    G = { nodes, edges };
    Y.graphs.set(line, G);
    return G;
  }

  /** The nearest open stations on `line` either side of point ll along its track: [i, j] (null where none). */
  _neighbours(Y, line, ll) {
    const G = this._graph(Y, line);
    let start = null;
    for (const e of G.edges) {
      if (!near(e.f, ll, PASS_R)) continue;
      const pr = project(ll, e.f.c);
      if (!start || pr.d < start.pr.d) start = { e, pr };
    }
    if (!start) return [null, null];
    const { e: E, pr } = start;
    return [-1, 1].map((dir) => {
      let best = null;
      for (const s of E.stops) {
        const d = dir < 0 ? pr.s - s.s : s.s - pr.s;
        if (d > 1 && (!best || d < best.d)) best = { i: s.i, d };
      }
      if (best) return best.i;
      // on along the line, nearest first, through any branches
      const seen = new Set([E]), queue = [{ n: dir < 0 ? E.a : E.b, d: dir < 0 ? pr.s : E.len - pr.s }];
      while (queue.length) {
        queue.sort((a, b) => a.d - b.d);
        const { n, d } = queue.shift();
        if ((best && d >= best.d) || d > SEARCH_M) break;
        for (const e of G.nodes[n].adj) {
          if (seen.has(e)) continue;
          seen.add(e);
          const fromA = e.a === n;
          for (const s of e.stops) { const dd = d + (fromA ? s.s : e.len - s.s); if (!best || dd < best.d) best = { i: s.i, d: dd }; }
          queue.push({ n: fromA ? e.b : e.a, d: d + e.len });
        }
      }
      return best?.i ?? null;
    });
  }

  /** Live lines that still run through closed station st: { lines, between: [i, j] } or null. */
  _passing(Y, st) {
    const ids = new Set(Object.keys(st.o)), hits = [];
    for (const f of this.featuresNear(st.ll, PASS_R)) {
      const act = Y.liveAct.get(f);
      // only track that carried its trains while it was open: not a tube that merely passes nearby,
      // nor one built later (King William Street's line was replaced by the one beside it)
      if (!act || !f.o.some(([id, a, b]) => ids.has(id) && st.o[id].some(([c, d]) => overlaps(a, b, c, d)))) continue;
      const d = project(st.ll, f.c).d;
      if (d <= PASS_R) hits.push({ act, d });
    }
    if (!hits.length) return null;
    // the station's dot is only roughly placed: the nearest such track is the one it was on.
    // Its own line first, then any sharing that track (the H&C beside the District at St Mary's)
    hits.sort((a, b) => a.d - b.d);
    const order = this.net.order, rank = (id) => (ids.has(id) ? -100 : 0) + (order[id] ?? 99);
    const L = [...hits[0].act].sort((a, b) => rank(a) - rank(b));
    const main = L[0];
    return { lines: L, between: this._neighbours(Y, main, st.ll) };
  }

  // ---------------------------------------------------------------- what to say
  /** Junctions in a year: where ghost track met track or a station that was still open. */
  junctions(year, groups) { return this._year(year, groups).junctions; }

  junctionsGeoJSON(year, groups, m = 0) {
    // one object for all the years in which neither the lines nor the stations change (checked: the same for every
    // year 1850-2060, with five sets of railways and three morphs), so playing the years works a year's ghosts out
    // (_build, the slow part) only when something has changed, and Map2D sees at once there's nothing new to send
    const net = this.net, key = `${net._epoch(net._lineYears, year)}|${net._epoch(net._stYears, year)}|${[...groups].sort().join()}|${m}`;
    const had = this._geo.get(key);
    if (had) return had;
    const Y = this._year(year, groups);
    if (this._geo.size > 500) this._geo.clear();
    return this._setGeo(key, { type: 'FeatureCollection', features: Y.junctions.map((j) => {
      const a = morph(j.ll[0], j.ll[1], m), b = morph(j.toward[0], j.toward[1], m);
      // the ring's notch faces the way the ghost went
      const rot = Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI;
      return { type: 'Feature', properties: { id: j.id, color: j.color, rot, kind: j.kind }, geometry: { type: 'Point', coordinates: a } };
    }) });
  }
  _setGeo(key, geo) { this._geo.set(key, geo); return geo; }

  /** Tooltip for junction markers (by id). */
  junctionTip(ids, year, groups) {
    const Y = this._year(year, groups), S = this.net.stations;
    return ids.map((id) => Y.junctions.find((j) => j.id === id)).filter(Boolean).map((j) =>
      `<div class="gj"><span class="gj-k">${j.kind === 'live' ? 'Ghost junction' : 'Old junction'}${j.at !== null ? ' · ' + this.net.stationName(S[j.at], year) : ''}</span>${j.text}</div>`).join('');
  }

  /** The ghost piece a closed station sat on (the one that closed when it did, if several). */
  _onGhost(Y, st) {
    const ids = new Set(Object.keys(st.o));
    const closed = Math.max(...Object.values(st.o).flat().map(([, b]) => (b !== null && b <= Y.year ? b : -Infinity)));
    let best = null;
    for (const g of Y.ghosts) {
      if (g.under || ![...g.ids].some((id) => ids.has(id)) || !near(g.f, st.ll, ON_R)) continue;
      const d = project(st.ll, g.f.c).d;
      if (d > ON_R) continue;
      const k = (g.close === closed ? 0 : 1e6) + d;
      if (!best || k < best.k) best = { g, k };
    }
    return best?.g || null;
  }

  /** What to add about station idx in a year: { handover: year | null, lines: [html] }. */
  describe(idx, year, groups) {
    const net = this.net, st = net.stations[idx], Y = this._year(year, groups);
    const out = { handover: null, lines: Y.junctions.filter((j) => j.at === idx).map((j) => j.text) };
    if (net.stationLines(st, year, groups).length || !net.stationEverClosed(st, year, groups)) return out;
    const name = (i) => net.stationName(net.stations[i], year);
    const on = this._onGhost(Y, st);
    if (on && KNOWN[on.f.id]?.handover && this._ownStopsOf(on).has(idx)) {
      out.handover = on.close;
      out.lines.unshift(`Underground trains stopped here in ${on.close}. It's still open on National Rail.`);
      return out;
    }
    // on a dead branch? (checked first, so a line running a few hundred metres away can't claim it)
    const pass = on ? null : this._passing(Y, st);
    if (pass) {
      const who = and(pass.lines.map((id) => short(net.lineName(id, year))));
      const [a, b] = pass.between;
      const ab = a !== null && b !== null && a !== b ? [a, b].sort((p, q) => net.stations[p].ll[0] - net.stations[q].ll[0]) : null;
      out.lines.unshift(`${who} trains still pass through${ab ? `, between ${name(ab[0])} and ${name(ab[1])}` : ''}.`);
      return out;
    }
    if (!on) return out;
    const chain = this._chain(Y, on);
    const j = Y.junctions.filter((k) => chain.has(k.g)).sort((p, q) => (p.kind === 'live' ? 0 : 1) - (q.kind === 'live' ? 0 : 1))[0];
    if (j) {
      let where = '';
      if (j.at !== null) where = ` at ${name(j.at)}`;
      else { const n = this._nearest(j.ll, Y.openSet, 1500); if (n !== null) where = ` near ${name(n)}`; }
      out.lines.unshift(`${j.terminus === idx ? 'At the end of' : 'On'} ${j.name}, which ${j.verb} ${j.phrase}${where}.`);
    } else {
      // nothing still running joins it: say what it ran between (the ends of the whole closed stretch)
      const pieces = [...chain], ends = [];
      for (const g of pieces) {
        for (const p of [g.f.c[0], g.f.c[g.f.c.length - 1]]) {
          if (pieces.some((h) => h !== g && Math.min(dist(p, h.f.c[0]), dist(p, h.f.c[h.f.c.length - 1])) <= MEET_R)) continue;
          const i = this._ownStop(g, p) ?? this._nearest(p, null, OWN_R);
          if (i !== null) ends.push(net.stationName(net.stations[i], on.close - 1));
        }
      }
      const names = [...new Set(ends)];
      if (names.length === 2) out.lines.unshift(`${net.lineName(on.last, on.close - 1)} trains ran between ${names[0]} and ${names[1]} until ${on.close}.`);
    }
    return out;
  }

  _ownStopsOf(g) {
    const out = new Set();
    this.net.stations.forEach((st, i) => {
      if (near(g.f, st.ll, ON_R) && Object.entries(st.o).some(([id, ivs]) => g.ids.has(id) && ivs.some(([, b]) => b === g.close))
        && project(st.ll, g.f.c).d <= ON_R) out.add(i);
    });
    return out;
  }

  /** Junctions that belong to station idx: those of the ghost line it sat on, and any at the station itself. */
  junctionsFor(idx, year, groups) {
    const Y = this._year(year, groups), st = this.net.stations[idx];
    const on = this._onGhost(Y, st), chain = on ? this._chain(Y, on) : new Set();
    return Y.junctions.filter((j) => j.at === idx || chain.has(j.g));
  }

  /** Places to fit in view with station idx: its junctions, or the open stations either side of it. */
  focusPoints(idx, year, groups) {
    const net = this.net, st = net.stations[idx], Y = this._year(year, groups);
    const pts = this.junctionsFor(idx, year, groups).map((j) => j.ll);
    if (!net.stationLines(st, year, groups).length && !this._onGhost(Y, st)) {
      const pass = this._passing(Y, st);
      if (pass) for (const i of pass.between) if (i !== null) pts.push(net.stations[i].ll);
    }
    return pts;
  }
}

// ------------------------------------------------------------------ the tour
/** The "Ghost stations" list in the side panel. Picking one switches ghosts on, flies there
 *  with the search's own pick, fly and ring, lights up its junctions and shows its card. */
export function initGhostTour({ net, ghosts, map2d, state, render, selectStation }) {
  const $ = (s) => document.querySelector(s);
  // the timeline runs on past today into proposals, so "today" is its data-today, not its end
  const TODAY = +($('#rng-year')?.dataset.today || $('#rng-year')?.max || 2026);
  const items = TOUR.map(([n, label]) => {
    const idx = net.stations.findIndex((s) => s.n === n && Object.values(s.o).flat().every((v) => v[1] !== null));
    if (idx < 0) return null;
    const ivs = Object.values(net.stations[idx].o).flat();
    const opened = Math.min(...ivs.map((v) => v[0])), closed = Math.max(...ivs.map((v) => v[1]));
    const line = net.stationLastLine(net.stations[idx], closed, new Set(Object.keys(net.lines).map((id) => net.group(id))));
    return { idx, label: label || n, opened, closed, color: net.color(line) };
  }).filter(Boolean);

  const list = $('#ghost-list');
  if (list) {
    list.innerHTML = items.map((it, k) => `<li><button type="button" data-k="${k}" aria-pressed="false">`
      + `<i style="--c:${it.color}" aria-hidden="true"></i><span>${it.label}</span><small>${it.opened}–${it.closed}</small></button></li>`).join('');
    list.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-k]');
      if (b) focus(items[+b.dataset.k].idx).catch((err) => console.error(err));
    });
  }

  const stopPlay = () => { const b = $('#btn-play'); if (b?.classList.contains('playing')) b.click(); };
  const goYear = (y) => { stopPlay(); state.year = y; render(); };

  // the card's own buttons
  $('#search-card')?.addEventListener('click', (e) => {
    const b = e.target.closest('.ghost-act');
    if (b) goYear(+b.dataset.y);
  });
  const extra = (idx) => () => {
    const ivs = Object.values(net.stations[idx].o).flat();
    const opened = Math.min(...ivs.map((v) => v[0])), closed = Math.max(...ivs.map((v) => v[1] ?? Infinity));
    const lastOpen = Math.max(opened, closed - 1), btns = [];
    if (Number.isFinite(closed) && state.year !== lastOpen) btns.push(`<button type="button" class="ghost-act" data-y="${lastOpen}">See it open (${lastOpen})</button>`);
    if (state.year !== TODAY) btns.push(`<button type="button" class="ghost-act" data-y="${TODAY}">Back to today</button>`);
    return btns.length ? `<p class="search-note ghost-acts">${btns.join('')}</p>` : '';
  };

  /** Resolves once the map has stopped moving (and, briefly, drawn what it moved to). */
  const settled = (m) => new Promise((res) => {
    let done = false;
    const fin = () => { if (!done) { done = true; res(); } };
    const idle = () => { m.once('idle', fin); m.triggerRepaint(); setTimeout(fin, 4000); };
    if (m.isMoving()) m.once('moveend', idle); else idle();
    setTimeout(fin, 20000);
  });

  async function focus(idx) {
    const st = net.stations[idx];
    const ivs = Object.values(st.o).flat();
    const closed = Math.max(...ivs.map((v) => v[1] ?? Infinity));
    const ghostsBox = $('#opt-ghosts');
    if (!state.ghosts) {
      if (ghostsBox) { ghostsBox.checked = true; ghostsBox.dispatchEvent(new Event('change', { bubbles: true })); } else { state.ghosts = true; render(); }
    }
    // its part of the network must be on to be seen
    for (const g of new Set(Object.keys(st.o).map((id) => net.group(id)))) {
      if (state.groups.has(g)) continue;
      const cb = document.querySelector(`#group-chips input[data-group="${g}"]`);
      if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); } else { state.groups.add(g); render(); }
    }
    // a year when it's a ghost: the one on show if it is one then, otherwise today
    if (!(state.year >= closed)) goYear(TODAY);
    // on a phone (either way up) the panel covers the map
    if ((innerWidth <= 760 || innerHeight <= 500) && !$('#panel')?.classList.contains('collapsed')) $('#btn-panel')?.click();
    list?.querySelectorAll('button[data-k]').forEach((b) => b.setAttribute('aria-pressed', String(items[+b.dataset.k].idx === idx)));
    map2d.setGhostFocus(idx, ghosts.junctionsFor(idx, state.year, state.groups).map((j) => j.id));
    await selectStation(idx, { jump: false, frame: ghosts.focusPoints(idx, state.year, state.groups), extra: extra(idx) });
    await settled(map2d.map);
  }

  return {
    /** Do what a tour click does for the station called `name`; resolves when the fly-to has finished. */
    focus(name) {
      const it = items.find((x) => x.label === name || net.stations[x.idx].n === name);
      const idx = it ? it.idx : net.stations.findIndex((s) => s.n === name);
      if (idx < 0) return Promise.reject(new Error(`No station called ${name}`));
      return focus(idx);
    },
    /** The junctions worked out for a year (the year on show by default). */
    junctions(year = state.year) {
      const S = net.stations;
      return ghosts.junctions(year, state.groups).map((j) => ({
        id: j.id, kind: j.kind, name: j.name, line: net.lineName(j.line, j.closed - 1), closed: j.closed,
        at: j.at !== null ? net.stationName(S[j.at], year) : null, ll: j.ll, text: j.text,
      }));
    },
    tour: () => items.map((it) => it.label),
  };
}
