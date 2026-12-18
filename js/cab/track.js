// The cab ride's track (a builder for js/cab/world.js): the ridden track and its neighbours.
// - Running rails with a real profile (head, web, foot; 1435 mm gauge), polished on the head, rusty below.
// - Sleepers (instanced): concrete on ballast in the open, timber set in the concrete bed in a tube.
// - London Underground's four-rail system: the negative rail centred between the running rails and the positive rail
//   406 mm outside one of them (away from the platform; else on the left), both on insulator pots. Not on the DLR,
//   the Overground or the Elizabeth line.
// - Ballast shoulders and a concrete cable trough in the open; the line's other track to the right (OpenStreetMap's,
//   else 3.4 m over); other railway tracks within ~25 m, from OpenStreetMap.
// - Signals (js/cab/track-signals.js) and, on the Overground and the Elizabeth line, overhead wires.
// Everything of one chunk is merged by kind: about 6–10 draw calls a chunk.
import { merge, instanced, canvasTex, rng, speckle, lightCache, envSegs, cutStations, hash, Reaper, frameSampler, multiSweep, pushMatrix as push } from './track-kit.js';
import { Signals } from './track-signals.js';
import { ohle } from './track-ohle.js';

const RC = 0.7535;                    // m: the running rails' head centres from the track's centre (1435 mm gauge)
const POS_LAT = 1.124, POS_TOP = 0.076, NEG_TOP = 0.038;   // the conductor rails (LU: 16 in out, 3 in and 1½ in up)
const SLEEPER = 0.7;                  // m between sleepers
const OTHER = -3.4;                   // the line's other track, where nothing better is known
// a flat-bottom rail, offsets from the head's centre (lat, h), clockwise seen from behind (faces out)
const RAIL = [[0.0355, -0.008], [0.026, 0], [-0.026, 0], [-0.0355, -0.008], [-0.0355, -0.040], [-0.010, -0.052],
  [-0.009, -0.128], [-0.050, -0.150], [-0.070, -0.153], [-0.070, -0.162], [0.070, -0.162], [0.070, -0.153],
  [0.050, -0.150], [0.009, -0.128], [0.010, -0.052], [0.0355, -0.040]];
const HEAD = [0.62, 0.62, 0.63], GAUGE = [0.42, 0.40, 0.38], RUST = [0.26, 0.17, 0.12];
const RAIL_COL = [GAUGE, HEAD, HEAD, GAUGE, GAUGE, RUST, RUST, RUST, RUST, RUST, RUST, RUST, RUST, RUST, RUST, GAUGE];
// a plain rail for the tracks alongside
const RAIL_LO = [[0.035, 0], [-0.035, 0], [-0.035, -0.15], [0.035, -0.15]], RAIL_LO_COL = [HEAD, HEAD, RUST, RUST];
// a conductor rail (top at 0), and its colours: worn bright on top, dull steel below
const CON = [[0.036, -0.006], [0.03, 0], [-0.03, 0], [-0.036, -0.006], [-0.036, -0.09], [0.036, -0.09]];
const CON_TOP = [0.55, 0.55, 0.55], CON_SIDE = [0.30, 0.29, 0.28];
const CON_COL = [CON_SIDE, CON_TOP, CON_TOP, CON_SIDE, CON_SIDE, CON_SIDE];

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
    const rail = w.mat('track-rail', (T) => w.lit(new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.32 })));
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
    for (const sg of segs) {
      const { a, b, env } = sg;
      // ours: rails and the conductor rails
      this._track(rails, a, b, null, L, { side: this.fourth ? (s) => this._posSide(s) : null });
      // the beds
      const stn = this._stationIn(a, b);
      if (env === 'open' || env === 'bridge') {
        ballast.push(w.sweep({ s0: a, s1: b, step: 4, light: L, profile: [[3.05, -0.6], [1.75, -0.19], [-1.75, -0.19], [-2.95, -0.6]] }));
        if (env === 'open') trough.push(w.sweep({ s0: a, s1: b, step: 4, light: L, vScale: 0.9, profile: [[4.15, -0.62], [4.15, -0.42], [3.82, -0.42], [3.82, -0.62]] }));
        for (const t of this._osm(a, b)) tracks.push(t);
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
    // the other tracks' rails and beds
    for (const t of tracks) {
      this._track(rails, t.a, t.b, t.lat, L, { simple: !t.mine, side: t.con ? () => -1 : null });
      if (!t.mine || this.w.envAt((t.a + t.b) / 2) === 'open') ballast.push(w.sweep({ s0: t.a, s1: t.b, step: 6, light: L,
        shift: (s) => ({ lat: t.lat(s), h: -0.012 }), profile: [[2.95, -0.6], [1.75, -0.19], [-1.75, -0.19], [-2.95, -0.6]] }));
    }
    const add = (geo, mat) => { if (geo) g.add(new T.Mesh(geo, mat)); };
    add(merge(T, rails), M.rail);
    add(merge(T, ballast), M.ballast);
    add(merge(T, trough), M.trough);
    add(merge(T, bed), M.bed);
    this._sleepers(g, segs, tracks, L);
    this.signals.build(g, s0, s1, L);
    if (this.ohle) ohle(w, g, segs, tracks, L);
    return this.reaper.keep(g);
  }

  /** A track's rails along [a, b] at lat(s) (null: ours, 0), in one sweep: the running rails (simple: a plain
   *  section, for tracks alongside) and, given side(s) (+1 left, −1 right), the negative rail in the middle and the
   *  positive rail outside, with a gap where it changes sides. */
  _track(out, a, b, lat, L, { simple = false, side = null } = {}) {
    if (b - a < 0.2) return;
    const shift = lat ? (s) => ({ lat: lat(s), h: 0 }) : undefined;
    const [P, C] = simple ? [RAIL_LO, RAIL_LO_COL] : [RAIL, RAIL_COL];
    const loops = [RC, -RC].map((c) => ({ closed: true, colors: C, profile: P.map(([x, y]) => [c + x, y]) }));
    const pos = (sd) => ({ closed: true, colors: CON_COL, profile: CON.map(([x, y]) => [sd * POS_LAT + x, y + POS_TOP]) });
    const runs = side ? this._sideRuns(a, b, side) : [];
    if (side) loops.push({ closed: true, colors: CON_COL, profile: CON.map(([x, y]) => [x, y + NEG_TOP]) });
    if (runs.length === 1 && runs[0][0] === a && runs[0][1] === b) loops.push(pos(runs[0][2]));
    out.push(multiSweep(this.w, { s0: a, s1: b, step: simple ? 5 : 4, loops, shift, light: L }));
    if (runs.length !== 1 || runs[0][0] !== a || runs[0][1] !== b) {
      for (const [x, y, sd] of runs) out.push(multiSweep(this.w, { s0: x, s1: y, step: 5, loops: [pos(sd)], shift, light: L }));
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
            out.push({ a: ra, b: rb, lat, mine, con: (mine && this.fourth) || f.sub === 'subway' });
          }
        }
        run = [];
      };
      for (let i = 0; i < n; i++) {
        const ax = xz[i * 2], az = xz[i * 2 + 1];
        const bx = i < n - 1 ? xz[i * 2 + 2] : ax, bz = i < n - 1 ? xz[i * 2 + 3] : az;
        const len = Math.hypot(bx - ax, bz - az), steps = i < n - 1 ? Math.max(1, Math.ceil(len / 15)) : 1;
        for (let j = 0; j < steps; j++) {
          const t = j / steps, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const q = w.toPath(x, z, 28);
          const ok = q && q.s > a - 8 && q.s < b + 8 && Math.abs(q.lat) > 1.7 && Math.abs(q.lat) < 26;
          if (ok && run.length) {
            // alongside, not across: it must keep pace with the ride
            const d = Math.hypot(x - px, z - pz), ds = Math.abs(q.s - run[run.length - 1][0]);
            if (d > 0.5 && ds < 0.85 * d) flush();
          }
          if (ok) { run.push([q.s, q.lat]); px = x; pz = z; } else flush();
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
  _sleepers(g, segs, tracks, L) {
    const w = this.w, T = w.THREE, M = this.M, G = this.G, o = this.o;
    const conc = [], concL = [], tim = [], timL = [], pot = [], potL = [];
    for (const sg of segs) {
      const tube = sg.env === 'tube', dark = tube || sg.env === 'box';   // timber underground, concrete outside
      const n0 = Math.ceil(sg.a / SLEEPER), n1 = Math.ceil(sg.b / SLEEPER) - 1;
      const here = tracks.filter((t) => t.b > sg.a && t.a < sg.b);
      const list = dark ? tim : conc, ll = dark ? timL : concL, fr = frameSampler(w, sg.a, sg.b);
      for (let n = n0; n <= n1; n++) {
        const s = n * SLEEPER, Ls = L(s);
        fr(s, o);
        push(list, o, 0, -0.16, 1, 1, tube ? 0.9 : 1); ll.push(Ls[0], Ls[1]);
        if (this.fourth) {
          if (n % 4 === 0) { const sd = this._posSide(s); push(pot, o, sd * POS_LAT, -0.16, 1, 0.07 + POS_TOP, 1); potL.push(Ls[0], Ls[1]); }
          if (n % 4 === 2) { push(pot, o, 0, -0.16, 1, 0.07 + NEG_TOP, 1); potL.push(Ls[0], Ls[1]); }
        }
        for (const t of here) {
          if (s < t.a || s > t.b) continue;
          const lat = t.lat(s);
          push(list, o, lat, -0.16, 1, 1, 1); ll.push(Ls[0], Ls[1]);
          if (t.con && n % 4 === 1) { push(pot, o, lat - POS_LAT, -0.16, 1, 0.07 + POS_TOP, 1); potL.push(Ls[0], Ls[1]); }
          if (t.con && n % 4 === 3) { push(pot, o, lat, -0.16, 1, 0.07 + NEG_TOP, 1); potL.push(Ls[0], Ls[1]); }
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

