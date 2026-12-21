// The cab ride's land (a builder for js/cab/world.js): the ground beside the line and what's on it, out in the open.
//
// Each chunk (where the line's in the open or on a bridge, and up to REACH m into a tunnel from its portal):
//  - the near ground: rows across the line every STEP m out to OUT m either side. The formation (ballast shoulders
//    and cess) at the track's level, wide enough for the other tracks beside ours and a surface station's platforms;
//    then a 1 in 2 slope up to the real ground (a cutting) or down to it (a bank); retaining walls instead where a
//    cutting's deep near a portal or houses come close; the real ground (world.terrain) beyond. Over a tunnel near
//    its portal it's the hill; under a bridge, the ground below.
//  - bridges and viaducts carrying the line (brick arches or steel girders, piers, abutments) and road bridges over it
//    (world.overs and OpenStreetMap's bridges that cross the line), clear of the train;
//  - roads and water on the ground, the land's colours (woods, parks, gardens…), a boundary fence, trees (thick on
//    the banks and in the cuttings, and in woods and parks), and buildings within BLD m.
// Beyond the near ground the far land (land-far.js) runs on to the horizon, under a sky dome.
// Everything here is out of doors: light [1, 0].
import * as THREE from 'three';
import { groundTex, facadeTex, brickTex, treeTex, fenceTex } from './land-tex.js';
import { FarLand, makeSky } from './land-far.js';

const STEP = 5;                       // m between rows of the near ground
const REACH = 80;                     // m: the land goes this far into a tunnel from its portal
const OUT = 100;                      // m: the near ground's half-width
const E_L = 3.4, E_R = -6.8;          // the formation's edges: our track at 0, the other 3.4 m to its right
const NP = 11, NC = 2 * NP + 1;       // points each side of a row; columns in all
const F_OUT = [0.1, 0.24, 0.42, 0.62, 0.82, 1];
const BLD = 250;                      // m: buildings this near the line
const HEAD = 8.2;                     // m: a portal's headwall reaches this far either side (the tunnel builder's)

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (a, b = 0) => { let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1)) >>> 0; h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const noise1 = (x, seed = 0) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(i, seed) * (1 - u) + hash(i + 1, seed) * u; };
const lin = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };

const C_GRIME = lin('#77706a'), C_CESS = lin('#8a7d66'), C_SLOPE = lin('#7b8c4c'), C_GRASS = lin('#86994f');
const C_EARTH = lin('#7a7060'), C_ROAD = lin('#5a5c5f'), C_PATH = lin('#a39a86'), C_WATER = lin('#5c7484');
// the land's kinds: colour, trees per 100 m², priority (the highest wins where they overlap)
const LAND = {
  wood: [lin('#5a7a3c'), 0.55, 6], scrub: [lin('#738449'), 0.25, 5], park: [lin('#8aa456'), 0.05, 4], cem: [lin('#7f9554'), 0.14, 4],
  farm: [lin('#a2a865'), 0.01, 3], inst: [lin('#8c9670'), 0.04, 2], urban: [lin('#8d8c82'), 0.015, 2], res: [lin('#87926a'), 0.1, 1],
  bare: [lin('#a09a86'), 0, 3], none: [C_GRASS, 0.07, 0],
};
function landKind(f) {
  const c = f.cls, s = f.sub;
  if (f.layer === 'park') return 'park';
  if (c === 'wood' || c === 'forest' || s === 'wood' || s === 'forest' || c === 'nature_reserve') return 'wood';
  if (c === 'wetland' || s === 'scrub' || s === 'heath' || c === 'scrub') return 'scrub';
  if (c === 'farmland') return s === 'orchard' ? 'wood' : 'farm';
  if (c === 'grass' || c === 'park' || c === 'pitch' || c === 'playground' || c === 'recreation_ground' || c === 'golf_course' || c === 'village_green' || c === 'garden') return 'park';
  if (c === 'cemetery') return 'cem';
  if (c === 'residential' || c === 'suburb' || c === 'neighbourhood' || c === 'quarter') return 'res';
  if (c === 'commercial' || c === 'industrial' || c === 'retail' || c === 'garages' || c === 'bus_station' || c === 'quarry' || c === 'military') return 'urban';
  if (c === 'school' || c === 'hospital' || c === 'college' || c === 'university' || c === 'kindergarten' || c === 'stadium') return 'inst';
  if (c === 'sand' || c === 'rock' || c === 'beach') return 'bare';
  return null;                                   // railway land and the like: no word on it
}
const ROAD_W = { motorway: 14, trunk: 12, primary: 10, secondary: 9, tertiary: 8, minor: 6.5, service: 4, track: 3, path: 2, busway: 7, raceway: 8 };
const BRICKS = [lin('#c9b48c'), lin('#a8705a'), lin('#8a7a6a'), lin('#bdb8ae')];   // stock, red, sooty, concrete
const WALLS = [lin('#c8b089'), lin('#b0705a'), lin('#e2ddd0'), lin('#cfc6b2'), lin('#9c6b58'), lin('#d6d0c4')];
const ROOFS = [lin('#55585e'), lin('#8e5442'), lin('#6e6a66'), lin('#7a4a3c')];

/** Geometry gathered as it's made: positions, uv, colour, triangles; normals at the end; light [1, 0]. */
class Buf {
  constructor() { this.p = []; this.u = []; this.c = []; this.i = []; this.n = 0; }
  v(x, y, z, u, v, c) { this.p.push(x, y, z); this.u.push(u, v); this.c.push(c[0], c[1], c[2]); return this.n++; }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, b, d, c); }        // a, b across; c, d the next row on
  geo() {
    if (!this.i.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    const lt = new Float32Array(this.n * 2);
    for (let q = 0; q < this.n; q++) lt[q * 2] = 1;
    g.setAttribute('light', new THREE.BufferAttribute(lt, 2));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeVertexNormals();
    return g;
  }
}

export default class Land {
  constructor(world) {
    this.w = world;
    this.own = new Map();                     // chunk k → its instanced meshes (disposed when the chunk goes)
    this.bOwner = new Map(); this.wOwner = new Map();   // building / water feature → the chunk that drew it
    this._v = new THREE.Vector3();
  }

  async prepare() {
    const w = this.w;
    const lam = (key, o, patch) => w.mat('land-' + key, () => { const m = new THREE.MeshLambertMaterial(o); if (patch) m.onBeforeCompile = patch; return w.lit(m); });
    this.mGround = lam('ground', { map: w.tex('land-ground', groundTex), vertexColors: true });
    this.mBrick = lam('brick', { map: w.tex('land-brick', brickTex), vertexColors: true });
    this.mSteel = lam('steel', { color: 0x6a7176, vertexColors: true });
    this.mFacade = lam('facade', { map: w.tex('land-facade', facadeTex), vertexColors: true });
    this.mRoof = lam('roof', { vertexColors: true });
    this.mFence = lam('fence', { map: w.tex('land-fence', fenceTex), alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide });
    // trees: one atlas of four; the instance colour carries the kind (its whole part) and a tint (the rest)
    this.mTree = lam('tree', { map: w.tex('land-tree', treeTex), alphaTest: 0.42, alphaToCoverage: true }, (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_INSTANCING_COLOR\n\tvMapUv.x = ( vMapUv.x + floor( instanceColor.r ) ) * 0.25;\n#endif')
        .replace('#include <color_vertex>', THREE.ShaderChunk.color_vertex.replace('vColor.xyz *= instanceColor.xyz;', 'vColor.xyz *= fract( instanceColor.xyz );'));
    });
    this.treeGeo = treeGeometry();
    this.far = new FarLand(this);
    this.sky = makeSky(w);
    w.group.add(this.sky, this.far.group);
  }

  // ------------------------------------------------------------------------------------------ where it goes
  /** Is s within the near ground's reach (open, on a bridge, or within REACH of one)? */
  _covered(s) { return this._openDist(s) <= REACH; }
  /** How far s is from the open (0 out in it, or on a bridge). */
  _openDist(s) {
    let d = Infinity;
    for (const sp of this.w.spans) if (sp.env === 'open' || sp.env === 'bridge') d = Math.min(d, s < sp.s0 ? sp.s0 - s : s > sp.s1 ? s - sp.s1 : 0);
    return d;
  }
  _cat(s) { const e = this.w.envAt(s); return e === 'open' ? 'open' : e === 'bridge' ? 'bridge' : 'under'; }

  build({ k, s0, s1 }) {
    const w = this.w;
    this._free(k);
    if (!w.spans.some((sp) => (sp.env === 'open' || sp.env === 'bridge') && sp.s1 > s0 - REACH && sp.s0 < s1 + REACH)) return null;
    // ms per part, summed (for tuning: __tt.cab.ride.world.builders.find((b) => b.name === 'land').prof)
    const pf = (this.prof ||= {}); let t = performance.now();
    const lap = (name) => { const n = performance.now(); pf[name] = (pf[name] || 0) + n - t; t = n; };
    const C = this._local(s0, s1); lap('local');
    const F = this._features(C, s0, s1); lap('features');
    const R = this._rows(s0, s1, F); lap('rows');
    const ground = new Buf(), brick = new Buf(), steel = new Buf(), fence = new Buf();
    this._ground(R, s0, s1, ground, brick, F); lap('ground');
    this._walls(R, s0, s1, brick);
    this._fences(R, s0, s1, fence, F);
    this._bridges(R, s0, s1, brick, steel, ground);
    this._overs(R, s0, s1, brick, F, C); lap('structures');
    this._roads(R, s0, s1, ground, F, C);
    this._water(k, R, s0, s1, ground, F); lap('roads');
    const g = new THREE.Group(); g.name = 'land';
    const add = (buf, m) => { const geo = buf.geo(); if (geo) g.add(new THREE.Mesh(geo, m)); };
    add(ground, this.mGround); add(brick, this.mBrick); add(steel, this.mSteel); add(fence, this.mFence); lap('geo');
    const bl = this._buildings(k, s0, s1, F, C, R);
    if (bl) g.add(bl);
    lap('buildings');
    const tr = this._trees(R, s0, s1, F);
    if (tr) { g.add(tr); this.own.set(k, [tr]); }
    lap('trees');
    pf.n = (pf.n || 0) + 1;
    return g;
  }
  /** Let go of what chunk k had of ours (its instanced meshes' buffers). */
  _free(k) { const l = this.own.get(k); if (l) { for (const m of l) m.dispose(); this.own.delete(k); } }

  /** The ride near the chunk, every 5 m, for finding where things are: proj(x, z) → { s, lat, d }. */
  _local(s0, s1) {
    const w = this.w, a = s0 - 60, n = Math.round((s1 - s0 + 120) / 5) + 1;
    const X = new Float64Array(n), Z = new Float64Array(n), S = new Float64Array(n);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const o = w.frame(a + i * 5);
      X[i] = o.p.x; Z[i] = o.p.z; S[i] = a + i * 5;
      x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); z0 = Math.min(z0, Z[i]); z1 = Math.max(z1, Z[i]);
    }
    const out = { s: 0, lat: 0, d: 0 };
    const proj = (x, z) => {
      // the nearest of every 4th point, then the segments round it
      let bd = Infinity, bi = 0;
      for (let i = 0; i < n; i += 4) { const dx = x - X[i], dz = z - Z[i], d2 = dx * dx + dz * dz; if (d2 < bd) { bd = d2; bi = i; } }
      bd = Infinity;
      for (let i = Math.max(0, bi - 5); i < Math.min(n - 1, bi + 5); i++) {
        const ax = X[i], az = Z[i], dx = X[i + 1] - ax, dz = Z[i + 1] - az, L2 = dx * dx + dz * dz;
        const t = L2 ? clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1) : 0;
        const ex = x - (ax + dx * t), ez = z - (az + dz * t), d2 = ex * ex + ez * ez;
        if (d2 < bd) { bd = d2; const L = Math.sqrt(L2) || 1; out.s = S[i] + (S[i + 1] - S[i]) * t; out.lat = (ex * dz - ez * dx) / L; }
      }
      out.d = Math.sqrt(bd);
      return out;
    };
    return { proj, x0, z0, x1, z1, a, b: a + (n - 1) * 5 };
  }

  /** What the survey has near the chunk, sorted for the jobs below. */
  _features(C, s0, s1) {
    const w = this.w, sv = w.survey, F = { trk: new Map(), bnear: new Map(), occ: new Grid(C, 240), land: [], water: [], roads: [], bld: [] };
    // span boundaries where the kind of ground changes; portals (into and out of tunnels)
    F.bounds = []; F.portals = [];
    for (let i = 1; i < w.spans.length; i++) {
      const a = w.spans[i - 1], b = w.spans[i], ca = a.env === 'open' ? 0 : a.env === 'bridge' ? 1 : 2, cb = b.env === 'open' ? 0 : b.env === 'bridge' ? 1 : 2;
      if (ca !== cb && b.s0 > s0 - 300 && b.s0 < s1 + 300) { F.bounds.push(b.s0); if ((ca === 2) !== (cb === 2)) F.portals.push(b.s0); }
    }
    // surface stations' platforms (S.plats once the station builder's laid them, else S.s0/s1/side/edge)
    F.stations = w.stations.filter((S) => S && (S.kind === 'surface' || S.plats) && S.s1 > s0 - 80 && S.s0 < s1 + 80);
    if (!sv) return F;
    const P = C.proj;
    // other tracks beside ours: how far out the formation goes (per STEP bin: the furthest left and right)
    for (const t of sv.query('tracks', C.x0 - 40, C.z0 - 40, C.x1 + 40, C.z1 + 40)) {
      if (t.brunnel === 'tunnel' || t.brunnel === 'bridge') continue;
      const a = t.xz;
      for (let i = 0; i + 3 < a.length; i += 2) {
        // (a segment wholly to one side and well off, or wholly before or after the chunk, can't matter)
        const pa = P(a[i], a[i + 1]), sA = pa.s, lA = pa.lat, pb = P(a[i + 2], a[i + 3]);
        if ((lA > 30 && pb.lat > 30) || (lA < -30 && pb.lat < -30) || (sA < s0 - 25 && pb.s < s0 - 25) || (sA > s1 + 25 && pb.s > s1 + 25)) continue;
        const L = Math.hypot(a[i + 2] - a[i], a[i + 3] - a[i + 1]), m = Math.max(1, Math.ceil(L / 8));
        for (let j = 0; j <= m; j++) {
          const q = P(a[i] + (a[i + 2] - a[i]) * j / m, a[i + 1] + (a[i + 3] - a[i + 1]) * j / m);
          if (q.s < s0 - 20 || q.s > s1 + 20 || Math.abs(q.lat) > 26 || Math.abs(q.lat) < 0.9) continue;
          const b = Math.round(q.s / STEP);
          let e = F.trk.get(b);
          if (!e) F.trk.set(b, (e = [-Infinity, Infinity]));
          if (q.lat > 0) e[0] = Math.max(e[0], q.lat); else e[1] = Math.min(e[1], q.lat);
        }
      }
    }
    // buildings: those to draw (and how near they come, for retaining walls), and the ground they cover (no trees)
    for (const f of sv.query('buildings', C.x0 - BLD, C.z0 - BLD, C.x1 + BLD, C.z1 + BLD)) {
      const a = f.xz, bx = f.box;
      const c = P((bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2), rad = Math.hypot(bx[2] - bx[0], bx[3] - bx[1]) / 2;
      if (c.s < s0 - 30 || c.s > s1 + 30) continue;
      F.bld.push({ f, s: c.s, lat: c.lat, rad });
      if (Math.abs(c.lat) - rad < 60) {
        for (let i = 0; i + 1 < a.length; i += 2) {
          const q = P(a[i], a[i + 1]), b = Math.round(q.s / STEP);
          let e = F.bnear.get(b);
          if (!e) F.bnear.set(b, (e = [Infinity, Infinity]));
          if (q.lat > 0) e[0] = Math.min(e[0], q.lat); else e[1] = Math.min(e[1], -q.lat);
        }
      }
      if (Math.abs(c.lat) - rad < 230) F.occ.box(bx);
    }
    for (const f of sv.query('land', C.x0 - 230, C.z0 - 230, C.x1 + 230, C.z1 + 230)) {
      const kd = landKind(f);
      if (kd) F.land.push({ f, kd, pr: LAND[kd][2] });
    }
    F.land.sort((p, q) => q.pr - p.pr);
    F.water = sv.query('water', C.x0 - 120, C.z0 - 120, C.x1 + 120, C.z1 + 120);
    F.roads = sv.query('roads', C.x0 - 110, C.z0 - 110, C.x1 + 110, C.z1 + 110);
    for (const r of F.roads) {
      if (r.brunnel === 'tunnel') continue;
      const a = r.xz, wide = (ROAD_W[r.cls] || 5) > 5;
      for (let i = 0; i + 3 < a.length; i += 2) {
        const L = Math.hypot(a[i + 2] - a[i], a[i + 3] - a[i + 1]), m = Math.ceil(L / 4);
        for (let j = 0; j <= m; j++) {
          F.occ.dot(a[i] + (a[i + 2] - a[i]) * j / m, a[i + 1] + (a[i + 3] - a[i + 1]) * j / m, wide);
        }
      }
    }
    return F;
  }
  /** The land's kind at (x, z), or 'water', or 'none'. */
  _landAt(F, x, z) {
    for (const f of F.water) if (inBox(f.box, x, z) && inPoly(f.xz, x, z)) return 'water';
    for (const l of F.land) if (inBox(l.f.box, x, z) && inPoly(l.f.xz, x, z)) return l.kd;
    return 'none';
  }

  // ------------------------------------------------------------------------------------------ the near ground's shape
  _rows(s0, s1, F) {
    const list = [];
    for (let s = s0 - 10; s <= s1 + 10 + 1e-6; s += STEP) list.push(s);
    for (const b of F.bounds) if (b > s0 - 10 && b < s1 + 10) list.push(b - 0.05, b + 0.05);
    list.sort((a, b) => a - b);
    const R = list.map((s) => this._row(s, F));
    // retaining walls: where 3 of the 5 rows round one want one (so they don't flicker on and off)
    for (let i = 0; i < R.length; i++) for (let j = 0; j < 2; j++) {
      let n = 0;
      for (let d = -2; d <= 2; d++) n += R[i + d]?.raw[j] ? 1 : 0;
      R[i].wall[j] = R[i].cat === 'open' && !R[i].st && n >= 3;
    }
    for (const r of R) this._profile(r);
    return R;
  }
  _row(s, F) {
    const w = this.w, o = w.frame(s);
    const r = { s, px: o.p.x, pz: o.p.z, lx: o.l.x, lz: o.l.z, rail: o.p.y, form: o.p.y - 0.45, cat: this._cat(s), cov: this._covered(s),
      raw: [false, false], wall: [false, false], meet: [0, 0], gm: [0, 0], e: [E_L, -E_R], st: false, pts: new Float32Array(NC * 2), col: null };
    // the formation: wider for other tracks beside ours, and for a surface station's platforms
    const b = Math.round(s / STEP);
    for (let d = -1; d <= 1; d++) {
      const t = F.trk.get(b + d);
      if (t) { r.e[0] = Math.max(r.e[0], t[0] + 2.4); r.e[1] = Math.max(r.e[1], -t[1] + 2.4); }
    }
    for (const S of F.stations) {
      if (S.plats) {
        // every platform the station builder laid (ours and those across other tracks): laterals sd·e … sd·(e + W),
        // and the ramps at their ends (up to 6.5 m)
        for (const p of S.plats) if (s >= p.s0 - 7 && s <= p.s1 + 7) { r.st = true; const j = p.sd > 0 ? 0 : 1; r.e[j] = Math.max(r.e[j], p.e + p.W + 1.5); }
      } else if (s >= S.s0 - 4 && s <= S.s1 + 4) {
        r.st = true;
        if (S.side !== 'R') r.e[0] = Math.max(r.e[0], S.edge + 7);
        if (S.side !== 'L') r.e[1] = Math.max(r.e[1], S.edge + 7);
      }
    }
    r.e[0] = Math.min(r.e[0], 40); r.e[1] = Math.min(r.e[1], 40);
    if (r.cat === 'under') return r;
    // where a 1 in 2 slope from the cess meets the ground; walls where it's deep near a portal or houses come close
    let dp = Infinity;
    for (const p of F.portals) dp = Math.min(dp, Math.abs(s - p));
    for (let j = 0; j < 2; j++) {
      const sg = j ? -1 : 1, e = r.e[j], a1 = e + 1.2, f = r.form;
      const T = (a) => w.terrain(r.px + r.lx * sg * a, r.pz + r.lz * sg * a);
      let a = a1 + 2 * Math.abs(T(a1 + 4) - f);
      for (let it = 0; it < 4; it++) a = a1 + 2 * Math.abs(T(Math.min(a, 70)) - f);
      a = clamp(a, a1 + 0.6, 70);
      r.meet[j] = a; r.gm[j] = T(a);
      const d = r.gm[j] - f;
      let near = Infinity;
      for (let q = -2; q <= 2; q++) { const n = F.bnear.get(b + q); if (n) near = Math.min(near, n[j]); }
      r.raw[j] = r.cat === 'open' && !r.st && ((d > 1.5 && dp < 70) || (d > 4 && dp < 220) || (d > 2.2 && near < a + 5) || d > 9);
    }
    return r;
  }
  /** The row's points across (lat, height), left outer → right outer, and their colours. */
  _profile(r) {
    const w = this.w, P = r.pts, f = r.form;
    const T = (lat) => w.terrain(r.px + r.lx * lat, r.pz + r.lz * lat);
    const put = (c, lat, y) => { P[c * 2] = lat; P[c * 2 + 1] = y; };
    r.top = [0, 0];
    for (let j = 0; j < 2; j++) {
      const sg = j ? -1 : 1, e = r.e[j], A = new Float32Array(NP), Y = new Float32Array(NP);
      if (r.cat === 'open' && r.wall[j]) {
        const top = Math.max(f + 1.2, T(sg * (e + 2.5)));
        r.top[j] = top;
        A[0] = e; Y[0] = f; A[1] = e + 1.0; Y[1] = f - 0.05; A[2] = e + 1.05; Y[2] = top;
        A[3] = e + 1.7; Y[3] = Math.max(T(sg * A[3]), top - 0.3); A[4] = e + 2.4; Y[4] = T(sg * A[4]);
      } else if (r.cat !== 'under') {
        A[0] = e; Y[0] = f; A[1] = e + 1.2; Y[1] = f - 0.15;
        A[3] = r.meet[j]; Y[3] = r.gm[j]; A[2] = (A[1] + A[3]) / 2; Y[2] = (Y[1] + Y[3]) / 2;
        A[4] = clamp(Math.max(A[3] + 1.5, e + 5.5), A[3] + 0.5, 85); Y[4] = T(sg * A[4]);
      } else {
        A[0] = e; A[1] = e + 1.2; A[2] = e + 2; A[3] = e + 3; A[4] = e + 6.5;
        for (let q = 0; q < 5; q++) Y[q] = T(sg * A[q]);
      }
      for (let q = 5; q < NP; q++) { A[q] = A[4] + (Math.max(OUT, A[4] + 10) - A[4]) * F_OUT[q - 5]; Y[q] = T(sg * A[q]); }
      // under a bridge: the ground below (through a bank), or at least a passage under the deck (in a cutting)
      if (r.cat === 'bridge') { const lim = Math.max(e + 3, r.gm[j] < f ? A[3] : 0); for (let q = 0; q < NP; q++) if (A[q] <= lim) Y[q] = Math.min(Y[q], T(sg * A[q]), f - 2.4); }
      if (r.cat === 'under') for (let q = 0; q < NP; q++) if (A[q] < 10) Y[q] = Math.max(Y[q], r.rail + 6.5);   // over a box's roof
      for (let q = 0; q < NP; q++) put(j ? NP + 1 + q : NP - 1 - q, sg * A[q], Y[q]);
    }
    const y0 = r.cat === 'open' ? f - 0.05 : r.cat === 'bridge' ? Math.min(T(0), f - 2.4) : Math.max(T(0), r.rail + 6.5);
    put(NP, 0, y0);
  }
  /** The near ground's height at (s, lat), from the rows (beyond them, the real ground). */
  _yAt(R, s, lat) {
    if (Math.abs(lat) > OUT - 0.5) return this.w.terrain(...this._xz(R, s, lat));
    let lo = 0, hi = R.length - 1;
    if (s <= R[0].s) hi = 0; else if (s >= R[hi].s) lo = hi;
    else while (hi - lo > 1) { const m = (lo + hi) >> 1; if (R[m].s <= s) lo = m; else hi = m; }
    const at = (r) => rowY(r, lat);
    const A = R[lo], B = R[hi];
    if (lo === hi || B.s - A.s < 1e-6) return at(A);
    const t = (s - A.s) / (B.s - A.s);
    return at(A) * (1 - t) + at(B) * t;
  }
  /** The ground's height as drawn at (s, lat) (and x, z): the near ground, else the far land (sunk near the line). */
  _gy(R, s, lat, x, z) {
    const al = Math.abs(lat);
    if (al < OUT - 0.5 && s >= R[0].s && s <= R[R.length - 1].s) return this._yAt(R, s, lat);
    return this.w.terrain(x, z) - (al < 95 ? 1.2 : al < 125 ? (1.2 * (125 - al)) / 30 : 0);
  }
  _xz(R, s, lat) {
    let lo = 0, hi = R.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (R[m].s <= s) lo = m; else hi = m; }
    const best = Math.abs(R[lo].s - s) <= Math.abs(R[hi].s - s) ? R[lo] : R[hi];
    const ds = s - best.s, fx = -best.lz, fz = best.lx;      // forward = (−l.z, l.x)
    return [best.px + fx * ds + best.lx * lat, best.pz + fz * ds + best.lz * lat];
  }
  _mesh(R, i, s0, s1) { const r = R[i]; return r.cov && r.s >= s0 - 1e-6 && r.s <= s1 + 1e-6; }

  // ------------------------------------------------------------------------------------------ the ground itself
  _ground(R, s0, s1, B, brick, F) {
    const base = new Int32Array(R.length).fill(-1);
    for (let i = 0; i < R.length; i++) {
      if (!this._mesh(R, i, s0, s1)) continue;
      const r = R[i], P = r.pts;
      base[i] = B.n;
      for (let c = 0; c < NC; c++) {
        const lat = P[c * 2], y = P[c * 2 + 1], x = r.px + r.lx * lat, z = r.pz + r.lz * lat;
        const j = c < NP ? NP - 1 - c : c > NP ? c - NP - 1 : -1, side = c < NP ? 0 : 1;
        let col;
        if (r.cat === 'open') {
          if (j <= 0) col = C_GRIME;
          else if (j === 1) col = r.wall[side] ? C_GRIME : C_CESS;
          else if (j === 2) col = r.wall[side] ? C_GRASS : Math.abs(r.gm[side] - r.form) < 0.6 ? C_GRASS : C_SLOPE;
          else if (j === 3) col = C_SLOPE;
          else col = this._landCol(F, x, z);
        } else if (r.cat === 'bridge') col = j <= 2 ? C_EARTH : this._landCol(F, x, z);
        else col = j <= 3 ? C_GRASS : this._landCol(F, x, z);
        const v = 0.86 + 0.28 * hash(Math.round(x * 2), Math.round(z * 2));
        B.v(x, y, z, x / 6, z / 6, [col[0] * v, col[1] * v, col[2] * v]);
      }
    }
    for (let i = 0; i + 1 < R.length; i++) {
      if (base[i] < 0 || base[i + 1] < 0) continue;
      const A = R[i], Bq = R[i + 1], thin = Bq.s - A.s < 0.2;
      const portal = thin && (A.cat === 'under') !== (Bq.cat === 'under');
      const abut = thin && !portal && A.cat !== Bq.cat;
      for (let c = 0; c < NC - 1; c++) {
        if (portal) { this._wing(brick, A, Bq, c); continue; }
        const a = base[i] + c, b = a + 1, cc = base[i + 1] + c, d = cc + 1;
        if (abut) {
          const dy = Math.max(Math.abs(A.pts[c * 2 + 1] - Bq.pts[c * 2 + 1]), Math.abs(A.pts[c * 2 + 3] - Bq.pts[c * 2 + 3]));
          if (dy > 0.3) { this._quadOf(brick, A, Bq, c, BRICKS[2]); continue; }
        }
        B.quad(a, b, cc, d);
      }
    }
  }
  _landCol(F, x, z) {
    const kd = this._landAt(F, x, z);
    return kd === 'water' ? C_WATER : LAND[kd][0];
  }
  /** One quad of the near ground's columns c, c+1 between rows A and B, into another buffer (an abutment's face). */
  _quadOf(buf, A, B, c, col) {
    const pt = (r, cc) => { const lat = r.pts[cc * 2], y = r.pts[cc * 2 + 1]; return [r.px + r.lx * lat, y, r.pz + r.lz * lat, lat]; };
    const p = [pt(A, c), pt(A, c + 1), pt(B, c), pt(B, c + 1)];
    const ids = p.map((q, k) => buf.v(q[0], q[1], q[2], q[3] / 1.8, q[1] / 1.2, col));
    buf.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  /** At a portal, the step between the cutting (row A or B) and the hill over the tunnel: left open within HEAD m of
   *  the line (the tunnel builder's headwall and its opening), a brick wing wall beyond it. */
  _wing(buf, A, B, c) {
    const la = A.pts[c * 2], lb = A.pts[c * 2 + 2];
    for (const [p, q] of [[la, Math.max(lb, HEAD)], [Math.min(la, -HEAD), lb]]) {
      if (p - q < 0.05) continue;
      const ya = [rowY(A, p), rowY(A, q)], yb = [rowY(B, p), rowY(B, q)];
      if (Math.max(Math.abs(ya[0] - yb[0]), Math.abs(ya[1] - yb[1])) < 0.3) continue;
      const P = (r, lat, y) => buf.v(r.px + r.lx * lat, y, r.pz + r.lz * lat, lat / 1.8, y / 1.2, BRICKS[2]);
      buf.quad(P(A, p, ya[0]), P(A, q, ya[1]), P(B, p, yb[0]), P(B, q, yb[1]));
    }
  }
  /** Strips along the rows through a cross-section given per row ([lat, y, …]), with brick-like uv (u along s). */
  _strip(buf, rows, prof, col) {
    let prev = null;
    for (const r of rows) {
      if (!r) { prev = null; continue; }
      const P = prof(r);
      if (!P) { prev = null; continue; }
      // each face its own vertices (crisp edges; a level face's texture runs across, an upright one's up)
      const ids = [], cl = typeof col === 'function' ? col(r) : col;
      for (let q = 0; q + 3 < P.length; q += 2) {
        const flat = Math.abs(P[q + 3] - P[q + 1]) < Math.abs(P[q + 2] - P[q]);
        for (let e = 0; e < 4; e += 2) {
          const lat = P[q + e], y = P[q + e + 1];
          ids.push(buf.v(r.px + r.lx * lat, y, r.pz + r.lz * lat, r.s / 1.8, (flat ? lat : y) / 1.2, cl));
        }
      }
      if (prev && prev.length === ids.length) for (let q = 0; q + 1 < ids.length; q += 2) buf.quad(prev[q], prev[q + 1], ids[q], ids[q + 1]);
      prev = ids;
    }
  }

  // ------------------------------------------------------------------------------------------ walls and fences
  _walls(R, s0, s1, buf) {
    for (let j = 0; j < 2; j++) {
      const rows = R.map((r, i) => (this._mesh(R, i, s0, s1) && r.wall[j] ? r : null));
      const col = BRICKS[Math.floor(hash(Math.floor(s0 / 400), 7) * 3)];
      this._strip(buf, rows, (r) => {
        const e = r.e[j], fa = e + 0.62, ba = e + 1.25, t = r.top[j] + 0.3, b = r.form - 0.3;
        return j === 0 ? [ba, t, fa, t, fa, b] : [-fa, b, -fa, t, -ba, t];
      }, col);
    }
  }
  _fences(R, s0, s1, buf, F) {
    for (let j = 0; j < 2; j++) {
      // palisade in town (houses near), post and wire elsewhere
      let near = Infinity;
      for (const [b, n] of F.bnear) if (b * STEP >= s0 - 50 && b * STEP <= s1 + 50) near = Math.min(near, n[j]);
      const pal = near < 45 || R.some((r) => r.wall[j]) || hash(Math.floor(s0 / 300), j + 3) < 0.25, H = pal ? 2.0 : 1.4, v0 = pal ? 0.52 : 0.02, v1 = pal ? 0.98 : 0.48;
      let prev = null;
      for (let i = 0; i < R.length; i++) {
        const r = R[i];
        if (!this._mesh(R, i, s0, s1) || r.cat !== 'open' || r.st) { prev = null; continue; }
        const sg = j ? -1 : 1, c = j ? NP + 1 + 4 : NP - 1 - 4, lat = r.wall[j] ? sg * (r.e[j] + 0.95) : r.pts[c * 2], y = r.wall[j] ? r.top[j] + 0.3 : r.pts[c * 2 + 1];
        const x = r.px + r.lx * lat, z = r.pz + r.lz * lat, u = r.s / 2;
        const lo = buf.v(x, y - 0.05, z, u, v0, [1, 1, 1]), hi = buf.v(x, y + H, z, u, v1, [1, 1, 1]);
        if (prev) { if (j === 0) buf.quad(prev[1], prev[0], hi, lo); else buf.quad(prev[0], prev[1], lo, hi); }
        prev = [lo, hi];
      }
    }
  }

  // ------------------------------------------------------------------------------------------ bridges
  /** The line's own bridges and viaducts: deck, parapets (brick) or plate girders (steel), arches and piers. */
  _bridges(R, s0, s1, brick, steel, ground) {
    const w = this.w;
    for (const sp of w.spans) {
      if (sp.env !== 'bridge' || sp.s1 <= s0 || sp.s0 >= s1 || !isFinite(sp.s0) || !isFinite(sp.s1)) continue;
      const L = sp.s1 - sp.s0, mid = w.frame((sp.s0 + sp.s1) / 2), hgt = mid.p.y - w.terrain(mid.p.x, mid.p.z);
      const arch = L >= 28 && hgt >= 4.5, col = arch ? BRICKS[Math.floor(hash(Math.round(sp.s0), 3) * 3)] : [1, 1, 1];
      const a = Math.max(s0, sp.s0), b = Math.min(s1, sp.s1), st = arch ? 1 : 2, n = Math.max(1, Math.ceil((b - a) / st));
      const nA = Math.max(2, Math.round(L / 11)), span = L / nA, crown = -1.0, rise = Math.min(span * 0.42, Math.max(0.8, hgt - 2.8));
      const bot = (s) => {
        if (!arch) return -1.35;
        const t = (s - sp.s0) - Math.floor((s - sp.s0) / span) * span, h = span / 2 - 0.8;
        const u = (t - span / 2) / h;
        return Math.abs(u) >= 1 ? crown - rise : crown - rise + rise * Math.sqrt(1 - u * u);
      };
      const rows = [];
      for (let i = 0; i <= n; i++) rows.push(this._rowLite(a + (b - a) * i / n));
      const top = arch ? 1.05 : 1.25, th = arch ? 0.4 : 0.3;
      // parapets (or girders) and the deck's sides and soffit; the deck's top (beside the ballast) is cess
      const prof = (r) => {
        const dl = r.e[0] + 0.4, dr = r.e[1] + 0.4, f = r.rail - 0.45, y = (h) => r.rail + h, bt = r.rail + bot(r.s) - 0.45;
        return [-(dr - th), f, -(dr - th), y(top), -dr, y(top), -dr, bt, dl, bt, dl, y(top), dl - th, y(top), dl - th, f];
      };
      this._strip(arch ? brick : steel, rows, prof, col);
      this._strip(ground, rows, (r) => [r.e[0] + 0.4 - th, r.rail - 0.45, -(r.e[1] + 0.4 - th), r.rail - 0.45], C_GRIME);
      // piers between the arches (or every 20 m under a long girder bridge), down to the ground
      const pierS = [];
      if (arch) for (let i = 1; i < nA; i++) pierS.push(sp.s0 + i * span);
      else if (L > 30 && hgt > 4) for (let i = 1; i < Math.round(L / 20); i++) pierS.push(sp.s0 + i * L / Math.round(L / 20));
      for (const ps of pierS) {
        if (ps < s0 || ps >= s1) continue;
        const r = this._rowLite(ps), dl = r.e[0] + 0.2, dr = r.e[1] + 0.2, yTop = r.rail + bot(ps) - 0.45 + 0.05;
        const g = Math.min(w.terrain(r.px, r.pz), w.terrain(r.px + r.lx * dl, r.pz + r.lz * dl), w.terrain(r.px - r.lx * dr, r.pz - r.lz * dr)) - 0.5;
        if (yTop - g < 0.5) continue;
        const cl = (dl - dr) / 2, hw = (dl + dr) / 2;
        box(arch ? brick : steel, r.px + r.lx * cl, (yTop + g) / 2, r.pz + r.lz * cl, -r.lz, r.lx, arch ? 0.9 : 0.6, (yTop - g) / 2, hw, col);
      }
    }
  }
  /** A row's frame and formation widths only (for bridges and overbridges). */
  _rowLite(s) {
    const o = this.w.frame(s);
    return { s, px: o.p.x, pz: o.p.z, lx: o.l.x, lz: o.l.z, rail: o.p.y, e: [E_L, -E_R] };
  }
  /** Road bridges over the line: world.overs, and OpenStreetMap's road bridges that cross it in this chunk. */
  _overs(R, s0, s1, buf, F, C) {
    const w = this.w, list = [];
    for (const r of F.roads) {
      if (r.brunnel !== 'bridge') continue;
      const a = r.xz;
      for (let i = 0; i + 3 < a.length; i += 2) {
        const p = C.proj(a[i], a[i + 1]), sA = p.s, lA = p.lat, dA = p.d;
        const q = C.proj(a[i + 2], a[i + 3]), sB = q.s, lB = q.lat, dB = q.d;
        if (Math.sign(lA) === Math.sign(lB) || Math.min(dA, dB) > 60) continue;
        const t = lA / (lA - lB), sc = sA + (sB - sA) * t;
        if (sc < s0 || sc >= s1 || this._cat(sc) !== 'open') continue;
        const dx = a[i + 2] - a[i], dz = a[i + 3] - a[i + 1], L = Math.hypot(dx, dz);
        list.push({ s: sc, dx: dx / L, dz: dz / L, wd: (ROAD_W[r.cls] || 6) + 2 });
      }
    }
    for (const o of w.overs) {
      const sc = (o.s0 + o.s1) / 2;
      if (sc < s0 || sc >= s1 || this._cat(sc) !== 'open' || list.some((q) => Math.abs(q.s - sc) < 18)) continue;
      const fr = w.frame(sc);
      list.push({ s: sc, dx: fr.l.x, dz: fr.l.z, wd: clamp(o.s1 - o.s0, 7, 20) });
    }
    for (const o of list) {
      const r = R.reduce((p, q) => (Math.abs(q.s - o.s) < Math.abs(p.s - o.s) ? q : p));
      const fx = -r.lz, fz = r.lx, sin = Math.max(0.35, Math.abs(o.dx * fz - o.dz * fx));
      // span from crest to crest (or a little past the formation), at the ground's height there, clear of the train
      const reachL = (r.cat === 'open' ? (r.wall[0] ? r.e[0] + 1.3 : r.meet[0]) : r.e[0] + 2) + 2, reachR = (r.cat === 'open' ? (r.wall[1] ? r.e[1] + 1.3 : r.meet[1]) : r.e[1] + 2) + 2;
      const gL = this._yAt(R, o.s, reachL), gR = this._yAt(R, o.s, -reachR);
      const deck = Math.max(r.rail + 5.9, Math.min(gL, gR) - 0.2), th = 1.0;          // its soffit ≥ 4.9 m over the rail
      const cx = r.px + r.lx * (reachL - reachR) / 2, cz = r.pz + r.lz * (reachL - reachR) / 2, half = (reachL + reachR) / 2 / sin + 3;
      // the road's axis across the line, pointing left
      let ax = o.dx, az = o.dz;
      if (ax * r.lx + az * r.lz < 0) { ax = -ax; az = -az; }
      const col = BRICKS[o.s % 2 < 1 ? 0 : 1], grey = BRICKS[3];
      box(buf, cx, deck - th / 2, cz, ax, az, half, th / 2, o.wd / 2, grey);
      // parapets on both edges of the deck
      for (const sg of [1, -1]) box(buf, cx + az * sg * (o.wd / 2 - 0.2), deck + 0.55, cz - ax * sg * (o.wd / 2 - 0.2), ax, az, half, 0.55, 0.2, col);
      // abutments either side of the formation
      for (const [lat, g] of [[r.e[0] + 1.0, gL], [-(r.e[1] + 1.0), gR]]) {
        const sg = Math.sign(lat), bx = r.px + r.lx * (lat + sg * 0.8), bz = r.pz + r.lz * (lat + sg * 0.8), y0 = r.form - 0.3;
        if (deck - th - y0 < 0.5) continue;
        box(buf, bx, (deck - th + y0) / 2, bz, fx, fz, o.wd / 2 / sin + 0.5, (deck - th - y0) / 2, 0.8, col);
      }
    }
  }

  // ------------------------------------------------------------------------------------------ roads and water
  _roads(R, s0, s1, B, F, C) {
    const zone = (s, lat) => {
      const r = R.reduce((p, q) => (Math.abs(q.s - s) < Math.abs(p.s - s) ? q : p)), j = lat > 0 ? 0 : 1;
      return r.cat === 'open' ? (r.wall[j] ? r.e[j] + 1.5 : r.meet[j] + 1) : r.cat === 'bridge' ? 0 : r.e[j] + 1;
    };
    for (const rd of F.roads) {
      if (rd.brunnel === 'tunnel' || rd.brunnel === 'bridge') continue;
      const hw = (ROAD_W[rd.cls] || 5) / 2, path = rd.cls === 'path' || rd.cls === 'track', col = path ? C_PATH : C_ROAD, lift = path ? 0.14 : 0.18 + hw * 0.004;
      const a = rd.xz;
      for (let i = 0; i + 3 < a.length; i += 2) {
        const mx = (a[i] + a[i + 2]) / 2, mz = (a[i + 1] + a[i + 3]) / 2, m = C.proj(mx, mz);
        if (m.s < s0 || m.s >= s1 || Math.abs(m.lat) > OUT - 4) continue;
        const L = Math.hypot(a[i + 2] - a[i], a[i + 3] - a[i + 1]), n = Math.max(1, Math.ceil(L / 8));
        if (L < 0.5) continue;
        const dx = (a[i + 2] - a[i]) / L, dz = (a[i + 3] - a[i + 1]) / L, lx = dz * hw, lz = -dx * hw;
        let prev = null;
        for (let q = 0; q <= n; q++) {
          const x = a[i] + (a[i + 2] - a[i]) * q / n, z = a[i + 1] + (a[i + 3] - a[i + 1]) * q / n, p = C.proj(x, z);
          if (Math.abs(p.lat) > OUT - 2 || Math.abs(p.lat) < zone(p.s, p.lat)) { prev = null; continue; }
          const y = this._yAt(R, p.s, p.lat) + lift;
          const ids = [B.v(x + lx, y, z + lz, (x + lx) / 6, (z + lz) / 6, col), B.v(x - lx, y, z - lz, (x - lx) / 6, (z - lz) / 6, col)];
          if (prev) B.quad(prev[0], prev[1], ids[0], ids[1]);
          prev = ids;
        }
      }
    }
  }
  _water(k, R, s0, s1, B, F) {
    const w = this.w;
    for (const f of F.water) {
      const o = this.wOwner.get(f);
      if (o !== undefined && o !== k && w.chunks.has(o)) continue;
      const a = f.xz, n = a.length / 2;
      if (n < 3 || n > 600) continue;
      this.wOwner.set(f, k);
      const pts = [];
      let y = Infinity;
      for (let i = 0; i < n; i++) { pts.push(new THREE.Vector2(a[i * 2], a[i * 2 + 1])); if (i % Math.ceil(n / 24) === 0) y = Math.min(y, w.terrain(a[i * 2], a[i * 2 + 1])); }
      if (!isFinite(y)) continue;
      y += 0.05;
      let tris;
      try { tris = THREE.ShapeUtils.triangulateShape(pts, []); } catch { continue; }
      const base = B.n;
      for (const p of pts) B.v(p.x, y, p.y, p.x / 6, p.y / 6, C_WATER);
      for (const t of tris) {
        const [i0, i1, i2] = t, ax = pts[i1].x - pts[i0].x, az = pts[i1].y - pts[i0].y, bx = pts[i2].x - pts[i0].x, bz = pts[i2].y - pts[i0].y;
        // up: (b−a)×(c−a) has y = az·bx − ax·bz > 0
        if (az * bx - ax * bz > 0) B.tri(base + i0, base + i1, base + i2); else B.tri(base + i0, base + i2, base + i1);
      }
    }
  }

  // ------------------------------------------------------------------------------------------ trees
  _trees(R, s0, s1, F) {
    const w = this.w, list = [];
    const ok = (x, z) => !F.occ.has(x, z);
    const put = (s, lat, kind, h, wd, r) => {
      const [x, z] = this._xz(R, s, lat);
      if (!ok(x, z)) return;
      const y = this._gy(R, s, lat, x, z) - 0.3;
      list.push(x, y, z, kind, h, wd, r);
    };
    // the lineside: shrubs near the track, trees up the banks and beyond the fence
    for (let i = 0; i + 1 < R.length; i++) {
      const r = R[i];
      if (!this._mesh(R, i, s0, s1) || r.cat !== 'open' || r.st || r.s >= s1 || R[i + 1].s - r.s < 1) continue;
      const ds = R[i + 1].s - r.s;
      for (let j = 0; j < 2; j++) {
        const sg = j ? -1 : 1, e = r.e[j], fence = Math.abs(r.pts[(j ? NP + 5 : NP - 5) * 2]);
        let near = Infinity;
        for (let q = -2; q <= 2; q++) { const n = F.bnear.get(Math.round(r.s / STEP) + q); if (n) near = Math.min(near, n[j]); }
        // thick in places, thin in others (clumps and gaps), thinner where houses back on to the line
        const dens = (near < 40 ? 0.3 : (0.25 + 0.95 * noise1(r.s / 32, j + 11)) * (0.55 + 0.75 * noise1(r.s / 150, j + 21))) * (r.wall[j] ? 0.5 : 1);
        const a0 = r.wall[j] ? e + 2.6 : e + 2.4, a1 = Math.max(fence + 12, r.meet[j] + 8);
        const cnt = Math.floor(dens * 5 + hash(Math.round(r.s * 10), j));
        for (let q = 0; q < cnt; q++) {
          const h1 = hash(Math.round(r.s * 10) + q * 7919, j * 31 + 1), h2 = hash(Math.round(r.s * 10) + q * 104729, j * 17 + 5), h3 = hash(Math.round(r.s * 13) + q, j + 99);
          let a = a0 + (a1 - a0) * h1;
          const s = r.s + ds * h2;
          let kind, h, wd;
          if (a < e + 6.5 || h3 < 0.22) { kind = 2; h = 1.6 + 2.4 * h2; wd = h * (1.1 + 0.4 * h1); }
          else if (h3 < 0.72) { kind = 0; h = 7 + 8 * h2; wd = h * (0.7 + 0.2 * h1); }
          else if (h3 < 0.84) { kind = 1; h = 8 + 7 * h2; wd = h * 0.45; }
          else { kind = 3; h = 10 + 8 * h2; wd = h * 0.38; }
          a = Math.max(a, e + 1.6 + wd * 0.45);                       // its branches cut back from the track
          put(s, sg * a, kind, h, wd, h1 * 6.28);
        }
      }
    }
    // woods, parks and gardens further off
    for (let s = Math.ceil(s0 / 10) * 10; s < s1; s += 10) {
      for (let lat = -210; lat <= 210; lat += 12) {
        const al = Math.abs(lat), r = R[Math.min(R.length - 1, Math.max(0, Math.round((s - R[0].s) / STEP)))];
        const j = lat > 0 ? 0 : 1, fence = r.cat === 'open' ? Math.abs(r.pts[(j ? NP + 5 : NP - 5) * 2]) + 6 : r.e[j] + 8;
        if (al < fence) continue;
        const h1 = hash(Math.round(s) * 7 + 3, Math.round(lat) * 13 + 1), h2 = hash(Math.round(s) * 11 + 5, Math.round(lat) * 3 + 7);
        const ss = s + (h1 - 0.5) * 9, ll = lat + (h2 - 0.5) * 9;
        const [x, z] = this._xz(R, ss, ll), kd = this._landAt(F, x, z);
        if (kd === 'water') continue;
        const dn = LAND[kd][1] * 1.2;                                  // trees per 100 m²; a cell's 120 m²
        if (hash(Math.round(x * 3), Math.round(z * 3)) > dn) continue;
        const h3 = hash(Math.round(x), Math.round(z) + 77);
        let kind = kd === 'scrub' ? 2 : h3 < 0.6 ? 0 : h3 < 0.8 ? 1 : 3, h = kind === 2 ? 2 + 2 * h1 : 7 + 9 * h2, wd = h * (kind === 0 ? 0.75 : kind === 2 ? 1.2 : 0.42);
        if (kd === 'wood' && kind === 3) kind = 0;
        put(ss, ll, kind, h, wd, h1 * 6.28);
      }
    }
    const n = list.length / 7;
    if (!n) return null;
    const T = THREE, mesh = new T.InstancedMesh(this.treeGeo, this.mTree, n), m = new T.Matrix4(), q = new T.Quaternion(), p = new T.Vector3(), sc = new T.Vector3(), c = new T.Color(), up = new T.Vector3(0, 1, 0);
    for (let i = 0; i < n; i++) {
      const o = i * 7;
      p.set(list[o], list[o + 1], list[o + 2]); q.setFromAxisAngle(up, list[o + 6]); sc.set(list[o + 5], list[o + 4], list[o + 5]);
      mesh.setMatrixAt(i, m.compose(p, q, sc));
      const t = hash(i * 31 + Math.round(list[o]), 5), g = 0.84 + 0.15 * t;
      c.setRGB(list[o + 3] + 0.78 + 0.2 * hash(i, 9), g, 0.72 + 0.25 * t);
      mesh.setColorAt(i, c);
    }
    mesh.name = 'land-trees';
    return mesh;
  }

  // ------------------------------------------------------------------------------------------ buildings
  _buildings(k, s0, s1, F, C, R) {
    const w = this.w, walls = new Buf(), roofs = new Buf();
    for (const c of F.bld) {
      const f = c.f, rad = c.rad;
      if (c.s < s0 || c.s >= s1 || Math.abs(c.lat) > BLD) continue;
      const r = R[Math.min(R.length - 1, Math.max(0, Math.round((c.s - R[0].s) / STEP)))];
      const j = c.lat > 0 ? 0 : 1, clear = r.st ? r.e[j] + 4 : r.e[j] + 1.5;
      if (Math.abs(c.lat) - rad * 0.7 < clear) continue;                 // on the line (or the platforms)
      const o = this.bOwner.get(f);
      if (o !== undefined && o !== k && w.chunks.has(o)) continue;
      this.bOwner.set(f, k);
      this._house(f, walls, roofs, R, C, Math.abs(c.lat) - rad > 126);
    }
    const gw = walls.geo(), gr = roofs.geo();
    if (!gw) return null;
    const g = new THREE.Group();
    g.add(new THREE.Mesh(gw, this.mFacade));
    if (gr) g.add(new THREE.Mesh(gr, this.mRoof));
    return g;
  }
  _house(f, W, Rf, R, C, far) {
    const w = this.w, a = f.xz;
    let n = a.length / 2;
    if (n < 3) return;
    // its outline, anticlockwise seen from above (so the walls face out)
    const X = [], Z = [];
    for (let i = 0; i < n; i++) { X.push(a[i * 2]); Z.push(a[i * 2 + 1]); }
    if (X[0] === X[n - 1] && Z[0] === Z[n - 1]) { X.pop(); Z.pop(); n--; }
    let A = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; A += X[i] * Z[j] - X[j] * Z[i]; }
    if (Math.abs(A) < 12) return;
    if (A > 0) { X.reverse(); Z.reverse(); }
    // the ground under it: the lowest of its corners
    let g = Infinity;
    for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 6))) {
      if (far) { g = Math.min(g, w.terrain(X[i], Z[i])); continue; }
      const q = C.proj(X[i], Z[i]);
      g = Math.min(g, this._gy(R, q.s, q.lat, X[i], Z[i]));
    }
    if (!isFinite(g)) return;
    const hh = hash(Math.round(X[0] * 7), Math.round(Z[0] * 7));
    let col = WALLS[Math.floor(hh * WALLS.length)];
    // (a mapped colour, toned half-way to brick and render: "red" there is a red-brick house, not a pillar box)
    if (f.colour) { try { const cc = new THREE.Color(f.colour); col = [(cc.r + col[0]) / 2, (cc.g + col[1]) / 2, (cc.b + col[2]) / 2]; } catch {} }
    const area = Math.abs(A) / 2, h = Math.max(3, f.h || 8), base = g - 0.4 + (f.mh || 0);
    const pitched = area < 420 && h <= 16 && n <= 12 && !(f.mh > 0);
    const rise = pitched ? Math.min(3.2, Math.sqrt(area) * 0.28) : 0, eave = base + 0.4 + Math.max(2.6, h - rise);
    // walls
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, L = Math.hypot(X[j] - X[i], Z[j] - Z[i]);
      const p = W.v(X[i], base, Z[i], u / 7, 0, col), q = W.v(X[j], base, Z[j], (u + L) / 7, 0, col);
      const pt = W.v(X[i], eave, Z[i], u / 7, (eave - base) / 6, col), qt = W.v(X[j], eave, Z[j], (u + L) / 7, (eave - base) / 6, col);
      W.quad(qt, pt, q, p);
      u += L;
    }
    // roof: hipped along its longest side (small ones), else flat
    const rc = ROOFS[Math.floor(hash(Math.round(Z[0] * 3), 41) * ROOFS.length)];
    const tri = (p, q, r) => {
      const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
      const up = uz * vx - ux * vz;
      const ids = [p, q, r].map((v) => Rf.v(v[0], v[1], v[2], 0, 0, rc));
      if (up >= 0) Rf.tri(ids[0], ids[1], ids[2]); else Rf.tri(ids[0], ids[2], ids[1]);
      void uy; void vy;
    };
    if (pitched) {
      let li = 0, ll = 0;
      for (let i = 0; i < n; i++) { const j = (i + 1) % n, L = Math.hypot(X[j] - X[i], Z[j] - Z[i]); if (L > ll) { ll = L; li = i; } }
      const ux = (X[(li + 1) % n] - X[li]) / ll, uz = (Z[(li + 1) % n] - Z[li]) / ll;
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (let i = 0; i < n; i++) { const pu = X[i] * ux + Z[i] * uz, pv = -X[i] * uz + Z[i] * ux; u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); v0 = Math.min(v0, pv); v1 = Math.max(v1, pv); }
      const um = (u0 + u1) / 2, vm = (v0 + v1) / 2, half = Math.max(0, ((u1 - u0) - (v1 - v0)) / 2), top = eave + rise;
      const cx = um * ux - vm * uz, cz = um * uz + vm * ux;
      const r0 = [cx - ux * half, top, cz - uz * half], r1 = [cx + ux * half, top, cz + uz * half];
      const rOf = (i) => (X[i] * ux + Z[i] * uz > um ? r1 : r0);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, p = [X[i], eave, Z[i]], q = [X[j], eave, Z[j]], ri = rOf(i), rj = rOf(j);
        tri(p, q, rj);
        if (ri !== rj) tri(p, rj, ri);
      }
    } else {
      const pts = X.map((x, i) => new THREE.Vector2(x, Z[i]));
      let tris;
      try { tris = THREE.ShapeUtils.triangulateShape(pts, []); } catch { return; }
      for (const t of tris) tri([X[t[0]], eave, Z[t[0]]], [X[t[1]], eave, Z[t[1]]], [X[t[2]], eave, Z[t[2]]]);
    }
  }

  // ------------------------------------------------------------------------------------------ each frame
  update(u) {
    const w = this.w;
    for (const k of [...this.own.keys()]) if (!w.chunks.has(k)) this._free(k);
    this.far?.update(u);
    if (this.sky) {
      this.sky.visible = u.open > 0.001 || u.view === 'watch';
      const o = w.frame(u.s);
      this.sky.position.set(o.p.x, o.p.y, o.p.z);
    }
  }
  dispose() {
    for (const k of [...this.own.keys()]) this._free(k);
    this.far?.dispose();
    if (this.sky) { this.sky.parent?.remove(this.sky); this.sky.geometry.dispose(); this.sky.material.dispose(); }
    this.treeGeo?.dispose();
  }
}

// ------------------------------------------------------------------------------------------------ helpers
/** A row's height at `lat` (its points run left outer → right outer). */
function rowY(r, lat) {
  const P = r.pts;
  for (let c = 0; c < NC - 1; c++) {
    const a = P[c * 2], b = P[c * 2 + 2];
    if (lat <= a && lat >= b) return a - b > 1e-4 ? P[c * 2 + 1] + (P[c * 2 + 3] - P[c * 2 + 1]) * (a - lat) / (a - b) : Math.max(P[c * 2 + 1], P[c * 2 + 3]);
  }
  return lat > 0 ? P[1] : P[NC * 2 - 1];
}
/** Ground taken (buildings, roads) round a chunk, in 4 m cells: no trees there. */
class Grid {
  constructor(C, pad) {
    this.x0 = C.x0 - pad; this.z0 = C.z0 - pad;
    this.nx = Math.ceil((C.x1 - C.x0 + 2 * pad) / 4) + 1; this.nz = Math.ceil((C.z1 - C.z0 + 2 * pad) / 4) + 1;
    this.a = new Uint8Array(this.nx * this.nz);
  }
  _i(x, z) { const i = Math.floor((x - this.x0) / 4), j = Math.floor((z - this.z0) / 4); return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i; }
  has(x, z) { const i = this._i(x, z); return i >= 0 && this.a[i] === 1; }
  dot(x, z, wide) {
    const i = this._i(x, z);
    if (i < 0) return;
    this.a[i] = 1;
    if (wide) { if (i + 1 < this.a.length) this.a[i + 1] = 1; if (i > 0) this.a[i - 1] = 1; if (i + this.nx < this.a.length) this.a[i + this.nx] = 1; if (i >= this.nx) this.a[i - this.nx] = 1; }
  }
  box(b) {
    const i0 = Math.max(0, Math.floor((b[0] - this.x0) / 4)), i1 = Math.min(this.nx - 1, Math.floor((b[2] - this.x0) / 4));
    const j0 = Math.max(0, Math.floor((b[1] - this.z0) / 4)), j1 = Math.min(this.nz - 1, Math.floor((b[3] - this.z0) / 4));
    for (let j = j0; j <= j1; j++) this.a.fill(1, j * this.nx + i0, j * this.nx + i1 + 1);
  }
}
const inBox =(b, x, z) => x >= b[0] && x <= b[2] && z >= b[1] && z <= b[3];
function inPoly(a, x, z) {
  let inside = false;
  for (let i = 0, j = a.length - 2; i < a.length; j = i, i += 2) {
    const xi = a[i], zi = a[i + 1], xj = a[j], zj = a[j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
/** A box centred at (cx, cy, cz): half-length hx along (ax, az) (level), half-height hy, half-width hz across. */
function box(buf, cx, cy, cz, ax, az, hx, hy, hz, col) {
  const bx = -az, bz = ax;                               // across
  const P = (i, j, k) => [cx + ax * hx * i + bx * hz * k, cy + hy * j, cz + az * hx * i + bz * hz * k];
  const face = (p, q, r, s, uw, vh) => {               // p q one edge, r s the opposite one; faces away from the centre
    const ids = [buf.v(...p, 0, 0, col), buf.v(...q, uw / 1.8, 0, col), buf.v(...r, 0, vh / 1.2, col), buf.v(...s, uw / 1.8, vh / 1.2, col)];
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * (p[0] - cx) + ny * (p[1] - cy) + nz * (p[2] - cz) >= 0) buf.quad(ids[0], ids[1], ids[2], ids[3]);
    else buf.quad(ids[1], ids[0], ids[3], ids[2]);
  };
  const L = hx * 2, H = hy * 2, Wd = hz * 2;
  face(P(-1, -1, -1), P(1, -1, -1), P(-1, 1, -1), P(1, 1, -1), L, H);   // the −across side
  face(P(1, -1, 1), P(-1, -1, 1), P(1, 1, 1), P(-1, 1, 1), L, H);       // the +across side
  face(P(1, -1, -1), P(1, -1, 1), P(1, 1, -1), P(1, 1, 1), Wd, H);      // the +along end
  face(P(-1, -1, 1), P(-1, -1, -1), P(-1, 1, 1), P(-1, 1, -1), Wd, H);  // the −along end
  face(P(-1, 1, -1), P(1, 1, -1), P(-1, 1, 1), P(1, 1, 1), L, Wd);      // top
  face(P(-1, -1, 1), P(1, -1, 1), P(-1, -1, -1), P(1, -1, -1), L, Wd);  // bottom
}
/** Crossed quads for a tree (1 m wide, 1 m tall, from the ground up), each side its own face, normals mostly up. */
function treeGeometry() {
  const pos = [], nrm = [], uv = [], idx = [];
  for (const [dx, dz] of [[1, 0], [0, 1]]) for (const sd of [1, -1]) {
    const b = pos.length / 3, nx = -dz * sd * 0.35, nz = dx * sd * 0.35, l = Math.hypot(nx, 1, nz);
    for (const [t, y] of [[-0.5, 0], [0.5, 0], [-0.5, 1], [0.5, 1]]) {
      pos.push(dx * t, y, dz * t); nrm.push(nx / l, 1 / l, nz / l); uv.push(t + 0.5, y);
    }
    if (sd > 0) idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); else idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const lt = new Float32Array(pos.length / 3 * 2);
  for (let q = 0; q < lt.length; q += 2) lt[q] = 1;
  g.setAttribute('light', new THREE.BufferAttribute(lt, 2));
  g.setIndex(idx);
  g.userData.shared = true;
  return g;
}
