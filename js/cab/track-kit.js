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
 *  colors?, closed? }], shift(s) → { lat, h }, light(s) → [day, lamps]. One geometry: position, normal, uv (u along
 *  the profile in m, v = s), color (white where a loop has none), light. */
export function multiSweep(w, { s0, s1, step = 4, loops, shift, light }) {
  const T = w.THREE, segs = Math.max(1, Math.ceil((s1 - s0) / step));
  const L = loops.map(({ profile, closed = false, colors }) => {
    const m = profile.length, cols = closed ? m + 1 : m, pn = [], pu = [0];
    for (let k = 0; k < cols; k++) {
      const a = profile[(k - 1 + m) % m], b = profile[k % m], c = profile[(k + 1) % m];
      let tx = 0, ty = 0;
      if (k > 0 || closed) { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; tx += (b[0] - a[0]) / l; ty += (b[1] - a[1]) / l; }
      if (k < cols - 1 || closed) { const l = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1; tx += (c[0] - b[0]) / l; ty += (c[1] - b[1]) / l; }
      const l = Math.hypot(tx, ty) || 1;
      pn.push([ty / l, -tx / l]);
      if (k) pu.push(pu[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    return { profile, m, cols, pn, pu, colors };
  });
  const per = L.reduce((n, x) => n + x.cols, 0), nv = (segs + 1) * per;
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3), lt = new Float32Array(nv * 2);
  const o = { p: new T.Vector3(), f: new T.Vector3(), l: new T.Vector3(), u: new T.Vector3() };
  let q = 0;
  for (let i = 0; i <= segs; i++) {
    const s = s0 + ((s1 - s0) * i) / segs;
    w.frame(s, o);
    const sh = shift ? shift(s) : null, Ls = light(s), dl = sh?.lat || 0, dh = sh?.h || 0;
    for (const x of L) for (let k = 0; k < x.cols; k++, q++) {
      const [lat, h] = x.profile[k % x.m], la = lat + dl, hh = h + dh, [nl, nh] = x.pn[k];
      pos[q * 3] = o.p.x + o.l.x * la + o.u.x * hh; pos[q * 3 + 1] = o.p.y + o.l.y * la + o.u.y * hh; pos[q * 3 + 2] = o.p.z + o.l.z * la + o.u.z * hh;
      nrm[q * 3] = o.l.x * nl + o.u.x * nh; nrm[q * 3 + 1] = o.l.y * nl + o.u.y * nh; nrm[q * 3 + 2] = o.l.z * nl + o.u.z * nh;
      uv[q * 2] = x.pu[k]; uv[q * 2 + 1] = s;
      const c = x.colors ? x.colors[k % x.m] : null;
      col[q * 3] = c ? c[0] : 1; col[q * 3 + 1] = c ? c[1] : 1; col[q * 3 + 2] = c ? c[2] : 1;
      lt[q * 2] = Ls[0]; lt[q * 2 + 1] = Ls[1];
    }
  }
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
  g.setAttribute('color', new T.BufferAttribute(col, 3));
  g.setAttribute('light', new T.BufferAttribute(lt, 2));
  g.setIndex(new T.BufferAttribute(idx, 1));
  return g;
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
