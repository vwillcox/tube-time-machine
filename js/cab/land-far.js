// The far land and the sky for the cab ride's land builder (js/cab/land.js).
//  - FarLand: the ground out to ~1.7 km round the train, in 1 km tiles on a 25 m grid, each built once (a little
//    each frame) and kept while it's near. Where land.js's near ground is (out in the open, and over a tunnel near its
//    portal) it leaves a hole within 90 m of the line and sinks a little under that ground's edge, so it never shows
//    through a cutting or a tunnel mouth; over a tunnel further in, it's the plain ground.
//  - Sky: a gradient dome that follows the train, the haze at the horizon (the fog's colour) to blue overhead.
import * as THREE from 'three';

const TILE = 1000, N = 40, RAD = 1600, KEEP = 2400;   // m, cells a side, m: build within, drop beyond
const NEAR = 140;                                       // m: how near the line the tile looks at the path
const SAMP = 10;                                        // m: the path's samples for that

const hash = (a, b) => { let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1)) >>> 0; h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const smooth = (x, z, k) => {           // value noise, cell k m
  const X = x / k, Z = z / k, i = Math.floor(X), j = Math.floor(Z), fx = X - i, fz = Z - j, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
};
const lin = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const FIELD = lin('#7f9450'), TOWN = lin('#878f6c'), WOOD = lin('#566f3a');

export class FarLand {
  constructor(land) {
    this.land = land; this.w = land.w;
    this.group = new THREE.Group(); this.group.name = 'land-far';
    this.tiles = new Map(); this.job = null; this.tick = 0;
    // the path, every SAMP m, in 250 m cells (for finding the line near a tile)
    const P = this.w.path, v = new THREE.Vector3();
    this.cells = new Map();
    for (let s = 0; s <= P.len; s += SAMP) {
      P.at(s, v);
      const k = Math.floor(v.x / 250) * 100003 + Math.floor(v.z / 250);
      let l = this.cells.get(k);
      if (!l) this.cells.set(k, (l = []));
      l.push(v.x, v.z, s);
    }
  }
  /** How far along the ride it's laid (spans known). */
  _laid() { const w = this.w; return w.done >= w.n ? Infinity : w.path.C[Math.max(0, w.done - 1)]; }

  update({ s, open, view }) {
    const w = this.w;
    this.group.visible = open > 0.001 || view === 'watch';
    const o = w.frame(s), cx = o.p.x, cz = o.p.z;
    const jump = this.lastS === undefined || Math.abs(s - this.lastS) > 250;
    this.lastS = s;
    // wanted only out in the open, or coming up to it
    if (open <= 0.001 && !w.spans.some((sp) => (sp.env === 'open' || sp.env === 'bridge') && sp.s1 > s - 300 && sp.s0 < s + 800)) return;
    // at the start or after a jump, everything in reach now (as the world builds its chunks then)
    if (jump) {
      if (this.job) while (!this.job.next().done);
      this.job = null;
      for (let n = 0; n < 30; n++) { this.tick = 0; this._pick(cx, cz); if (!this.job) break; while (!this.job.next().done); this.job = null; }
      return;
    }
    if (!this.job && (this.tick++ % 10 === 0)) this._pick(cx, cz);
    if (this.job) {
      const t0 = performance.now();
      while (performance.now() - t0 < 1.6) { if (this.job.next().done) { this.job = null; break; } }
    }
  }
  /** Drop far tiles; start on the nearest missing (or provisional, now laid) one. */
  _pick(cx, cz) {
    {
      const laid = this._laid();
      let best = null, bd = Infinity;
      for (const [key, t] of this.tiles) {
        const d = rectDist(cx, cz, t.tx, t.tz);
        if (d > KEEP) { this.group.remove(t.mesh); t.mesh.geometry.dispose(); this.tiles.delete(key); continue; }
        if (t.prov && t.maxS < laid && d < bd) { bd = d; best = [t.tx, t.tz]; }
      }
      const r = Math.ceil(RAD / TILE);
      for (let i = Math.floor(cx / TILE) - r; i <= Math.floor(cx / TILE) + r; i++) for (let j = Math.floor(cz / TILE) - r; j <= Math.floor(cz / TILE) + r; j++) {
        if (this.tiles.has(i + ',' + j)) continue;
        const d = rectDist(cx, cz, i, j);
        if (d < RAD && d < bd) { bd = d; best = [i, j]; }
      }
      if (best) this.job = this._make(best[0], best[1]);
    }
  }

  *_make(tx, tz) {
    const w = this.w, n = N + 1, sp = TILE / N, x0 = tx * TILE, z0 = tz * TILE;
    // the line's samples near the tile, with what the near ground does there
    const near = [], laid = this._laid();
    let prov = false, maxS = -Infinity;
    for (let i = Math.floor((x0 - NEAR) / 250); i <= Math.floor((x0 + TILE + NEAR) / 250); i++) for (let j = Math.floor((z0 - NEAR) / 250); j <= Math.floor((z0 + TILE + NEAR) / 250); j++) {
      const l = this.cells.get(i * 100003 + j);
      if (!l) continue;
      for (let k = 0; k < l.length; k += 3) {
        const x = l[k], z = l[k + 1], s = l[k + 2];
        if (x < x0 - NEAR || x > x0 + TILE + NEAR || z < z0 - NEAR || z > z0 + TILE + NEAR) continue;
        maxS = Math.max(maxS, s);
        if (s > laid) { prov = true; continue; }
        // (the near ground here? then leave a hole for it: its cuttings, banks and the hill over a portal are its own)
        if (this.land._openDist(s) > 80) continue;
        near.push(x, z);
      }
    }
    yield;
    const pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), hole = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = x0 + i * sp, z = z0 + j * sp, q = j * n + i;
        let y = w.terrain(x, z);
        // the near ground near: a hole within 90 m of the line, and sunk a little under its edge (no flicker)
        let bd = NEAR * NEAR;
        for (let k = 0; k < near.length; k += 2) { const dx = near[k] - x, dz = near[k + 1] - z, d2 = dx * dx + dz * dz; if (d2 < bd) bd = d2; }
        const d = Math.sqrt(bd);
        if (d < 90) hole[q] = 1;
        y -= d < 95 ? 1.2 : d < 125 ? (1.2 * (125 - d)) / 30 : 0;
        pos[q * 3] = x; pos[q * 3 + 1] = y; pos[q * 3 + 2] = z;
        uv[q * 2] = x / 6; uv[q * 2 + 1] = z / 6;
        const t = smooth(x, z, 420), wd = smooth(x + 9000, z, 260), jit = 0.9 + 0.2 * hash(Math.round(x), Math.round(z));
        for (let c = 0; c < 3; c++) {
          let v = FIELD[c] + (TOWN[c] - FIELD[c]) * Math.min(1, Math.max(0, (t - 0.35) * 2.5));
          if (wd > 0.62) v += (WOOD[c] - v) * Math.min(1, (wd - 0.62) * 5);
          col[q * 3 + c] = v * jit;
        }
      }
      if (j % 8 === 7) yield;
    }
    const idx = new Uint32Array(N * N * 6);
    let t = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      if (hole[a] || hole[b] || hole[c] || hole[d]) continue;
      idx[t++] = a; idx[t++] = c; idx[t++] = b; idx[t++] = b; idx[t++] = c; idx[t++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const lt = new Float32Array(n * n * 2);
    for (let q = 0; q < n * n; q++) lt[q * 2] = 1;
    g.setAttribute('light', new THREE.BufferAttribute(lt, 2));
    g.setIndex(new THREE.BufferAttribute(idx.slice(0, t), 1));
    g.computeVertexNormals();
    yield;
    const key = tx + ',' + tz, old = this.tiles.get(key);
    if (old) { this.group.remove(old.mesh); old.mesh.geometry.dispose(); }
    const mesh = new THREE.Mesh(g, this.land.mGround);
    mesh.name = 'far ' + key;
    this.group.add(mesh);
    this.tiles.set(key, { tx, tz, mesh, prov, maxS });
  }

  dispose() {
    for (const t of this.tiles.values()) t.mesh.geometry.dispose();
    this.tiles.clear();
    this.group.parent?.remove(this.group);
  }
}
const rectDist = (x, z, tx, tz) => {
  const dx = Math.max(tx * TILE - x, 0, x - (tx + 1) * TILE), dz = Math.max(tz * TILE - z, 0, z - (tz + 1) * TILE);
  return Math.hypot(dx, dz);
};

/** The sky: a dome of vertex colours (haze at the horizon, blue overhead), drawn first, behind everything. */
export function makeSky(w) {
  const R = 6000, g = new THREE.SphereGeometry(R, 32, 16);
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  const haze = w.haze.clone(), zen = new THREE.Color(0x5b87c0), mid = new THREE.Color(0x9fbad6), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const t = Math.max(0, p.getY(i) / R);
    if (t < 0.25) c.copy(haze).lerp(mid, Math.pow(t / 0.25, 0.8));
    else c.copy(mid).lerp(zen, Math.pow((t - 0.25) / 0.75, 0.7));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
  const sky = new THREE.Mesh(g, m);
  sky.name = 'land-sky'; sky.renderOrder = -100; sky.frustumCulled = false;
  return sky;
}
