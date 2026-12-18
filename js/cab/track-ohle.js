// Overhead line equipment (part of the track builder, js/cab/track.js), for the Overground and the Elizabeth line:
// in the open, a portal of two steel masts and a boom across both tracks every 50 m, a contact wire (staggered
// ±0.2 m from mast to mast, as the real thing zigzags to spread the pantograph's wear) under a catenary wire with
// droppers; in a tunnel, a rigid overhead conductor bar on hangers.
import { merge, lightAll } from './track-kit.js';
import { AXIS_DROP } from './world.js';

const MAST = 50, CONTACT = 4.75, CATENARY = 5.85, BOOM = 6.9;
const zig = (s) => { const t = ((s / MAST) % 2 + 2) % 2; return (t < 1 ? t : 2 - t) * 0.4 - 0.2; };

/** Add the chunk's OHLE to group g. segs: envSegs; tracks: the other tracks ({ a, b, lat, mine }); L: light(s). */
export function ohle(w, g, segs, tracks, L) {
  const T = w.THREE;
  const steel = w.mat('track-ohle-steel', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x6f7472, roughness: 0.6, metalness: 0.4 })));
  const wire = w.mat('track-ohle-wire', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x3b3631, roughness: 0.5, metalness: 0.5 })));
  const parts = [], wires = [];
  const line = (a, b, h, lat, r = 0.012) => wires.push(w.sweep({ s0: a, s1: b, step: 5, closed: true, light: L, shift: (s) => ({ lat: (lat ? lat(s) : 0) + zig(s) * (h === CONTACT ? 1 : 0.3), h: 0 }),
    profile: [[r, h + r], [-r, h + r], [-r, h - r], [r, h - r]] }));
  for (const sg of segs) {
    const { a, b, env } = sg;
    if (env === 'tube' || env === 'box') {
      // a rigid conductor bar under the crown, hung every 10 m
      const hb = env === 'tube' ? Math.min(CONTACT, AXIS_DROP + w.tube.r - 0.45) : CONTACT;
      wires.push(w.sweep({ s0: a, s1: b, step: 4, closed: true, light: L, profile: [[0.05, hb + 0.11], [-0.05, hb + 0.11], [-0.03, hb], [0.03, hb]] }));
      for (let n = Math.ceil(a / 10); n * 10 < b; n++) {
        const m = w.matrixAt(n * 10, 0, hb + 0.11, new T.Matrix4());
        const x = new T.BoxGeometry(0.06, 0.5, 0.06); x.translate(0, 0.25, 0); x.applyMatrix4(m); parts.push(lightAll(T, x, L(n * 10)));
      }
      continue;
    }
    const mine = tracks.filter((t) => t.mine && t.b > a && t.a < b);
    line(a, b, CONTACT); line(a, b, CATENARY);
    for (const t of mine) { line(Math.max(a, t.a), Math.min(b, t.b), CONTACT, t.lat); line(Math.max(a, t.a), Math.min(b, t.b), CATENARY, t.lat); }
    // droppers from the catenary to the contact wire, every 9 m
    for (let n = Math.ceil(a / 9); n * 9 < b; n++) {
      const s = n * 9;
      for (const lat of [0, ...mine.filter((t) => s >= t.a && s <= t.b).map((t) => t.lat(s))]) {
        const m = w.matrixAt(s, lat + zig(s) * 0.65, CONTACT, new T.Matrix4());
        const x = new T.BoxGeometry(0.01, CATENARY - CONTACT, 0.01); x.translate(0, (CATENARY - CONTACT) / 2, 0); x.applyMatrix4(m); parts.push(lightAll(T, x, L(s)));
      }
    }
    // the portals
    for (let n = Math.ceil(a / MAST); n * MAST < b; n++) {
      const s = n * MAST, Ls = L(s), right = mine.find((t) => s >= t.a && s <= t.b);
      const lr = (right ? right.lat(s) : 0) - 3.1, ll = 3.3;
      const m = w.matrixAt(s, 0, 0, new T.Matrix4());
      const box = (sx, sy, sz, x, y, z) => { const q = new T.BoxGeometry(sx, sy, sz); q.translate(x, y, z); q.applyMatrix4(m); parts.push(lightAll(T, q, Ls)); };
      box(0.25, BOOM + 0.9, 0.25, 0, (BOOM + 0.9) / 2 - 0.9, -ll);
      box(0.25, BOOM + 0.9, 0.25, 0, (BOOM + 0.9) / 2 - 0.9, -lr);
      box(0.2, 0.3, ll - lr + 0.3, 0, BOOM, -(ll + lr) / 2);
      // a drop tube to each wire's registration arm
      for (const lat of [0, ...(right ? [right.lat(s)] : [])]) box(0.05, BOOM - CONTACT, 0.05, 0, (BOOM + CONTACT) / 2, -(lat + zig(s)));
    }
  }
  const p = merge(T, parts), q = merge(T, wires);
  if (p) g.add(new T.Mesh(p, steel));
  if (q) g.add(new T.Mesh(q, wire));
}
