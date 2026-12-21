// Shared helpers for the cab ride's track and tunnel builders (js/cab/track.js, js/cab/tunnel.js): merging a
// chunk's geometry into one, instancing with the `light` attribute, procedural canvas textures, a steady hash.

/** A steady pseudo-random number 0…1 for an integer (or any number). */
export function hash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Join BufferGeometries (indexed or not) into one, keeping the attributes all of them have. Disposes the parts. */
export function merge(T, geos) {
  geos = geos.filter(Boolean);
  if (!geos.length) return null;
  if (geos.length === 1) return geos[0];
  const names = Object.keys(geos[0].attributes).filter((n) => geos.every((g) => g.attributes[n]));
  let nv = 0, ni = 0;
  for (const g of geos) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const out = new T.BufferGeometry();
  for (const n of names) {
    const sz = geos[0].attributes[n].itemSize, a = new Float32Array(nv * sz);
    let o = 0;
    for (const g of geos) { a.set(g.attributes[n].array, o); o += g.attributes[n].count * sz; }
    out.setAttribute(n, new T.BufferAttribute(a, sz));
  }
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let o = 0, base = 0;
  for (const g of geos) {
    if (g.index) { const s = g.index.array; for (let i = 0; i < s.length; i++) idx[o++] = s[i] + base; }
    else for (let i = 0; i < g.attributes.position.count; i++) idx[o++] = i + base;
    base += g.attributes.position.count;
  }
  out.setIndex(new T.BufferAttribute(idx, 1));
  for (const g of geos) g.dispose();
  return out;
}

/** Give a (non-indexed or indexed) geometry a `light` attribute: one [day, lamps] for every vertex. */
export function lightAll(T, g, L) {
  const n = g.attributes.position.count, a = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { a[i * 2] = L[0]; a[i * 2 + 1] = L[1]; }
  g.setAttribute('light', new T.BufferAttribute(a, 2));
  return g;
}

/** Light at s, cached by the metre (lightAt walks the stations). */
export function lightCache(w) {
  const m = new Map();
  return (s) => {
    const k = Math.round(s);
    let L = m.get(k);
    if (!L) m.set(k, (L = w.lightAt(k)));
    return L;
  };
}

/** An InstancedMesh of `base` (a shared geometry, left alone) with the given matrices (Matrix4[] or a flat
 *  Float32Array of 16 each) and, if `lights` (Float32Array of 2 each) is given, a per-instance `light` attribute.
 *  Each mesh gets its own light-carrying clone of the (small) base geometry, which the world disposes. */
export function instanced(T, base, mat, mats, lights, colors) {
  const n = mats.length / (mats instanceof Float32Array ? 16 : 1);
  if (!n) return null;
  const g = base.clone();
  g.userData = {};
  if (lights) g.setAttribute('light', new T.InstancedBufferAttribute(lights, 2));
  const m = new T.InstancedMesh(g, mat, n);
  if (mats instanceof Float32Array) m.instanceMatrix.array.set(mats);
  else for (let i = 0; i < n; i++) m.setMatrixAt(i, mats[i]);
  m.instanceMatrix.needsUpdate = true;
  if (colors) m.instanceColor = new T.InstancedBufferAttribute(colors, 3);
  m.computeBoundingSphere();
  return m;
}

/** The world disposes a dropped chunk's geometries, but an InstancedMesh's own buffers (instanceMatrix,
 *  instanceColor) go only with mesh.dispose(): keep each chunk's group here and dispose its instanced meshes once
 *  the world has let go of it. */
export class Reaper {
  constructor() { this.live = []; this.n = 0; }
  keep(g) {
    if (!g) return g;
    const ms = [];
    g.traverse((o) => { if (o.isInstancedMesh) ms.push(o); });
    if (ms.length) this.live.push({ g, ms });
    return g;
  }
  tick() {
    if (++this.n % 30) return;
    this.live = this.live.filter((e) => {
      if (e.g.parent && e.g.parent.parent) return true;
      for (const m of e.ms) m.dispose();
      return false;
    });
  }
  dispose() { for (const e of this.live) for (const m of e.ms) m.dispose(); this.live = []; }
}

/** A canvas texture `w`×`h` drawn by draw(ctx, w, h), repeating. */
export function canvasTex(T, w, h, draw, { srgb = true, aniso = 8 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  draw(x, w, h);
  const t = new T.CanvasTexture(c);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  if (srgb) t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = T.LinearMipmapLinearFilter;
  return t;
}

/** A seeded random-number generator (0…1). */
export function rng(seed = 1) {
  let a = seed >>> 0 || 1;
  return () => { a ^= a << 13; a ^= a >>> 17; a ^= a << 5; return ((a >>> 0) % 100000) / 100000; };
}

/** Speckle a canvas with noise: n dots of size up to sz, colours from rgba(…) made by col(r). */
export function speckle(x, w, h, n, sz, col, r) {
  for (let i = 0; i < n; i++) {
    x.fillStyle = col(r);
    const s = 1 + r() * sz;
    x.fillRect(r() * w, r() * h, s, s);
  }
}

/** A soft round glow (white, alpha falling off), for sprites and wall-light pools. */
export function glowTex(T) {
  return canvasTex(T, 64, 64, (x, w, h) => {
    const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.14)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  }, { srgb: false, aniso: 1 });
}

/** Spans of [a, b] left once the station spans to leave out ([S.s0 − 3, S.s1 + 3] for underground ones) are cut. */
export function cutStations(w, a, b, pad = 3) {
  let out = [[a, b]];
  for (const S of w.stations) {
    if (!S || (S.kind !== 'deep' && S.kind !== 'sub')) continue;
    const c0 = S.s0 - pad, c1 = S.s1 + pad;
    if (c1 <= a || c0 >= b) continue;
    const next = [];
    for (const [x, y] of out) {
      if (c1 <= x || c0 >= y) { next.push([x, y]); continue; }
      if (c0 > x) next.push([x, c0]);
      if (c1 < y) next.push([c1, y]);
    }
    out = next;
  }
  return out.filter(([x, y]) => y - x > 0.05);
}

/** Append a placement matrix (column-major) at the frame o (world.frame), lat, h, scaled (x along, y up, z across). */
export function pushMatrix(arr, o, lat, h, sx = 1, sy = 1, sz = 1) {
  const f = o.f, u = o.u, l = o.l, p = o.p;
  arr.push(f.x * sx, f.y * sx, f.z * sx, 0, u.x * sy, u.y * sy, u.z * sy, 0, -l.x * sz, -l.y * sz, -l.z * sz, 0,
    p.x + l.x * lat + u.x * h, p.y + l.y * lat + u.y * h, p.z + l.z * lat + u.z * h, 1);
}

/** A cheap world.frame for many points along [a, b]: real frames every `step` m, linear between them (good to a few
 *  mm on a railway's curves). Returns fr(s, o) filling o.p, o.f, o.l, o.u. */
export function frameSampler(w, a, b, step = 3.5) {
  const T = w.THREE, n = Math.max(1, Math.ceil((b - a) / step)), F = [];
  for (let i = 0; i <= n; i++) {
    const o = w.frame(a + ((b - a) * i) / n, { p: new T.Vector3(), f: new T.Vector3(), l: new T.Vector3(), u: new T.Vector3() });
    F.push({ p: o.p.clone(), f: o.f.clone(), l: o.l.clone(), u: o.u.clone() });
  }
  return (s, o) => {
    const x = Math.max(0, Math.min(n, ((s - a) / (b - a)) * n)), i = Math.min(n - 1, Math.floor(x)), t = x - i, A = F[i], B = F[i + 1] || A;
    o.p.lerpVectors(A.p, B.p, t); o.f.lerpVectors(A.f, B.f, t); o.l.lerpVectors(A.l, B.l, t); o.u.lerpVectors(A.u, B.u, t);
    return o;
  };
}

/** Like world.sweep, for several cross-sections at once (one frame per step for them all): loops [{ profile,
 *  colors?, closed? }], shift(s) → { lat, h }, light(s) → [day, lamps], fr (a frameSampler: frames from it, cheaper
 *  than world.frame), axis (add wc: each vertex's loop's middle, its axis, for widen), width(s) (the profiles' lat
 *  scaled by it, about lat 0: a switch blade's taper). One geometry: position, normal, uv (u along the profile in m,
 *  v = s), color (if any loop has colours: white where a loop has none), light[, wc]. */
export function multiSweep(w, { s0, s1, step = 4, loops, shift, light, fr = null, axis = false, width = null }) {
  const T = w.THREE, segs = Math.max(1, Math.ceil((s1 - s0) / step));
  // every column of every loop, flat: lat, h, normal (lat, h), u, colour, and its loop's middle
  const per = loops.reduce((n, x) => n + x.profile.length + (x.closed ? 1 : 0), 0), anyCol = loops.some((x) => x.colors);
  const PL = new Float64Array(per), PH = new Float64Array(per), NL = new Float64Array(per), NH = new Float64Array(per), PU = new Float64Array(per);
  const PC = anyCol ? new Float32Array(per * 3).fill(1) : null, CL = new Float64Array(per), CH = new Float64Array(per);
  let j = 0;
  const bounds = [];
  for (const { profile, closed = false, colors } of loops) {
    const m = profile.length, cols = closed ? m + 1 : m;
    const cl = profile.reduce((t, p) => t + p[0], 0) / m, ch = profile.reduce((t, p) => t + p[1], 0) / m;
    bounds.push(cols);
    let u = 0;
    for (let k = 0; k < cols; k++, j++) {
      const a = profile[(k - 1 + m) % m], b = profile[k % m], c = profile[(k + 1) % m];
      let tx = 0, ty = 0;
      if (k > 0 || closed) { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; tx += (b[0] - a[0]) / l; ty += (b[1] - a[1]) / l; }
      if (k < cols - 1 || closed) { const l = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1; tx += (c[0] - b[0]) / l; ty += (c[1] - b[1]) / l; }
      const l = Math.hypot(tx, ty) || 1;
      if (k) u += Math.hypot(b[0] - a[0], b[1] - a[1]);
      PL[j] = b[0]; PH[j] = b[1]; NL[j] = ty / l; NH[j] = -tx / l; PU[j] = u; CL[j] = cl; CH[j] = ch;
      if (colors) { const cc = colors[k % m]; PC[j * 3] = cc[0]; PC[j * 3 + 1] = cc[1]; PC[j * 3 + 2] = cc[2]; }
    }
  }
  const nv = (segs + 1) * per;
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), lt = new Float32Array(nv * 2);
  const col = anyCol ? new Float32Array(nv * 3) : null, wc = axis ? new Float32Array(nv * 3) : null;
  const o = { p: new T.Vector3(), f: new T.Vector3(), l: new T.Vector3(), u: new T.Vector3() };
  let q = 0;
  for (let i = 0; i <= segs; i++) {
    const s = s0 + ((s1 - s0) * i) / segs;
    if (fr) fr(s, o); else w.frame(s, o);
    const sh = shift ? shift(s) : null, Ls = light(s), dl = sh?.lat || 0, dh = sh?.h || 0, wk = width ? width(s) : 1;
    const px = o.p.x, py = o.p.y, pz = o.p.z, lx = o.l.x, ly = o.l.y, lz = o.l.z, ux = o.u.x, uy = o.u.y, uz = o.u.z, L0 = Ls[0], L1 = Ls[1];
    for (let k = 0; k < per; k++, q++) {
      const la = PL[k] * wk + dl, hh = PH[k] + dh, nl = NL[k], nh = NH[k], q3 = q * 3;
      pos[q3] = px + lx * la + ux * hh; pos[q3 + 1] = py + ly * la + uy * hh; pos[q3 + 2] = pz + lz * la + uz * hh;
      nrm[q3] = lx * nl + ux * nh; nrm[q3 + 1] = ly * nl + uy * nh; nrm[q3 + 2] = lz * nl + uz * nh;
      uv[q * 2] = PU[k]; uv[q * 2 + 1] = s;
      lt[q * 2] = L0; lt[q * 2 + 1] = L1;
      if (col) { col[q3] = PC[k * 3]; col[q3 + 1] = PC[k * 3 + 1]; col[q3 + 2] = PC[k * 3 + 2]; }
      if (wc) { const ca = CL[k] * wk + dl, ch = CH[k] + dh; wc[q3] = px + lx * ca + ux * ch; wc[q3 + 1] = py + ly * ca + uy * ch; wc[q3 + 2] = pz + lz * ca + uz * ch; }
    }
  }
  const L = bounds.map((cols) => ({ cols }));
  const ni = segs * L.reduce((n, x) => n + (x.cols - 1), 0) * 6, idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let t = 0;
  for (let i = 0; i < segs; i++) {
    let off = 0;
    for (const x of L) {
      for (let k = 0; k < x.cols - 1; k++) {
        const a = i * per + off + k, b = a + 1, c = a + per, d = c + 1;
        idx[t++] = a; idx[t++] = b; idx[t++] = c; idx[t++] = b; idx[t++] = d; idx[t++] = c;
      }
      off += x.cols;
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('normal', new T.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new T.BufferAttribute(col, 3));
  g.setAttribute('light', new T.BufferAttribute(lt, 2));
  if (wc) g.setAttribute('wc', new T.BufferAttribute(wc, 3));
  g.setIndex(new T.BufferAttribute(idx, 1));
  return g;
}

/** Small parts (bars, posts, tubes) written straight into flat arrays: no BufferGeometry per part, one geometry at the
 *  end. Each vertex has a position, normal, light and (when `axis` is set) `wc`, its point on the part's axis, which
 *  a widening shader (see widen) needs. Points are [x, y, z] arrays in the ride group's frame. */
export class Parts {
  constructor(axis = false) { this.p = []; this.n = []; this.l = []; this.c = axis ? [] : null; this.i = []; }
  get size() { return this.p.length / 3; }
  _v(q, N, L, C) {
    this.p.push(q[0], q[1], q[2]); this.n.push(N[0], N[1], N[2]); this.l.push(L[0], L[1]);
    if (this.c) this.c.push(C[0], C[1], C[2]);
  }
  /** A box-section bar from A to B (its axis), half-sizes along the unit vectors U and V (both across the axis). */
  bar(A, B, U, V, L) {
    const c = (P, su, sv) => [P[0] + U[0] * su + V[0] * sv, P[1] + U[1] * su + V[1] * sv, P[2] + U[2] * su + V[2] * sv];
    const a = [c(A, 1, 1), c(A, -1, 1), c(A, -1, -1), c(A, 1, -1)], b = [c(B, 1, 1), c(B, -1, 1), c(B, -1, -1), c(B, 1, -1)];
    const lu = Math.hypot(...U) || 1, lv = Math.hypot(...V) || 1;
    const nU = [U[0] / lu, U[1] / lu, U[2] / lu], nV = [V[0] / lv, V[1] / lv, V[2] / lv];
    const neg = (n) => [-n[0], -n[1], -n[2]];
    const ax = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], la = Math.hypot(...ax) || 1, nA = [ax[0] / la, ax[1] / la, ax[2] / la];
    // the sides: (corner k, k+1) faces out along these
    const side = [nV, neg(nU), neg(nV), nU];
    for (let k = 0; k < 4; k++) this._quad([a[k], a[(k + 1) % 4], b[(k + 1) % 4], b[k]], side[k], L, [A, A, B, B]);
    this._quad([a[0], a[1], a[2], a[3]], neg(nA), L, [A, A, A, A]);
    this._quad([b[0], b[1], b[2], b[3]], nA, L, [B, B, B, B]);
  }
  /** A flat quad q0…q3 (in order round it) facing N. */
  _quad(q, N, L, C) {
    const o = this.size;
    for (let k = 0; k < 4; k++) this._v(q[k], N, L, C[k]);
    const e1 = [q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]], e2 = [q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]];
    const d = (e1[1] * e2[2] - e1[2] * e2[1]) * N[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * N[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * N[2];
    if (d >= 0) this.i.push(o, o + 1, o + 2, o, o + 2, o + 3); else this.i.push(o, o + 2, o + 1, o, o + 3, o + 2);
  }
  /** A thin square-section line through the points P (centres) with half-size r, its sides along the unit vectors
   *  l and u at each point (arrays of [x, y, z]); Ls: light per point. */
  line(P, Ls, l, u, r) {
    const o = this.size, n = P.length, d = [[1, 1], [-1, 1], [-1, -1], [1, -1]], s2 = Math.SQRT1_2;
    for (let i = 0; i < n; i++) {
      for (const [a, b] of d) {
        const N = [(l[i][0] * a + u[i][0] * b) * s2, (l[i][1] * a + u[i][1] * b) * s2, (l[i][2] * a + u[i][2] * b) * s2];
        this._v([P[i][0] + N[0] * r / s2, P[i][1] + N[1] * r / s2, P[i][2] + N[2] * r / s2], N, Ls[i], P[i]);
      }
    }
    // corners clockwise seen from behind (looking forward): faces out, as world.sweep
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < 4; k++) {
      const a = o + i * 4 + k, b = o + i * 4 + ((k + 1) % 4), c = a + 4, e = b + 4;
      this.i.push(a, b, c, b, e, c);
    }
  }
  /** The geometry (null if empty). */
  geometry(T) {
    if (!this.i.length) return null;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new T.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('light', new T.BufferAttribute(new Float32Array(this.l), 2));
    if (this.c) g.setAttribute('wc', new T.BufferAttribute(new Float32Array(this.c), 3));
    g.setIndex(new T.BufferAttribute(this.size > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), 1));
    return g;
  }
}

/** Make a material's thin parts never thinner than about `px` pixels' worth of angle (rad per unit width, half): in
 *  the vertex shader, each vertex moves out from its `wc` (its point on the part's axis) as the part gets further
 *  off. Apply before world.lit (which chains onto it). */
export function widen(m, px = 0.0008, key = 'widen') {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 wc;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec4 cv = modelViewMatrix * vec4(wc, 1.0); vec3 off = transformed - wc; float r = length(off);
  transformed = wc + off * max(1.0, -cv.z * ${px.toFixed(6)} / max(r, 1e-4)); }`);
  };
  m.customProgramCacheKey = () => key + px;
  return m;
}

/** Move a chunk's meshes to a local origin o (a Vector3): their vertices (and instances) made relative to it, and
 *  each mesh's position set to it. The 3D view's world is tens of km across and the GPU works in 32-bit floats: a
 *  vertex there is only good to a few mm, and as the camera moves the rounding shifts from frame to frame, so
 *  surfaces a centimetre apart flicker through each other. three.js works out modelView in 64-bit on the CPU, so
 *  with small vertices and the big offset in mesh.position that goes away. Leaves alone meshes already placed (or
 *  with matrixAutoUpdate off) and shared geometries. */
export function rebase(g, o) {
  const ms = [];
  g.traverse((m) => { if (m.isMesh && m.matrixAutoUpdate && m.geometry && !m.geometry.userData.shared && !m.position.lengthSq()) ms.push(m); });
  for (const m of ms) {
    if (m.isInstancedMesh) {
      const a = m.instanceMatrix.array;
      for (let i = 0; i < a.length; i += 16) { a[i + 12] -= o.x; a[i + 13] -= o.y; a[i + 14] -= o.z; }
      m.instanceMatrix.needsUpdate = true;
    } else {
      for (const n of ['position', 'wc']) {
        const at = m.geometry.attributes[n];
        if (!at) continue;
        const a = at.array;
        for (let i = 0; i < a.length; i += 3) { a[i] -= o.x; a[i + 1] -= o.y; a[i + 2] -= o.z; }
        at.needsUpdate = true;
      }
      m.geometry.boundingSphere = null; m.geometry.boundingBox = null;
    }
    m.position.copy(o);
    if (m.isInstancedMesh) m.computeBoundingSphere();
  }
}

/** The world's spans that meet [s0, s1], clipped to it: [{ a, b, env, sp }]. */
export function envSegs(w, s0, s1) {
  const out = [];
  for (const sp of w.spans) {
    if (sp.s1 <= s0 || sp.s0 >= s1) continue;
    out.push({ a: Math.max(s0, sp.s0), b: Math.min(s1, sp.s1), env: sp.env, sp });
  }
  return out;
}
