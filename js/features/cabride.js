// Cab ride: pick a line (a branch or direction where it has them) and a year, and ride it from the front of the
// train through the tunnels of the 3D depth view, station to station, in the stock that ran on it that year.
//
// - The route (no three.js needed): the line's track open that year (data/network.json) becomes a small graph:
//   stretch ends joined where they meet, a branch joined where it leaves part-way along another stretch, and every
//   station open on the line that year placed along it. A train takes a junction only the way it can (no hairpins),
//   and where the data says which stretches join which (f.joins: Kennington), only those ways.
//   Routes run between termini, over track that ended up on one line where there's such a way; a loop rides once
//   round (the Circle until 2009), one end and a loop rides out, round and back to the junction (the "tea cup").
//   Short gaps in the data are bridged by the line's own track dated another year (lineGraph).
// - The ride: the 3D view is built for the route's area at true size (stretch 1×, tunnel size 1: real tunnels, real
//   gradients, so 1× is real time), the camera runs along the very curves the tunnels are drawn on (Depth3D._runs →
//   _runPts → _curve), eased where one stretch meets the next, and only the tunnel being ridden is left undrawn.
// - Motion: each leg accelerates, cruises and brakes, with a dwell at each station; running speed, the time lost
//   stopping and the dwell come from journey.js's time model for the line and year (estimates, as there).
// - Stock: stock3d.js's model for the line and year (the 1863 steam set on the Metropolitan), in full detail (LOD0),
//   loaded and its shaders compiled by a hidden one-pixel render (same scene, same clipping plane) before the ride
//   starts, so the first close-up doesn't stall.
// - Frames: our own requestAnimationFrame loop runs only while riding and not paused; Depth3D.drawNow() draws each
//   frame. Paused, at the end of the line, or closed: no loop at all.
// - Leaving puts back the year, line groups, view, 3D area, stretch, tunnel size, cut, labels and camera, and
//   hub.emit('cab-ride', { line, year, finished, stations }) tells the passport (stations: how many were reached).
// Test hooks: __tt.cab.routes(line, year), __tt.cab.start({ line, year, route, reverse }), __tt.cab.ride.
import { isOpen } from '../network.js';
import { kindOf } from './journey.js';

const ID = 'cabride';
const KXm = Math.cos(51.5 * Math.PI / 180) * 111320, KYm = 110540;   // m per degree, as in depth3d.js
const SNAP = 30, NEAR = 150, END = 50;   // m: stretch ends that meet; a station's track; a station at a stretch's end
const GAP = 90;                          // m: two loose ends this close are one track with a gap in the data
const BRIDGE = 1500;                     // m: the longest stretch dated another year that may join two loose ends
const TURN_OK = -0.5;                    // as journey.js: a train turns less than ~120° at a junction
const STEP = 1.5;                        // m between the ride path's points
const SMOOTH = 8;                        // points each side (twice): kinks where stretches meet ease over ~±20 m
const STOP_AHEAD = 6;                    // m: the cab stops this far past the station's middle
// (the train's size and place in the tunnel come from trains3d.js fitStock, as the 3D view's trains do: see _fit)
const RIDE_E = 1, RIDE_TUBE = 1;         // stretch and tunnel size while riding: true size
const SPEEDS = [1, 2, 4, 8];
const FIRST_DWELL = 4, CAP_HOLD = 3;     // real s: at the first station; the caption after leaving
const FOG = [80, 900];                   // m: the ride's fog, light enough to see the tunnels it passes a way off
const GLOW = 0.7;                        // the tunnels seen glow this much in their colour while riding (0.35 as drawn)const BEYOND = 220;                      // m: the ridden tunnel is left undrawn this far past the route's ends
const BED_BEYOND = 200;                  // m: the track bed runs on this far past the ends (behind the train at the start,
                                         // and ahead of the cab at the end of the line, which was a blank screen)
const PASS_NEAR = 25, PASS_CROSS = 5;    // m apart (in plan): another line's tunnel is near; it crosses the ride's
const PASS_LEAD = 140, PASS_HOLD = 2500; // m: said this far before a crossing; real ms: said at least this long
// ghosts passed (see _ghosts): a closed station's dot this near the ride (they're only roughly placed: Lord's is 300 m
// off), a ghost place of data/ghost-videos.json this near, an end of closed track this near; told of GHOST_LEAD ahead
const GHOST_ST = 300, GHOST_PT = 70, GHOST_J = 70, GHOST_LEAD = 260;
const GHOST_DATA = 'data/ghost-videos.json';
// a lantern, as Ghost View's explorer carries (js/features/ghostview.js)
const GHOST_ICON = '<svg class="cab-gh-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4.5c0-1.1 1.3-2 3-2s3 .9 3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="6.5" y="5" width="11" height="14.5" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M6.5 9h11M6.5 15.5h11" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12.2" r="1.9" fill="currentColor"/><path d="M9 22h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 17V8a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM5 11h14M8 15h.01M16 15h.01M7 21l2-2M17 21l-2-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (s, r = document) => r.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frames = (n) => new Promise((r) => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
let THREE = null;

// ------------------------------------------------------------------------------------------------ the route
function project(ft, p) {                 // [distance, position along ft] of point p (m)
  const P = ft.P, C = ft.C;
  let bd = Infinity, bp = 0;
  for (let i = 1; i < P.length; i++) {
    const ax = P[i - 1][0], ay = P[i - 1][1], dx = P[i][0] - ax, dy = P[i][1] - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2)) : 0;
    const d = Math.hypot(ax + dx * t - p[0], ay + dy * t - p[1]);
    if (d < bd) { bd = d; bp = ft.C[i - 1] + (C[i] - C[i - 1]) * t; }
  }
  return [bd, bp];
}
function pointAt(ft, pos) {
  const P = ft.P, C = ft.C;
  let i = 1;
  while (i < C.length - 1 && C[i] < pos) i++;
  const t = C[i] > C[i - 1] ? Math.max(0, Math.min(1, (pos - C[i - 1]) / (C[i] - C[i - 1]))) : 0;
  return [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t];
}
function heading(ft, pos, dir) {          // unit vector from pos along the stretch (dir 1: onwards, -1: back)
  const a = pointAt(ft, pos), b = pointAt(ft, Math.max(0, Math.min(ft.len, pos + dir * 40)));
  const x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}
const other = (e, n) => (e.a === n ? e.b : e.a);
const hOut = (e, n) => (e.a === n ? e.ha : e.hb);          // from node n into edge e
// where stretches meet only some of the others (Kennington: f.joins, from history.py JOINS), trains run on only to those
const joins = (f, g) => f === g || !f.joins || !g.joins || f.joins.includes(g.id);
const canTurn = (ein, n, eout) => {
  if (!ein) return true;
  if (!joins(ein.ft.f, eout.ft.f)) return false;
  const h1 = hOut(ein, n), h2 = hOut(eout, n);
  return -(h1[0] * h2[0] + h1[1] * h2[1]) > TURN_OK;
};

/** Line L's track open in `year` as a graph: { nodes: [{ p, st, e }], edges: [{ a, b, ft, p0, p1, len, ha, hb, live }] }. */
function lineGraph(net, L, year) {
  const F = [];
  for (const f of net.features) {
    if (!f.o.some(([id, a, b]) => id === L && isOpen(a, b, year))) continue;
    const P = f.c.map(([lon, lat]) => [lon * KXm, lat * KYm]), C = [0];
    for (let i = 1; i < P.length; i++) C.push(C[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (P.length > 1 && C[C.length - 1] > 1) F.push({ f, P, C, len: C[C.length - 1], box: [x0, y0, x1, y1], stops: [] });
  }
  const nodes = [];
  const near = (ft, p, m) => p[0] > ft.box[0] - m && p[0] < ft.box[2] + m && p[1] > ft.box[1] - m && p[1] < ft.box[3] + m;
  const endNode = (p) => {
    for (let k = 0; k < nodes.length; k++) if (Math.hypot(nodes[k].p[0] - p[0], nodes[k].p[1] - p[1]) < SNAP) return k;
    nodes.push({ p, st: -1, e: [], ends: 0 });
    return nodes.length - 1;
  };
  for (const ft of F) {
    const a = endNode(ft.P[0]), b = endNode(ft.P[ft.P.length - 1]);
    nodes[a].ends++; nodes[b].ends++;
    ft.stops.push({ pos: 0, n: a }, { pos: ft.len, n: b });
  }
  // two loose ends joined by a short stretch of the line's own track that the data dates a little later (or
  // earlier): the link was there, dated with the next section (North Acton 1920–46, Earl's Court 1869–73)
  const loose = nodes.map((n) => n.ends === 1), looseAt = (p) => nodes.findIndex((n, k) => loose[k] && Math.hypot(n.p[0] - p[0], n.p[1] - p[1]) < SNAP);
  const inF = new Set(F.map((ft) => ft.f)), xy = ([lon, lat]) => [lon * KXm, lat * KYm];
  for (const f of net.features) {
    if (inF.has(f) || f.c.length < 2 || !f.o.some(([id]) => id === L)) continue;
    const a = looseAt(xy(f.c[0])), b = a < 0 ? -1 : looseAt(xy(f.c[f.c.length - 1]));
    if (b < 0 || a === b) continue;
    const P = f.c.map(xy), C = [0];
    for (let i = 1; i < P.length; i++) C.push(C[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    const len = C[C.length - 1];
    if (len < 1 || len > BRIDGE) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    F.push({ f, P, C, len, box: [x0, y0, x1, y1], stops: [{ pos: 0, n: a }, { pos: len, n: b }] });
    nodes[a].ends++; nodes[b].ends++;
  }
  // a branch that leaves part-way along another stretch joins it there
  const nEnds = nodes.length;
  for (let k = 0; k < nEnds; k++) {
    if (nodes[k].ends !== 1) continue;
    for (const ft of F) {
      if (ft.stops[0].n === k || ft.stops[1].n === k || !near(ft, nodes[k].p, SNAP)) continue;
      const [d, pos] = project(ft, nodes[k].p);
      if (d < SNAP && pos > SNAP && pos < ft.len - SNAP) { ft.stops.push({ pos, n: k }); nodes[k].tj = true; }
    }
  }
  // a loose end a little way from the next stretch's end: one track with a gap in the data (the stretches stop
  // short at some stations: South Kensington, Borough in 1890). Only track first opened by the same railway:
  // the Northern City (opened by the GN&CR) stops short of Moorgate's other platforms, but never joined them.
  const opener = (ft) => ft.f.o.reduce((m, o) => (o[1] < m[1] ? o : m))[0];
  for (let k = 0; k < nEnds; k++) {
    if (nodes[k].ends !== 1 || nodes[k].tj) continue;
    const mine = F.find((ft) => ft.stops[0].n === k || ft.stops[1].n === k);
    const far = mine && (mine.stops[0].n === k ? mine.stops[1].n : mine.stops[0].n);
    let best = -1, bd = GAP;
    for (let j = 0; j < nEnds; j++) {
      if (j === k || j === far || nodes[j].ends < 1) continue;
      const d = Math.hypot(nodes[k].p[0] - nodes[j].p[0], nodes[k].p[1] - nodes[j].p[1]);
      if (d < bd && F.some((ft) => (ft.stops[0].n === j || ft.stops[1].n === j) && opener(ft) === opener(mine))) { bd = d; best = j; }
    }
    if (best < 0) continue;
    for (const ft of F) for (const s of ft.stops) if (s.n === k) s.n = best;
    nodes[best].ends += 1; nodes[k].ends = 0;
  }
  // the stations open on the line that year, along the stretches beside them (as journey.js places them)
  for (let si = 0; si < net.stations.length; si++) {
    const st = net.stations[si], ivs = st.o[L];
    if (!ivs || !ivs.some(([a, b]) => isOpen(a, b, year))) continue;
    const p = [st.ll[0] * KXm, st.ll[1] * KYm], cand = [];
    let dmin = Infinity;
    for (const ft of F) {
      if (!near(ft, p, NEAR)) continue;
      const [d, pos] = project(ft, p);
      if (d > NEAR) continue;
      cand.push([ft, d, pos]); dmin = Math.min(dmin, d);
    }
    for (const [ft, d, pos] of cand) {
      const end = pos < END ? ft.stops[0] : pos > ft.len - END ? ft.stops[1] : null;
      if (end && (nodes[end.n].st === -1 || nodes[end.n].st === si)) { nodes[end.n].st = si; continue; }
      if (d > dmin + 50) continue;
      // right where a branch joins (Quainton Road, the Brill tramway's end): the junction is the station
      const at = ft.stops.find((s) => Math.abs(s.pos - pos) < 5 && (nodes[s.n].st === -1 || nodes[s.n].st === si));
      if (at) { nodes[at.n].st = si; continue; }
      nodes.push({ p: pointAt(ft, pos), st: si, e: [], ends: 0 });
      ft.stops.push({ pos, n: nodes.length - 1 });
    }
  }
  const edges = [];
  for (const ft of F) {
    ft.stops.sort((a, b) => a.pos - b.pos);
    for (let k = 1; k < ft.stops.length; k++) {
      const s0 = ft.stops[k - 1], s1 = ft.stops[k];
      if (s0.n === s1.n || s1.pos - s0.pos < 1) continue;
      const e = { a: s0.n, b: s1.n, ft, p0: s0.pos, p1: s1.pos, len: s1.pos - s0.pos, ha: heading(ft, s0.pos, 1), hb: heading(ft, s1.pos, -1), live: true };
      edges.push(e); nodes[e.a].e.push(e); nodes[e.b].e.push(e);
    }
  }
  // sidings and stubs past the last station lead nowhere: drop them
  const deg = (k) => nodes[k].e.reduce((c, e) => c + (e.live ? 1 : 0), 0);
  for (let changed = true; changed;) {
    changed = false;
    for (let k = 0; k < nodes.length; k++) {
      if (nodes[k].st !== -1 || deg(k) !== 1) continue;
      nodes[k].e.find((e) => e.live).live = false; changed = true;
    }
  }
  // a spur with no stop on the way, to a station named as one a few hundred metres off on the line: the data
  // puts the line at both stations of that name (the Circle at the Hammersmith & City's Paddington before 2009)
  for (let k = 0; k < nodes.length; k++) {
    if (nodes[k].st < 0 || deg(k) !== 1) continue;
    const run = [];
    let n = k, e = nodes[k].e.find((x) => x.live);
    for (;;) { run.push(e); n = other(e, n); if (deg(n) !== 2 || nodes[n].st >= 0) break; e = nodes[n].e.find((x) => x.live && x !== e); }
    if (deg(n) < 3 || nodes[n].st >= 0) continue;
    const name = net.stations[nodes[k].st].n, p = nodes[k].p;
    if (nodes.some((m, j) => m.st >= 0 && m.st !== nodes[k].st && deg(j) > 0 && net.stations[m.st].n === name
      && Math.hypot(m.p[0] - p[0], m.p[1] - p[1]) < 500)) run.forEach((x) => { x.live = false; });
  }
  return { nodes, edges, deg, net };
}

/** The stations a route calls at, in order: [{ si, at }] (at: the leg it starts, legs.length at the far end). */
function stopsOf(G, legs) {
  const out = [], at0 = [], S = G.net?.stations;
  // one station called at twice in a row (two of the data's of one name a few hundred metres apart on the line, as
  // Liverpool Street's Elizabeth line platforms and the main-line station over them): once, at the line's own (the
  // one served by the fewest lines)
  const lines = (si) => Object.keys(S[si].o || {}).length;
  const push = (node, at) => {
    const si = G.nodes[node].st, q = out[out.length - 1];
    if (si < 0 || (q && q.si === si)) return;
    const pq = q && G.nodes[at0[at0.length - 1]].p, p = G.nodes[node].p;
    if (q && S && S[q.si].n === S[si].n && Math.hypot(pq[0] - p[0], pq[1] - p[1]) < 500) {
      if (lines(si) < lines(q.si)) { q.si = si; q.at = at; at0[at0.length - 1] = node; }
      return;
    }
    out.push({ si, at }); at0.push(node);
  };
  push(legs[0].from, 0);
  legs.forEach((l, i) => push(other(l.e, l.from), i + 1));
  return out;
}
function reverseLegs(legs) { return legs.map((l) => ({ e: l.e, from: other(l.e, l.from) })).reverse(); }

/** The longest way from node `start` that comes back onto itself: { legs, len } or null. Back at the start, it ends
 *  there (a loop); back onto the way it came (a loop at the end of a line), it runs on that way to the next station. */
function roundTrip(G, start) {
  const { nodes } = G, at = new Map([[start, 0]]), path = [];
  let best = null, steps = 0;
  const go = (n, ein, len) => {
    if (++steps > 30000) return;
    for (const e of nodes[n].e) {
      if (!e.live || e === ein || !canTurn(ein, n, e)) continue;
      const m = other(e, n), i = at.get(m);
      if (i === undefined) {
        path.push({ e, from: n }); at.set(m, path.length);
        go(m, e, len + e.len);
        path.pop(); at.delete(m);
        continue;
      }
      if (path.length < 2 || (i > 0 && !canTurn(e, m, path[i].e))) continue;
      const legs = [...path, { e, from: n }];
      let L = len + e.len;
      for (let j = i; i > 0 && j < path.length; j++) {
        legs.push(path[j]); L += path[j].e.len;
        if (nodes[other(path[j].e, path[j].from)].st >= 0) break;
      }
      if (i > 0 && nodes[m].st >= 0) { legs.length = path.length + 1; L = len + e.len; }   // the junction is a station
      if (!best || L > best.len) best = { legs, len: L };
    }
  };
  go(start, null, 0);
  return best;
}

// A line in the data can be several services' track joined up, so a way from end to end can be one no train ran
// (Chesham to New Cross). These put the known cases right; stations are named, years are [from, to] inclusive.
//   cut [at, side, from, to]: a way calling at `at` (the first of them it calls at) and at `side` ends at `at`, on
//       `side`'s side of it.  drop [a, b, from, to]: no way between a and b (b null: none ending at a).
//   add [a, b, from, to]: the way a → b.  only [a, b, from, to]: the line's ways are just these (the DLR).
//   short [end, to, from, to]: a way the data ends at `end` though its trains ran on to `to`: it says so.
// English Wikipedia: "Metropolitan line (1933–1988)" (the main line's trains to the City; Brill and Verney Junction
// closed 1935–36), "East London line" (Metropolitan trains from Hammersmith to New Cross from October 1884 until
// December 1906, and again from 1914 until 1939), "Epping Ongar Railway" (a shuttle from Epping, 1949–94),
// "Aldwych tube station" (a shuttle from Holborn, bar theatre trains in its first year), "District line" (the D78, on
// the Ealing and Richmond services from 1980, was too long for Edgware Road's platforms), "Baker Street tube station"
// (no through trains from the Swiss Cottage line after 1869).
// District at Kensington (Olympia): Wikipedia "District line" (served since 1946: a shuttle from Earl's Court),
// "Kensington (Olympia) station" (weekday shuttle ended December 2011; trains now towards High Street Kensington). No
// source found for District trains from there to Edgware Road, or east of Mansion House: not offered. (The ways to
// Mansion House, 1872–83, stay: the Middle Circle ran there from 1872, though they weren't the District's own trains.)
// DLR: Wikipedia "Docklands Light Railway" (1987: Tower Gateway and Stratford to Island Gardens; the routes since
// September 2022); Clive's Underground Line Guides, davros.myzen.co.uk/rail/culg/dockland.html (Bank 1991; Beckton
// trains ran west of Poplar only from December 1995; King George V trains to Bank; today's pairings);
// diamondgeezer.blogspot.com/2011/08/dlr24.html (the routes in August 2011). Pairs no source showed (Beckton–Lewisham,
// Lewisham–Woolwich Arsenal, Stratford–All Saints and others) aren't offered.
// Overground before its lines were named (2024): from November 2007 Richmond–Stratford, Willesden Junction–Clapham
// Junction, Gospel Oak–Barking and Euston–Watford Junction were separate lines, and the East London route was another
// from 2010 (London Assembly paper of 2010, london.gov.uk/media/43586/download).
// TfL Rail: Wikipedia "TfL Rail" (from May 2018, Paddington–Heathrow; from December 2019, Paddington–Reading).
const SERVICES = {
  metropolitan: {
    cut: [[['Aldgate', 'Liverpool Street'], 'Finchley Road', 1879, 9999], [['Quainton Road'], 'Brill', 1899, 1935]],
    drop: [['Hammersmith', 'Tower Hill', 1863, 9999], ['Hammersmith', 'Aldgate', 1937, 9999], ['Swiss Cottage (Met)', 'Moorgate', 1870, 1878],
      ['Swiss Cottage (Met)', 'Liverpool Street', 1870, 1878], ['Swiss Cottage (Met)', 'Aldgate', 1870, 1878]],
    add: [['Hammersmith', 'New Cross', 1885, 1906], ['Hammersmith', 'New Cross', 1914, 1938], ['Baker Street', 'Swiss Cottage (Met)', 1870, 1878]],
  },
  district: {
    drop: [['Ealing Broadway', 'Edgware Road', 1980, 9999], ['Richmond', 'Edgware Road', 1980, 9999],
      ['Kensington (Olympia)', 'Edgware Road', 1863, 9999], ['Kensington (Olympia)', null, 1884, 9999]],
    add: [['Earl\'s Court', 'Kensington (Olympia)', 1946, 2011], ['High Street Kensington', 'Kensington (Olympia)', 2012, 9999]],
  },
  central: { cut: [[['Epping'], 'Holland Park', 1949, 9999]], add: [['Epping', 'Ongar', 1949, 9999]] },   // (Ongar closed 1994)
  piccadilly: { cut: [[['Holborn'], 'Aldwych', 1908, 9999]] },                                          // (Aldwych closed 1994)
  dlr: {
    only: [['Tower Gateway', 'Island Gardens', 1987, 1990], ['Stratford (DLR 1)', 'Island Gardens', 1987, 1998],
      ['Bank (DLR)', 'Island Gardens', 1991, 1998], ['Poplar', 'Beckton', 1994, 1995], ['Tower Gateway', 'Beckton', 1996, 9999],
      ['Bank (DLR)', 'Lewisham', 1999, 9999], ['Stratford (DLR 1)', 'Lewisham', 1999, 9999], ['Bank (DLR)', 'King George V', 2005, 2008],
      ['Bank (DLR)', 'Woolwich Arsenal', 2009, 9999], ['Stratford International', 'Woolwich Arsenal', 2011, 9999],
      ['Stratford International', 'Beckton', 2011, 2022], ['Stratford (DLR 1)', 'Canary Wharf', 2011, 9999],
      ['Canning Town (DLR)', 'Beckton', 2023, 9999]],
  },
  overground: { cut: [[['Gospel Oak'], 'Barking (Rail)', 2007, 2024], [['Highbury & Islington (Rail)'], 'Dalston Junction', 2011, 2024]] },
  tflrail: { short: [['Acton Main Line', 'Paddington', 2018, 2021]] },
};

/** The shortest way a train can take from the station named a to the one named b: { legs, len } or null. */
function between(net, G, a, b) {
  const is = (n, name) => G.nodes[n].st >= 0 && net.stations[G.nodes[n].st].n === name;
  const open = G.nodes.map((_, n) => n).filter((n) => is(n, a)).map((n) => ({ n, e: null, len: 0, legs: [] })), seen = new Map();
  while (open.length) {
    open.sort((p, q) => q.len - p.len);
    const s = open.pop();
    if (is(s.n, b)) return s;
    if (s.e) {
      const at = seen.get(s.e) || seen.set(s.e, new Set()).get(s.e);
      if (at.has(s.n)) continue;
      at.add(s.n);
    }
    for (const e of G.nodes[s.n].e) {
      if (e.live && e !== s.e && canTurn(s.e, s.n, e)) open.push({ n: other(e, s.n), e, len: s.len + e.len, legs: [...s.legs, { e, from: s.n }] });
    }
  }
  return null;
}

/** The ways found, put right by SERVICES for line L in `year`. */
function asServices(net, G, L, year, routes) {
  const S = SERVICES[L];
  if (!S) return routes;
  const on = (r) => year >= r[2] && year <= r[3], name = (s) => net.stations[s.si].n;
  const made = (legs) => ({ legs, len: legs.reduce((s, l) => s + l.e.len, 0), stops: stopsOf(G, legs) });
  const ends = (r, a, b) => { const p = name(r.stops[0]), q = name(r.stops[r.stops.length - 1]); return b == null ? p === a || q === a : (p === a && q === b) || (p === b && q === a); };
  // (a service the data's track can't make isn't offered: Stratford–Island Gardens before 1994, the track at Poplar
  // not being joined that way in data/network.json)
  if (S.only) return S.only.filter(on).map((x) => between(net, G, x[0], x[1])).filter(Boolean).map((w) => made(w.legs));
  let out = routes;
  for (const [ats, side, from, to] of (S.cut || [])) {
    if (year < from || year > to) continue;
    out = out.map((r) => {
      const names = r.stops.map(name), j = names.indexOf(side), at = ats.find((n) => names.includes(n));
      const i = at ? names.indexOf(at) : -1;
      if (i < 0 || j < 0 || i === j) return r;
      return made(j < i ? r.legs.slice(0, r.stops[i].at) : r.legs.slice(r.stops[i].at));
    });
  }
  out = out.filter((r) => r.stops.length > 1 && !(S.drop || []).some((d) => on(d) && ends(r, d[0], d[1])));
  for (const x of (S.add || []).filter(on)) {
    const way = out.some((r) => ends(r, x[0], x[1])) ? null : between(net, G, x[0], x[1]);
    if (way) out.push(made(way.legs));
  }
  for (const [end, on2, from, to] of (S.short || [])) {
    if (year < from || year > to) continue;
    for (const r of out) if (name(r.stops[0]) === end || name(r.stops[r.stops.length - 1]) === end) r.short = { end, to: on2 };
  }
  const seen = new Set();                                    // cutting two ways short can leave the same one twice
  return out.filter((r) => {
    const a = r.stops.map((s) => s.si).join(','), key = [a, r.stops.map((s) => s.si).reverse().join(',')].sort()[0];
    return !seen.has(key) && !!seen.add(key);
  });
}

/** Every way along line L in `year` from end to end: [{ legs, len, stops, from, to, via }], longest first. */
function lineRoutes(net, L, year) {
  const G = lineGraph(net, L, year), { nodes, deg } = G;
  const termNodes = [], isEnd = new Uint8Array(nodes.length);
  for (let k = 0; k < nodes.length; k++) if (nodes[k].st >= 0 && deg(k) === 1) { termNodes.push(k); isEnd[k] = 1; }
  // a way ends at the end of the track, not at a through station that's some other track's end (the Met's
  // Quainton Road, where the Brill tramway ended; Moorgate, where the Northern City ended)
  const walk = (start, onEnd) => {
    const seen = new Set([start]), path = [];
    let steps = 0;
    const go = (n, ein, len) => {
      if (++steps > 30000) return;
      let moved = false;
      for (const e of nodes[n].e) {
        if (!e.live || e === ein || !canTurn(ein, n, e)) continue;
        const m = other(e, n);
        if (seen.has(m)) continue;
        moved = true;
        seen.add(m); path.push({ e, from: n });
        if (isEnd[m] && nodes[m].st !== nodes[start].st) onEnd(path, len + e.len, true);
        else go(m, e, len + e.len);
        path.pop(); seen.delete(m);
      }
      if (!moved && path.length) onEnd(path, len, false);
    };
    go(start, null, 0);
  };
  const found = new Map();
  const add = (legs, len) => {
    const stops = stopsOf(G, legs);
    if (stops.length < 2) return;
    const a = stops.map((s) => s.si).join(','), b = stops.map((s) => s.si).reverse().join(',');
    const key = a < b ? a : b;
    if (!found.has(key)) found.set(key, { legs, len, stops });
  };
  const partial = [];
  for (const k of termNodes) walk(k, (path, len, atEnd) => {
    if (atEnd) add(path.map((x) => ({ ...x })), len);
    // a way that ends where a train can go no further without reversing (round the Hainault loop to Woodford)
    else if (partial.length < 200 && nodes[other(path[path.length - 1].e, path[path.length - 1].from)].st >= 0) partial.push({ legs: path.map((x) => ({ ...x })), len });
  });
  if (found.size) {
    // only for stations no end-to-end way reaches, and only as far as one station past the last of them
    const known = new Set([...found.values()].flatMap((r) => r.stops.map((s) => s.si)));
    partial.sort((a, b) => b.len - a.len);
    for (const p of partial) {
      const st = stopsOf(G, p.legs);
      let last = -1;
      st.forEach((s, i) => { if (!known.has(s.si)) last = i; });
      if (last < 0) continue;
      const cut = Math.min(st.length - 1, last + 1), legs = p.legs.slice(0, st[cut].at);
      add(legs, legs.reduce((s, l) => s + l.e.len, 0));
      st.slice(0, cut + 1).forEach((s) => known.add(s.si));
    }
  }
  if (!found.size && termNodes.length < 2) {
    // a loop: once round, back to where it started (the Circle until 2009, from its busiest station). One end
    // and a loop: out to the loop, round it and back to where it was joined (the Circle's "tea cup" since 2009).
    const lines = (si, all) => Object.values(net.stations[si].o).filter((ivs) => all || ivs.some(([a, b]) => isOpen(a, b, year))).length;
    const start = termNodes.length ? termNodes[0] : nodes.map((n, k) => k).filter((k) => nodes[k].st >= 0 && deg(k) > 0)
      .sort((a, b) => lines(nodes[b].st) - lines(nodes[a].st) || lines(nodes[b].st, 1) - lines(nodes[a].st, 1) || a - b)[0];
    const r = start == null ? null : roundTrip(G, start);
    if (r) { add(r.legs, r.len); const f = [...found.values()][0]; if (f) f.loop = true; }
  }
  if (!found.size) {
    // no two ends: the longest way from an end (or from its first station) is the ride
    let best = null;
    const starts = termNodes.length ? termNodes : nodes.map((n, k) => k).filter((k) => nodes[k].st >= 0 && deg(k) > 0).slice(0, 1);
    for (const k of starts) walk(k, (path, len) => { if (!best || len > best.len) best = { legs: path.map((x) => ({ ...x })), len }; });
    if (best) add(best.legs, best.len);
  }
  const routes = [...found.values()];
  // keep the sensible ways between each pair of ends (not ones far longer than the shortest)
  const pairKey = (r) => [r.stops[0].si, r.stops[r.stops.length - 1].si].sort((x, y) => x - y).join('|');
  const shortest = new Map();
  for (const r of routes) { const k = pairKey(r); shortest.set(k, Math.min(shortest.get(k) ?? Infinity, r.len)); }
  let keep = routes.filter((r) => r.len <= shortest.get(pairKey(r)) * 1.35);
  // a way over track that went to different lines in the end mixes two services (the Met's main line on to
  // Barking over the Hammersmith & City, before that was a line of its own; the Brill tramway on to the City):
  // keep the ways whose track all ends up on one line, then (longest first) any other that reaches an end or a
  // station they don't
  const lastIds = new Map(), lastOf = (f) => {
    let s = lastIds.get(f);
    if (!s) {
      const top = Math.max(...f.o.map((o) => o[2] ?? Infinity));
      lastIds.set(f, (s = f.o.filter((o) => (o[2] ?? Infinity) === top).map((o) => o[0])));
    }
    return s;
  };
  const oneLine = (r) => {
    let s = lastOf(r.legs[0].e.ft.f);
    for (const l of r.legs) { const t = lastOf(l.e.ft.f); if (t !== s) s = s.filter((id) => t.includes(id)); if (!s.length) return false; }
    return true;
  };
  const ends = (r) => [r.stops[0].si, r.stops[r.stops.length - 1].si], sis = (r) => r.stops.map((s) => s.si);
  const good = keep.filter(oneLine), endsIn = new Set(good.flatMap(ends)), stIn = new Set(good.flatMap(sis));
  for (const r of [...keep].sort((a, b) => b.len - a.len)) {
    if (good.includes(r) || (ends(r).every((si) => endsIn.has(si)) && sis(r).every((si) => stIn.has(si)))) continue;
    good.push(r); ends(r).forEach((si) => endsIn.add(si)); sis(r).forEach((si) => stIn.add(si));
  }
  keep = asServices(net, G, L, year, good);
  for (const r of keep) {
    // ride from the northern end (or the western one, on a line that runs east–west)
    const A = net.stations[r.stops[0].si].ll, B = net.stations[r.stops[r.stops.length - 1].si].ll;
    const dx = (B[0] - A[0]) * KXm, dy = (B[1] - A[1]) * KYm;
    if (Math.abs(dy) > Math.abs(dx) ? dy > 0 : dx < 0) { r.legs = reverseLegs(r.legs); r.stops = stopsOf(G, r.legs); }
    r.G = G;
  }
  // two ways between the same ends: name each by a station only it calls at (the one with the most lines)
  for (const r of keep) {
    const twins = keep.filter((o) => o !== r && pairKey(o) === pairKey(r));
    if (!twins.length) continue;
    const others = new Set(twins.flatMap((o) => o.stops.map((s) => s.si)));
    let best = null, bn = -1;
    for (const s of r.stops) {
      if (others.has(s.si)) continue;
      const n = Object.keys(net.stations[s.si].o).length;
      if (n > bn) { bn = n; best = s.si; }
    }
    r.via = best;
  }
  return keep.sort((a, b) => b.stops.length - a.stops.length || b.len - a.len);
}

// ------------------------------------------------------------------------------------------------ the 3D path
/** The route as a path through the 3D view's tunnels: { X (xyz, world-local), C (m along), n, len, at(s, out), stopS }. */
function ridePath(D, net, L, year, groups, route) {
  const r = 1.85 * D.tubeScale, raw = [], cum = [], legAt = [];
  const fcache = new Map(), v = new THREE.Vector3();
  const tracks = (f) => {
    let T = fcache.get(f);
    if (T) return T;
    const off = 0;   // lines that share track share one tunnel, on its centre line (depth3d.js update)
    T = [];
    for (const run of D._runs(f)) {
      const curve = D._curve(D._runPts(run, off)), len = curve.getLength();
      const n = Math.max(2, Math.ceil(len / 2) + 1), P = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { curve.getPointAt(i / (n - 1), v); P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z; }
      T.push({ P, n });
    }
    fcache.set(f, T);
    return T;
  };
  const nearest = (T, x, z) => {
    let best = Infinity, bt = -1, bi = 0;
    T.forEach((t, ti) => {
      for (let i = 0; i < t.n; i++) {
        const dx = t.P[i * 3] - x, dz = t.P[i * 3 + 2] - z, d = dx * dx + dz * dz;
        if (d < best) { best = d; bt = ti; bi = i; }
      }
    });
    return [bt, bi, Math.sqrt(best)];
  };
  let total = 0, head = null, tail = null;   // head, tail: the tube samples at the route's two ends, and the way on
  const push = (x, y, z) => {
    const n = raw.length;
    if (n) { const p = raw[n - 1], d = Math.hypot(x - p[0], y - p[1], z - p[2]); if (d < 0.05) return; total += d; }
    raw.push([x, y, z]); cum.push(total);
  };
  route.legs.forEach((leg, li) => {
    legAt[li] = total;
    const e = leg.e, fwd = leg.from === e.a, T = tracks(e.ft.f);
    const A = pointAt(e.ft, fwd ? e.p0 : e.p1), B = pointAt(e.ft, fwd ? e.p1 : e.p0);
    const [ax, az] = D.ll2xz(A[0] / KXm, A[1] / KYm), [bx, bz] = D.ll2xz(B[0] / KXm, B[1] / KYm);
    const [ta, ia, da] = nearest(T, ax, az), [tb, ib, db] = nearest(T, bx, bz);
    if (ta < 0 || ta !== tb || da > 80 || db > 80) {
      // not drawn here (shouldn't happen: the area covers the route): straight across, at the last level
      const y = raw.length ? raw[raw.length - 1][1] : 0;
      push(ax, y, az); push(bx, y, bz);
      return;
    }
    const P = T[ta].P, st = ia <= ib ? 1 : -1;
    if (li === 0) head = { P, n: T[ta].n, i: ia, st: -st };
    tail = { P, n: T[ta].n, i: ib, st };
    for (let i = ia; ; i += st) { push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); if (i === ib) break; }
  });
  legAt[route.legs.length] = total;
  if (raw.length < 2) return null;
  // the tunnel being ridden, as points on its axis (on past each end for as far as a train reaches): see cutTunnel
  const beyond = (e) => {
    const out = [];
    if (e) for (let i = e.i + e.st, k = 0; i >= 0 && i < e.n && k < BEYOND / 2; i += e.st, k++) out.push([e.P[i * 3], e.P[i * 3 + 1], e.P[i * 3 + 2]]);
    return out;
  };
  const axis = [...beyond(head).reverse(), ...raw, ...beyond(tail)];
  // evenly spaced points, then eased (twice) where stretches meet side by side or kink
  const n = Math.max(2, Math.ceil(total / STEP) + 1);
  let X = new Float32Array(n * 3);
  for (let i = 0, j = 0; i < n; i++) {
    const s = (total * i) / (n - 1);
    while (j < raw.length - 2 && cum[j + 1] < s) j++;
    const t = cum[j + 1] > cum[j] ? Math.max(0, Math.min(1, (s - cum[j]) / (cum[j + 1] - cum[j]))) : 0;
    for (let k = 0; k < 3; k++) X[i * 3 + k] = raw[j][k] + (raw[j + 1][k] - raw[j][k]) * t;
  }
  for (let pass = 0; pass < 2; pass++) {
    const S = new Float64Array((n + 1) * 3), Y = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) S[(i + 1) * 3 + k] = S[i * 3 + k] + X[i * 3 + k];
    for (let i = 0; i < n; i++) {
      const w = Math.min(SMOOTH, i, n - 1 - i), a = i - w, b = i + w + 1;
      for (let k = 0; k < 3; k++) Y[i * 3 + k] = (S[b * 3 + k] - S[a * 3 + k]) / (b - a);
    }
    X = Y;
  }
  const C = new Float32Array(n);
  for (let i = 1; i < n; i++) C[i] = C[i - 1] + Math.hypot(X[i * 3] - X[i * 3 - 3], X[i * 3 + 1] - X[i * 3 - 2], X[i * 3 + 2] - X[i * 3 - 1]);
  const len = C[n - 1];
  const sAt = (raw) => C[Math.max(0, Math.min(n - 1, Math.round((raw / (total || 1)) * (n - 1))))];
  /** Point s m along (beyond either end: straight on). */
  const at = (s, out) => {
    let lo = 0, hi = n - 1;
    if (s <= 0) { lo = 0; hi = 1; } else if (s >= len) { lo = n - 2; hi = n - 1; } else {
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (C[m] <= s) lo = m; else hi = m; }
    }
    const t = C[hi] > C[lo] ? (s - C[lo]) / (C[hi] - C[lo]) : 0;
    return out.set(X[lo * 3] + (X[hi * 3] - X[lo * 3]) * t, X[lo * 3 + 1] + (X[hi * 3 + 1] - X[lo * 3 + 1]) * t, X[lo * 3 + 2] + (X[hi * 3 + 2] - X[lo * 3 + 2]) * t);
  };
  return { X, C, n, len, at, axis, stationS: route.stops.map((s) => sAt(legAt[s.at])) };
}

/** Leave the ridden tunnel out of the 3D view: in D's meshes that carry line L, the triangles near the ride's axis (and
 *  this line's platform discs it would run into) are made to nothing, in place. The rest of the line, its other
 *  branches, is drawn as any other tunnel. Once, at the start: { meshes, undo() } puts every triangle back. */
function cutTunnel(D, L, axis) {
  const R = 1.85 * D.tubeScale, TUBE = 1.45 * R, PLAT = 6.5 * R, CELL = 16, grid = new Map();
  const key = (gx, gz) => gx * 100003 + gz, cell = (v) => Math.floor(v / CELL);
  for (let i = 0; i + 1 < axis.length; i++) {
    const a = axis[i], b = axis[i + 1];
    for (let gx = cell(Math.min(a[0], b[0]) - PLAT); gx <= cell(Math.max(a[0], b[0]) + PLAT); gx++) {
      for (let gz = cell(Math.min(a[2], b[2]) - PLAT); gz <= cell(Math.max(a[2], b[2]) + PLAT); gz++) {
        let l = grid.get(key(gx, gz));
        if (!l) grid.set(key(gx, gz), (l = []));
        l.push(i);
      }
    }
  }
  const near = (x, y, z, plat) => {
    const list = grid.get(key(cell(x), cell(z)));
    if (!list) return false;
    for (const i of list) {
      const a = axis[i], b = axis[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l2 = dx * dx + dy * dy + dz * dz;
      const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / l2)) : 0;
      const ex = a[0] + dx * t - x, ey = a[1] + dy * t - y, ez = a[2] + dz * t - z;
      if (plat ? ex * ex + ez * ez < PLAT * PLAT && (plat === 'column' || Math.abs(ey) < 2 * R) : ex * ex + ey * ey + ez * ez < TUBE * TUBE) return true;
    }
    return false;
  };
  const done = [];
  // platIdx: how many indices at the end of the mesh's are platform discs (depth3d _lines adds them last);
  // plat: how those are judged (true: near in plan and level; 'column': near in plan, whatever the height)
  const cut = (mesh, platIdx, carries, plat = true) => {
    const g = mesh.geometry, idx = g.index, P = g.attributes.position.array;
    if (!idx) return;
    const I = idx.array, n = idx.count, was = [];
    for (let k = 0; k + 2 < n; k += 3) {
      const a = I[k], b = I[k + 1], c = I[k + 2];
      if (carries && !carries(a)) continue;
      if (!near((P[a * 3] + P[b * 3] + P[c * 3]) / 3, (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3, (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3, k >= n - platIdx && plat)) continue;
      was.push(k, b, c);
      I[k + 1] = I[k + 2] = a;
    }
    if (was.length) idx.needsUpdate = true;
    done.push({ mesh, idx, was });
  };
  for (const m of D.lineMeshes.values()) {
    if (!m.material.userData.lines?.includes(L)) continue;
    cut(m, (!m.userData.est && D.platforms?.get(m.userData.line)?.ni) || 0);
  }
  // the one mesh of all the shared tunnels: only the parts that carry this line (its 'lid' attribute)
  for (const m of D.sharedMeshes) {
    const lid = m.material === D.sharedMats.solid && m.geometry.attributes.lid?.array;
    if (!lid) continue;
    const me = D._lid(L);
    cut(m, D.sharedPlat?.ni || 0, (v) => lid[v * 4] === me || lid[v * 4 + 1] === me || lid[v * 4 + 2] === me || lid[v * 4 + 3] === me);
  }
  // the 3D view's station markers on the ground, and the shafts down from them, where the ride runs through them: at
  // a surface station the cab sat inside the white marker (half the screen blank), and in a shaft at others
  if (D.parts?.caps) cut(D.parts.caps, Infinity);
  if (D.parts?.shafts) cut(D.parts.shafts, Infinity, null, 'column');
  return {
    meshes: done.map((d) => d.mesh),
    undo() {
      for (const { idx, was } of done) {
        for (let j = 0; j < was.length; j += 3) { idx.array[was[j] + 1] = was[j + 1]; idx.array[was[j] + 2] = was[j + 2]; }
        if (was.length) idx.needsUpdate = true;
      }
    },
  };
}

// ------------------------------------------------------------------------------------------------ sound (optional)
class Sound {
  constructor() {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = this.ctx = new AC();
    const n = ctx.sampleRate * 2, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }   // brown noise
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 100;
    this.g = ctx.createGain(); this.g.gain.value = 0;
    src.connect(this.lp).connect(this.g).connect(ctx.destination);
    src.start();
  }
  speed(k) {                                  // 0 standing … 1 full speed
    const t = this.ctx.currentTime;
    this.g.gain.setTargetAtTime(0.04 + 0.32 * k, t, 0.25);
    this.lp.frequency.setTargetAtTime(90 + 420 * k, t, 0.25);
  }
  chime() {
    const ctx = this.ctx, t = ctx.currentTime;
    [[659, 0], [523, 0.32]].forEach(([f, dt]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t + dt); g.gain.linearRampToValueAtTime(0.12, t + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + dt + 0.6);
      o.connect(g).connect(ctx.destination); o.start(t + dt); o.stop(t + dt + 0.65);
    });
  }
  pause(on) { (on ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}); }
  close() { this.ctx.close().catch(() => {}); }
}

// ------------------------------------------------------------------------------------------------ the ride
let current = null;

class Ride {
  constructor(hub, { line, year, route, inherit }) {
    this.hub = hub; this.app = hub.app; this.net = hub.app.net;
    this.L = line; this.year = year; this.route = route;
    this.inherit = inherit || null;   // a ride straight after another: what to put back at the very end
    this.speed = hub.store.get('cab-speed', 4);
    if (!SPEEDS.includes(this.speed)) this.speed = 4;
    this.view = 'cab'; this.paused = false; this.closed = false; this.emitted = false;
    // the real world round the line (js/cab/world.js), or the 3D view's glowing tunnels seen through (X-ray)
    this.real = hub.store.get('cab-real', true) !== false;
    this.raf = 0; this.reached = 0; this.stats = { frames: [], warmMs: null, firstFrames: [], firstJs: [] };
    this.look = { yaw: 0, pitch: 0, drag: null };
    this._loop = this._loop.bind(this);
    this._onKey = this._onKey.bind(this);
    this._onHash = this._onHash.bind(this);
  }

  // ---------------------------------------------------------------- setting off
  async start() {
    const app = this.app, net = this.net, L = this.L, year = this.year;
    const saved = this.saved = this.inherit || { year: app.state.year, mode: app.state.mode, groupsAdded: [] };
    app.stopPlay?.();
    this._screen();
    this._status('Getting the train ready…');
    if (!THREE) THREE = await import('three');
    if (app.state.mode !== 'depth') await app.setMode('depth');
    if (this.closed) return;
    const D = this.D = app.getDepth();
    if (!D) throw new Error('the 3D view could not start');
    for (let t = 0; !(D.ready && D.bbox && !D._keepLoad); t++) { if (this.closed) return; if (t > 600) throw new Error('the 3D view is still loading'); await sleep(50); }
    if (D._pendE != null || D._pendTube != null) D._flushStretch();
    if (!this.inherit) Object.assign(saved, {
      bbox: D.bbox.slice(), whole: !!D.whole, E: D.E, tube: D.tubeScale, cut: { ...D.cut }, labels: D.showLabels,
      pos: D.cam.position.clone(), target: D.controls.target.clone(), fov: D.cam.fov, near: D.cam.near,
      fog: [D.scene.fog.near, D.scene.fog.far], controls: D.controls.enabled, damping: D.controls.enableDamping,
    });
    this.depthTouched = true;
    D.trains3d?.stop('area');
    // today's live trains don't belong in another year's tunnels: hide them for a ride into the past
    if (D.trains3d?.group && year < app.YEAR_MAX) {
      if (saved.liveShown === undefined) saved.liveShown = D.trains3d.group.visible;
      D.trains3d.group.visible = false;
    }
    D.controls.enabled = false; D.controls.enableDamping = false;
    D.setLabels(false);
    // the year and line on show, then one build of the route's area at true size (nothing is built in between)
    D._keepLoad = true;
    // every group of lines, not just the ride's: the tunnels it passes under, over and beside are there to see
    for (const g of new Set([net.group(L), ...Object.keys(net.lines).map((id) => net.group(id))])) {
      if (!app.state.groups.has(g)) { app.state.groups.add(g); saved.groupsAdded.push(g); }
    }
    if (app.state.year !== year) app.setYear(year); else app.render();
    D.E = RIDE_E; D.tubeScale = RIDE_TUBE; D.cut = { ...D.cut, on: false };
    this._status('Building the tunnels…');
    // straight after a ride over the same ground (e.g. "Ride back"), the tunnels are already built at true size
    const area = this._area(), built = D.bbox && area.every((v, i) => Math.abs(v - D.bbox[i]) < 1e-9);
    if (!(this.inherit && built && D.E === RIDE_E && D.tubeScale === RIDE_TUBE && D.ready)) await D.setArea(area);
    else D._keepLoad = false;                          // (setArea would have cleared it; same year and lines, nothing to redo)
    if (this.closed) return;
    D._glass(null);                                    // every tunnel solid; the one ridden is left out (_see)
    this.path = this.pathX = ridePath(D, net, L, year, app.state.groups, this.route);
    if (!this.path) throw new Error('no track to ride');
    this._see(true);
    this._stops();
    try { this._passes(); } catch (e) { console.warn('cab ride: passing lines', e); this.passB = null; }
    // the ghost stations and closed track it passes (the world builds them, the caption and a tag tell of them)
    try { await this._ghosts(); } catch (e) { console.warn('cab ride: ghosts', e); this.ghostList = []; }
    if (this.closed) return;
    // the real world along the line: surveyed, the ride laid on the real track, the stations' platforms found (and
    // where the train stops at them moved to their far ends)
    try {
      const { CabWorld } = await import('../cab/world.js');
      if (this.closed) return;
      this.world = new CabWorld(this);
      await this.world.prepare((m) => this._status(m));
      if (this.closed) { this.world.dispose(); return; }
      D.world.add(this.world.group);
    } catch (e) { console.warn('cab ride: no world round the line (X-ray only)', e); this.world?.dispose(); this.world = null; this.real = false; }
    // the stock for the line and year, in full detail: loaded, and its shaders compiled, before the ride starts
    this._status('Bringing the train in…');
    const S = this.S = await import('../stock3d.js');
    this.T = await import('../trains3d.js').catch(() => null);   // its fitStock: the train's size and place in the tunnel
    await S.stockReady();
    if (this.closed) return;
    // (the stations called at: some services had stock of their own, as the District's to Edgware Road)
    this.modelId = S.modelIdFor(L, year, { calls: this.route.stops.map((s) => net.stations[s.si].n) });
    let nowarm = false;
    try { nowarm = localStorage.getItem('tt-cab-nowarm') === '1'; } catch {}
    const load = this.modelId ? S.loadStockModel(this.modelId, { lod: 0 }) : Promise.resolve(null);
    this.r = 1.85 * D.tubeScale;
    this.group = new THREE.Group();
    D.world.add(this.group);
    if (nowarm) {
      // A/B test of the old way: the model turns up when it's loaded, its shaders compile when first drawn
      load.then((m) => { if (this.closed) { S.releaseStockModel(m); return; } this.model = m; this._fit(m); this._train(); this._build(); }, () => {});
    } else {
      this.model = await load.catch((e) => { console.warn('cab ride: no stock model', e); return null; });
      if (this.closed) { if (this.model) S.releaseStockModel(this.model); return; }
      this._fit(this.model);
      this._train();
    }
    if (!this.sc) this._fit(null);
    this._build();
    this.kind = (s0, s1) => kindOf(L, year, (net.stations[s0].ll[0] + net.stations[s1].ll[0]) / 2);
    this._legs();
    // the ride's camera: in the tunnel, so a near plane of a few cm and a short fog
    D.cam.near = 0.05; D.cam.fov = D.cam.aspect < 1 ? 74 : 62; D.cam.updateProjectionMatrix();
    D.scene.fog.near = FOG[0]; D.scene.fog.far = FOG[1];
    this.idx = 0; this.s = this.stopS[0]; this.phase = 'dwell'; this.t = 0; this.dwellT = FIRST_DWELL * this.speed;
    this.dir = null;
    this._mode(this.real);
    this._place(0);
    if (!nowarm) {
      const t0 = performance.now();
      this._warm();
      D.drawNow();                                   // the first full frame, drawn behind the loading card
      await frames(2);
      this.stats.warmMs = performance.now() - t0;
      if (this.closed) return;
    }
    this._status(null);
    this._hudStatic();
    this._caption(0, 'from');
    if (!nowarm) { D.drawNow(); await frames(2); if (this.closed) return; }   // the ride's screen laid out before it moves
    this.reached = 1;
    this._address();
    try { if (this.hub.store.get('cab-sound', false)) this._sound(true); } catch {}
    this.started = performance.now();
    this._play();
  }

  /** Riding (on), the other tunnels are what's worth seeing: the one being ridden would tint the view from inside it
   *  (the cab's rings show it), so it isn't drawn (cutTunnel), while the rest of the line, its other branches, and the
   *  other lines glow more in their own colours. Uniforms and indices only: no shader changes. Off: as the 3D view
   *  draws them. */
  _see(on) {
    const D = this.D;
    this.carved?.undo();
    this.carved = on ? cutTunnel(D, this.L, this.path.axis) : null;
    for (const m of D.lineMats.values()) {
      if (m.vertexColors) continue;
      m.emissive.copy(m.color).multiplyScalar(on ? GLOW : 0.35);
    }
    D.invalidate(false);
  }

  /** The area to build: the route and a margin. */
  _area() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of this.route.legs) for (const p of this._legPts(l)) {
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
    }
    const pad = 700;
    return [(x0 - pad) / KXm, (y0 - pad) / KYm, (x1 + pad) / KXm, (y1 + pad) / KYm];
  }
  /** A leg's points: its ends and the stretch's points between them. */
  _legPts(l) {
    const e = l.e, ft = e.ft, out = [pointAt(ft, e.p0), pointAt(ft, e.p1)];
    for (let i = 0; i < ft.P.length; i++) if (ft.C[i] > e.p0 && ft.C[i] < e.p1) out.push(ft.P[i]);
    return out;
  }

  /** Where the cab stops at each station: just past the station's middle. */
  _stops() {
    const P = this.path;
    this.stopS = [];
    let prev = -Infinity;
    P.stationS.forEach((s, i) => {
      let at = i === 0 ? s : Math.min(P.len, s + STOP_AHEAD);
      if (i === 0 && P.stationS.length > 1) at = Math.min(s + STOP_AHEAD, P.stationS[1] - 1);
      at = Math.max(at, prev + 1);
      this.stopS.push(at); prev = at;
    });
  }

  /** What the ride passes under, over and beside, worked out once: the other lines' tunnels drawn in the area (their
   *  centre lines, D.visRuns: a shared tunnel once for each of its lines, in a row), against the ride's path, every
   *  3 m, through a grid. Depths are the tunnels' own (the data's levels), centre to centre. Leaves this.passB (where
   *  along the path what's said changes, m) and this.passH (what's said from each: html, or null). */
  _passes() {
    const D = this.D, P = this.path, L = this.L, net = this.net, y = this.year, X = P.X, CELL = 50, grid = new Map(), tubes = [];
    const key = (gx, gz) => gx * 100003 + gz;
    let prev = null;
    for (const v of D.visRuns) {
      if (v.t === prev) continue;
      prev = v.t;
      const ids = v.lines || [v.line], c = v.t.ctr;
      if (ids.includes(L) || !c) continue;              // the ride's own line, and track it shares
      const k = tubes.length;
      tubes.push({ ids, c, hit: [] });
      for (let i = 0; i + 5 < c.length; i += 3) {
        const x0 = Math.floor((Math.min(c[i], c[i + 3]) - PASS_NEAR) / CELL), x1 = Math.floor((Math.max(c[i], c[i + 3]) + PASS_NEAR) / CELL);
        const z0 = Math.floor((Math.min(c[i + 2], c[i + 5]) - PASS_NEAR) / CELL), z1 = Math.floor((Math.max(c[i + 2], c[i + 5]) + PASS_NEAR) / CELL);
        for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
          let a = grid.get(key(gx, gz));
          if (!a) grid.set(key(gx, gz), (a = []));
          a.push(k, i);
        }
      }
    }
    // each tunnel's nearest point (in plan) to each point along the path, where it's within PASS_NEAR
    for (let i = 0; i < P.n; i += 2) {
      const qx = X[i * 3], qy = X[i * 3 + 1], qz = X[i * 3 + 2], list = grid.get(key(Math.floor(qx / CELL), Math.floor(qz / CELL)));
      if (!list) continue;
      const a = Math.max(0, i - 3), b = Math.min(P.n - 1, i + 3);
      let fx = X[b * 3] - X[a * 3], fz = X[b * 3 + 2] - X[a * 3 + 2];
      const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      for (let j = 0; j < list.length; j += 2) {
        const T = tubes[list[j]], c = T.c, o = list[j + 1];
        const ax = c[o], az = c[o + 2], dx = c[o + 3] - ax, dz = c[o + 5] - az, l2 = dx * dx + dz * dz;
        const t = l2 ? Math.max(0, Math.min(1, ((qx - ax) * dx + (qz - az) * dz) / l2)) : 0;
        const d = Math.hypot(ax + dx * t - qx, az + dz * t - qz);
        if (d >= PASS_NEAR) continue;
        const dy = (c[o + 1] + (c[o + 4] - c[o + 1]) * t - qy) / D.E, cos = l2 ? Math.abs(dx * fx + dz * fz) / Math.sqrt(l2) : 1;
        const h = T.hit, last = h[h.length - 1];
        if (last && last.i === i) { if (d < last.d) Object.assign(last, { d, dy, cos }); }
        else h.push({ i, s: P.C[i], d, dy, cos });
      }
    }
    // each stretch near a tunnel: over or under it where it crosses, alongside where it runs beside for 60 m or more
    const names = (ids) => {
      const nm = ids.map((id) => net.lineName(id, y)), and = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]);
      return nm.length > 1 && nm.every((s) => / line$/.test(s)) ? and(nm.map((s) => s.slice(0, -5))) + ' lines' : and(nm);
    };
    const ev = [];
    for (const T of tubes) {
      const h = T.hit;
      for (let a = 0, b; a < h.length; a = b + 1) {
        b = a;
        while (b + 1 < h.length && h[b + 1].i - h[b].i <= 6) b++;
        let m = a, cs = 0;
        for (let k = a; k <= b; k++) { if (h[k].d < h[m].d) m = k; cs += h[k].cos; }
        const along = h[b].s - h[a].s >= 60 && cs / (b - a + 1) >= 0.85, dy = Math.round(h[m].dy), over = h[m].d < PASS_CROSS && Math.abs(dy) >= 2;
        let text;
        if (over) text = dy > 0 ? `Under the ${names(T.ids)} <span>· ${dy} m above</span>` : `Over the ${names(T.ids)} <span>· ${-dy} m below</span>`;
        else if (along) text = `Alongside the ${names(T.ids)}` + (Math.abs(dy) >= 3 ? ` <span>· ${Math.abs(dy)} m ${dy > 0 ? 'above' : 'below'}</span>` : '');
        else if (h[m].d < PASS_CROSS) text = `Crossing the ${names(T.ids)}`;
        else continue;
        const dots = T.ids.map((id) => `<i style="background:${esc(net.color(id))}"></i>`).join('');
        ev.push({ s0: (along ? h[a].s : h[m].s) - PASS_LEAD, s1: (along ? h[b].s : h[m].s) + 20, who: T.ids.join('+'), html: `<p>${dots}<em>${text}</em></p>` });
      }
    }
    // the same line(s) again within 200 m (one tunnel drawn in two runs, a kink) is said once; then where what's
    // said changes, and what (two at most)
    ev.sort((p, q) => p.s0 - q.s0);
    const evs = [];
    for (const e of ev) {
      const same = evs.find((f) => f.who === e.who && e.s0 <= f.s1 + 200);
      if (same) same.s1 = Math.max(same.s1, e.s1); else evs.push(e);
    }
    this.passList = evs;
    this._passIndex();
  }
  /** Where along the path what the caption says changes (passB), and what it says from each (passH): the ghosts
   *  passed (_ghosts) first, then the lines (_passes), two at most. */
  _passIndex() {
    const P = this.path, evs = [...(this.ghostEv || []), ...(this.passList || [])];
    const B = [...new Set(evs.flatMap((e) => [Math.max(0, e.s0), Math.min(P.len, e.s1)]))].sort((p, q) => p - q);
    this.passB = B;
    this.passH = B.map((s, k) => {
      const mid = k + 1 < B.length ? (s + B[k + 1]) / 2 : Infinity;
      const on = evs.filter((e) => e.s0 <= mid && mid < e.s1).slice(0, 2);
      return on.length ? on.map((e) => e.html).join('') : null;
    });
  }

  /** The ghosts this ride passes, in this.ghostList [{ kind, s, lat, side, name, closed, … }] (by s) and the caption's
   *  ghostEv (see _passIndex):
   *  - 'station': a station of the network closed by this year (no line stops there now) that the ride's own line
   *    once served, on track the ride runs on (its dot within GHOST_ST of the ride, not at a stop of the ride).
   *    The world builds its old platforms (js/cab/station-ghost.js);
   *  - 'track': where closed track left the ride's (ghosts.js junctions, its line's or a line it took over); `pts`
   *    [[s, lat]] its first 400 m as laterals off the ride, `dir` the way it goes; `live` if trains still run on it;
   *  - 'place': one of data/ghost-videos.json's points (a closed platform, a ghost station that never opened) by
   *    the ride: told of and pointed at, not built.
   *  What's said comes from the data (the network's years, ghosts.js's sentences, the checked stories). */
  async _ghosts() {
    const D = this.D, P = this.path, net = this.net, y = this.year, X = P.X, out = [];
    let data = null;
    try { data = await fetch(GHOST_DATA).then((r) => (r.ok ? r.json() : null)); } catch { data = null; }
    // nearest point of the path in plan to (x, z), searched near index i0 (±span) or everywhere
    const near = (x, z, i0 = -1, span = 0) => {
      let best = null, bd = Infinity;
      const a = i0 < 0 ? 0 : Math.max(0, i0 - span), b = i0 < 0 ? P.n - 1 : Math.min(P.n - 1, i0 + span);
      for (let i = a; i < b; i++) {
        const ax = X[i * 3], az = X[i * 3 + 2], dx = X[i * 3 + 3] - ax, dz = X[i * 3 + 5] - az, L2 = dx * dx + dz * dz;
        const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0;
        const ex = x - (ax + dx * t), ez = z - (az + dz * t), d2 = ex * ex + ez * ez;
        if (d2 < bd) { bd = d2; const L = Math.sqrt(L2) || 1; best = { i, s: P.C[i] + (P.C[i + 1] - P.C[i]) * t, lat: (ex * dz - ez * dx) / L, d: Math.sqrt(d2) }; }
      }
      return best;
    };
    const stops = P.stationS || [], atStop = (s, r) => stops.some((x) => Math.abs(x - s) < r);
    const inPath = (q) => q && q.s > 30 && q.s < P.len - 30;
    const ridden = [...new Set(this.route.legs.map((g) => g.e?.ft?.f).filter(Boolean))];
    const rideIds = new Set(ridden.flatMap((f) => f.o.map((o) => o[0])));
    const groups = new Set(Object.keys(net.lines).map((id) => net.group(id)));
    const stopSi = new Set(this.route.stops.map((x) => x.si));
    // (track of the ride's within R of (x, z) in plan)
    const fNear = (f, x, z, R) => f.c.some((p, i) => {
      if (!i) return false;
      const [ax, az] = D.ll2xz(f.c[i - 1][0], f.c[i - 1][1]), [bx, bz] = D.ll2xz(p[0], p[1]), dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
      const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0;
      return Math.hypot(ax + dx * t - x, az + dz * t - z) <= R;
    });
    // ghost stations: closed by now, and served while it was open by a line that ran on the track the ride runs on
    // there (not a line in a tunnel of its own nearby, as the Metropolitan's Lord's is to the Jubilee's)
    net.stations.forEach((st, si) => {
      if (stopSi.has(si) || !st.o || net.stationLines(st, y, groups).length) return;
      if (!Object.keys(st.o).some((id) => rideIds.has(id))) return;
      const [x, z] = D.ll2xz(st.ll[0], st.ll[1]), q = near(x, z);
      if (!inPath(q) || q.d > GHOST_ST || atStop(q.s, 150)) return;
      const by = ridden.filter((f) => fNear(f, x, z, q.d + 40));
      const served = Object.entries(st.o).filter(([id, iv]) => iv.every(([, b]) => b !== null && b <= y)
        && by.some((f) => f.o.some(([fid, a, b]) => fid === id && iv.some(([c, d]) => a < d && (b === null || c < b)))));
      if (!served.length) return;
      const iv = served.flatMap(([, v]) => v), closed = Math.max(...iv.map((v) => v[1])), opened = Math.min(...iv.map((v) => v[0]));
      const id = served.sort((p, r) => Math.max(...r[1].map((v) => v[1])) - Math.max(...p[1].map((v) => v[1])))[0][0];
      out.push({ kind: 'station', si, s: q.s, lat: q.lat, d: q.d, name: net.stationName(st, closed - 1), closed, opened, line: id,
        color: net.color(id), lineName: net.lineName(id, closed - 1), story: data?.stations?.[st.id]?.story || null });
    });
    // closed track that left the ride's: where it left, and its first 400 m off the ride
    // (the line that last ran it must run on the track the ride's on, there: not merely in the same station)
    for (const j of this.app.ghosts?.junctions(y, groups) || []) {
      if (j.kind !== 'live' || !rideIds.has(j.line)) continue;
      const c = j.g.f.c, e = +j.id.split(':').pop(), end = e ? c[c.length - 1] : c[0];
      const [x, z] = D.ll2xz(end[0], end[1]), q = near(x, z);
      if (!inPath(q) || q.d > GHOST_J || !ridden.some((f) => f.o.some((o) => o[0] === j.line) && fNear(f, x, z, GHOST_J + 30))) continue;
      // its line, from the end it left at, as laterals off the ride (while it's still near enough to say)
      const seq = e ? [...c].reverse() : c, pts = [[q.s, q.lat]];
      let at = q.i, run = 0, px = x, pz = z;
      for (let k = 1; k < seq.length && run < 400; k++) {
        const [bx, bz] = D.ll2xz(seq[k][0], seq[k][1]), seg = Math.hypot(bx - px, bz - pz);
        for (let t = 6; t <= seg && run + t <= 400; t += 6) {
          const r = near(px + ((bx - px) * t) / seg, pz + ((bz - pz) * t) / seg, at, 500);
          if (!r || r.d > 80) { run = 400; break; }
          pts.push([r.s, r.lat]); at = r.i;
        }
        run += seg; px = bx; pz = bz;
      }
      const tip = pts[pts.length - 1], dir = tip[0] >= q.s ? 1 : -1;
      out.push({ kind: 'track', id: j.id, s: q.s, lat: tip[1], side: Math.sign(tip[1]) || 1, d: q.d, name: j.name, closed: j.closed, text: j.text,
        color: j.color, line: j.line, live: j.handover, pts: pts.length > 3 ? pts : null, dir, atStop: atStop(q.s, 150) });
    }
    // the ghost places of the films' list near the ride
    for (const p of data?.points || []) {
      const yr = /(\d{4})\D+(\d{4})/.exec(p.years || ''), never = /never/i.test(p.years || '');
      if (!never && !(yr && +yr[2] <= y)) continue;
      if (p.line && !rideIds.has(p.line)) continue;
      const [x, z] = D.ll2xz(p.lng, p.lat), q = near(x, z);
      if (!inPath(q) || q.d > GHOST_PT || atStop(q.s, 150) || out.some((g) => Math.abs(g.s - q.s) < 200 && g.kind === 'station')) continue;
      out.push({ kind: 'place', id: p.id, s: q.s, lat: q.lat, d: q.d, name: p.label, closed: never ? null : +yr[2], years: p.years, never, story: p.story || null,
        line: p.line, color: p.line ? net.color(p.line) : '#9aa0a6' });
    }
    out.sort((p, q) => p.s - q.s);
    for (const g of out) if (g.side === undefined) g.side = Math.sign(g.lat) || 1;
    this.ghostList = out;
    // what the caption says of each, from GHOST_LEAD before it until just past
    const T = (g) => {
      if (g.kind === 'station') return `Ghost station · <b>${esc(g.name)}</b> <span>· ${esc(g.lineName)}, ${g.opened}–${g.closed}</span>`;
      if (g.kind === 'track') return `Ghost track · ${esc(g.text)}`;
      return `${g.never ? 'Never opened' : 'Ghost'} · <b>${esc(g.name)}</b> <span>· ${esc(g.years)}</span>`;
    };
    this.ghostEv = out.map((g) => ({ s0: g.s - GHOST_LEAD, s1: g.s + (g.kind === 'track' ? 40 : 70), who: 'ghost:' + (g.id || g.si),
      html: `<p class="cab-gh">${GHOST_ICON}<em>${T(g)}</em></p>` + (g.story ? `<p class="cab-gh-s">${esc(g.story)}</p>` : '') }));
    this._passIndex();
  }

  /** What's being passed at this.s, in the caption (see _passes): said as it comes up, and for PASS_HOLD at least. */
  _pass() {
    const B = this.passB;
    if (!B || !this.el) return;
    let lo = 0, hi = B.length;                           // the first breakpoint past s
    while (lo < hi) { const m = (lo + hi) >> 1; if (B[m] <= this.s) lo = m + 1; else hi = m; }
    const h = (lo > 0 && this.passH[lo - 1]) || null, now = performance.now();
    if (h === (this.passHtml || null)) return;
    if (!h && now - (this.passT || 0) < PASS_HOLD) return;   // said a moment ago: let it be read
    this.passHtml = h; this.passT = now;
    if (this.capMode && this.capMode !== 'pass') this._caption(this.capI, this.capMode);
    else this._caption(null);
  }

  /** Each leg's run: accelerate, cruise, brake (journey.js's speeds; `stop` is the time lost slowing and starting). */
  _legs() {
    this.legs = [];
    for (let i = 0; i < this.route.stops.length - 1; i++) this.legs.push(this._legAt(i));
  }
  _legAt(i) {
    const st = this.route.stops;
    const k = this.kind(st[i].si, st[i + 1].si), Lg = Math.max(1, this.stopS[i + 1] - this.stopS[i]);
    const v = k.v / 3.6, a = v / Math.max(5, k.stop);
    let t1, tc, vp;
    if (Lg < (v * v) / a) { vp = Math.sqrt(Lg * a); t1 = vp / a; tc = 0; } else { vp = v; t1 = v / a; tc = (Lg - (v * v) / a) / v; }
    return { s0: this.stopS[i], L: Lg, a, vp, vmax: v, t1, tc, T: 2 * t1 + tc, dwell: k.dwell };
  }
  /** The world found station i's platform (js/cab/world.js): the train stops with its cab near the far end, not at
   *  the station's middle. Only where the train hasn't yet set off for it (the tiles usually come in well ahead). */
  _restop(i, S) {
    if (!this.stopS || !(S.stop > -Infinity)) return;
    if (this.legs && this.idx != null && (i < this.idx + 1 || (i === this.idx + 1 && this.phase === 'run'))) return;
    const lo = i > 0 ? this.stopS[i - 1] + 40 : -Infinity, hi = i + 1 < this.stopS.length ? this.pathX.stationS[i + 1] - 40 : Infinity;
    const s = Math.max(lo, Math.min(hi, S.stop));
    if (!(s > -Infinity) || Math.abs(s - this.stopS[i]) < 0.5) return;
    this.stopS[i] = s;
    if (this.legs) {
      if (i > 0) this.legs[i - 1] = this._legAt(i - 1);
      if (i < this.legs.length) this.legs[i] = this._legAt(i);
    }
    if (i === 0 && this.idx === 0 && this.phase === 'dwell' && !this.reached) this.s = s;
  }

  /** The real world round the line (on) or the 3D view's tunnels seen through, glowing (X-ray). */
  _mode(real) {
    const D = this.D, W = this.world;
    this.real = !!(real && W);
    this.path = this.real ? W.path : this.pathX;
    if (this.fits) Object.assign(this, this.real ? this.fits.real : this.fits.xray);
    if (!this.real && W && this.ringMesh) this._rings();      // the world's laid more of the line since: ring its tunnels
    for (const m of [this.ringMesh, this.platMesh, this.bedMesh]) if (m) m.visible = !this.real;
    // the 3D view's own things (ground, block, tunnels, stations, live trains) are hidden in the real world
    const keep = new Set([this.group, W?.group].filter(Boolean));
    if (this.real) {
      this.hidden ||= new Map();
      for (const o of D.world.children) if (!keep.has(o) && !this.hidden.has(o)) { this.hidden.set(o, o.visible); o.visible = false; }
      W.enter();
    } else {
      if (this.hidden) { for (const [o, v] of this.hidden) o.visible = v; this.hidden = null; }
      W?.leave();
      D.scene.fog.near = FOG[0]; D.scene.fog.far = FOG[1];
    }
    this.dir = null;
  }
  _legS(g, t) {
    if (t <= g.t1) return 0.5 * g.a * t * t;
    if (t <= g.t1 + g.tc) return 0.5 * g.a * g.t1 * g.t1 + g.vp * (t - g.t1);
    const r = Math.max(0, g.T - t);
    return g.L - 0.5 * g.a * r * r;
  }
  _legV(g, t) { return t <= g.t1 ? g.a * t : t <= g.t1 + g.tc ? g.vp : g.a * Math.max(0, g.T - t); }

  // ---------------------------------------------------------------- the train, the track, the platforms
  _fit(m) {
    const r = this.r;
    const w = m?.width ?? 2.6, h = m?.height ?? 2.9;
    // as trains3d.js: every stock at one scale (STOCK_C tunnel radii per metre), its rail placed from its cross-section
    let fit = null;
    try { fit = m && this.T?.fitStock ? this.T.fitStock(m) : null; } catch {}
    const c = fit?.c ?? this.T?.STOCK_C ?? 0.44, drop = fit?.drop ?? (c * h) / 2;
    // X-ray: the 3D view's scale (scene m per model m), the rail placed in its tunnel; the real world: true size, on
    // the real rail (js/cab/world.js AXIS_DROP below the path)
    const sc = c * r;
    const xray = { sc, H: h * sc, W: w * sc, railY: -drop * r };
    xray.eyeY = xray.railY + 0.6 * xray.H;                  // a driver's eye
    const real = { sc: 1, H: h, W: w, railY: -1.2 };
    real.eyeY = real.railY + 0.62 * h;
    this.fits = { xray, real };
    Object.assign(this, this.real && this.world ? real : xray);
  }
  _train() {
    const m = this.model, D = this.D, S = this.S;
    if (!m) return;
    this.mats = S.stockMaterials().map((src) => {
      const c = src.clone();
      if (Object.hasOwn(src, 'onBeforeCompile')) { c.onBeforeCompile = (sh, rr) => src.onBeforeCompile(sh, rr); c.customProgramCacheKey = () => 'cab-' + src.name; }
      c.clippingPlanes = D.clip;
      // in the real world the train's lit as where it is: dark in a tunnel but for its own lamps (js/cab/world.js)
      if (this.world && (c.isMeshStandardMaterial || c.isMeshLambertMaterial || c.isMeshPhongMaterial)) this.world.litTrain(c);
      return c;
    });
    const lay = S.trainLayout(m, m.info?.cars || 6);
    this.trainLenM = lay.reduce((s, c) => s + (c.part === 'cab' ? m.cabLength : m.middleLength), 0);   // model m
    this.trainLen = this.trainLenM * (this.fits?.xray.sc ?? this.sc);                                     // X-ray's m
    this.cars = lay.slice(0, 3).map((c) => {
      const mesh = new THREE.Mesh(m[c.part].geometry, this.mats);
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      return { mesh, x: c.x, L: c.part === 'cab' ? m.cabLength : m.middleLength, flip: c.flip };
    });
  }
  /** The track bed, the tunnel's rings and the platforms, for the train's size: (re)made once the model is in. */
  _build() { this._trackBed(); this._platforms(); this._rings(); }
  /** The tunnel's segment rings, every 6 m inside the tube (not in stations): its shape, and how fast you're going. */
  _rings() {
    if (this.ringMesh) { this.group.remove(this.ringMesh); this.ringMesh.geometry.dispose(); }
    const P = this.pathX, R = this.r * 0.93, w = 0.2, seg = 18, every = 6, V = THREE.Vector3;
    const half = this.platHalf || 60, st = P.stationS;
    // only where the ride is underground: out in the open there's no tunnel to ring (the world says where, else the
    // 3D view's own depths)
    const W = this.world, D = this.D, q = new V();
    const under = (s) => (W?.laid(s) ? W.envAt(s) === 'tube' || W.envAt(s) === 'box' : (P.at(s, q), D.groundAt(q.x, q.z) - q.y / D.E > 3));
    const at = [];
    for (let s = every / 2; s < P.len; s += every) if (!st.some((x) => Math.abs(s - x) < half + 4) && under(s)) at.push(s);
    const pos = new Float32Array(at.length * seg * 2 * 3), idx = new Uint32Array(at.length * seg * 6);
    const a = new V(), b = new V(), f = new V(), up = new V(), rt = new V(), Y = new V(0, 1, 0), d = new V();
    at.forEach((s, k) => {
      P.at(s + 1, a); P.at(s - 1, b);
      f.subVectors(a, b).normalize();
      up.copy(Y).addScaledVector(f, -f.y).normalize();
      rt.crossVectors(f, up);
      P.at(s, a);
      for (let j = 0; j < seg; j++) {
        const t = (j / seg) * Math.PI * 2, o = (k * seg + j) * 6;
        d.copy(up).multiplyScalar(Math.cos(t) * R).addScaledVector(rt, Math.sin(t) * R).add(a);
        pos[o] = d.x - f.x * w; pos[o + 1] = d.y - f.y * w; pos[o + 2] = d.z - f.z * w;
        pos[o + 3] = d.x + f.x * w; pos[o + 4] = d.y + f.y * w; pos[o + 5] = d.z + f.z * w;
        const v0 = (k * seg + j) * 2, v1 = (k * seg + (j + 1) % seg) * 2, q = (k * seg + j) * 6;
        idx[q] = v0; idx[q + 1] = v0 + 1; idx[q + 2] = v1; idx[q + 3] = v0 + 1; idx[q + 4] = v1 + 1; idx[q + 5] = v1;
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.ringAt = at; this.ringSeg = seg;
    const col = new THREE.Color(this.net.color(this.L)).lerp(new THREE.Color(0xffffff), 0.45);
    this.ringMat ||= new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, clippingPlanes: this.D.clip });
    this.ringMesh = new THREE.Mesh(g, this.ringMat);
    this.ringMesh.frustumCulled = false;
    this.group.add(this.ringMesh);
  }
  /** The track bed under the train, the whole way: sleepers and rails in a texture that repeats every 2.8 m. */
  _trackBed() {
    const P = this.pathX;
    if (!this.tex) {
      const cv = document.createElement('canvas');
      cv.width = 64; cv.height = 256;
      const g = cv.getContext('2d');
      g.fillStyle = '#3b3833'; g.fillRect(0, 0, 64, 256);
      for (let i = 0; i < 4; i++) { g.fillStyle = '#6b5a48'; g.fillRect(2, i * 64 + 22, 60, 20); }
      g.fillStyle = '#c9ccd1'; g.fillRect(17, 0, 4, 256); g.fillRect(43, 0, 4, 256);
      const tex = this.tex = new THREE.CanvasTexture(cv);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      this.bedMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, clippingPlanes: this.D.clip });
    }
    if (this.bedMesh) { this.group.remove(this.bedMesh); this.bed.dispose(); }
    this.bed = this._ribbon([[-BED_BEYOND, P.len + BED_BEYOND]], -1.3 * this.sc, 1.3 * this.sc, this.railY - 0.03, this.railY - 0.03, null, true);
    this.bedStep = (P.len + 2 * BED_BEYOND) / Math.max(1, this.bed.index.count / 6);   // m per piece (for its draw range)
    this.bedMesh = new THREE.Mesh(this.bed, this.bedMat);
    this.bedMesh.frustumCulled = false;
    this.group.add(this.bedMesh);
  }
  /** Platforms either side at each station on the route, a little longer than the train. */
  _platforms() {
    if (this.platMesh) { this.group.remove(this.platMesh); this.platMesh.geometry.dispose(); }
    const P = this.pathX, half = this.platHalf = Math.min(110, Math.max(45, (this.trainLen || 120) / 2 + 6));
    const spans = P.stationS.map((s) => [s - half, s + half]);   // the end stations' too: on past the path, straight
    const w0 = this.W / 2 + 0.12, w1 = w0 + 1.8, top = this.railY + 0.95 * this.sc, low = this.railY - 0.05;
    const col = (h) => new THREE.Color(h);
    const parts = [
      this._ribbon(spans, w0, w1, top, top, col('#b9b3a6')), this._ribbon(spans, -w1, -w0, top, top, col('#b9b3a6')),
      this._ribbon(spans, w0, w0 + 0.45, top + 0.004, top + 0.004, col('#e7c43a')), this._ribbon(spans, -w0 - 0.45, -w0, top + 0.004, top + 0.004, col('#e7c43a')),
      this._ribbon(spans, w0, w0, low, top, col('#5d574d')), this._ribbon(spans, -w0, -w0, top, low, col('#5d574d')),
    ];
    const n = parts.reduce((s, p) => s + p.pos.length, 0), pos = new Float32Array(n), colr = new Float32Array(n), idx = [];
    let o = 0;
    for (const p of parts) { pos.set(p.pos, o); colr.set(p.col, o); for (const i of p.idx) idx.push(i + o / 3); o += p.pos.length; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(colr, 3));
    geo.setIndex(idx);
    this.platMat ||= new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, clippingPlanes: this.D.clip });
    this.platMesh = new THREE.Mesh(geo, this.platMat);
    this.platMesh.frustumCulled = false;
    this.group.add(this.platMesh);
  }
  /** A strip along the path over the spans [[s0, s1]…], from (lateral a, height ya) to (b, yb) off the axis
   *  (lateral: + is the left). As raw arrays, or (geo) a BufferGeometry with uvs along it. */
  _ribbon(spans, a, b, ya, yb, color, geo) {
    const P = this.pathX, pos = [], col = [], uv = [], idx = [];
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    for (const [s0, s1] of spans) {
      const n = Math.max(2, Math.ceil((s1 - s0) / 3) + 1), base = pos.length / 3;
      for (let i = 0; i < n; i++) {
        const s = s0 + ((s1 - s0) * i) / (n - 1);
        P.at(s - 1.5, p); P.at(s + 1.5, q);
        let fx = q.x - p.x, fz = q.z - p.z; const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l;
        const lx = fz, lz = -fx;                              // the left, level
        P.at(s, p);
        pos.push(p.x + lx * a, p.y + ya, p.z + lz * a, p.x + lx * b, p.y + yb, p.z + lz * b);
        if (color) col.push(color.r, color.g, color.b, color.r, color.g, color.b);
        uv.push(0, s / 2.8, 1, s / 2.8);
        if (i) { const k = base + (i - 1) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      }
    }
    if (!geo) return { pos, col, idx };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }

  /** Compile everything the ride draws, now: a hidden render into one pixel, with the ride's scene, camera and
   *  clipping (so the shaders are the very ones the ride uses; compileAsync can't know the clipping state). */
  _warm() {
    const D = this.D, R = D.renderer, culled = [];
    // everything in the area, not just the train: no other line's tunnel compiles a shader when it first comes into view
    D.world.traverse((o) => { if (o.isMesh && o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
    R.setScissorTest(true); R.setScissor(0, 0, 1, 1); R.setViewport(0, 0, 1, 1);
    try { R.render(D.scene, D.cam); } finally {
      R.setScissorTest(false); R.setViewport(0, 0, D._w, D._h);
      culled.forEach((o) => { o.frustumCulled = true; });
    }
  }

  // ---------------------------------------------------------------- each frame
  _play() {
    if (this.closed || this.phase === 'end') return;
    this.paused = false;
    this.last = performance.now();
    this.sound?.pause(false);
    if (!this.raf) this.raf = requestAnimationFrame(this._loop);
    this._hudButtons();
  }
  _pause() {
    this.paused = true;
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    this.sound?.pause(true);
    this.D?.invalidate(false);
    this._hudButtons();
  }
  _loop(now) {
    this.raf = 0;
    if (this.closed || this.paused || this.phase === 'end') return;
    const real = Math.max(0, now - this.last), dt = Math.min(0.1, real / 1000);
    this.last = now;
    const f = this.stats.frames;                                    // frame intervals (ms), for measuring
    f.push(real); if (f.length > 600) f.shift();
    if (this.stats.firstFrames.length < 90) this.stats.firstFrames.push(real);
    const t0 = performance.now();
    this._advance(dt * this.speed);
    if (this.phase === 'end') return;
    this._place(dt);
    this.D.drawNow(now);
    this._hud(now);
    if (this.stats.firstJs.length < 90) this.stats.firstJs.push(performance.now() - t0);   // ms of script a frame
    this.raf = requestAnimationFrame(this._loop);
  }
  _advance(dts) {
    if (this.phase === 'dwell') {
      this.t += dts;
      this.v = 0;
      if (this.t >= this.dwellT) this._depart();
    } else if (this.phase === 'run') {
      const g = this.legs[this.idx];
      this.t += dts; this.since += dts / this.speed;                 // since: real seconds since leaving
      if (this.since > CAP_HOLD && this.capMode === 'leave') this._caption(null);
      if (this.t >= g.T) { this._arrive(this.idx + 1); return; }
      this.s = g.s0 + this._legS(g, this.t);
      this.v = this._legV(g, this.t);
      const left = g.T - this.t;                                     // braking, or the last few real seconds
      if ((left < g.t1 || left / this.speed < 6) && this.since > CAP_HOLD && this.capMode !== 'arrive') this._caption(this.idx + 1, 'arrive');
    }
    this.sound?.speed(this.phase === 'run' ? this.v / (this.legs[this.idx]?.vmax || 20) : 0);
  }
  _depart() {
    if (this.idx >= this.legs.length) return;
    this.phase = 'run'; this.t = 0; this.since = 0;
    if (this.capMode !== 'leave') this._caption(this.idx, 'leave');
  }
  _arrive(i) {
    this.idx = i; this.s = this.stopS[i]; this.v = 0; this.t = 0;
    this.reached = Math.max(this.reached, i + 1);
    this.sound?.chime();
    if (i >= this.stopS.length - 1) { this._finish(); return; }
    this.phase = 'dwell';
    this.dwellT = this.legs[i]?.dwell ?? 30;
    this._caption(i, 'at');
  }
  _finish() {
    this.phase = 'end';
    this._place(0); this.D.drawNow();
    this._caption(this.stopS.length - 1, 'end');
    this._emit(true);
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    this.sound?.speed(0);
    this.D.invalidate(false);
    this._hudButtons(); this._hud(0, true);
  }
  _next() {
    if (this.phase === 'end') return;
    this._arrive(Math.min(this.stopS.length - 1, this.idx + 1));
    if (this.paused || this.phase === 'end') { this._place(0); this.D.drawNow(); this._hud(0, true); }
  }

  /** The train on the track at this.s, and the camera in its cab (or ahead of it, looking back). */
  _place(dt) {
    // the 3D view rebuilt its tunnels under us (rare): leave the ridden one out of the new ones too
    const cm = this.carved?.meshes;
    if (cm) for (let i = 0; i < cm.length; i++) if (!cm[i].parent) { this._see(true); break; }
    const D = this.D, P = this.path, s = this.s, V = THREE.Vector3;
    const a = this._a ||= new V(), b = this._b ||= new V(), f = this._f ||= new V(), up = this._up ||= new V(), rt = this._rt ||= new V();
    const Y = new V(0, 1, 0), M = this._M ||= new THREE.Matrix4();
    if (this.cars) for (const c of this.cars) {
      const mid = s + c.x * this.sc, half = (c.L / 2) * this.sc;
      P.at(mid + half, a); P.at(mid - half, b);
      f.subVectors(a, b).normalize();
      up.copy(Y).addScaledVector(f, -f.y).normalize();
      rt.crossVectors(f, up);
      if (c.flip) { f.negate(); rt.negate(); }
      a.add(b).multiplyScalar(0.5).addScaledVector(up, this.railY);
      M.makeBasis(f.multiplyScalar(this.sc), up.multiplyScalar(this.sc), rt.multiplyScalar(this.sc)).setPosition(a);
      c.mesh.matrix.copy(M); c.mesh.matrixWorldNeedsUpdate = true;
    }
    // the camera: just ahead of the cab's front, at a driver's eye height, looking down the line
    const eye = this._eye ||= new V(), tgt = this._tgt ||= new V();
    if (this.view === 'cab') {
      P.at(s + 0.5, eye); eye.y += this.eyeY;
      P.at(s + 45, tgt); tgt.y += this.eyeY * 0.85;
    } else {
      P.at(s + 15, eye); eye.y += this.eyeY + 0.2 * this.H;
      P.at(s - 10, tgt); tgt.y += this.railY + 0.45 * this.H;
    }
    const want = tgt.sub(eye).normalize();
    if (!this.dir || dt === 0) this.dir = (this.dir || new V()).copy(want);
    else this.dir.lerp(want, 1 - Math.exp(-dt / 0.18)).normalize();
    // looking around: dragged off to the side or up and down, and back when let go
    const L = this.look;
    if (!L.drag && !this.paused && dt > 0) { const k = Math.exp(-dt / 0.35); L.yaw *= k; L.pitch *= k; }
    const d = this._d ||= new V();
    d.copy(this.dir).applyAxisAngle(Y, L.yaw);
    rt.crossVectors(d, Y).normalize();
    d.applyAxisAngle(rt, L.pitch);
    // only the rings and track bed that can be seen (the fog hides anything 700 m off)
    const lo = s - 150, hi = s + 750;
    if (this.ringMesh) {
      const A = this.ringAt, first = (x) => { let a = 0, b = A.length; while (a < b) { const m = (a + b) >> 1; if (A[m] < x) a = m + 1; else b = m; } return a; };
      const i0 = first(lo), i1 = first(hi), k = this.ringSeg * 6;
      this.ringMesh.geometry.setDrawRange(i0 * k, Math.max(0, i1 - i0) * k);
    }
    if (this.bed) {
      const n = this.bed.index.count / 6, i0 = Math.max(0, Math.floor((lo + BED_BEYOND) / this.bedStep)), i1 = Math.min(n, Math.ceil((hi + BED_BEYOND) / this.bedStep));
      this.bed.setDrawRange(i0 * 6, Math.max(0, i1 - i0) * 6);
    }
    const wp = D.world.position;
    D.cam.position.copy(eye).add(wp);
    D.controls.target.copy(eye).addScaledVector(d, 10).add(wp);
    D.cam.lookAt(D.controls.target);
    // the real world round the train: built ahead, lit for where the cab is (a jump or a still frame builds all in view)
    if (this.real && this.world) {
      for (const o of D.world.children) {
        if (!o.visible || o === this.group || o === this.world.group) continue;
        if (!this.hidden.has(o)) this.hidden.set(o, true);
        o.visible = false;                                   // something the 3D view added meanwhile
      }
      this.world.update(s, { v: this.v || 0, dt, cam: D.cam, sync: dt === 0, view: this.view });
    }
    this._gtag();
  }

  /** The tag pinned to the ghost coming up (see _ghosts): over where it is, from GHOST_LEAD ahead till just past,
   *  held to the screen's edge once it's off it. */
  _gtag() {
    const el = this.el && (this._gtagEl ||= $('.cab-gtag', this.el)), list = this.ghostList;
    if (!el) return;
    const s = this.s, g = list?.find((x) => x.s - s > -25 && x.s - s < GHOST_LEAD + 40);
    if (!g || this.phase === 'end') { if (!el.hidden) el.hidden = true; this.gtagG = null; return; }
    const D = this.D, P = this.path, V = THREE.Vector3, v = this._gv ||= new V(), a = this._ga ||= new V(), b = this._gb ||= new V();
    // where: a station's old platform (the world builds it on the left), a closed line 40 m on from where it left
    let sa = g.S ? g.S.s : g.s, lat, h = 2.2;
    if (g.kind === 'station') lat = (g.S?.side === 'R' ? -1 : 1) * ((g.S?.edge ?? 1.6) + 1.4);
    else if (g.kind === 'track' && g.pts) {
      const want = g.s + g.dir * 40, p = g.pts.reduce((m, q) => (Math.abs(q[0] - want) < Math.abs(m[0] - want) ? q : m), g.pts[0]);
      sa = p[0]; lat = Math.max(-14, Math.min(14, p[1] || g.side * 4));
    } else lat = Math.max(-10, Math.min(10, g.lat));
    P.at(sa + 2, a); P.at(sa - 2, b);
    const fx = a.x - b.x, fz = a.z - b.z, fl = Math.hypot(fx, fz) || 1;
    P.at(sa, v);
    v.x += (fz / fl) * lat; v.z += (-fx / fl) * lat; v.y += h - 1.2;
    v.add(D.world.position);
    D.cam.updateMatrixWorld();
    v.project(D.cam);
    const W = innerWidth, H = innerHeight, behind = v.z > 1;
    let x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
    if (behind) { x = W - x; y = H * 0.4; }
    if (this.gtagG !== g) {
      this.gtagG = g;
      const T = g.kind === 'station' ? ['Ghost station', g.name] : g.kind === 'track' ? ['Ghost track', g.name.replace(/^./, (c) => c.toUpperCase())]
        : [g.never ? 'Never opened' : 'Ghost', g.name];
      el.querySelector('b i').textContent = T[0];
      el.querySelector('span').textContent = T[1] + (g.closed ? ` · ${g.closed}` : '');
      el.hidden = false;
      this._gtagHW = el.offsetWidth / 2;                    // (once per ghost: kept whole on the screen however long its name)
    }
    const hw = Math.min(W / 2, (this._gtagHW || 90) + 8);
    const cx = Math.max(hw, Math.min(W - hw, x)), cy = Math.max(110, Math.min(H * 0.62, y)), off = behind || cx !== x || cy !== y;
    el.classList.toggle('off', off);
    const tf = `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px)`;
    if (el.style.transform !== tf) el.style.transform = tf;
  }

  // ---------------------------------------------------------------- the screen
  _screen() {
    const el = this.el = document.createElement('div');
    el.className = 'cab-ride';
    el.innerHTML = `<div class="cab-drag" aria-hidden="true"></div>
      <div class="cab-gtag" hidden aria-hidden="true"><b>${GHOST_ICON}<i></i></b><span></span></div>
      <div class="cab-status" role="status"><span class="cab-spin"></span><span class="cab-status-t"></span><button type="button" data-act="exit">Cancel</button></div>
      <header class="cab-top" hidden><i class="cab-dot"></i><div class="cab-title"><b></b><span></span></div></header>
      <div class="cab-meter" hidden aria-live="off"></div>
      <div class="cab-cap" hidden aria-live="polite"></div>
      <div class="cab-bar" role="toolbar" aria-label="Cab ride controls" hidden>
        <button type="button" data-act="pause" class="cab-b"></button>
        <button type="button" data-act="next" class="cab-b" title="Next station (N)" aria-label="Next station">⏭</button>
        <div class="cab-seg" role="group" aria-label="Speed">${SPEEDS.map((s) => `<button type="button" data-speed="${s}" title="${s}× time (${s})">${s}×</button>`).join('')}</div>
        <button type="button" data-act="speed" class="cab-b cab-cyc" title="Speed: tap for the next"></button>
        <button type="button" data-act="view" class="cab-b cab-w" title="Cab view or watch the train (V)"></button>
        <button type="button" data-act="real" class="cab-b cab-w" title="The real world round the line, or X-ray: the tunnels it passes, seen through (X)"></button>
        <button type="button" data-act="sound" class="cab-b" title="Sound (M)"></button>
        <button type="button" data-act="exit" class="cab-b cab-exit" title="Leave the ride (Esc)" aria-label="Leave the ride">✕</button>
      </div>`;
    $('#app').appendChild(el);
    $('#app').classList.add('cab-riding');
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.speed) this._setSpeed(+b.dataset.speed);
      else this._act(b.dataset.act);
    });
    const drag = $('.cab-drag', el);
    drag.addEventListener('pointerdown', (e) => {
      if (!this.path) return;
      drag.setPointerCapture(e.pointerId);
      this.look.drag = { x: e.clientX, y: e.clientY, yaw: this.look.yaw, pitch: this.look.pitch, id: e.pointerId };
    });
    drag.addEventListener('pointermove', (e) => {
      const g = this.look.drag;
      if (!g || g.id !== e.pointerId) return;
      const k = 2.4 / Math.max(300, el.clientHeight);
      this.look.yaw = Math.max(-Math.PI, Math.min(Math.PI, g.yaw + (e.clientX - g.x) * k));
      this.look.pitch = Math.max(-1.1, Math.min(1.1, g.pitch + (e.clientY - g.y) * k));
      if (this.paused || this.phase === 'end') { this._place(0); this.D.drawNow(); }
    });
    const up = (e) => { if (this.look.drag?.id === e.pointerId) this.look.drag = null; };
    drag.addEventListener('pointerup', up); drag.addEventListener('pointercancel', up);
    addEventListener('keydown', this._onKey, true);
    addEventListener('hashchange', this._onHash);
  }
  _status(msg) {
    const s = $('.cab-status', this.el);
    if (!s) return;
    s.hidden = !msg;
    if (msg) $('.cab-status-t', s).textContent = msg;
  }
  _onKey(e) {
    if (this.closed || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest?.('input, textarea, select')) return;
    const k = e.key, map = { ' ': 'pause', n: 'next', N: 'next', ArrowRight: 'next', Escape: 'exit', v: 'view', V: 'view', m: 'sound', M: 'sound', x: 'real', X: 'real' };
    // Space on "Ride back", "Leave" and "Cancel" presses them (elsewhere it pauses)
    if (k === ' ' && e.target.closest?.('.cab-end, .cab-status')) return;
    if (map[k]) { e.preventDefault(); e.stopPropagation(); this._act(map[k]); }
    else if (['1', '2', '4', '8'].includes(k)) { e.preventDefault(); e.stopPropagation(); this._setSpeed(+k); }
    // the app's other keys (← steps a year, / opens the search) would change things under the ride
    else if (k === 'ArrowLeft' || k === '/') { e.preventDefault(); e.stopPropagation(); }
  }
  /** A link pasted or edited mid-ride (#y=1908): the ride gives way, and the app stays as the link asked. (main.js
   *  has already taken the year from it: its listener was there first.) */
  _onHash() {
    const s = this.saved;
    if (s) Object.assign(s, { year: this.app.state.year, mode: new URLSearchParams(location.hash.slice(1)).get('m') || 'map' });
    this.exit();
  }
  _act(a) {
    if (a === 'exit') { this.exit(); return; }
    if (!this.path) return;
    if (a === 'pause') { if (this.phase === 'end') return; if (this.paused) this._play(); else this._pause(); }
    else if (a === 'next') this._next();
    else if (a === 'speed') this._setSpeed(SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length]);   // (a phone's one speed button)
    else if (a === 'view') { this.view = this.view === 'cab' ? 'watch' : 'cab'; this.dir = null; this._place(0); this.D.drawNow(); this._hudButtons(); }
    else if (a === 'real') {
      if (!this.world) return;
      this._mode(!this.real); this.hub.store.set('cab-real', this.real);
      this._place(0); this.D.drawNow(); this._hudButtons();
    }
    else if (a === 'sound') { this._sound(!this.sound); this.hub.store.set('cab-sound', !!this.sound); }
    else if (a === 'again') { const o = { line: this.L, year: this.year, route: this.route, reverse: true }; this.exit({ then: o }); }
    else if (a === 'pick') { this.exit({ pick: true }); }
  }
  _setSpeed(s) { this.speed = s; this.hub.store.set('cab-speed', s); this._hudButtons(); }
  _sound(on) {
    if (on && !this.sound) { try { this.sound = new Sound(); if (this.paused) this.sound.pause(true); } catch (e) { console.warn(e); } }
    else if (!on && this.sound) { this.sound.close(); this.sound = null; }
    this._hudButtons();
  }
  _hudStatic() {
    const net = this.net, el = this.el, st = this.route.stops, nm = (i) => net.stationName(net.stations[st[i].si], this.year);
    const top = $('.cab-top', el);
    $('.cab-dot', top).style.background = net.color(this.L);
    $('b', top).textContent = net.lineName(this.L, this.year) + ' · ' + this.year;
    const way = st[0].si === st[st.length - 1].si ? `Round the loop from ${nm(0)}` : `${nm(0)} → ${nm(st.length - 1)}`;
    // (an older or other train than any we've modelled: say so, rather than name it as what ran)
    const train = this.model?.info?.name, standIn = train && this.S?.standsIn?.(this.model.id, this.L, this.year);
    $('span', top).textContent = `${way}${train ? ` · ${standIn ? 'stand-in train: ' : ''}${train}` : ''}`;
    top.hidden = false; $('.cab-meter', el).hidden = false; $('.cab-bar', el).hidden = false;
    this._hudButtons();
  }
  _hudButtons() {
    const el = this.el;
    if (!el) return;
    const p = $('[data-act="pause"]', el);
    p.textContent = this.paused ? '▶' : '❚❚';
    p.title = this.paused ? 'Go on (Space)' : 'Pause (Space)';
    p.setAttribute('aria-label', this.paused ? 'Go on' : 'Pause');
    p.disabled = this.phase === 'end';
    $('[data-act="next"]', el).disabled = this.phase === 'end';
    el.querySelectorAll('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.speed === this.speed)));
    // a narrow phone has no room for all ten: one speed button there, and the two views named in a word (cabride.css)
    const cyc = $('[data-act="speed"]', el);
    cyc.textContent = this.speed + '×';
    cyc.setAttribute('aria-label', `Speed, ${this.speed}× time: tap for the next`);
    const two = (b, long, short) => {
      b.innerHTML = `<span class="cab-l">${long}</span><span class="cab-s" aria-hidden="true">${short}</span>`;
      b.setAttribute('aria-label', long);
    };
    two($('[data-act="view"]', el), ...(this.view === 'cab' ? ['Cab view', 'Cab'] : ['Watching the train', 'Outside']));
    const rb = $('[data-act="real"]', el);
    two(rb, ...(this.real ? ['Real world', 'Real'] : ['X-ray', 'X-ray']));
    rb.hidden = !this.world;
    rb.setAttribute('aria-pressed', String(!this.real));
    const snd = $('[data-act="sound"]', el);
    snd.textContent = this.sound ? '🔊' : '🔈';
    snd.setAttribute('aria-label', this.sound ? 'Sound on' : 'Sound off');
    snd.setAttribute('aria-pressed', String(!!this.sound));
  }
  _hud(now, force) {
    if (!force && now - (this.hudT || 0) < 200) return;
    this.hudT = now;
    const D = this.D, e = this._eye, n = this.route.stops.length;
    // standing at a station: its platforms' depth (as on the caption); on the move: the track's
    const W = this.real && this.world;
    const dep = this.phase !== 'run' ? this._info(this.idx).dep ?? 0 : W ? W.groundAt(this.s) - W.railAt(this.s) : D.groundAt(e.x, e.z) - (e.y - this.eyeY) / D.E;
    const where = dep > 3 ? `${Math.round(dep)} m below the street` : dep < -3 ? `${Math.round(-dep)} m above the street` : 'at street level';
    const left = this._timeLeft() / this.speed;
    const html = `<b>${Math.round((this.v || 0) * 3.6)}</b> km/h <i>·</i> ${where} <i>·</i> station ${Math.min(n, this.idx + 1)} of ${n}`
      + (this.phase === 'end' ? '' : ` <i>·</i> ${left < 60 ? 'under a minute' : `${Math.round(left / 60)} min`} to go`);
    const m = $('.cab-meter', this.el);
    if (m.innerHTML !== html) m.innerHTML = html;
    this._pass();
  }
  _timeLeft() {
    let t = 0;
    for (let i = this.idx; i < this.legs.length; i++) {
      const g = this.legs[i];
      if (i === this.idx) t += this.phase === 'run' ? g.T - this.t : g.T + Math.max(0, this.dwellT - this.t);
      else t += g.T + (this.legs[i - 1]?.dwell ?? 0);
    }
    return t;
  }

  /** What's known of station i of the route in the ride's year: name, depth, other lines. */
  _info(i) {
    const net = this.net, D = this.D, y = this.year, st = net.stations[this.route.stops[i].si];
    const pl = (st.pl || []).find(([id, a, b]) => id === this.L && isOpen(a, b, y));
    const [x, z] = D.ll2xz(st.ll[0], st.ll[1]);
    const g = st.g ?? D.groundAt(x, z);
    let dep = null;
    if (pl) dep = g - pl[3];
    else { const p = this.path.at(this.path.stationS[i], new THREE.Vector3()); dep = D.groundAt(p.x, p.z) - p.y / D.E; }
    this.allGroups ||= new Set(Object.values(net.lines).map((l) => l.group || 'tube'));
    const lines = net.stationLines(st, y, this.allGroups).filter((id) => id !== this.L);
    return { name: net.stationName(st, y), dep, lines };
  }
  _caption(i, mode) {
    const cap = $('.cab-cap', this.el);
    this.capMode = mode || null; this.capI = i;
    if (i == null || !mode) {
      // no station to tell of: what's being passed, if anything (see _pass)
      if (!this.passHtml) { cap.hidden = true; return; }
      this.capMode = 'pass';
      cap.innerHTML = `<div class="cab-pass">${this.passHtml}</div>`;
      cap.dataset.mode = 'pass';
      cap.hidden = false;
      return;
    }
    const n = this.route.stops.length, info = this._info(i), net = this.net, y = this.year;
    const nextI = mode === 'arrive' ? i + 1 : mode === 'leave' ? i + 1 : i + 1;
    const next = nextI < n ? net.stationName(net.stations[this.route.stops[nextI].si], y) : null;
    // (not "the end of the line" where the data stops short of where the trains ran on to)
    const more = mode === 'end' && this.route.short && net.stations[this.route.stops[i].si].n === this.route.short.end ? this.route.short.to : null;
    const kick = { from: 'Starting from', at: 'Now at', arrive: 'Arriving at', leave: 'Leaving', end: more ? `End of this ride · trains ran on to ${more}` : 'End of the line' }[mode];
    const dep = info.dep == null ? '' : info.dep > 3 ? `${Math.round(info.dep)} m down` : info.dep < -3 ? `${Math.round(-info.dep)} m up` : 'at street level';
    const chips = info.lines.map((id) => `<span class="cab-chip"><i style="background:${esc(net.color(id))}"></i>${esc(net.lineName(id, y))}</span>`).join('');
    let html = `<small>${esc(kick)}</small><h3>${esc(info.name)}${dep ? ` <span>· ${esc(dep)}</span>` : ''}</h3>`
      + (chips ? `<div class="cab-x"><span>Change for</span>${chips}</div>` : '');
    if (mode === 'end') {
      html += `<p class="cab-done">${n} stations, ${(this.path.len / 1000).toFixed(1)} km.</p>`
        + '<div class="cab-end"><button type="button" data-act="again">Ride back</button><button type="button" data-act="pick">Another ride</button><button type="button" data-act="exit">Leave</button></div>';
    } else if (mode === 'leave' || mode === 'from' || mode === 'at') {
      if (next) html += `<p class="cab-next">Next: <b>${esc(next)}</b></p>`;
    } else if (mode === 'arrive' && i === n - 1) html += '<p class="cab-next">The end of the line</p>';
    if (mode === 'leave') {
      // leaving: the next station leads
      const ni = this._info(i + 1);
      html = `<small>Next station</small><h3>${esc(ni.name)}</h3>`;
    }
    if (this.passHtml && mode !== 'end') html += `<div class="cab-pass">${this.passHtml}</div>`;
    cap.innerHTML = html;
    cap.dataset.mode = mode;
    cap.hidden = false;
  }

  _emit(finished) {
    if (this.emitted) return;
    this.emitted = true;
    this.hub.emit('cab-ride', { line: this.L, year: this.year, finished, stations: this.reached, of: this.route.stops.length });
  }

  // ---------------------------------------------------------------- leaving
  /** While riding the address stays at the year and view the ride found, not the ride's own (#y=1906&m=depth), so a
   *  reload opens where the visitor was. (Called once the ride is set up: nothing redraws the app until it ends, and
   *  then main.js writes the address again. At unload time it's too late: a reload has its address already.) */
  _address() {
    const s = this.saved;
    if (s) history.replaceState(history.state, '', `#y=${s.year}${s.mode !== 'map' ? '&m=' + s.mode : ''}`);
  }
  async exit(opts = {}) {
    if (this.closed) return;
    this.closed = true;
    if (current === this) current = null;
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    removeEventListener('keydown', this._onKey, true);
    removeEventListener('hashchange', this._onHash);
    this.sound?.close(); this.sound = null;
    if (this.path) this._emit(false);
    this.el?.remove();
    $('#app').classList.remove('cab-riding');
    const D = this.D, s = this.saved, app = this.app;
    if (this.hidden) { for (const [o, v] of this.hidden) o.visible = v; this.hidden = null; }
    if (this.world) { this.world.dispose(); this.world = null; }   // (gives back the lights, fog and sky too)
    if (D && this.depthTouched) this._see(false);
    if (this.group) {
      D.world.remove(this.group);
      this.bed?.dispose(); this.platMesh?.geometry.dispose(); this.ringMesh?.geometry.dispose(); this.tex?.dispose();
      this.bedMat?.dispose(); this.platMat?.dispose(); this.ringMat?.dispose(); this.mats?.forEach((m) => m.dispose());
      if (this.model) this.S.releaseStockModel(this.model);
      D.invalidate();
    }
    if (opts.then && D && this.depthTouched && s) {
      // straight into another ride: leave the 3D view at true size (no rebuild of the old area in between) and
      // hand on what to put back, so the last ride's exit restores the view as it was before the first
      D._glass(null);
      startRide(this.hub, { ...opts.then, inherit: s });
      return;
    }
    if (D && this.depthTouched) {
      if (s.liveShown !== undefined && D.trains3d?.group) D.trains3d.group.visible = s.liveShown;
      D._glass(null);
      D.controls.enabled = s.controls; D.controls.enableDamping = s.damping;
      D.cam.fov = s.fov; D.cam.near = s.near; D.cam.updateProjectionMatrix(); D.resize();
      D.setLabels(s.labels);
      // the year and lines as they were, then one build of the old area at its old stretch and size
      D._keepLoad = true;
      for (const g of s.groupsAdded) app.state.groups.delete(g);
      if (app.state.year !== s.year) app.setYear(s.year); else app.render();
      D._pendE = D._pendTube = null; D.world.scale.y = 1; D._tubeGrow.value = 0;
      D.E = s.E; D.tubeScale = s.tube; D.cut = { ...s.cut };
      // 'network' again if that's what it was, so the block keeps growing and shrinking with the years (depth3d _wholeFit)
      try { await D.setArea(s.whole ? 'network' : s.bbox); } catch (e) { console.error(e); D._keepLoad = false; }
      D.scene.fog.near = s.fog[0]; D.scene.fog.far = s.fog[1];
      D._anim = null;
      D.cam.position.copy(s.pos); D.controls.target.copy(s.target); D.cam.lookAt(s.target);
      D.controls.update(); D.invalidate();
    } else if (s) {
      for (const g of s.groupsAdded) app.state.groups.delete(g);
      if (app.state.year !== s.year) app.setYear(s.year); else app.render();
    }
    if (s && s.mode !== app.state.mode) await app.setMode(s.mode);
    if (opts.then) startRide(this.hub, opts.then);
    else if (opts.pick) openPicker(this.hub, { line: this.L, year: this.year });
  }
}

// ------------------------------------------------------------------------------------------------ the launcher
const routeCache = new Map();
function routesFor(net, L, year) {
  const key = L + '|' + year;
  if (!routeCache.has(key)) {
    if (routeCache.size > 60) routeCache.clear();
    let r = [];
    try { r = lineRoutes(net, L, year); } catch (e) { console.error('cab ride routes', e); }
    routeCache.set(key, r);
  }
  return routeCache.get(key);
}
/** The lines with at least two stations open in `year`, in map order. */
function linesIn(net, year) {
  const n = new Map();
  for (const st of net.stations) for (const [id, ivs] of Object.entries(st.o)) if (ivs.some(([a, b]) => isOpen(a, b, year))) n.set(id, (n.get(id) || 0) + 1);
  return Object.keys(net.lines).filter((id) => (n.get(id) || 0) >= 2).sort((a, b) => (net.order[a] ?? 99) - (net.order[b] ?? 99));
}

async function startRide(hub, { line, year, route, reverse, inherit }) {
  if (current) await current.exit();
  hub.closeSheet?.();
  let r = route;
  if (typeof r === 'number' || r == null) r = routesFor(hub.app.net, line, year)[r || 0];
  if (!r) { hub.app.toast?.('No ride on that line in ' + year, 3000); return null; }
  if (reverse) r = { ...r, legs: reverseLegs(r.legs), stops: stopsOf(r.G, reverseLegs(r.legs)), via: r.via };
  const ride = current = new Ride(hub, { line, year, route: r, inherit });
  ride.start().catch((e) => {
    console.error('cab ride:', e);
    hub.app.toast?.('Sorry, the ride could not start: ' + e.message, 5000);
    ride.exit();
  });
  return ride;
}

function openPicker(hub, pre = {}) {
  const app = hub.app, net = app.net;
  const clampY = (y) => Math.max(app.YEAR_MIN ?? 1863, Math.min(app.YEAR_MAX ?? 2026, Math.round(y)));
  const st = { year: clampY(pre.year ?? app.state.year), line: pre.line || hub.store.get('cab-line', 'victoria'), pick: 0, rev: false };
  const sheet = hub.sheet({ id: ID, title: 'Cab ride' });
  sheet.body.innerHTML = `<p class="cab-intro">Ride a line from the front of the train, through its tunnels in 3D, in the stock of the year you pick.</p>
    <label class="cab-yr"><span>Year</span><output></output><input type="range" step="1" aria-label="Year of the ride"></label>
    <div class="cab-lines" role="group" aria-label="Line"></div>
    <div class="cab-routes" role="group" aria-label="Way"></div>`;
  sheet.foot.hidden = false;
  sheet.foot.innerHTML = '<p class="cab-sum"></p><button type="button" class="cab-go">Start the ride</button>';
  const rng = $('input', sheet.body), out = $('output', sheet.body);
  rng.min = app.YEAR_MIN ?? 1863; rng.max = app.YEAR_MAX ?? 2026; rng.value = st.year;
  const draw = () => {
    out.textContent = st.year;
    const lines = linesIn(net, st.year);
    if (!lines.includes(st.line)) { st.line = lines[0]; st.pick = 0; }
    $('.cab-lines', sheet.body).innerHTML = lines.map((id) => `<button type="button" data-line="${id}" aria-pressed="${id === st.line}" style="--c:${esc(net.color(id))}"><i></i>${esc(net.lineName(id, st.year))}</button>`).join('');
    const rs = st.line ? routesFor(net, st.line, st.year) : [];
    if (st.pick >= rs.length) st.pick = 0;
    const nm = (si) => esc(net.stationName(net.stations[si], st.year));
    const ends = (r) => { const a = r.stops[0].si, b = r.stops[r.stops.length - 1].si; return st.rev ? [b, a] : [a, b]; };
    $('.cab-routes', sheet.body).innerHTML = rs.length
      ? rs.map((r, i) => { const [a, b] = ends(r); return `<button type="button" data-pick="${i}" aria-pressed="${i === st.pick}"><b>${a === b ? `Round the loop from ${nm(a)}` : `${nm(a)} → ${nm(b)}`}</b><small>${r.loop && a !== b ? 'round the loop · ' : ''}${r.via != null ? `via ${nm(r.via)} · ` : ''}${r.stops.length} stations · ${(r.len / 1000).toFixed(1)} km${r.short ? ` · these trains ran on to ${esc(r.short.to)}, beyond this map's track` : ''}</small></button>`; }).join('')
        + `<button type="button" class="cab-rev" data-rev>⇄ The other way</button>`
      : '<p class="cab-none">No track to ride on this line that year.</p>';
    const r = rs[st.pick];
    $('.cab-sum', sheet.foot).textContent = r ? `${r.stops.length} stations · ${(r.len / 1000).toFixed(1)} km` : '';
    $('.cab-go', sheet.foot).disabled = !r;
  };
  rng.addEventListener('input', () => { st.year = clampY(+rng.value); st.pick = 0; draw(); });
  sheet.body.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.line) { st.line = b.dataset.line; st.pick = 0; hub.store.set('cab-line', st.line); }
    else if (b.dataset.pick) st.pick = +b.dataset.pick;
    else if (b.hasAttribute('data-rev')) st.rev = !st.rev;
    draw();
  });
  $('.cab-go', sheet.foot).addEventListener('click', () => startRide(hub, { line: st.line, year: st.year, route: st.pick, reverse: st.rev }));
  draw();
  return sheet;
}

export default function setup(hub) {
  hub.css('css/features/cabride.css');
  hub.register({ id: ID, group: 'play', order: 14, title: 'Cab ride', icon: ICON,
    blurb: 'Ride any line from the front of the train, through its tunnels in 3D, in any year', open: () => openPicker(hub) });
  const api = {
    routes: (line, year) => routesFor(hub.app.net, line, year).map((r) => ({ stations: r.stops.map((s) => hub.app.net.stations[s.si].n), km: +(r.len / 1000).toFixed(2), via: r.via != null ? hub.app.net.stations[r.via].n : null, loop: !!r.loop })),
    start: (o) => startRide(hub, o),
    open: () => openPicker(hub),
    get ride() { return current; },
  };
  if (window.__tt) window.__tt.cab = api;
}
