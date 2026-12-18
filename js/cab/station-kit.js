// The cab ride's stations: a geometry kit. It gathers a chunk's quads, boxes, patches, shapes and sweeps into one
// buffer per material (so a station costs a handful of draw calls a chunk), each vertex with a normal, uv, colour and
// the `light` vec2 that world.lit() materials read ([daylight, lamps]).
export class Kit {
  constructor(w) {
    this.w = w; this.T = w.THREE;
    const V = this.T.Vector3;
    this.o = { p: new V(), f: new V(), l: new V(), u: new V() };
    this.v = [new V(), new V(), new V(), new V()];
    this.n = new V(); this.e1 = new V(); this.e2 = new V();
    this.bufs = new Map();
  }
  buf(key) {
    let b = this.bufs.get(key);
    if (!b) this.bufs.set(key, b = { p: [], n: [], t: [], c: [], L: [], i: [], nv: 0 });
    return b;
  }
  /** The world point at s along the ride, lat to the left, h above the rail top (into v). */
  P(s, lat, h, v) {
    const o = this.at(s);
    return v.copy(o.p).addScaledVector(o.l, lat).addScaledVector(o.u, h);
  }
  /** The ride's frame at s (kept: patches ask for the same s many times). */
  at(s) { if (s !== this._s) { this._s = s; this.w.frame(s, this.o); } return this.o; }
  _vert(b, p, n, u, v, c, L) {
    b.p.push(p.x, p.y, p.z); b.n.push(n.x, n.y, n.z); b.t.push(u, v); b.c.push(c[0], c[1], c[2]); b.L.push(L[0], L[1]);
    return b.nv++;
  }
  /** A quad a b c d (world points, going round it), turned to face along `hint` (a Vector3). uv [u0, v0, u1, v1]:
   *  a gets (u0, v0), b (u1, v0), c (u1, v1), d (u0, v1). */
  quad(key, a, b, c, d, hint, col, L, uv = Z4) {
    const B = this.buf(key), n = this.n.crossVectors(this.e1.subVectors(b, a), this.e2.subVectors(d, a));
    if (n.lengthSq() < 1e-12) n.crossVectors(this.e1.subVectors(c, b), this.e2.subVectors(a, b));
    n.normalize();
    const flip = hint && n.dot(hint) < 0;
    if (flip) n.negate();
    const i = this._vert(B, a, n, uv[0], uv[1], col, L);
    this._vert(B, b, n, uv[2], uv[1], col, L); this._vert(B, c, n, uv[2], uv[3], col, L); this._vert(B, d, n, uv[0], uv[3], col, L);
    if (flip) B.i.push(i, i + 2, i + 1, i, i + 3, i + 2); else B.i.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  /** A box in the ride's frame at s: x along the ride (x0…x1 m from s), lat y0…y1, h z0…z1. */
  box(key, s, x0, x1, y0, y1, z0, z1, col, L, uv = Z4) {
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (z0 > z1) [z0, z1] = [z1, z0];
    const o = this.at(s), B = this.buf(key), C = this._bc || (this._bc = new Float64Array(24)), { p, f, l, u } = o;
    for (let c = 0; c < 8; c++) {   // corner c: x1 if bit 0, y1 if bit 1, z1 if bit 2
      const x = c & 1 ? x1 : x0, y = c & 2 ? y1 : y0, z = c & 4 ? z1 : z0;
      C[c * 3] = p.x + f.x * x + l.x * y + u.x * z; C[c * 3 + 1] = p.y + f.y * x + l.y * y + u.y * z; C[c * 3 + 2] = p.z + f.z * x + l.z * y + u.z * z;
    }
    for (let k = 0; k < 6; k++) {   // each face's corners anticlockwise seen from outside, and its normal
      const F = BOXF[k], n = k < 2 ? u : k < 4 ? f : l, sg = k & 1 ? -1 : 1, i = B.nv;
      for (let j = 0; j < 4; j++) {
        const q = F[j] * 3;
        B.p.push(C[q], C[q + 1], C[q + 2]); B.n.push(n.x * sg, n.y * sg, n.z * sg); B.c.push(col[0], col[1], col[2]); B.L.push(L[0], L[1]);
        B.t.push(j === 1 || j === 2 ? uv[2] : uv[0], j < 2 ? uv[1] : uv[3]);
      }
      B.nv += 4;
      B.i.push(i, i + 1, i + 2, i, i + 2, i + 3);
    }
  }
  /** A patch: at(i, j, v) puts the point for i = 0…ni (across, u) and j = 0…nj (up, v) into v; faces along hint(). */
  patch(key, ni, nj, at, hint, col, L, uv = Z4) {
    const B = this.buf(key), T = this.T, base = B.nv, pts = [];
    for (let j = 0; j <= nj; j++) for (let i = 0; i <= ni; i++) pts.push(at(i, j, new T.Vector3()));
    const n = this.n, h = hint;
    // one normal for the whole patch would be wrong on a curve: take each vertex's from its neighbours
    for (let j = 0; j <= nj; j++) for (let i = 0; i <= ni; i++) {
      const p = pts[j * (ni + 1) + i], pi = pts[j * (ni + 1) + Math.min(ni, i + 1)], pm = pts[j * (ni + 1) + Math.max(0, i - 1)];
      const pj = pts[Math.min(nj, j + 1) * (ni + 1) + i], pk = pts[Math.max(0, j - 1) * (ni + 1) + i];
      n.crossVectors(this.e1.subVectors(pi, pm), this.e2.subVectors(pj, pk)).normalize();
      if (n.dot(h) < 0) n.negate();
      this._vert(B, p, n, uv[0] + (uv[2] - uv[0]) * (i / ni), uv[1] + (uv[3] - uv[1]) * (j / nj), col, L);
    }
    // winding, cell by cell (a cell may be squashed to nothing): its diagonals' cross faces along the hint?
    for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
      const c = j * (ni + 1) + i, q = base + c, r = q + 1, t = q + ni + 1, w = t + 1;
      const flip = n.crossVectors(this.e1.subVectors(pts[c + ni + 2], pts[c]), this.e2.subVectors(pts[c + ni + 1], pts[c + 1])).dot(h) < 0;
      if (flip) B.i.push(q, t, r, r, t, w); else B.i.push(q, r, t, r, w, t);
    }
  }
  /** A flat shape across the ride at s: contour and holes in (lat, h), triangulated, facing along `dir` (+1: the way
   *  the train goes, −1: back). */
  shape(key, s, contour, holes, dir, col, L, uvs = 1.2) {
    const T = this.T, B = this.buf(key), V2 = T.Vector2;
    const c2 = contour.map(([x, y]) => new V2(x, y)), h2 = holes.map((h) => h.map(([x, y]) => new V2(x, y)));
    const tris = T.ShapeUtils.triangulateShape(c2, h2);
    const all = [...c2, ...h2.flat()], o = this.at(s), n =o.f.clone().multiplyScalar(dir), base = B.nv, p = new T.Vector3();
    for (const q of all) { p.copy(o.p).addScaledVector(o.l, q.x).addScaledVector(o.u, q.y); this._vert(B, p, n, q.x / uvs, q.y / uvs, col, L); }
    const e1 = this.e1, e2 = this.e2, pa = new T.Vector3(), pb = new T.Vector3(), pc = new T.Vector3();
    for (const [a, b, c] of tris) {
      pa.fromArray(B.p, (base + a) * 3); pb.fromArray(B.p, (base + b) * 3); pc.fromArray(B.p, (base + c) * 3);
      const ok = this.n.crossVectors(e1.subVectors(pb, pa), e2.subVectors(pc, pa)).dot(n) >= 0;
      if (ok) B.i.push(base + a, base + b, base + c); else B.i.push(base + a, base + c, base + b);
    }
  }
  /** Add a geometry (from world.sweep) to the buffer; col: one colour for it, unless it has its own. */
  add(key, g, col = ONE, lightMul = null) {
    const B = this.buf(key), base = B.nv, P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv.array;
    const C = g.attributes.color?.array, Lt = g.attributes.light?.array, n = P.length / 3;
    for (let k = 0; k < n; k++) {
      B.p.push(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]); B.n.push(N[k * 3], N[k * 3 + 1], N[k * 3 + 2]); B.t.push(U[k * 2], U[k * 2 + 1]);
      if (C) B.c.push(C[k * 3], C[k * 3 + 1], C[k * 3 + 2]); else B.c.push(col[0], col[1], col[2]);
      const m = lightMul ? lightMul(k) : 1;
      if (Lt) B.L.push(Lt[k * 2], Lt[k * 2 + 1] * m); else B.L.push(0, m);
    }
    const I = g.index.array;
    for (let k = 0; k < I.length; k++) B.i.push(base + I[k]);
    B.nv += n;
    g.dispose();
  }
  /** One mesh per buffer, into group g; mat(key) gives the material. */
  flush(g, mat) {
    const T = this.T;
    for (const [key, B] of this.bufs) {
      if (!B.nv) continue;
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(new Float32Array(B.p), 3));
      geo.setAttribute('normal', new T.BufferAttribute(new Float32Array(B.n), 3));
      geo.setAttribute('uv', new T.BufferAttribute(new Float32Array(B.t), 2));
      geo.setAttribute('color', new T.BufferAttribute(new Float32Array(B.c), 3));
      geo.setAttribute('light', new T.BufferAttribute(new Float32Array(B.L), 2));
      geo.setIndex(new T.BufferAttribute(B.nv > 65535 ? new Uint32Array(B.i) : new Uint16Array(B.i), 1));
      geo.computeBoundingSphere();
      const m = new T.Mesh(geo, mat(key));
      m.name = 'station-' + key;
      g.add(m);
    }
    this.bufs.clear();
  }
}
const Z4 = [0, 0, 0, 0], ONE = [1, 1, 1];
// a box's faces: +u, −u, +f, −f, +l, −l (corner index: x bit 0, y (lat) bit 1, z (h) bit 2)
const BOXF = [[4, 5, 7, 6], [0, 2, 3, 1], [1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4]];
