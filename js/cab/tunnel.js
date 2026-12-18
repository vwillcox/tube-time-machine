// The cab ride's tunnels (a builder for js/cab/world.js): where the ride's underground, as in the cab-ride films.
// - Bored tubes (env 'tube'): world.tube.r round the axis 1.2 m above the rail top. Cast iron (lining 'iron'): rings
//   0.508 m (20 in) apart with raised flanges (instanced ribs) and longitudinal flanges at the segment joints (in the
//   swept shell), the pockets between grimy and bolted (a canvas texture). Concrete: smooth pale segments, fine
//   joints. Both: a concrete bed with a drainage channel, black cables on the walls at 1–1.5 m, dim yellowish lamps
//   every 10–25 m (glowing, with a faint pool on the wall: no real lights), now and then a cross-passage door.
// - Covered ways (env 'box'): double track (the other 3.4 m to the right), sooty brick walls with refuges, a flat roof
//   on steel girders every 3 m or a brick arch. Short open gaps between two boxes on sub-surface lines get brick
//   retaining walls up to the ground: vent shafts with the sky above.
// - Portals: a concrete (deep lines) or brick (others) headwall where a tunnel meets the open, 8 m beyond the opening
//   each side and up to the ground, the opening cut out.
// Underground stations' spans ([S.s0 − 3, S.s1 + 3]) are the station builder's: left out here.
import { AXIS_DROP } from './world.js';
import { merge, instanced, lightCache, lightAll, envSegs, cutStations, hash, glowTex, pushMatrix, Reaper, frameSampler } from './track-kit.js';
import { ironTex, concreteTex, brickTex, faceTex } from './tunnel-tex.js';

const HB = -0.22;                     // the tube's bed, below the rail top
const RING = 0.508;                   // m: cast-iron rings (20 in)
const FLANGE = 0.1;                   // m: how far the flanges stand in from the pockets
const WL = 2.25, WR = -5.65;          // a covered way's walls (lat), round both tracks
const HT = 4.5, HS = 3.3, CROWN = 4.95;   // flat roof; an arch's springing and crown
/** A covered way's cross-section (m; laterals + left, heights above the rail top), shared with js/cab/station.js's
 *  end walls: keep these stable. */
export const BOX = Object.freeze({ WL, WR, HT, HS, CROWN });
/** Whether a covered-way span (one of world.spans, env 'box') has a brick arch (else a flat roof on girders). */
export function boxArched(sp) { return hash(Math.round(sp.s0 === -Infinity ? 1 : sp.s0)) < 0.45; }
const TAU = Math.PI * 2;

export default class Tunnel {
  constructor(world) {
    this.w = world;
    const V = world.THREE.Vector3;
    this.o = { p: new V(), f: new V(), l: new V(), u: new V() };
    this.reaper = new Reaper();
  }

  // ------------------------------------------------------------------------------------------ once
  _setup() {
    if (this.K) return this.K;
    const w = this.w, T = w.THREE, r = w.tube.r, iron = w.tube.lining === 'iron';
    const R1 = iron ? r + FLANGE : r;                            // the pockets' backs (iron), the bore (concrete)
    const ph0 = Math.acos(Math.min(0.99, (AXIS_DROP - HB) / R1)); // from straight down to where the shell meets the bed
    const span = TAU - 2 * ph0;
    // the shell's section: anticlockwise seen from behind (faces in), from the bed on the right round to the left,
    // with the longitudinal flanges (iron) standing in at the segment joints
    const joints = [];
    if (iron) for (let k = -3; k <= 3; k++) { const p = Math.PI + (k * TAU) / 7; if (p > ph0 + 0.08 && p < TAU - ph0 - 0.08) joints.push(p); }
    const n = 40, d = 0.035 / r, ev = [];
    for (let k = 0; k <= n; k++) { const p = ph0 + (span * k) / n; if (!joints.some((j) => Math.abs(j - p) < d * 1.6)) ev.push([p, R1, 0]); }
    for (const j of joints) ev.push([j - d, R1, 0], [j - d, r, 1], [j + d, r, 2], [j + d, R1, 3]);
    ev.sort((A, B) => A[0] - B[0] || A[2] - B[2]);
    const pts = ev.map(([p, R]) => [-R * Math.sin(p), AXIS_DROP - R * Math.cos(p)]), us = ev.map(([p]) => (p - ph0) / span);
    const wb = R1 * Math.sin(ph0);
    // textures and materials
    const K = { r, R1, ph0, span, iron, shell: pts, us, wb, joints: joints.map((j) => (j - ph0) / span) };
    const wallTex = w.tex('tunnel-lining-' + w.tube.lining + r, (T) => iron ? ironTex(T, K.joints) : concreteTex(T));
    K.vScale = iron ? RING * 8 : 2.8;
    K.mWall = w.mat('tunnel-lining-' + w.tube.lining, (T) => w.lit(new T.MeshStandardMaterial({ map: wallTex, color: iron ? 0xa8a8a8 : 0xffffff, roughness: 0.88, metalness: iron ? 0.15 : 0 })));
    K.mRib = w.mat('tunnel-rib', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x26221e, roughness: 0.85, metalness: 0.2 })));
    K.mBed = w.mat('tunnel-bed', (T) => w.lit(new T.MeshStandardMaterial({ map: w.tex('tunnel-bed', (T) => faceTex(T, { tone: 76, seed: 4 })), roughness: 1 })));
    K.mCable = w.mat('tunnel-cable', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x151515, roughness: 0.5 })));
    K.mSteel = w.mat('tunnel-steel', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x5a605a, roughness: 0.6, metalness: 0.4 })));
    K.mDoor = w.mat('tunnel-door', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x4f6a5a, roughness: 0.55, metalness: 0.3 })));
    K.mBrick = w.mat('tunnel-brick', (T) => w.lit(new T.MeshStandardMaterial({ map: w.tex('tunnel-brick', (T) => brickTex(T, { soot: 0.55 })), vertexColors: true, roughness: 0.95 })));
    K.mRoof = w.mat('tunnel-roof', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x24211e, roughness: 1 })));
    K.mGirder = w.mat('tunnel-girder', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x2f2c29, roughness: 0.7, metalness: 0.4 })));
    K.mHole = w.mat('tunnel-refuge', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x0b0a09, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
    K.mFace = w.mat('tunnel-face-' + (w.kind === 'deep' ? 'concrete' : 'brick'), (T) => w.lit(new T.MeshStandardMaterial({
      map: w.kind === 'deep' ? w.tex('tunnel-face', (T) => faceTex(T, { tone: 140 })) : w.tex('tunnel-brick-face', (T) => brickTex(T, { soot: 0.25, seed: 8 })), roughness: 0.95 })));
    K.mLamp = w.mat('tunnel-lamp', (T) => new T.MeshBasicMaterial({ color: new T.Color(0.85, 0.62, 0.3), fog: false }));
    K.mPool = w.mat('tunnel-pool', (T) => new T.MeshBasicMaterial({ map: w.tex('track-glow', glowTex), color: new T.Color(0.42, 0.3, 0.14),
      blending: T.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
    // shared pieces
    K.gRib = this._ribGeo(T, r, R1, ph0);
    K.gLamp = new T.BoxGeometry(0.15, 0.08, 0.06);
    K.gPool = new T.PlaneGeometry(1.5, 1.5);
    const gird = [new T.BoxGeometry(0.22, 0.03, WL - WR), new T.BoxGeometry(0.016, 0.34, WL - WR), new T.BoxGeometry(0.22, 0.03, WL - WR)];
    gird[0].translate(0, -0.015, 0); gird[1].translate(0, -0.2, 0); gird[2].translate(0, -0.385, 0);
    K.gGirder = merge(T, gird);
    K.gHole = new T.PlaneGeometry(1.2, 2.0);
    for (const g of [K.gRib, K.gLamp, K.gPool, K.gGirder, K.gHole]) g.userData.shared = true;
    // the cables on a tube's walls: top to bottom on the left (faces in), mirrored on the right
    const wallAt = (h) => Math.sqrt(Math.max(0, r * r - (h - AXIS_DROP) ** 2));
    K.cablesL = cableProfile(wallAt, [[1.42, 0.024], [1.36, 0.03], [1.29, 0.032], [1.12, 0.026], [1.06, 0.022]]);
    K.cablesR = mirror(cableProfile(wallAt, [[1.38, 0.026], [1.31, 0.03], [1.12, 0.024]]));
    K.boxCablesL = cableProfile(() => WL, [[1.62, 0.03], [1.53, 0.04], [1.43, 0.035], [1.34, 0.03]]);
    K.boxCablesR = mirror(cableProfile(() => -WR, [[1.6, 0.032], [1.5, 0.038], [1.41, 0.03]]));
    K.wallAt = wallAt;
    return (this.K = K);
  }
  /** One cast-iron ring's flange: an arc band r…R1 round the axis, `t` thick (local x along the line, y up from the
   *  axis, z to the right). Faces: the inner edge, and both sides. */
  _ribGeo(T, r, R1, ph0) {
    const t = 0.032, n = 36, phr = Math.acos(Math.min(0.99, (AXIS_DROP - HB) / r)), pos = [], nrm = [], idx = [];
    const P = (p, R) => [R * Math.sin(p), -R * Math.cos(p)];   // (z, y)
    const vert = (x, [z, y], nx, ny, nz) => { pos.push(x, y, z); nrm.push(nx, ny, nz); return pos.length / 3 - 1; };
    const In = [], Out = [];
    for (let k = 0; k <= n; k++) {
      const f = k / n, pi = phr + (TAU - 2 * phr) * f, po = ph0 + (TAU - 2 * ph0) * f;
      In.push([pi, P(pi, r)]); Out.push([po, P(po, R1)]);
    }
    // inner edge (faces the axis)
    const F = [], B = [];
    for (const [p, q] of In) { F.push(vert(-t / 2, q, 0, Math.cos(p), -Math.sin(p))); B.push(vert(t / 2, q, 0, Math.cos(p), -Math.sin(p))); }
    for (let k = 0; k < n; k++) idx.push(F[k], F[k + 1], B[k], B[k], F[k + 1], B[k + 1]);
    // the sides: −x (towards a train coming) and +x
    for (const sx of [-1, 1]) {
      const I = In.map(([, q]) => vert((sx * t) / 2, q, sx, 0, 0)), O = Out.map(([, q]) => vert((sx * t) / 2, q, sx, 0, 0));
      for (let k = 0; k < n; k++) {
        if (sx < 0) idx.push(I[k], O[k], I[k + 1], O[k], O[k + 1], I[k + 1]);
        else idx.push(I[k], I[k + 1], O[k], O[k], I[k + 1], O[k + 1]);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(nrm, 3));
    g.setIndex(idx);
    return g;
  }

  // ------------------------------------------------------------------------------------------ a chunk
  build({ s0, s1 }) {
    const w = this.w, T = w.THREE, K = this._setup(), L = lightCache(w);
    const segs = envSegs(w, s0, s1);
    const P = { shell: [], bed: [], cable: [], brick: [], roof: [], face: [], door: [], steel: [] };
    const I = { rib: [], ribL: [], lamp: [], pool: [], gird: [], girdL: [], hole: [], holeL: [] };
    for (const sg of segs) {
      if (sg.env === 'tube') for (const [a, b] of cutStations(w, sg.a, sg.b)) this._tube(a, b, P, I, L);
      else if (sg.env === 'box') for (const [a, b] of cutStations(w, sg.a, sg.b)) this._box(a, b, sg.sp, P, I, L);
      else if (sg.env === 'open' && this._vent(sg.sp)) this._ventWalls(sg.a, sg.b, P, L);
    }
    this._portals(s0, s1, P);
    const g = new T.Group();
    const add = (geo, mat) => { if (geo) g.add(new T.Mesh(geo, mat)); };
    add(merge(T, P.shell), K.mWall);
    add(merge(T, P.bed), K.mBed);
    add(merge(T, P.cable), K.mCable);
    add(merge(T, P.brick), K.mBrick);
    add(merge(T, P.roof), K.mRoof);
    add(merge(T, P.face), K.mFace);
    add(merge(T, P.door), K.mDoor);
    add(merge(T, P.steel), K.mSteel);
    const addI = (base, mat, m, l) => { const x = instanced(T, base, mat, new Float32Array(m), l && new Float32Array(l)); if (x) g.add(x); };
    addI(K.gRib, K.mRib, I.rib, I.ribL);
    addI(K.gLamp, K.mLamp, I.lamp);
    addI(K.gPool, K.mPool, I.pool);
    addI(K.gGirder, K.mGirder, I.gird, I.girdL);
    addI(K.gHole, K.mHole, I.hole, I.holeL);
    return g.children.length ? this.reaper.keep(g) : null;
  }
  /** Each frame: dim the headlights in a tube (sooty iron soaks them up: a warm pool that fades within ~40 m, as in
   *  the films), a little less in a covered way, full outside; eased so a portal doesn't pop. */
  update({ env, open = 1, dt = 0 }) {
    this.reaper.tick();
    const w = this.w, full = this.fullPower ??= w.headlightPower;
    const under = env === 'tube' ? 0.42 : env === 'box' ? 0.62 : 1;
    const want = full * (under + (1 - under) * open);
    w.headlightPower += (want - w.headlightPower) * Math.min(1, dt > 0 ? dt * 4 : 1);
  }

  /** A bored tube over [a, b]. */
  _tube(a, b, P, I, L) {
    const w = this.w, K = this.K, o = this.o;
    const shell = w.sweep({ s0: a, s1: b, step: 3, profile: K.shell, vScale: K.vScale, light: L });
    // u: the way round (the texture's joints line up with the flanges)
    const uv = shell.attributes.uv.array, cols = K.shell.length;
    for (let i = 0; i < uv.length / 2; i++) uv[i * 2] = K.us[i % cols];
    P.shell.push(shell);
    P.bed.push(w.sweep({ s0: a, s1: b, step: 4, light: L, uScale: 4, vScale: 4,
      profile: [[K.wb + 0.02, HB], [0.62, HB], [0.56, HB - 0.2], [-0.56, HB - 0.2], [-0.62, HB], [-K.wb - 0.02, HB]] }));
    P.cable.push(w.sweep({ s0: a, s1: b, step: 4, light: L, profile: K.cablesL }), w.sweep({ s0: a, s1: b, step: 4, light: L, profile: K.cablesR }));
    // the rings' flanges
    if (K.iron) {
      const fr = frameSampler(w, a, b);
      for (let n = Math.ceil(a / RING); n * RING < b; n++) {
        const s = n * RING, Ls = L(s);
        fr(s, o); pushMatrix(I.rib, o, 0, AXIS_DROP); I.ribL.push(Ls[0], Ls[1]);
      }
    }
    // lamps, high on the wall, and their faint pools of light
    for (let n = Math.floor(a / 17) - 1; n * 17 < b + 17; n++) {
      const s = n * 17 + hash(n * 7 + 3) * 8;
      if (s < a || s >= b || hash(n * 5 + 1) < 0.12) continue;
      const side = hash(n * 11) < 0.7 ? 1 : -1, h = 1.95;
      this._lamp(s, side * (K.wallAt(h) - 0.07), h, I);
    }
    // a cross-passage door now and then
    for (let n = Math.floor(a / 230); n * 230 < b; n++) {
      const s = n * 230 + 60 + hash(n * 13 + 5) * 100;
      if (s < a + 2 || s > b - 2 || hash(n * 17 + 2) < 0.35) continue;
      this._door(s, hash(n * 19) < 0.5 ? 1 : -1, P, I, L);
    }
  }
  _lamp(s, lat, h, I) {
    const w = this.w, T = w.THREE, o = this.o, K = this.K;
    w.frame(s, o);
    pushMatrix(I.lamp, o, lat, h);
    // the pool: a soft glow on the wall round it, turned to face the tube's axis
    const dy = AXIS_DROP - h, l = Math.hypot(lat, dy), R = K.r - 0.02;
    const m = w.matrixAt(s, (-lat / l) * -R, AXIS_DROP - (dy / l) * R, this.m1 ||= new T.Matrix4());
    const q = (this.q ||= new T.Quaternion()).setFromUnitVectors(this.zz ||= new T.Vector3(0, 0, 1), (this.nn ||= new T.Vector3()).set(0, dy / l, lat / l));
    m.multiply((this.m2 ||= new T.Matrix4()).makeRotationFromQuaternion(q));
    I.pool.push(...m.elements);
  }
  /** A cross-passage: a steel door in a flat concrete surround set into the wall, a lamp above it. */
  _door(s, side, P, I, L) {
    const w = this.w, T = w.THREE, K = this.K, Ls = L(s);
    const lat0 = K.wallAt(0.1) - 0.03, depth = K.r + 0.3 - lat0;
    const m = w.matrixAt(s, side * (lat0 + depth / 2), 0, new T.Matrix4());
    const sur = new T.BoxGeometry(1.5, 2.3, depth); sur.translate(0, 2.3 / 2 + HB, 0); sur.applyMatrix4(m);
    const door = new T.BoxGeometry(0.85, 1.95, depth + 0.04); door.translate(0, 1.95 / 2 + HB + 0.05, side * 0.02); door.applyMatrix4(m);
    P.bed.push(lightAll(T, sur, Ls));
    P.door.push(lightAll(T, door, Ls));
    const o = w.frame(s, this.o);
    pushMatrix(I.lamp, o, side * (lat0 - 0.02), 2.2);
  }

  /** A covered way over [a, b] (the span sp decides flat roof or arch). */
  _box(a, b, sp, P, I, L) {
    const w = this.w, K = this.K, o = this.o;
    const arch = boxArched(sp);
    const top = arch ? HS : HT;
    const sooty = (h) => { const k = Math.max(0.35, 1 - (h / top) * 0.6); return [k, k, k]; };
    const wl = [[WL, top], [WL, top * 0.5], [WL, -0.6]], wr = [[WR, -0.6], [WR, top * 0.5], [WR, top]];
    P.brick.push(w.sweep({ s0: a, s1: b, step: 4, light: L, uScale: 1.8, vScale: 1.8, profile: wl, colors: wl.map(([, h]) => sooty(h)) }));
    P.brick.push(w.sweep({ s0: a, s1: b, step: 4, light: L, uScale: 1.8, vScale: 1.8, profile: wr, colors: wr.map(([, h]) => sooty(h)) }));
    if (arch) {
      const c = (WL - WR) / 2, f = CROWN - HS, R = (c * c + f * f) / (2 * f), yc = CROWN - R, mid = (WL + WR) / 2, al = Math.asin(c / R), prof = [];
      for (let k = 0; k <= 12; k++) { const t = -al + (2 * al * k) / 12; prof.push([mid + R * Math.sin(t), yc + R * Math.cos(t)]); }
      P.brick.push(w.sweep({ s0: a, s1: b, step: 4, light: L, uScale: 1.8, vScale: 1.8, profile: prof, colors: prof.map(() => [0.32, 0.32, 0.32]) }));
    } else {
      P.roof.push(w.sweep({ s0: a, s1: b, step: 4, light: L, profile: [[WR, HT], [WL, HT]] }));
      for (let n = Math.ceil(a / 3); n * 3 < b; n++) {
        const s = n * 3, Ls = L(s);
        w.frame(s, o); pushMatrix(I.gird, o, (WL + WR) / 2, HT); I.girdL.push(Ls[0], Ls[1]);
      }
    }
    P.cable.push(w.sweep({ s0: a, s1: b, step: 4, light: L, profile: K.boxCablesL }), w.sweep({ s0: a, s1: b, step: 4, light: L, profile: K.boxCablesR }));
    // refuges in the walls, staggered
    for (let n = Math.ceil(a / 12); n * 12 < b; n++) {
      const s = n * 12, Ls = L(s), left = n % 2 === 0;
      if (hash(n * 23) < 0.3) continue;
      w.frame(s, o);
      if (left) pushMatrix(I.hole, o, WL - 0.004, 0.85);
      else pushMatrix(I.hole, o, WR + 0.004, 0.85, -1, 1, -1);      // turned round to face in
      I.holeL.push(Ls[0], Ls[1]);
    }
    for (let n = Math.floor(a / 21); n * 21 < b; n++) {
      const s = n * 21 + hash(n * 29) * 6;
      if (s < a || s >= b || hash(n * 31) < 0.4) continue;
      w.frame(s, o); pushMatrix(I.lamp, o, WL - 0.05, 2.6);
    }
  }

  /** Is this open span a vent gap: short, between two covered ways, on a sub-surface line? */
  _vent(sp) {
    const w = this.w;
    if (w.kind !== 'sub' || sp.s1 - sp.s0 > 300) return false;
    const i = w.spans.indexOf(sp), p = w.spans[i - 1], q = w.spans[i + 1];
    return !!(p && q && p.env === 'box' && q.env === 'box');
  }
  /** Brick retaining walls up to the ground either side of a vent gap. */
  _ventWalls(a, b, P, L) {
    const w = this.w, T = w.THREE, v = new T.Vector3();
    // the walls stand back behind a station's platforms
    const at = (side) => (s) => {
      for (const S of w.stations) if (S && s > S.s0 - 10 && s < S.s1 + 10) return side > 0 ? Math.max(WL, S.edge + 5.5) : Math.min(WR, -3.4 - S.edge - 5.5);
      return side > 0 ? WL : WR;
    };
    const tops = (lat) => (s) => { w.place(s, lat(s), 0, v); return Math.min(14, Math.max(5.5, w.terrain(v.x, v.z) - w.railAt(s) + 0.4)); };
    P.brick.push(this._wall(a, b, at(1), tops(at(1)), 1, L), this._wall(a, b, at(-1), tops(at(-1)), -1, L));
  }
  /** A vertical wall at lat(s) from −0.6 up to top(s), facing in (side +1: the left wall, faces right). */
  _wall(a, b, lat, top, side, L) {
    const w = this.w, T = w.THREE, steps = Math.max(1, Math.ceil((b - a) / 4)), pos = [], uv = [], col = [], lt = [], idx = [], v = new T.Vector3();
    for (let i = 0; i <= steps; i++) {
      const s = a + ((b - a) * i) / steps, h = top(s), Ls = L(s);
      for (const hh of [-0.6, h]) {
        w.place(s, lat(s), hh, v); pos.push(v.x, v.y, v.z);
        uv.push((hh + 0.6) / 1.8, s / 1.8);
        const k = hh > 0 ? 0.8 : 0.6; col.push(k, k, k); lt.push(Ls[0], Ls[1]);
      }
      if (i) { const p = (i - 1) * 2; if (side > 0) idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3); else idx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2); }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    g.setAttribute('light', new T.Float32BufferAttribute(lt, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  /** Headwalls where a tunnel meets the open, in [s0, s1). */
  _portals(s0, s1, P) {
    const w = this.w, sp = w.spans, outside = (e) => e === 'open' || e === 'bridge';
    for (let i = 0; i < sp.length; i++) {
      const x = sp[i];
      if (x.env !== 'tube' && x.env !== 'box') continue;
      if (x.s0 >= s0 && x.s0 < s1 && sp[i - 1] && outside(sp[i - 1].env) && !this._inStation(x.s0)) P.face.push(this._face(x.s0, x.env, -1));
      if (x.s1 >= s0 && x.s1 < s1 && sp[i + 1] && outside(sp[i + 1].env) && !this._inStation(x.s1)) P.face.push(this._face(x.s1, x.env, 1));
      // where a tube meets a covered way, a bulkhead closes the box round the tube's mouth
      if (x.env !== 'tube') continue;
      if (x.s0 >= s0 && x.s0 < s1 && sp[i - 1]?.env === 'box' && !this._inStation(x.s0)) P.face.push(this._face(x.s0, 'tube', -1, true));
      if (x.s1 >= s0 && x.s1 < s1 && sp[i + 1]?.env === 'box' && !this._inStation(x.s1)) P.face.push(this._face(x.s1, 'tube', 1, true));
    }
  }
  _inStation(s) { return this.w.stations.some((S) => S && S.kind !== 'surface' && s > S.s0 - 3 && s < S.s1 + 3); }
  /** A headwall at s across the line, facing back down it (dir −1: a tunnel's mouth ahead) or on (dir +1). */
  _face(s, env, dir, bulk = false) {
    const w = this.w, T = w.THREE, v = new T.Vector3();
    if (bulk) return this._shape(s, dir, [[-WL, -0.7], [-WR, -0.7], [-WR, CROWN], [-WL, CROWN]], this._tubeHole(), w.lightAt(s));
    // the opening, in (z: to the right, y: up)
    const hole = env === 'tube' ? this._tubeHole() : [[-WL, -0.6], [-WR, -0.6], [-WR, HT], [-WL, HT]];
    const zs = hole.map((p) => p[0]), z0 = Math.min(...zs) - 8, z1 = Math.max(...zs) + 8, hTop = Math.max(...hole.map((p) => p[1]));
    const rail = w.railAt(s);
    const top = (z) => { w.place(s - dir * 0.5, -z, 0, v); return Math.min(hTop + 12, Math.max(hTop + 1.2, w.terrain(v.x, v.z) - rail + 0.5)); };
    const outer = [[z0, -2], [z1, -2]];
    for (let k = 0; k <= 10; k++) { const z = z1 - ((z1 - z0) * k) / 10; outer.push([z, top(z)]); }
    return this._shape(s, dir, outer, hole, [1, 0]);
  }
  /** The tube's opening in a face: (z: right, y: up), down to below the bed. */
  _tubeHole() {
    const K = this.K, R = K.R1 - 0.02, hole = [[K.wb, -0.6]];
    for (let k = 0; k <= 24; k++) { const p = K.ph0 + (K.span * k) / 24; hole.push([R * Math.sin(p), AXIS_DROP - R * Math.cos(p)]); }
    hole.push([-K.wb, -0.6]);
    return hole;
  }
  /** A flat face across the line at s (outline and hole in (z, y)), facing back down the line (dir −1) or on (+1). */
  _shape(s, dir, outer, hole, Ls) {
    const w = this.w, T = w.THREE;
    const X = (z) => (dir < 0 ? z : -z);
    const sh = new T.Shape();
    outer.forEach(([z, y], k) => (k ? sh.lineTo(X(z), y) : sh.moveTo(X(z), y)));
    sh.closePath();
    const hp = new T.Path();
    hole.forEach(([z, y], k) => (k ? hp.lineTo(X(z), y) : hp.moveTo(X(z), y)));
    hp.closePath();
    sh.holes.push(hp);
    const g = new T.ShapeGeometry(sh);
    const uv = g.attributes.uv.array;
    for (let i = 0; i < uv.length; i++) uv[i] /= 4;
    g.rotateY(dir < 0 ? -Math.PI / 2 : Math.PI / 2);
    g.applyMatrix4(w.matrixAt(s, 0, 0, new T.Matrix4()));
    return lightAll(T, g, Ls);
  }

  dispose() {
    const K = this.K;
    this.reaper.dispose();
    if (K) for (const g of [K.gRib, K.gLamp, K.gPool, K.gGirder, K.gHole]) g.dispose();
  }
}

/** Cables on a wall (|lat| of the wall at height h: wallAt(h)), top to bottom on the left wall (faces in). */
function cableProfile(wallAt, cables) {
  const pts = [];
  for (const [hc, rc] of cables) {
    const lw = wallAt(hc) - 0.015, lc = lw - rc;
    pts.push([lw, hc + rc], [lc - 0.7 * rc, hc + 0.7 * rc], [lc - rc, hc], [lc - 0.7 * rc, hc - 0.7 * rc], [lw, hc - rc]);
  }
  return pts;
}
/** The same on the right wall (mirrored, and reversed so it still faces in). */
function mirror(pts) { return pts.map(([l, h]) => [-l, h]).reverse(); }
