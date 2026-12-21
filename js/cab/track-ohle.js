// Overhead line equipment (part of the track builder, js/cab/track.js), for the Overground and the Elizabeth line.
// In the open, every 50 m a portal: two steel masts standing OUT m outside the outermost tracks it spans and a boom
// across them. It spans ours and every track beside it that's within GAP of the next one spanned (so a four-track
// main line's portals span all four, and a yard or a far-off line beside it isn't), and every track it spans is wired:
// a drop tube and a registration arm at each portal, a contact wire (staggered ±0.2 m from portal to portal, as the
// real thing zigzags to spread the pantograph's wear) under a catenary wire, and droppers between them. Under a road
// bridge the catenary comes down to just over the contact wire, and no portal stands in it.
// The wires and droppers widen with distance in the vertex shader (track-kit.js widen), so they never get thinner
// than about a pixel: a sub-pixel wire breaks into dashes that crawl as the train moves.
// In a tunnel: a rigid overhead conductor bar on hangers.
import { Parts, widen } from './track-kit.js';
import { AXIS_DROP } from './world.js';

const MAST = 50, CONTACT = 4.75, CATENARY = 5.85, BOOM = 6.9;
const GAP = 6.2;                      // m: a track this near the next one spanned is spanned (and wired) too
const OUT = 2.9;                      // m: the masts stand this far outside the outermost tracks spanned
const R_CON = 0.0065, R_CAT = 0.0055; // m: the wires' half-sizes (≈ 13 and 11 mm)
const zig = (s) => { const t = ((s / MAST) % 2 + 2) % 2; return (t < 1 ? t : 2 - t) * 0.4 - 0.2; };

/** Bridges carrying roads over the line near [s0, s1]: [{ s, half }] (the middle, and half its width along the line).
 *  The land builder (land.js _overs) puts their soffits as low as 4.9 m over the rail: the catenary comes down to
 *  just over the contact wire under them, and no portal stands in one. */
function overbridges(w, s0, s1) {
  const out = [];
  for (const o of w.overs || []) if (o.s1 > s0 - 40 && o.s0 < s1 + 40) out.push({ s: (o.s0 + o.s1) / 2, half: Math.max(3.5, (o.s1 - o.s0) / 2) });
  if (!w.survey) return out;
  const p = w.place((s0 + s1) / 2, 0, 0), r = (s1 - s0) / 2 + 60;
  for (const f of w.survey.query('roads', p.x - r, p.z - r, p.x + r, p.z + r) || []) {
    if (f.brunnel !== 'bridge') continue;
    const a = f.xz;
    for (let i = 0; i + 3 < a.length; i += 2) {
      const A = w.toPath(a[i], a[i + 1], 80), B = w.toPath(a[i + 2], a[i + 3], 80);
      if (!A || !B || Math.sign(A.lat) === Math.sign(B.lat)) continue;
      const t = A.lat / (A.lat - B.lat), s = A.s + (B.s - A.s) * t;
      if (s < s0 - 40 || s > s1 + 40) continue;
      // its width along the line: a road's (≈ 8–10 m) over the sine of the angle it crosses at
      const sin = Math.max(0.35, Math.abs(A.lat - B.lat) / (Math.hypot(a[i + 2] - a[i], a[i + 3] - a[i + 1]) || 1));
      out.push({ s, half: 5.5 / sin });
    }
  }
  return out;
}

/** Platforms beside the line near [s0, s1]: [{ s0, s1, lo, hi }] (along the line, and the laterals they lie
 *  between): the survey's, and our stations' own (as the station builder has them where the survey hasn't: 4 m wide). */
function platformsNear(w, s0, s1) {
  const out = [];
  for (const S of w.stations) {
    if (!S || S.s1 < s0 - 10 || S.s0 > s1 + 10) continue;
    for (const sd of S.side === 'B' ? [1, -1] : [S.side === 'R' ? -1 : 1])
      out.push(sd > 0 ? { s0: S.s0, s1: S.s1, lo: S.edge, hi: S.edge + 4 } : { s0: S.s0, s1: S.s1, lo: -S.edge - 4, hi: -S.edge });
  }
  if (!w.survey) return out;
  const p = w.place((s0 + s1) / 2, 0, 0), r = (s1 - s0) / 2 + 40;
  for (const f of w.survey.query('platforms', p.x - r, p.z - r, p.x + r, p.z + r) || []) {
    let a = Infinity, b = -Infinity, lo = Infinity, hi = -Infinity, n = 0;
    for (let k = 0; k < f.xz.length; k += 2) {
      const q = w.toPath(f.xz[k], f.xz[k + 1], 40);
      if (!q) continue;
      n++; a = Math.min(a, q.s); b = Math.max(b, q.s); lo = Math.min(lo, q.lat); hi = Math.max(hi, q.lat);
    }
    if (n < 2 || b < s0 - 10 || a > s1 + 10) continue;
    if (f.line) { lo -= 1.5; hi += 1.5; }       // (a platform drawn as a line is drawn along its middle)
    if (lo < 0.5 && hi > -0.5) continue;        // (not one under our own track: a map's slip)
    out.push({ s0: a, s1: b, lo, hi });
  }
  return out;
}

/** The tracks the portals span at s: [lo, hi] (the outermost laterals) and the laterals spanned. tr: the other
 *  tracks ({ a, b, lat(s) }); ours (0) always. */
export function spanned(tr, s) {
  const ls = [];
  for (const t of tr) if (s >= t.a - 0.5 && s <= t.b + 0.5) ls.push(t.lat(s));
  ls.sort((p, q) => p - q);
  let hi = 0, lo = 0;
  for (const l of ls) if (l > hi && l - hi <= GAP) hi = l;
  for (let i = ls.length - 1; i >= 0; i--) if (ls[i] < lo && lo - ls[i] <= GAP) lo = ls[i];
  return { lo, hi, lats: [0, ...ls.filter((l) => l >= lo - 0.05 && l <= hi + 0.05 && Math.abs(l) > 1.2)] };
}

/** Add the chunk's OHLE to group g. segs: envSegs; tracks: the other tracks ({ a, b, lat, sub }); L: light(s);
 *  fr: a frameSampler over the chunk. */
export function ohle(w, g, segs, tracks, L, fr) {
  const T = w.THREE;
  const steel = w.mat('track-ohle-steel', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x6f7472, roughness: 0.6, metalness: 0.4 })));
  const wire = w.mat('track-ohle-wire2', (T) => w.lit(widen(new T.MeshStandardMaterial({ color: 0x34302c, roughness: 0.5, metalness: 0.5 }), 0.001, 'ohle-wire')));
  const S = new Parts(), W = new Parts(true);
  const o = { p: new T.Vector3(), f: new T.Vector3(), l: new T.Vector3(), u: new T.Vector3() };
  // a point at (lat, h) on the frame o (filled for s)
  const at = (lat, h) => [o.p.x + o.l.x * lat + o.u.x * h, o.p.y + o.l.y * lat + o.u.y * h, o.p.z + o.l.z * lat + o.u.z * h];
  const F = () => [o.f.x, o.f.y, o.f.z], Lv = () => [o.l.x, o.l.y, o.l.z], U = () => [o.u.x, o.u.y, o.u.z];
  const sc = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
  // the catenary's height: brought down under a road bridge (over RAMP m either side), as the real thing is
  const RAMP = 25, LOW = CONTACT + 0.1, lows = segs.some((x) => x.env === 'open' || x.env === 'bridge') ? overbridges(w, segs[0].a, segs[segs.length - 1].b) : [];
  const catH = (s) => {
    let h = CATENARY;
    for (const o of lows) { const d = Math.abs(s - o.s) - o.half; h = Math.min(h, d <= 0 ? LOW : LOW + (CATENARY - LOW) * Math.min(1, d / RAMP)); }
    return h;
  };
  // a mast that would stand on a platform, near its edge, stands back on it: 3.2 m from the edge (or at its back, if
  // it's narrower), as they do at the real stations
  const plats = segs.some((x) => x.env === 'open' || x.env === 'bridge') ? platformsNear(w, segs[0].a, segs[segs.length - 1].b) : [];
  const mastAt = (s, m) => {
    for (const P of plats) {
      if (s < P.s0 - 2 || s > P.s1 + 2 || m < P.lo - 0.3 || m > P.hi + 0.3) continue;
      m = m > 0 ? Math.max(m, Math.min(P.hi - 0.4, P.lo + 3.2)) : Math.min(m, Math.max(P.lo + 0.4, P.hi - 3.2));
    }
    return m;
  };
  for (const sg of segs) {
    const { a, b, env } = sg;
    if (env === 'tube' || env === 'box') {
      // a rigid conductor bar under the crown, hung every 10 m
      const hb = env === 'tube' ? Math.min(CONTACT, AXIS_DROP + w.tube.r - 0.45) : CONTACT;
      const P = [], Ls = [], ll = [], uu = [];
      for (let s = a, last = false; !last; s = Math.min(b, s + 4)) {
        last = s >= b; fr(s, o); P.push(at(0, hb + 0.05)); Ls.push(L(s)); ll.push(Lv()); uu.push(U());
      }
      W.line(P, Ls, ll, uu, 0.05);
      for (let n = Math.ceil(a / 10); n * 10 < b; n++) {
        fr(n * 10, o);
        S.bar(at(0, hb + 0.1), at(0, hb + 0.6), sc(F(), 0.03), sc(Lv(), 0.03), L(n * 10));
      }
      continue;
    }
    // the portals (none in a road bridge), and the tracks each spans
    const portals = [];
    for (let n = Math.ceil(a / MAST); n * MAST < b; n++) {
      const s = n * MAST;
      if (!lows.some((x) => Math.abs(s - x.s) < x.half + 4)) portals.push({ s, sp: spanned(tracks, s) });
    }
    // the tracks wired: ours, and the others the portals span (judged at each one's middle); not the Underground's.
    // One that ends here (not where the chunk or the open air does) runs on to meet another (points), or its wires
    // end at the last portal holding them up, as at a real anchor, not in mid-air where the map's track stops
    const wired = [{ a, b, lat: () => 0 }];
    for (const t of tracks) {
      if (t.b <= a || t.a >= b || t.sub === 'subway') continue;
      let x = Math.max(a, t.a), y = Math.min(b, t.b);
      const m = (x + y) / 2, sp = spanned(tracks, m), l = t.lat(m);
      if (l < sp.lo - 0.05 || l > sp.hi + 0.05) continue;
      const free = (s) => Math.abs(t.lat(s)) > 1 && !tracks.some((u) => u !== t && s >= u.a - 0.5 && s <= u.b + 0.5 && Math.abs(u.lat(s) - t.lat(s)) < 1);
      const holds = portals.filter((P) => P.s >= x && P.s <= y && P.sp.lats.some((q) => Math.abs(q - t.lat(P.s)) < 0.05));
      if (x > a + 0.5 && free(x)) { if (!holds.length) continue; x = holds[0].s; }
      if (y < b - 0.5 && free(y)) { if (!holds.length) continue; y = holds[holds.length - 1].s; }
      if (y - x >= 5) wired.push({ a: x, b: y, lat: t.lat });
    }
    // the wires, a point every 5 m (and at each portal, where the zigzag turns)
    for (const t of wired) {
      const P = [[], []], Ls = [], ll = [], uu = [];
      const pts = [t.a];
      for (let s = Math.ceil(t.a / 5 + 1e-6) * 5; s < t.b; s += 5) pts.push(s);
      // (and where the catenary's ramps down to a road bridge begin and end)
      for (const o of lows) for (const s of [o.s - o.half - RAMP, o.s - o.half, o.s + o.half, o.s + o.half + RAMP]) if (s > t.a && s < t.b) pts.push(s);
      pts.push(t.b);
      if (lows.length) pts.sort((x, y) => x - y);
      for (const s of pts) {
        fr(s, o);
        const l = t.lat(s), z = zig(s);
        P[0].push(at(l + z, CONTACT)); P[1].push(at(l + z * 0.3, catH(s))); Ls.push(L(s)); ll.push(Lv()); uu.push(U());
      }
      W.line(P[0], Ls, ll, uu, R_CON); W.line(P[1], Ls, ll, uu, R_CAT);
      // droppers from the catenary to the contact wire, every 9 m
      for (let n = Math.ceil(t.a / 9); n * 9 < t.b; n++) {
        const s = n * 9, top = catH(s);
        if (top - CONTACT < 0.25) continue;
        fr(s, o);
        const l = t.lat(s) + zig(s) * 0.65, Ls = L(s), f = F(), lv = Lv();
        W.line([at(l, CONTACT), at(l, top)], [Ls, Ls], [f, f], [lv, lv], 0.005);
      }
    }
    // the portals
    for (const { s, sp } of portals) {
      const Ls = L(s);
      fr(s, o);
      const f = F(), lv = Lv(), up = U(), ml = mastAt(s, sp.hi + OUT), mr = mastAt(s, sp.lo - OUT);
      // masts (broad-flange columns) from their footings to the boom, and the boom
      for (const m of [ml, mr]) S.bar(at(m, -2), at(m, BOOM + 0.3), sc(f, 0.13), sc(lv, 0.12), Ls);
      S.bar(at(ml + 0.15, BOOM), at(mr - 0.15, BOOM), sc(f, 0.12), sc(up, 0.17), Ls);
      // over each track: a drop tube from the boom, the catenary's support and the contact wire's registration arm
      for (const t of wired) {
        if (s < t.a - 0.5 || s > t.b + 0.5) continue;
        const l = t.lat(s), z = zig(s), d = l + z * 0.3 + (z > 0 ? -0.35 : 0.35);
        S.bar(at(d, BOOM - 0.17), at(d, CONTACT + 0.25), sc(f, 0.03), sc(lv, 0.03), Ls);
        S.bar(at(d, catH(s) + 0.03), at(l + z * 0.3, catH(s) + 0.03), sc(f, 0.025), sc(up, 0.025), Ls);
        S.bar(at(d, CONTACT + 0.3), at(l + z, CONTACT + 0.01), sc(f, 0.015), sc(up, 0.015), Ls);
      }
    }
  }
  const p = S.geometry(T), q = W.geometry(T);
  if (p) g.add(new T.Mesh(p, steel));
  if (q) g.add(new T.Mesh(q, wire));
}
