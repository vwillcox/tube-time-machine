// The cab ride's track (a builder for js/cab/world.js): the ridden track and its neighbours.
// - Running rails with a real profile (head, web, foot; 1435 mm gauge), polished on the head, rusty below.
// - Sleepers (instanced): concrete on ballast in the open, timber set in the concrete bed in a tube.
// - London Underground's four-rail system: the negative rail centred between the running rails and the positive rail
//   406 mm outside one of them (away from the platform; else on the left), both on insulator pots. Not on the DLR,
//   the Overground or the Elizabeth line.
// - Ballast shoulders and a concrete cable trough in the open; the line's other track to the right (OpenStreetMap's,
//   else 3.4 m over); other railway tracks within ~25 m, from OpenStreetMap (not those on a bridge of their own
//   where we aren't: a flyover isn't at our level), each a few mm lower than the one nearer ours, so overlapping beds
//   and sleepers never lie level and flicker through each other.
// - Points (js/cab/track-points.js): a track that runs in to meet ours (or another) is drawn right in to the toe, the
//   tracks share long timbers where they're closer than a sleeper's length, with switch blades from the toe (set for
//   our route) and check and wing rails at each crossing.
// - Signals (js/cab/track-signals.js) and, on the Overground and the Elizabeth line, overhead wires (track-ohle.js).
// Everything of one chunk is merged by kind: about 6–12 draw calls a chunk. The chunk's meshes are moved to a local
// origin (track-kit.js rebase), and its rails and wires never get thinner than about a pixel (widen): both against
// flicker as the train moves.
import { merge, instanced, canvasTex, rng, speckle, lightCache, envSegs, cutStations, hash, Reaper, frameSampler, multiSweep, rebase, Parts, widen, pushMatrix as push } from './track-kit.js';
import { Signals } from './track-signals.js';
import { ohle } from './track-ohle.js';
import { points, switches, LB } from './track-points.js';

const RC = 0.7535;                    // m: the running rails' head centres from the track's centre (1435 mm gauge)
const POS_LAT = 1.124, POS_TOP = 0.076, NEG_TOP = 0.038;   // the conductor rails (LU: 16 in out, 3 in and 1½ in up)
const SLEEPER = 0.7;                  // m between sleepers
// the ballast bed: shoulders down to the formation (ours a little wider on the left), the sleepers bedded in its top
const BED = [[3.05, -0.6], [1.75, -0.19], [-1.75, -0.19], [-2.95, -0.6]], BED_O = [[2.95, -0.6], [1.75, -0.19], [-1.75, -0.19], [-2.95, -0.6]];
const OTHER = -3.4;                   // the line's other track, where nothing better is known
// a flat-bottom rail, offsets from the head's centre (lat, h), clockwise seen from behind (faces out)
const RAIL = [[0.0355, -0.008], [0.026, 0], [-0.026, 0], [-0.0355, -0.008], [-0.0355, -0.040], [-0.010, -0.052],
  [-0.009, -0.128], [-0.050, -0.150], [-0.070, -0.153], [-0.070, -0.162], [0.070, -0.162], [0.070, -0.153],
  [0.050, -0.150], [0.009, -0.128], [0.010, -0.052], [0.0355, -0.040]];
const HEAD = [0.62, 0.62, 0.63], GAUGE = [0.42, 0.40, 0.38], RUST = [0.26, 0.17, 0.12];
const RAIL_COL = [GAUGE, HEAD, HEAD, GAUGE, GAUGE, RUST, RUST, RUST, RUST, RUST, RUST, RUST, RUST, RUST, RUST, GAUGE];
// a plain rail for the tracks alongside
const RAIL_LO = [[0.035, 0], [-0.035, 0], [-0.035, -0.15], [0.035, -0.15]], RAIL_LO_COL = [HEAD, HEAD, RUST, RUST];
// closed track's: rusted through, head and all
const RAIL_OLD_COL = [[0.34, 0.19, 0.11], [0.34, 0.19, 0.11], [0.2, 0.12, 0.08], [0.2, 0.12, 0.08]];
const GHOST_CLEAR = 2.9;              // m: closed track's drawn only this far from ours and any other track's centre
const GHOST_FAR = 26;                 // m: and no further off than this (past it, it's long since built over, or out of sight)
// a conductor rail (top at 0), and its colours: worn bright on top, dull steel below
const CON = [[0.036, -0.006], [0.03, 0], [-0.03, 0], [-0.036, -0.006], [-0.036, -0.09], [0.036, -0.09]];
const CON_TOP = [0.55, 0.55, 0.55], CON_SIDE = [0.30, 0.29, 0.28];
const CON_COL = [CON_SIDE, CON_TOP, CON_TOP, CON_SIDE, CON_SIDE, CON_SIDE];
const CON_CLEAR = 2.9, CON_STOP = 4;  // m: conductor rails stop CON_STOP short of another track this near
const PAD = LB + 2;                   // m: tracks are looked for this far past a chunk's ends (a switch blade there may reach in)

/** The stretches [[x, y]] of list less those of gaps. */
function subtract(list, gaps) {
  let out = list;
  for (const [c0, c1] of gaps) {
    const next = [];
    for (const [x, y] of out) {
      if (c1 <= x || c0 >= y) { next.push([x, y]); continue; }
      if (c0 > x) next.push([x, c0]);
      if (c1 < y) next.push([c1, y]);
    }
    out = next;
  }
  return out;
}
/** Where track t's conductor rails stop, in [a, b]: wherever another of ts comes within CON_CLEAR of it (points and
 *  crossings: real conductor rails are gapped there, the wheels and the shoes crossing over), and CON_STOP either side. */
function conGaps(t, ts, a, b) {
  const out = [];
  let g0 = null;
  for (let s = a; ; s = Math.min(b, s + 1.5)) {
    const l = t.lat(s), near = ts.some((u) => u !== t && s >= u.a && s <= u.b && Math.abs(u.lat(s) - l) < CON_CLEAR);
    if (near && g0 === null) g0 = s;
    else if (!near && g0 !== null) { out.push([g0 - CON_STOP, s + CON_STOP]); g0 = null; }
    if (s >= b) break;
  }
  if (g0 !== null) out.push([g0 - CON_STOP, b + CON_STOP]);
  return out;
}

export default class Track {
  constructor(world) {
    this.w = world;
    this.o = { p: new world.THREE.Vector3(), f: new world.THREE.Vector3(), l: new world.THREE.Vector3(), u: new world.THREE.Vector3() };
    // the fourth rail: London Underground lines only
    this.fourth = !(world.kind === 'dlr' || world.kind === 'rail' || world.L === 'elizabeth' || world.L === 'tflrail');
    this.ohle = world.kind === 'rail' || world.L === 'elizabeth' || world.L === 'tflrail';
    this.signals = new Signals(world);
    this.reaper = new Reaper();
  }

  // ------------------------------------------------------------------------------------------ materials
  _mats() {
    const w = this.w;
    if (this.M) return this.M;
    // (rails far off are kept about a pixel wide, so they don't break up and crawl as the train moves: widen)
    const rail = w.mat('track-rail', (T) => w.lit(widen(new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.32 }), 0.0008, 'track-rail')));
    const conc = w.mat('track-sleeper-concrete', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x7c776f, roughness: 0.95 })));
    const timber = w.mat('track-sleeper-timber', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x3a3029, roughness: 1 })));
    const pot = w.mat('track-insulator', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x8f8b83, roughness: 0.6 })));
    const ballast = w.mat('track-ballast', (T) => w.lit(new T.MeshStandardMaterial({ map: this._ballastTex(T), roughness: 1 })));
    const trough = w.mat('track-trough', (T) => w.lit(new T.MeshStandardMaterial({ map: this._troughTex(T), roughness: 0.95 })));
    const bed = w.mat('track-bed', (T) => w.lit(new T.MeshStandardMaterial({ map: this._bedTex(T), roughness: 1 })));
    return (this.M = { rail, conc, timber, pot, ballast, trough, bed });
  }
  _ballastTex(T) {
    return this.w.tex('track-ballast', (T) => canvasTex(T, 256, 256, (x, W, H) => {
      const r = rng(7);
      x.fillStyle = '#433d36'; x.fillRect(0, 0, W, H);
      // stones: grey, buff and rust-stained, with a dark gap below each
      for (let i = 0; i < 2600; i++) {
        const px = r() * W, py = r() * H, s = 2 + r() * 5, t = r();
        const c = t < 0.55 ? 58 + r() * 62 : t < 0.8 ? 80 + r() * 45 : 55 + r() * 40;
        x.fillStyle = `rgba(20,18,16,0.5)`; x.fillRect(px + 1, py + 1, s, s * 0.8);
        x.fillStyle = t < 0.8 ? `rgb(${c},${c * 0.96},${c * 0.9})` : `rgb(${c * 1.2},${c * 0.82},${c * 0.58})`;
        x.fillRect(px, py, s, s * 0.8);
      }
    }));
  }
  _troughTex(T) {
    return this.w.tex('track-trough', (T) => canvasTex(T, 64, 64, (x, W, H) => {
      const r = rng(3);
      x.fillStyle = '#8f8b84'; x.fillRect(0, 0, W, H);
      speckle(x, W, H, 300, 2, (r) => `rgba(${60 + r() * 80},${60 + r() * 75},${60 + r() * 70},0.35)`, r);
      x.fillStyle = 'rgba(30,28,26,0.85)'; x.fillRect(0, 0, W, 2);          // the joint between lids (v: along the line)
    }));
  }
  _bedTex(T) {
    return this.w.tex('track-bed', (T) => canvasTex(T, 128, 128, (x, W, H) => {
      const r = rng(11);
      x.fillStyle = '#4a4641'; x.fillRect(0, 0, W, H);
      speckle(x, W, H, 900, 2, (r) => `rgba(${30 + r() * 60},${28 + r() * 55},${26 + r() * 50},0.5)`, r);
      for (let i = 0; i < 6; i++) { x.fillStyle = `rgba(20,18,15,${0.15 + r() * 0.2})`; x.fillRect(r() * W, 0, 6 + r() * 20, H); }
    }));
  }
  _geos() {
    if (this.G) return this.G;
    const T = this.w.THREE;
    const sleeper = new T.BoxGeometry(0.26, 0.16, 2.5); sleeper.translate(0, -0.08, 0);   // top at 0
    const pot = new T.CylinderGeometry(0.05, 0.062, 1, 8); pot.translate(0, 0.5, 0);      // unit height, base at 0
    return (this.G = { sleeper, pot });
  }

  // ------------------------------------------------------------------------------------------ a chunk
  build({ s0, s1 }) {
    const w = this.w, T = w.THREE, M = this._mats(), G = this._geos(), g = new T.Group();
    const L = lightCache(w);
    const segs = envSegs(w, s0, s1);
    if (!segs.length) return null;
    const rails = [], ballast = [], trough = [], bed = [];
    const tracks = [];                // other tracks: { a, b, lat(s), con }
    const fr = (this._fr = frameSampler(w, s0, s1));   // frames along the chunk, cheaper than world.frame
    // OpenStreetMap's tracks, if any of the chunk's in the open, from a little past its ends; and the switches among
    // them and ours (their blades in the tracks' blades, ours in this._bl), toes up to a blade's length beyond
    const osm = segs.some((sg) => sg.env === 'open' || sg.env === 'bridge') ? this._osm(s0 - PAD, s1 + PAD) : [];
    const oursP = [];
    for (const sg of envSegs(w, s0 - PAD, s1 + PAD)) if (sg.env === 'open' || sg.env === 'bridge') {
      const last = oursP[oursP.length - 1];
      if (last && Math.abs(last.b - sg.a) < 0.01) last.b = sg.b; else oursP.push({ a: sg.a, b: sg.b, lat: () => 0, ours: true });
    }
    const sw = osm.length ? switches([...oursP, ...osm], s0 - LB, s1 + LB) : [];
    this._bl = oursP.flatMap((t) => t.blades || []);
    for (const sg of segs) {
      const { a, b, env } = sg;
      // (ours: rails and conductor rails, below, once the tracks meeting it are known)
      // the beds
      const stn = this._stationIn(a, b);
      if (env === 'open' || env === 'bridge') {
        ballast.push(multiSweep(w, { s0: a, s1: b, step: 4, light: L, fr, loops: [{ profile: BED }] }));
        if (env === 'open') trough.push(w.sweep({ s0: a, s1: b, step: 4, light: L, vScale: 0.9, profile: [[4.15, -0.62], [4.15, -0.42], [3.82, -0.42], [3.82, -0.62]] }));
        // (looked for once a chunk, then cut to each open stretch)
        for (const t of osm) if (t.b > a + 0.5 && t.a < b - 0.5) tracks.push(t.a >= a && t.b <= b ? t : { ...t, a: Math.max(a, t.a), b: Math.min(b, t.b) });
        // the line's other track where OpenStreetMap has none
        for (const [x, y] of this._gaps(a, b, tracks)) tracks.push({ a: x, b: y, lat: () => OTHER, con: this.fourth, mine: true });
      } else if (env === 'box') {
        for (const [x, y] of cutStations(w, a, b)) ballast.push(w.sweep({ s0: x, s1: y, step: 4, light: L, profile: [[2.3, -0.2], [-5.75, -0.2]] }));
        tracks.push({ a, b, lat: () => OTHER, con: this.fourth, mine: true });
      }
      // underground platforms: a pit between the rails (the tunnel builder leaves the station spans out)
      for (const [x, y, S] of stn) {
        if (S.kind === 'surface') continue;
        // the station builder floors the rest at −0.32 and leaves |lat| < 0.9 open for this
        const prof = [[0.9, -0.32], [0.6, -0.32], [0.58, -1.0], [-0.58, -1.0], [-0.6, -0.32], [-0.9, -0.32]];
        bed.push(w.sweep({ s0: x, s1: y, step: 4, light: L, profile: prof }));
      }
      // (in a tube, the tunnel builder lays the concrete bed)
    }
    // the other tracks' rails and beds. Beds and sleepers overlap where tracks run close or meet: each track sits a
    // little lower than the one before it (nearest ours first), so no two are level (they'd flicker through each other)
    const rank = tracks.map((t) => [Math.abs(t.lat((t.a + t.b) / 2)), t]).sort((p, q) => p[0] - q[0]);
    rank.forEach(([, t], i) => { t.dh = -0.005 * Math.min(i + 1, 7); });
    // conductor rails (ours and theirs) stop short of points and crossings, as the real ones do
    const ourT = { a: s0, b: s1, lat: () => 0 };
    this._cg = [];
    if (this.fourth && tracks.length) {
      const all = [ourT, ...tracks];
      this._cg = conGaps(ourT, all, s0, s1);
      for (const t of tracks) if (t.con) t.cg = conGaps(t, all, t.a, t.b);
    }
    for (const sg of segs) this._track(rails, sg.a, sg.b, null, L, { side: this.fourth ? (s) => this._posSide(s) : null, gaps: this._cg, blades: this._bl });
    for (const t of tracks) {
      this._track(rails, t.a, t.b, t.lat, L, { simple: !t.mine, side: t.con ? () => -1 : null, dh: t.dh, gaps: t.cg, blades: t.blades });
      if (!t.mine || this.w.envAt((t.a + t.b) / 2) === 'open') ballast.push(multiSweep(w, { s0: t.a, s1: t.b, step: 6, light: L, fr,
        shift: (s) => ({ lat: t.lat(s), h: t.dh - 0.008 }), loops: [{ profile: BED_O }] }));
    }
    // closed track (world.ghostTracks): rusty rails on an overgrown bed, sleepers missing here and there
    const ghost = this._ghostSpans(segs, tracks), gbed = [], gsl = [];
    for (const [x, y, gt] of ghost) {
      const hAt = this._ghostH(gt);
      rails.push(multiSweep(w, { s0: x, s1: y, step: 4, light: L, fr, axis: true, shift: (s) => ({ lat: gt.lat(s), h: hAt(s) }),
        loops: [RC, -RC].map((c) => ({ closed: true, colors: RAIL_OLD_COL, profile: RAIL_LO.map(([p, q]) => [c + p, q]) })) }));
      // (the bed's top 0.13 m under the rails': just proud of the ground, which the rails' feet are 0.15 m over)
      gbed.push(multiSweep(w, { s0: x, s1: y, step: 6, light: L, fr, shift: (s) => ({ lat: gt.lat(s), h: hAt(s) + 0.06 }), loops: [{ profile: BED_O }] }));
      for (let n = Math.ceil(x / SLEEPER); n * SLEEPER < y; n++) if (hash(n * 1.7 + 0.3) > 0.22) gsl.push([n * SLEEPER, gt.lat(n * SLEEPER), hAt(n * SLEEPER)]);
    }
    // points and crossings: where tracks (ours among them, in the open) meet or cross
    const pts = new Parts();
    const ours = segs.filter((sg) => sg.env === 'open' || sg.env === 'bridge').map((sg) => ({ a: sg.a, b: sg.b, lat: () => 0, dh: 0 }));
    const prof = (t) => (t.ours || t.mine ? [RAIL, RAIL_COL] : [RAIL_LO, RAIL_LO_COL]);
    if (tracks.length || sw.length) points(w, [...ours, ...tracks], s0, s1, rails, pts, L, fr, sw, prof);
    const add = (geo, mat) => { if (geo) g.add(new T.Mesh(geo, mat)); };
    add(pts.geometry(T), w.mat('track-points-steel', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x55524d, roughness: 0.7, metalness: 0.3 }))));
    add(merge(T, rails), M.rail);
    add(merge(T, ballast), M.ballast);
    add(merge(T, trough), M.trough);
    add(merge(T, bed), M.bed);
    if (gbed.length) add(merge(T, gbed), w.mat('track-ghost-bed', (T) => w.lit(new T.MeshStandardMaterial({ map: this._ballastTex(T), color: 0x7f8c58, roughness: 1 }))));
    this._sleepers(g, segs, tracks, L, gsl);
    this.signals.build(g, s0, s1, L, tracks);
    if (this.ohle) ohle(w, g, segs, tracks, L, fr);
    rebase(g, w.place((s0 + s1) / 2, 0, 0));          // no flicker from 32-bit rounding far from the world's origin
    return this.reaper.keep(g);
  }

  /** A track's rails along [a, b] at lat(s) (null: ours, 0), in one sweep: the running rails (simple: a plain
   *  section, for tracks alongside) and, given side(s) (+1 left, −1 right), the negative rail in the middle and the
   *  positive rail outside, with a gap where it changes sides; both stopping short of the stretches gaps (points).
   *  A running rail's left out where blades ([[x, y, side]]) has a switch blade in its place (track-points.js). */
  _track(out, a, b, lat, L, { simple = false, side = null, dh = 0, gaps = null, blades = null } = {}) {
    if (b - a < 0.2) return;
    const shift = lat ? (s) => ({ lat: lat(s), h: dh }) : undefined;
    const [P, C] = simple ? [RAIL_LO, RAIL_LO_COL] : [RAIL, RAIL_COL];
    const run = [RC, -RC].map((c) => ({ closed: true, colors: C, profile: P.map(([x, y]) => [c + x, y]) }));
    const pos = (sd) => ({ closed: true, colors: CON_COL, profile: CON.map(([x, y]) => [sd * POS_LAT + x, y + POS_TOP]) });
    const neg = { closed: true, colors: CON_COL, profile: CON.map(([x, y]) => [x, y + NEG_TOP]) };
    const fr = this._fr;
    const bl = blades ? blades.filter(([x, y]) => y > a && x < b) : [];
    const cons = side ? subtract([[a, b]], gaps || []).filter(([x, y]) => y - x > 1) : [];
    // all one stretch, no blades: the conductor rails in the running rails' sweep (if the positive one doesn't change sides)
    const whole = !bl.length && cons.length === 1 && cons[0][0] === a && cons[0][1] === b, runs = whole ? this._sideRuns(a, b, side) : [];
    const one = whole && runs.length === 1 && runs[0][0] === a && runs[0][1] === b;
    const loops = bl.length ? [] : [...run];
    if (whole) loops.push(neg);
    if (one) loops.push(pos(runs[0][2]));
    if (loops.length) out.push(multiSweep(this.w, { s0: a, s1: b, step: simple ? 5 : 4, loops, shift, light: L, fr, axis: true }));
    // with blades: each running rail on its own, round its side's blades
    if (bl.length) run.forEach((loop, i) => {
      for (const [x, y] of subtract([[a, b]], bl.filter((q) => q[2] === (i ? -1 : 1)))) if (y - x > 0.05)
        out.push(multiSweep(this.w, { s0: x, s1: y, step: simple ? 5 : 4, loops: [loop], shift, light: L, fr, axis: true }));
    });
    if (whole && !one) for (const [x, y, sd] of runs) out.push(multiSweep(this.w, { s0: x, s1: y, step: 5, loops: [pos(sd)], shift, light: L, fr, axis: true }));
    if (!whole) for (const [x, y] of cons) {
      out.push(multiSweep(this.w, { s0: x, s1: y, step: 5, loops: [neg], shift, light: L, fr, axis: true }));
      for (const [p, q, sd] of this._sideRuns(x, y, side)) out.push(multiSweep(this.w, { s0: p, s1: q, step: 5, loops: [pos(sd)], shift, light: L, fr, axis: true }));
    }
  }
  _sideRuns(a, b, side) {
    const out = [];
    let x = a, sd = side(a);
    for (let s = a + 2; s <= b; s += 2) {
      const t = side(Math.min(s, b));
      if (t !== sd) { out.push([x, s - 2.5, sd]); x = s + 1.5; sd = t; }
    }
    out.push([x, b, sd]);
    return out.filter(([p, q]) => q - p > 0.3);
  }
  /** The positive rail's side at s: away from the platform at a station, else on the left. */
  _posSide(s) {
    for (const S of this.w.stations) {
      if (!S || s < S.s0 - 25 || s > S.s1 + 25) continue;
      return S.side === 'L' ? -1 : S.side === 'R' ? 1 : -1;
    }
    return 1;
  }
  /** Where closed track (world.ghostTracks) is to be drawn in this chunk's open stretches: [[x, y, gt]], clear of ours
   *  and of the other tracks (OpenStreetMap's: if track's still there, it's that that's drawn). */
  _ghostSpans(segs, tracks) {
    const out = [];
    for (const gt of this.w.ghostTracks || []) for (const sg of segs) {
      if (sg.env !== 'open' && sg.env !== 'bridge') continue;
      const a = Math.max(sg.a, gt.a), b = Math.min(sg.b, gt.b);
      if (b - a < 2) continue;
      let x = null;
      for (let q = a; ; q = Math.min(q + 1, b)) {           // (every metre, and b itself last)
        const l = gt.lat(q);
        const ok = Math.abs(l) >= GHOST_CLEAR && Math.abs(l) <= GHOST_FAR && !tracks.some((t) => q >= t.a && q <= t.b && Math.abs(t.lat(q) - l) < GHOST_CLEAR);
        if (ok && x === null) x = q;
        if ((!ok || q >= b) && x !== null) { if (q - x > 2) out.push([x, q, gt]); x = null; }
        if (q >= b) break;
      }
    }
    return out;
  }
  /** Closed track's height (above our rail top) at s: level with ours where it left, then on the ground. */
  _ghostH(gt) {
    const w = this.w, m = (gt.hs ||= new Map());
    return (s) => {
      const k = Math.round(s);
      let h = m.get(k);
      if (h === undefined) {
        const lat = gt.lat(k), p = w.place(k, lat, 0), t = w.terrain(p.x, p.z);
        const k2 = Math.min(1, Math.max(0, (Math.abs(lat) - 4) / 14));
        m.set(k, (h = Number.isFinite(t) ? (t + 0.15 - p.y) * k2 : 0));
      }
      return h;
    };
  }
  /** Stations whose platforms meet [a, b]: [[x, y, S]] (with 3 m either end). */
  _stationIn(a, b) {
    const out = [];
    for (const S of this.w.stations) {
      if (!S) continue;
      const x = Math.max(a, S.s0 - 3), y = Math.min(b, S.s1 + 3);
      if (y > x) out.push([x, y, S]);
    }
    return out;
  }

  /** Other tracks beside ours in [a, b], from OpenStreetMap: [{ a, b, lat(s), con, mine }]. */
  _osm(a, b) {
    const w = this.w, out = [];
    if (!w.survey) return out;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    const v = this.o.p;
    for (const s of [a, (a + b) / 2, b]) { w.place(s, 0, 0, v); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); }
    const feats = w.survey.query('tracks', x0 - 35, z0 - 35, x1 + 35, z1 + 35) || [];
    for (const f of feats) {
      if (f.brunnel === 'tunnel') continue;
      const xz = f.xz, n = xz.length / 2;
      let run = [], px = 0, pz = 0;
      const flush = () => {
        // within 1.7 m of ours it's ours (OpenStreetMap's, under the ride), unless it's a track running in to meet
        // ours (points): an end of the run that comes in to within 0.25 m of ours is kept, as far in as that (or
        // all of it, if it's still closing in where the run's cut off at the edge of what's looked at)
        const far = run.map((p) => !p[2]), f0 = far.indexOf(true), f1 = far.lastIndexOf(true);
        if (f0 < 0) { run = []; return; }
        let i0 = f0, i1 = f1;
        const meets = (i, d) => {
          let j = i;
          while (j + d >= 0 && j + d < run.length && run[j + d][2]) {
            if (Math.abs(run[j + d][1]) > Math.abs(run[j][1])) return null;
            j += d;
            if (Math.abs(run[j][1]) < 0.25) return j;
          }
          const e = run[j][0];
          return j !== i && (e < a - 5 || e > b + 5) ? j : null;
        };
        i0 = meets(f0, -1) ?? f0; i1 = meets(f1, 1) ?? f1;
        // (its toe right on ours, so the rails meet there: track-points.js's switch blades start from it)
        for (const k of [i0, i1]) if (run[k][2] && Math.abs(run[k][1]) < 0.25) run[k] = [run[k][0], 0, true];
        run = run.slice(i0, i1 + 1);
        // on a bridge of its own where ours isn't (a flyover, a viaduct beside us): not at our level, left out
        if (f.brunnel === 'bridge' && run.length && Math.abs(run[run.length - 1][0] - run[0][0]) > 60 && w.envAt((run[0][0] + run[run.length - 1][0]) / 2) !== 'bridge') run = [];
        if (run.length >= 2) {
          run.sort((p, q) => p[0] - q[0]);
          const ra = Math.max(a, run[0][0]), rb = Math.min(b, run[run.length - 1][0]);
          if (rb - ra > 3) {
            const pts = run, lat = (s) => {
              let i = 1;
              while (i < pts.length - 1 && pts[i][0] < s) i++;
              const p = pts[i - 1], q = pts[i], t = q[0] > p[0] ? Math.max(0, Math.min(1, (s - p[0]) / (q[0] - p[0]))) : 0;
              return p[1] + (q[1] - p[1]) * t;
            };
            const mid = lat((ra + rb) / 2), mine = mid < -2.2 && mid > -5.2;
            out.push({ a: ra, b: rb, lat, mine, con: (mine && this.fourth) || f.sub === 'subway', sub: f.sub, svc: f.service });
          }
        }
        run = [];
      };
      for (let i = 0; i < n; i++) {
        const ax = xz[i * 2], az = xz[i * 2 + 1];
        const bx = i < n - 1 ? xz[i * 2 + 2] : ax, bz = i < n - 1 ? xz[i * 2 + 3] : az;
        // (a long way's segments nowhere near the chunk needn't be looked at)
        if (Math.max(ax, bx) < x0 - 50 || Math.min(ax, bx) > x1 + 50 || Math.max(az, bz) < z0 - 50 || Math.min(az, bz) > z1 + 50) { flush(); continue; }
        const len = Math.hypot(bx - ax, bz - az), steps = i < n - 1 ? Math.max(1, Math.ceil(len / 15)) : 1;
        for (let j = 0; j < steps; j++) {
          const t = j / steps, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const q = w.toPath(x, z, 28);
          // (samples are ≤ 15 m apart: looking 20 m past the chunk's ends, a track that runs on past them is met at both)
          const ok = q && q.s > a - 20 && q.s < b + 20 && Math.abs(q.lat) < 26;
          if (ok && run.length) {
            // alongside, not across: it must keep pace with the ride
            const d = Math.hypot(x - px, z - pz), ds = Math.abs(q.s - run[run.length - 1][0]);
            if (d > 0.5 && ds < 0.85 * d) flush();
          }
          if (ok) { run.push([q.s, q.lat, Math.abs(q.lat) <= 1.7]); px = x; pz = z; } else flush();
        }
      }
      flush();
    }
    return out;
  }
  /** Where the line's other track is missing in [a, b] (OpenStreetMap has none 2–5 m to the right, and no platform's
   *  on the right): [[x, y]]. */
  _gaps(a, b, tracks) {
    let out = [[a, b]];
    const cut = (c0, c1) => {
      const next = [];
      for (const [x, y] of out) {
        if (c1 <= x || c0 >= y) { next.push([x, y]); continue; }
        if (c0 > x) next.push([x, c0]);
        if (c1 < y) next.push([c1, y]);
      }
      out = next;
    };
    for (const t of tracks) if (t.mine) cut(t.a - 4, t.b + 4);
    for (const S of this.w.stations) if (S && S.side !== 'L') cut(S.s0 - 15, S.s1 + 15);
    return out.filter(([x, y]) => y - x > 6);
  }

  /** Sleepers under every track (and the pots under the conductor rails), instanced: one mesh per material. */
  _sleepers(g, segs, tracks, L, ghost = []) {
    const w = this.w, T = w.THREE, M = this.M, G = this.G, o = this.o;
    const conc = [], concL = [], tim = [], timL = [], pot = [], potL = [];
    // closed track's ([[s, lat, h]]): old timbers, sunk in the weeds
    for (const [s, lat, h] of ghost) { const Ls = L(s); w.frame(s, o); push(tim, o, lat, h - 0.11, 1, 1, 1); timL.push(Ls[0], Ls[1]); }
    for (const sg of segs) {
      const tube = sg.env === 'tube', dark = tube || sg.env === 'box';   // timber underground, concrete outside
      const n0 = Math.ceil(sg.a / SLEEPER), n1 = Math.ceil(sg.b / SLEEPER) - 1;
      const here = tracks.filter((t) => t.b > sg.a && t.a < sg.b);
      const list = dark ? tim : conc, ll = dark ? timL : concL, fr = frameSampler(w, sg.a, sg.b);
      const at = [];
      for (let n = n0; n <= n1; n++) {
        const s = n * SLEEPER, Ls = L(s);
        fr(s, o);
        const gap = (gs) => !!gs && gs.some(([x, y]) => s > x && s < y);   // (no conductor rail: no pots)
        if (this.fourth && !gap(this._cg)) {
          if (n % 4 === 0) { const sd = this._posSide(s); push(pot, o, sd * POS_LAT, -0.16, 1, 0.07 + POS_TOP, 1); potL.push(Ls[0], Ls[1]); }
          if (n % 4 === 2) { push(pot, o, 0, -0.16, 1, 0.07 + NEG_TOP, 1); potL.push(Ls[0], Ls[1]); }
        }
        // the tracks here, ours first: [lat, dh]
        at.length = 0; at.push([0, 0]);
        for (const t of here) {
          if (s < t.a || s > t.b) continue;
          const lat = t.lat(s), dh = t.dh || 0;
          at.push([lat, dh]);
          if (t.con && n % 4 === 1 && !gap(t.cg)) { push(pot, o, lat - POS_LAT, -0.16 + dh, 1, 0.07 + POS_TOP, 1); potL.push(Ls[0], Ls[1]); }
          if (t.con && n % 4 === 3 && !gap(t.cg)) { push(pot, o, lat, -0.16 + dh, 1, 0.07 + NEG_TOP, 1); potL.push(Ls[0], Ls[1]); }
        }
        if (at.length === 1) { push(list, o, 0, -0.16, 1, 1, tube ? 0.9 : 1); ll.push(Ls[0], Ls[1]); continue; }
        // tracks closer than a sleeper's length (points, crossings) share long timbers, as under a real turnout
        at.sort((p, q) => p[0] - q[0]);
        for (let i = 0; i < at.length;) {
          let j = i, top = at[i][1];
          while (j + 1 < at.length && at[j + 1][0] - at[j][0] < 2.55) { j++; top = Math.max(top, at[j][1]); }
          const lo = at[i][0] - 1.25, hi = at[j][0] + 1.25;
          push(list, o, (lo + hi) / 2, -0.16 + top, 1, 1, (hi - lo) / 2.5 * (tube && j === i && !at[i][0] ? 0.9 : 1)); ll.push(Ls[0], Ls[1]);
          i = j + 1;
        }
      }
    }
    const add = (m) => { if (m) g.add(m); };
    // each sleeper a little different: weathered, oil-stained, newer
    const tint = (n) => { const c = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const k = 0.72 + 0.33 * hash(i * 7.3 + n), y = 0.97 + 0.06 * hash(i * 3.1); c[i * 3] = k * y; c[i * 3 + 1] = k; c[i * 3 + 2] = k / y; } return c; };
    add(instanced(T, G.sleeper, M.conc, new Float32Array(conc), new Float32Array(concL), tint(conc.length / 16)));
    add(instanced(T, G.sleeper, M.timber, new Float32Array(tim), new Float32Array(timL), tint(tim.length / 16)));
    add(instanced(T, G.pot, M.pot, new Float32Array(pot), new Float32Array(potL)));
  }

  update(u) { this.signals.update(u); this.reaper.tick(); }
  dispose() { this.G?.sleeper.dispose(); this.G?.pot.dispose(); this.signals.dispose(); this.reaper.dispose(); }
}

