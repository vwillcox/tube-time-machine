// The cab ride's stations: the Elizabeth line's tunnel stations (part of js/cab/station.js, for world.L 'elizabeth' or
// 'tflrail' and kind 'deep' or 'sub'), built to look like the real ones from the cab and from the platform:
// - the mined stations (Bond Street, Tottenham Court Road, Farringdon, Liverpool Street, Whitechapel): a big
//   horseshoe platform tunnel (about 12 m across), lined on the platform side with pale grey GFRC panels
//   (glass-fibre-reinforced concrete, fluted round the vault) and in dark sprayed concrete on the track side, with
//   cross-passages through the back wall to the concourse, benches and plain name panels;
// - the box stations with an island platform (Paddington, Canary Wharf, Woolwich): a flat GFRC ceiling over a wide
//   island with platform screens on both faces, a row of columns down the middle (bronze-clad at Woolwich), the other
//   track beyond the far screens;
// - both: full-height platform screens along the platform's edge: glass in dark frames, a door every 7.55 m (a Class
//   345's door pitch, lined up with where the train stops) with car numbers and stickers; a dark header on the track
//   side; on the platform side a door-head light strip and the 1.1 m luminous band (the platform's light, thrown up
//   into the vault) with next-train displays in it; from the screens' top a soffit (the over-track exhaust duct)
//   across the track; the end walls round the running tunnel's mouth 3 m past the platform's ends, where the
//   platform's own end wall stands back from the mouth.
// What it's based on: TfL's Elizabeth line design idiom (GFRC cladding, platform screens as the "departures wall"),
// CIBSE Journal on the line's lighting (a luminous band 1.1 m high, in 1.5 m modules, on the screens, lighting the
// vault), Crossrail Learning Legacy (mined platform tunnels, horseshoes of about 12 m equivalent diameter, joined by
// cross-passages to a central concourse), Weston Williamson on Paddington (an island between the two tracks), and
// driver's-eye footage (going east at Liverpool Street the screens are on the right: the platforms are between the
// tracks).
import { AXIS_DROP } from './world.js';
import { BOX as TB } from './tunnel.js';
import { A, G, hash, rng } from './station-tex.js';

const FL = -0.32;                          // m: the track bed beside the rails (as station.js)
const DOOR_H = 2.35, TRANSOM = 2.55, TOP = 3.6;   // m above the platform: the glazing's top, the band's foot, the screens' top
const Q0 = 0.06, Q1 = 0.26;                // m past the platform's edge: the screens' track face and platform face
const PITCH = 7.55, HD = 1.05;             // m: a car's door pitch; half a door's opening
const XW = 1.9, XH = 3.3, XD = 4.5;        // m: a cross-passage's half width, height and depth
const PANEL = 1.9;                         // m: the widest fixed glass panel
const ISLAND = /^(Paddington|Canary Wharf|Woolwich)\b/;   // box stations, an island platform between the tracks
const IW = 9.5, CEIL = 5.4, WALL = 3.5;    // m: an island's width, its ceiling over the platform; our track's wall there
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** The Elizabeth line? (Its tunnel stations are built here.) */
export const isLiz = (w) => w.L === 'elizabeth' || w.L === 'tflrail';

/** A station's shape, decided once: the section, which side the platform's on, the doors, passages and columns. */
function shape(st, S, P) {
  if (P.liz) return P.liz;
  // Unsurveyed, the world puts the platform on the left; the line's tunnel stations have theirs between the tracks
  // (mined stations: platform tunnels either side of a central concourse; Paddington, Canary Wharf, Woolwich: islands).
  const side = S.surveyed ? S.side : 'R';
  // the screens stand close to the train's side (a Class 345 is 2.78 m wide), whatever the survey's edge says
  const both = side === 'B', k = side === 'R' ? -1 : 1, ph = S.height, e = clamp(S.edge, 1.45, 1.7);
  const R = both ? 6.8 : 6.0, cx = both ? 0 : 2.0 * k, hc = both ? 1.4 : 2.0;
  const Z = { side, both, k, ph, e, R, cx, hc, hS: ph + TOP, hs: ph + XH };
  // Heathrow's stations (built for the Heathrow Express in the 1990s) have no platform screens: a plain box over an
  // island, its ceiling over the tracks too
  Z.open = /^Heathrow/.test(S.name || '');
  Z.island = !both && (Z.open || ISLAND.test(S.name || ''));
  if (Z.island) { Z.qFar = e + IW; Z.qW = Z.qFar + e + 2.2; Z.qT = -WALL; Z.hC = ph + CEIL; Z.hT = Z.open ? Z.hC : Z.hS; }
  Z.plat = { 1: both || k === 1, '-1': both || k === -1 };
  Z.sides = [-1, 1].filter((sd) => Z.plat[sd]);
  Z.wl = (sd, h) => cx + sd * Math.sqrt(Math.max(0, R * R - (h - hc) ** 2));
  Z.roof = (lat) => hc + Math.sqrt(Math.max(0, R * R - (lat - cx) ** 2));
  Z.tAt = (sd, h) => { const q = Math.asin(clamp((h - hc) / R, -1, 1)); return sd > 0 ? q : Math.PI - q; };
  Z.tLat = (lat) => Math.acos(clamp((lat - cx) / R, -1, 1));
  /** The tunnel's section from angle t0 down to t1 (t falling: it faces in). */
  Z.arc = (t0, t1) => {
    const n = Math.max(2, Math.ceil(Math.abs(t0 - t1) / 0.09)), out = [];
    for (let i = 0; i <= n; i++) { const t = t0 + ((t1 - t0) * i) / n; out.push([cx + R * Math.cos(t), hc + R * Math.sin(t)]); }
    return out;
  };
  // the doors: back from where the cab stops, one per 7.55 m; the posts between them, at most PANEL apart
  const L = S.s1 - S.s0, doors = [];
  for (let s = S.stop - 3.6, j = 0; s - HD > S.s0 + 0.6; s -= PITCH, j++) doors.unshift({ s, car: Math.floor(j / 3) + 1 });
  const posts = [], edges = [S.s0, ...doors.flatMap((d) => [d.s - HD, d.s + HD]), S.s1];
  for (let i = 0; i < edges.length; i += 2) {
    const x0 = edges[i], x1 = edges[i + 1], n = Math.max(1, Math.ceil((x1 - x0) / PANEL));
    for (let j = 0; j <= n; j++) posts.push({ s: x0 + ((x1 - x0) * j) / n, door: (j === 0 && i > 0) || (j === n && i < edges.length - 2) });
  }
  Z.doors = doors; Z.posts = posts;
  // cross-passages to the concourse, every 45 m or so; an island's columns; next-train displays on the screens
  const r = rng(hash(S.name || String(S.i)) ^ 0x5a17), nx = Math.max(1, Math.round(L / 45));
  Z.xp = []; for (let i = 0; i < nx && !Z.island; i++) Z.xp.push(S.s0 + (L * (i + 0.5)) / nx + (r() - 0.5) * 6);
  Z.cols = []; if (Z.island) for (let s = S.s0 + 9; s < S.s1 - 6; s += 12) Z.cols.push(s);
  Z.bronze = /^Woolwich/.test(S.name || '');
  Z.pis = [S.s0 + L * 0.3, S.s0 + L * 0.62, S.stop - 14].filter((s) => s > S.s0 + 4 && s < S.s1 - 4);
  return (P.liz = Z);
}

/** Build what of station S lies in [a, b] (this chunk: C) into the kit K. st: the Station builder. */
export function lizStation(st, S, P, K, a, b, C) {
  const w = st.w, Z = shape(st, S, P), lit = (s) => w.litAt(s);
  const c = {
    st, S, Z, K, a, b, C, w, lit, Ls: (m) => (s) => [w.openAt(s), lit(s) * m],
    pa: Math.max(a, S.s0), pb: Math.min(b, S.s1),                                                  // the platform's part
    ends: [[a, Math.min(b, S.s0)], [Math.max(a, S.s1), b]].filter(([x, y]) => y - x > 0.01),      // the 3 m past its ends
    conc: st.col('#7d7b77'), soff: st.col('#3a3b3d'), dark: st.col('#24262a'), frame: st.col('#383b40'), steel: st.col('#80858b'), white: [1, 1, 1],
  };
  if (Z.island) {
    island(c);
    if (!Z.open) {
      screens(c, Z.k, Z.e, Z.hC);
      screens(c, -Z.k, -Z.qFar, Z.hC);    // the far screens: the same, seen from the island (lat = k·(qFar − offset))
    }
  } else {
    tunnel(c);
    for (const sd of Z.sides) screens(c, sd, Z.e, Z.roof(sd * (Z.e + Q1)));
  }
  // the end walls round the running tunnel's mouth (a covered way's, at a box station)
  const { k, hS } = Z, r = w.tube.r;
  for (const [sE, dir] of [[S.s0 - 3, 1], [S.s1 + 3, -1]]) {
    if (!C.in(sE)) continue;
    const bot = Math.min(-1.2, AXIS_DROP - r - 0.3), Lt = [0, lit(sE) * 0.45];
    const outer = Z.island ? [[k * Z.qT, bot], [k * Z.qW, bot], [k * Z.qW, Z.hT], [k * Z.qT, Z.hT]]
      : [...Z.arc(Z.tAt(-1, bot), Z.tAt(-1, hS)), ...Z.arc(Z.tAt(1, hS), Z.tAt(1, bot))];
    const lo = Math.min(...outer.map((p) => p[0])) + 0.15, hi = Math.max(...outer.map((p) => p[0])) - 0.15;
    const hole = [];
    if (S.kind === 'sub') {
      for (const [x, h] of boxHole()) { const hh = Math.min(h, hS - 0.15); hole.push([clamp(x, Z.island ? lo : Z.wl(-1, hh) + 0.15, Z.island ? hi : Z.wl(1, hh) - 0.15), hh]); }
    } else for (let i = 0; i < 48; i++) { const t = (i / 48) * Math.PI * 2; hole.push([Math.cos(t) * r, AXIS_DROP + Math.sin(t) * r]); }
    K.shape('conc', sE, outer, [hole], dir, c.conc, Lt, 3);
    if (S.kind !== 'sub') {
      const fw = st._vec(sE, 'f', dir);
      K.patch('conc', 48, 1, (i, j, v) => { const t = (i / 48) * Math.PI * 2, rr = r + 0.02 + j * 0.3; return K.P(sE + dir * 0.02, Math.cos(t) * rr, AXIS_DROP + Math.sin(t) * rr, v); }, fw, st.col('#a19e98'), Lt);
    }
  }
}

/** Cable trays along a wall (q: its distance out on side sd), from a to b. */
function trays(c, sd, qAt) {
  const { w, K, a, b, Ls, dark } = c;
  for (const h of [1.25, 1.6, 1.95]) {
    const q = qAt(h) - 0.16, tray = [[q + 0.12, h + 0.05], [q, h + 0.05], [q, h], [q + 0.12, h]].map(([x, y]) => [x * sd, y]);
    if (sd < 0) tray.reverse();
    K.add('plain', w.sweep({ s0: a, s1: b, profile: tray, closed: true, step: 5, light: Ls(0.3) }), dark);
  }
}

// ------------------------------------------------------------------------------------------ a mined station's tunnel
function tunnel(c) {
  const { st, S, Z, K, a, b, C, w, lit, Ls, pa, pb, ends, conc, soff, dark, white } = c;
  const { both, k, ph, e, hS, hs, wl, tAt, tLat, arc, sides } = Z, pes = (sd) => sd * (e + Q1);
  if (b > a) {
    // the track side: sprayed concrete from the floor up to the soffit, with cable trays
    if (!both) {
      const sd = -k, t0 = tAt(sd, FL), t1 = tAt(sd, hS);
      K.add('conc', w.sweep({ s0: a, s1: b, profile: arc(Math.max(t0, t1), Math.min(t0, t1)), step: 4, uScale: 3, vScale: 3, light: Ls(0.35) }), conc);
      trays(c, sd, (h) => wl(sd, h) * sd);
      const q = st._prof([[wl(sd, FL) * sd, FL], [0.9, FL]], [st.fcol('#2e2b28')], sd);
      K.add('floor', w.sweep({ s0: a, s1: b, profile: q.prof, colors: q.cols, step: 4, uScale: 2, vScale: 2, light: Ls(0.4) }));
    }
    // the soffit over the track: from the screens' top across; past the platform's ends, wall to wall
    if (pb > pa) {
      const l = both ? pes(-1) : k > 0 ? wl(-1, hS) : pes(-1), r = both ? pes(1) : k > 0 ? pes(1) : wl(1, hS);
      K.add('conc', w.sweep({ s0: pa, s1: pb, profile: [[l, hS], [r, hS]], step: 4, uScale: 3, vScale: 3, light: Ls(0.25) }), soff);
    }
    for (const [x, y] of ends) {
      K.add('conc', w.sweep({ s0: x, s1: y, profile: [[wl(-1, hS), hS], [wl(1, hS), hS]], step: 4, uScale: 3, vScale: 3, light: Ls(0.25) }), soff);
      for (const sd of sides) {
        const t0 = tAt(sd, ph), t1 = tAt(sd, hS);
        K.add('conc', w.sweep({ s0: x, s1: y, profile: arc(Math.max(t0, t1), Math.min(t0, t1)), step: 4, uScale: 3, vScale: 3, light: Ls(0.35) }), conc);
      }
    }
    // the platforms: pale stone tiles, a darker strip along the screens, the screens' footing, the face, the track bed
    const tile = white, strip = st.fcol('#8f8d88'), foot = st.fcol('#3a3c40'), face = st.fcol('#3b3834'), flo = st.fcol('#2e2b28');
    for (const sd of sides) {
      const pts = [[wl(sd, ph) * sd, ph], [e + Q1 + 0.45, ph], [e + Q1, ph], [e, ph], [e, ph - 0.12], [e + 0.12, ph - 0.16], [e + 0.12, FL], [0.9, FL]];
      const q = st._prof(pts, [tile, strip, foot, face, face, face, flo], sd, [1, 1, 0.8, 0.55, 0.45, 0.45, 0.4]);
      K.add('lfloor', w.sweep({ s0: a, s1: b, profile: q.prof, colors: q.cols, step: 4, uScale: 2.4, vScale: 2.4 }), undefined, (i) => q.lm[i % q.prof.length]);
    }
  }
  if (pb > pa) {
    // the vault: GFRC from the screens' top (both sides': over the island of track) to the passages' tops, brightest
    // near the luminous band
    const t0 = both ? tAt(-1, hs) : k > 0 ? tLat(pes(1)) : tAt(-1, hs), t1 = both ? tAt(1, hs) : k > 0 ? tAt(1, hs) : tLat(pes(-1));
    const vp = arc(Math.max(t0, t1), Math.min(t0, t1)), fv = vp.map((p) => 0.92 + 0.3 * Math.exp(-((p[1] - hS - 0.5) ** 2) / 6));
    K.add('gfrc', w.sweep({ s0: pa, s1: pb, profile: vp, step: 4, uScale: 1.2, vScale: 1.5 }), white, (i) => fv[i % vp.length]);
    // the back walls, below the passages' tops, broken at the passages, with a dark skirting
    for (const sd of sides) {
      const hh = [hs]; for (let i = 4; i >= 1; i--) hh.push(ph + 0.15 + ((hs - ph - 0.15) * i) / 5); hh.push(ph + 0.15, ph);
      const wp = hh.map((h) => [wl(sd, h) * sd, h]), q = st._prof(wp, [white, white, white, white, white, dark], sd);
      for (const [x0, x1] of st._gaps(pa, pb, Z.xp, XW))
        K.add('gfrc', w.sweep({ s0: x0, s1: x1, profile: q.prof, colors: q.cols, step: 4, uScale: 1.2, vScale: 1.5 }), undefined, () => 0.95);
    }
  }
  // the back wall: cross-passages, name panels, benches
  for (const sd of sides) {
    const near = (s, d) => Z.xp.some((x) => Math.abs(x - s) < d), hint = (s) => st._vec(s, 'l', -sd);
    for (const x of Z.xp) if (C.in(x)) passage(st, Z, K, x, sd);
    for (let s = S.s0 + 9; s <= S.s1 - 5; s += 16) {
      if (C.in(s) && !near(s, XW + 2.0))
        K.patch('lname', 1, 3, (i, j, v) => { const h = ph + 2.2 + 0.55 * j / 3; return K.P(s + sd * (i - 0.5) * 3.0, wl(sd, h) - sd * 0.04, h, v); }, hint(s), white, [0, lit(s)], [0, 0, 1, 1]);
      const sb = s + 8;
      if (C.in(sb) && sb < S.s1 - 4 && !near(sb, XW + 1.6)) st._bench(K, sb, sd, wl(sd, ph + 0.5) * sd - 0.04, ph, [0, lit(sb)], st.col('#9aa0a6'));
    }
  }
  // the platform's own ends (3 m short of the end walls): GFRC from the screens to the back wall, up to the vault
  for (const sE of [S.s0, S.s1]) if (C.in(sE)) for (const sd of sides) {
    const t0 = tAt(sd, ph), t1 = tLat(sd * (e + Q0)), pts = [[sd * (e + Q0), ph], ...arc(Math.max(t0, t1), Math.min(t0, t1))];
    for (const dir of [1, -1]) K.shape('gfrc', sE, pts, [], dir, white, [0, lit(sE) * 0.9]);
  }
}

// ------------------------------------------------------------------------------------------ a box station's island
function island(c) {
  const { st, S, Z, K, a, b, C, w, lit, Ls, pa, pb, ends, conc, soff, white } = c;
  const { k, ph, e, hS, hC, hT, qFar, qW, qT, open } = Z, pr = (pts, cols, lm) => st._prof(pts, cols, k, lm);
  const sweep = (key, s0, s1, q, o, col, lm) => K.add(key, w.sweep({ s0, s1, profile: q.prof, colors: q.cols, step: 4, ...o }), col, lm);
  if (b > a) {
    // our track's side: a plain concrete wall with cable trays; the far track's wall, beyond the far screens
    sweep('conc', a, b, pr([[qT, FL], [qT, hT]], [conc]), { uScale: 3, vScale: 3, light: Ls(open ? 0.6 : 0.35) });
    trays(c, -k, () => -qT);
    sweep('conc', a, b, pr([[qW, hT], [qW, FL]], [conc]), { uScale: 3, vScale: 3, light: Ls(open ? 0.6 : 0.25) });
    // the slab: the far track's bed, the island between its screens, our edge, our track's bed (with no screens: the
    // footings are the yellow line)
    const tile = white, strip = st.fcol(open ? '#e8b60c' : '#8f8d88'), foot = st.fcol(open ? '#c9c6bf' : '#3a3c40'), face = st.fcol('#3b3834'), flo = st.fcol('#2e2b28');
    const q = pr([[qW, FL], [qFar + 0.12, FL], [qFar + 0.12, ph - 0.16], [qFar, ph - 0.12], [qFar, ph], [qFar - Q1, ph], [qFar - Q1 - 0.45, ph],
      [e + Q1 + 0.45, ph], [e + Q1, ph], [e, ph], [e, ph - 0.12], [e + 0.12, ph - 0.16], [e + 0.12, FL], [0.9, FL]],
    [flo, face, face, face, foot, strip, tile, strip, foot, face, face, face, flo], [0.3, 0.35, 0.35, 0.35, 0.8, 1, 1, 1, 0.8, 0.55, 0.45, 0.45, 0.4]);
    sweep('lfloor', a, b, q, { uScale: 2.4, vScale: 2.4 }, undefined, (i) => q.lm[i % q.prof.length]);
    const f = pr([[-0.9, FL], [qT, FL]], [flo]);
    sweep('floor', a, b, f, { uScale: 2, vScale: 2, light: Ls(0.4) });
  }
  if (open) {
    // no screens: one ceiling from wall to wall, the whole length
    if (b > a) sweep('gfrc', a, b, pr([[qT, hC], [qW, hC]], [white]), { uScale: 1.2, vScale: 1.5 }, undefined, () => 1.0);
  } else if (pb > pa) {
    // the soffits over both tracks; the ceiling over the island, and the bulkheads from the screens up to it
    sweep('conc', pa, pb, pr([[qT, hS], [e + Q1, hS]], [soff]), { uScale: 3, vScale: 3, light: Ls(0.25) });
    sweep('conc', pa, pb, pr([[qFar - Q1, hS], [qW, hS]], [soff]), { uScale: 3, vScale: 3, light: Ls(0.2) });
    sweep('gfrc', pa, pb, pr([[e + Q1, hC], [qFar - Q1, hC]], [white]), { uScale: 1.2, vScale: 1.5 }, undefined, () => 1.1);
    const bk = st.col('#c9c6bf');
    sweep('gfrc', pa, pb, pr([[e + Q1, hS], [e + Q1, hC]], [bk]), { uScale: 1.2, vScale: 1.5 }, undefined, () => 1.05);
    sweep('gfrc', pa, pb, pr([[qFar - Q1, hC], [qFar - Q1, hS]], [bk]), { uScale: 1.2, vScale: 1.5 }, undefined, () => 1.05);
  }
  // two lines of linear lights in the ceiling
  if (pb > pa) for (const qc of [e + IW * 0.3, e + IW * 0.7]) sweep('lband', pa, pb, pr([[qc - 0.15, hC - 0.01], [qc + 0.15, hC - 0.01]], [st.col('#fff4e2')]), { uScale: 0.3, vScale: 1.5, light: false });
  if (!open) for (const [x, y] of ends) sweep('conc', x, y, pr([[qT, hS], [qW, hS]], [soff]), { uScale: 3, vScale: 3, light: Ls(0.25) });
  // the columns down the island (bronze-clad at Woolwich), a name panel on each facing our track, benches between
  const qc = e + IW / 2, cc = Z.bronze ? st.col('#8a6a42') : st.col('#d4d1ca'), y = (q) => q * k;
  for (const s of Z.cols) {
    if (C.in(s)) {
      K.box('plain', s, -0.3, 0.3, y(qc - 0.3), y(qc + 0.3), ph, hC, cc, [0, lit(s)]);
      K.patch('lname', 1, 1, (i, j, v) => K.P(s + k * (i - 0.5) * 2.4, y(qc - 0.32), ph + 2.2 + 0.45 * j, v), st._vec(s, 'l', -k), white, [0, lit(s)], [0, 0, 1, 1]);
    }
    if (C.in(s + 6) && s + 6 < S.s1 - 4) st._bench(K, s + 6, k, qc - 0.2, ph, [0, lit(s + 6)], st.col('#9aa0a6'));
  }
  // the island's own ends (3 m short of the end walls; with no screens, the island just stops)
  if (!open) for (const sE of [S.s0, S.s1]) if (C.in(sE)) {
    const pts = [[y(e + Q0), ph], [y(qFar - Q0), ph], [y(qFar - Q0), hC], [y(e + Q0), hC]];
    for (const dir of [1, -1]) K.shape('gfrc', sE, pts, [], dir, white, [0, lit(sE) * 0.9]);
  }
}

// ------------------------------------------------------------------------------------------ the platform screens
/** A line of screens along the platform edge e on side sd (lat = sd·(e + offset)); the bulkhead above them goes up to
 *  `top` (the vault or the ceiling). A negative e with the side turned round draws the far screens of an island. */
function screens(c, sd, e, top) {
  const { st, S, Z, K, C, w, lit, Ls, pa, pb, dark, frame, steel, white } = c, { ph, hS } = Z, [p0, p1, p2, p3] = K.v;
  if (pb > pa) {
    // above the screens, up to the vault: a plain bulkhead facing the platform (an island's: island())
    if (!Z.island && top > hS + 0.05) {
      const bq = st._prof([[e + Q1, hS], [e + Q1, top]], [st.col('#c9c6bf')], sd);
      K.add('gfrc', w.sweep({ s0: pa, s1: pb, profile: bq.prof, colors: bq.cols, step: 4, uScale: 1.2, vScale: 1.5 }), undefined, () => 1.05);
    }
    // the footing, the header (dark on the track side), the glass, the luminous band
    const ft = st._prof([[e + Q1, ph], [e + Q1, ph + 0.12], [e + Q0, ph + 0.12], [e + Q0, ph]], [frame, frame, frame], sd);
    K.add('plain', w.sweep({ s0: pa, s1: pb, profile: ft.prof, colors: ft.cols, step: 5, light: Ls(0.6) }));
    const hd = st._prof([[e + Q0, hS], [e + Q0, ph + DOOR_H], [e + Q1, ph + DOOR_H], [e + Q1, ph + TRANSOM]], [dark, frame, frame], sd);
    K.add('plain', w.sweep({ s0: pa, s1: pb, profile: hd.prof, colors: hd.cols, step: 5, light: Ls(0.55) }));
    const qg = e + (Q0 + Q1) / 2, gl = st._prof([[qg, ph + 0.12], [qg, ph + DOOR_H]], [white], sd);
    const lo = st.col('#5f7178'), hi = st.col('#a9bcc2');
    gl.cols = gl.prof[0][1] < gl.prof[1][1] ? [lo, hi] : [hi, lo];
    // (our side's doors open: its fixed glass stops at each one, and the leaves are drawn on their own, below)
    for (const [x, y] of e > 0 ? st._gaps(pa, pb, Z.doors.map((d) => d.s), HD) : [[pa, pb]])
      K.add('glass', w.sweep({ s0: x, s1: y, profile: gl.prof, colors: gl.cols, step: 5, light: false }));
    c.gl = gl;
    const bn = st._prof([[e + Q1 + 0.006, ph + TRANSOM], [e + Q1 + 0.006, hS]], [st.col('#fff4e2')], sd);
    K.add('lband', w.sweep({ s0: pa, s1: pb, profile: bn.prof, colors: bn.cols, step: 5, uScale: TOP - TRANSOM, vScale: 1.5, light: false }));
  }
  // the posts; the doors with their stickers, head lights and car numbers; the next-train displays
  const la = sd * (e + Q0 + 0.02), lb = sd * (e + Q1 - 0.02), qg = sd * (e + (Q0 + Q1) / 2), fp = st._vec(S.s, 'l', sd), ft = st._vec(S.s, 'l', -sd);
  for (const p of Z.posts) if (C.in(p.s)) {
    const hw = p.door ? 0.05 : 0.03;
    K.box('plain', p.s, -hw, hw, la, lb, ph + 0.12, ph + DOOR_H, dark, [0, lit(p.s) * 0.6]);
  }
  for (const d of Z.doors) if (C.in(d.s)) {
    // two glazed leaves in brushed steel frames, a kick plate at the foot, each with a sticker on the platform side.
    // Our side's leaves (m −1 back along the line, +1 on) go in buffers of their own ('…|d−1', '…|d1': a mesh each,
    // that the station builder slides open while the train stands here)
    const Lt = [0, lit(d.s) * 0.7], s = d.s, qp = sd * (e + (Q0 + Q1) / 2 + 0.035), qh = sd * (e + Q1 + 0.004);
    for (const m of [-1, 1]) {
      const tag = e > 0 ? '|d' + m : '', x0 = m < 0 ? -HD : 0, x1 = m < 0 ? 0 : HD;
      K.box('plain' + tag, s, x0, x1, qg - 0.025, qg + 0.025, ph + DOOR_H - 0.08, ph + DOOR_H, steel, Lt);
      K.box('plain' + tag, s, x0, x1, qg - 0.025, qg + 0.025, ph + 0.12, ph + 0.36, steel, Lt);
      for (const x of m < 0 ? [-HD + 0.04, -0.03] : [0.03, HD - 0.04]) K.box('plain' + tag, s + x, -0.03, 0.03, qg - 0.025, qg + 0.025, ph + 0.12, ph + DOOR_H, steel, Lt);
      if (tag && c.gl) K.add('glass' + tag, w.sweep({ s0: s + x0 + 0.03, s1: s + x1 - 0.03, profile: c.gl.prof, colors: c.gl.cols, step: 5, light: false }));
      const x = s + m * 0.5;
      K.quad('decal' + tag, K.P(x - sd * 0.16, qp, ph + 1.3, p0), K.P(x + sd * 0.16, qp, ph + 1.3, p1), K.P(x + sd * 0.16, qp, ph + 1.62, p2), K.P(x - sd * 0.16, qp, ph + 1.62, p3), fp, white, [0, lit(s)], A.sticker);
    }
    // the door-head light
    K.quad('glow', K.P(s - HD, qh, ph + DOOR_H + 0.06, p0), K.P(s + HD, qh, ph + DOOR_H + 0.06, p1), K.P(s + HD, qh, ph + DOOR_H + 0.11, p2), K.P(s - HD, qh, ph + DOOR_H + 0.11, p3), fp, st.col('#ffe9c4'), [0, 0], G.white);
    // on the track side: the car's number over the door
    const qt = sd * (e + Q0 - 0.004), h0 = ph + DOOR_H + 0.5;
    K.quad('decal', K.P(s - sd * 0.12, qt, h0, p0), K.P(s + sd * 0.12, qt, h0, p1), K.P(s + sd * 0.12, qt, h0 + 0.24, p2), K.P(s - sd * 0.12, qt, h0 + 0.24, p3), ft, white, [0, Math.max(0.5, lit(s))], A.digit(d.car));
  }
  for (const s of Z.pis) if (C.in(s)) {
    const q = sd * (e + Q1 + 0.05), h0 = ph + TRANSOM + 0.22, h1 = h0 + 0.56, qf = sd * (e + Q1 + 0.052);
    K.box('plain', s, -1.08, 1.08, sd * (e + Q1), q, h0 - 0.04, h1 + 0.04, dark, [0, lit(s)]);
    K.quad('lpis', K.P(s + sd * 1.0, qf, h0, p0), K.P(s - sd * 1.0, qf, h0, p1), K.P(s - sd * 1.0, qf, h1, p2), K.P(s + sd * 1.0, qf, h1, p3), fp, white, [0, 0], [0, 0, 1, 1]);
  }
}

/** A cross-passage at x through the back wall (side sd): a lit GFRC-lined opening, a "Way out" sign inside. */
function passage(st, Z, K, x, sd) {
  const w = st.w, { ph, hs, wl } = Z, Lt = [0, Math.min(1.4, w.litAt(x) * 1.3)], white = [1, 1, 1], [p0, p1, p2, p3] = K.v;
  const xa = x - XW, xb = x + XW, q0 = (h) => wl(sd, h), qf = wl(sd, ph) + sd * XD, inward = st._vec(x, 'l', -sd);
  K.quad('lfloor', K.P(xa, q0(ph), ph, p0), K.P(xb, q0(ph), ph, p1), K.P(xb, qf, ph, p2), K.P(xa, qf, ph, p3), st._vec(x, 'u', 1), white, Lt);
  K.quad('gfrc', K.P(xa, q0(hs), hs, p0), K.P(xb, q0(hs), hs, p1), K.P(xb, qf, hs, p2), K.P(xa, qf, hs, p3), st._vec(x, 'u', -1), white, Lt);
  K.quad('gfrc', K.P(xa, qf, ph, p0), K.P(xb, qf, ph, p1), K.P(xb, qf, hs, p2), K.P(xa, qf, hs, p3), inward, st.col('#e8e5de'), Lt);
  for (const [s, m] of [[xa, 1], [xb, -1]])
    K.patch('gfrc', 1, 4, (i, j, v) => { const h = ph + ((hs - ph) * j) / 4; return K.P(s, i ? qf : q0(h), h, v); }, st._vec(x, 'f', m), white, Lt);
  K.quad('decal', K.P(x - sd * 0.9, qf - sd * 0.03, ph + 2.3, p0), K.P(x + sd * 0.9, qf - sd * 0.03, ph + 2.3, p1), K.P(x + sd * 0.9, qf - sd * 0.03, ph + 2.7, p2),
    K.P(x - sd * 0.9, qf - sd * 0.03, ph + 2.7, p3), inward, white, Lt, A.wayout);
  // a light strip along the passage's head
  const ql = q0(hs) + sd * 0.6;
  K.quad('glow', K.P(xa + 0.3, ql, hs - 0.01, p0), K.P(xb - 0.3, ql, hs - 0.01, p1), K.P(xb - 0.3, ql + sd * 0.12, hs - 0.01, p2), K.P(xa + 0.3, ql + sd * 0.12, hs - 0.01, p3),
    st._vec(x, 'u', -1), st.col('#fff3df'), [0, 0], G.white);
}

// the covered way's section, as tunnel.js builds it (its walls go down to h −0.6): the end walls' opening at a box
function boxHole() {
  const l = TB.WL, r = TB.WR, b = -0.6, { HT: flat, HS: spring, CROWN: crown } = TB;
  const c = (l - r) / 2, f = crown - spring, R = (c * c + f * f) / (2 * f), yc = crown - R, mid = (l + r) / 2, pts = [[r, b], [l, b]];
  for (let k = 0; k <= 24; k++) { const lat = l + ((r - l) * k) / 24; pts.push([lat, Math.min(flat, yc + Math.sqrt(Math.max(0, R * R - (lat - mid) ** 2)))]); }
  return pts;
}
