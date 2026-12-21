// The cab ride's ghost stations: what's left of a station closed long ago, as it's glimpsed from a passing train.
// js/cab/station.js builds one for each of world.stations with `ghost` (js/cab/world.js puts them there, from the
// ride's ghostList: js/features/cabride.js _ghosts). Unlit but for a few bare bulbs (world.litAt gives them
// GHOST_LIT), sooty, with no signs of today's railway:
// - deep-level: the old platform tunnel, wider than the running tunnel, its platform on one side with a brick wall
//   along the middle of it (a gap in it), the name set in the tiles of the wall behind where it's open;
// - sub-surface: the covered way widened for a platform, brick walls, a flat sooty roof on girders, the old
//   platform and the name in tiles on the wall behind;
// - surface: an old platform, overgrown and crumbling, a few posts left of its fence and lamps.
// It's what such stations have in common, not any one of them as it is now (that's for the films: Ghost View).
import { AXIS_DROP } from './world.js';
import { G, hash } from './station-tex.js';

const BULB = [1.0, 0.7, 0.4];             // a bare bulb (glows: MeshBasic, as it is)
const PW = 3.2;                           // m: an old platform's width
const GAP = 3.5;                          // m: half the gap in the deep platforms' wall

/** 0…1, the same for the same station and n whichever chunk asks (the plan's rng() isn't: it runs on). */
const rnd = (S, n) => (hash(S.name + ':' + n) % 10007) / 10007;

/** Build ghost station S's parts in [a, b] (chunk C) into kit K. B: the station builder (its colours and helpers);
 *  x: what station.js keeps to itself ({ FL, BOX, boxHole, clamp }). */
export function ghostStation(B, S, P, K, a, b, C, x) {
  if (S.kind === 'deep') deep(B, S, P, K, a, b, C, x);
  else if (S.kind === 'sub') sub(B, S, P, K, a, b, C, x);
  else surface(B, S, P, K, a, b, C);
}

/** Where the name is, along the platform: near each end and in the middle (by the station). */
function openings(S) {
  const L = S.s1 - S.s0;
  return [S.s0 + 10 + rnd(S, 1) * 3, S.s0 + L * (0.48 + rnd(S, 2) * 0.08), S.s1 - 11 - rnd(S, 3) * 3];
}

function deep(B, S, P, K, a, b, C, { FL, clamp }) {
  const w = B.w, ph = S.height, e = S.edge, r = w.tube.r, k = S.side === 'R' ? -1 : 1;
  const R = Math.max(3.6, r + 1.65), cx = 1.35 * k, hc = 1.5, top = hc + R;
  const wl = (sd, h) => cx + sd * Math.sqrt(Math.max(0, R * R - (h - hc) * (h - hc)));
  const th = (sd, h) => { const q = Math.asin(clamp((h - hc) / R, -1, 1)); return sd > 0 ? q : Math.PI - q; };
  const lit = (s) => [0, w.litAt(s)];
  // the tiles by height: black below the platform on the track side, a dark dado and a frieze on the old tiles,
  // cream above them, sootier towards the crown (colours cached, so like ones run on)
  const dark = B.col('#1f1c19'), dado = B.col('#6e352b', 0.55), soot = (y) => B.col('#a59f8f', Math.round((1 - 0.6 * clamp((y - ph - 1.6) / (top - ph - 1.6), 0, 1)) * 10) / 10 * 0.55);
  const colAt = (lat, y) => {
    const hp = y - ph, onPlat = (lat - cx) * k > 0;
    if (!onPlat && y < ph + 0.1) return dark;
    if (onPlat && hp < 0.9) return dado;
    if (hp >= 2.35 && hp < 2.6) return dado;
    return soot(y);
  };
  const cuts = [0.1, 0.9, 1.6, 2.35, 2.6, 3.2].map((v) => ph + v);
  const segs = (pts) => pts.slice(1).map((p, i) => colAt((p[0] + pts[i][0]) / 2, (p[1] + pts[i][1]) / 2));
  if (b > a) {
    // the vault: from the track side's foot over the crown to the platform's back
    const ta = th(-1, k < 0 ? ph : FL), tb = th(1, k > 0 ? ph : FL), N = 32, ts = [];
    for (let i = 0; i <= N; i++) ts.push(ta + ((tb - ta) * i) / N);
    for (const hcut of cuts) for (const sd of [-1, 1]) { const t = th(sd, hcut); if ((t - ta) * (t - tb) < -1e-6) ts.push(t); }
    for (let i = 1; i < 9; i++) { const t = th(1, ph + 1.6 + ((top - ph - 1.6) * i) / 9); if ((t - ta) * (t - tb) < -1e-6) ts.push(t); }
    ts.sort((p, q) => q - p);
    const pts = ts.filter((t, i) => !i || ts[i - 1] - t > 1e-4).map((t) => [cx + R * Math.cos(t), hc + R * Math.sin(t)]);
    const { prof, cols } = B._prof(pts, segs(pts));
    K.add('tile', w.sweep({ s0: a, s1: b, profile: prof, colors: cols, step: 4, uScale: 1.2, vScale: 1.2 }));
    // the platform: dusty, its edge stones worn; the floor on the track side
    const dust = B.fcol('#4f4a43'), cop = B.fcol('#6f6a60'), face = B.fcol('#2a2723'), flo = B.fcol('#211e1b');
    const wq = wl(k, ph) * k;
    const pp = B._prof([[wq, ph], [e + 0.3, ph], [e, ph], [e, ph - 0.12], [e + 0.12, ph - 0.16], [e + 0.12, FL], [0.9, FL]], [dust, cop, face, face, face, flo], k);
    K.add('floor', w.sweep({ s0: a, s1: b, profile: pp.prof, colors: pp.cols, step: 4, uScale: 2, vScale: 2 }));
    const fq = B._prof([[wl(-k, FL) * -k, FL], [0.9, FL]], [flo], -k);
    K.add('floor', w.sweep({ s0: a, s1: b, profile: fq.prof, colors: fq.cols, step: 4, uScale: 2, vScale: 2 }));
  }
  // the brick wall along the middle of the platform, a little back from its edge, with a gap in it (the ends open:
  // the name on the wall behind is seen from the cab coming up to them, and through the gap's far side as it passes)
  const q = e + 0.75, hw = ph + 2.6, brick = B.col('#8a7a6c', 0.5), names = openings(S), mid = names[1];
  names[1] = mid + GAP - 1.6;
  const wp = B._prof([[q + 0.23, hw], [q, hw], [q, ph]], [brick, brick], k), [p0, p1, p2, p3] = K.v;
  for (const [x0, x1] of B._gaps(S.s0 + 24, S.s1 - 22, [mid], GAP)) {
    const c0 = Math.max(a, x0), c1 = Math.min(b, x1);
    if (c1 - c0 > 0.05) K.add('brick', w.sweep({ s0: c0, s1: c1, profile: wp.prof, colors: wp.cols, step: 4, uScale: 1.8, vScale: 1.8 }));
    for (const [sE, m] of [[x0, -1], [x1, 1]]) if (C.in(sE))
      K.quad('brick', K.P(sE, k * q, ph, p0), K.P(sE, k * (q + 0.23), ph, p1), K.P(sE, k * (q + 0.23), hw, p2), K.P(sE, k * q, hw, p3), B._vec(sE, 'f', m), brick, lit(sE), [0, 0, 0.13, 1.45]);
  }
  // the name, in the tiles of the wall behind
  for (const sc of names) if (C.in(sc)) {
    K.patch('gname', 1, 3, (i, j, v) => { const h = ph + 1.25 + (0.75 * j) / 3; return K.P(sc + k * (i - 0.5) * 3.0, wl(k, h) - k * 0.04, h, v); },
      B._vec(sc, 'l', -k), [0.8, 0.8, 0.8], lit(sc), [0, 0, 1, 1]);
  }
  // a few bare bulbs left working, hung from the crown over the platform
  for (let s = S.s0 + 9, n = 0; s < S.s1 - 4; s += 16, n++) {
    if (!C.in(s) || rnd(S, 'b' + n) < 0.25) continue;
    const lat = cx + 0.9 * k, hv = hc + Math.sqrt(R * R - (lat - cx) ** 2) - 0.7;
    K.box('plain', s, -0.008, 0.008, lat - 0.008, lat + 0.008, hv, hv + 0.68, dark, lit(s));
    K.box('glow', s, -0.05, 0.05, lat - 0.05, lat + 0.05, hv - 0.12, hv, BULB, [0, 0], G.white);
  }
  // the end walls, round the running tunnel's mouths
  for (const [sE, dir] of [[S.s0 - 3, 1], [S.s1 + 3, -1]]) {
    if (!C.in(sE)) continue;
    const bot = Math.min(-1.2, AXIS_DROP - r - 0.3), t0 = th(-1, bot), t1 = th(1, bot), outer = [], hole = [];
    for (let i = 0; i <= 40; i++) { const t = t0 + ((t1 - t0) * i) / 40; outer.push([cx + R * Math.cos(t), hc + R * Math.sin(t)]); }
    for (let i = 0; i < 48; i++) { const t = (i / 48) * Math.PI * 2; hole.push([Math.cos(t) * r, AXIS_DROP + Math.sin(t) * r]); }
    K.shape('tile', sE, outer, [hole], dir, soot(top), [0, w.litAt(sE) * 0.6]);
    // the platform's end, seen through the mouth from the running tunnel
    const out = B._vec(sE, 'f', -dir), x0 = e * k, x1 = wl(k, ph);
    K.quad('floor', K.P(sE, x0, FL, p0), K.P(sE, x1, FL, p1), K.P(sE, x1, ph, p2), K.P(sE, x0, ph, p3), out, B.fcol('#2a2723'), [0, 0], [0, 0, Math.abs(x1 - x0) / 2, (ph - FL) / 2]);
  }
}

function sub(B, S, P, K, a, b, C, { FL, BOX, boxHole, clamp }) {
  const w = B.w, ph = S.height, e = S.edge, lt = (s) => [0, w.litAt(s)];
  const qL = e + PW, qR = BOX.r, hR = Math.max(ph + 4.0, BOX.t + 0.4);
  const brick = B.col('#8a7a6c', 0.45), soot = B.col('#1e1c1a'), steel = B.col('#2b2d2f'), dark = B.col('#1f1c19');
  if (b > a) {
    for (const q of [B._prof([[qL, hR], [qL, ph]], [brick], 1), B._prof([[-qR, hR], [-qR, FL]], [brick], -1)])
      K.add('brick', w.sweep({ s0: a, s1: b, profile: q.prof, colors: q.cols, step: 4, uScale: 1.8, vScale: 1.8 }));
    K.add('plain', w.sweep({ s0: a, s1: b, profile: [[qR, hR], [qL, hR]], step: 4 }), soot);
    const dust = B.fcol('#4f4a43'), cop = B.fcol('#6f6a60'), face = B.fcol('#2a2723'), flo = B.fcol('#211e1b');
    const pp = B._prof([[qL, ph], [e + 0.3, ph], [e, ph], [e, ph - 0.12], [e + 0.12, ph - 0.16], [e + 0.12, FL], [0.9, FL]], [dust, cop, face, face, face, flo]);
    K.add('floor', w.sweep({ s0: a, s1: b, profile: pp.prof, colors: pp.cols, step: 4, uScale: 2, vScale: 2 }));
    K.add('floor', w.sweep({ s0: a, s1: b, profile: [[-0.9, FL], [qR, FL]], colors: [flo, flo], step: 4, uScale: 2, vScale: 2 }));
  }
  B._caps(K, C, { sd: 1, e, W: PW, s0: S.s0 - 3, s1: S.s1 + 3 }, ph, FL, lt);
  for (let s = Math.ceil((C.s0 - S.s0) / 4) * 4 + S.s0; s < C.s1; s += 4) if (s >= S.s0 - 3 && s <= S.s1 + 3) K.box('plain', s, -0.14, 0.14, qR, qL, hR - 0.45, hR, steel, lt(s));
  for (const [sE, dir] of [[S.s0 - 3, 1], [S.s1 + 3, -1]]) if (C.in(sE)) {
    const hole = boxHole().map(([x, h]) => [clamp(x, qR + 0.15, qL - 0.15), h]);
    K.shape('brick', sE, [[qR, BOX.b - 0.3], [qL, BOX.b - 0.3], [qL, hR], [qR, hR]], [hole], dir, brick, lt(sE), 1.8);
  }
  for (const sc of openings(S)) if (C.in(sc))
    K.patch('gname', 1, 3, (i, j, v) => K.P(sc + (i - 0.5) * 3.0, qL - 0.03, ph + 1.3 + (0.75 * j) / 3, v), B._vec(sc, 'l', -1), [0.8, 0.8, 0.8], lt(sc), [0, 0, 1, 1]);
  for (let s = S.s0 + 9, n = 0; s < S.s1 - 4; s += 16, n++) {
    if (!C.in(s) || rnd(S, 'b' + n) < 0.25) continue;
    const lat = e + 1.3, hv = hR - 1.2;
    K.box('plain', s, -0.008, 0.008, lat - 0.008, lat + 0.008, hv, hR - 0.45, dark, lt(s));
    K.box('glow', s, -0.05, 0.05, lat - 0.05, lat + 0.05, hv - 0.12, hv, BULB, [0, 0], G.white);
  }
}

function surface(B, S, P, K, a, b, C) {
  // (lit as where it is: an end may be under a bridge or in the covered way's mouth)
  const w = B.w, ph = S.height, e = S.edge, k = S.side === 'R' ? -1 : 1, y = (q) => q * k, day = (s) => w.lightAt(s);
  const pa = Math.max(a, S.s0), pb = Math.min(b, S.s1);
  const moss = B.fcol('#4d5638'), cop = B.fcol('#6c695e'), face = B.fcol('#3a3731');
  if (pb > pa) {
    const pp = B._prof([[e + PW, -2.2], [e + PW, ph], [e + 0.35, ph], [e, ph - 0.05], [e, ph - 0.14], [e + 0.1, ph - 0.2], [e + 0.1, -2.2]], [face, moss, cop, face, face, face], k);
    K.add('floor', w.sweep({ s0: pa, s1: pb, profile: pp.prof, colors: pp.cols, step: 4, uScale: 2, vScale: 2, light: day }));
  }
  // its ends: the slab broken off
  const [p0, p1, p2, p3] = K.v;
  for (const [sE, m] of [[S.s0, -1], [S.s1, 1]]) if (C.in(sE))
    K.quad('floor', K.P(sE, y(e), ph, p0), K.P(sE, y(e + PW), ph, p1), K.P(sE, y(e + PW), -2.2, p2), K.P(sE, y(e), -2.2, p3), B._vec(sE, 'f', m), face, day(sE), [0, 0, PW / 2, (ph + 2.2) / 2]);
  // weeds on it, the posts of its fence and its lamps (the lamps long gone)
  const green = B.col('#3c4a2a'), weed = B.col('#56663a'), post = B.col('#2a2a28');
  // (a tuft: two thin crossed blades of green, each seen from both sides)
  for (let n = Math.max(0, Math.ceil((a - S.s0) / 0.7)); S.s0 + n * 0.7 < Math.min(b, S.s1 - 0.5); n++) {
    const r = rnd(S, 'w' + n), s = S.s0 + n * 0.7 + r * 0.5;
    if (r > 0.7 || s < a || s >= b) continue;
    const q = e + 0.35 + ((r * 7.3) % 1) * (PW - 0.5), h = 0.2 + ((r * 3.1) % 1) * 0.45, d = 0.18 + r * 0.25, col = r < 0.35 ? green : weed;
    for (const [ds, dq] of [[d, d], [d, -d]]) for (const m of [1, -1]) {
      const A = K.P(s - ds * m, y(q - dq * m), ph, p0), Bq = K.P(s + ds * m, y(q + dq * m), ph, p1), Cq = K.P(s + ds * m * 0.6, y(q + dq * m * 0.6), ph + h, p2), Dq = K.P(s - ds * m * 0.6, y(q - dq * m * 0.6), ph + h, p3);
      K.quad('plain', A, Bq, Cq, Dq, null, col, day(s));
    }
  }
  for (let s = S.s0 + 2, n = 0; s < S.s1 - 1; s += 2.6, n++) if (C.in(s) && rnd(S, 'p' + n) > 0.3) K.box('plain', s, -0.04, 0.04, y(e + PW - 0.1) - 0.04, y(e + PW - 0.1) + 0.04, ph, ph + 1.1, post, day(s));
  for (let s = S.s0 + 8; s < S.s1 - 4; s += 15) if (C.in(s)) K.box('plain', s, -0.06, 0.06, y(e + PW - 0.6) - 0.06, y(e + PW - 0.6) + 0.06, ph, ph + 3.1, post, day(s));
}
