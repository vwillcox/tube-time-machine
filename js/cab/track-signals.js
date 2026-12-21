// The cab ride's signals (part of the track builder, js/cab/track.js): colour-light signals on the left, one just
// past each station's far end (the starter) and one every 300–600 m between. Low on the wall in a tube, on the wall
// of a covered way, on a post in the open. Their lenses glow (unlit, unfogged) with a soft halo that keeps a few
// pixels wide however far off, so a signal reads from a long way down a dark tunnel. Aspects: green ahead of the
// train; red behind it (it's in that section), and a station's starter shows red while the train stands there.
import { merge, glowTex, hash, lightAll } from './track-kit.js';
import { AXIS_DROP } from './world.js';

const ON = { red: [1, 0.09, 0.04], yellow: [1, 0.66, 0.08], green: [0.15, 1, 0.55] };
const SPACING = 470;

export class Signals {
  constructor(w) {
    this.w = w; this.live = [];
    const T = w.THREE;
    this.v = new T.Vector3(); this.c = new T.Vector3(); this.m = new T.Matrix4(); this.m2 = new T.Matrix4();
    this.aspects = w.kind === 'rail' ? ['green', 'yellow', 'red'] : ['green', 'red'];   // top to bottom
  }
  _mats() {
    if (this.M) return this.M;
    const w = this.w;
    const body = w.mat('track-signal-body', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.7 })));
    const post = w.mat('track-signal-post', (T) => w.lit(new T.MeshStandardMaterial({ color: 0x6b6d68, roughness: 0.8, metalness: 0.3 })));
    const lens = {}, glow = {};
    for (const k of Object.keys(ON)) {
      lens[k] = w.mat('track-signal-lens-' + k, (T) => new T.MeshBasicMaterial({ color: new T.Color(...ON[k]), toneMapped: false, fog: false }));
      glow[k] = w.mat('track-signal-glow-' + k, (T) => new T.SpriteMaterial({ map: w.tex('track-glow', glowTex), color: new T.Color(...ON[k]),
        blending: T.AdditiveBlending, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
    }
    lens.off = w.mat('track-signal-lens-off', (T) => new T.MeshBasicMaterial({ color: 0x0b0b0b, fog: false }));
    return (this.M = { body, post, lens, glow });
  }
  _lensGeo() {
    if (this.lg) return this.lg;
    const T = this.w.THREE, g = new T.CircleGeometry(0.075, 16);
    g.rotateY(-Math.PI / 2);                       // faces back down the line (−x), at the trains coming
    g.userData.shared = true;
    return (this.lg = g);
  }
  /** Where the signals in [s0, s1) are: [{ s, S (the station it starts from, or null) }]. */
  places(s0, s1) {
    const w = this.w, st = w.stations.filter(Boolean), out = [];
    for (const S of st) { const s = S.s1 + 6; if (s >= s0 && s < s1 && !S.last && !S.ghost) out.push({ s, S }); }
    for (let n = Math.floor(s0 / SPACING) - 1; n <= Math.ceil(s1 / SPACING); n++) {
      const s = n * SPACING + SPACING / 2 + (hash(n * 3 + 1) - 0.5) * 200;
      if (s < s0 || s >= s1 || s < 30 || s > w.path.len - 30) continue;
      if (st.some((S) => s > S.s0 - 140 && s < S.s1 + 160)) continue;
      out.push({ s, S: null });
    }
    return out;
  }
  /** Add the signals in [s0, s1) to the chunk's group g. tracks: the other tracks ({ a, b, lat(s) }) — where one runs
   *  close on the left (no room for a post), the signal hangs over the six-foot from a gantry outside them all. */
  build(g, s0, s1, L, tracks = []) {
    const w = this.w, T = w.THREE, M = this._mats(), lg = this._lensGeo();
    const places = this.places(s0, s1);
    if (!places.length) return;
    const parts = [], posts = [], sigs = [], na = this.aspects.length;
    const hh = na * 0.25 + 0.12;                     // the head's height
    for (const p of places) {
      const env = w.envAt(p.s);
      // where the head is: low on a tube's wall, on a covered way's wall, up a post in the open
      let lat, h, gantry = null;
      if (env === 'tube') { const r = w.tube.r; h = 0.55; lat = Math.sqrt(Math.max(0.5, r * r - (h - AXIS_DROP) ** 2)) - 0.3; }
      else if (env === 'box') { lat = 1.95; h = 2.2; }
      else {
        lat = 2.45; h = 3.3;
        // the tracks on the left here (nearest first), and the outermost of those that run alongside together
        const left = tracks.filter((t) => p.s >= t.a && p.s <= t.b).map((t) => t.lat(p.s)).filter((l) => l > 1.2 && l < 26).sort((x, y) => x - y);
        if (left.length && left[0] < 4.7) {
          let hi = left[0];
          for (const l of left) if (l - hi <= 6.2) hi = l;
          lat = left[0] / 2; h = 5.45; gantry = hi + 2.6;
        }
      }
      const base = w.matrixAt(p.s, lat, h, new T.Matrix4());
      const box = (sx, sy, sz, x, y, z, into = parts) => { const b = new T.BoxGeometry(sx, sy, sz); b.translate(x, y, z); b.applyMatrix4(base); into.push(b); };
      box(0.2, hh, 0.32, 0, 0, 0);                                         // the head
      box(0.22, hh + 0.1, 0.5, 0.11, 0, 0);                                // its backplate
      const ly = (i) => ((na - 1) / 2 - i) * 0.25;                       // lens i's height on the head
      for (let i = 0; i < na; i++) box(0.12, 0.02, 0.22, -0.16, ly(i) + 0.09, 0);   // visors
      if (env === 'tube') box(0.08, 0.06, 0.4, 0.05, -0.1, -0.35, posts);    // a bracket to the wall
      else if (env === 'box') box(0.08, 0.06, 0.35, 0.05, 0, -0.33, posts);
      else if (gantry !== null) {
        // a post outside the tracks, a beam over them to the head, and a hanger down to it
        const d = gantry - lat, top = hh / 2 + 0.45;
        const c = new T.CylinderGeometry(0.1, 0.13, h + top + 0.6, 8); c.translate(0.15, (top - h - 0.6) / 2, -d); c.applyMatrix4(base); posts.push(c);
        box(0.2, 0.25, d + 0.3, 0.15, top, -d / 2 + 0.1, posts);
        box(0.08, 0.45, 0.08, 0.12, hh / 2 + 0.22, 0, posts);
      } else {
        const c = new T.CylinderGeometry(0.06, 0.08, h + 0.6, 8); c.translate(0.1, -(h + 0.6) / 2 - hh / 2 + 0.2, 0); c.applyMatrix4(base); posts.push(c);
        box(0.3, 0.06, 0.6, 0.1, -hh / 2 - 0.15, 0, posts);               // a little platform under the head
      }
      // the lenses, top to bottom
      const lenses = [];
      for (let i = 0; i < na; i++) {
        const m = new T.Mesh(lg, M.lens.off);
        m.matrixAutoUpdate = false;
        m.matrix.copy(base).multiply(this.m2.makeTranslation(-0.101, ly(i), 0));
        lenses.push(m); g.add(m);
      }
      const glow = new T.Sprite(M.glow.green);
      glow.geometry.userData.shared = true;
      glow.matrixAutoUpdate = true;
      sigs.push({ s: p.s, S: p.S, lenses, glow, asp: null, base });
      g.add(glow);
      this._set(sigs[sigs.length - 1], 'green');
    }
    const body = merge(T, parts), post = merge(T, posts);
    if (body) g.add(new T.Mesh(lightAll(T, body, L(places[0].s)), M.body));
    if (post) g.add(new T.Mesh(lightAll(T, post, L(places[0].s)), M.post));
    this.live.push({ g, sigs });
  }
  _set(sg, asp) {
    const M = this.M, i = this.aspects.indexOf(asp);
    sg.lenses.forEach((m, k) => { m.material = k === i ? M.lens[asp] : M.lens.off; });
    sg.glow.material = M.glow[asp];
    const lm = sg.lenses[i].matrix;
    sg.glow.position.setFromMatrixPosition(lm);
    // a touch in front of the lens, back down the line
    this.v.setFromMatrixColumn(lm, 0); sg.glow.position.addScaledVector(this.v, -0.06);
    sg.asp = asp;
  }
  update({ s, v, cam }) {
    if (!this.live.length) return;
    this.live = this.live.filter((e) => e.g.parent && e.g.parent.parent);
    if (cam) cam.getWorldPosition(this.c);
    for (const e of this.live) for (const sg of e.sigs) {
      const d = sg.s - s;
      let asp = 'green';
      if (d < -1 && d > -700) asp = 'red';
      else if (sg.S && Math.abs(v) < 0.3 && s > sg.S.s0 - 30 && s < sg.S.s1 + 2) asp = 'red';
      else if (this.aspects.length > 2 && d > 0 && sg.next === 'red') asp = 'yellow';
      if (asp !== sg.asp) this._set(sg, asp);
      // the halo: a few pixels wide however far off
      if (cam) {
        const dd = sg.glow.position.distanceTo(this.c);
        sg.glow.scale.setScalar(Math.min(7, 0.35 + dd * 0.011));
      }
    }
  }
  dispose() { this.lg?.dispose(); this.live = []; }
}
