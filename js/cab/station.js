// The cab ride's stations (a builder for js/cab/world.js), built to look like the ones in cab-ride videos:
// - deep-level ('deep'): the whole enclosure over [S.s0 − 3, S.s1 + 3]: a tiled vault off-centre over the platform,
//   with a frieze in a colour of the station's own, the platform (edge stones, white and yellow lines, MIND THE GAP),
//   posters and name boards on the curved cross-track wall, name boards, benches and lit exits on the platform wall,
//   a strip of fluorescent fittings, a dot-matrix next-train indicator and the end walls with the tunnel mouths ringed
//   in the line's colour;
// - the Elizabeth line's tunnel stations ('deep' or 'sub' on L 'elizabeth' / 'tflrail'): their own look, built by
//   js/cab/station-liz.js (a big GFRC-lined platform tunnel or box, full-height platform screens with a luminous
//   band, an over-track soffit);
// - sub-surface ('sub'): a wide hall over two tracks with platforms facing across, brick walls, a roof on girders;
// - surface: platforms with edge lines, a back fence, a canopy with a valance, name boards and lamps on posts,
//   benches, a waiting shelter and, at the bigger ones, a footbridge;
// - ghost stations (world.stations with `ghost`: closed ones the ride passes): js/cab/station-ghost.js.
// Each station's parts in a chunk are merged into one mesh per material (js/cab/station-kit.js); the textures are
// drawn on canvases once per ride (js/cab/station-tex.js).
import { AXIS_DROP } from './world.js';
import { Kit } from './station-kit.js';
import { BOX as TB } from './tunnel.js';
import { tileTex, floorTex, brickTex, atlasTex, nameTex, glowTex, gfrcTex, lizFloorTex, concTex, bandTex, pisTex, lizNameTex, ghostNameTex, A, G, hash, rng } from './station-tex.js';
import { isLiz, lizStation } from './station-liz.js';
import { ghostStation } from './station-ghost.js';

const FL = -0.32;                         // m: the floor beside the track, under the platform's face
const FLOOR_MEAN = 0.6;                   // the floor texture's mean (linear): stripe colours are divided by it
const BANDS = ['#7a1f2b', '#1f5a3a', '#b07a1f', '#6b3d1f', '#2a4f8a', '#2a7a78', '#5a3a7a', '#b5532a', '#3f6d2a', '#8a2a5a'];
const EXIT_W = 1.3;                       // m: half an exit's width
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const HD_DOOR = 1.05;                // m: half a platform screen door's opening (station-liz.js HD)
// m: a surface platform's end ramp, from its top (ph) down to the ground at −0.3, about 1 in 5 (land.js keeps its
// slopes clear of a platform's ends by as much)
const RAMP_MAX = 6.5;
const ramp = (ph) => clamp((ph + 0.3) * 5, 3.5, RAMP_MAX);

export default class Station {
  constructor(world) {
    this.w = world; this.plans = new WeakMap(); this._c = new Map();
  }
  /** Draw the shared textures now, while the ride loads, not in the first station's chunk. */
  async prepare() {
    const w = this.w;
    w.tex('station-tile', tileTex); w.tex('station-floor', floorTex); w.tex('station-atlas', atlasTex);
    w.tex('station-glow', (T) => glowTex(T, this._board()));
    const ghosts = (w.ride?.ghostList || []).filter((g) => g.kind === 'station');
    if (w.kind === 'sub' || w.kind === 'rail' || ghosts.length) w.tex('station-brick', brickTex);
    for (const g of ghosts) w.tex('station-gname-' + g.name, (T) => ghostNameTex(T, g.name));
    if (isLiz(w)) {
      w.tex('station-gfrc', gfrcTex); w.tex('station-lfloor', lizFloorTex); w.tex('station-conc', concTex); w.tex('station-band', bandTex);
      w.tex('station-pis', (T) => pisTex(T, this._board()));
    }
  }

  /** A colour (linear [r, g, b]) from a hex or CSS colour, scaled by m. */
  col(c, m = 1) {
    const key = c + '|' + m;
    let v = this._c.get(key);
    if (!v) { const C = new this.w.THREE.Color(c); this._c.set(key, v = [C.r * m, C.g * m, C.b * m]); }
    return v;
  }
  /** Floor stripe colour: the colour wanted (linear) over the floor texture's mean. */
  fcol(c) { const v = this.col(c); return [v[0] / FLOOR_MEAN, v[1] / FLOOR_MEAN, v[2] / FLOOR_MEAN]; }

  _mat(key, S) {
    const w = this.w;
    const std = (o) => (T) => w.lit(new T.MeshStandardMaterial({ vertexColors: true, metalness: 0, ...o(T) }));
    switch (key) {
      case 'tile': return w.mat('station-tile', std(() => ({ map: w.tex('station-tile', tileTex), roughness: 0.35 })));
      case 'floor': return w.mat('station-floor', std(() => ({ map: w.tex('station-floor', floorTex), roughness: 0.85 })));
      case 'brick': return w.mat('station-brick', std(() => ({ map: w.tex('station-brick', brickTex), roughness: 0.95 })));
      case 'plain': return w.mat('station-plain', std(() => ({ roughness: 0.6 })));
      case 'decal': return w.mat('station-decal', std(() => ({ map: w.tex('station-atlas', atlasTex), alphaTest: 0.5, roughness: 0.5 })));
      case 'name': return w.mat('station-name-' + S.name, std(() => ({ map: w.tex('station-name-' + S.name, (T) => nameTex(T, S.name)), roughness: 0.5 })));
      case 'gname': return w.mat('station-gname-' + S.name, std(() => ({ map: w.tex('station-gname-' + S.name, (T) => ghostNameTex(T, S.name)), roughness: 0.45 })));
      case 'glow': return w.mat('station-glow', (T) => new T.MeshBasicMaterial({ map: w.tex('station-glow', (T) => glowTex(T, this._board())), vertexColors: true }));
      // the Elizabeth line's (js/cab/station-liz.js)
      case 'gfrc': return w.mat('station-gfrc', std(() => ({ map: w.tex('station-gfrc', gfrcTex), roughness: 0.8 })));
      case 'conc': return w.mat('station-conc', std(() => ({ map: w.tex('station-conc', concTex), roughness: 0.95 })));
      case 'lfloor': return w.mat('station-lfloor', std(() => ({ map: w.tex('station-lfloor', lizFloorTex), roughness: 0.55 })));
      case 'lname': return w.mat('station-lname-' + S.name, std(() => ({ map: w.tex('station-lname-' + S.name, (T) => lizNameTex(T, S.name)), roughness: 0.5 })));
      case 'lband': return w.mat('station-band', (T) => new T.MeshBasicMaterial({ map: w.tex('station-band', bandTex), vertexColors: true }));
      case 'lpis': return w.mat('station-pis', (T) => new T.MeshBasicMaterial({ map: w.tex('station-pis', (T) => pisTex(T, this._board())) }));
      case 'glass': return w.mat('station-glass', (T) => new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.16, depthWrite: false, side: T.DoubleSide }));
    }
    throw new Error('station: no material ' + key);
  }
  /** The next-train indicator's lines: this train's terminus. */
  _board() {
    const w = this.w, net = w.net, st = w.route?.stops, last = st?.[st.length - 1];
    let t = '';
    try { t = net.stationName(net.stations[last.si], w.year); } catch { t = last ? net.stations[last.si]?.n || '' : ''; }
    t = String(t).replace(/\s*\(.*?\)\s*/g, ' ').replace(/ (Underground )?Station$/i, '').trim();
    const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
    return [{ l: '1 ' + t, r: '2 min' }, { l: '2 ' + t, r: '5 min' }, { c: `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` }];
  }

  /** What a station looks like, decided once: its colours and where its exits, boards and indicators go. */
  _plan(S) {
    let P = this.plans.get(S);
    if (P) return P;
    const w = this.w, h = hash(S.name || String(S.i)), r = rng(h), L = S.s1 - S.s0;
    P = { h, r, L };
    P.band = this.col(BANDS[h % BANDS.length]); P.bandD = this.col(BANDS[h % BANDS.length], 0.45);
    P.tint = w.L === 'victoria' ? [0.8, 0.84, 0.88] : w.L === 'jubilee' && w.year >= 1999 ? [0.92, 0.94, 0.97] : [1, 1, 1];
    P.line = this.col(w.net?.color?.(w.L) || '#888888');
    P.exits = L < 70 ? [S.s0 + L * 0.5] : [S.s0 + L * (0.26 + r() * 0.08), S.s0 + L * (0.6 + r() * 0.1)];
    P.ind = [S.s0 + L * 0.45];
    if (S.stop + 3 < S.s1 - 1 && S.stop + 3 - P.ind[0] > 20) P.ind.push(S.stop + 3);
    this.plans.set(S, P);
    return P;
  }

  build({ s0, s1 }) {
    const w = this.w, T = w.THREE;
    let g = null;
    for (const S of w.stations) {
      if (!S) continue;
      let lo = S.s0 - 3, hi = S.s1 + 3;
      if (S.kind === 'surface' && !S.ghost) {
        // the platforms across may run on past ours (their ramps too)
        if (S.s1 + 60 <= s0 || S.s0 - 60 >= s1) continue;
        const pl = this._plats(S, this._plan(S));
        lo = Math.min(...pl.map((p) => p.s0)) - 4; hi = Math.max(...pl.map((p) => p.s1)) + 4;
      }
      if (hi <= s0 || lo >= s1) continue;
      const P = this._plan(S), K = new Kit(w), a = Math.max(s0, lo), b = Math.min(s1, hi);
      const c = { s0, s1, in: (s) => s >= s0 && s < s1 };
      if (S.ghost) ghostStation(this, S, P, K, a, b, c, { FL, BOX, boxHole, clamp });
      else if (S.kind !== 'surface' && isLiz(w)) lizStation(this, S, P, K, a, b, c);
      else if (S.kind === 'deep') this._deep(S, P, K, a, b, c);
      else if (S.kind === 'sub') this._sub(S, P, K, a, b, c);
      else this._surface(S, P, K, a, b, c);
      g ||= new T.Group();
      const n0 = g.children.length;
      K.flush(g, (key) => this._mat(key.split('|')[0], S));
      // the platform screens' door leaves ('…|d±1'): kept, to slide open while the train stands here (update)
      for (const m of g.children.slice(n0)) {
        const t = /\|d(-?1)$/.exec(m.name);
        if (t) (this.doors ||= []).push({ mesh: m, S, m: +t[1], dir: this._vec(S.stop, 'f', 1), k: -1, base: null });
      }
    }
    return g;
  }

  /** The platform screens' doors at the station the train stands at: they open a moment after it stops and close a
   *  moment before it goes (in the ride's own seconds, sped up with it), each leaf sliding 1 m along the screens. */
  update() {
    if (!this.doors?.length) return;
    const R = this.w.ride, here = R?.phase === 'dwell' ? R.s : null;
    const open = here === null ? 0 : clamp((R.t - 1.5) / 2, 0, 1) * clamp((R.dwellT - R.t - 1) / 2, 0, 1);
    let gone = false;
    for (const d of this.doors) {
      if (!d.mesh.parent?.parent?.parent) { gone = true; continue; }     // (mesh → ours → the chunk's → the world's: a chunk gone)
      const k = here !== null && here > d.S.s0 - 20 && here < d.S.s1 + 20 ? open : 0;
      if (k === d.k) continue;
      d.base ||= d.mesh.position.clone();       // (where track-kit's rebase put it)
      d.mesh.position.copy(d.base).addScaledVector(d.dir, d.m * k * (HD_DOOR - 0.06));
      d.k = k;
    }
    if (gone) this.doors = this.doors.filter((d) => d.mesh.parent?.parent?.parent);
  }

  // ---------------------------------------------------------------------------------------------- helpers
  /** A profile with a colour per segment: each point where the colour changes is doubled (a hard edge).
   *  pts in q (lat × sd), ordered for a left-hand (sd +1) side; sd −1 mirrors it and turns it round. */
  _prof(pts, segCols, sd = 1, segLight = null) {
    const prof = [], cols = [], lm = [];
    for (let i = 0; i < pts.length; i++) {
      const cp = i > 0 ? segCols[i - 1] : null, cn = i < pts.length - 1 ? segCols[i] : null;
      const lp = segLight ? (i > 0 ? segLight[i - 1] : segLight[0]) : 1, ln = segLight ? (i < pts.length - 1 ? segLight[i] : lp) : 1;
      if (cp && cn && cp !== cn) { prof.push(pts[i], pts[i]); cols.push(cp, cn); lm.push(lp, ln); } else { prof.push(pts[i]); cols.push(cn || cp); lm.push(Math.min(lp, ln)); }
    }
    if (sd < 0) { prof.reverse(); cols.reverse(); lm.reverse(); for (let i = 0; i < prof.length; i++) prof[i] = [-prof[i][0], prof[i][1]]; }
    return { prof, cols, lm };
  }
  /** [a, b] less the exits' openings (centres xs, half-width hw). */
  _gaps(a, b, xs, hw) {
    const out = [];
    let x = a;
    for (const c of [...xs].sort((p, q) => p - q)) {
      if (c + hw <= x || c - hw >= b) continue;
      if (c - hw > x) out.push([x, c - hw]);
      x = Math.max(x, c + hw);
    }
    if (b > x) out.push([x, b]);
    return out.filter(([p, q]) => q - p > 0.05);
  }
  /** The ride's forward (f), left (l) or up (u) at s, times m (a new Vector3). */
  _vec(s, which, m) {
    const V = this.w.THREE.Vector3, o = this.w.frame(s, this._fo ||= { p: new V(), f: new V(), l: new V(), u: new V() });
    return o[which].clone().multiplyScalar(m);
  }

  // ---------------------------------------------------------------------------------------------- deep-level
  _deep(S, P, K, a, b, C) {
    const w = this.w, T = w.THREE, ph = S.height, e = S.edge, r = w.tube.r, L = S.s1 - S.s0;
    const both = S.side === 'B', k = S.side === 'R' ? -1 : 1;
    const R = both ? Math.max(4.6, r + 1.9) : Math.max(3.6, r + 1.65), cx = both ? 0 : 1.35 * k, hc = 1.5;
    const hs = ph + 2.3;                                       // the exits' tops: the platform walls split there
    const plat = { 1: both || k === 1, '-1': both || k === -1 };
    const sides = [-1, 1].filter((sd) => plat[sd]);
    const wl = (sd, h) => cx + sd * Math.sqrt(Math.max(0, R * R - (h - hc) * (h - hc)));
    const th = (sd, h) => { const q = Math.asin(clamp((h - hc) / R, -1, 1)); return sd > 0 ? q : Math.PI - q; };
    const { tint, band, bandD } = P, dark = this.col('#3a3632');
    const lit = (s) => w.litAt(s);
    // the walls' colour by height: dark below the platform on the track side, a skirting on the platform side, the frieze
    const colAt = (sd, h) => {
      const hp = h - ph;
      if (!plat[sd] && h < ph + 0.1) return dark;
      if (plat[sd] && hp < 0.22) return bandD;
      if (hp >= 2.45 && hp < 2.75) return hp < 2.5 || hp >= 2.7 ? bandD : band;
      return tint;
    };
    const cuts = [0.1, 0.22, 2.45, 2.5, 2.7, 2.75].map((x) => ph + x);
    const segs = (pts) => pts.slice(1).map((p, i) => colAt((p[0] + pts[i][0]) / 2 > cx ? 1 : -1, (p[1] + pts[i][1]) / 2));
    // the lamps light the vault most near the fittings, the track wall's foot least
    const lampLat = both ? 0 : cx + 0.55 * k, lampH = hc + Math.sqrt(R * R - (lampLat - cx) ** 2) - 0.25;
    const glowAt = (p) => { const d = Math.hypot(p[0] - lampLat, p[1] - lampH); return 0.72 + 0.55 * Math.exp(-(d * d) / 6) - (p[1] < ph ? 0.2 : 0); };

    // the vault: from one side's foot (or the exits' tops) over the crown to the other's
    if (b > a) {
      const ta = plat[-1] ? th(-1, hs) : th(-1, FL), tb = plat[1] ? th(1, hs) : th(1, FL), N = 32;
      const ts = [];
      for (let i = 0; i <= N; i++) ts.push(ta + ((tb - ta) * i) / N);
      for (const hcut of cuts) for (const sd of [-1, 1]) { const t = th(sd, hcut); if ((t - ta) * (t - tb) < -1e-6) ts.push(t); }
      ts.sort((p, q) => q - p);
      const pts = ts.filter((t, i) => !i || ts[i - 1] - t > 1e-4).map((t) => [cx + R * Math.cos(t), hc + R * Math.sin(t)]);
      const { prof, cols } = this._prof(pts, segs(pts));
      const f = prof.map(glowAt);
      K.add('tile', w.sweep({ s0: a, s1: b, profile: prof, colors: cols, step: 4, uScale: 1.2, vScale: 1.2 }), undefined, (i) => f[i % prof.length]);
      // the platform walls below the exits' tops, broken at the exits
      for (const sd of sides) {
        const hh = [ph, ph + 0.22];
        for (let i = 1; i <= 5; i++) hh.push(ph + ((hs - ph) * i) / 5);
        let wp = hh.map((h) => [wl(sd, h), h]);
        if (sd > 0) wp = wp.reverse();
        const q = this._prof(wp, segs(wp)), fw = q.prof.map(glowAt);
        for (const [x0, x1] of this._gaps(a, b, P.exits, EXIT_W))
          K.add('tile', w.sweep({ s0: x0, s1: x1, profile: q.prof, colors: q.cols, step: 4, uScale: 1.2, vScale: 1.2 }), undefined, (i) => fw[i % q.prof.length]);
      }
      // the platforms: top (terrazzo, then the yellow line, the coping, the white edge), the face, the floor
      const terr = this.fcol('#c8c2b6'), yel = this.fcol('#e8b60c'), cop = this.fcol('#a7a59d'), wht = this.fcol('#f2f0ea'), face = this.fcol('#3b3834'), flo = this.fcol('#2e2b28');
      for (const sd of sides) {
        const wq = wl(sd, ph) * sd;
        const pts = [[wq, ph], [e + 0.4, ph], [e + 0.3, ph], [e + 0.06, ph], [e, ph], [e, ph - 0.12], [e + 0.12, ph - 0.16], [e + 0.12, FL], [0.9, FL]];
        const q = this._prof(pts, [terr, yel, cop, wht, face, face, face, flo], sd, [1, 1, 1, 1, 0.75, 0.5, 0.5, 0.45]);
        K.add('floor', w.sweep({ s0: a, s1: b, profile: q.prof, colors: q.cols, step: 4, uScale: 2, vScale: 2 }), undefined, (i) => q.lm[i % q.prof.length]);
      }
      if (!both) {
        const sd = -k, q = this._prof([[wl(sd, FL) * sd, FL], [0.9, FL]], [flo], sd);
        K.add('floor', w.sweep({ s0: a, s1: b, profile: q.prof, colors: q.cols, step: 4, uScale: 2, vScale: 2 }), undefined, () => 0.45);
      }
    }

    // the end walls, with the running tunnel's mouth ringed in the line's colour, and the platforms' ends
    for (const [sE, dir] of [[S.s0 - 3, 1], [S.s1 + 3, -1]]) {
      if (!C.in(sE)) continue;
      const bot = Math.min(-1.2, AXIS_DROP - r - 0.3), t0 = th(-1, bot), t1 = th(1, bot), Lt = [0, lit(sE) * 0.9];
      const outer = [], hole = [];
      for (let i = 0; i <= 40; i++) { const t = t0 + ((t1 - t0) * i) / 40; outer.push([cx + R * Math.cos(t), hc + R * Math.sin(t)]); }
      for (let i = 0; i < 48; i++) { const t = (i / 48) * Math.PI * 2; hole.push([Math.cos(t) * r, AXIS_DROP + Math.sin(t) * r]); }
      K.shape('tile', sE, outer, [hole], dir, tint, Lt);
      const fw = this._vec(sE, 'f', dir);
      K.patch('tile', 48, 1, (i, j, v) => { const t = (i / 48) * Math.PI * 2, rr = r + 0.03 + j * 0.34; return K.P(sE + dir * 0.02, Math.cos(t) * rr, AXIS_DROP + Math.sin(t) * rr, v); }, fw, P.line, Lt);
      K.patch('tile', 48, 1, (i, j, v) => { const t = (i / 48) * Math.PI * 2, rr = r + 0.37 + j * 0.06; return K.P(sE + dir * 0.02, Math.cos(t) * rr, AXIS_DROP + Math.sin(t) * rr, v); }, fw, bandD, Lt);
      // below the platform's edge (and the track wall's dark foot) the end wall is dark too, beside the mouth
      for (const sd of [-1, 1]) {
        const top = plat[sd] ? ph - 0.14 : ph + 0.1, qo = (h) => (plat[sd] ? e + 0.12 : wl(sd, h) * sd), qh = (h) => Math.sqrt(Math.max(0, r * r - (h - AXIS_DROP) ** 2));
        K.patch('floor', 1, 6, (i, j, v) => {
          const h = FL + ((top - FL) * j) / 6, o = qo(h), q = i ? o : Math.min(o, qh(h));
          return K.P(sE + dir * 0.012, q * sd, h, v);
        }, fw, this.fcol('#3b3834'), [0, Lt[1] * 0.6]);
      }
      const out = this._vec(sE, 'f', -dir), [p0, p1, p2, p3] = K.v;
      for (const sd of sides) {
        const x0 = e * sd, x1 = wl(sd, ph);
        K.quad('floor', K.P(sE, x0, FL, p0), K.P(sE, x1, FL, p1), K.P(sE, x1, ph, p2), K.P(sE, x0, ph, p3), out, this.fcol('#4a4640'), Lt);
      }
    }

    // the cross-track wall: big framed posters, a name board every third bay
    if (!both) {
      const sd = -k;
      for (let j = 0, sc = S.s0 + 3.5; sc <= S.s1 - 2; j++, sc += 3.6) {
        if (!C.in(sc)) continue;
        const board = j % 3 === 1, wd = board ? 2.4 : 3.0, h0 = board ? 2.1 : 1.6, h1 = board ? 2.55 : 3.1;
        const Lt = [0, lit(sc)], hint = this._vec(sc, 'l', -sd);
        K.patch(board ? 'name' : 'decal', 1, 4, (i, jj, v) => {
          const h = h0 + ((h1 - h0) * jj) / 4;
          return K.P(sc + sd * (i - 0.5) * wd, wl(sd, h) - sd * 0.04, h, v);
        }, hint, [1, 1, 1], Lt, board ? [0, 0, 1, 1] : A.poster((P.h + j * 5) % 8));
      }
    }

    // the platform walls: name boards, posters over benches, exits
    const wood = this.col('#7d8790'), iron = this.col('#2c2c2e');
    for (const sd of sides) {
      const near = (s, d) => P.exits.some((x) => Math.abs(x - s) < d);
      for (let sc = S.s0 + 6; sc <= S.s1 - 2; sc += 10) {
        const Lt = [0, lit(sc)], hint = this._vec(sc, 'l', -sd);
        if (C.in(sc) && !near(sc, EXIT_W + 1.4)) {
          K.patch('name', 1, 3, (i, jj, v) => { const h = ph + 1.45 + 0.45 * jj / 3; return K.P(sc + sd * (i - 0.5) * 2.4, wl(sd, h) - sd * 0.04, h, v); }, hint, [1, 1, 1], Lt, [0, 0, 1, 1]);
        }
        const sb = sc + 5;
        if (C.in(sb) && sb < S.s1 - 3 && !near(sb, EXIT_W + 1.6)) {
          K.patch('decal', 1, 3, (i, jj, v) => { const h = ph + 1.0 + 1.25 * jj / 3; return K.P(sb + sd * (i - 0.5) * 2.5, wl(sd, h) - sd * 0.04, h, v); }, hint, [1, 1, 1], [0, lit(sb)], A.poster((P.h + Math.round(sb)) % 8));
          const wq = wl(sd, ph) * sd, y = (q) => q * sd;
          K.box('plain', sb, -0.9, 0.9, y(wq - 0.55), y(wq - 0.12), ph + 0.42, ph + 0.47, wood, [0, lit(sb)]);
          K.box('plain', sb, -0.9, 0.9, y(wq - 0.2), y(wq - 0.14), ph + 0.47, ph + 0.88, wood, [0, lit(sb)]);
          for (const x of [-0.75, 0.75]) K.box('plain', sb, x - 0.03, x + 0.03, y(wq - 0.5), y(wq - 0.15), ph, ph + 0.42, iron, [0, lit(sb)]);
        }
      }
      for (const x of P.exits) if (C.in(x)) this._exit(S, P, K, x, sd, wl, hs);
    }

    // fluorescent fittings along the vault
    const lamp = this.col('#fff6e4', 1.0), metal = this.col('#c9c9c6');
    for (const lat of both ? [e + 0.6, -e - 0.6] : [lampLat]) {
      const hv = hc + Math.sqrt(R * R - (lat - cx) ** 2) - 0.12;
      const j0 = Math.max(0, Math.ceil((C.s0 - (S.s0 - 1)) / 1.6)), j1 = Math.floor((Math.min(C.s1, S.s1 + 1) - (S.s0 - 1)) / 1.6);
      for (let j = j0; j <= j1; j++) {
        const s = S.s0 - 1 + j * 1.6;
        if (!C.in(s)) continue;
        K.box('plain', s, -0.7, 0.7, lat - 0.14, lat + 0.14, hv - 0.1, hv, metal, [0, lit(s)]);
        const [q0, q1, q2, q3] = K.v;
        K.quad('glow', K.P(s - 0.66, lat - 0.1, hv - 0.105, q0), K.P(s + 0.66, lat - 0.1, hv - 0.105, q1), K.P(s + 0.66, lat + 0.1, hv - 0.105, q2), K.P(s - 0.66, lat + 0.1, hv - 0.105, q3),
          this._vec(s, 'u', -1), lamp, [0, 0], G.white);
      }
    }

    // next-train indicators, hung from the vault over the platform
    for (const si of P.ind) if (C.in(si)) for (const sd of sides) this._indicator(K, si, sd * (e + 1.5), ph + 2.25, (lat) => hc + Math.sqrt(Math.max(0, R * R - (lat - cx) ** 2)), [0, lit(si)]);
    for (const sd of sides) { this._gap(S, K, C, sd, e, (s) => [0, lit(s)]); this._monitor(S, K, C, sd, e, [0, lit(S.stop)]); }
    void T; void L;
  }

  /** MIND THE GAP stencilled on the coping every 12 m, read from the platform. */
  _gap(S, K, C, sd, e, light, s0 = S.s0, s1 = S.s1) {
    const h = S.height + 0.008, back = sd * (e + 0.29), front = sd * (e + 0.07), up = this._vec(S.s, 'u', 1), [p0, p1, p2, p3] = K.v;
    for (let sc = s0 + 5; sc <= s1 - 3; sc += 12) {
      if (!C.in(sc)) continue;
      K.quad('decal', K.P(sc + sd * 1.0, back, h, p0), K.P(sc - sd * 1.0, back, h, p1), K.P(sc - sd * 1.0, front, h, p2), K.P(sc + sd * 1.0, front, h, p3), up, [1, 1, 1], light(sc), A.gap);
    }
  }
  /** The driver's platform monitors on a post a few metres past where the cab stops, facing it. */
  _monitor(S, K, C, sd, e, Lt) {
    const s = Math.min(S.stop + 4, S.s1 - 1);
    if (!C.in(s)) return;
    const ph = S.height, lat = sd * (e + 0.55), dark = this.col('#1d1f22'), [p0, p1, p2, p3] = K.v;
    K.box('plain', s, -0.05, 0.05, lat - 0.05, lat + 0.05, ph, ph + 2.5, dark, Lt);
    K.box('plain', s, -0.25, -0.05, lat - 0.62, lat + 0.62, ph + 2.15, ph + 2.6, dark, Lt);
    for (const d of [-0.3, 0.3]) {
      K.quad('glow', K.P(s - 0.26, lat + d + 0.27, ph + 2.2, p0), K.P(s - 0.26, lat + d - 0.27, ph + 2.2, p1), K.P(s - 0.26, lat + d - 0.27, ph + 2.55, p2), K.P(s - 0.26, lat + d + 0.27, ph + 2.55, p3),
        this._vec(s, 'f', -1), this.col('#7f97a8'), [0, 0], G.white);
    }
  }

  /** An exit: an opening in the platform wall (side sd) at x with a short, brightly lit tiled passage behind it. */
  _exit(S, P, K, x, sd, wl, hs) {
    const w = this.w, ph = S.height, Lt = [0, Math.min(1.5, w.litAt(x) * 1.35)], tint = P.tint, [p0, p1, p2, p3] = K.v;
    const xa = x - EXIT_W, xb = x + EXIT_W, qf = wl(sd, ph) + sd * 3.2, inward = this._vec(x, 'l', -sd);
    K.quad('floor', K.P(xa, wl(sd, ph), ph, p0), K.P(xb, wl(sd, ph), ph, p1), K.P(xb, qf, ph, p2), K.P(xa, qf, ph, p3), this._vec(x, 'u', 1), this.fcol('#c8c2b6'), Lt);
    K.quad('tile', K.P(xa, wl(sd, hs), hs, p0), K.P(xb, wl(sd, hs), hs, p1), K.P(xb, qf, hs, p2), K.P(xa, qf, hs, p3), this._vec(x, 'u', -1), tint, Lt);
    K.quad('tile', K.P(xa, qf, ph, p0), K.P(xb, qf, ph, p1), K.P(xb, qf, hs, p2), K.P(xa, qf, hs, p3), inward, tint, Lt);
    for (const [s, m] of [[xa, 1], [xb, -1]])
      K.patch('tile', 1, 4, (i, j, v) => { const h = ph + ((hs - ph) * j) / 4; return K.P(s, i ? qf : wl(sd, h), h, v); }, this._vec(x, 'f', m), tint, Lt);
    K.quad('decal', K.P(x - sd * 0.8, qf - sd * 0.03, ph + 1.75, p0), K.P(x + sd * 0.8, qf - sd * 0.03, ph + 1.75, p1), K.P(x + sd * 0.8, qf - sd * 0.03, ph + 2.1, p2),
      K.P(x - sd * 0.8, qf - sd * 0.03, ph + 2.1, p3), inward, [1, 1, 1], Lt, A.wayout);
    // a surround in the frieze colour
    const Lw = [0, w.litAt(x)];
    for (const [s0, s1, h0, h1] of [[xa - 0.15, xa, ph, hs + 0.12], [xb, xb + 0.15, ph, hs + 0.12], [xa, xb, hs, hs + 0.12]])
      K.patch('tile', 1, 3, (i, j, v) => { const h = h0 + ((h1 - h0) * j) / 3; return K.P(i ? s1 : s0, wl(sd, h) - sd * 0.015, h, v); }, inward, P.band, Lw);
  }

  /** A dot-matrix indicator at s, centred at lat, its bottom at h0, hung from the roof (roofAt(lat) → h). */
  _indicator(K, s, lat, h0, roofAt, Lt) {
    const h1 = h0 + 0.5, dark = this.col('#141414'), [p0, p1, p2, p3] = K.v;
    K.box('plain', s, -0.06, 0.06, lat - 0.86, lat + 0.86, h0, h1, dark, Lt);
    for (const d of [-0.6, 0.6]) K.box('plain', s, -0.02, 0.02, lat + d - 0.02, lat + d + 0.02, h1, roofAt(lat + d), dark, Lt);
    const a = h0 + 0.04, b = h1 - 0.04;
    K.quad('glow', K.P(s - 0.065, lat + 0.8, a, p0), K.P(s - 0.065, lat - 0.8, a, p1), K.P(s - 0.065, lat - 0.8, b, p2), K.P(s - 0.065, lat + 0.8, b, p3), this._vec(s, 'f', -1), [1, 1, 1], [0, 0], G.board);
    K.quad('glow', K.P(s + 0.065, lat - 0.8, a, p0), K.P(s + 0.065, lat + 0.8, a, p1), K.P(s + 0.065, lat + 0.8, b, p2), K.P(s + 0.065, lat - 0.8, b, p3), this._vec(s, 'f', 1), [1, 1, 1], [0, 0], G.board);
  }

  // ---------------------------------------------------------------------------------------------- platforms
  /** The platforms at a surface or sub-surface station: [{ sd, e, W, s0, s1, ours, canopy }]. Ours from S (its width
   *  from the survey, when it has the platform), and the real ones across the other track; a sub-surface station
   *  always gets one there. */
  _plats(S, P) {
    if (P.plats) return P.plats;
    const w = this.w, r = P.r, found = [], mine = S.side === 'B' ? [1, -1] : [S.side === 'R' ? -1 : 1];
    try {
      const c = w.place(S.s, 0, 0);
      for (const f of w.survey?.query('platforms', c.x - 230, c.z - 230, c.x + 230, c.z + 230) || []) {
        let s0 = Infinity, s1 = -Infinity, lo = Infinity, hi = -Infinity, n = 0;
        for (let k = 0; k < f.xz.length; k += 2) {
          const q = w.toPath(f.xz[k], f.xz[k + 1], 30);
          if (!q || Math.abs(q.s - S.s) > 260) continue;
          n++; s0 = Math.min(s0, q.s); s1 = Math.max(s1, q.s); lo = Math.min(lo, q.lat); hi = Math.max(hi, q.lat);
        }
        if (n >= 2 && s1 - s0 >= 20) found.push({ s0, s1, lo, hi });
      }
    } catch (e) { console.warn('cab world: station survey', e); }
    // a platform mapped in pieces that overlap (an island's two faces, each with its own outline): one platform
    for (let i = 0; i < found.length; i++) for (let j = found.length - 1; j > i; j--) {
      const f = found[i], g = found[j];
      if (g.lo > f.hi || g.hi < f.lo || g.s0 > f.s1 || g.s1 < f.s0) continue;
      f.lo = Math.min(f.lo, g.lo); f.hi = Math.max(f.hi, g.hi); f.s0 = Math.min(f.s0, g.s0); f.s1 = Math.max(f.s1, g.s1);
      found.splice(j, 1); j = found.length;
    }
    const out = [];
    for (const sd of mine) {
      const f = found.find((f) => (sd > 0 ? f.lo > 0.6 && f.lo < 3.6 : f.hi < -0.6 && f.hi > -3.6) && f.s1 > S.s0 && f.s0 < S.s1);
      out.push({ sd, e: S.edge, W: f ? clamp(f.hi - f.lo, 2.5, 8) : 4, s0: S.s0, s1: S.s1, ours: true });
    }
    if (S.side !== 'B' && S.side !== 'R') {
      for (const f of found) if (f.hi < -3.6 && f.hi > -8 && f.s1 > S.s0 - 40 && f.s0 < S.s1 + 40)
        out.push({ sd: -1, e: -f.hi, W: clamp(f.hi - f.lo, 2.5, 9), s0: f.s0, s1: f.s1, ours: false });
      if (S.kind === 'sub' && !out.some((p) => p.sd < 0)) out.push({ sd: -1, e: 3.4 + S.edge, W: 4, s0: S.s0, s1: S.s1, ours: false });
    }
    for (const p of out) {
      const len = p.s1 - p.s0, cl = clamp(len * 0.4, 20, 80), cc = p.s0 + len * (0.5 + (r() - 0.5) * 0.3);
      p.canopy = S.kind === 'surface' && len >= 40 && p.W >= 2.8 ? [Math.max(p.s0 + 2, cc - cl / 2), Math.min(p.s1 - 2, cc + cl / 2)] : null;
    }
    // shared with the other builders (land.js may keep its slopes off them): lat from sd·e to sd·(e + W), s0…s1
    S.plats = out.map(({ sd, e, W, s0, s1, ours }) => ({ sd, e, W, s0, s1, ours }));
    return (P.plats = out);
  }
  /** A platform's slab: the top (with the yellow line, the coping and the white edge), the face, the back. */
  _slab(K, p, ph, bot, a, b, light, lm = [1, 1, 1, 1, 1, 0.6, 0.5, 0.5]) {
    const { sd, e, W } = p;
    const pts = [[e + W, bot], [e + W, ph], [e + 0.4, ph], [e + 0.3, ph], [e + 0.06, ph], [e, ph], [e, ph - 0.1], [e + 0.1, ph - 0.14], [e + 0.1, bot]];
    const face = this.fcol('#45413b');
    const q = this._prof(pts, [this.fcol('#8a847a'), this.fcol('#bdb8ad'), this.fcol('#e8b60c'), this.fcol('#a7a59d'), this.fcol('#f2f0ea'), face, face, face], sd, lm);
    K.add('floor', this.w.sweep({ s0: a, s1: b, profile: q.prof, colors: q.cols, step: 4, uScale: 2, vScale: 2, light }), undefined, (i) => q.lm[i % q.prof.length]);
  }
  /** The slab's ends, if they're in this chunk. */
  _caps(K, C, p, ph, bot, light) {
    const [p0, p1, p2, p3] = K.v;
    for (const [s, m] of [[p.s0, -1], [p.s1, 1]]) if (C.in(s)) {
      const x0 = p.sd * p.e, x1 = p.sd * (p.e + p.W);
      K.quad('floor', K.P(s, x0, bot, p0), K.P(s, x1, bot, p1), K.P(s, x1, ph, p2), K.P(s, x0, ph, p3), this._vec(s, 'f', m), this.fcol('#8a847a'), light(s));
    }
  }
  /** A bench with its back to q = qb (side sd), seat towards the track. */
  _bench(K, s, sd, qb, ph, Lt, col = this.col('#7d8790')) {
    const y = (q) => q * sd, iron = this.col('#2c2c2e');
    K.box('plain', s, -0.9, 0.9, y(qb - 0.45), y(qb - 0.02), ph + 0.42, ph + 0.47, col, Lt);
    K.box('plain', s, -0.9, 0.9, y(qb - 0.08), y(qb - 0.02), ph + 0.47, ph + 0.88, col, Lt);
    for (const x of [-0.75, 0.75]) K.box('plain', s, x - 0.03, x + 0.03, y(qb - 0.4), y(qb - 0.05), ph, ph + 0.42, iron, Lt);
  }
  /** A name board on the side sd, centred at s, its face at lat (signed), from h0 to h0 + 0.45, facing the track. */
  _nameBoard(K, s, sd, lat, h0, Lt) {
    K.patch('name', 1, 1, (i, j, v) => K.P(s + sd * (i - 0.5) * 2.4, lat, h0 + 0.45 * j, v), this._vec(s, 'l', -sd), [1, 1, 1], Lt, [0, 0, 1, 1]);
  }

  // ---------------------------------------------------------------------------------------------- surface
  _surface(S, P, K, a, b, C) {
    const w = this.w, ph = S.height, plats = this._plats(S, P), [p0, p1, p2, p3] = K.v;
    const day = [1, 0], shade = [0.5, 0], green = this.col('#26402f'), roof = this.col('#5b5f63'), cream = this.col('#e6dfcc');
    const lampCol = this.col('#fff1d2');
    for (const p of plats) {
      const { sd, e, W } = p, y = (q) => q * sd, can = p.canopy, len = p.s1 - p.s0;
      const under = (s) => can && s > can[0] - 0.5 && s < can[1] + 0.5, light = (s) => (under(s) ? shade : day);
      const pa = Math.max(a, p.s0), pb = Math.min(b, p.s1);
      // (down to 2.2 m below the rail: on an embankment the platform stands on its own walls)
      if (pb > pa) this._slab(K, p, ph, -2.2, pa, pb, light, [1, 1, 1, 1, 1, 1, 1, 1]);
      // the ends: a ramp down to the ground, its edge painted white, a gate across its head
      for (const [sE, m] of [[p.s0, -1], [p.s1, 1]]) if (C.in(sE)) {
        const rl = ramp(ph), sR = sE + m * rl, top = this.fcol('#9b968c'), fc = this.fcol('#45413b'), wht = this.fcol('#e9e6de');
        // (the floor texture at the slab's scale, 2 m a repeat: without uvs, a quad's all one texel)
        for (const [q0, q1, col] of [[e, e + 0.1, wht], [e + 0.1, e + W, top]])
          K.quad('floor', K.P(sE, y(q0), ph, p0), K.P(sE, y(q1), ph, p1), K.P(sR, y(q1), -0.3, p2), K.P(sR, y(q0), -0.3, p3), this._vec(sE, 'u', 1), col, day,
            [q0 / 2, 0, q1 / 2, rl / 2]);
        for (const [q, hs] of [[e, -sd], [e + W, sd]])
          K.quad('floor', K.P(sE, y(q), ph, p0), K.P(sR, y(q), -0.3, p1), K.P(sR, y(q), -2.2, p2), K.P(sE, y(q), -2.2, p3), this._vec(sE, 'l', hs), fc, day,
            [0, 0, rl / 2, (ph + 2.2) / 2]);
        // the gate: posts, a top rail and a middle one, from clear of the edge to the back fence
        const sG = sE - m * 0.15, g0 = e + 0.5, g1 = e + W - 0.06;
        for (const q of [g0, (g0 + g1) / 2, g1]) K.box('plain', sG, -0.04, 0.04, y(q) - 0.04, y(q) + 0.04, ph, ph + 1.15, green, day);
        for (const h of [0.55, 1.1]) K.box('plain', sG, -0.025, 0.025, y(g0), y(g1), ph + h, ph + h + 0.05, green, day);
      }
      // the back fence: posts and two rails
      const qf = e + W - 0.06;
      for (let s = p.s0 + 0.5; s < p.s1 - 0.5; s += 2.5) if (C.in(s)) K.box('plain', s, -0.04, 0.04, y(qf) - 0.04, y(qf) + 0.04, ph, ph + 1.6, green, light(s));
      const fa = Math.max(a, p.s0 + 0.5), fb = Math.min(b, p.s1 - 0.5);
      if (fb > fa) for (const h of [0.45, 1.45]) {
        const rail = [[qf + 0.02, ph + h + 0.06], [qf - 0.02, ph + h + 0.06], [qf - 0.02, ph + h], [qf + 0.02, ph + h]].map(([q, hh]) => [q * sd, hh]);
        if (sd < 0) rail.reverse();
        K.add('plain', w.sweep({ s0: fa, s1: fb, profile: rail, closed: true, step: 5, light }), green);
      }
      // the canopy: posts, a ridged roof, a valance along the front
      if (can && can[1] > a && can[0] < b) {
        const ca = Math.max(a, can[0]), cb = Math.min(b, can[1]), qp = e + W * 0.6;
        const top = this._prof([[e + W + 0.2, ph + 3.5], [qp, ph + 3.9], [e + 0.35, ph + 3.4]], [roof, roof], sd);
        K.add('plain', w.sweep({ s0: ca, s1: cb, profile: top.prof, colors: top.cols, step: 4, light: day }));
        const und = this._prof([[e + 0.35, ph + 3.36], [qp, ph + 3.84], [e + W + 0.2, ph + 3.44]], [cream, cream], sd);
        K.add('plain', w.sweep({ s0: ca, s1: cb, profile: und.prof, colors: und.cols, step: 4, light: [0.8, 0.3] }));
        for (let s = can[0]; s < can[1] - 0.05; s += 2) if (C.in(s)) {
          const s2 = Math.min(s + 2, can[1]), q = sd * (e + 0.33), [sA, sB] = sd > 0 ? [s, s2] : [s2, s];
          K.quad('decal', K.P(sA, q, ph + 2.85, p0), K.P(sB, q, ph + 2.85, p1), K.P(sB, q, ph + 3.42, p2), K.P(sA, q, ph + 3.42, p3), this._vec(s, 'l', -sd), [1, 1, 1], day, A.valance);
        }
        for (let s = can[0] + 2; s < can[1]; s += 6) if (C.in(s)) {
          K.box('plain', s, -0.07, 0.07, y(qp) - 0.07, y(qp) + 0.07, ph, ph + 3.84, green, shade);
          K.box('plain', s + 3, -0.35, 0.35, y(qp - 0.9) - 0.1, y(qp - 0.9) + 0.1, ph + 3.45, ph + 3.55, roof, shade);
          K.quad('glow', K.P(s + 2.7, y(qp - 0.97), ph + 3.44, p0), K.P(s + 3.3, y(qp - 0.97), ph + 3.44, p1), K.P(s + 3.3, y(qp - 0.83), ph + 3.44, p2), K.P(s + 2.7, y(qp - 0.83), ph + 3.44, p3),
            this._vec(s, 'u', -1), lampCol, [0, 0], G.white);
        }
      }
      // name boards on posts, lamp posts, benches
      const qb = e + W - 0.35;
      for (let s = p.s0 + 8; s < p.s1 - 4; s += 18) if (C.in(s)) {
        for (const x of [-1.15, 1.15]) K.box('plain', s + x, -0.04, 0.04, y(qb) - 0.04, y(qb) + 0.04, ph, ph + 2.4, green, light(s));
        K.box('plain', s, -1.25, 1.25, y(qb) - 0.02, y(qb) + 0.02, ph + 1.88, ph + 2.4, green, light(s));
        this._nameBoard(K, s, sd, y(qb - 0.03), ph + 1.92, light(s));
      }
      for (let s = p.s0 + 3; s < p.s1 - 2; s += 15) if (C.in(s) && !under(s)) {
        const q0 = e + W - 0.5, q1 = e + W - 1.3;
        K.box('plain', s, -0.05, 0.05, y(q0) - 0.05, y(q0) + 0.05, ph, ph + 4.05, green, day);
        K.box('plain', s, -0.03, 0.03, Math.min(y(q0), y(q1)), Math.max(y(q0), y(q1)), ph + 3.95, ph + 4.0, green, day);
        K.box('plain', s, -0.28, 0.28, y(q1) - 0.12, y(q1) + 0.12, ph + 3.83, ph + 3.97, green, day);
        K.quad('glow', K.P(s - 0.25, y(q1) - 0.1, ph + 3.825, p0), K.P(s + 0.25, y(q1) - 0.1, ph + 3.825, p1), K.P(s + 0.25, y(q1) + 0.1, ph + 3.825, p2), K.P(s - 0.25, y(q1) + 0.1, ph + 3.825, p3),
          this._vec(s, 'u', -1), lampCol, [0, 0], G.white);
      }
      for (let s = p.s0 + 12; s < p.s1 - 4; s += 15) if (C.in(s)) this._bench(K, s, sd, e + W - 0.1, ph, light(s), this.col('#3d5a45'));
      // a waiting shelter on ours, past the canopy
      const sh = can ? can[1] + 9 : p.s0 + len * 0.5;
      if (p.ours && len >= 50 && sh < p.s1 - 5 && C.in(sh)) {
        const fr = this.col('#3a3f44'), gl = this.col('#8fa6b0'), qa = e + W - 1.7, qz = e + W - 0.15, lo = Math.min(y(qa), y(qz)), hi = Math.max(y(qa), y(qz));
        K.box('plain', sh, -2, 2, y(qz) - 0.05, y(qz) + 0.05, ph, ph + 2.4, gl, day);
        for (const x of [-2, 2]) K.box('plain', sh, x - 0.05, x + 0.05, lo, hi, ph, ph + 2.4, gl, day);
        K.box('plain', sh, -2.2, 2.2, lo - 0.15, hi + 0.1, ph + 2.4, ph + 2.52, fr, day);
        this._bench(K, sh, sd, qz - 0.05, ph, shade);
      }
      if (p.ours) { this._gap(S, K, C, sd, e, light, p.s0, p.s1); }
    }
    // a footbridge at the bigger stations
    const sf = S.s0 + (S.s1 - S.s0) * 0.3;
    if (C.in(sf) && (plats.length >= 2 || S.s1 - S.s0 >= 130)) {
      const L = plats.filter((p) => p.sd > 0), R = plats.filter((p) => p.sd < 0);
      const ql = L.length ? Math.max(...L.map((p) => p.e + p.W)) - 0.9 : 4.0, qr = R.length ? -Math.max(...R.map((p) => p.e + p.W)) + 0.9 : -7.4;
      const st = this.col('#3d5c48'), tw = this.col('#b9b3a6'), h0 = ph + 5.0;
      K.box('plain', sf, -1.1, 1.1, qr, ql, h0, h0 + 0.25, st, [0.8, 0]);
      for (const x of [-1.1, 1.0]) K.box('plain', sf, x, x + 0.1, qr, ql, h0 + 0.25, h0 + 1.5, st, day);
      K.box('plain', sf, -1.25, 1.25, qr - 0.2, ql + 0.2, h0 + 2.5, h0 + 2.62, roof, day);
      for (const x of [-1.05, 1.05]) for (const q of [qr + 0.1, ql - 0.1]) K.box('plain', sf + x, -0.05, 0.05, q - 0.05, q + 0.05, h0 + 1.5, h0 + 2.5, st, day);
      // stair towers (down to the ground where no platform's under them), glazed at the bridge's level
      const glass = this.col('#33434c');
      for (const q of [ql, qr]) {
        const base = (q > 0 ? L.length : R.length) ? ph : -2.2;
        K.box('plain', sf, -1.3, 1.3, q - 0.8, q + 0.8, base, h0 + 2.62, tw, day);
        K.box('plain', sf, -1.33, 1.33, q - 0.83, q + 0.83, h0 + 0.3, h0 + 2.2, glass, day);
        K.box('plain', sf, -1.4, 1.4, q - 0.9, q + 0.9, h0 + 2.62, h0 + 2.75, roof, day);
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- sub-surface
  _sub(S, P, K, a, b, C) {
    const w = this.w, ph = S.height, plats = this._plats(S, P), lt = (s) => w.lightAt(s), [p0, p1, p2, p3] = K.v;
    const L = plats.filter((p) => p.sd > 0), R = plats.filter((p) => p.sd < 0);
    const qL = L.length ? Math.max(...L.map((p) => p.e + p.W)) : BOX.l + 0.4, qR = R.length ? -Math.max(...R.map((p) => p.e + p.W)) : BOX.r - 0.4;
    const hR = Math.max(ph + 4.0, BOX.t + 0.4), brick = [1, 1, 1], dado = this.col('#cfc6b0', 0.75), soot = this.col('#2f2d2a');
    const steel = this.col('#3f4448'), lampCol = this.col('#fff6e4'), metal = this.col('#c9c9c6');
    if (b > a) {
      const bl = L.length ? ph : FL, br = R.length ? ph : FL;
      const left = this._prof([[qL, hR], [qL, ph + 1.0], [qL, bl]], [brick, dado], 1), right = this._prof([[-qR, hR], [-qR, ph + 1.0], [-qR, br]], [brick, dado], -1);
      for (const q of [left, right]) K.add('brick', w.sweep({ s0: a, s1: b, profile: q.prof, colors: q.cols, step: 4, uScale: 1.8, vScale: 1.8 }));
      K.add('plain', w.sweep({ s0: a, s1: b, profile: [[qR, hR], [qL, hR]], step: 4 }), soot, () => 0.6);
      for (const p of plats) { const pa = Math.max(a, p.s0 - 3), pb = Math.min(b, p.s1 + 3); if (pb > pa) this._slab(K, { ...p, s0: S.s0 - 3, s1: S.s1 + 3 }, ph, FL, pa, pb); }
      const fl = this.fcol('#2e2b28'), eL = L.length ? Math.min(...L.map((p) => p.e)) + 0.1 : BOX.l, eR = R.length ? Math.min(...R.map((p) => p.e)) + 0.1 : -BOX.r;
      for (const pr of [[[eL, FL], [0.9, FL]], [[-0.9, FL], [-eR, FL]]]) K.add('floor', w.sweep({ s0: a, s1: b, profile: pr, step: 4, uScale: 2, vScale: 2, colors: [fl, fl] }), undefined, () => 0.45);
    }
    // girders across the roof
    for (let s = Math.ceil((C.s0 - S.s0) / 4) * 4 + S.s0; s < C.s1; s += 4) if (s >= S.s0 - 3 && s <= S.s1 + 3) K.box('plain', s, -0.14, 0.14, qR, qL, hR - 0.45, hR, steel, lt(s));
    // the end walls, open where the covered way goes on
    for (const [sE, dir] of [[S.s0 - 3, 1], [S.s1 + 3, -1]]) if (C.in(sE)) {
      const bot = BOX.b - 0.3, hole = boxHole().map(([x, h]) => [clamp(x, qR + 0.15, qL - 0.15), h]);
      K.shape('brick', sE, [[qR, bot], [qL, bot], [qL, hR], [qR, hR]], [hole], dir, brick, lt(sE), 1.8);
    }
    // per platform: lamps, name boards and posters on the back wall, benches
    for (const p of plats) {
      const { sd, e, W } = p, qw = e + W, y = (q) => q * sd, hint = (s) => this._vec(s, 'l', -sd);
      for (let s = S.s0 - 1; s <= S.s1 + 1; s += 3) if (C.in(s)) {
        const lat = y(e + 1.3), hv = hR - 0.85;
        K.box('plain', s, -0.6, 0.6, lat - 0.13, lat + 0.13, hv, hv + 0.1, metal, lt(s));
        K.box('plain', s, -0.01, 0.01, lat - 0.01, lat + 0.01, hv + 0.1, hR - 0.45, steel, lt(s));
        K.quad('glow', K.P(s - 0.56, lat - 0.09, hv - 0.005, p0), K.P(s + 0.56, lat - 0.09, hv - 0.005, p1), K.P(s + 0.56, lat + 0.09, hv - 0.005, p2), K.P(s - 0.56, lat + 0.09, hv - 0.005, p3),
          this._vec(s, 'u', -1), lampCol, [0, 0], G.white);
      }
      for (let s = p.s0 + 5; s < p.s1 - 3; s += 12) {
        if (C.in(s)) this._nameBoard(K, s, sd, y(qw - 0.03), ph + 1.6, lt(s));
        const sp = s + 6;
        if (C.in(sp) && sp < p.s1 - 3) {
          K.patch('decal', 1, 1, (i, j, v) => K.P(sp + sd * (i - 0.5) * 2.6, y(qw - 0.03), ph + 0.95 + 1.3 * j, v), hint(sp), [1, 1, 1], lt(sp), A.poster((P.h + Math.round(sp)) % 8));
          this._bench(K, sp, sd, qw - 0.05, ph, lt(sp));
        }
      }
      this._caps(K, C, { ...p, s0: S.s0 - 3, s1: S.s1 + 3 }, ph, FL, lt);
      if (p.ours) {
        this._gap(S, K, C, sd, e, lt);
        this._monitor(S, K, C, sd, e, lt(S.stop));
        for (const si of P.ind) if (C.in(si)) this._indicator(K, si, y(e + 1.6), ph + 2.35, () => hR - 0.45, lt(si));
      }
    }
  }
}
// m: the covered way (tunnel.js): walls at lat l and r from b up, then a flat roof at `flat` or a segmental arch
// (springing `spring`, crown `crown`), whichever its span drew. The end walls' opening is inside both.
// the covered way's section, as tunnel.js builds it (its walls go down to h −0.6)
const BOX = { l: TB.WL, r: TB.WR, b: -0.6, t: TB.CROWN, flat: TB.HT, spring: TB.HS, crown: TB.CROWN };
function boxHole() {
  const { l, r, b, flat, spring, crown } = BOX, c = (l - r) / 2, f = crown - spring, R = (c * c + f * f) / (2 * f), yc = crown - R, mid = (l + r) / 2;
  const pts = [[r, b], [l, b]];
  for (let k = 0; k <= 24; k++) { const lat = l + ((r - l) * k) / 24; pts.push([lat, Math.min(flat, yc + Math.sqrt(Math.max(0, R * R - (lat - mid) ** 2)))]); }
  return pts;
}
