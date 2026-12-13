// Live trains in the 3D depth view, and a chase camera that rides along behind one of them.
//
// Positions arrive as lon/lat (Depth3D.setTrains). Each train is snapped onto the nearest track of its own
// line in the current 3D area: the very curves the tunnels are drawn along (Depth3D._runs → _runPts → _curve),
// so a train's level is the tunnel's level at that spot, with the vertical stretch already in it, the
// re-worked levels under Hampstead Heath included, and surface lines on the ground.
//
// Cars are the real rolling stock (stock3d.js: models/stock/*.glb), one InstancedMesh per model and part (cab,
// middle), loaded as first needed; until a model is in (or if it can't be), a train is drawn as simple box cars.
// Every car's matrix is first worked out for a unit box car (this.G: picking, box cars), then turned into the model's
// frame, every model at one scale (STOCK_C), so an S7 is as much bigger than a tube train as it really is. The x-ray pass
// (a pale ghost where a tunnel hides a train) draws a model train in its own shape (its LOD1 cars), box cars as boxes.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
let S = null;                         // stock3d.js (and its glTF loader): imported when trains first turn up

const KX = Math.cos(51.5 * Math.PI / 180) * 111320;   // m per degree, as in depth3d.js
const KY = 110540;
const DEG = Math.PI / 180;

// cars per train and real car length (m), roughly, for today's stock on each line
const STOCK = {
  bakerloo: [7, 16], central: [8, 16.3], jubilee: [7, 17.8], northern: [6, 17.8], piccadilly: [6, 17.6],
  victoria: [8, 16.6], waterloo: [4, 16.2], district: [7, 17.4], circle: [7, 17.4], hammersmith: [7, 17.4],
  metropolitan: [8, 17.4], elizabeth: [9, 22.9], dlr: [3, 28.8],
};
const STOCK_OTHER = [5, 20];          // London Overground and anything else
const STEP = 6;                       // m between sampled track points
const CELL = 200;                     // m: snapping grid
const SNAP_MAX = 60;                  // m (plus 2.5 tunnel radii): a train further than this from any track of its line isn't drawn
const JUMP = 600;                     // m: a bigger move than this is a jump, not a run
const HYST = 25;                      // m: a train stays on its track unless another one is this much nearer
const LAG = 0.12;                     // s: smoothing between position updates
const GRACE = 6000;                   // ms a followed train may drop out of the feed before following stops
const KEEP_LEFT = 0.2;                // trains keep to the left of the tunnel's centre line (× tunnel radius)
const CAR_R = 3;                      // cars are at least this many tunnel radii long, so they look like cars at any tunnel size
const CAR_M = 16;                     // m: a model's car this long is CAR_R radii long, longer and shorter ones in proportion
// One scale for every model's cross-section, in tunnel radii per metre, so each keeps its real size against the others:
// a deep-tube car (2.88 m high) is 1.27 radii high, an S7 (3.68 m) 1.62. Every line's tunnels are drawn as the same
// round tube, so this is set for the biggest stock (S7, Aventras, Electrostars) to fit in one, moved to the middle;
// tube trains have room to keep left. Each model's place in the tunnel is worked out from its shape (fitStock).
export const STOCK_C = 0.44;
// how far from the tunnel's axis a model may reach (× radius): its body, and its wheels and pick-up shoes (below
// GEAR_H m). The tunnel is a 10-sided tube, its flat sides 0.951 out; the body stays inside them with a little to spare.
const CLEAR = 0.93, CLEAR_GEAR = 1, GEAR_H = 0.3;
const LINE_GLOW = 0.1;                // model trains glow a little in their line's colour, as the tunnels do
const LOD0_NEAR = 40;                 // the followed train is drawn in full detail while the chase camera is within this many radii
const LOD_PX = 12;                 // CSS px: a model train's cars shorter than this on screen are drawn as box cars
const upd = (a, n) => { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; };   // upload only what's used

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Critically damped spring towards `goal` (like Unity's SmoothDamp), per component, in place. */
function damp(cur, vel, goal, smooth, dt) {
  const w = 2 / smooth, x = w * dt, k = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const ax = cur.x - goal.x, ay = cur.y - goal.y, az = cur.z - goal.z;
  const tx = (vel.x + w * ax) * dt, ty = (vel.y + w * ay) * dt, tz = (vel.z + w * az) * dt;
  vel.set((vel.x - w * tx) * k, (vel.y - w * ty) * k, (vel.z - w * tz) * k);
  cur.set(goal.x + (ax + tx) * k, goal.y + (ay + ty) * k, goal.z + (az + tz) * k);
}

/** One car in unit size: a tube-stock profile (in tunnel radii) 1 long, centred on the tunnel axis. */
function carGeometries() {
  const s = new THREE.Shape();
  s.moveTo(-0.55, -0.62); s.lineTo(0.55, -0.62); s.lineTo(0.66, -0.45); s.lineTo(0.66, 0.1);
  s.quadraticCurveTo(0.62, 0.72, 0, 0.74); s.quadraticCurveTo(-0.62, 0.72, -0.66, 0.1); s.lineTo(-0.66, -0.45); s.closePath();
  const body = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false, curveSegments: 6 });
  body.translate(0, 0, -0.5);
  body.computeVertexNormals();
  // a lit strip along each side, just proud of the body (so the x-ray pass never sees it through the train's own roof)
  const side = (s) => new THREE.PlaneGeometry(0.82, 0.3).rotateY((s * Math.PI) / 2).translate(s * 0.672, 0.03, 0);
  const win = mergeGeometries([side(1), side(-1)]);
  const lamp = (x) => new THREE.BoxGeometry(0.2, 0.13, 0.02).translate(x, -0.36, 0.505);
  return { body, win, lamp: mergeGeometries([lamp(-0.38), lamp(0.38)]) };
}

/** Materials for model trains: copies of stock3d's (so the cut's clipping plane stays ours), keeping its lit windows
 *  and lamps (and setStockGlow). LOD1 adds a per-car 'iTint' (rgb: the line's colour, a: how faded: paler).
 *  Transparent only to be drawn after the x-ray pass (renderOrder): fully opaque, so no ghost shows over a train in view. */
function modelMaterials() {
  const base = S.stockLod1Material();
  const lod1 = base.clone();
  lod1.transparent = true;
  lod1.onBeforeCompile = (sh, r) => {
    base.onBeforeCompile(sh, r);
    sh.vertexShader = 'attribute vec4 iTint;\nvarying vec4 vTint;\n' + sh.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\n\tvTint = iTint;');
    sh.fragmentShader = 'varying vec4 vTint;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), 0.55 * vTint.a);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vTint.rgb * ${LINE_GLOW.toFixed(3)};`);
  };
  lod1.customProgramCacheKey = () => 'trains3d-lod1';
  const lod0 = S.stockMaterials().map((m) => {
    const c = m.clone();
    c.transparent = true;
    if (Object.hasOwn(m, 'onBeforeCompile')) { c.onBeforeCompile = (sh, r) => m.onBeforeCompile(sh, r); c.customProgramCacheKey = () => 'trains3d-' + m.name; }
    return c;
  });
  return { lod1, lod0 };
}

/** The x-ray ghost of a model train, where something solid (its own tunnel, mostly) hides it: drawn with its LOD1 cars
 *  (their matrices and iTint), pale in its line's colour as the box ghost is (and towards the line's colour as it fades),
 *  shaded by how squarely each face meets the eye so its shape reads close up, a little denser at the edges, and with its
 *  windows and lamps (the 'glow' attribute) lit warm, as the box ghost's strips. Its dark parts (bogies, underframe, window
 *  frames: the livery's vertex colours) are faint, so close up it's the body that shows, not a clutter of boxes. */
function ghostMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.6, depthWrite: false, depthFunc: THREE.GreaterDepth });
  const win = { value: new THREE.Color(0xffe08a) };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.ghostWin = win;
    sh.vertexShader = 'attribute vec4 iTint;\nattribute float glow;\nvarying vec4 vTint;\nvarying float vGlow;\nvarying vec3 vGN;\nvarying vec3 vGV;\n'
      + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
	vTint = iTint; vGlow = glow; vGV = - mvPosition.xyz;
	vec3 gN = normal;
	#ifdef USE_INSTANCING
		mat3 gM = mat3( instanceMatrix );
		gN = gM * ( gN / vec3( dot( gM[ 0 ], gM[ 0 ] ), dot( gM[ 1 ], gM[ 1 ] ), dot( gM[ 2 ], gM[ 2 ] ) ) );
	#endif
	vGN = normalMatrix * gN;`);
    sh.fragmentShader = 'uniform vec3 ghostWin;\nvarying vec4 vTint;\nvarying float vGlow;\nvarying vec3 vGN;\nvarying vec3 vGV;\n'
      + sh.fragmentShader.replace('#include <color_fragment>', `float gF = abs( dot( normalize( vGN ), normalize( vGV ) ) );
	float gB = smoothstep( 0.015, 0.06, max( vColor.r, max( vColor.g, vColor.b ) ) );   // the body: the dark running gear, frames and glass faint
	float gW = smoothstep( 0.8, 0.98, vGlow );     // lit windows, with a sharp edge (glow fades over a whole face to the next row of vertices)
	vec3 gC = mix( mix( vTint.rgb, vec3( 1.0 ), 0.45 ), vTint.rgb, vTint.a ) * ( 0.84 + 0.16 * gF );
	diffuseColor = vec4( mix( gC, ghostWin, 0.85 * gW ), mix( opacity * ( 1.1 - 0.25 * gF ) * mix( 0.2, 1.0, gB ), 0.8, gW ) );`);
  };
  m.customProgramCacheKey = () => 'trains3d-ghost';
  return m;
}

/** Where model m sits in the tunnel at STOCK_C, from its cross-section (the widest point every 5 cm of height, over its
 *  cab and middle cars): its rail's drop below the tunnel's axis and how far it keeps left (× radius). It keeps left as
 *  far as KEEP_LEFT while its body stays within CLEAR of the axis and its running gear within CLEAR_GEAR (big stock moves
 *  towards the middle), on the rail height that leaves it most room. Should a model not fit even in the middle, it's
 *  drawn smaller (c below STOCK_C). */
export function fitStock(m) {   // (the cab ride, js/features/cabride.js, places its train with it too)
  const w = new Map();
  for (const g of [m.cab.geometry, m.middle.geometry]) {
    const a = g.attributes.position.array;
    for (let i = 0; i < a.length; i += 3) { const k = Math.round(a[i + 1] / 0.05), z = Math.abs(a[i + 2]); if (!(w.get(k) >= z)) w.set(k, z); }
  }
  const pts = [...w].map(([k, z]) => [z, k * 0.05, k * 0.05 < GEAR_H ? CLEAR_GEAR : CLEAR]);
  // how far out it reaches (1: just fits) with its rail d below the axis; that's convex in d, so a ternary search finds the best d
  const over = (c, kl, d) => { let f = 0; for (const [z, y, lim] of pts) f = Math.max(f, Math.hypot(c * z + kl, c * y - d) / lim); return f; };
  const best = (c, kl) => {
    let lo = 0, hi = 1.2;
    for (let i = 0; i < 32; i++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; if (over(c, kl, a) < over(c, kl, b)) hi = b; else lo = a; }
    return (lo + hi) / 2;
  };
  for (let c = STOCK_C; c > 0.1; c *= 0.97) {
    for (let kl = KEEP_LEFT; kl > -0.005; kl -= 0.01) { const d = best(c, kl); if (over(c, kl, d) <= 1) return { c, drop: d, kl: Math.max(0, kl) }; }
  }
  return { c: STOCK_C, drop: (STOCK_C * m.height) / 2, kl: 0 };
}

export class Trains3D {
  constructor(depth) {
    this.d = depth;
    this.trains = new Map();        // key → state
    this.lines = new Map();         // line → track index, built when first needed
    this.colors = new Map();
    this.stamp = 0; this.ver = -1; this.E = depth.E; this.r = 1.85 * depth.tubeScale;
    this.lon0 = null; this.lat0 = null; this.bbox = null; this.cutOn = false;
    this.followKey = null; this.zoom = 1; this.moving = false;
    this.chase = { on: false, t0: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), look: new THREE.Vector3(), lvel: new THREE.Vector3() };
    this.hit = { poly: -1, s: 0, x: 0, y: 0, z: 0, tx: 1, tz: 0 };
    this.c1 = { p: null, s: 0, dir: 1, ex: 0 }; this.c2 = { p: null, s: 0, dir: 1, ex: 0 };
    this.v1 = new THREE.Vector3(); this.v2 = new THREE.Vector3(); this.v3 = new THREE.Vector3(); this.camL = new THREE.Vector3();
    this.ms = 0;                    // average time spent in frame(), for profiling
    this.coarse = matchMedia('(pointer: coarse)');
    this.group = new THREE.Group();
    depth.world.add(this.group);
    this.geo = carGeometries();
    const body = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.2 });
    body.onBeforeCompile = (sh) => {     // glow a little in the line's colour, as the tunnels do
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vColor * 0.3;');
    };
    this.mat = {
      body,
      win: new THREE.MeshBasicMaterial({ color: 0xfff1cc }),
      lamp: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      // where something solid (its own tunnel, mostly) hides a train, a pale body with lit windows shows through it
      xray: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false, depthFunc: THREE.GreaterDepth }),
      xwin: new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.85, depthWrite: false, depthFunc: THREE.GreaterDepth }),
      ghost: ghostMaterial(),             // the same for model trains, in their own shape

      // a marker (line colour, white ring) so trains can be found from afar; it fades once the train itself is big enough to see
      halo: new THREE.ShaderMaterial({
        uniforms: { scale: { value: 1 }, px: { value: 18 }, pr: { value: 1 } },
        vertexShader: `attribute float size; attribute float alpha; attribute vec3 tint;
          uniform float scale, px, pr; varying vec3 vC; varying float vA;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            float len = size * scale / max(1.0, -mv.z) / pr;     // the train's length on screen, in CSS px
            gl_PointSize = px * pr;
            vC = tint; vA = alpha * (1.0 - smoothstep(40.0, 110.0, len));
          }`,
        fragmentShader: `varying vec3 vC; varying float vA;
          void main() {
            float d = length(gl_PointCoord - 0.5) * 2.0;
            if (d > 1.0 || vA <= 0.0) discard;
            vec3 c = d < 0.5 ? vC : vec3(1.0);
            float a = d < 0.72 ? 1.0 : 0.35 * (1.0 - d) / 0.28;      // core, white ring, soft shadow
            if (d >= 0.72) c = vec3(0.0);
            gl_FragColor = vec4(c, a * vA);
            #include <colorspace_fragment>
          }`,
        transparent: true, depthTest: false, depthWrite: false,
      }),
    };
    // model trains: requested model id → pool { ready, m, c, drop, parts: { cab, middle } } (ids that resolve to the
    // same model share one pool); lod0: the followed train in full detail when the chase camera is close
    this.pools = new Map(); this.lod0 = new Map(); this.poolList = [];
    this.mat.stock = null; this.mat.stock0 = [];
    this.stockOk = false;                   // models are picked from data/stock.json: box cars until it's in
    try { this.boxOnly = localStorage.getItem('tt-box-trains') === '1'; } catch { this.boxOnly = false; }   // A/B benchmarks
    try { this.noWarm = localStorage.getItem('tt-lod0-nowarm') === '1'; } catch { this.noWarm = false; }  // A/B: no LOD0 prefetch or warm-up
    // the warm-up, in idle time while the view is on screen (see _soon): steps to run, one an idle period
    this.idleQ = []; this.idleCb = 0; this.progs = 0; this._onIdle = this._onIdle.bind(this);
    import('./stock3d.js').then((mod) => { S = mod; return S.stockReady(); }).then(() => {
      if (this.disposed) return;
      const mm = modelMaterials();
      this.mat.stock = mm.lod1; this.mat.stock0 = mm.lod0;
      this.stockOk = true; this.d.invalidate(false);
    }, (e) => console.warn('stock models unavailable', e));
    this._alloc(64);
    this._input();
  }

  // ------------------------------------------------------------ meshes
  /** (Re)make the pooled meshes for up to `capT` trains of up to 10 cars. */
  _alloc(capT) {
    for (const m of [this.body, this.win, this.xray, this.xwin, this.lamps]) if (m) { this.group.remove(m); m.dispose(); }
    if (this.halo) { this.group.remove(this.halo); this.halo.geometry.dispose(); }
    const capC = capT * 10, dyn = THREE.DynamicDrawUsage;
    const colors = (n) => new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(dyn);
    // box cars (trains whose model isn't in yet): body and lit windows
    const body = this.body = new THREE.InstancedMesh(this.geo.body, this.mat.body, capC);
    body.instanceMatrix.setUsage(dyn); body.instanceColor = colors(capC);
    const win = this.win = new THREE.InstancedMesh(this.geo.win, this.mat.win, capC);
    win.instanceMatrix = body.instanceMatrix;                          // the same cars, so the same matrices
    // the x-ray pass for box cars (model trains have their own, see _poolMeshes): the box cars' matrices again
    const xray = this.xray = new THREE.InstancedMesh(this.geo.body, this.mat.xray, capC);
    xray.instanceMatrix = body.instanceMatrix; xray.instanceColor = colors(capC); xray.renderOrder = 5;
    const xwin = this.xwin = new THREE.InstancedMesh(this.geo.win, this.mat.xwin, capC);
    xwin.instanceMatrix = body.instanceMatrix; xwin.renderOrder = 6;
    this.G = { array: new Float32Array(capC * 16) };                 // every car as a unit box car (not drawn: models, pick())
    const lamps = this.lamps = new THREE.InstancedMesh(this.geo.lamp, this.mat.lamp, capT * 2);
    lamps.instanceMatrix.setUsage(dyn); lamps.instanceColor = colors(capT * 2);
    for (let i = 0; i < capT; i++) { lamps.instanceColor.setXYZ(2 * i, 1, 0.93, 0.75); lamps.instanceColor.setXYZ(2 * i + 1, 1, 0.06, 0.04); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capT * 3), 3).setUsage(dyn));
    g.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(capT * 3), 3).setUsage(dyn));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(capT), 1).setUsage(dyn));
    g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(capT), 1).setUsage(dyn));
    this.halo = new THREE.Points(g, this.mat.halo);
    this.halo.renderOrder = 10;
    for (const m of [body, win, xray, xwin, lamps, this.halo]) { m.frustumCulled = false; m.count = 0; this.group.add(m); }
    g.setDrawRange(0, 0);
    this.capT = capT;
    for (const p of this.poolList) if (p.lod) this._poolMeshes(p);
  }

  // ------------------------------------------------------------ model trains
  /** The model pool for train T (its line, in the year shown), or null while it loads or if it can't (box cars then). */
  _pool(T) {
    if (!this.stockOk || this.boxOnly) return null;
    const year = this.d.state?.year ?? 2026;
    if (T.mYear !== year || T.mLine !== T.line) { T.mYear = year; T.mLine = T.line; T.model = S.modelIdFor(T.line, year); }
    return T.model ? this._get(this.pools, T.model, 1) : null;
  }

  /** A pool from `map` (pools or lod0) for model id, loading it the first time it's asked for; null until it's ready. */
  _get(map, id, lod) {
    const p = map.get(id);
    if (p) return p.ready ? p : null;
    const q = { ready: false };
    map.set(id, q);
    // a model in use: its full-detail model is made ready in idle time, well before anyone follows a train (_prep)
    if (lod === 1 && !this.noWarm) { this._programs(); this._soon(() => this._get(this.lod0, id, 0)); }
    S.loadStockModel(id, { lod }).then((m) => {
      if (this.disposed) { S.releaseStockModel(m); return; }
      const same = this.poolList.find((o) => o.lod === lod && o.m.id === m.id);
      if (same) { S.releaseStockModel(m); map.set(id, same); return; }  // S8 → S7 and the like: one pool, one draw
      // its size and place in the tunnel (c: tunnel radii per metre, across the car; drop: rail top below the tunnel's
      // axis; kl: keeping left; × radius), worked out on its LOD1 cars: the full-detail train sits just where they did
      const fit = (lod === 0 && this.poolList.find((o) => o.lod === 1 && o.m.id === m.id)?.fit) || fitStock(m);
      Object.assign(q, { m, lod, ready: lod === 1 || this.noWarm, layouts: new Map(), parts: {},
        fit, c: fit.c, drop: fit.drop, kl: fit.kl, units: m.formation === 'units' });
      // its livery, roughly (the body above the underframe): far-off trains are box cars in this colour
      const P = m.cab.geometry.attributes.position, C = m.cab.geometry.attributes.color, avg = [0, 0, 0];
      let nv = 0;
      if (lod === 1) for (let i = 0; i < P.count; i++) if (P.getY(i) > 1) { avg[0] += C.getX(i); avg[1] += C.getY(i); avg[2] += C.getZ(i); nv++; }
      q.avg = avg.map((v) => (nv ? v / nv : 0.7));
      this.poolList.push(q);
      this._poolMeshes(q);
      if (!q.ready) this._prep(q);                                      // full detail: drawn once it's ready
      else if (!this.noWarm) this._soon(() => this._upload(q));         // LOD1: its geometry on the GPU before its first draw
      this.d.invalidate(false);
    }, (e) => { console.warn(`stock model ${id} (lod ${lod}):`, e); q.failed = true; });
    return null;
  }

  // ------------------------------------------------------------ warm-up (in idle time, so no click ever stalls)
  // The first close-up of a model used to stall 120-270 ms (more on a phone): its shader programs were built and
  // linked, and its model parsed and uploaded, in the frame that needed them. Now, as soon as trains of a model turn up,
  // idle steps compile the model trains' programs without blocking (_programs), fetch and parse the model's full-detail
  // version and put its geometry on the GPU (_prep, _upload). A full-detail pool is only drawn once all that's done
  // (until then the close-up is LOD1), so following a train costs no more than a frame of the chase camera.

  /** Run fn in an idle period (one step a period, in order), only while the 3D view is on screen; closed, the steps
   *  wait for frame() to run again. Once the warm-up is done nothing more is scheduled. */
  _soon(fn) { this.idleQ.push(fn); this._idleNext(); }
  _idleNext() {
    if (this.idleCb || !this.idleQ.length || this.disposed || !this.d._shown) return;
    this.idleCb = window.requestIdleCallback ? requestIdleCallback(this._onIdle, { timeout: 1000 }) : setTimeout(this._onIdle, 50);
  }
  _onIdle() {
    this.idleCb = 0;
    if (this.disposed || !this.d._shown) return;
    try { this.idleQ.shift()(); } catch (e) { console.warn('3D trains warm-up:', e); }
    this._idleNext();
  }

  /** What the warm-up draws with: a 1-pixel target, an empty mesh with our clipping plane, a stand-in instanced mesh
   *  for compile(), and an invisible material (an object with it is uploaded but never drawn). */
  _kit() {
    if (this.kit) return this.kit;
    const geo = new THREE.BufferGeometry();
    const clip = new THREE.Mesh(geo, new THREE.ShaderMaterial({ clippingPlanes: this.d.clip,
      vertexShader: 'void main() { gl_Position = vec4(0.0); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }' }));
    clip.frustumCulled = false;
    const k = this.kit = { geo, clip, rt: new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }), clipScene: new THREE.Scene().add(clip),
      mesh: new THREE.InstancedMesh(geo, this.mat.stock, 1), scene: new THREE.Scene(), up: new THREE.Scene(), hidden: new THREE.MeshBasicMaterial({ visible: false }) };
    k.scene.add(k.mesh);
    return k;
  }

  /** Compile the model trains' shader programs ahead of their first use without stalling: LOD1's, its x-ray ghost's,
   *  and LOD0's two (paint, metal and glass share one; glow). Each idle step starts one with renderer.compile() (building a program is
   *  a few ms of script on a phone); KHR_parallel_shader_compile links them in the GPU process meanwhile, and a step
   *  checks until they're done, then looks up their uniforms (without the extension, the link waits there: still in
   *  idle time). compile() uses the clipping state the last draw left behind, so each step first "draws" an empty mesh
   *  with our clipping plane into the 1-pixel target: every material here has that one plane (D.clip), so these are
   *  the very programs the trains are drawn with, and drawing them later builds nothing. Once only. */
  _programs() {
    if (this.progs || this.noWarm) return;
    this.progs = 1;
    const D = this.d, R = D.renderer, [paint, metal, glass, glow] = this.mat.stock0, mats = [this.mat.stock, this.mat.ghost, paint, metal, glass, glow];
    for (const ms of [[this.mat.stock], [this.mat.ghost], [paint, metal, glass], [glow]]) {
      this._soon(() => {
        const k = this._kit();
        for (const m of ms) if (m.clippingPlanes !== D.clip) { m.clippingPlanes = D.clip; m.needsUpdate = true; }   // as _sync does
        R.setRenderTarget(k.rt);
        try { R.render(k.clipScene, D.cam); } finally { R.setRenderTarget(null); }
        k.mesh.material = ms;
        R.compile(k.scene, D.cam, D.scene);                    // D.scene: its lights and fog
      });
    }
    const t0 = performance.now();
    const check = () => {
      const ps = mats.map((m) => R.properties.get(m).currentProgram);
      if (ps.some((p) => p && !p.isReady()) && performance.now() - t0 < 8000) { this._soon(check); return; }
      for (const p of ps) p?.getUniforms();
      this.progs = 2;
    };
    this._soon(check);
  }

  /** Ready a full-detail pool: once the programs are in (_programs), its geometry goes to the GPU, and from then on
   *  it's drawn for a close-up. */
  _prep(p) {
    this._programs();
    this._soon(() => {
      if (this.disposed) return;
      if (this.progs === 1) { this._prep(p); return; }        // still compiling: look again in the next idle period
      this._upload(p);
      p.ready = true;
      this.d.invalidate(false);
    });
  }

  /** Put a pool's geometry on the GPU now, rather than in the frame that first draws it: a render into the 1-pixel
   *  target of meshes with an invisible material uploads their buffers and draws nothing. */
  _upload(p) {
    const R = this.d.renderer, k = this._kit(), ms = Object.values(p.parts).map((P) => new THREE.Mesh(P.geo, k.hidden));
    for (const m of ms) { m.frustumCulled = false; k.up.add(m); }
    const so = R.sortObjects;
    R.sortObjects = false;                                     // (sorting them would work out bounding spheres for nothing)
    R.setRenderTarget(k.rt);
    try { R.render(k.up, this.d.cam); } finally { R.setRenderTarget(null); R.sortObjects = so; for (const m of ms) k.up.remove(m); }
  }

  /** (Re)make a pool's meshes, one per part, sharing the cached geometry's buffers (plus our per-car tint for LOD1);
   *  for LOD1, its x-ray ghost too: the same geometry and instances, one more draw per part. */
  _poolMeshes(p) {
    const cap = p.lod ? this.capT * 10 : 16, dyn = THREE.DynamicDrawUsage;
    for (const part of ['cab', 'middle']) {
      const P = p.parts[part] || (p.parts[part] = { n: 0, nx: 0, L: part === 'cab' ? p.m.cabLength : p.m.middleLength });
      if (P.mesh) { this.group.remove(P.mesh); P.mesh.dispose(); P.geo.dispose(); }
      if (P.ghost) { this.group.remove(P.ghost); P.ghost.dispose(); P.ghost = null; }
      const src = p.m[part].geometry, g = P.geo = new THREE.BufferGeometry();
      g.setIndex(src.index);
      for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
      g.boundingSphere = src.boundingSphere?.clone() ?? null;      // the same positions: not worked out again on its first draw
      for (const gr of src.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
      if (p.lod) { P.tint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(dyn); g.setAttribute('iTint', P.tint); }
      const mesh = P.mesh = new THREE.InstancedMesh(g, p.lod ? this.mat.stock : this.mat.stock0, cap);
      mesh.instanceMatrix.setUsage(dyn);
      mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false; mesh.renderOrder = 7;
      P.n = P.nx = 0;
      this.group.add(mesh);
      if (p.lod) {
        const gh = P.ghost = new THREE.InstancedMesh(g, this.mat.ghost, cap);
        gh.instanceMatrix = mesh.instanceMatrix;                     // the same cars, so the same matrices
        gh.frustumCulled = false; gh.count = 0; gh.visible = false; gh.renderOrder = 5;
        this.group.add(gh);
      }
    }
  }

  /** Which part each car of an n-car train is, and the parts' summed length (m, unscaled). */
  _layout(p, n) {
    let l = p.layouts.get(n);
    if (!l) {
      const cars = S.trainLayout(p.m, n);
      l = { cars, sum: cars.reduce((s, c) => s + p.parts[c.part].L, 0) };
      p.layouts.set(n, l);
    }
    return l;
  }

  /** Car at offset o of this.G (a unit box car) as part `car.part` of pool p: into that part's instances. */
  _modelCar(p, car, o, tr, tg, tb, k) {
    const P = p.parts[car.part], M = this.G.array, A = P.mesh.instanceMatrix.array, j = P.n * 16;
    if (j + 16 > A.length) return;
    // model: +X forward, +Y up, +Z right, metres, origin on the rail. Unit box: x left (× radius), y up, z forward (× length)
    // (kept KEEP_LEFT to the left: e moves it back towards the middle to keep left only by the model's own kl)
    const f = car.flip ? -1 : 1, s = f / P.L, c = p.c, cf = -c * f, d = p.drop, e = KEEP_LEFT - p.kl;
    A[j] = M[o + 8] * s; A[j + 1] = M[o + 9] * s; A[j + 2] = M[o + 10] * s; A[j + 3] = 0;
    A[j + 4] = M[o + 4] * c; A[j + 5] = M[o + 5] * c; A[j + 6] = M[o + 6] * c; A[j + 7] = 0;
    A[j + 8] = M[o] * cf; A[j + 9] = M[o + 1] * cf; A[j + 10] = M[o + 2] * cf; A[j + 11] = 0;
    A[j + 12] = M[o + 12] - M[o + 4] * d - M[o] * e; A[j + 13] = M[o + 13] - M[o + 5] * d - M[o + 1] * e;
    A[j + 14] = M[o + 14] - M[o + 6] * d - M[o + 2] * e; A[j + 15] = 1;
    if (P.tint) { const t = P.tint.array, q = P.n * 4; t[q] = tr; t[q + 1] = tg; t[q + 2] = tb; t[q + 3] = k; }
    P.n++;
  }

  _color(T) {
    const k = T.color || this.d.net.color(T.line);
    let c = this.colors.get(k);
    if (!c) {
      const body = new THREE.Color(k), hsl = {};
      body.getHSL(hsl);
      if (hsl.l < 0.36) body.setHSL(hsl.h, hsl.s, 0.36);               // a black (Northern) train still shows
      c = { body, light: body.clone().lerp(new THREE.Color(0xffffff), 0.45) };
      this.colors.set(k, c);
    }
    return c;
  }

  /** Train size: tube-stock cross-section filling the tunnel, cars long enough to look like cars at any tunnel size.
   *  With a model (pool p): its own car lengths, stretched as every model's are (T.k), and its formation (DLR: two
   *  sections a unit). */
  _dims(T, p) {
    const S = STOCK[T.line], [n, real] = S || STOCK_OTHER;
    T.lay = null;
    if (p) {
      const m = p.m, nc = S ? n * (p.units ? 2 : 1) : (m.info?.cars || n);
      T.k = Math.max(1, (CAR_R * this.r) / CAR_M);
      T.gap = T.k * m.middleLength * (p.units ? 0.02 : 0.05);
      T.lay = this._layout(p, nc); T.n = nc;
      T.len = T.k * T.lay.sum + (nc - 1) * T.gap;
      return;
    }
    const car = Math.max(real, CAR_R * this.r), gap = car * 0.05;
    T.n = n; T.car = car; T.gap = gap; T.len = n * car + (n - 1) * gap;
  }

  // ------------------------------------------------------------ track index
  /** Sampled track of `line` in the current area, with a grid for snapping and which pieces join end to end. */
  _line(line) {
    let L = this.lines.get(line);
    if (L || !this.d.ready || !this.d.grid) return L || null;
    const D = this.d, r = 1.85 * D.tubeScale;
    const polys = [], v = new THREE.Vector3();
    for (const f of D.net.features) {
      if (!f.o.some(([id, , b]) => id === line && (b === null || b === undefined))) continue;     // open today
      if (!f.c.some(([lon, lat]) => D.inArea(lon, lat))) continue;
      // on the tunnel's centre line: lines sharing a feature share one tunnel (Depth3D.update), so their trains run in it
      // (each keeps left, so trains going opposite ways pass side by side)
      for (const run of D.runCache.get(f) || D._runs(f)) {
        const curve = D._curve(D._runPts(run, 0));
        const n = Math.max(2, Math.min(4000, Math.ceil(curve.getLength() / STEP) + 1));
        const P = new Float32Array(n * 3), C = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          curve.getPointAt(i / (n - 1), v);
          P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
          if (i) C[i] = C[i - 1] + Math.hypot(v.x - P[i * 3 - 3], v.y - P[i * 3 - 2], v.z - P[i * 3 - 1]);
        }
        const out = (a, b) => { const x = P[a * 3] - P[b * 3], y = P[a * 3 + 1] - P[b * 3 + 1], z = P[a * 3 + 2] - P[b * 3 + 2], l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
        polys.push({ i: polys.length, P, C, n, L: C[n - 1], e: [out(0, 1), out(n - 1, n - 2)], nb: [null, null] });
      }
    }
    // join pieces end to end (as straight on as possible), so trains and the camera can run from one to the next
    const tol = 12 + 2.5 * r, E = D.E;
    const end = (p, j) => { const o = j ? (p.n - 1) * 3 : 0; return [p.P[o], p.P[o + 1], p.P[o + 2]]; };
    for (const p of polys) for (let j = 0; j < 2; j++) {
      const a = end(p, j), ea = p.e[j];
      let best = null, bd = 0.3;
      for (const q of polys) {
        if (q === p) continue;
        for (let k = 0; k < 2; k++) {
          const b = end(q, k);
          if (Math.hypot(a[0] - b[0], (a[1] - b[1]) / E, a[2] - b[2]) > tol) continue;
          const eb = q.e[k], dot = -(ea[0] * eb[0] + ea[2] * eb[2]) / ((Math.hypot(ea[0], ea[2]) * Math.hypot(eb[0], eb[2])) || 1);
          if (dot > bd) { bd = dot; best = { q, i: q.i, end: k }; }
        }
      }
      p.nb[j] = best;
    }
    const grid = new Map();
    polys.forEach((p, pi) => {
      for (let i = 0; i < p.n - 1; i++) {
        const x0 = Math.floor(Math.min(p.P[i * 3], p.P[i * 3 + 3]) / CELL), x1 = Math.floor(Math.max(p.P[i * 3], p.P[i * 3 + 3]) / CELL);
        const z0 = Math.floor(Math.min(p.P[i * 3 + 2], p.P[i * 3 + 5]) / CELL), z1 = Math.floor(Math.max(p.P[i * 3 + 2], p.P[i * 3 + 5]) / CELL);
        for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
          const key = (cx + 2048) * 4096 + cz + 2048;
          let list = grid.get(key);
          if (!list) grid.set(key, (list = []));
          list.push(pi * 8192 + i);
        }
      }
    });
    L = { polys, grid };
    this.lines.set(line, L);
    return L;
  }

  /** The point [lon, lat] of T's line nearest its position, if that's too far from the track to be drawn there; else
   *  null. (live.js runs a train in a straight line between stations where it can't trace the way.) */
  _toTrack(T) {
    const max = 0.75 * (SNAP_MAX + 2.5 * this.r), m2 = max * max, px = T.lon * KX, pz = T.lat * KY;   // (inside _snap's reach)
    let best = Infinity, bx = 0, bz = 0;
    for (const f of this.d.net.features) {
      if (!f.o.some(([id, , b]) => id === T.line && (b === null || b === undefined))) continue;
      const c = f.c;
      for (let i = 1; i < c.length; i++) {
        const ax = c[i - 1][0] * KX, az = c[i - 1][1] * KY, dx = c[i][0] * KX - ax, dz = c[i][1] * KY - az, l2 = dx * dx + dz * dz;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
        const x = ax + dx * t, z = az + dz * t, d2 = (x - px) ** 2 + (z - pz) ** 2;
        if (d2 <= m2) return null;
        if (d2 < best) { best = d2; bx = x; bz = z; }
      }
    }
    return best < Infinity ? [bx / KX, bz / KY] : null;
  }

  /** Nearest point on `L`'s track to (x, z), staying on train T's current track (or the next one) unless another is clearly nearer. */
  _snap(L, T, x, z) {
    const h = this.hit, cur = T.poly >= 0 ? L.polys[T.poly] : null;
    const n0 = cur?.nb[0]?.i ?? -2, n1 = cur?.nb[1]?.i ?? -2;
    let best = Infinity, bc = -1, bt = 0, pref = Infinity, pc = -1, pt = 0;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let ring = 1; ring <= 2; ring++) {
      if (ring === 2 && best <= CELL * CELL) break;                  // everything within a cell has been seen
      for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
        if (ring === 2 && Math.abs(i) < 2 && Math.abs(j) < 2) continue;
        const list = L.grid.get((cx + i + 2048) * 4096 + cz + j + 2048);
        if (!list) continue;
        for (const code of list) {
          const pi = Math.floor(code / 8192), s = code - pi * 8192, P = L.polys[pi].P;
          const ax = P[s * 3], az = P[s * 3 + 2], dx = P[s * 3 + 3] - ax, dz = P[s * 3 + 5] - az;
          const l2 = dx * dx + dz * dz;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
          const ex = ax + dx * t - x, ez = az + dz * t - z, d2 = ex * ex + ez * ez;
          if (d2 < best) { best = d2; bc = code; bt = t; }
          if (cur && (pi === T.poly || pi === n0 || pi === n1) && d2 < pref) { pref = d2; pc = code; pt = t; }
        }
      }
    }
    const max = SNAP_MAX + 2.5 * this.r;                          // (a margin for the tunnel's size)
    if (bc < 0 || best > max * max) return false;
    if (pc >= 0 && Math.sqrt(pref) < Math.sqrt(best) + HYST) { bc = pc; bt = pt; }
    const pi = Math.floor(bc / 8192), s = bc - pi * 8192, p = L.polys[pi], P = p.P;
    h.poly = pi; h.s = p.C[s] + (p.C[s + 1] - p.C[s]) * bt;
    h.x = P[s * 3] + (P[s * 3 + 3] - P[s * 3]) * bt; h.y = P[s * 3 + 1] + (P[s * 3 + 4] - P[s * 3 + 1]) * bt; h.z = P[s * 3 + 2] + (P[s * 3 + 5] - P[s * 3 + 2]) * bt;
    const tx = P[s * 3 + 3] - P[s * 3], tz = P[s * 3 + 5] - P[s * 3 + 2], tl = Math.hypot(tx, tz) || 1;
    h.tx = tx / tl; h.tz = tz / tl;
    return true;
  }

  /** Move cursor c (track piece p, distance s along it, direction dir) on by `dist`, onto joined pieces as needed.
   *  Off a loose end it carries straight on (c.ex), unless `clamp`, when it stops there. True if it reached a loose end. */
  _advance(c, dist, clamp) {
    if (c.ex > 0) { c.ex += dist; return true; }
    let p = c.p, s = c.s + c.dir * dist, dir = c.dir, loose = false;
    for (let hop = 0; hop < 12 && (s < 0 || s > p.L); hop++) {
      const j = s > p.L ? 1 : 0, over = j ? s - p.L : -s, nb = p.nb[j];
      if (!nb) { s = j ? p.L : 0; if (!clamp) c.ex = over; loose = true; break; }
      p = nb.q;
      if (nb.end === 0) { s = over; dir = 1; } else { s = p.L - over; dir = -1; }
    }
    c.p = p; c.s = Math.max(0, Math.min(p.L, s)); c.dir = dir;
    return loose;
  }

  _point(c, out) {
    const p = c.p, C = p.C, P = p.P, s = c.s;
    let lo = 0, hi = p.n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (C[m] <= s) lo = m; else hi = m; }
    const t = C[hi] > C[lo] ? (s - C[lo]) / (C[hi] - C[lo]) : 0;
    out.set(P[lo * 3] + (P[hi * 3] - P[lo * 3]) * t, P[lo * 3 + 1] + (P[hi * 3 + 1] - P[lo * 3 + 1]) * t, P[lo * 3 + 2] + (P[hi * 3 + 2] - P[lo * 3 + 2]) * t);
    if (c.ex > 0) { const e = p.e[s <= 0 ? 0 : 1]; out.x += e[0] * c.ex; out.y += e[1] * c.ex; out.z += e[2] * c.ex; }
    return out;
  }

  _copy(to, from, flip) { to.p = from.p; to.s = from.s; to.dir = flip ? -from.dir : from.dir; to.ex = 0; return to; }

  // ------------------------------------------------------------ data in
  set(list) {
    const stamp = ++this.stamp, now = performance.now();
    this.setAt = now;                                   // Depth3D keeps drawing while positions keep coming
    for (const it of list) {
      if (!it || it.key == null || !it.ll || !Number.isFinite(+it.ll[0]) || !Number.isFinite(+it.ll[1])) continue;
      let T = this.trains.get(it.key);
      if (!T) {
        T = { key: it.key, placed: false, visible: false, poly: -1, cx: 0, cz: 0, mx: 0, mz: 0, fx: 0, fz: 0, hx: 0, hz: 0, hasH: false, dep: null,
          head: { p: null, s: 0, dir: 1, ex: 0 }, front: new THREE.Vector3(), back: new THREE.Vector3(), mid: new THREE.Vector3() };
        this.trains.set(it.key, T);
      }
      T.stamp = stamp; T.seen = now;
      if (T.line !== it.line) { T.line = it.line; T.poly = -1; T.placed = false; }
      T.lon = +it.ll[0]; T.lat = +it.ll[1]; T.label = it.label; T.color = it.color; T.followable = it.followable !== false;
      T.op = it.opacity == null || !Number.isFinite(+it.opacity) ? 1 : Math.max(0, Math.min(1, +it.opacity));    // fading in, or stale
      T.hasH = Number.isFinite(it.heading);
      if (T.hasH) { T.hx = Math.sin(it.heading * DEG); T.hz = -Math.cos(it.heading * DEG); }
    }
    // trains that have left the feed go, except that a followed one gets a few seconds' grace
    for (const [k, T] of this.trains) if (T.stamp !== stamp && !(k === this.followKey && list.length && now - T.seen < GRACE)) this.trains.delete(k);
    if (this.followKey != null && !this.trains.has(this.followKey) && !list.length) this._end('gone');
    if (this.trains.size > this.capT) { let c = this.capT; while (c < this.trains.size) c *= 2; this._alloc(c); }
  }

  // ------------------------------------------------------------ every frame
  _sync() {
    const D = this.d;
    if (D.shownE !== this.E) {                               // vertical stretch changed: so did the camera's height
      const k = D.shownE / this.E, c = this.chase;
      this.E = D.shownE; c.pos.y *= k; c.vel.y *= k; c.look.y *= k; c.lvel.y *= k;
    }
    // as shown: while the slider's dragged, ahead of the tunnels built (the world is stretched by sy on the GPU meanwhile)
    this.r = 1.85 * D.shownTubeScale; this.sy = D.world.scale.y;
    this.cutOn = D.cut.on;
    // the plane always clips (with no cut it keeps everything): set once, so the shaders never need rebuilding
    for (const m of [this.mat.body, this.mat.win, this.mat.lamp, this.mat.xray, this.mat.xwin, this.mat.ghost, this.mat.stock, ...this.mat.stock0]) {
      if (m && m.clippingPlanes !== D.clip) { m.clippingPlanes = D.clip; m.needsUpdate = true; }
    }
    if (!D.ready || !D.grid) return;                         // keep the old track while a new area is built
    if (this.lon0 !== D.lon0 || this.lat0 !== D.lat0) {
      this.lon0 = D.lon0; this.lat0 = D.lat0; this.lines.clear();
      for (const T of this.trains.values()) T.placed = false;
    }
    this.bbox = D.bbox;
    if (this.ver !== D.trackVer) { this.ver = D.trackVer; this.lines.clear(); }
  }

  frame() {
    const D = this.d, now = performance.now();
    const dt = this.last != null ? Math.min(0.1, Math.max(0, (now - this.last) / 1000)) : 0;
    this.last = now;
    this._sync();
    if (this.lon0 === null) return;
    this.a = dt > 0 ? 1 - Math.exp(-dt / LAG) : 1;
    this.nc = 0; this.nt = 0; this.nb = 0; this.nbt = 0;            // cars, trains; box cars, box trains
    for (const p of this.poolList) for (const k in p.parts) p.parts[k].n = 0;
    const fol = this.followKey != null ? this.trains.get(this.followKey) : null;
    // close behind the followed train (as of the last frame), it's drawn in full detail
    const v = this.camL.copy(D.cam.position).sub(D.world.position); v.y /= this.sy;      // the camera, in track space
    this.near = !!fol && this.chase.on && fol.visible && v.distanceTo(fol.back) < LOD0_NEAR * this.r;
    this.pxm = D.renderer.domElement.height / D.renderer.getPixelRatio() / (2 * Math.tan((D.cam.fov * DEG) / 2));   // CSS px per m at 1 m
    for (const T of this.trains.values()) if (T !== fol) this._place(T);
    // the followed train goes last, without the x-ray pass: its tunnel is glass, and its cars would show through each other
    // (the ghosts draw only the instances before it)
    const nbx = this.nb;
    for (const p of this.poolList) for (const k in p.parts) p.parts[k].nx = p.parts[k].n;
    if (fol) this._place(fol);
    const nt = this.nt, nb = this.nb, hg = this.halo.geometry;
    this.body.count = this.win.count = nb; this.body.visible = this.win.visible = nb > 0;
    this.xray.count = this.xwin.count = nbx; this.xray.visible = this.xwin.visible = nbx > 0;
    this.lamps.count = this.nbt * 2; this.lamps.visible = nb > 0;
    if (nb) { upd(this.body.instanceMatrix, nb); upd(this.body.instanceColor, nb); upd(this.lamps.instanceMatrix, this.nbt * 2); }
    if (nbx) upd(this.xray.instanceColor, nbx);
    for (const p of this.poolList) for (const k in p.parts) {
      const P = p.parts[k], m = P.mesh;
      m.count = P.n; m.visible = P.n > 0;
      if (P.n) { upd(m.instanceMatrix, P.n); if (P.tint) upd(P.tint, P.n); }
      if (P.ghost) { P.ghost.count = P.nx; P.ghost.visible = P.nx > 0; }
    }
    for (const k of ['position', 'tint', 'size', 'alpha']) hg.attributes[k].needsUpdate = true;
    hg.setDrawRange(0, nt);
    const u = this.mat.halo.uniforms;
    u.pr.value = D.renderer.getPixelRatio();
    u.scale.value = D.renderer.domElement.height / (2 * Math.tan((D.cam.fov * DEG) / 2));
    u.px.value = this.coarse.matches ? 16 : 14;
    if (this.followKey != null) this._chase(dt, now);
    this._idleNext();                                         // warm-up steps left over from while the view was closed
    this.ms = this.ms * 0.95 + (performance.now() - now) * 0.05;
  }

  /** Put train T on its track and write its cars, lamps and marker into the pools (at this.nc / this.nt). */
  _place(T) {
    const D = this.d, r = this.r, a = this.a, b = this.bbox, wp = D.world.position, F = this.v1, B = this.v2;
    const M = this.G.array, XC = this.xray.instanceColor.array;
    const BM = this.body.instanceMatrix.array, BC = this.body.instanceColor.array, LM = this.lamps.instanceMatrix.array;
    const hg = this.halo.geometry, HP = hg.attributes.position.array, HT = hg.attributes.tint.array, HS = hg.attributes.size.array, HA = hg.attributes.alpha.array;
    let nc = this.nc;
    const nt = this.nt;
    T.visible = false;
    // where it's drawn: where the feed has it, except that the followed train keeps to its line's track (else
    // it would drop out of sight, and following would give up)
    const near = T.key === this.followKey ? this._toTrack(T) : null;
    const lon = (T.plon = near ? near[0] : T.lon), lat = (T.plat = near ? near[1] : T.lat);
    if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) return;                // outside the 3D area
    const L = this._line(T.line);
    if (!L || !L.polys.length) return;
    // ease towards the latest position
    const gx = (lon - this.lon0) * KX, gz = -(lat - this.lat0) * KY;
    if (!T.placed || Math.abs(gx - T.cx) + Math.abs(gz - T.cz) > JUMP) {
      T.cx = gx; T.cz = gz; T.mx = T.mz = 0; T.poly = -1; T.placed = true;
    } else {
      const dx = (gx - T.cx) * a, dz = (gz - T.cz) * a;
      T.cx += dx; T.cz += dz; T.mx = T.mx * 0.9 + dx; T.mz = T.mz * 0.9 + dz;
    }
    if (!this._snap(L, T, T.cx, T.cz)) {
      // easing from one stretch to another cuts across country: the followed train goes straight there
      if (T.key !== this.followKey) return;
      T.cx = gx; T.cz = gz; T.poly = -1;
      if (!this._snap(L, T, gx, gz)) return;
    }
    const h = this.hit;
    T.poly = h.poly;
    // which way it's going along the track: the way it's moving, else its heading, else as before
    let dot = Math.hypot(T.mx, T.mz) > 0.3 ? h.tx * T.mx + h.tz * T.mz : 0;
    if (!dot && T.hasH) { const d2 = h.tx * T.hx + h.tz * T.hz; if (Math.abs(d2) > 0.25) dot = d2; }
    if (!dot) dot = h.tx * T.fx + h.tz * T.fz;
    const sg = dot < 0 ? -1 : 1;
    T.fx = h.tx * sg; T.fz = h.tz * sg;
    T.mid.set(h.x, h.y, h.z);
    if (D.ready) T.dep = D.groundAt(h.x, h.z) - h.y / D.E;
    // the feed gives the middle of the train; its front is half a train on (but not past the end of the line)
    const pool = this._pool(T);
    this._dims(T, pool);
    if (nc + T.n > this.capT * 10) return;
    const head = T.head; head.p = L.polys[h.poly]; head.s = h.s; head.dir = sg; head.ex = 0;
    T.atEnd = this._advance(head, T.len / 2, true);         // a terminus, or where the track leaves the area
    const c = this._copy(this.c1, head, true);
    const col = this._color(T);
    // fading in, or stale (live.js `opacity`): paler and slimmer, as cheap as a fade gets with opaque cars
    const op = T.op ?? 1, k = 1 - op, rs = r * (0.55 + 0.45 * op);
    let cr = col.body.r + (col.light.r - col.body.r) * k, cg = col.body.g + (col.light.g - col.body.g) * k, cb = col.body.b + (col.light.b - col.body.b) * k;
    // a model train: its cars go to its model's meshes (in full detail if it's followed, close up, and that's in);
    // so far off that a car is a few pixels long, box cars in its livery's colour do (a tenth of the triangles)
    const lay = T.lay?.cars, fol = T.key === this.followKey;
    const p0 = lay && this.near && fol ? this._get(this.lod0, T.model, 0) : null, pm = p0 || pool;
    const model = !!lay && (fol || (T.len / T.n) * this.pxm > LOD_PX * this.camL.distanceTo(T.mid));
    if (lay && !model) {
      const A = pool.avg, f = 0.55 * k;
      cr = A[0] + (1 - A[0]) * f; cg = A[1] + (1 - A[1]) * f; cb = A[2] + (1 - A[2]) * f;
    }
    T.stock = pool ? pool.m.info?.name : null;
    T.c0 = nc;                                              // its cars' instances (pick() tests each one)
    let nb = this.nb;
    const lt = this.nbt * 32;
    // seen through its tunnel (box cars: model trains' ghosts work it out from iTint): pale, fading into the line's colour
    const xr = col.light.r + (col.body.r - col.light.r) * k, xg = col.light.g + (col.body.g - col.light.g) * k, xb = col.light.b + (col.body.b - col.light.b) * k;
    for (let i = 0; i < T.n; i++) {
      this._point(c, F); this._advance(c, lay ? T.k * pm.parts[lay[i].part].L : T.car); this._point(c, B);
      if (i < T.n - 1) this._advance(c, T.gap);
      if (i === 0) T.front.copy(F);
      if (i === T.n - 1) T.back.copy(B);
      const o = nc * 16;
      this._carMatrix(M, o, F, B, rs);
      nc++;
      if (model) { this._modelCar(pm, lay[i], o, col.body.r, col.body.g, col.body.b, k); continue; }
      const j = nb * 16;
      for (let q = 0; q < 16; q++) BM[j + q] = M[o + q];
      BC[nb * 3] = cr; BC[nb * 3 + 1] = cg; BC[nb * 3 + 2] = cb;
      XC[nb * 3] = xr; XC[nb * 3 + 1] = xg; XC[nb * 3 + 2] = xb;
      if (i === 0) for (let q = 0; q < 16; q++) LM[lt + q] = M[o + q];          // head lamps on the front car
      if (i === T.n - 1) for (let q = 0; q < 16; q++) LM[lt + 16 + q] = (q < 3 || (q >= 8 && q < 11)) ? -M[o + q] : M[o + q]; // tail lamps: the last car turned round
      nb++;
    }
    if (!model) { this.nb = nb; this.nbt++; }
    // its marker, for finding it from afar (none on the one being followed, nor in the half cut away)
    let alpha = T.key === this.followKey ? 0 : 1;
    if (this.cutOn && D.clipPlane.distanceToPoint(this.v3.copy(T.mid).add(wp)) < 0) alpha = 0;
    HP[nt * 3] = T.mid.x; HP[nt * 3 + 1] = T.mid.y; HP[nt * 3 + 2] = T.mid.z;
    HT[nt * 3] = col.body.r; HT[nt * 3 + 1] = col.body.g; HT[nt * 3 + 2] = col.body.b;
    HS[nt] = T.len; HA[nt] = alpha * (0.3 + 0.7 * op);
    T.visible = true;
    this.nc = nc; this.nt = nt + 1;
  }

  /** Matrix for one car from its front F to its back B: unit car scaled to the tunnel radius and the car's length. */
  _carMatrix(m, o, F, B, r) {
    let zx = F.x - B.x, zy = F.y - B.y, zz = F.z - B.z;
    const len = Math.hypot(zx, zy, zz) || 1; zx /= len; zy /= len; zz /= len;
    let xx = zz, xz = -zx; const xl = Math.hypot(xx, xz) || 1; xx /= xl; xz /= xl;     // x = up × z: the train's left
    const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;                          // y = z × x
    const lat = KEEP_LEFT * r;
    m[o] = xx * r; m[o + 1] = 0; m[o + 2] = xz * r; m[o + 3] = 0;
    m[o + 4] = yx * r; m[o + 5] = yy * r; m[o + 6] = yz * r; m[o + 7] = 0;
    m[o + 8] = zx * len; m[o + 9] = zy * len; m[o + 10] = zz * len; m[o + 11] = 0;
    m[o + 12] = (F.x + B.x) / 2 + xx * lat; m[o + 13] = (F.y + B.y) / 2; m[o + 14] = (F.z + B.z) / 2 + xz * lat; m[o + 15] = 1;
  }

  // ------------------------------------------------------------ following
  follow(key) {
    if (key == null) { this._end(null); return; }
    if (key === this.followKey) return;
    const D = this.d;
    if (this.followKey == null) { this.chase.on = false; this.zoomWas = D.controls.enableZoom; this.movedFrom = null; }
    this.followKey = key; this.followT0 = performance.now(); this.zoom = 1;
    this._hideTip();                                                  // the view is about to fly off from under it
    D.controls.enableZoom = false;                                   // the wheel moves the chase camera in and out instead
    D._applyGround();
    const T = this.trains.get(key);
    if (T) {
      T.lostAt = undefined; T.retried = false;                       // left over from following it before
      D._glass(T.line);
      if (D.ready && (!this._inside(T, 0) || D.Wm > 12000)) this._recentre(T, true);
    }
    // its full-detail model, if the warm-up hasn't readied it yet: from now, while the camera swoops in (see _prep)
    if (T?.model && this.stockOk && !this.boxOnly && !this.noWarm) this._get(this.lod0, T.model, 0);
  }

  stop(reason) { this._end(reason); }

  _end(reason) {
    const key = this.followKey, D = this.d;
    if (key == null) return;
    this.followKey = null; this.chase.on = false;
    D.controls.enableZoom = this.zoomWas ?? true;
    D._glass(null); D._applyGround();
    if (this.hud) this.hud.hidden = true;
    if (reason) D.onFollowEnd?.(key, reason);
  }

  _inside(T, margin) {
    const b = this.d.bbox; if (!b) return false;
    const mx = margin / KX, my = margin / KY, lon = T.plon ?? T.lon, lat = T.plat ?? T.lat;
    return lon > b[0] + mx && lon < b[2] - mx && lat > b[1] + my && lat < b[3] - my;
  }

  /** Move the 3D area along so the followed train stays well inside it (the view stays put meanwhile). */
  _recentre(T, force) {
    const D = this.d;
    if (this.moving || !D.ready || !D.bbox) return;
    if (!force && this._inside(T, 0.18 * Math.min(D.Wm, D.Hm))) return;
    const W = Math.min(8000, Math.max(5000, D.Wm)) / KX, H = Math.min(5600, Math.max(3500, D.Hm)) / KY;
    const at = [T.plon ?? T.lon, T.plat ?? T.lat];                                // where it's drawn
    const lon = at[0] + T.fx * 0.22 * W, lat = at[1] - T.fz * 0.22 * H;           // a little ahead of the train
    this.moving = true; this.movedFrom = at;
    D.setArea([lon - W / 2, lat - H / 2, lon + W / 2, lat + H / 2], { keepView: true })
      .catch((e) => { console.error(e); D._keepLoad = false; this._end('lost'); })
      .finally(() => { this.moving = false; });
  }

  /** setArea({ keepView }) moved the origin by d: the chase camera moves with it. */
  shift(d) { this.chase.pos.add(d); this.chase.look.add(d); }

  /** The new area is built and the world is back at the origin: positions eased so far are moved over too (or dropped). */
  rebase(dx, dz, keep) {
    for (const T of this.trains.values()) { if (keep) { T.cx += dx; T.cz += dz; } else T.placed = false; T.poly = -1; }
    this.lines.clear();
    this.lon0 = this.d.lon0; this.lat0 = this.d.lat0; this.bbox = this.d.bbox;
  }

  _chase(dt, now) {
    const D = this.d, c = this.chase, T = this.trains.get(this.followKey);
    if (!T) { if (now - this.followT0 > GRACE) this._end('gone'); return; }       // not (yet) in the feed
    if (T.stamp !== this.stamp && now - T.seen > GRACE) { this._end('gone'); return; }
    if (D._glassLine !== T.line) D._glass(T.line);
    if (!T.visible) {
      // not drawn: outside the area, or off the track drawn here; move the area to it (once), then give up
      if (!this.moving && D.ready) {
        if (!this._inside(T, 0) || !T.retried) { T.retried = true; this._recentre(T, true); }
        else if (now - (T.lostAt ??= now) > 4000) { this._end('lost'); return; }
      }
      this._hud(T, now, this.moving ? 'Moving the 3D view along to the train…' : 'Looking for the train…');
      return;
    }
    T.lostAt = undefined; T.retried = false;
    // near the edge, or the track drawn ahead runs out (tunnels stop at the last point of the data inside the area):
    // move the area on. A terminus also looks like that, so only if the train has gone a way since the last move.
    const m = this.movedFrom;
    if (T.atEnd && (!m || Math.hypot((T.plon - m[0]) * KX, (T.plat - m[1]) * KY) > 1500)) this._recentre(T, true);
    else this._recentre(T, false);
    const r = this.r, wp = D.world.position, G = this.v1, K = this.v2;
    const narrow = Math.max(1, Math.sqrt(1.2 / (D.cam.aspect || 1.6)));          // a phone held upright sees less to the sides
    const back = (0.12 * T.len + 2.5 * r) * this.zoom * narrow, up = 1.8 * r + 0.12 * back;
    // camera: on the track behind the last car, a little above the tunnel; looking along the track ahead of the train
    const c1 = this._copy(this.c1, T.head, true);
    this._advance(c1, T.len + back, false); this._point(c1, G); G.y = G.y * this.sy + up; G.add(wp);
    const c2 = this._copy(this.c2, T.head, false);
    this._advance(c2, 0.4 * T.len + 4 * r, true); this._point(c2, K); K.y = K.y * this.sy + 0.25 * r; K.add(wp);
    if (!c.on) { c.on = true; c.t0 = now; c.pos.copy(D.cam.position); c.look.copy(D.controls.target); c.vel.set(0, 0, 0); c.lvel.set(0, 0, 0); }
    const k = Math.min(1, (now - c.t0) / 2500), e = k * k * (3 - 2 * k);        // swoop in slowly, then ride closely
    damp(c.pos, c.vel, G, 1.2 + (0.45 - 1.2) * e, dt);
    damp(c.look, c.lvel, K, 0.9 + (0.25 - 0.9) * e, dt);
    D.cam.position.copy(c.pos); D.controls.target.copy(c.look); D.cam.lookAt(c.look);
    this._hud(T, now);
  }

  _hud(T, now, msg) {
    if (now - (this.hudT || 0) < 200 && !msg) return;
    this.hudT = now;
    if (!this.hud) {
      const h = this.hud = document.createElement('div');
      h.className = 'hint chase-hint'; h.setAttribute('aria-live', 'polite');
      h.style.cssText = 'bottom:calc(var(--tl-h, 120px) + 74px);max-width:calc(100% - 48px);box-sizing:border-box;white-space:normal;border-radius:18px;display:flex;align-items:center;gap:8px;';
      (this.d.el.parentElement || this.d.el).appendChild(h);
    }
    const name = this.d.net.lineName(T.line, this.d.state?.year ?? 2026);
    const where = T.dep == null ? '' : T.dep > 2 ? ` · ${Math.round(T.dep)} m below the street` : ' · at street level';
    const html = `<i style="flex:none;width:10px;height:10px;border-radius:50%;background:${esc(T.color || this.d.net.color(T.line))}"></i>`
      + `<span>${msg ? esc(msg) : `Following <b>${esc(T.label || name)}</b>${T.stock ? ' · ' + esc(T.stock) : ''}${where}`} <span style="opacity:.65">· drag to look around</span></span>`;
    if (this.hudHTML !== html) { this.hud.innerHTML = html; this.hudHTML = html; }
    this.hud.hidden = false;
  }

  // ------------------------------------------------------------ input
  /** The train under a screen point (generous, since trains are small from afar), or null. */
  pick(clientX, clientY, coarse) {
    const D = this.d, rc = D._canvasRect();               // kept between resizes: no forced layout on every move
    const px = clientX - rc.left, py = clientY - rc.top, W = rc.width, H = rc.height;
    const wp = D.world.position, cam = D.cam, cp = cam.position, fwd = cam.getWorldDirection(this.v3);
    const f = H / (2 * Math.tan((cam.fov * DEG) / 2)), tol = coarse ? 22 : 12, M = this.G.array;
    const a = this.v1, b = this.v2;
    let best = null, bd = Infinity;
    for (const T of this.trains.values()) {
      if (!T.visible) continue;
      // car by car, as drawn: on a curve a train bends well away from the line between its two ends
      for (let k = T.c0; k < T.c0 + T.n; k++) {
        const o = k * 16, sy = this.sy ?? 1, hx = M[o + 8] / 2, hy = (M[o + 9] / 2) * sy, hz = M[o + 10] / 2;
        const cx = M[o + 12] + wp.x, cy = M[o + 13] * sy + wp.y, cz = M[o + 14] + wp.z;
        a.set(cx + hx, cy + hy, cz + hz); b.set(cx - hx, cy - hy, cz - hz);
        if (this.cutOn && D.clipPlane.distanceToPoint(a) < 0 && D.clipPlane.distanceToPoint(b) < 0) continue;
        const za = (a.x - cp.x) * fwd.x + (a.y - cp.y) * fwd.y + (a.z - cp.z) * fwd.z;
        const zb = (b.x - cp.x) * fwd.x + (b.y - cp.y) * fwd.y + (b.z - cp.z) * fwd.z;
        if (za < 1 && zb < 1) continue;                                  // behind the camera
        if (za < 1) a.lerp(b, (1 - za) / (zb - za));                     // only the part in front of it
        else if (zb < 1) b.lerp(a, (1 - zb) / (za - zb));
        a.project(cam); b.project(cam);
        const ax = ((a.x + 1) / 2) * W, ay = ((1 - a.y) / 2) * H, bx = ((b.x + 1) / 2) * W, by = ((1 - b.y) / 2) * H;
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
        const d = Math.hypot(ax + dx * t - px, ay + dy * t - py);
        const half = (0.7 * this.r * f) / Math.max(za, zb, 1);
        if (d < tol + half && d < bd) { bd = d; best = T; }
      }
    }
    return best;
  }

  /** Hide the hover tooltip (shared with the rest of the app): it would go stale where it is. */
  _hideTip() { const t = document.getElementById('tooltip'); if (t) t.hidden = true; }

  tip(T, pointer) {
    const D = this.d, name = D.net.lineName(T.line, D.state?.year ?? 2026);
    const where = T.dep == null ? '' : T.dep > 2 ? `about ${Math.round(T.dep)} m below the street` : 'at street level';
    const press = (pointer ? pointer !== 'mouse' : this.coarse.matches) ? 'Tap' : 'Click';
    // with live.js listening (onTrainPick) a press only picks the train: following is a button on its card
    const act = T.key === this.followKey ? 'Following this train'
      : D.onTrainPick ? `${press} for details` : T.followable ? `${press} to follow` : '';
    return `<b>${esc(T.label || name)}</b><div class="lv"><i style="background:${esc(T.color || D.net.color(T.line))}"></i>${esc(name)}${T.stock ? ' · ' + esc(T.stock) : ''}${where ? ' · ' + where : ''}</div>`
      + (act ? `<div style="opacity:.7;margin-top:3px">${act}</div>` : '');
  }

  _input() {
    const D = this.d, el = D.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, moved: false }; });
    el.addEventListener('pointermove', (e) => {
      if (!down || e.pointerId !== down.id || down.moved) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down.moved = true; if (this.followKey != null) this._end('user'); }
    });
    el.addEventListener('pointerup', (e) => {
      const d = down; down = null;
      if (!d || e.pointerId !== d.id || d.moved || performance.now() - d.t > 1000) return;
      const T = this.pick(e.clientX, e.clientY, e.pointerType !== 'mouse');
      if (!T) return;
      this._hideTip();
      if (D.onTrainPick) D.onTrainPick(T.key); else D.follow(T.key);
    });
    el.addEventListener('pointercancel', () => { down = null; });
    el.addEventListener('wheel', (e) => {
      if (this.followKey == null) return;
      this.zoom = Math.max(0.3, Math.min(4, this.zoom * Math.exp(e.deltaY * 0.0015)));
    }, { passive: true });
  }

  dispose() {
    this.disposed = true; this.idleQ = [];
    if (this.kit) { const k = this.kit; k.rt.dispose(); k.geo.dispose(); k.clip.material.dispose(); k.hidden.dispose(); k.mesh.dispose(); }
    for (const m of [this.body, this.win, this.xray, this.xwin, this.lamps]) m.dispose();
    this.halo.geometry.dispose();
    for (const p of this.poolList) { for (const k in p.parts) { p.parts[k].mesh.dispose(); p.parts[k].ghost?.dispose(); p.parts[k].geo.dispose(); } S.releaseStockModel(p.m); }
    this.poolList = []; this.pools.clear(); this.lod0.clear();
    Object.values(this.geo).forEach((g) => g.dispose()); Object.values(this.mat).flat().forEach((m) => m?.dispose());
    this.d.world.remove(this.group); this.hud?.remove();
  }
}
