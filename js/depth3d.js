// 3D view of London's underground: a block of ground you can orbit, see through
// and cut open, with tunnels and platforms at their real depths.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { elevations, lonLatToTile } from './terrain.js';
import { isOpen } from './network.js';
import { STRATA, LANDMARKS, inThames, DEEPEST, DEEPEST_NEAR, featureLevels } from './slice.js';
import { Trains3D } from './trains3d.js';

const KX = Math.cos(51.5 * Math.PI / 180) * 111320;
const KY = 110540;
const BOTTOM = -60;               // m relative to sea level: base of the block
const WATER = '#4d86c4';
const FOLLOW_GROUND = 0.55;       // ground opacity at most, while following a train
const GLASS = 0.3;                // opacity of the followed train's line, so it shows inside its tunnel
const SETTLE = 0.02;              // px a frame: below this the camera counts as still (see _tick)

function bandColors(isRiver) {
  return [isRiver ? WATER : STRATA[0].color, STRATA[1].color, STRATA[2].color, STRATA[3].color, STRATA[4].color];
}
// breakpoints (top→bottom) for one column of ground
function bands(g, isRiver) {
  const b0 = isRiver ? Math.min(g, -6) : g - 6;
  return [g, b0, -18, -32, -45, BOTTOM].map((v, i, a) => (i > 0 ? Math.min(v, a[i - 1]) : v));
}

// ------------------------------------------------------------ geometry helpers
// Tunnels and platforms are merged into one mesh per material, station tops and shafts into one mesh each: a few
// dozen draw calls instead of hundreds. Hovering tests the tunnels' centre lines and the stations' cylinders.
const RADIAL = 10;                 // sides of a tunnel tube
const RSIN = [], RCOS = [];
for (let j = 0; j <= RADIAL; j++) { const v = (j / RADIAL) * Math.PI * 2; RSIN.push(Math.sin(v)); RCOS.push(-Math.cos(v)); }

/** A tube along `curve` exactly as THREE.TubeGeometry makes it (same frames, points and winding), written straight
 *  into typed arrays (about 4× faster), with its centre line and bounding box kept for picking. */
function tubeData(curve, segs, radius) {
  const frames = curve.computeFrenetFrames(segs, false);
  const nv = (segs + 1) * (RADIAL + 1);
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), ctr = new Float32Array((segs + 1) * 3);
  const bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], P = new THREE.Vector3();
  let o = 0;
  for (let i = 0; i <= segs; i++) {
    curve.getPointAt(i / segs, P);
    ctr[i * 3] = P.x; ctr[i * 3 + 1] = P.y; ctr[i * 3 + 2] = P.z;
    bb[0] = Math.min(bb[0], P.x); bb[1] = Math.min(bb[1], P.y); bb[2] = Math.min(bb[2], P.z);
    bb[3] = Math.max(bb[3], P.x); bb[4] = Math.max(bb[4], P.y); bb[5] = Math.max(bb[5], P.z);
    const N = frames.normals[i], B = frames.binormals[i];
    for (let j = 0; j <= RADIAL; j++) {
      let nx = RCOS[j] * N.x + RSIN[j] * B.x, ny = RCOS[j] * N.y + RSIN[j] * B.y, nz = RCOS[j] * N.z + RSIN[j] * B.z;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= l; ny /= l; nz /= l;
      nrm[o] = nx; nrm[o + 1] = ny; nrm[o + 2] = nz;
      pos[o] = P.x + radius * nx; pos[o + 1] = P.y + radius * ny; pos[o + 2] = P.z + radius * nz;
      o += 3;
    }
  }
  const idx = new Uint32Array(segs * RADIAL * 6);
  let k = 0;
  for (let j = 1; j <= segs; j++) for (let i = 1; i <= RADIAL; i++) {
    const a = (RADIAL + 1) * (j - 1) + (i - 1), b = (RADIAL + 1) * j + (i - 1), c = (RADIAL + 1) * j + i, d = (RADIAL + 1) * (j - 1) + i;
    idx[k++] = a; idx[k++] = b; idx[k++] = d; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  return { pos, nrm, idx, ctr, bb };
}

/** Surface track (no levels in the data: it runs at ground level): the same rings, points and centre line as tubeData
 *  (so banded(), picking and the cut discs treat it alike), but a low, wide band lying level along the ground instead
 *  of a round tunnel, so it reads as track on the surface. Its sides stay level whichever way the track turns. */
function flatData(curve, segs, radius) {
  const nv = (segs + 1) * (RADIAL + 1), rw = radius * 1.3, rh = radius * 0.3;
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), ctr = new Float32Array((segs + 1) * 3);
  const bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], P = new THREE.Vector3(), T = new THREE.Vector3();
  let o = 0;
  for (let i = 0; i <= segs; i++) {
    curve.getPointAt(i / segs, P); curve.getTangentAt(i / segs, T);
    ctr[i * 3] = P.x; ctr[i * 3 + 1] = P.y; ctr[i * 3 + 2] = P.z;
    bb[0] = Math.min(bb[0], P.x); bb[1] = Math.min(bb[1], P.y); bb[2] = Math.min(bb[2], P.z);
    bb[3] = Math.max(bb[3], P.x); bb[4] = Math.max(bb[4], P.y); bb[5] = Math.max(bb[5], P.z);
    let sx = T.z, sz = -T.x; const l = Math.hypot(sx, sz) || 1; sx /= l; sz /= l;   // level, square to the track (N; up is B)
    for (let j = 0; j <= RADIAL; j++) {
      const c = RCOS[j], s = RSIN[j];
      let nx = (sx * c) / rw, ny = s / rh, nz = (sz * c) / rw;                     // an ellipse's normal
      const L = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nrm[o] = nx / L; nrm[o + 1] = ny / L; nrm[o + 2] = nz / L;
      pos[o] = P.x + sx * c * rw; pos[o + 1] = P.y + s * rh; pos[o + 2] = P.z + sz * c * rw;
      o += 3;
    }
  }
  const idx = new Uint32Array(segs * RADIAL * 6);
  let k = 0;
  for (let j = 1; j <= segs; j++) for (let i = 1; i <= RADIAL; i++) {
    const a = (RADIAL + 1) * (j - 1) + (i - 1), b = (RADIAL + 1) * j + (i - 1), c = (RADIAL + 1) * j + i, d = (RADIAL + 1) * (j - 1) + i;
    idx[k++] = a; idx[k++] = b; idx[k++] = d; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  return { pos, nrm, idx, ctr, bb };
}

/** While the tunnels' size slider is dragged, what's drawn in `m` (tunnels, platforms, stations) grows along its normals by
 *  u.value on the GPU, a tube's radius exactly; it's all rebuilt properly once the slider is let go (see setTubeScale).
 *  `glow`: a vertex-coloured material glows that much in its vertices' colours (as a line's material does in its own). */
function growable(m, u, glow = 0) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tubeGrow = u;
    sh.vertexShader = 'uniform float tubeGrow;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttransformed += objectNormal * tubeGrow;');
    if (glow) sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vColor * ${glow.toFixed(3)};`);
  };
  m.customProgramCacheKey = () => (glow ? 'tube-grow-vc' + glow : 'tube-grow');
  return m;
}

const BAND = 2;                    // a shared tunnel's colour bands are this many of its segments (about 8 radii) long

/** Tube t (tubeData) in bands of BAND segments, each in the next of `cols` ([r, g, b], one a line) in turn: the rings
 *  where bands meet are doubled, so each band's colour stops sharply. Same centre line and box (picking, cut discs). */
function banded(t, cols) {
  const RV = RADIAL + 1, segs = t.ctr.length / 3 - 1, nb = Math.ceil(segs / BAND), nv = (segs + nb) * RV;
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 3), idx = new Uint32Array(segs * RADIAL * 6);
  let v = 0, k = 0;
  for (let b = 0; b < nb; b++) {
    const i0 = b * BAND, i1 = Math.min(segs, i0 + BAND), c = cols[b % cols.length], v0 = v;
    pos.set(t.pos.subarray(i0 * RV * 3, (i1 + 1) * RV * 3), v * 3);
    nrm.set(t.nrm.subarray(i0 * RV * 3, (i1 + 1) * RV * 3), v * 3);
    for (let q = 0; q < (i1 - i0 + 1) * RV; q++, v++) { col[v * 3] = c[0]; col[v * 3 + 1] = c[1]; col[v * 3 + 2] = c[2]; }
    for (let j = 1; j <= i1 - i0; j++) for (let i = 1; i <= RADIAL; i++) {
      const a = v0 + RV * (j - 1) + (i - 1), bb = v0 + RV * j + (i - 1), cc = v0 + RV * j + i, d = v0 + RV * (j - 1) + i;
      idx[k++] = a; idx[k++] = bb; idx[k++] = d; idx[k++] = bb; idx[k++] = cc; idx[k++] = d;
    }
  }
  return { pos, nrm, col, idx, ctr: t.ctr, bb: t.bb };
}

const NO_GLASS = -1e4;             // sharedMaterials' glassLine while no train is followed (lid's -1 padding never matches it)

/** The materials of the one mesh that holds every shared tunnel in the area (and the platform discs that lines share):
 *  solid, in its vertices' colours (glowing in them as a line's material does in its own), growing with the tunnel-size
 *  slider; and a glass twin on the same buffers for the parts that carry the followed train's line (`glass.value`: that
 *  line's index, by the 'lid' attribute). The solid one leaves those parts out, the glass one draws only them. Both
 *  programs are built with the area's first frame (the glass mesh draws an empty range while nothing is followed), so
 *  following a train compiles nothing. */
function sharedMaterials(grow, glass) {
  const make = (isGlass) => {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.1, vertexColors: true, side: THREE.DoubleSide,
      transparent: isGlass, opacity: isGlass ? GLASS : 1, depthWrite: !isGlass, forceSinglePass: true });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.tubeGrow = grow; sh.uniforms.glassLine = glass;
      sh.vertexShader = 'uniform float tubeGrow;\nattribute vec4 lid;\nvarying vec4 vLid;\n'
        + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttransformed += objectNormal * tubeGrow;\n\tvLid = lid;');
      sh.fragmentShader = 'uniform float glassLine;\nvarying vec4 vLid;\n' + sh.fragmentShader
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n\tif ( ${isGlass ? '!' : ''}any( lessThan( abs( vLid - glassLine ), vec4( 0.5 ) ) ) ) discard;`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vColor * 0.35;');
    };
    m.customProgramCacheKey = () => (isGlass ? 'tube-shared-glass' : 'tube-shared');
    return m;
  };
  return { solid: make(false), glass: make(true) };
}

/** A THREE geometry's arrays, as Merge takes them. */
function arrays(g) { const a = { pos: g.attributes.position.array, nrm: g.attributes.normal.array, idx: g.index.array }; g.dispose(); return a; }

/** Pieces of geometry ({ pos, nrm, idx }, and `col` if coloured per vertex), each moved (and stretched upwards by sy)
 *  as it goes in, and in one colour if `color` is given, merged into one. `lid`: the lines a piece carries (up to 4
 *  line indices, -1 for none), as a per-vertex 'lid' attribute (the shared tunnels' glass, see sharedMaterials). */
class Merge {
  constructor() { this.parts = []; this.nv = 0; this.ni = 0; this.colored = false; this.lidded = false; }
  add(g, x = 0, y = 0, z = 0, sy = 1, color = null, lid = null) {
    this.parts.push([g, x, y, z, sy, color && [color.r, color.g, color.b], lid]);
    this.nv += g.pos.length / 3; this.ni += g.idx.length; if (color || g.col) this.colored = true; if (lid) this.lidded = true;
    return this;
  }
  concat(M) { if (M) { this.parts.push(...M.parts); this.nv += M.nv; this.ni += M.ni; this.colored ||= M.colored; this.lidded ||= M.lidded; } return this; }
  geometry() {
    const P = new Float32Array(this.nv * 3), N = new Float32Array(this.nv * 3), C = this.colored ? new Float32Array(this.nv * 3) : null;
    const LD = this.lidded ? new Float32Array(this.nv * 4).fill(-1) : null;
    const I = this.nv > 65535 ? new Uint32Array(this.ni) : new Uint16Array(this.ni);
    let v = 0, i = 0;
    for (const [g, x, y, z, sy, c, lid] of this.parts) {
      if (lid) {
        const a = lid[0], b = lid[1] ?? -1, c2 = lid[2] ?? -1, d = lid[3] ?? -1;
        for (let k = v * 4, e = (v + g.pos.length / 3) * 4; k < e; k += 4) { LD[k] = a; LD[k + 1] = b; LD[k + 2] = c2; LD[k + 3] = d; }
      }
      const p = g.pos, o = v * 3, n = p.length;
      if (!x && !y && !z && sy === 1) P.set(p, o);
      else for (let k = 0; k < n; k += 3) { P[o + k] = p[k] + x; P[o + k + 1] = p[k + 1] * sy + y; P[o + k + 2] = p[k + 2] + z; }
      N.set(g.nrm, o);
      if (c) for (let k = 0; k < n; k += 3) { C[o + k] = c[0]; C[o + k + 1] = c[1]; C[o + k + 2] = c[2]; }
      else if (g.col) C.set(g.col, o);
      const idx = g.idx;
      for (let k = 0; k < idx.length; k++) I[i + k] = idx[k] + v;
      v += n / 3; i += idx.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    if (C) geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
    if (LD) geo.setAttribute('lid', new THREE.BufferAttribute(LD, 4));
    geo.setIndex(new THREE.BufferAttribute(I, 1));
    geo.computeBoundingSphere();
    return geo;
  }
}

/** Ray (o, d) against a vertical cylinder at (x, z), radius R, from y0 to y1: [tIn, tOut], or null.
 *  `open`: only its side counts (a shaft has no ends), and only where the ray goes in. */
function rayCylinder(o, d, x, z, R, y0, y1, open) {
  const ox = o.x - x, oz = o.z - z, a = d.x * d.x + d.z * d.z;
  let s0 = -Infinity, s1 = Infinity;
  if (a > 1e-12) {
    const b = ox * d.x + oz * d.z, disc = b * b - a * (ox * ox + oz * oz - R * R);
    if (disc < 0) return null;
    const q = Math.sqrt(disc); s0 = (-b - q) / a; s1 = (-b + q) / a;
  } else if (ox * ox + oz * oz > R * R || open) return null;
  if (open) { const y = o.y + d.y * s0; return y >= y0 && y <= y1 ? [s0, s0] : null; }
  let v0 = -Infinity, v1 = Infinity;
  if (Math.abs(d.y) > 1e-12) { v0 = (y0 - o.y) / d.y; v1 = (y1 - o.y) / d.y; if (v0 > v1) { const t = v0; v0 = v1; v1 = t; } }
  else if (o.y < y0 || o.y > y1) return null;
  const t0 = Math.max(s0, v0), t1 = Math.min(s1, v1);
  return t0 <= t1 ? [t0, t1] : null;
}

/** Ray (o, d) against a tube of radius r along centre line C (x,y,z triples) with box bb: where the ray crosses
 *  the tube's surface, nearest first (empty if it misses). */
function rayTube(o, d, C, r, bb, out) {
  out.length = 0;
  let t0 = 0, t1 = Infinity;
  for (let k = 0; k < 3; k++) {                                    // the box first (slab test)
    const ok = k === 0 ? o.x : k === 1 ? o.y : o.z, dk = k === 0 ? d.x : k === 1 ? d.y : d.z;
    const lo = bb[k] - r, hi = bb[k + 3] + r;
    if (Math.abs(dk) < 1e-12) { if (ok < lo || ok > hi) return out; continue; }
    let a = (lo - ok) / dk, b = (hi - ok) / dk; if (a > b) { const x = a; a = b; b = x; }
    if (a > t0) t0 = a; if (b < t1) t1 = b;
    if (t0 > t1) return out;
  }
  const r2 = r * r;
  for (let i = 0; i + 5 < C.length; i += 3) {                      // each piece of the centre line is a cylinder
    const ax = C[i], ay = C[i + 1], az = C[i + 2];
    let ux = C[i + 3] - ax, uy = C[i + 4] - ay, uz = C[i + 5] - az;
    const L = Math.sqrt(ux * ux + uy * uy + uz * uz); if (L < 1e-9) continue;
    ux /= L; uy /= L; uz /= L;
    const wx = o.x - ax, wy = o.y - ay, wz = o.z - az;
    const dd = d.x * ux + d.y * uy + d.z * uz, wd = wx * ux + wy * uy + wz * uz;
    const px = d.x - dd * ux, py = d.y - dd * uy, pz = d.z - dd * uz, qx = wx - wd * ux, qy = wy - wd * uy, qz = wz - wd * uz;
    const A = px * px + py * py + pz * pz, B = px * qx + py * qy + pz * qz, Cc = qx * qx + qy * qy + qz * qz - r2;
    if (A < 1e-12) continue;                                       // along the tunnel: its sides are never crossed
    const disc = B * B - A * Cc; if (disc < 0) continue;
    const sq = Math.sqrt(disc), ta = (-B - sq) / A, tb = (-B + sq) / A, sa = wd + ta * dd, sb = wd + tb * dd;
    if (sa >= 0 && sa <= L) out.push(ta);
    if (sb >= 0 && sb <= L) out.push(tb);
  }
  return out.sort((a, b) => a - b);
}

export class Depth3D {
  constructor(container, labelEl, net, opts) {
    this.el = container; this.labelEl = labelEl; this.net = net; this.opts = opts;
    this.E = opts.exaggeration; this.tubeScale = opts.tubeScale; this.groundOpacity = opts.groundOpacity;
    this.showStrata = opts.strata; this.showLabels = opts.labels; this.showShafts = opts.shafts;
    this.showInteriors = !!opts.interiors;                // station interiors (js/stations3d.js): built only while on
    this.state = null;
    this.cut = { on: false, pos: 0, ang: 0 };
    this.cache = new Map();
    this.lineMats = new Map();
    this.trains3d = null;                 // made when trains first arrive (see setTrains)
    this.onTrainPick = null;              // (key) => …: a train was clicked or tapped
    this.onFollowEnd = null;              // (key, reason) => …: following stopped by itself (see follow)

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, logarithmicDepthBuffer: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio));
    r.localClippingEnabled = true;
    r.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(r.domElement);
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x10141b, 1e5, 4e5);
    this.cam = new THREE.PerspectiveCamera(45, 1, 5, 5e5);
    this.controls = new OrbitControls(this.cam, r.domElement);
    this.controls.enableDamping = true;
    this.controls.screenSpacePanning = true;
    this.controls.maxPolarAngle = Math.PI;
    this.controls.zoomToCursor = true;

    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a2f25, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-3000, 8000, 4000);
    this.scene.add(sun);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.35));

    this.world = new THREE.Group(); this.scene.add(this.world);
    this.tunnels = new THREE.Group(); this.world.add(this.tunnels);
    this.stationsG = new THREE.Group(); this.world.add(this.stationsG);
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e9);   // no cut: keeps everything (see _applyCut)
    this.clip = [this.clipPlane];                        // every material's clippingPlanes: always this one array
    // merged meshes (see update): one per line material, and the stations' tops and shafts; made once, the materials
    this.lineMeshes = new Map(); this.parts = {}; this.tpls = new Map(); this.runCache = new Map(); this.platforms = new Map();
    this.visRuns = []; this.pickSt = []; this.pickShafts = []; this.shafts = [];
    // stretch and tunnel-size sliders: while one is dragged the view is stretched on the GPU (world.scale.y, tubeGrow);
    // the real rebuild waits till it's let go (see setExaggeration)
    this._tubeGrow = { value: 0 }; this._pendE = null; this._pendTube = null;
    this.capMat = growable(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x444444 }), this._tubeGrow);
    this.shaftMat = growable(new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, emissive: 0x333333 }), this._tubeGrow);
    this.discMat = { ring: new THREE.MeshBasicMaterial({ color: 0xffffff }), fill: new THREE.MeshBasicMaterial({ vertexColors: true }) };
    // shared track: one mesh (and its glass twin) for every shared tunnel in the area (see sharedMaterials, _lines)
    this._glassU = { value: NO_GLASS }; this.sharedMats = sharedMaterials(this._tubeGrow, this._glassU);
    this.sharedMats.solid.clippingPlanes = this.sharedMats.glass.clippingPlanes = this.clip;
    this.sharedMeshes = []; this.sharedPlat = null; this._lineIx = new Map();

    // Drawing is on demand: a frame is drawn only when something in it changed (invalidate()), and the loop runs only
    // while something moves: the camera (it eases out after a drag), a flight, trains, the highlight's pulse.
    this._raf = 0; this._dirty = true; this._labelsDirty = true; this._shown = true;
    this._tick = this._tick.bind(this);
    this.controls.addEventListener('start', () => this._kick());
    this.controls.addEventListener('change', () => { if (!this._inTick) this._kick(); });
    this.ro = new ResizeObserver((es) => {
      const r = es[es.length - 1].contentRect;
      this._shown = r.width > 0 && r.height > 0;        // hidden with the rest of the 3D view: nothing to draw
      this.resize();
    });
    this.ro.observe(container);
    this._onWinResize = () => { this._rect = null; };
    addEventListener('resize', this._onWinResize);
    this.resize();
    this._hover();
  }

  /** Something drawn has changed: draw a new frame (and, unless `labels` is false, place the labels again). */
  invalidate(labels = true) { this._dirty = true; if (labels) this._labelsDirty = true; this._kick(); }
  _kick() { if (!this._raf && !this._disposed) this._raf = requestAnimationFrame(this._tick); }
  /** Draw a frame now, for a caller that runs its own animation loop (js/features/cabride.js moves the camera each
   *  frame): a frame already asked for is drawn now instead, and the view doesn't start its own loop meanwhile.
   *  Call invalidate() once the caller's loop stops, so anything still moving carries on as usual. */
  drawNow(now = performance.now()) {
    if (this._disposed) return;
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
    this._dirty = true; this._ext = true;
    try { this._tick(now); } finally { this._ext = false; }
  }

  _tick(now) {
    this._raf = 0;
    if (!this._shown) return;                            // resize() starts it again when the view is shown
    this._inTick = true;
    let busy = false, pulse = false;
    if (this._anim) busy = this._anim(now);             // a camera flight
    const moved = this.controls.update();
    const T = this.trains3d;
    if (T && (T.trains.size || T.followKey != null || T.nt)) {
      const had = T.nt;
      T.frame();                                         // trains move, and the chase camera (if any) after them
      if (T.nt || had) this._dirty = true;
      // live.js hands over positions every frame while it runs; trains ease on for a moment after the last ones
      busy ||= T.followKey != null || (T.nt > 0 && now - (T.setAt || 0) < 1000);
    }
    if (this.walls) {
      const c = this.cam.position, v = this._tv || (this._tv = new THREE.Vector3());
      for (const wall of this.walls) {
        const vis = v.subVectors(c, wall.userData.at).dot(wall.userData.out) < 0;
        if (wall.visible !== vis) { wall.visible = vis; this._dirty = true; }
      }
    }
    if (this.hlRing) {                                   // the highlight pulses: about 30 frames a second is plenty
      pulse = true;
      if (now - (this._pulseT || 0) >= 32) {
        const s = 1 + 0.2 * Math.sin(performance.now() / 170); this.hlRing.scale.set(s, s, 1);
        this._pulseT = now; this._dirty = true;
      }
    }
    const motion = this._camMotion();
    if (motion > 0) { this._dirty = true; this._labelsDirty = true; }
    if (this._dirty) { this._dirty = false; this.renderer.render(this.scene, this.cam); }
    if (this._labelsDirty) { this._labelsDirty = false; this._labels(); }
    this._inTick = false;
    if (this._ext) return;                               // drawn for drawNow(): its caller keeps the frames coming
    // OrbitControls' damping eases out for seconds in ever smaller steps: stop once a step is under SETTLE px
    if (busy || (moved && motion > SETTLE)) this._kick();
    else if (pulse) { clearTimeout(this._pulseTO); this._pulseTO = setTimeout(() => this._kick(), 32); }
  }

  /** Roughly how far the view moved on screen (CSS px) since the last call; 0 if not at all. */
  _camMotion() {
    const c = this.cam, L = this._lastCam || (this._lastCam = { p: new THREE.Vector3(NaN, 0, 0), q: new THREE.Quaternion(), aspect: 0, fov: 0 });
    if (c.position.equals(L.p) && c.quaternion.equals(L.q) && c.aspect === L.aspect && c.fov === L.fov) return 0;
    let m = Infinity;
    if (c.aspect === L.aspect && c.fov === L.fov) {
      const dist = Math.max(1, c.position.distanceTo(this.controls.target));
      const dq = 2 * Math.acos(Math.min(1, Math.abs(c.quaternion.dot(L.q))));
      m = (c.position.distanceTo(L.p) / dist + dq) * this._focal;
    }
    L.p.copy(c.position); L.q.copy(c.quaternion); L.aspect = c.aspect; L.fov = c.fov;
    return m;
  }

  /** The canvas's place on the page (kept until a resize). */
  _canvasRect() { return this._rect || (this._rect = this.renderer.domElement.getBoundingClientRect()); }

  resize() {
    const w = this.el.clientWidth || window.innerWidth, h = this.el.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    this._w = w; this._h = h; this._rect = null;
    this._focal = h / (2 * Math.tan((this.cam.fov * Math.PI) / 360));   // px per unit of angle, for _camMotion
    this.invalidate();
  }

  // ------------------------------------------------------------ geography
  ll2xz(lon, lat) { return [(lon - this.lon0) * KX, -(lat - this.lat0) * KY]; }
  xz2ll(x, z) { return [this.lon0 + x / KX, this.lat0 - z / KY]; }
  groundAt(x, z) {
    const G = this.grid;
    if (!G) return 15;
    const [lon, lat] = this.xz2ll(x, z);
    const fi = ((lon - G.w) / (G.e - G.w)) * G.nx, fj = ((G.n - lat) / (G.n - G.s)) * G.ny;
    const i = Math.max(0, Math.min(G.nx - 1, Math.floor(fi))), j = Math.max(0, Math.min(G.ny - 1, Math.floor(fj)));
    const tx = Math.max(0, Math.min(1, fi - i)), ty = Math.max(0, Math.min(1, fj - j));
    const h = (ii, jj) => G.h[jj * (G.nx + 1) + ii];
    return (h(i, j) * (1 - tx) + h(i + 1, j) * tx) * (1 - ty) + (h(i, j + 1) * (1 - tx) + h(i + 1, j + 1) * tx) * ty;
  }
  inArea(lon, lat, m = 0) { const b = this.bbox; return lon >= b[0] - m && lon <= b[2] + m && lat >= b[1] - m && lat <= b[3] + m; }

  /** The block for 'Whole network' in `year`: all the track open then, whichever lines are switched on (switching
   *  never rebuilds it), with a margin, rounded out to 0.05° so small changes don't either. Once per line epoch. */
  _wholeBox(year) {
    const N = this.net, ep = N._epoch(N._lineYears, year), C = (this._wholeC ||= new Map());
    if (!C.has(ep)) {
      let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      for (const f of N.features) {
        if (!f.o.some(([, a, b]) => isOpen(a, b, year))) continue;
        for (const [lon, lat] of f.c) { if (lon < w) w = lon; if (lon > e) e = lon; if (lat < s) s = lat; if (lat > n) n = lat; }
      }
      if (w > e) [w, s, e, n] = [-0.2, 51.488, -0.05, 51.54];          // nothing open yet: central London
      const lo = (v) => Math.round(Math.floor(v / 0.05) * 50) / 1000, hi = (v) => Math.round(Math.ceil(v / 0.05) * 50) / 1000;
      C.set(ep, [lo(w - 0.02), lo(s - 0.012), hi(e + 0.02), hi(n + 0.012)]);
    }
    return C.get(ep);
  }
  /** 'Whole network' as the years change: once they've rested a moment (playing pauses on each event's year), the
   *  block grows or shrinks to the track open then; the old one stays on show till the new one is built. */
  _wholeFit(year) {
    clearTimeout(this._wholeTO);
    const w = this._wholeBox(year);
    if (w.every((v, i) => v === this.bbox[i])) return;
    this._wholeTO = setTimeout(() => { if (this.whole && this.state && !this._disposed) this.setArea('network', { keepView: true, refit: true }).catch((e) => console.error(e)); }, 400);
  }

  /** Build the block of ground for `bbox`. Called from outside, it stops any train-following. With { keepView: true }
   *  (trains3d.js moving the area along under a followed train) the camera and everything drawn stay where they are
   *  on the map until the new block is ready. */
  async setArea(bbox, opts = {}) {
    // 'network': all the track open in the year shown, however far out it runs (see _wholeBox); update() grows or
    // shrinks the block as the years change
    this.whole = bbox === 'network'; clearTimeout(this._wholeTO);
    if (this.whole) bbox = this._wholeBox(this.state?.year ?? 2026);
    const token = (this._areaToken = (this._areaToken || 0) + 1);
    const keep = !!opts.keepView && !!this.grid;
    this._keepLoad = keep;                               // update() waits till the end (it would build in the new frame)
    if (!opts.keepView) this.trains3d?.stop('area');
    this.ready = false;
    this._camAsked = null;                               // a camera preset asked for while the block loads (see camera)
    const lon0 = (bbox[0] + bbox[2]) / 2, lat0 = (bbox[1] + bbox[3]) / 2;
    if (keep) {
      // the origin moves to the new centre: shift the old world (and the camera) so nothing seems to move meanwhile
      const d = new THREE.Vector3((this.lon0 - lon0) * KX, 0, -(this.lat0 - lat0) * KY);
      this.world.position.add(d); this.cam.position.add(d); this.controls.target.add(d);
      this.trains3d?.shift(d);
      this.labelItems = []; this.cutLabels = []; this.rulerTicks = []; this.hl = null;   // their places are in the old frame
      this.invalidate();
    }
    this.bbox = bbox;
    this.lon0 = lon0; this.lat0 = lat0;
    this.Wm = (bbox[2] - bbox[0]) * KX; this.Hm = (bbox[3] - bbox[1]) * KY;
    // a cut drawn along a line stays on its ground; picking an area that has none of that line cuts across its
    // middle instead, at the same angle (not when the area is only moving along under a followed train)
    if (this.cut.line && !opts.keepView && !this._lineInArea(this.cut.line)) this.cut = { ...this.cut, line: null };
    if (!keep) {
      this._dropTunnels();
      for (const k in this.parts) this._part(k, null);
    }
    // texture zoom: as detailed as fits in 4096px
    let z = 16;
    for (; z > 8; z--) {
      const [x0, y0] = lonLatToTile(bbox[0], bbox[3], z), [x1, y1] = lonLatToTile(bbox[2], bbox[1], z);
      if ((Math.floor(x1) - Math.floor(x0) + 1) * 256 <= 4096 && (Math.floor(y1) - Math.floor(y0) + 1) * 256 <= 4096) break;
    }
    let nx = 160, ny = Math.max(40, Math.round((160 * this.Hm) / this.Wm));
    // a block bigger than the old whole network (out to Reading, Shenfield or Brill) keeps to about as many points
    // (160 × 97), spread wider, so it's no heavier to fetch, build or draw on a phone
    if (nx * ny > 16000 || this.Wm > 60000) { nx = Math.min(240, Math.round(Math.sqrt((16000 * this.Wm) / this.Hm))); ny = Math.max(40, Math.round((nx * this.Hm) / this.Wm)); }
    const pts = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) pts.push([bbox[0] + ((bbox[2] - bbox[0]) * i) / nx, bbox[3] - ((bbox[3] - bbox[1]) * j) / ny]);
    const [tex, hs] = await Promise.all([this.opts.capture(bbox), elevations(pts, Math.min(14, z))]);
    if (token !== this._areaToken) return;             // a newer area was picked while we were loading
    const known = hs.filter((v) => v !== null);
    const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 15;
    const h = hs.map((v) => (v === null ? avg : v));
    this.grid = { w: bbox[0], e: bbox[2], n: bbox[3], s: bbox[1], nx, ny, h };
    this.gMean = avg; this.gMax = known.length ? Math.max(...known) : 15;
    // track that comes near the deepest point on record gets its levels re-worked (slice.js trackProfile)
    const deep = this.net.features.filter((f) => f.lv && f.c.some(([lon, lat], i) => this.inArea(lon, lat)
      && this.groundAt(...this.ll2xz(lon, lat)) - f.lv[i] > DEEPEST - DEEPEST_NEAR));
    const fixes = await Promise.all(deep.map((f) => featureLevels(f, Math.min(14, z))));
    if (token !== this._areaToken) return;
    this.levels = new Map(deep.map((f, k) => [f, fixes[k]]).filter(([, fix]) => fix));
    this._dropTunnels();                                 // built meanwhile without them
    const wp = this.world.position;                      // everything is rebuilt at the new origin from here on
    this.trains3d?.rebase(wp.x, wp.z, keep);
    wp.set(0, 0, 0);
    this._keepLoad = false;
    const D = Math.max(this.Wm, this.Hm);
    this.scene.fog.near = D * 1.2; this.scene.fog.far = D * 4;
    this.tex = tex;
    this.riverCols = null;
    this._buildGround();
    this._buildBlock();
    this._buildRuler();
    const asked = this._camAsked;
    if (!keep) this.camera('oblique', true);
    else if (opts.refit && this.trains3d?.followKey == null) this.camera('oblique');   // the whole network grew or shrank
    if (this.state) this.update(this.state, true);
    this._applyCut();
    this.ready = true;
    // asked for meanwhile (a cross-section's "View in 3D" asks for the side view): now it can be framed properly
    if (asked && !keep) this.camera(asked);
    this.invalidate();
  }

  _merc(lat) { const r = (lat * Math.PI) / 180; return Math.log(Math.tan(Math.PI / 4 + r / 2)); }

  _buildGround() {
    if (this.ground) { this.world.remove(this.ground); this.ground.geometry.dispose(); }
    const G = this.grid, T = this.tex, E = this.E;
    const pos = [], uv = [], idx = [];
    const mN = this._merc(T.north), mS = this._merc(T.south);
    for (let j = 0; j <= G.ny; j++) for (let i = 0; i <= G.nx; i++) {
      const lon = G.w + ((G.e - G.w) * i) / G.nx, lat = G.n - ((G.n - G.s) * j) / G.ny;
      const [x, z] = this.ll2xz(lon, lat);
      pos.push(x, G.h[j * (G.nx + 1) + i] * E, z);
      uv.push((lon - T.west) / (T.east - T.west), 1 - (mN - this._merc(lat)) / (mN - mS));
    }
    for (let j = 0; j < G.ny; j++) for (let i = 0; i < G.nx; i++) {
      const a = j * (G.nx + 1) + i, b = a + 1, c = a + G.nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    // the same picture as before (only the stretch changed): keep its texture and material, so nothing is uploaded again
    if (this.groundMat?.map?.image !== T.canvas) {
      if (this.groundMat) { this.groundMat.map.dispose(); this.groundMat.dispose(); }
      const map = new THREE.CanvasTexture(T.canvas);
      map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
      const alpha = this._groundAlpha();
      this.groundMat = new THREE.MeshStandardMaterial({ map, roughness: 0.95, metalness: 0, side: THREE.DoubleSide, transparent: true,
        opacity: alpha, depthWrite: alpha > 0.95, polygonOffset: true, polygonOffsetFactor: 1 });
    }
    this.ground = new THREE.Mesh(geo, this.groundMat);
    this.ground.renderOrder = 2;
    this.world.add(this.ground);
  }

  /** Banded curtain of geology following ground along a polyline of (x,z) points. */
  _curtain(cols, mat) {
    const E = this.E;
    const pos = [], col = [], idx = [];
    const c = new THREE.Color();
    let v = 0;
    for (let k = 0; k < cols.length - 1; k++) {
      const A = cols[k], B = cols[k + 1];
      const ba = bands(A.g, A.river), bb = bands(B.g, B.river);
      const colors = bandColors(A.river && B.river);
      for (let s = 0; s < 5; s++) {
        if (ba[s] - ba[s + 1] < 0.01 && bb[s] - bb[s + 1] < 0.01) continue;
        c.set(colors[s]);
        pos.push(A.x, ba[s] * E, A.z, B.x, bb[s] * E, B.z, A.x, ba[s + 1] * E, A.z, B.x, bb[s + 1] * E, B.z);
        for (let q = 0; q < 4; q++) col.push(c.r, c.g, c.b);
        idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
        v += 4;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
  }

  _edgeCols(x0, z0, x1, z1, n) {
    const cols = [];
    for (let k = 0; k <= n; k++) {
      const x = x0 + ((x1 - x0) * k) / n, z = z0 + ((z1 - z0) * k) / n;
      const [lon, lat] = this.xz2ll(x, z);
      cols.push({ x, z, g: this.groundAt(x, z), river: inThames(lon, lat, window.__thames) });
    }
    return cols;
  }

  _buildBlock() {
    if (this.block) { this.world.remove(this.block); this.block.traverse((o) => o.geometry?.dispose()); }
    const g = this.block = new THREE.Group();
    this.blockMat ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide });
    const w = this.Wm / 2, h = this.Hm / 2;
    // each wall knows which way it faces, so walls between the camera and the tunnels can hide (a cutaway box)
    const edges = [[-w, -h, w, -h, 0, -1], [w, -h, w, h, 1, 0], [w, h, -w, h, 0, 1], [-w, h, -w, -h, -1, 0]];
    this.walls = [];
    for (const [a, b, c, d, nx, nz] of edges) {
      const wall = this._curtain(this._edgeCols(a, b, c, d, 120), this.blockMat);
      wall.userData.out = new THREE.Vector3(nx, 0, nz);
      wall.userData.at = new THREE.Vector3((a + c) / 2, 0, (b + d) / 2);
      this.walls.push(wall);
      g.add(wall);
    }
    const bottom = new THREE.Mesh(new THREE.PlaneGeometry(this.Wm, this.Hm), this._bottomMat ||= new THREE.MeshStandardMaterial({ color: STRATA[4].color, side: THREE.DoubleSide }));
    bottom.rotation.x = -Math.PI / 2; bottom.position.y = BOTTOM * this.E;
    g.add(bottom);
    g.visible = this.showStrata;
    this.world.add(g);
  }

  /** Depth ruler plus landmarks for scale. `a` = where to stand it ({x, z}) and which way is "outwards" ({ox, oz}). */
  _buildRuler(a) {
    // its geometries are freed each time (rebuilt on every step of the cut slider); its materials are kept
    if (this.ruler) { this.world.remove(this.ruler); this.ruler.traverse((o) => o.geometry?.dispose()); }
    const g = this.ruler = new THREE.Group();
    const E = this.E;
    a = a || { x: -this.Wm / 2, z: this.Hm / 2, ox: -1, oz: 0 };      // default: the front-left corner
    const m0 = Math.max(60, this.Wm * 0.012);
    const x = a.x + a.ox * m0, z = a.z + a.oz * m0;
    const g0 = this.groundAt(Math.max(-this.Wm / 2, Math.min(this.Wm / 2, a.x)), Math.max(-this.Hm / 2, Math.min(this.Hm / 2, a.z)));
    const at = (k, y) => new THREE.Vector3(x + a.ox * k, y, z + a.oz * k);   // k > 0: further out, k < 0: inwards
    const mat = this._rulerMat ||= new THREE.MeshBasicMaterial({ color: 0xffffff });
    const thick = Math.max(6, this.Wm * 0.0012);
    const pole = new THREE.Mesh(new THREE.BoxGeometry(thick, (g0 - BOTTOM) * E, thick), mat);
    pole.position.copy(at(0, ((g0 + BOTTOM) / 2) * E));
    g.add(pole);
    this.rulerTicks = [];
    for (let d = 10; d <= g0 - BOTTOM; d += 10) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(thick * 3, thick, thick * 3), mat);
      t.position.copy(at(-thick * 1.5, (g0 - d) * E));
      g.add(t);
      this.rulerTicks.push({ pos: at(-thick * 5, (g0 - d) * E), text: `${d} m down` });
    }
    // landmarks standing on the ground beside the ruler, for scale
    const gold = this._goldMat ||= new THREE.MeshStandardMaterial({ color: 0xd9a520, emissive: 0x3a2a00 });
    LANDMARKS.slice(2).forEach((lm, i) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(thick * 2.5, lm.h * E, thick * 2.5), gold);
      m.position.copy(at(thick * (6 + i * 6), (g0 + lm.h / 2) * E));
      g.add(m);
      this.rulerTicks.push({ pos: at(thick * (6 + i * 6), (g0 + lm.h) * E), text: `${lm.name} ${lm.h} m`, lm: true });
    });
    this.world.add(g);
  }

  // ------------------------------------------------------------ network
  /** The material for line `id`'s tunnels and platforms, or for estimated track a set of lines share
   *  ('circle+hammersmith~'): that one is coloured per vertex (bands of its lines' colours, see banded). Solid shared
   *  track is all in one mesh of its own (sharedMaterials). */
  _mat(id, est) {
    const key = id + (est ? '~' : '');
    if (!this.lineMats.has(key)) {
      const lines = id.split('+'), shared = lines.length > 1, col = new THREE.Color(shared ? 0xffffff : this.net.color(id));
      const m = growable(new THREE.MeshStandardMaterial({ color: col, emissive: shared ? 0x000000 : col.clone().multiplyScalar(0.35), roughness: 0.45, metalness: 0.1,
        vertexColors: shared, transparent: !!est, opacity: est ? 0.75 : 1, side: THREE.DoubleSide }), this._tubeGrow, shared ? 0.35 : 0);
      m.userData.lines = lines;
      this.lineMats.set(key, m);
      if (lines.includes(this._glassLine)) this._glassMat(m, true, est);
    }
    const m = this.lineMats.get(key);
    m.clippingPlanes = this.clip;
    return m;
  }

  /** While a train is followed, its line's tunnels (and platforms) turn to glass so the train shows inside, shared
   *  tunnels that carry it included. null: all solid. */
  _glass(line) {
    if (this._glassLine === (line ?? null)) return;
    this._glassLine = line ?? null;
    for (const [key, m] of this.lineMats) this._glassMat(m, m.userData.lines.includes(line), key.endsWith('~'));
    this._glassU.value = line == null ? NO_GLASS : this._lid(line);       // shared tunnels: the uniform, and the twin drawn
    for (const m of this.sharedMeshes) if (m.material === this.sharedMats.glass) m.geometry.setDrawRange(0, line == null ? 0 : Infinity);
    this.invalidate(false);
  }
  /** A line's index for the 'lid' attribute (shared tunnels' glass). */
  _lid(id) { if (!this._lineIx.has(id)) this._lineIx.set(id, this._lineIx.size); return this._lineIx.get(id); }
  _glassMat(m, on, est) {
    // only a change of transparent needs a new program; opacity and depthWrite are set every draw. (Marking every line's
    // material as changed had the renderer work out each one's program again in the first frame of a follow.)
    if (m.transparent !== (on || est)) { m.transparent = on || est; m.needsUpdate = true; }
    m.opacity = on ? GLASS : est ? 0.75 : 1; m.depthWrite = !on;
  }

  _runs(f) {
    // pieces of the feature inside the area, as arrays of {x, z, lv}
    const fix = this.levels?.get(f); // re-worked levels where the straight line runs too deep (slice.js trackProfile)
    const out = []; let cur = [];
    const add = (lon, lat, lv) => {
      const [x, z] = this.ll2xz(lon, lat), g = this.groundAt(x, z);
      cur.push({ x, z, lv: lv === null ? g + 1.5 : Math.max(lv, g - DEEPEST) }); // never deeper than the record
    };
    for (let i = 0; i < f.c.length; i++) {
      const [lon, lat] = f.c[i];
      if (!this.inArea(lon, lat)) { if (cur.length > 1) out.push(cur); cur = []; continue; }
      add(lon, lat, !f.lv ? null : fix ? fix(i, 0) : f.lv[i]);
      // a re-worked stretch bends between the data's points, so add a point every ~40 m along it
      const nx = f.c[i + 1];
      if (fix && nx && this.inArea(nx[0], nx[1])) {
        const m = Math.floor(Math.hypot((nx[0] - lon) * KX, (nx[1] - lat) * KY) / 40);
        for (let k = 1; k < m; k++) add(lon + ((nx[0] - lon) * k) / m, lat + ((nx[1] - lat) * k) / m, fix(i, k / m));
      }
      // surface track (no levels) follows the ground: a point about every grid cell along a long stretch, so it
      // doesn't cut through a hill or float over a valley between the data's points
      if (!f.lv && nx && this.inArea(nx[0], nx[1])) {
        const m = Math.floor(Math.hypot((nx[0] - lon) * KX, (nx[1] - lat) * KY) / Math.max(40, (0.7 * this.Wm) / (this.grid?.nx || 160)));
        for (let k = 1; k < m; k++) add(lon + ((nx[0] - lon) * k) / m, lat + ((nx[1] - lat) * k) / m, null);
      }
    }
    if (cur.length > 1) out.push(cur);
    if (!f.lv) for (const run of out) run.surface = true;   // drawn as a band on the ground, not a tunnel (flatData)
    return out;
  }

  /** A run's points in 3D, moved `off` m sideways. Lines sharing a feature share one tunnel, so the tunnels, trains3d.js
   *  and the cab ride all use off = 0 (it was drawn as side-by-side tubes once). */
  _runPts(run, off) {
    const E = this.E;
    return run.map((p, i) => {
      const a = run[Math.max(0, i - 1)], b = run[Math.min(run.length - 1, i + 1)];
      let nx = -(b.z - a.z), nz = b.x - a.x; const L = Math.hypot(nx, nz) || 1; nx /= L; nz /= L;
      return new THREE.Vector3(p.x + nx * off, p.lv * E, p.z + nz * off);
    });
  }
  /** The curve a tunnel follows through those points (trains run along the same one). */
  _curve(pts) { return pts.length > 2 ? new THREE.CatmullRomCurve3(pts, false, 'centripetal') : new THREE.LineCurve3(pts[0], pts[1]); }

  update(state, force) {
    this.state = state;
    if (!this.grid || this._keepLoad) return;
    if (this.whole) this._wholeFit(state.year);
    const { year, groups } = state;
    const E = this.E, r = 1.85 * this.tubeScale;
    // the same year, lines, stretch and size in the same area: nothing to rebuild
    const sig = `${this._areaToken}|${year}|${[...groups].join()}|${E}|${r}`;
    if (!force && sig === this._sig) return;
    this._sig = sig;
    const byMat = new Map();                             // material key → the tubes drawn in it
    const shared = [];                                   // [tube, lid]: the shared tunnels (but estimates), all in one mesh
    this.visRuns = [];                                   // { t, line, lines, est }: a shared tunnel once for each of its lines, in a row
    const rgb = new Map(), c = new THREE.Color();
    for (const f of this.net.features) {
      const ids = this.net.active(f, year, groups);
      if (!ids.length) continue;
      let runs = this.runCache.get(f);                   // the feature's runs in the area don't change with the year
      if (!runs) { runs = f.c.some(([lon, lat]) => this.inArea(lon, lat)) ? this._runs(f) : []; this.runCache.set(f, runs); }
      if (!runs.length) continue;
      // lines sharing the track share one tunnel on its centre line (so tunnels meet where features meet), drawn in bands
      // of their colours: all in one mesh (estimated ones in a material for their set of lines, see _mat)
      const multi = ids.length > 1;
      if (multi) ids.sort((a, b) => (this.net.order[a] ?? 99) - (this.net.order[b] ?? 99));
      const set = ids.join('+'), mk = set + (f.est ? '~' : ''), lid = multi && !f.est ? ids.map((id) => this._lid(id)) : null;
      runs.forEach((run, ri) => {
        const key = `${f.id}|${ri}|${multi ? set : ''}|${E}|${r}`;
        let t = this.cache.get(key);
        if (!t) {
          const pts = this._runPts(run, 0), curve = this._curve(pts);
          // surface track lies flat on the ground (flatData), a tunnel is a tube
          t = (run.surface ? flatData : tubeData)(curve, Math.min(400, Math.max(4, Math.round(curve.getLength() / (r * 4)))), r);
          if (multi) t = banded(t, ids.map((id) => rgb.get(id) || (rgb.set(id, c.set(this.net.color(id)).toArray()), rgb.get(id))));
          t.pts = pts; t.key = key;
          this.cache.set(key, t);
        }
        if (lid) shared.push([t, lid]);
        else { if (!byMat.has(mk)) byMat.set(mk, []); byMat.get(mk).push(t); }
        for (const id of ids) this.visRuns.push({ t, line: id, lines: ids, est: !!f.est });
      });
    }
    this._stations(year, groups);
    this._lines(byMat, shared);
    this._interiors();
    this._cutDiscs();
    if (this.hlIdx != null) this._makeHL();
    // trains (trains3d.js) re-snap to the track when anything that moves the tunnels changes
    const tk = `${this._areaToken}|${year}|${[...groups].join()}|${E}|${r}`;
    if (tk !== this._trackKey) { this._trackKey = tk; this.trackVer = (this.trackVer || 0) + 1; }
    this.invalidate();
  }

  /** Coloured discs where tunnels pass through the cut face: a shared tunnel's is one disc, its lines' colours in
   *  slices, and one label naming them all. */
  _cutDiscs() {
    if (this.discs) { this.world.remove(this.discs); this.discs.traverse((o) => o.geometry?.dispose()); this.discs = null; }
    this.cutLabels = [];
    this.invalidate();
    if (!this.cut.on || !this.grid) return;
    const P = this.clipPlane, r = 1.85 * this.tubeScale;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), P.normal.clone().negate());
    const disc = (R, n = 1, k = 0) => arrays(new THREE.CircleGeometry(R, Math.max(8, Math.ceil(32 / n)), (k * 2 * Math.PI) / n, (2 * Math.PI) / n).applyQuaternion(q));
    const ringT = disc(r * 1.9), slices = new Map();
    const slice = (n, k) => slices.get(n * 64 + k) || (slices.set(n * 64 + k, disc(r * 1.5, n, k)), slices.get(n * 64 + k));
    const rings = new Merge(), fills = new Merge(), col = new THREE.Color();   // white rings; the lines' colours inside
    const y = this.state?.year;
    let prev = null;
    for (const { t, line, lines } of this.visRuns) {
      if (t === prev) continue;                          // a shared tunnel: once, for all its lines
      prev = t;
      const ids = lines || [line], pts = t.pts;
      for (let i = 0; i < pts.length - 1; i++) {
        const da = P.distanceToPoint(pts[i]), db = P.distanceToPoint(pts[i + 1]);
        if ((da < 0) === (db < 0)) continue;
        const k = da / (da - db);
        const x = pts[i].clone().lerp(pts[i + 1], k).addScaledVector(P.normal, -1.2);
        rings.add(ringT, x.x, x.y, x.z);
        const c = x.clone().addScaledVector(P.normal, -0.4);
        ids.forEach((id, j) => fills.add(slice(ids.length, j), c.x, c.y, c.z, 1, col.set(this.net.color(id))));
        const dep = this.groundAt(x.x, x.z) - x.y / this.E, names = ids.map((id) => this.net.lineName(id, y)).join(' / ');
        this.cutLabels.push({ pos: x.clone(), text: `${names}${dep > 2 ? ` · ${Math.round(dep)} m` : ''}`, color: this.net.color(ids[0]) });
      }
    }
    const g = this.discs = new THREE.Group();
    if (rings.nv) g.add(new THREE.Mesh(rings.geometry(), this.discMat.ring), new THREE.Mesh(fills.geometry(), this.discMat.fill));
    this.world.add(g);
  }

  /** One mesh per line material (a line's, or for estimated shared track a set of lines'): its tunnels (byMat) and, in
   *  a solid material, its stations' platforms. And one mesh for all the shared tunnels ([tube, lid]) and the platform
   *  discs lines share, with its glass twin on the same buffers (see sharedMaterials). */
  _lines(byMat, shared = []) {
    for (const m of this.lineMeshes.values()) { this.tunnels.remove(m); m.geometry.dispose(); }
    this.lineMeshes.clear();
    // the same shared tunnels and discs as already drawn (most year steps): keep them
    const sig = shared.map(([t]) => t.key).join('|') + '#' + this._sharedPlatSig;
    if (sig === this._sharedSig) shared = null;
    else { this._dropShared(); this._sharedSig = sig; }
    const S = new Merge();
    for (const [t, lid] of shared || []) S.add(t, 0, 0, 0, 1, null, lid);
    if (shared) S.concat(this.sharedPlat);
    if (S.nv) {
      const geo = S.geometry(), twin = new THREE.BufferGeometry();
      for (const k in geo.attributes) twin.setAttribute(k, geo.attributes[k]);
      twin.setIndex(geo.index); twin.boundingSphere = geo.boundingSphere.clone();
      twin.setDrawRange(0, this._glassLine == null ? 0 : Infinity);
      const solid = new THREE.Mesh(geo, this.sharedMats.solid), glass = new THREE.Mesh(twin, this.sharedMats.glass);
      solid.userData = glass.userData = { line: 'shared', est: false };
      this.sharedMeshes.push(solid, glass);
      this.tunnels.add(solid, glass);
    }
    for (const mk of new Set([...byMat.keys(), ...this.platforms.keys()])) {
      const est = mk.endsWith('~'), id = est ? mk.slice(0, -1) : mk, M = new Merge();
      for (const t of byMat.get(mk) || []) M.add(t);
      if (!est) M.concat(this.platforms.get(id));
      if (!M.nv) continue;
      const mesh = new THREE.Mesh(M.geometry(), this._mat(id, est));
      mesh.userData = { line: id, est };
      this.tunnels.add(mesh);
      this.lineMeshes.set(mk, mesh);
    }
  }

  /** Forget the tunnels built (the area, the stretch or the tunnels' size changed). */
  _dropTunnels() {
    this.cache.clear(); this.runCache.clear(); this._sig = null;
    for (const m of this.lineMeshes.values()) { this.tunnels.remove(m); m.geometry.dispose(); }
    this.lineMeshes.clear(); this.visRuns = [];
    this._dropShared();
    this._intCache?.clear();                             // station interiors kept for the old area, stretch or size
  }
  /** The shared tunnels' mesh and its twin (both geometries go together: they share their buffers). */
  _dropShared() {
    for (const m of this.sharedMeshes) { this.tunnels.remove(m); m.geometry.dispose(); }
    this.sharedMeshes = []; this._sharedSig = null;
  }

  _stations(year, groups) {
    const E = this.E, r = 1.85 * this.tubeScale;
    const cap = this._tpl('cap', r, () => new THREE.CylinderGeometry(r * 2.2, r * 2.2, r * 0.8, 20));
    const plat = this._tpl('plat', r, () => new THREE.CylinderGeometry(r * 3.2, r * 3.2, r * 1.2, 24));
    const caps = new Merge(), col = new THREE.Color();
    this.labelItems = []; this.shafts = []; this.pickSt = []; this.platforms = new Map(); this.sharedPlat = new Merge(); this._sharedPlatSig = '';
    for (const [i, st] of this.net.stations.entries()) {
      const lines = this.net.stationLines(st, year, groups);
      if (!lines.length || !this.inArea(st.ll[0], st.ll[1])) continue;
      const [x, z] = this.ll2xz(st.ll[0], st.ll[1]);
      const g = st.g ?? this.groundAt(x, z);
      const pls = (st.pl || []).filter(([id, a, b]) => isOpen(a, b, year) && groups.has(this.net.group(id)));
      const deepest = pls.length ? Math.min(...pls.map((p) => p[3])) : g;
      if (g - deepest > 3) this.shafts.push({ station: i, x, z, y0: deepest * E, y1: g * E });
      caps.add(cap, x, g * E + r * 0.4, z);
      this.pickSt.push({ station: i, x, z, R: r * 2.2, y0: g * E, y1: g * E + r * 0.8 });
      const byLvl = new Map();                           // level → its lines
      for (const [id, , , lvl] of pls) {
        const ids = byLvl.get(lvl) || []; if (ids.includes(id)) continue;
        if (!ids.length) { byLvl.set(lvl, ids); this.pickSt.push({ station: i, x, z, R: r * 3.2, y0: lvl * E - r * 0.6, y1: lvl * E + r * 0.6, both: true }); }
        ids.push(id);
      }
      // a disc per level, drawn with its line's tunnels (see _lines); lines at one level share one, in slices of their
      // colours, with the shared tunnels. Station interiors (when on) draw platforms of their own instead.
      if (!this.showInteriors) for (const [lvl, ids] of byLvl) {
        if (ids.length === 1) {
          if (!this.platforms.has(ids[0])) this.platforms.set(ids[0], new Merge());
          this.platforms.get(ids[0]).add(plat, x, lvl * E, z);
          continue;
        }
        ids.sort((a, b) => (this.net.order[a] ?? 99) - (this.net.order[b] ?? 99));
        const lid = ids.slice(0, 4).map((id) => this._lid(id));
        this._sharedPlatSig += `${i}:${lvl}:${ids.join('+')},`;
        ids.forEach((id, k) => this.sharedPlat.add(this._platSlice(r, ids.length, k), x, lvl * E, z, 1, col.set(this.net.color(id)), lid));
      }
      this.labelItems.push({ idx: i, pos: new THREE.Vector3(x, g * E + r * 4, z), text: this.net.stationName(st, year), depth: g - deepest > 3 ? Math.round(g - deepest) : 0,
        deepPos: new THREE.Vector3(x, deepest * E, z), n: lines.length });
    }
    this._part('caps', caps, this.capMat);
    this._shafts();
  }

  /** Slice k of n of a platform disc (lines at one level share a disc). */
  _platSlice(r, n, k) {
    return this._tpl(`plat${n}/${k}`, r, () => new THREE.CylinderGeometry(r * 3.2, r * 3.2, r * 1.2, Math.max(4, Math.ceil(24 / n)), 1, false, (k * 2 * Math.PI) / n, (2 * Math.PI) / n));
  }

  /** The stations' shafts (if shown, and station interiors aren't: they have their own way down), as one mesh. */
  _shafts() {
    const r = 1.85 * this.tubeScale, sh = this._tpl('shaft', r, () => new THREE.CylinderGeometry(r * 0.9, r * 0.9, 1, 12, 1, true));
    const M = new Merge();
    this.pickShafts = [];
    if (this.showShafts && !this.showInteriors) for (const s of this.shafts) {
      M.add(sh, s.x, (s.y0 + s.y1) / 2, s.z, s.y1 - s.y0);
      this.pickShafts.push({ station: s.station, x: s.x, z: s.z, R: r * 0.9, y0: s.y0, y1: s.y1, open: true });
    }
    this._part('shafts', M, this.shaftMat);
  }

  /** A template shape's arrays (made once per name and tunnel size). */
  _tpl(name, r, make) {
    const key = name + r;
    if (!this.tpls.has(key)) this.tpls.set(key, arrays(make()));
    return this.tpls.get(key);
  }
  /** Put merged geometry M in the stations' mesh `name` (none if M is empty or null). */
  _part(name, M, mat) {
    const old = this.parts[name];
    if (old) { this.stationsG.remove(old); old.geometry.dispose(); this.parts[name] = null; }
    if (!M?.nv) return;
    this.stationsG.add((this.parts[name] = new THREE.Mesh(M.geometry(), mat)));
  }

  /** What's under the pointer at (ndcX, ndcY): { station } or { line, est, point }, nearest first, or null.
   *  The tunnels' centre lines and the stations' cylinders, worked out directly: no triangles to test. */
  _pick(ndcX, ndcY) {
    const c = this.cam, o = new THREE.Vector3().setFromMatrixPosition(c.matrixWorld);
    const d = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(c).sub(o).normalize();
    const lo = o.clone().sub(this.world.position);         // the world group is only ever moved, never turned
    const P = this.clipPlane, cut = this.cut.on, pt = new THREE.Vector3();
    let best = Infinity, hit = null;
    const kept = (t) => !cut || P.distanceToPoint(pt.copy(lo).addScaledVector(d, t).add(this.world.position)) >= 0;
    const consider = (ts, what) => { for (const t of ts) if (t >= 0 && t < best && kept(t)) { best = t; hit = what; return; } };
    for (const s of this.pickSt) {
      const h = rayCylinder(lo, d, s.x, s.z, s.R, s.y0, s.y1, false);
      if (h) consider(s.both ? h : [h[0]], s);
    }
    for (const s of this.pickShafts) { const h = rayCylinder(lo, d, s.x, s.z, s.R, s.y0, s.y1, true); if (h) consider([h[0]], s); }
    const ts = [];
    let prev = null;
    for (const v of this.visRuns) {
      if (v.t === prev) continue;                         // a shared tunnel: once
      prev = v.t;
      consider(rayTube(lo, d, v.t.ctr, 1.85 * this.tubeScale, v.t.bb, ts), v);
    }
    if (!hit) return null;
    if (hit.station !== undefined) return { station: hit.station };
    return { line: hit.line, lines: hit.lines || [hit.line], est: hit.est, point: lo.addScaledVector(d, best) };
  }

  // ------------------------------------------------------------ labels
  _labels() {
    const el = this.labelEl;
    if (!this.labelItems) return;
    const items = this.showLabels ? this.labelItems : [];
    const pool = el.children;
    const w = this._w, h = this._h;                       // from resize(): reading the canvas's size would force a layout
    const v = new THREE.Vector3();
    const sy = this.world.scale.y, at = (p) => { v.copy(p); v.y *= sy; return v; };   // stretched on the GPU (setExaggeration)
    const camPos = this.cam.position;
    const vis = [];
    for (const it of items) {
      if (this.cut.on && this.clipPlane.distanceToPoint(it.pos) < 0) continue;   // in the half that's been cut away
      if (this.hl && it.idx === this.hlIdx) continue;                              // it has its own highlight label
      at(it.pos).project(this.cam);
      if (v.z > 1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1) continue;
      vis.push({ it, x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, d: camPos.distanceTo(it.pos) });
    }
    vis.sort((a, b) => (b.it.n - a.it.n) || (a.d - b.d));
    const ticks = (this.rulerTicks || []).map((t) => {
      at(t.pos).project(this.cam);
      return v.z < 1 ? { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, text: t.text, cls: t.lm ? 'lbl3d lm' : 'lbl3d depth' } : null;
    }).filter(Boolean);
    // simple collision boxes using the real text width
    const boxes = [];
    const fits = (x, top, bottom, text) => {
      const half = (text.length * 6.4 + 10) / 2;
      const b = { l: x - half, r: x + half, t: top, b: bottom };
      if (boxes.some((q) => b.l < q.r && b.r > q.l && b.t < q.b && b.b > q.t)) return false;
      boxes.push(b); return true;
    };
    const out = [];
    if (this.hl) {                                     // a highlighted station always gets its label
      at(this.hl.pos).project(this.cam);
      if (v.z < 1) {
        const x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h;
        fits(x, y - 30, y - 2, this.hl.text + '    ');
        out.push({ x, y, text: this.hl.text, cls: 'lbl3d hl' });
      }
    }
    for (const c of this.cutLabels || []) {          // tunnels crossing the cut face come next
      at(c.pos).project(this.cam);
      if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) continue;
      const x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h;
      if (fits(x, y + 6, y + 26, c.text)) out.push({ x, y, text: c.text, cls: 'lbl3d cut', color: c.color });
    }
    for (const p of vis) {
      if (out.length > 80) break;
      const text = p.it.depth ? `${p.it.text} · ${p.it.depth} m` : p.it.text;
      if (!fits(p.x, p.y - 22, p.y - 4, text)) continue;
      out.push({ x: p.x, y: p.y, text, cls: 'lbl3d' });
    }
    const screenRuler = this._screenRuler(v, h);
    let lastY = -1e9;                                   // ruler ticks at least 14 px apart
    for (const t of ticks.sort((a, b) => a.y - b.y)) {
      if (!t.cls.includes('lm')) { if (screenRuler || t.y - lastY < 14) continue; lastY = t.y; }
      out.push(t);
    }
    while (pool.length < out.length) { const d = document.createElement('div'); d.style.position = 'absolute'; el.appendChild(d); }
    // write only what changed (each write would make the browser restyle the label)
    for (let i = 0; i < pool.length; i++) {
      const d = pool[i];
      if (i >= out.length) { if (d._on !== false) { d.style.display = 'none'; d._on = false; } continue; }
      const o = out[i];
      if (d._on !== true) { d.style.display = ''; d._on = true; }
      if (d._text !== o.text) d.textContent = d._text = o.text;
      if (d._cls !== o.cls) {
        d.className = d._cls = o.cls;
        d.style.color = o.cls.includes('lm') ? '#ffd479' : '';
      }
      if (d._bc !== (o.color || '')) d.style.borderLeftColor = d._bc = o.color || '';
      const x = Math.round(o.x * 2) / 2, y = Math.round(o.y * 2) / 2;
      if (d._x !== x) { d.style.left = x + 'px'; d._x = x; }
      if (d._y !== y) { d.style.top = y + 'px'; d._y = y; }
    }
  }

  /** On-screen depth scale at the left edge, measured where the camera is looking. Shown for side-ish views. */
  _screenRuler(v, h) {
    const R = this.rulerEl || (this.rulerEl = document.getElementById('depth-ruler'));
    if (!R) return false;
    const look = this.cam.getWorldDirection(this._look || (this._look = new THREE.Vector3()));
    if (!this.grid || Math.abs(look.y) > 0.6) { if (!R.hidden) R.hidden = true; return false; }
    const tg = this.controls.target, g0 = this.groundAt(tg.x, tg.z);
    let html = '', prev = -1e9, first = null, last = null;
    for (let d = 0; d <= g0 - BOTTOM; d += 10) {
      v.set(tg.x, (g0 - d) * this.E * this.world.scale.y, tg.z).project(this.cam);
      const y = Math.round((1 - v.y) / 2 * h);
      if (y < 80 || y > h - 190 || y - prev < 18) continue;   // keep clear of the top bar, hint and timeline
      prev = y; first ??= y; last = y;
      html += `<div class="tick" style="top:${y}px"><span>${d ? d + ' m down' : 'street level'}</span></div>`;
    }
    if (first === null || last === first) { if (!R.hidden) R.hidden = true; return false; }
    html = `<div class="spine" style="top:${first}px;height:${last - first}px"></div>` + html;
    if (R._html !== html) { R.innerHTML = html; R._html = html; }
    if (R.hidden) R.hidden = false;
    return true;
  }

  // ------------------------------------------------------------ hover
  _hover() {
    const mouse = new THREE.Vector2();
    const tip = document.getElementById('tooltip');
    // as map2d.js: the CSS nudges the tip 12px right and down; flip it to the other side near the window's edges
    const place = (x, y) => {
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = (x + 12 + tw > innerWidth - 8 ? Math.max(0, x - tw - 24) : x) + 'px';
      tip.style.top = (y + 12 + th > innerHeight - 8 ? Math.max(0, y - th - 24) : y) + 'px';
    };
    let pending = false, last = null;
    const show = (e) => {
      const r = this._canvasRect();
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const train = this.trains3d?.pick(e.clientX, e.clientY, e.pointerType !== 'mouse');
      if (this.trains3d) this.renderer.domElement.style.cursor = train ? 'pointer' : '';
      // the chase camera moves the view under a still pointer, so a tip would soon be pointing at something else
      if (this.trains3d?.followKey != null) { tip.hidden = true; return; }
      if (train) {
        tip.innerHTML = this.trains3d.tip(train, e.pointerType);
        tip.hidden = false; place(e.clientX, e.clientY);
        return;
      }
      const u = this._pick(mouse.x, mouse.y);
      if (!u) { tip.hidden = true; return; }
      const h = u, y = this.state.year;
      if (u.station !== undefined) tip.innerHTML = this.opts.stationTip(u.station);
      else {
        const g = this.groundAt(h.point.x, h.point.z);
        const dep = g - h.point.y / this.E;
        tip.innerHTML = `<b>${u.lines.map((id) => this.net.lineName(id, y)).join(' / ')}</b>${u.lines.length > 1 ? '<div>These lines share this track</div>' : ''}<div>${dep > 2 ? `About ${Math.round(dep)} m below the street` : 'At street level'}${u.est ? ' (estimate)' : ''}</div><div>Ground here: ${Math.round(g)} m above sea level</div>`;
      }
      tip.hidden = false; place(e.clientX, e.clientY);
    };
    const el = this.renderer.domElement;
    el.addEventListener('pointermove', (ev) => {
      last = ev;
      if (pending) return; pending = true;
      requestAnimationFrame(() => { pending = false; show(last); });   // at most once a frame, for the latest position
    });
    // a finger can't hover: a tap that wasn't a drag shows the same tip, until the next touch anywhere
    let down = null, tapped = false;
    el.addEventListener('pointerdown', (e) => {
      tapped = false;
      down = e.pointerType !== 'mouse' && e.isPrimary ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
    });
    el.addEventListener('pointerup', (e) => {
      const d = down; down = null;
      if (!d || e.timeStamp - d.t > 600 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;
      if (this.trains3d?.pick(e.clientX, e.clientY, true)) return;     // a train: trains3d.js takes the tap
      show(e);
      tapped = !tip.hidden;
      if (tapped) addEventListener('pointerdown', () => (tip.hidden = true), { capture: true, once: true });
    });
    el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' || !tapped) tip.hidden = true; });
  }

  // ------------------------------------------------------------ settings
  /** Vertical stretch. Rebuilding everything for it takes a while (100+ ms on a phone), so while its slider is dragged
   *  the world is only stretched on the GPU (world.scale.y), and rebuilt once, when it's let go (_flushStretch). */
  setExaggeration(E) {
    const cur = this._pendE ?? this.E;
    if (E === cur) return;
    if (!this.grid) { this.E = E; return; }
    const k = E / cur;
    this.controls.target.y *= k; this.cam.position.y *= k;            // the view keeps looking at the same place
    this._pendE = E === this.E ? null : E;
    this.world.scale.y = E / this.E;
    this._stretchLater();
  }
  /** The stretch or tunnel size the view shows (while a slider is dragged, ahead of what's built). */
  get shownE() { return this._pendE ?? this.E; }
  get shownTubeScale() { return this._pendTube ?? this.tubeScale; }

  /** Rebuild for the slider's value once it's let go (pointerup, change), or has been still for a moment. */
  _stretchLater() {
    this.invalidate();
    if (!this._onRelease) {
      // at most one rebuild a frame, however many releases (or keyboard steps) come in
      this._onRelease = (e) => {
        if (e?.type !== 'change') this._down = false;
        if (this._pendE == null && this._pendTube == null) return;
        cancelAnimationFrame(this._flushRaf); this._flushRaf = requestAnimationFrame(() => this._flushStretch());
      };
      this._onPress = () => { this._down = true; };
      addEventListener('pointerup', this._onRelease, true); addEventListener('pointercancel', this._onRelease, true);
      addEventListener('change', this._onRelease, true); addEventListener('pointerdown', this._onPress, true);
    }
    clearTimeout(this._stretchTO);
    this._stretchTO = setTimeout(() => { if (!this._down) this._onRelease({ type: 'change' }); }, 300);   // set by script, or keys
  }

  _flushStretch() {
    clearTimeout(this._stretchTO);
    const E = this._pendE, s = this._pendTube;
    this._pendE = this._pendTube = null;
    this.world.scale.y = 1; this._tubeGrow.value = 0;
    const doE = E != null && E !== this.E, doS = s != null && s !== this.tubeScale;
    if (doE) this.E = E;
    if (doS) this.tubeScale = s;
    if (!this.grid || !(doE || doS)) { this.invalidate(); return; }
    if (doE) { this._buildGround(); this._buildBlock(); this._buildRuler(); }
    this._dropTunnels();
    if (this.state) this.update(this.state);
    if (doE) this._applyCut();
    this.invalidate();
  }
  setGroundOpacity(a) {
    this.groundOpacity = a;
    this._applyGround();
  }
  /** Ground opacity as drawn: the setting, but see-through enough to know where you are while following a train. */
  _groundAlpha() { return this.trains3d?.followKey != null ? Math.min(this.groundOpacity, FOLLOW_GROUND) : this.groundOpacity; }
  _applyGround() {
    const a = this._groundAlpha();
    if (this.groundMat) { this.groundMat.opacity = a; this.groundMat.depthWrite = a > 0.95; }   // uniforms and state: no shader rebuild
    this.invalidate(false);
  }
  /** Tunnel size: like the stretch, previewed on the GPU while its slider is dragged (tunnels grow along their
   *  normals; trains follow at once), rebuilt when it's let go. */
  setTubeScale(s) {
    if (s === (this._pendTube ?? this.tubeScale)) return;
    if (!this.grid) { this.tubeScale = s; return; }
    this._pendTube = s === this.tubeScale ? null : s;
    this._tubeGrow.value = 1.85 * (s - this.tubeScale);
    this._stretchLater();
  }
  setStrata(on) { this.showStrata = on; if (this.block) this.block.visible = on; if (this.face) this.face.visible = on && this.cut.on; this.invalidate(false); }
  setLabels(on) { this.showLabels = on; this.invalidate(); }
  setShafts(on) { this.showShafts = on; if (this.grid) this._shafts(); this.invalidate(); }
  /** Station interiors on or off. Resolves once they're drawn (the first time, js/stations3d.js loads first). */
  setInteriors(on) {
    on = !!on;
    if (on === this.showInteriors) return this._intLoad || Promise.resolve();
    this.showInteriors = on;
    if (this.grid && this.state && !this._keepLoad) this.update(this.state, true);   // the platform discs and shafts give way
    return (on && this._intLoad) || Promise.resolve();
  }

  /** Station interiors (js/stations3d.js) for the stations in the area, as one mesh, while they're switched on. The
   *  module is only loaded once they are; switched off, nothing is built or kept. */
  _interiors() {
    if (this.intMesh) { this.stationsG.remove(this.intMesh); this.intMesh.geometry.dispose(); this.intMesh = null; }
    if (!this.showInteriors) this._intCache?.clear();
    if (!this.showInteriors || !this.grid || !this.state) return;
    if (!this._S3) {
      this._intLoad ||= import('./stations3d.js').then((m) => { this._S3 = m; this._interiors(); this.invalidate(); });
      return;
    }
    const geo = this._S3.buildInteriors(this, this.state.year, this.state.groups, (this._intCache ||= new Map()));
    if (!geo) return;
    this.intMat ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.05, side: THREE.DoubleSide });
    this.intMat.clippingPlanes = this.clip;
    this.stationsG.add((this.intMesh = new THREE.Mesh(geo, this.intMat)));
  }

  camera(preset, instant) {
    if (!this.ready) this._camAsked = preset;            // the block is still loading: setArea frames it again
    const D = Math.max(this.Wm, this.Hm), E = this.E;
    const g = this.gMean ?? 15, top = (this.gMax ?? 25) + 5;
    const tunnelY = (g - 22) * E;                          // typical deep-tube level
    const tanH = Math.tan((this.cam.fov * Math.PI) / 360);
    const t = new THREE.Vector3(0, tunnelY, 0);
    let p;
    if (preset === 'above') { t.y = g * E; p = new THREE.Vector3(0, g * E + D * 1.15, 1); }
    else if (preset === 'side') {
      // stand just south of the block, below street level, and frame street-to-55 m-down
      const cg = this.cut.on && this.cutGeom;            // if the ground is cut open, face the cut
      const span = (top - (g - 55)) * E;
      const dist = Math.max(600, Math.min(span / (0.55 * 2 * tanH), ((cg ? cg.len : this.Wm) / (2 * tanH * this.cam.aspect)) * 1.05));
      const ty = ((top + g - 55) / 2) * E;
      const lift = Math.min(dist * 0.06, 10 * E);         // look very slightly down, but stay below the street
      if (cg) {
        t.set(cg.mid.x, ty, cg.mid.z);
        p = t.clone().addScaledVector(cg.n, -dist); p.y += lift;
      } else {
        t.set(0, ty, this.Hm / 2 - Math.min(this.Hm / 2, dist * 0.6));
        p = new THREE.Vector3(0, ty + lift, t.z + dist);
      }
    } else if (preset === 'under') {
      // inside the ground among the tunnels
      const dist = Math.max(400, Math.min(1200, D * 0.12));
      p = new THREE.Vector3(-0.8 * dist, tunnelY + 3 * E, 0.6 * dist);
    } else p = new THREE.Vector3(-D * 0.35, D * 0.55, D * 0.75);
    this._fly(p, t, instant);
  }

  _fly(p, t, instant) {
    this.trains3d?.stop('camera');                       // a camera preset or a station flight takes over from following
    if (instant) { this._anim = null; this.cam.position.copy(p); this.controls.target.copy(t); this.invalidate(); return; }
    const p0 = this.cam.position.clone(), t0 = this.controls.target.clone();
    const start = performance.now();
    // run by _tick, before the controls and the render of the same frame; true while it goes on
    this._anim = (now) => {
      const k = Math.max(0, Math.min(1, (now - start) / 900)), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      this.cam.position.lerpVectors(p0, p, e); this.controls.target.lerpVectors(t0, t, e);
      if (k >= 1) this._anim = null;
      return k < 1;
    };
    this._kick();
  }

  // ------------------------------------------------------------ highlight a station
  /** Fly to a station and mark it (null clears). Rebuilds the area around it if it's outside the current one. */
  async highlight(idx) {
    this.hlIdx = idx ?? null;
    if (this.hlIdx === null) { this._makeHL(); return; }
    const st = this.net.stations[idx];
    if (!this.bbox || !this.inArea(st.ll[0], st.ll[1], -0.002)) {
      await this.setArea([st.ll[0] - 0.014, st.ll[1] - 0.009, st.ll[0] + 0.014, st.ll[1] + 0.009]);
      if (this.hlIdx !== idx) return;                    // something else was picked meanwhile
    }
    this._makeHL();
    if (!this.hl) return;
    const { x, z, g, deep } = this.hl, E = this.E;
    const t = new THREE.Vector3(x, ((g + deep) / 2) * E, z);
    const dist = Math.max(800, Math.min(2200, Math.max(this.Wm, this.Hm) * 0.45));
    const p = t.clone().add(new THREE.Vector3(-0.45, 0.5, 0.75).normalize().multiplyScalar(dist));
    p.y = Math.max(p.y, ((this.gMax ?? g) + 60) * E);   // never inside a hill
    this._fly(p, t);
  }

  _makeHL() {
    if (this.hlG) { this.world.remove(this.hlG); this.hlG.traverse((o) => o.geometry?.dispose()); }
    this.hlG = null; this.hlRing = null; this.hl = null;
    this.invalidate();
    if (this.hlIdx == null || !this.grid) return;
    const st = this.net.stations[this.hlIdx];
    if (!this.inArea(st.ll[0], st.ll[1])) return;
    const [x, z] = this.ll2xz(st.ll[0], st.ll[1]);
    const g = st.g ?? this.groundAt(x, z);
    const deep = (st.pl || []).length ? Math.min(...st.pl.map((p) => p[3])) : g;
    const E = this.E, r = 1.85 * this.tubeScale;
    const year = this.state?.year ?? 2026;
    const col = new THREE.Color('#ff2d55');               // one vivid highlight colour that shows on light ground and dark sky
    const G = this.hlG = new THREE.Group();
    const top = g + 70;                                   // a beacon that rises well above the street
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.6, r * 0.6, (top - deep) * E, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.6, depthWrite: false }));
    beam.position.set(x, ((top + deep) / 2) * E, z);
    const ringMat = new THREE.MeshBasicMaterial({ color: col });
    const ring = this.hlRing = new THREE.Mesh(new THREE.TorusGeometry(r * 6, r * 0.9, 12, 48), ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, g * E + r, z);
    const base = new THREE.Mesh(new THREE.TorusGeometry(r * 4.5, r * 0.6, 10, 40), ringMat);
    base.rotation.x = -Math.PI / 2; base.position.set(x, deep * E, z);
    G.add(beam, ring, base);
    this.world.add(G);
    const d = g - deep;
    this.hl = { x, z, g, deep, pos: new THREE.Vector3(x, g * E + r * 8, z), text: this.net.stationName(st, year) + (d > 3 ? ` · ${Math.round(d)} m deep` : '') };
  }

  // ------------------------------------------------------------ cutting
  setCut(on, pos, angDeg) { this.cut = { on, pos, ang: angDeg, line: null }; this._applyCut(); }

  cutAlong(p0, p1) {
    const [x0, z0] = this.ll2xz(...p0), [x1, z1] = this.ll2xz(...p1);
    const ang = (Math.atan2(-(z1 - z0), x1 - x0) * 180) / Math.PI;
    // the line is kept as [lon, lat, lon, lat]: the scene's x/z change with the area
    this.cut = { on: true, pos: 0, ang: ((ang % 180) + 180) % 180, line: [p0[0], p0[1], p1[0], p1[1]] };
    this._applyCut();
  }

  _lineInArea([lon0, lat0, lon1, lat1]) {
    for (let k = 0; k <= 100; k++) if (this.inArea(lon0 + ((lon1 - lon0) * k) / 100, lat0 + ((lat1 - lat0) * k) / 100)) return true;
    return false;
  }

  _applyCut() {
    if (this.face) { this.world.remove(this.face); this.face.geometry.dispose(); this.face = null; }
    this.cutGeom = null;
    this.invalidate();
    const c = this.cut;
    const mats = [this.groundMat, this.blockMat, ...this.lineMats.values(), this.sharedMats.solid, this.sharedMats.glass, this.capMat, this.shaftMat, this.intMat];
    if (this.block) this.block.children.forEach((m) => mats.push(m.material));
    // Every material always clips by the one plane; with no cut, the plane is far below everything. Turning the cut on
    // or off then only moves the plane: the shaders stay as they are (changing their number of planes rebuilt them all).
    for (const m of mats) if (m && m.clippingPlanes !== this.clip) { m.clippingPlanes = this.clip; m.needsUpdate = true; }
    if (!c.on || !this.grid) {
      this.clipPlane.set(this.clipPlane.normal.set(0, 1, 0), 1e9);
      if (this.grid) this._buildRuler();
      this._cutDiscs();
      return;
    }
    const a = (c.ang * Math.PI) / 180;
    const dir = new THREE.Vector2(Math.cos(a), -Math.sin(a));          // along the cut, in (x,z)
    const nrm = new THREE.Vector2(-dir.y, dir.x);                        // horizontal normal
    let ox = 0, oz = 0;
    if (c.line) [ox, oz] = this.ll2xz(c.line[0], c.line[1]);
    else { const half = Math.abs(nrm.x) * this.Wm / 2 + Math.abs(nrm.y) * this.Hm / 2; ox = nrm.x * c.pos * half; oz = nrm.y * c.pos * half; }
    // section face: clip the cut line to the block rectangle
    const w = this.Wm / 2, h = this.Hm / 2;
    const ts = [];
    const tryT = (t) => { const x = ox + dir.x * t, z = oz + dir.y * t; if (x >= -w - 1e-6 && x <= w + 1e-6 && z >= -h - 1e-6 && z <= h + 1e-6) ts.push(t); };
    if (Math.abs(dir.x) > 1e-9) { tryT((-w - ox) / dir.x); tryT((w - ox) / dir.x); }
    if (Math.abs(dir.y) > 1e-9) { tryT((-h - oz) / dir.y); tryT((h - oz) / dir.y); }
    // a drawn line that misses the block (the area has moved on under a followed train) cuts nothing meanwhile
    if (ts.length < 2 && c.line) {
      this.clipPlane.set(this.clipPlane.normal.set(0, 1, 0), 1e9);
      this._buildRuler();
      this._cutDiscs();
      return;
    }
    // keep the far side (away from the default camera), clip the near side
    const n3 = new THREE.Vector3(-nrm.x, 0, -nrm.y);
    this.clipPlane.setFromNormalAndCoplanarPoint(n3, new THREE.Vector3(ox, 0, oz));
    if (ts.length < 2) return;
    const t0 = Math.min(...ts), t1 = Math.max(...ts);
    this.cutGeom = { mid: new THREE.Vector3(ox + dir.x * (t0 + t1) / 2, 0, oz + dir.y * (t0 + t1) / 2), n: n3.clone(), len: t1 - t0 };
    // stand the depth ruler at the left-hand end of the cut face (as seen from the cut-away side)
    const left = new THREE.Vector3(n3.z, 0, -n3.x);
    const end = this.cutGeom.mid.clone().addScaledVector(left, (t1 - t0) / 2);
    this._buildRuler({ x: end.x, z: end.z, ox: left.x, oz: left.z });
    const eps = -0.5;
    const cols = this._edgeCols(ox + dir.x * t0 + n3.x * eps, oz + dir.y * t0 + n3.z * eps, ox + dir.x * t1 + n3.x * eps, oz + dir.y * t1 + n3.z * eps, 240);
    const faceMat = this._faceMat ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2 });
    this.face = this._curtain(cols, faceMat);
    this.face.visible = this.showStrata;
    this.world.add(this.face);
    this._cutDiscs();
  }

  // ------------------------------------------------------------ live trains (meshes and chase camera: trains3d.js)
  /** Trains to show: [{ key, line, color, ll: [lon, lat], heading, label, followable }]; [] clears them.
   *  Cheap enough to call every animation frame. Each is put on the nearest track of its line, at that track's level. */
  setTrains(trains) {
    if (!this.trains3d && !trains?.length) return;
    this._trains().set(trains || []);
    this._kick();                                        // _tick moves and draws them
  }
  /** Ride behind train `key`, moving the 3D area to it if need be; null hands back to the orbit camera (no onFollowEnd).
   *  Following also stops by itself, and then calls onFollowEnd(key, reason): 'user' (dragged or pinched the view),
   *  'camera' (a camera preset or station flight), 'area' (setArea from outside), 'gone' (dropped out of the trains),
   *  'lost' (couldn't be placed on its line). Clicking or tapping a train calls onTrainPick(key) (or follows it, if unset). */
  follow(key) {
    if (key == null) { this.trains3d?.follow(null); this.invalidate(false); return; }
    this._trains().follow(key);
    this._kick();
  }
  get following() { return this.trains3d?.followKey ?? null; }
  _trains() { return (this.trains3d ||= new Trains3D(this)); }

  dispose() {
    this._disposed = true; cancelAnimationFrame(this._raf); clearTimeout(this._pulseTO);
    clearTimeout(this._stretchTO); cancelAnimationFrame(this._flushRaf);
    if (this._onRelease) for (const t of ['pointerup', 'pointercancel', 'change']) removeEventListener(t, this._onRelease, true);
    if (this._onPress) removeEventListener('pointerdown', this._onPress, true);
    this.ro.disconnect(); removeEventListener('resize', this._onWinResize);
    this.trains3d?.dispose(); this.renderer.dispose();
  }
}
