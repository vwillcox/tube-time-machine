// What the cab ride's world knows of the ground along a ride: OpenStreetMap's tracks, platforms, roads, buildings,
// land and water (OpenFreeMap's vector tiles, z14) and the ground's height (Terrarium tiles, z14), fetched in the
// order the ride reaches them by js/cab/tileworker.js and kept in the ride's metres (Depth3D x/z).
//
//   const S = new Survey({ lon0, lat0, KX, KY, pts, width });   // pts: [{ x, z, s }] along the ride, every ~20 m
//   await S.init(); S.start();
//   await S.until(s1);                 // everything the ride needs up to s1 m along it is in (or failed)
//   S.terrain(x, z)                     // ground height (m above sea level), or null where no tile came
//   S.query('buildings', x0, z0, x1, z1)  // features whose box meets that box (tracks, roads, platforms, buildings, land, water)

const OFM_TJ = 'https://tiles.openfreemap.org/planet';
const DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const Z = 14;
const CELL = 64;            // m: the spatial index's cells
const BIG = 600;            // cells: a feature whose box covers more is kept in one list for every query

let tileUrl = null;
async function ofmTemplate() {
  if (!tileUrl) tileUrl = fetch(OFM_TJ).then((r) => r.json()).then((j) => j.tiles[0]).catch((e) => { tileUrl = null; throw e; });
  return tileUrl;
}

const tileOf = (lon, lat) => {
  const n = 2 ** Z, r = (lat * Math.PI) / 180;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n];
};

export class Survey {
  constructor({ lon0, lat0, KX, KY, pts, width = 450 }) {
    Object.assign(this, { lon0, lat0, KX, KY, pts, width });
    this.dem = new Map();        // tile key → Float32Array(256²) | null (failed)
    this.mvt = new Map();        // tile key → true | null (failed), once its features are indexed
    this.grid = new Map(); this.big = { tracks: [], roads: [], platforms: [], buildings: [], land: [], water: [] };
    this.all = { tracks: [], roads: [], platforms: [], buildings: [], land: [], water: [] };
    this.stamp = 0; this.jobs = new Map(); this.seq = 0; this.waiters = [];
    this.closed = false;
  }

  async init() {
    this.worker = new Worker(new URL('./tileworker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => { const j = this.jobs.get(e.data.id); if (j) { this.jobs.delete(e.data.id); e.data.ok ? j.res(e.data.data) : j.rej(new Error(e.data.error)); } };
    this.worker.onerror = (e) => { console.warn('cab world: tile worker', e.message); };
    const corridor = new Float32Array(this.pts.length * 2);
    this.pts.forEach((p, i) => { corridor[i * 2] = p.x; corridor[i * 2 + 1] = p.z; });
    await this._call({ op: 'init', lon0: this.lon0, lat0: this.lat0, KX: this.KX, KY: this.KY, corridor, width: this.width, cell: 50 }, [corridor.buffer]);
    this.template = await ofmTemplate().catch((e) => { console.warn('cab world: no OpenFreeMap tiles', e); return null; });
    // the tiles the ride needs, each with the first distance along it that needs it
    const need = new Map(), pad = this.width + 60;
    for (const p of this.pts) {
      const lon = this.lon0 + p.x / this.KX, lat = this.lat0 - p.z / this.KY;
      const [a, b] = tileOf(lon - pad / this.KX, lat + pad / this.KY), [c, d] = tileOf(lon + pad / this.KX, lat - pad / this.KY);
      for (let x = Math.floor(a); x <= Math.floor(c); x++) for (let y = Math.floor(b); y <= Math.floor(d); y++) {
        const k = x + '/' + y;
        if (!need.has(k)) need.set(k, { x, y, s: p.s, k });
      }
    }
    this.plan = [...need.values()].sort((p, q) => p.s - q.s);
    this.byKey = need;
    // for until(s): the last tile key each stretch of the ride needs
    this.planS = this.plan.map((t) => t.s);
  }
  _call(msg, transfer) {
    const id = ++this.seq;
    return new Promise((res, rej) => { this.jobs.set(id, { res, rej }); this.worker.postMessage({ ...msg, id }, transfer || []); });
  }

  /** Fetch every tile, nearest first, a few at a time. */
  start(conc = 4) {
    let next = 0;
    const run = async () => {
      while (!this.closed && next < this.plan.length) {
        const t = this.plan[next++];
        const url = this.template ? this.template.replace('{z}', Z).replace('{x}', t.x).replace('{y}', t.y) : null;
        const [m, h] = await Promise.all([
          url ? this._call({ op: 'mvt', url, z: Z, x: t.x, y: t.y }).catch((e) => { console.warn('cab world: tile', t.k, e.message); return null; }) : null,
          this._call({ op: 'dem', url: DEM_URL.replace('{z}', Z).replace('{x}', t.x).replace('{y}', t.y), z: Z, x: t.x, y: t.y }).catch(() => null),
        ]);
        if (this.closed) return;
        this.dem.set(t.k, h);
        if (m) this._index(m);
        this.mvt.set(t.k, !!m);
        this.done = (this.done || 0) + 1;
        this._wake();
      }
    };
    for (let i = 0; i < conc; i++) run();
  }
  /** How far along the ride everything's in: every tile needed before that distance has come (or failed). */
  reach() {
    let s = Infinity;
    for (const t of this.plan) if (!this.mvt.has(t.k)) { s = Math.min(s, t.s); }
    return s;
  }
  until(s) {
    if (this.reach() > s) return Promise.resolve();
    return new Promise((r) => this.waiters.push({ s, r }));
  }
  _wake() {
    const R = this.reach();
    this.waiters = this.waiters.filter((w) => { if (R > w.s || this.closed) { w.r(); return false; } return true; });
    this.onData?.(R);
  }

  // ------------------------------------------------------------------------------------------ the ground's height
  terrain(x, z) {
    const lon = this.lon0 + x / this.KX, lat = this.lat0 - z / this.KY;
    const [tx, ty] = tileOf(lon, lat), ix = Math.floor(tx), iy = Math.floor(ty);
    const h = this.dem.get(ix + '/' + iy);
    if (!h) return null;
    const fx = (tx - ix) * 256 - 0.5, fy = (ty - iy) * 256 - 0.5;
    const x0 = Math.max(0, Math.min(255, Math.floor(fx))), y0 = Math.max(0, Math.min(255, Math.floor(fy)));
    const x1 = Math.min(255, x0 + 1), y1 = Math.min(255, y0 + 1), u = Math.max(0, Math.min(1, fx - x0)), v = Math.max(0, Math.min(1, fy - y0));
    return (h[y0 * 256 + x0] * (1 - u) + h[y0 * 256 + x1] * u) * (1 - v) + (h[y1 * 256 + x0] * (1 - u) + h[y1 * 256 + x1] * u) * v;
  }

  // ------------------------------------------------------------------------------------------ the features
  _index(m) {
    for (const kind in m) for (const f of m[kind]) {
      const a = f.xz;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < a.length; i += 2) { x0 = Math.min(x0, a[i]); x1 = Math.max(x1, a[i]); z0 = Math.min(z0, a[i + 1]); z1 = Math.max(z1, a[i + 1]); }
      f.box = [x0, z0, x1, z1]; f.kind = kind; f._q = 0;
      this.all[kind].push(f);
      const cx0 = Math.floor(x0 / CELL), cx1 = Math.floor(x1 / CELL), cz0 = Math.floor(z0 / CELL), cz1 = Math.floor(z1 / CELL);
      if ((cx1 - cx0 + 1) * (cz1 - cz0 + 1) > BIG) { this.big[kind].push(f); continue; }
      for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
        const k = kind + (cx * 100003 + cz);
        let l = this.grid.get(k);
        if (!l) this.grid.set(k, (l = []));
        l.push(f);
      }
    }
  }
  /** Features of `kind` whose boxes meet [x0, z0]–[x1, z1]. */
  query(kind, x0, z0, x1, z1) {
    const st = ++this.stamp, out = [];
    const take = (f) => { if (f._q !== st && f.box[2] >= x0 && f.box[0] <= x1 && f.box[3] >= z0 && f.box[1] <= z1) { f._q = st; out.push(f); } };
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
      const l = this.grid.get(kind + (cx * 100003 + cz));
      if (l) for (const f of l) take(f);
    }
    for (const f of this.big[kind]) take(f);
    return out;
  }

  close() { this.closed = true; this.worker?.terminate(); this._wake(); }
}
