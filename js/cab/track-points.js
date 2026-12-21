// Points and crossings (part of the track builder, js/cab/track.js). Where two tracks meet (a turnout, a crossover's
// end) both tracks' rails run in to the switch toe, and track.js lays long timbers under them instead of two
// overlapping sets of sleepers. Here:
//  - switches(): where one track ends on another and they part from there (a switch toe). The two rails that run
//    between the others from the toe (the switch blades) are left out of track.js's rails for LB m, and drawn here:
//    tapered to a point at the toe, one closed against the rail beside it (its stock rail), the other open by the
//    throw, set for the ride's own route (either, for two other tracks);
//  - for each pair of tracks in a chunk, wherever a rail of one crosses a rail of the other (the crossing, or frog):
//    the wing rails flanking its nose, and a check rail on the far rail of each track, opposite it (it guides the
//    wheels past the gap in the crossing). Two tracks crossing at a small angle (a diamond) get them at each of their
//    four rail crossings;
//  - at each toe: the blades' stretcher bars and a point machine beside the track.
import { multiSweep, hash } from './track-kit.js';

const RC = 0.7535;                    // the rails' head centres from the track's centre
const HW = 0.0355;                    // m: a rail head's half width
const FLANGE = 0.048;                 // m: a check rail's gap from its running rail
export const LB = 8;                  // m: a switch blade, toe to heel
const THROW = 0.11;                   // m: an open blade's gap from its stock rail at the toe (none at the heel)
const TIP = 0.008, TAPER = 3;         // m: a blade's head half width at its tip, widening to a rail's over TAPER m
// a check or wing rail: a plain rail section
const CHK = [[0.03, 0.012], [-0.03, 0.012], [-0.03, -0.15], [0.03, -0.15]];
const STEEL = [0.5, 0.5, 0.5], DULL = [0.27, 0.2, 0.15], CHK_COL = [STEEL, STEEL, DULL, DULL];

/** The switches between the tracks ts ([{ a, b, lat(s) }], ours: true on ours) with a toe in [lo, hi): wherever a
 *  track ends right on another (at a node of both, in OpenStreetMap; track.js puts a track's end that meets ours
 *  on it) and they part from there, by over a metre, never crossing back. [{ A, B, s, sg, dir,
 *  forB }]: the toe at s, B on the sg side of A past it, dir the way along the line they part, set for B (else A).
 *  Each of the two tracks gets its blade in its blades ([[x, y, side]]: where, and which of its running rails). */
export function switches(ts, lo, hi) {
  const out = [];
  for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
    const A = ts[i], B = ts[j];
    for (const X of [A, B]) {
      if (X.ours) continue;           // (ours only ends where the chunk or the open air does)
      const Y = X === A ? B : A;
      for (const [E, dir] of [[X.a, 1], [X.b, -1]]) {
        if (E < lo || E >= hi || E < Y.a - 0.5 || E > Y.b + 0.5 || Math.abs(B.lat(E) - A.lat(E)) > 0.05) continue;
        const end = dir > 0 ? Math.min(A.b, B.b, E + 60) : Math.max(A.a, B.a, E - 60);
        let sg = 0, far = 0;
        for (let s = E + dir; far <= 1 && (dir > 0 ? s <= end : s >= end); s += dir) {
          const d = B.lat(s) - A.lat(s);
          if (!sg && Math.abs(d) > 0.1) sg = Math.sign(d);
          if (sg && d * sg < -0.1) { sg = 0; break; }
          far = Math.max(far, Math.abs(d));
        }
        if (far <= 1 || !sg || out.some((t) => Math.abs(t.s - E) < 4 && Math.abs(t.A.lat(t.s) - A.lat(E)) < 1.5)) continue;
        out.push({ A, B, s: E, sg, dir, forB: B.ours ? true : A.ours ? false : hash(E * 0.37) < 0.5 });
        // the blades: A's rail on B's side, B's on A's
        const x = Math.min(E, E + dir * LB), y = Math.max(E, E + dir * LB);
        (A.blades ||= []).push([x, y, sg]);
        (B.blades ||= []).push([x, y, -sg]);
      }
    }
  }
  return out;
}

/** Add the points between the tracks ts ([{ a, b, lat(s), dh }], ours among them) in [s0, s1): check and wing rails
 *  into rails (geometries for the rail material), machines and bars into parts (track-kit Parts, a steel material);
 *  and, for the switches sw (from switches()), their blades, in the section prof(track) → [profile, colours]. */
export function points(w, ts, s0, s1, rails, parts, L, fr, sw = [], prof = null) {
  const T = w.THREE, o = { p: new T.Vector3(), f: new T.Vector3(), l: new T.Vector3(), u: new T.Vector3() };
  const rail = (A, s, lat0, lat1, off, dh) => {
    // a short rail along track A from s + lat0 … s + lat1 (m along), off m from A's centre
    const a = Math.max(A.a, s + lat0), b = Math.min(A.b, s + lat1);
    if (b - a < 0.3) return;
    rails.push(multiSweep(w, { s0: a, s1: b, step: 1.5, light: L, fr, axis: true, shift: (x) => ({ lat: A.lat(x) + off, h: dh }),
      loops: [{ closed: true, colors: CHK_COL, profile: CHK }] }));
  };
  const at = (lat, h) => [o.p.x + o.l.x * lat + o.u.x * h, o.p.y + o.l.y * lat + o.u.y * h, o.p.z + o.l.z * lat + o.u.z * h];
  const sc = (v, k) => [v.x * k, v.y * k, v.z * k];
  for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
    const A = ts[i], B = ts[j], a = Math.max(A.a, B.a, s0 - 2), b = Math.min(A.b, B.b, s1 + 2);
    if (b - a < 2) continue;
    // their centres' separation along the overlap, every metre
    const n = Math.ceil(b - a), d = [];
    for (let k = 0; k <= n; k++) { const s = a + ((b - a) * k) / n; d.push([s, B.lat(s) - A.lat(s)]); }
    if (Math.min(...d.map((x) => Math.abs(x[1]))) > 2 * RC + 0.3) continue;
    for (let k = 0; k < n; k++) {
      const [sa, da] = d[k], [sb, db] = d[k + 1];
      // a rail crossing: the separation passes ±2·RC (B's near rail over A's near rail), at an angle (not alongside)
      for (const tgt of [2 * RC, -2 * RC]) {
        if ((da - tgt) * (db - tgt) > 0 || da === db || Math.abs(db - da) / (sb - sa) < 0.012) continue;
        const s = sa + ((tgt - da) / (db - da)) * (sb - sa);
        if (s < s0 || s >= s1) continue;
        const sg = Math.sign(tgt), dir = Math.sign(Math.abs(db) - Math.abs(da));   // B leaves A (+1) or joins it (−1) as s grows
        const dh = Math.max(A.dh || 0, B.dh || 0);
        // check rails on the far rails, opposite the crossing; wing rails flanking its nose
        rail(A, s, -3, 3, -sg * (RC - FLANGE), (A.dh || 0));
        rail(B, s, -3, 3, sg * (RC - FLANGE), (B.dh || 0));
        // the wing rails: each crossing rail carries on a little past the nose, just outside the other
        rail(A, s, dir > 0 ? -2.2 : -0.3, dir > 0 ? 0.3 : 2.2, sg * (RC + FLANGE), dh);
        rail(B, s, dir > 0 ? -2.2 : -0.3, dir > 0 ? 0.3 : 2.2, -sg * (RC + FLANGE), dh);
      }
    }
  }
  for (const { A, B, s: sa, sg, dir, forB } of sw) {
    // the blades, from the toe to the heel: each a running rail of its track (side k), against the other track's rail
    // there (its stock rail) at the toe, its head planed to a point; the open one THROW further in, closing to the heel
    for (const [X, Y, k, open] of [[A, B, sg, forB], [B, A, -sg, !forB]]) {
      const p = Math.max(s0, X.a, Math.min(sa, sa + dir * LB)), q = Math.min(s1, X.b, Math.max(sa, sa + dir * LB));
      if (q - p < 0.05 || !prof) continue;
      const [P, C] = prof(X), dh = X.ours ? 0 : ts.find((t) => t.lat === X.lat)?.dh || 0;
      const hw = (s) => Math.min(HW, TIP + ((HW - TIP) * Math.abs(s - sa)) / TAPER);
      rails.push(multiSweep(w, { s0: p, s1: q, step: 0.5, light: L, fr, axis: true, loops: [{ closed: true, colors: C, profile: P }],
        width: (s) => hw(s) / HW, shift: (s) => {
          // (its field side no nearer the stock rail's middle than the two heads' half widths; the stock rail's off by
          // off from where the blade's own route would have it)
          const off = Math.max(0, k * (Y.lat(s) - X.lat(s))), x = Math.abs(s - sa);
          const inn = Math.max(0, HW + hw(s) - off) + (open ? THROW * Math.max(0, 1 - x / LB) : 0);
          return { lat: X.lat(s) + k * (RC - inn), h: dh };
        } }));
    }
    if (sa < s0 || sa >= s1) continue;
    // two stretcher bars across the blades, and the drive rod out to a point machine on the far side from B
    const Ls = L(sa);
    for (const x of [0.6, 2.2]) {
      const s = sa + dir * x, c = A.lat(s);
      fr(s, o);
      parts.bar(at(c + RC + 0.05, -0.1), at(c - RC - 0.05, -0.1), sc(o.f, 0.03), sc(o.u, 0.02), Ls);
    }
    const s = sa + dir * 0.6, c = A.lat(s), m = c - sg * 1.85;
    fr(s, o);
    parts.bar(at(c - sg * RC, -0.12), at(m, -0.12), sc(o.f, 0.025), sc(o.u, 0.025), Ls);
    // (a point machine's about 1.1 m by 0.3, on the timbers' ends)
    parts.bar(at(m - sg * 0.15, -0.2), at(m - sg * 0.15, 0.08), sc(o.f, 0.55), sc(o.l, 0.15), Ls);
  }
}
