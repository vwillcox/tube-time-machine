// Station interiors in the 3D view: an illustration, at real depths.
//
// The data gives each station its ground level and, for each line, the level of its platforms (`pl`: line, from, to,
// level, in m above sea level). That is all it gives: not where the platforms lie, how long they are, or where the
// ticket hall, escalators and stairs are. So every station here is drawn by the same few rules, a sketch of a typical
// station, not of the real one:
//
// - Platforms at each line's real platform level, two to a line, one each side of its track, along the track as it
//   passes the station (the nearest stretch of the line's tunnel), PLAT_R radii long. Lines on the same shared track at
//   the same level share them; their edge strips are in the lines' colours.
// - A ticket hall at the station's dot: just under the street, or on it where every platform is shallow.
// - The way down: stairs to platforms up to STAIRS_MAX m below (or above) the street; deeper, escalators in flights of
//   at most FLIGHT_MAX m, with landings between, running alongside the platforms, and a passage over the track to the
//   far platform. A flight runs at 30° at true scale (1×); stretched, it's steeper, as everything is.
//
// It's built by Depth3D._interiors only while the "Station interiors" switch is on, for the stations in the area, as
// one mesh (one material: a colour per box), clipped by the cut like everything else.
import * as THREE from 'three';
import { isOpen } from './network.js';

export const STAIRS_MAX = 10;        // m below (or above) the street: platforms up to this far get stairs, deeper ones escalators
const FLIGHT_MAX = 15;               // m: an escalator flight rises this much at most
const NEAR = 350;                    // m: a line's track further from the station than this isn't where its platforms are
const PLAT_R = 16;                   // platforms are this many tunnel radii long (at least 120 m): about a drawn train
const HEX = { platform: '#cfc8b8', hall: '#e9e3d3', floor: '#b8b1a2', deck: '#3a3e45', step: '#8b929b', rail: '#d7dbe0', stair: '#a49e91' };

/** Boxes, each any way round (centre c, half axes a and b, half height hh along a × b), merged into one geometry with a
 *  colour for each box. */
class Boxes {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; }
  box(c, a, b, hh, col) {
    let h = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    if (h[1] < 0) { b = [-b[0], -b[1], -b[2]]; h = [-h[0], -h[1], -h[2]]; }   // a × b up: h is "up" for slabs
    const hl = Math.hypot(h[0], h[1], h[2]) || 1;
    h = [(h[0] / hl) * hh, (h[1] / hl) * hh, (h[2] / hl) * hh];
    const p = this.p;
    // a, b, h are right-handed, so each face's corners go anticlockwise seen from outside
    for (const [N, U, V] of [[a, b, h], [b, h, a], [h, a, b]]) {
      const nl = Math.hypot(N[0], N[1], N[2]) || 1;
      for (const s of [1, -1]) {
        const o = p.length / 3;
        for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          p.push(c[0] + s * N[0] + su * U[0] + sv * V[0], c[1] + s * N[1] + su * U[1] + sv * V[1], c[2] + s * N[2] + su * U[2] + sv * V[2]);
          this.n.push((s * N[0]) / nl, (s * N[1]) / nl, (s * N[2]) / nl);
          this.c.push(col[0], col[1], col[2]);
        }
        if (s > 0) this.i.push(o, o + 1, o + 2, o, o + 2, o + 3); else this.i.push(o, o + 2, o + 1, o, o + 3, o + 2);
      }
    }
  }
  /** As typed arrays, to keep (one station's, see buildInteriors' cache). */
  arrays() { return { p: new Float32Array(this.p), n: new Float32Array(this.n), c: new Float32Array(this.c), i: new Uint32Array(this.i) }; }
}

/** Stations' arrays (Boxes.arrays) merged into one geometry, or null if there are none. */
function merged(list) {
  let nv = 0, ni = 0;
  for (const a of list) { nv += a.p.length / 3; ni += a.i.length; }
  if (!ni) return null;
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), C = new Float32Array(nv * 3), I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let v = 0, k = 0;
  for (const a of list) {
    P.set(a.p, v * 3); N.set(a.n, v * 3); C.set(a.c, v * 3);
    for (let j = 0; j < a.i.length; j++) I[k + j] = a.i[j] + v;
    v += a.p.length / 3; k += a.i.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.computeBoundingSphere();
  return g;
}

/** Where line `id`'s tunnel passes nearest (x, z), and which way it runs there: { x, z, ux, uz }, or null if none is near. */
function nearTrack(D, id, x, z) {
  let best = NEAR * NEAR, out = null;
  for (const v of D.visRuns) {
    if (v.line !== id) continue;
    const bb = v.t.bb;
    if (x < bb[0] - NEAR || x > bb[3] + NEAR || z < bb[2] - NEAR || z > bb[5] + NEAR) continue;
    const P = v.t.pts;
    for (let i = 0; i + 1 < P.length; i++) {
      const ax = P[i].x, az = P[i].z, dx = P[i + 1].x - ax, dz = P[i + 1].z - az, l2 = dx * dx + dz * dz;
      if (!l2) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)), ex = ax + dx * t - x, ez = az + dz * t - z, d2 = ex * ex + ez * ez;
      if (d2 < best) { const l = Math.sqrt(l2); best = d2; out = { x: ax + dx * t, z: az + dz * t, ux: dx / l, uz: dz / l }; }
    }
  }
  return out;
}

/** The interiors of the stations in D's area open in `year` (lines in `groups`), as one BufferGeometry (null: none).
 *  `cache` (a Map the caller empties when the area, stretch or tunnel size change) keeps each station's boxes for its set
 *  of open platforms, so a year step only builds the stations whose platforms changed, and merges. */
export function buildInteriors(D, year, groups, cache = null) {
  const E = D.E, r = 1.85 * D.tubeScale, net = D.net, out = [];
  const rgb = (hex) => new THREE.Color(hex).toArray();
  const K = Object.fromEntries(Object.entries(HEX).map(([k, v]) => [k, rgb(v)]));
  const lineRGB = new Map(), lc = (id) => lineRGB.get(id) || (lineRGB.set(id, rgb(net.color(id))), lineRGB.get(id));
  const pw = 1.2 * r, pt = 0.5 * r, L = Math.max(120, PLAT_R * r), gap = 0.3 * r, ew = Math.max(6, 1.3 * r);
  const edge = 1.02 * r;                                 // the platform's track edge, from the tunnel's axis (just outside it)
  const along = (o, u, s, n, l, y) => [o.x + u[0] * s + n[0] * l, y, o.z + u[2] * s + n[2] * l];
  const mul = (v, k) => [v[0] * k, v[1] * k, v[2] * k];

  for (const [si, st] of net.stations.entries()) {
    if (!D.inArea(st.ll[0], st.ll[1])) continue;
    const pls = (st.pl || []).filter(([id, a, b]) => isOpen(a, b, year) && groups.has(net.group(id)));
    if (!pls.length) continue;
    const key = si + '|' + pls.map((p) => p[0] + p[3]).join();
    const kept = cache?.get(key);
    if (kept) { out.push(kept); continue; }
    const B = new Boxes();
    const [sx, sz] = D.ll2xz(st.ll[0], st.ll[1]);
    const g = st.g ?? D.groundAt(sx, sz);
    // each line's platforms on its track nearest the station; lines on one track at one level share them
    const plats = [];
    for (const [id, , , lvl] of pls) {
      if (plats.some((p) => p.lvl === lvl && p.ids.includes(id))) continue;
      const tr = nearTrack(D, id, sx, sz) || { x: sx, z: sz, ux: 1, uz: 0 };
      const same = plats.find((p) => Math.abs(p.lvl - lvl) < 0.3 && Math.hypot(p.x - tr.x, p.z - tr.z) < 0.5 * r && Math.abs(p.ux * tr.ux + p.uz * tr.uz) > 0.95);
      if (same) same.ids.push(id); else plats.push({ ids: [id], lvl, ...tr });
    }
    // the ticket hall: just under the street, or on it if no platform is 6 m or more below
    const shallow = plats.every((p) => g - p.lvl < 6), floor = shallow ? g : g - 4.5, ceil = shallow ? g + 3.5 : g - 0.5;
    const yH = floor * E;
    plats.sort((a, b) => Math.hypot(a.x - sx, a.z - sz) - Math.hypot(b.x - sx, b.z - sz));
    const hu = [plats[0].ux, 0, plats[0].uz], hn = [-plats[0].uz, 0, plats[0].ux];
    B.box([sx, ((floor + ceil) / 2) * E, sz], mul(hu, Math.max(18, 2.2 * r)), mul(hn, Math.max(12, 1.5 * r)), ((ceil - floor) / 2) * E, K.hall);

    for (const p of plats) {
      const u = [p.ux, 0, p.uz];
      let n = [-p.uz, 0, p.ux];
      if (n[0] * (sx - p.x) + n[2] * (sz - p.z) < 0) n = mul(n, -1);         // the near side: towards the hall
      const yA = p.lvl * E, yT = yA - 0.3 * r;                              // the tunnel's axis; the platforms' top (the trains' floor)
      // two platforms, and a strip along each one's track edge in its lines' colours
      const nseg = p.ids.length > 1 ? p.ids.length * 3 : 1;
      for (const side of [1, -1]) {
        const sn = mul(n, side);
        B.box(along(p, u, 0, sn, edge + pw / 2, yT - pt / 2), mul(u, L / 2), mul(sn, pw / 2), pt / 2, K.platform);
        for (let k = 0; k < nseg; k++) {
          B.box(along(p, u, -L / 2 + (k + 0.5) * (L / nseg), sn, edge + 0.15 * r, yT + 0.03 * r), mul(u, L / nseg / 2), mul(sn, 0.15 * r), 0.04 * r, lc(p.ids[k % p.ids.length]));
        }
      }
      // the way down from the hall: flights alongside the near platform, s along the track from its middle
      const dm = g - p.lvl, escal = dm > STAIRS_MAX, dy = yH - yT;               // dm: m below the street; dy: hall floor above the platform (world)
      const nf = escal ? Math.max(1, Math.ceil(Math.abs(dy / E) / FLIGHT_MAX)) : 1, fr = dy / nf;
      const run = Math.abs(fr / E) * Math.max(1.73, 0.7 * E);                   // 30° at true scale
      const sh = (sx - p.x) * u[0] + (sz - p.z) * u[2], sg = sh < 0 ? -1 : 1;     // run towards the hall
      // over the track to the far platform: a footbridge with stairs at each end (on the other side of the middle)
      const sb = -sg * ew, yB = yA + 1.15 * r;
      B.box(along(p, u, sb, n, 0, yB), mul(n, edge + pw), mul(u, 0.45 * r), 0.12 * r, K.floor);
      for (const side of [1, -1]) B.box(along(p, u, sb, n, side * (edge + 0.7 * pw), (yT + yB) / 2), mul(u, 0.45 * r), mul(n, 0.3 * pw), (yB - yT) / 2, K.stair);
      const col0 = edge + pw + gap + ew / 2, colAt = (j) => col0 + j * (ew + gap);
      let top = along(p, u, 0, n, edge + pw, yT);                             // where the hall's passage goes to
      if (Math.abs(dy) > 0.5 * E) {
        // the landing at the platform, from the foot of the first flight to the platform's back edge
        const w = colAt(0) + ew / 2 - edge - pw;
        B.box(along(p, u, 0, n, edge + pw + w / 2, yT - 0.15 * r), mul(u, 0.6 * ew), mul(n, w / 2), 0.15 * r, K.floor);
        for (let j = 0; j < nf; j++) {
          const s0 = sg * (j % 2 ? run : 0), s1 = sg * (j % 2 ? 0 : run), y0 = yT + j * fr, y1 = yT + (j + 1) * fr, o = colAt(j);
          const P0 = along(p, u, s0, n, o, y0), P1 = along(p, u, s1, n, o, y1);
          const a = [(P1[0] - P0[0]) / 2, (P1[1] - P0[1]) / 2, (P1[2] - P0[2]) / 2], half = mul(n, ew / 2);
          if (escal) {
            // escalators: a stepped deck (light and dark treads) between four balustrades (three escalators side by side)
            const k = Math.max(4, Math.min(14, Math.round(run / (1.2 * r))));
            for (let i = 0; i < k; i++) {
              const f = (i + 0.5) / k;
              B.box([P0[0] + 2 * a[0] * f, P0[1] + 2 * a[1] * f, P0[2] + 2 * a[2] * f], mul(a, 1 / k), half, 0.2 * r, i % 2 ? K.step : K.deck);
            }
            for (const q of [-0.5, -1 / 6, 1 / 6, 0.5]) {
              B.box([(P0[0] + P1[0]) / 2 + n[0] * ew * q, (P0[1] + P1[1]) / 2 + 0.45 * r, (P0[2] + P1[2]) / 2 + n[2] * ew * q], a, mul(n, 0.07 * r), 0.25 * r, K.rail);
            }
          } else {
            // stairs: a block for each step
            const k = Math.max(3, Math.min(12, Math.round(Math.abs(fr / E) / 0.6)));
            for (let i = 0; i < k; i++) {
              const f = (i + 0.5) / k;
              B.box([P0[0] + 2 * a[0] * f, P0[1] + 2 * a[1] * f, P0[2] + 2 * a[2] * f], [a[0] / k, 0, a[2] / k], half, Math.abs(a[1] / k), K.stair);
            }
          }
          if (j < nf - 1) {                                                   // a landing to the next flight up
            const s = sg * (j % 2 ? 0 : run);
            B.box(along(p, u, s + sg * 0.6 * ew * (j % 2 ? -1 : 1), n, (o + colAt(j + 1)) / 2, y1 - 0.15 * r), mul(u, 0.6 * ew), mul(n, ew + gap / 2), 0.15 * r, K.floor);
          }
          top = P1;
        }
      }
      // a passage at the hall's floor from the hall to the top of the way down
      const dx = top[0] - sx, dz = top[2] - sz, dl = Math.hypot(dx, dz);
      if (dl > 1) B.box([(top[0] + sx) / 2, yH - 0.15 * r, (top[2] + sz) / 2], [dx / 2, 0, dz / 2], [(-dz / dl) * ew * 0.4, 0, (dx / dl) * ew * 0.4], 0.15 * r, K.floor);
    }
    const a = B.arrays();
    cache?.set(key, a);
    out.push(a);
  }
  return merged(out);
}
