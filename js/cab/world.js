// The cab ride's world ("simulated reality"): what's round the train as it rides, built as it goes, in true metres.
//
// js/features/cabride.js makes one for a ride (new CabWorld(ride); await world.prepare(status)). It:
// - surveys the ground along the ride (js/cab/tiles.js: OpenStreetMap's tracks, platforms, roads, buildings, land and
//   water from OpenFreeMap's vector tiles; the ground's height from Terrarium tiles), the nearest first;
// - lays the ride onto the real track: the 3D view's line runs down the middle of the tracks, so the ride is moved
//   sideways onto the one a train going this way runs on (trains keep left), and the real track says where it's in
//   a tunnel or on a bridge;
// - levels it: out in the open near the ground; in a tunnel under it, at the data's depth where that's worth having;
//   bridges straight across; all kept to a railway's gradients, so a cutting or an embankment comes where the line
//   meets a hill or a valley, a portal's cutting deepens towards it and a tunnel slopes down from it;
// - finds each station's platform on the real ground (which side, how long) and has the train stop at its far end;
// - builds the world in 100 m chunks round the train with the builder modules (js/cab/track.js, tunnel.js,
//   station.js, land.js), a few each frame, and lights it: dark tunnels lit by the train's headlights, bright
//   stations, daylight outside.
//
// The builders: each a default-exported class, constructed with this world (their "ctx") and asked for each chunk:
//   constructor(world)          async prepare()          build({ k, s0, s1 }) → THREE.Object3D | null
//   update({ s, v, dt, now, cam, open, lit, env })        dispose()
// A chunk's objects are in the ride group's frame (the 3D view's world, in metres); the world disposes their
// geometries when the chunk goes. Materials and textures made through world.mat() and world.tex() are shared by all
// chunks and disposed at the end. A builder that fails to load or throws is left out, and the ride goes on.
//
// What the world offers its builders (distances s are metres along the ride, laterals + to the left of the way the
// train goes, heights above the rail top on the track's centre line):
//   world.frame(s, o)           o.p (rail top, centre of the track), o.f (forward), o.l (left, level), o.u (up)
//   world.place(s, lat, h, v)   that point, as a THREE.Vector3
//   world.matrixAt(s, lat, h, m)  a Matrix4 at that point: local x forward, y up, z right
//   world.sweep({ s0, s1, profile, step, uScale, vScale, closed })  a cross-section swept along the ride (see sweep)
//   world.envAt(s)              'open' | 'tube' | 'box' | 'bridge';  world.spans: [{ s0, s1, env }] (in order)
//   world.openAt(s)             daylight 0 (in a tunnel) … 1 (outside); world.railAt(s), world.groundAt(s)
//   world.stations              [{ i, name, s, stop, s0, s1, side 'L'|'R'|'B', edge, height, kind 'deep'|'sub'|'surface', … }]
//   world.overs                 [{ s0, s1 }]: short covered bits the real track runs under (bridges over the line)
//   world.survey                .query(kind, x0, z0, x1, z1), .terrain(x, z)   (kind: tracks roads platforms buildings land water)
//   world.terrain(x, z)         the ground's height there (the survey's, else the 3D view's)
//   world.toPath(x, z)          { s, lat, d } on the ride nearest (x, z), or null more than 80 m off
//   world.kind                  'deep' (tube lines, Elizabeth), 'sub' (sub-surface lines), 'dlr', 'rail' (Overground)
//   world.tube                  { r, lining }: the bored running tunnel's radius (m) and lining for the line and year
//   world.mat(key, make), world.tex(key, make)   shared, made once
//   world.THREE, world.D (Depth3D), world.net, world.L (line id), world.year, world.ride, world.path (the real path)
// Light: the 3D view's sun and sky are on everywhere, so a lit material (Standard, Physical, Lambert, Phong) must be
// made through world.lit(material), which takes them only as far as its geometry's `light` attribute says (vec2 per
// vertex: x daylight 0…1, y the station's lamps 0…1; sweep() adds one, from world.lightAt(s)). A vertex without one
// gets (0, 0): only the train's headlights (a spot light) and what glows (emissive, MeshBasicMaterial) are seen, and
// there's no haze (fog) on it. So: outside, light = [1, 0]; a lit platform, [0, 1]; a tunnel, [0, 0].
//   world.lit(m), world.lightAt(s) → [day, lamps], world.lampIrr ({ value: Color }: the lamps' light at 1)
//   world.headlightPower (the headlights' intensity), world.haze (the sky's colour, Color)
import * as THREE from 'three';
import { Survey } from './tiles.js';

export const AXIS_DROP = 1.2;             // m: the rail top below the ride's path (the 3D view's tunnel axis)
const KX = Math.cos(51.5 * Math.PI / 180) * 111320, KY = 110540;   // m per degree, as depth3d.js
const CHUNK = 100;                        // m of the ride per chunk
const BEHIND = 160;                       // m: chunks kept behind the train
const AHEAD_OPEN = 1600, AHEAD_TUBE = 520; // m: chunks built ahead out in the open, and in a tunnel
const MUST = 260;                         // m: chunks this close ahead are built now, whatever it costs
const BUDGET = 4;                         // ms a frame for building the others
const LOOK = 1050;                        // m: laying the track looks this far on (a deep tunnel's climb to a portal)
const START_DATA = 2200 + LOOK;           // m of the ride whose tiles come in before it starts
const START_WAIT = 15000;                 // ms: the longest it waits for them
const SNAP_W = 11, SNAP_COS = 0.93;       // m, cos: a real track this close and this parallel may be the one ridden
const GRADE = 0.03;                       // a railway's steepest gradient, near enough (1 in 33)
const CELL = 24;                          // m: the track and path grids
export const ENV = ['open', 'tube', 'box', 'bridge'];
const OPEN = 0, TUBE = 1, BOX = 2, BRIDGE = 3;
const BUILDERS = ['track', 'tunnel', 'station', 'land'];

const DEEP = new Set(['bakerloo', 'central', 'jubilee', 'northern', 'piccadilly', 'victoria', 'waterloo', 'csl', 'ccehr', 'gncr', 'elizabeth', 'tflrail']);
const SUB = new Set(['metropolitan', 'district', 'circle', 'hammersmith', 'eastlondon']);
/** 'deep' (tube lines, the Elizabeth line), 'sub' (sub-surface lines), 'dlr', or 'rail' (Overground). */
export function lineKind(L) { return DEEP.has(L) ? 'deep' : SUB.has(L) ? 'sub' : L === 'dlr' ? 'dlr' : 'rail'; }
/** The bored running tunnel: radius (m, inside) and lining. Wikipedia "London Underground" (11 ft 8¼ in, 3.56 m, the
 *  standard tube; the C&SLR's 10 ft 2 in, 3.10 m; the Victoria line's 12 ft 6 in, 3.81 m; the GN&CR's 16 ft, 4.88 m)
 *  and "Crossrail" (6.2 m). */
export function tubeSpec(L, year) {
  if (L === 'elizabeth' || L === 'tflrail') return { r: 3.1, lining: 'concrete' };
  if (L === 'dlr') return { r: 2.6, lining: 'concrete' };
  if (L === 'csl' || (L === 'northern' && year < 1924)) return { r: 1.55, lining: 'iron' };
  if (L === 'gncr') return { r: 2.44, lining: 'iron' };
  if (L === 'victoria') return { r: 1.9, lining: 'iron' };
  if (L === 'jubilee') return { r: 1.9, lining: year >= 1999 ? 'concrete' : 'iron' };
  return { r: 1.78, lining: 'iron' };
}
/** A platform's usual length (m) on the line, where the survey finds none. */
function platLen(L, kind) {
  return { victoria: 130, central: 130, northern: 125, bakerloo: 115, piccadilly: 115, jubilee: 126, waterloo: 92, metropolitan: 140,
    district: 125, circle: 120, hammersmith: 120, elizabeth: 205, tflrail: 205, dlr: 90, csl: 60, gncr: 130 }[L] ?? (kind === 'rail' ? 130 : 120);
}

const V = THREE.Vector3;

export class CabWorld {
  constructor(ride) {
    this.ride = ride; this.D = ride.D; this.net = ride.net; this.L = ride.L; this.year = ride.year; this.route = ride.route;
    this.THREE = THREE;
    this.kind = lineKind(this.L);
    this.tubeOSM = this.kind === 'deep' && this.L !== 'elizabeth' && this.L !== 'tflrail';   // its tracks: OSM 'subway'
    this.tube = tubeSpec(this.L, this.year);
    const P0 = this.P0 = ride.path;                   // the path as the 3D view draws it (left as it is: X-ray view)
    this.n = P0.n;
    const X = new Float32Array(P0.X);
    this.path = { ...P0, X, at: atFor(X, P0.C, P0.n, P0.len) };
    this.env = new Uint8Array(this.n).fill(OPEN); this.open = new Float32Array(this.n).fill(1);
    this.rail = new Float32Array(this.n); this.ground = new Float32Array(this.n); this.off = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) this.rail[i] = P0.X[i * 3 + 1] - AXIS_DROP;
    this.spans = []; this.overs = []; this.stations = new Array(ride.route.stops.length).fill(null);
    this.chunks = new Map(); this.mats = new Map(); this.texs = new Map();
    this.builders = [];
    this.group = new THREE.Group(); this.group.name = 'cab-world';
    this.done = 0;                                    // path indices [0, done) are surveyed, laid and levelled
    this.built = -1;                                  // the furthest index any chunk was built from
    this._f = { p: new V(), f: new V(), l: new V(), u: new V() };
    this._a = new V(); this._b = new V();
    // light by place (see cabLit): the lamps' light, and the train's own (it's lit as where it is)
    this.lampIrr = { value: new THREE.Color(1, 0.95, 0.86).multiplyScalar(2.6) };
    this.trainLight = { value: new THREE.Vector2(1, 0) };
    this.headlightPower = 45;                         // candela-ish: the train's lamps (a builder may tune it)
    this.haze = new THREE.Color(0xc4ccd3);            // the air outside, far off (fog), and the sky behind it all
  }
  /** Light material `m` by place, from its geometry's `light` attribute (sweep() makes one): see cabLit. */
  lit(m) { return cabLit(m, this.lampIrr); }
  /** Light material `m` as the train is lit (one value for it all, where the cab is). */
  litTrain(m) { return cabLit(m, this.lampIrr, this.trainLight); }
  /** [daylight, lamp light] at s along the ride: what sweep() puts in its `light` attribute. */
  lightAt(s) { return [this.openAt(s), this.litAt(s)]; }

  // ------------------------------------------------------------------------------------------ setting up
  async prepare(status) {
    const D = this.D, P = this.P0;
    const pts = [];
    for (let s = -200; s <= P.len + 200; s += 20) { P.at(s, this._a); pts.push({ x: this._a.x, z: this._a.z, s: Math.max(0, s) }); }
    this.survey = new Survey({ lon0: D.lon0, lat0: D.lat0, KX, KY, pts, width: 460 });
    status?.('Surveying the line…');
    try {
      await this.survey.init();
      this.survey.onData = () => this._advance();
      this.survey.start();
      await Promise.race([this.survey.until(Math.min(P.len, START_DATA)), new Promise((r) => setTimeout(r, START_WAIT))]);
    } catch (e) { console.warn('cab world: no survey', e); }
    this._advance(true);
    status?.('Building the line…');
    const only = (() => { try { return localStorage.getItem('tt-cab-only'); } catch { return null; } })();
    for (const name of BUILDERS) {
      if (only && !only.split(',').includes(name)) continue;
      try {
        const M = await import(`./${name}.js`);
        const b = new M.default(this);
        await b.prepare?.();
        b.name = name;
        this.builders.push(b);
      } catch (e) { console.warn(`cab world: the ${name} builder is left out`, e); }
    }
    // the headlights: the only light in a tunnel
    const hl = this.headlight = new THREE.SpotLight(0xfff1dc, 60, 160, 0.52, 0.55, 1.1);
    hl.target = new THREE.Object3D();
    this.group.add(hl, hl.target);
  }

  /** Survey, lay and level as far as the tiles in allow (or, `force`, as far as asked whatever's in). */
  _advance(force, toS) {
    const P = this.path, sv = this.survey;
    const reach = sv && !sv.closed ? Math.min(P.len + 400, sv.reach()) : P.len + 400;
    let want = force ? Math.max(reach, toS ?? 0) : reach;
    want = Math.min(P.len + 400, want);
    let iTo = Math.min(this.n, this._idx(want - LOOK) + 1);    // laying looks on (and its tiles want to be in)
    if (force) iTo = Math.max(iTo, this._idx(Math.min(P.len + 400, toS ?? want)) + 1);
    else iTo = Math.min(iTo, this.done + 1400);                // a couple of km at a time while riding
    if (iTo <= this.done) return;
    this._lay(this.done, iTo);
  }
  _idx(s) {
    const C = this.path.C;
    if (s <= 0) return 0;
    if (s >= this.path.len) return this.n - 1;
    let lo = 0, hi = this.n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (C[m] <= s) lo = m; else hi = m; }
    return lo;
  }

  // ------------------------------------------------------------------------------------------ laying the track
  /** The real track near each point of the path: the indices [i0, i1) are done (and from then on fixed). */
  _lay(i0, i1) {
    i1 = Math.min(this.n, i1);
    if (i1 <= i0) return;
    const n = this.n, P0 = this.P0.X, X = this.path.X;
    // look on (and back) past what's written, so smoothing is the same either side of where it stops, and the
    // levels see a tunnel coming
    const LA = Math.ceil(LOOK / (this.path.len / Math.max(1, n - 1))), a = Math.max(0, i0 - 220), b = Math.min(n, i1 + LA);
    this._segs();
    const raw = new Float32Array(b - a).fill(NaN), bru = new Int8Array(b - a).fill(-1);
    const cands = [];
    for (let i = a; i < b; i++) {
      const j = i - a;
      if ((i - a) % 2 && i + 1 < b) continue;                 // every other point (3 m); filled in below
      const x = P0[i * 3], z = P0[i * 3 + 2], ia = Math.max(0, i - 3), ib = Math.min(n - 1, i + 3);
      let fx = P0[ib * 3] - P0[ia * 3], fz = P0[ib * 3 + 2] - P0[ia * 3 + 2];
      const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      const lx = fz, lz = -fx;
      cands.length = 0;
      const seen = new Set();
      // a tube line underground (by the data) isn't on a main line's surface tracks over it: a tube line's own are OSM
      // 'subway' even out in the open. (The data's depth alone can't say: it has open lines below the ground, in
      // cuttings, by 10 m and more.)
      const tubeHere = this.tubeOSM && this.D.groundAt(x, z) - P0[i * 3 + 1] > 4;
      for (let gx = Math.floor((x - SNAP_W) / CELL); gx <= Math.floor((x + SNAP_W) / CELL); gx++) for (let gz = Math.floor((z - SNAP_W) / CELL); gz <= Math.floor((z + SNAP_W) / CELL); gz++) {
        const l = this.segGrid.get(gx * 100003 + gz);
        if (l) for (const sg of l) {
          if (seen.has(sg)) continue;
          seen.add(sg);
          if (tubeHere && sg[4] !== 1 && !sg[5]) continue;
          const dx = sg[2] - sg[0], dz = sg[3] - sg[1], L2 = dx * dx + dz * dz;
          if (!L2) continue;
          const cos = Math.abs(dx * fx + dz * fz) / Math.sqrt(L2);
          if (cos < SNAP_COS) continue;
          const t = ((x - sg[0]) * dx + (z - sg[1]) * dz) / L2;
          if (t < -0.02 || t > 1.02) continue;
          const px = sg[0] + dx * t - x, pz = sg[1] + dz * t - z, o = px * lx + pz * lz;
          if (Math.abs(o) < SNAP_W) cands.push({ o, bru: sg[4] });
        }
      }
      if (!cands.length) continue;
      // the line's own pair of tracks: the one nearest the 3D view's line (which mostly runs on one of them) and the
      // one a track's width beside it (or, in tube tunnels, the other bore); trains keep left, so the left one. (Where
      // more tracks run alongside, as the Met's past Harrow, the line's own stay nearest its line.)
      const near = cands.reduce((m, c) => (Math.abs(c.o) < Math.abs(m.o) ? c : m));
      let mate = null;
      for (const [lo, hi, far, bores] of [[2.4, 5.4, 6.5, false], [5.4, 24, 13, true]]) {
        if (bores && near.bru !== 1) break;                   // two bores apart: tunnels only
        for (const c of cands) {
          const d = Math.abs(c.o - near.o);
          if (d >= lo && d <= hi && Math.abs(c.o) <= far && (!bores || c.bru === 1) && (!mate || Math.abs(c.o) < Math.abs(mate.o))) mate = c;
        }
        if (mate) break;
      }
      const pick = mate && mate.o > near.o ? mate : near;
      raw[j] = pick.o; bru[j] = pick.bru;
    }
    for (let j = 1; j < raw.length; j += 2) if (isNaN(raw[j]) && j - 1 >= 0) { raw[j] = raw[j - 1]; bru[j] = bru[j - 1]; }
    // gaps: bridged where short and between two known offsets, else eased back to the line
    const off = fillGaps(raw, 100, i0 > 0 ? this.off[i0 - 1] : 0);
    const med = median(off, 5), sm = boxSmooth(boxSmooth(med, 10), 10);
    // nothing jumps sideways: at most 1 in 40
    const step = this.path.len / Math.max(1, n - 1);
    if (i0 > 0) sm[i0 - a] = clamp(sm[i0 - a], this.off[i0 - 1] - step / 40, this.off[i0 - 1] + step / 40);
    for (let j = Math.max(1, i0 - a + 1); j < sm.length; j++) sm[j] = clamp(sm[j], sm[j - 1] - step / 40, sm[j - 1] + step / 40);
    for (let i = i0; i < i1; i++) {
      const o = sm[i - a], ia = Math.max(0, i - 3), ib = Math.min(n - 1, i + 3);
      let fx = P0[ib * 3] - P0[ia * 3], fz = P0[ib * 3 + 2] - P0[ia * 3 + 2];
      const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      this.off[i] = o;
      X[i * 3] = P0[i * 3] + fz * o; X[i * 3 + 2] = P0[i * 3 + 2] - fx * o;
    }
    // what the real track's in: a tunnel, on a bridge, or out in the open (no track found: the data's depth says)
    const D = this.D, env = new Uint8Array(b - a), dep = new Float32Array(b - a), surf = new Uint8Array(b - a), gr = new Float32Array(b - a);
    for (let i = a; i < b; i++) {
      const j = i - a, x = i < i1 ? X[i * 3] : P0[i * 3], z = i < i1 ? X[i * 3 + 2] : P0[i * 3 + 2];
      const g0 = D.groundAt(P0[i * 3], P0[i * 3 + 2]);
      surf[j] = Math.abs(P0[i * 3 + 1] - (g0 + 1.5)) < 0.05 ? 1 : 0;       // drawn on the ground in the 3D view (no levels)
      gr[j] = this.terrain(x, z);
      dep[j] = g0 - P0[i * 3 + 1];
      const k = bru[j];
      env[j] = k === 1 ? TUBE : k === 2 ? BRIDGE : k === 0 ? OPEN : surf[j] ? OPEN : dep[j] > 5 ? TUBE : OPEN;
    }
    const sJ = (j) => this.path.C[a + j];
    // a few metres of "tunnel" under a road is a bridge over the line, not a tunnel; a gap of a few metres in a
    // tunnel is the data's; a few metres of bridge is a culvert
    runs(env, (v, j0, j1) => {
      const L = sJ(Math.min(env.length - 1, j1)) - sJ(j0);
      const inner = j0 > 0 && j1 < env.length, end = (j0 === 0 && a === 0) || (j1 === env.length && b === n);   // or at the ride's ends
      if (v === TUBE && L < 45 && (inner || end)) { for (let j = j0; j < j1; j++) env[j] = OPEN; if (inner && a + j0 >= i0 && a + j0 < i1) this.overs.push({ s0: sJ(j0), s1: sJ(j1 - 1) }); }
      else if (v === BRIDGE && L < 6) for (let j = j0; j < j1; j++) env[j] = OPEN;
    });
    runs(env, (v, j0, j1) => { if (v === OPEN && j0 > 0 && j1 < env.length && env[j0 - 1] === TUBE && env[j1] === TUBE && sJ(j1) - sJ(j0) < 12) for (let j = j0; j < j1; j++) env[j] = TUBE; });
    // a tunnel's kind: bored on the deep lines (but for a cut-and-cover approach to a portal), covered way on the others
    if (this.kind === 'deep' || this.kind === 'dlr') {
      runs(env, (v, j0, j1) => {
        if (v !== TUBE) return;
        for (let j = j0; j < j1; j++) {
          const dA = j0 > 0 ? sJ(j) - sJ(j0) : Infinity, dB = j1 < env.length ? sJ(j1 - 1) - sJ(j) : Infinity;
          if (Math.min(dA, dB) < 140 && dep[j] < 9) env[j] = BOX;
        }
      });
    } else for (let j = 0; j < env.length; j++) if (env[j] === TUBE) env[j] = BOX;
    // levels. Open track lies near the ground (in a cutting or on a bank a little, as the data has it); a tunnel's roof
    // stays under the ground, at the data's depth where that's worth having (a deep tube's; a sub-surface line's
    // covered way runs just under the street); a bridge goes straight across from its ends and clears what's under
    // it; and nothing climbs faster than a railway can (1 in 33). The ground's word is law (bounds, carried along at
    // that gradient, so a portal's cutting deepens towards it), the open track's comes next, and a tunnel's depth is
    // only a wish: a tunnel slopes down from its portal till it gets there.
    const N = b - a, gs = boxSmooth(gr, 20), gw = boxSmooth(gs, 150), deepLine = this.kind === 'deep' || this.kind === 'dlr';
    const T = new Float32Array(N), lo = new Float32Array(N).fill(-Infinity), hi = new Float32Array(N).fill(Infinity), soft = new Uint8Array(N);
    const under = (v) => v === TUBE || v === BOX, gap = new Uint8Array(N);   // a few metres open to the sky in a tunnel
    runs(env, (v, j0, j1) => { if (v === OPEN && j0 > 0 && j1 < N && under(env[j0 - 1]) && under(env[j1]) && sJ(j1) - sJ(j0) < 80) gap.fill(1, j0, j1); });
    for (let j = 0; j < N; j++) {
      const i = a + j, lv = P0[i * 3 + 1] - AXIS_DROP;
      if (i < i0) { T[j] = lo[j] = hi[j] = this.rail[i]; continue; }        // laid already
      if (env[j] === TUBE || env[j] === BOX) {
        hi[j] = gs[j] - (env[j] === TUBE ? this.tube.r + AXIS_DROP + 1.2 : 6.2);
        T[j] = env[j] === BOX && !deepLine ? Math.min(clamp(lv, gw[j] - 12, gw[j] - 7), hi[j]) : Math.min(lv, hi[j]);
        soft[j] = 1;
      } else if (env[j] === BRIDGE) { T[j] = NaN; lo[j] = gs[j] + 1.5; }
      else if (gap[j]) { T[j] = NaN; hi[j] = gs[j] - 2; soft[j] = 1; }
      else { T[j] = surf[j] ? gs[j] + 0.4 : gs[j] + clamp(lv - gs[j], -4, 4); lo[j] = gs[j] - 14; hi[j] = gs[j] + 14; }
    }
    runs(env, (v, j0, j1) => {                                    // bridges and gaps: straight across from the ends
      if (v !== BRIDGE && !gap[j0]) return;
      const A = j0 > 0 ? T[j0 - 1] : NaN, B = j1 < N ? T[j1] : NaN;
      for (let j = Math.max(j0, i0 - a); j < j1; j++) {
        const t = (j - j0 + 1) / (j1 - j0 + 1);
        T[j] = isNaN(A) ? (isNaN(B) ? gs[j] + 6 : B) : isNaN(B) ? A : A + (B - A) * t;
        if (v === BRIDGE) T[j] = Math.max(T[j], gs[j] + 5);       // clear what's under it, if it can
      }
    });
    const ds = this.path.len / Math.max(1, n - 1), g = GRADE * ds;
    for (let j = 1; j < N; j++) { hi[j] = Math.min(hi[j], hi[j - 1] + g); lo[j] = Math.max(lo[j], lo[j - 1] - g); }
    for (let j = N - 2; j >= 0; j--) { hi[j] = Math.min(hi[j], hi[j + 1] + g); lo[j] = Math.max(lo[j], lo[j + 1] - g); }
    for (let j = 0; j < N; j++) {
      if (a + j < i0) lo[j] = hi[j] = this.rail[a + j];
      else if (lo[j] > hi[j]) lo[j] = hi[j] = (lo[j] + hi[j]) / 2;    // can't have both: split the difference
    }
    const r = new Float32Array(N);
    for (let j = 0; j < N; j++) r[j] = clamp(T[j], lo[j], hi[j]);
    const ease = (tunnelsOnly) => {
      for (let j = 1; j < N; j++) if (!tunnelsOnly || soft[j]) r[j] = clamp(clamp(r[j], r[j - 1] - g, r[j - 1] + g), lo[j], hi[j]);
      for (let j = N - 2; j >= 0; j--) if (!tunnelsOnly || soft[j]) r[j] = clamp(clamp(r[j], r[j + 1] - g, r[j + 1] + g), lo[j], hi[j]);
    };
    ease(true); ease(false); ease(false);
    const rf = boxSmooth(r, 8);                                   // vertical curves
    for (let j = 0; j < N; j++) rf[j] = clamp(rf[j], lo[j], hi[j]);    for (let i = i0; i < i1; i++) {
      const j = i - a;
      this.env[i] = env[j]; this.rail[i] = rf[j]; this.ground[i] = gr[j];
      X[i * 3 + 1] = rf[j] + AXIS_DROP;
    }
    // daylight: full out in the open, dying away over the first 35 m into a tunnel (judged on this pass's own view
    // of what's open, which runs on 300 m past what's written)
    const lit = (j) => env[j] === OPEN || env[j] === BRIDGE;
    for (let i = Math.max(a, i0 - 40); i < i1; i++) {
      const j = i - a;
      if (lit(j)) { this.open[i] = 1; continue; }
      let d = Infinity;
      for (let k = 1; k < 30 && d === Infinity; k++) if ((j - k >= 0 && lit(j - k)) || (j + k < env.length && lit(j + k))) d = k * ds;
      this.open[i] = d === Infinity ? 0 : Math.pow(Math.max(0, 1 - d / 35), 2);
    }
    this.done = i1;
    this._spans();
    this._pathGrid(i0, i1);
    this._stations();
  }

  /** The real tracks (running lines, not sidings or yards) as segments in a grid, as they come in. */
  _segs() {
    const T = this.survey?.all.tracks || [];
    this.segGrid ||= new Map(); this.segN ||= 0;
    for (; this.segN < T.length; this.segN++) {
      const t = T[this.segN];
      if (t.service) continue;                                   // sidings, yards, crossovers, spurs
      const k = t.brunnel === 'tunnel' ? 1 : t.brunnel === 'bridge' ? 2 : 0, a = t.xz, sw = t.sub === 'subway' ? 1 : 0;
      for (let i = 0; i + 3 < a.length; i += 2) {
        const sg = [a[i], a[i + 1], a[i + 2], a[i + 3], k, sw];
        for (let gx = Math.floor(Math.min(a[i], a[i + 2]) / CELL); gx <= Math.floor(Math.max(a[i], a[i + 2]) / CELL); gx++) {
          for (let gz = Math.floor(Math.min(a[i + 1], a[i + 3]) / CELL); gz <= Math.floor(Math.max(a[i + 1], a[i + 3]) / CELL); gz++) {
            const key = gx * 100003 + gz;
            let l = this.segGrid.get(key);
            if (!l) this.segGrid.set(key, (l = []));
            l.push(sg);
          }
        }
      }
    }
  }

  _spans() {
    const out = [], C = this.path.C;
    let j0 = 0;
    for (let i = 1; i <= this.done; i++) {
      if (i < this.done && this.env[i] === this.env[j0]) continue;
      out.push({ s0: j0 === 0 ? -Infinity : C[j0], s1: i >= this.n ? Infinity : C[i], env: ENV[this.env[j0]] });
      j0 = i;
    }
    if (out.length && this.done >= this.n) out[out.length - 1].s1 = Infinity;
    this.spans = out;
  }

  /** The real path's segments in a grid, for toPath. */
  _pathGrid(i0, i1) {
    this.pGrid ||= new Map();
    const X = this.path.X;
    for (let i = Math.max(0, i0 - 1); i < i1 - 1; i++) {
      const x0 = Math.min(X[i * 3], X[i * 3 + 3]), x1 = Math.max(X[i * 3], X[i * 3 + 3]), z0 = Math.min(X[i * 3 + 2], X[i * 3 + 5]), z1 = Math.max(X[i * 3 + 2], X[i * 3 + 5]);
      for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) {
        const k = gx * 100003 + gz;
        let l = this.pGrid.get(k);
        if (!l) this.pGrid.set(k, (l = []));
        if (l[l.length - 1] !== i) l.push(i);
      }
    }
  }
  /** The nearest point of the ride to (x, z): { s, lat (+ left), d }, or null if it's more than `R` m off. */
  toPath(x, z, R = 80) {
    const X = this.path.X, C = this.path.C;
    let best = null, bd = R * R;
    for (let r = 0; r <= Math.ceil(R / CELL); r++) {
      for (let gx = Math.floor(x / CELL) - r; gx <= Math.floor(x / CELL) + r; gx++) for (let gz = Math.floor(z / CELL) - r; gz <= Math.floor(z / CELL) + r; gz++) {
        if (Math.max(Math.abs(gx - Math.floor(x / CELL)), Math.abs(gz - Math.floor(z / CELL))) !== r) continue;
        const l = this.pGrid?.get(gx * 100003 + gz);
        if (l) for (const i of l) {
          const ax = X[i * 3], az = X[i * 3 + 2], dx = X[i * 3 + 3] - ax, dz = X[i * 3 + 5] - az, L2 = dx * dx + dz * dz;
          const t = L2 ? clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1) : 0;
          const ex = x - (ax + dx * t), ez = z - (az + dz * t), d2 = ex * ex + ez * ez;
          if (d2 < bd) {
            // lat: + to the left of the way the ride goes (left = (fz, 0, −fx))
            const L = Math.sqrt(L2) || 1;
            bd = d2; best = { s: C[i] + (C[i + 1] - C[i]) * t, lat: (ex * dz - ez * dx) / L, d: Math.sqrt(d2) };
          }
        }
      }
      if (best && best.d <= r * CELL) break;                 // anything not yet looked at is further off
    }
    return best;
  }

  // ------------------------------------------------------------------------------------------ the stations
  /** Each station's platform on the ground, once the ride's laid that far: which side, how long, and where the train
   *  stops (its cab a few metres short of the far end). */
  _stations() {
    const ride = this.ride, P = this.path, st = ride.route.stops, net = this.net;
    for (let i = 0; i < st.length; i++) {
      if (this.stations[i]) continue;
      const sMid = this.P0.stationS[i];
      if (this._idx(sMid + 260) >= this.done && this.done < this.n) break;
      const o = this.frame(sMid, this._f), cx = o.p.x, cz = o.p.z;
      const mine = [];
      for (const f of this.survey?.query('platforms', cx - 230, cz - 230, cx + 230, cz + 230) || []) {
        let s0 = Infinity, s1 = -Infinity, lo = Infinity, hi = -Infinity, n = 0;
        for (let k = 0; k < f.xz.length; k += 2) {
          const q = this.toPath(f.xz[k], f.xz[k + 1], 30);
          if (!q || Math.abs(q.s - sMid) > 260) continue;
          n++; s0 = Math.min(s0, q.s); s1 = Math.max(s1, q.s); lo = Math.min(lo, q.lat); hi = Math.max(hi, q.lat);
        }
        if (n < 2 || s1 - s0 < 25) continue;
        // a platform beside the track ridden: its near edge 1–3.4 m from the track's centre
        const side = lo > 0.6 ? 'L' : hi < -0.6 ? 'R' : null, edge = side === 'L' ? lo : side === 'R' ? -hi : null;
        if (!side || edge > 3.4 || (f.line && edge < 0.9)) continue;
        mine.push({ side, edge: f.line ? edge : edge, s0, s1, layer: f.layer });
      }
      const env = this.envAt(sMid), kind = env === 'tube' ? 'deep' : env === 'box' ? 'sub' : 'surface';
      const info = (() => { try { return ride._info(i); } catch { return {}; } })();
      const S = { i, si: st[i].si, name: info.name || net.stations[st[i].si].n, lines: info.lines || [], depth: info.dep ?? 0, s: sMid, kind, env,
        height: this.kind === 'deep' ? 1.0 : 0.95, first: i === 0, last: i === st.length - 1 };
      if (mine.length) {
        const L = mine.filter((m) => m.side === 'L'), R = mine.filter((m) => m.side === 'R');
        S.side = L.length && R.length ? 'B' : L.length ? 'L' : 'R';
        const all = L.length ? L : R;
        S.s0 = Math.min(...mine.map((m) => m.s0)); S.s1 = Math.max(...mine.map((m) => m.s1));
        S.edge = all.map((m) => m.edge).sort((p, q) => p - q)[Math.floor(all.length / 2)];
        S.surveyed = true;
      } else {
        S.side = 'L'; S.edge = this.kind === 'deep' ? 1.55 : 1.62;
        const len = platLen(this.L, this.kind);
        S.s1 = Math.min(P.len + 150, sMid + len / 2); S.s0 = S.s1 - len;
        S.surveyed = false;
      }
      S.edge = clamp(S.edge, 1.3, 2.2);
      {                                                   // what the platform's mostly in
        const c = [0, 0, 0, 0];
        for (let s = Math.max(0, S.s0); s <= Math.min(P.len, S.s1); s += 5) c[ENV.indexOf(this.envAt(s))]++;
        const e = c[TUBE] >= c[BOX] && c[TUBE] > c[OPEN] + c[BRIDGE] ? 'tube' : c[BOX] > c[OPEN] + c[BRIDGE] ? 'box' : null;
        S.env = e || (c[BRIDGE] > c[OPEN] ? 'bridge' : 'open');
        S.kind = e === 'tube' ? 'deep' : e === 'box' ? 'sub' : 'surface';
      }
      // the train stops with its cab near the platform's far end (the way it's going)
      S.stop = clamp(S.s1 - 7, S.s0 + 20, S.s1);
      this.stations[i] = S;
      ride._restop?.(i, S);
    }
  }

  // ------------------------------------------------------------------------------------------ what builders use
  frame(s, o = this._f) {
    const P = this.path;
    P.at(s + 1.5, this._a); P.at(s - 1.5, this._b);
    o.f.subVectors(this._a, this._b);
    if (o.f.lengthSq() < 1e-9) o.f.set(1, 0, 0);
    o.f.normalize();
    o.l.set(o.f.z, 0, -o.f.x);
    if (o.l.lengthSq() < 1e-9) o.l.set(0, 0, -1);
    o.l.normalize();
    o.u.crossVectors(o.f, o.l).normalize();
    P.at(s, o.p); o.p.y -= AXIS_DROP;
    return o;
  }
  place(s, lat, h, v = new V()) {
    const o = this.frame(s, this._f);
    return v.copy(o.p).addScaledVector(o.l, lat).addScaledVector(o.u, h);
  }
  matrixAt(s, lat, h, m = new THREE.Matrix4()) {
    const o = this.frame(s, this._f);
    const p = this._a.copy(o.p).addScaledVector(o.l, lat).addScaledVector(o.u, h);
    const r = this._b.copy(o.l).negate();
    return m.makeBasis(o.f, o.u, r).setPosition(p);
  }
  /** A cross-section swept along the ride from s0 to s1:
   *   profile: [[lat, h], …] (the order sets which way it faces: left to right along the bottom faces up)
   *   step (m, default 2), closed (join the last point to the first), uScale (m per u, along the profile, default 1),
   *   vScale (m per v, along the ride, default 1: v is s itself, so textures run on unbroken from chunk to chunk),
   *   at(s) → { lat, h } (optional: moves the whole section, e.g. a wall that steps out), colors: [[r, g, b], …] per profile point.
   *  Returns a BufferGeometry (position, normal, uv[, color], index). */
  sweep({ s0, s1, profile, step = 2, closed = false, uScale = 1, vScale = 1, shift, colors, light }) {
    const m = profile.length, segs = Math.max(1, Math.ceil((s1 - s0) / step)), cols = closed ? m + 1 : m;
    const pos = new Float32Array((segs + 1) * cols * 3), nrm = new Float32Array(pos.length), uv = new Float32Array((segs + 1) * cols * 2);
    const col = colors ? new Float32Array(pos.length) : null;
    // light (for materials made with lit()): [daylight, lamps] at each s, a function of s, or by place (lightAt)
    const lt = light === false ? null : new Float32Array((segs + 1) * cols * 2);
    const lf = typeof light === 'function' ? light : Array.isArray(light) ? () => light : (s) => this.lightAt(s);
    // the profile's own normals (2D) and lengths
    const pn = [], pu = [0];
    for (let k = 0; k < cols; k++) {
      const a = profile[(k - 1 + m) % m], b = profile[k % m], c = profile[(k + 1) % m];
      const t1 = k > 0 || closed ? [b[0] - a[0], b[1] - a[1]] : null, t2 = k < cols - 1 || closed ? [c[0] - b[0], c[1] - b[1]] : null;
      let tx = (t1 ? t1[0] / (Math.hypot(...t1) || 1) : 0) + (t2 ? t2[0] / (Math.hypot(...t2) || 1) : 0);
      let ty = (t1 ? t1[1] / (Math.hypot(...t1) || 1) : 0) + (t2 ? t2[1] / (Math.hypot(...t2) || 1) : 0);
      const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      pn.push([ty, -tx]);
      if (k) pu.push(pu[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const o = { p: new V(), f: new V(), l: new V(), u: new V() };
    for (let i = 0; i <= segs; i++) {
      const s = s0 + ((s1 - s0) * i) / segs;
      this.frame(s, o);
      const sh = shift ? shift(s) : null, L = lt ? lf(s) : null;
      if (lt) for (let k = 0; k < cols; k++) { lt[(i * cols + k) * 2] = L[0]; lt[(i * cols + k) * 2 + 1] = L[1]; }
      for (let k = 0; k < cols; k++) {
        const [lat, h] = profile[k % m], q = ((i * cols) + k) * 3, la = lat + (sh?.lat || 0), hh = h + (sh?.h || 0);
        pos[q] = o.p.x + o.l.x * la + o.u.x * hh; pos[q + 1] = o.p.y + o.l.y * la + o.u.y * hh; pos[q + 2] = o.p.z + o.l.z * la + o.u.z * hh;
        const [nl, nh] = pn[k];
        nrm[q] = o.l.x * nl + o.u.x * nh; nrm[q + 1] = o.l.y * nl + o.u.y * nh; nrm[q + 2] = o.l.z * nl + o.u.z * nh;
        uv[(i * cols + k) * 2] = pu[k] / uScale; uv[(i * cols + k) * 2 + 1] = s / vScale;
        if (col) { const c = colors[k % m]; col[q] = c[0]; col[q + 1] = c[1]; col[q + 2] = c[2]; }
      }
    }
    const idx = new Uint32Array(segs * (cols - 1) * 6);
    let t = 0;
    for (let i = 0; i < segs; i++) for (let k = 0; k < cols - 1; k++) {
      const a = i * cols + k, b = a + 1, c = a + cols, d = c + 1;
      // faces the profile's normal side: (b − a) × (c − a) = along the profile × forward
      idx[t++] = a; idx[t++] = b; idx[t++] = c; idx[t++] = b; idx[t++] = d; idx[t++] = c;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (lt) g.setAttribute('light', new THREE.BufferAttribute(lt, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return g;
  }
  envAt(s) { return ENV[this.env[this._idx(s)]]; }
  /** Is the track laid at s yet (so envAt, railAt… say what's really there)? */
  laid(s) { return this._idx(s) < this.done; }
  openAt(s) { const i = this._idx(s); return this.open[i]; }
  railAt(s) { return this.path.at(s, this._a).y - AXIS_DROP; }
  groundAt(s) { return this.ground[this._idx(s)]; }
  terrain(x, z) { const h = this.survey?.terrain(x, z); return h ?? this.D.groundAt(x, z); }
  mat(key, make) { if (!this.mats.has(key)) this.mats.set(key, make(THREE)); return this.mats.get(key); }
  tex(key, make) { if (!this.texs.has(key)) this.texs.set(key, make(THREE)); return this.texs.get(key); }
  /** How lit the ride is by a station at s: 1 on a platform, easing off over 25 m past its ends (underground ones). */
  litAt(s) {
    let lit = 0;
    for (const S of this.stations) {
      if (!S || S.kind === 'surface') continue;
      const d = s < S.s0 ? S.s0 - s : s > S.s1 ? s - S.s1 : 0;
      lit = Math.max(lit, clamp(1 - d / 25, 0, 1));
    }
    return lit;
  }

  // ------------------------------------------------------------------------------------------ each frame
  /** Build what's needed round s (the cab's place), light it, tell the builders. `sync`: build everything in view
   *  now (a jump to the next station, the first frame). */
  update(s, { v = 0, dt = 0, now = performance.now(), cam, sync = false, view = 'cab' } = {}) {
    const P = this.path;
    // laid far enough ahead? (the tiles come in behind the scenes; a jump ahead lays what's there)
    const need = s + AHEAD_OPEN + 400;
    if (this._idx(need) >= this.done && this.done < this.n) this._advance(false);
    if (this._idx(s + MUST + 300) >= this.done && this.done < this.n) this._advance(true, s + MUST + 600);
    const open = this.openAt(s), env = this.envAt(s);
    // how far ahead to build: a tunnel's far end may let daylight in
    let ahead = AHEAD_TUBE;
    if (open > 0.5) ahead = AHEAD_OPEN;
    else for (const sp of this.spans) if (sp.s0 > s && sp.s0 < s + AHEAD_TUBE && (sp.env === 'open' || sp.env === 'bridge')) { ahead = Math.min(AHEAD_OPEN, sp.s0 - s + 500); break; }
    const k0 = Math.floor((s - BEHIND) / CHUNK), k1 = Math.floor((s + ahead) / CHUNK);
    for (const [k, c] of this.chunks) if (k < k0 - 1 || k > k1 + 1) this._drop(c);
    if (this.survey) {                                    // built before its tiles came: again, out of sight ahead
      const R = this.survey.reach();
      for (const c of [...this.chunks.values()]) if (c.early && R >= c.s1 + 300 && c.s0 > s + 300) this._drop(c);
    }
    const t0 = performance.now();
    for (let k = Math.floor(s / CHUNK); k <= k1; k++) this._ensure(k, s, t0, sync);
    for (let k = Math.floor(s / CHUNK) - 1; k >= k0; k--) this._ensure(k, s, t0, sync);
    // light: daylight outside, the station's lights on its platforms, the headlights always
    const lit = this.litAt(s);
    this._atmos(open, lit);
    const o = this.frame(s + 0.4, this._f);
    this.headlight.position.copy(o.p).addScaledVector(o.u, 1.0).addScaledVector(o.f, 0.2);
    this.headlight.target.position.copy(o.p).addScaledVector(o.f, 45).addScaledVector(o.u, -0.6);
    this.headlight.target.updateMatrixWorld();
    const u = { s, v, dt, now, cam, open, lit, env, view };
    for (const b of this.builders) { try { b.update?.(u); } catch (e) { this._fail(b, e); } }
  }
  _ensure(k, s, t0, sync) {
    if (this.chunks.has(k)) return;
    const s0 = k * CHUNK, s1 = s0 + CHUNK;
    if (s1 < -220 || s0 > this.path.len + 220) return;
    const must = sync || s0 < s + MUST;
    if (!must && performance.now() - t0 > BUDGET) return;
    // laid? (a chunk ahead of what's surveyed waits for its tiles, unless it's needed now)
    if (this._idx(s1 + 60) >= this.done && this.done < this.n) {
      if (!must) return;
      this._advance(true, s1 + 400);
    }
    // built before its tiles came (needed now, or after a jump): built again when they're in, if still well ahead
    const early = !!this.survey && !this.survey.closed && this.survey.reach() < s1 + 300;
    const g = new THREE.Group(), c = { k, s0, s1, group: g, early };
    for (const b of this.builders) {
      const tb = performance.now();
      try { const obj = b.build({ k, s0, s1 }); if (obj) g.add(obj); } catch (e) { this._fail(b, e); }
      // ms per chunk, per builder (the last 200): __tt.cab.ride.world.stats
      const st = (this.stats ||= {})[b.name] ||= [];
      st.push(+(performance.now() - tb).toFixed(2)); if (st.length > 200) st.shift();
    }
    g.name = 'chunk ' + k;
    this.group.add(g);
    this.chunks.set(k, c);
  }
  _drop(c) {
    this.group.remove(c.group);
    c.group.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();                 // its instance buffers
    });
    this.chunks.delete(c.k);
  }
  _fail(b, e) {
    console.warn(`cab world: the ${b.name} builder failed`, e);
    b.fails = (b.fails || 0) + 1;
    if (b.fails > 3) this.builders = this.builders.filter((x) => x !== b);
  }
  /** Drop every chunk (to be built again: the view changed, or a builder wants a fresh start). */
  rebuild() { for (const c of [...this.chunks.values()]) this._drop(c); }

  // ------------------------------------------------------------------------------------------ light and air
  /** Take over the 3D view's lights, fog and sky for the ride (enter), or give them back (leave). */
  enter() {
    const D = this.D, sc = D.scene;
    if (this.saved) return;
    this.saved = { bg: sc.background, fog: { c: sc.fog.color.clone(), n: sc.fog.near, f: sc.fog.far }, lights: [] };
    sc.traverse((o) => { if (o.isLight && o !== this.headlight) this.saved.lights.push([o, o.intensity]); });
    // the 3D view's sun and sky are daylight everywhere, the haze outside: materials lit by place (cabLit) take them
    // only where they're out in it
    sc.background = this.haze;
    sc.fog.color.copy(this.haze); sc.fog.near = 160; sc.fog.far = 1900;
    this.group.visible = true;
  }
  leave() {
    const s = this.saved, sc = this.D.scene;
    if (!s) return;
    sc.background = s.bg; sc.fog.color.copy(s.fog.c); sc.fog.near = s.fog.n; sc.fog.far = s.fog.f;
    for (const [l, i] of s.lights) l.intensity = i;
    this.saved = null;
    this.group.visible = false;
    this.trainLight.value.set(1, 0);                  // the X-ray view lights the train as the 3D view does
  }
  _atmos(open, lit) {
    if (!this.saved) return;
    this.trainLight.value.set(open, lit);
    this.headlight.intensity = this.headlightPower;
  }

  dispose() {
    this.survey?.close();
    for (const c of [...this.chunks.values()]) this._drop(c);
    for (const b of this.builders) { try { b.dispose?.(); } catch {} }
    for (const m of this.mats.values()) (Array.isArray(m) ? m : [m]).forEach((x) => x?.dispose?.());
    for (const t of this.texs.values()) t?.dispose?.();
    this.leave();
    this.group.parent?.remove(this.group);
  }
}

// ------------------------------------------------------------------------------------------------ light by place
// The sun and sky (the 3D view's lights) light everything as if outside. A material patched with cabLit() takes
// them only as far as its `light` says, per vertex (x: daylight 0…1, y: lamp light 0…1, the station's lights): deep
// in a tunnel x is 0, so there only the train's headlights (a spot light, never scaled) and what glows (emissive)
// are seen; the haze (fog) is daylight's too. So a tunnel is dark wherever the camera is, and the daylit world
// beyond a portal stays bright seen from inside it.
const LFB = THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );',
  'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= vLight.x;');
const FOGF = THREE.ShaderChunk.fog_fragment.replace('fogColor, fogFactor );', 'fogColor, fogFactor * vLight.x );');
if (LFB === THREE.ShaderChunk.lights_fragment_begin || FOGF === THREE.ShaderChunk.fog_fragment) console.warn('cab world: three.js shader chunks changed: cabLit lights everything as daylight');
/** Patch a Mesh{Standard,Physical,Lambert,Phong}Material (in place) to be lit by place: from the geometry's `light`
 *  attribute (vec2; an InstancedBufferAttribute works too), or, given `uniform` ({ value: Vector2 }), the same for
 *  every vertex (the train). `lampIrr`: { value: Color }, the lamps' light at y = 1. */
export function cabLit(mat, lampIrr, uniform = null) {
  if (mat.userData.cabLit) return mat;
  const prev = mat.onBeforeCompile, own = Object.hasOwn(mat, 'customProgramCacheKey') ? mat.customProgramCacheKey.bind(mat) : null;
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    sh.uniforms.lampIrr = lampIrr;
    if (uniform) sh.uniforms.cabLight = uniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${uniform ? 'uniform vec2 cabLight;' : 'attribute vec2 light;'}\nvarying vec2 vLight;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n\tvLight = ${uniform ? 'cabLight' : 'light'};`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLight;\nuniform vec3 lampIrr;')
      .replace('#include <lights_fragment_begin>', LFB)
      .replace('#include <lights_fragment_maps>', '#if defined( RE_IndirectDiffuse )\n\tirradiance = irradiance * vLight.x + vLight.y * lampIrr;\n#endif\n#include <lights_fragment_maps>')
      .replace('#include <fog_fragment>', FOGF);
  };
  mat.customProgramCacheKey = () => (own ? own() : prev ? prev.toString() : '') + (uniform ? '|cablitU' : '|cablit');
  mat.userData.cabLit = true;
  mat.needsUpdate = true;
  return mat;
}

// ------------------------------------------------------------------------------------------------ helpers
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** A point on the path s m along (beyond either end: straight on), as cabride.js's ridePath. */
function atFor(X, C, n, len) {
  return (s, out) => {
    let lo = 0, hi = n - 1;
    if (s <= 0) { lo = 0; hi = 1; } else if (s >= len) { lo = n - 2; hi = n - 1; } else {
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (C[m] <= s) lo = m; else hi = m; }
    }
    const t = C[hi] > C[lo] ? (s - C[lo]) / (C[hi] - C[lo]) : 0;
    return out.set(X[lo * 3] + (X[hi * 3] - X[lo * 3]) * t, X[lo * 3 + 1] + (X[hi * 3 + 1] - X[lo * 3 + 1]) * t, X[lo * 3 + 2] + (X[hi * 3 + 2] - X[lo * 3 + 2]) * t);
  };
}
/** Runs of equal values: fn(value, j0, j1) for each [j0, j1). */
function runs(a, fn) {
  let j0 = 0;
  for (let j = 1; j <= a.length; j++) if (j === a.length || a[j] !== a[j0]) { fn(a[j0], j0, j); j0 = j; }
}
function boxSmooth(a, w) {
  const n = a.length, S = new Float64Array(n + 1), out = new Float32Array(n);
  for (let i = 0; i < n; i++) S[i + 1] = S[i] + a[i];
  for (let i = 0; i < n; i++) { const lo = Math.max(0, i - w), hi = Math.min(n, i + w + 1); out[i] = (S[hi] - S[lo]) / (hi - lo); }
  return out;
}
function median(a, w) {
  const n = a.length, out = new Float32Array(n), buf = [];
  for (let i = 0; i < n; i++) {
    buf.length = 0;
    for (let k = Math.max(0, i - w); k <= Math.min(n - 1, i + w); k++) buf.push(a[k]);
    buf.sort((p, q) => p - q);
    out[i] = buf[buf.length >> 1];
  }
  return out;
}
/** NaN gaps: bridged straight where short (≤ `maxGap` points) with a value either side, else eased to 0 (the line). */
function fillGaps(raw, maxGap, before) {
  const n = raw.length, out = new Float32Array(n);
  let last = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && isNaN(raw[i])) continue;
    const gap0 = last + 1, gap1 = i;                         // NaN run [gap0, gap1)
    if (gap1 > gap0) {
      const A = last >= 0 ? raw[last] : (before ?? NaN), B = i < n ? raw[i] : NaN;
      for (let j = gap0; j < gap1; j++) {
        if (!isNaN(A) && !isNaN(B) && gap1 - gap0 <= maxGap) out[j] = A + (B - A) * (j - gap0 + 1) / (gap1 - gap0 + 1);
        else {
          const dA = isNaN(A) ? Infinity : j - gap0 + 1, dB = isNaN(B) ? Infinity : gap1 - j;
          const k = Math.max(0, 1 - Math.min(dA, dB) / 40);
          out[j] = (dA <= dB ? (isNaN(A) ? 0 : A) : (isNaN(B) ? 0 : B)) * k;
        }
      }
    }
    if (i < n) { out[i] = raw[i]; last = i; }
  }
  return out;
}
