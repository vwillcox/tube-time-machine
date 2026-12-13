// Rolling stock gallery: turn the Underground's trains round in a little three.js viewer, read their facts,
// line them up to scale (deep tube vs sub-surface vs main line), and jump to where each one runs.
//
// The models are models/stock/*.glb (built in Blender by tools/stock/, loaded through js/stock3d.js).
// three.js and the models load only when the gallery opens. The viewer draws only while it's being moved or
// the turntable is turning, stops while the tab is hidden, and frees its WebGL context when the sheet closes.
import { loadStock, stockFor } from '../stock.js';

const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6 3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3l1.6 2.4h-2.3L15.7 18H8.3l-1.6 2.4H4.4L6 18a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm0 2a1 1 0 0 0-1 1v5h6V5Zm7 0v6h6V6a1 1 0 0 0-1-1ZM7 13.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm10 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z"/></svg>';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const FAMILY = { deep: 'Deep-level tube', subsurface: 'Sub-surface', mainline: 'Main line', light: 'Light metro', steam: 'Steam', electric: 'Early electric' };
const TUNNEL_D = 3.56;       // m: the usual bored tube tunnel (11 ft 8¼ in)

let hub = null;
let S = null;                // the open gallery's state, null when closed
let hlTimer = 0;             // outlives the sheet, as the highlight does: a reopened gallery must not cut a new one short

export default function setup(h) {
  hub = h;
  hub.css('css/features/stockgallery.css');
  hub.register({ id: 'stockgallery', group: 'explore', order: 30, title: 'Rolling stock gallery', icon: ICON,
    blurb: 'Spin the trains round, compare them to scale, and see where they run', open });
}

// ------------------------------------------------------------------------------------- the sheet
async function open() {
  const sheet = hub.sheet({ id: 'stockgallery', title: 'Rolling stock gallery', wide: true, onClose: close });
  sheet.body.innerHTML = `
    <div class="sg-view" aria-label="3D model viewer: drag to turn, pinch or scroll to zoom">
      <div class="sg-status" role="status">Loading the trains…</div>
      <div class="sg-labels" hidden></div>
      <div class="sg-tools">
        <div class="sg-seg" role="group" aria-label="View">
          <button type="button" data-v="train" aria-pressed="true">Train</button>
          <button type="button" data-v="scale" aria-pressed="false">To scale</button>
        </div>
        <button type="button" class="sg-spin" aria-pressed="true" title="Turntable" aria-label="Turntable"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path fill="currentColor" d="M20.5 3.5v6h-6z"/></svg></button>
      </div>
    </div>
    <div class="sg-strip" role="listbox" aria-label="Choose a train"></div>
    <div class="sg-facts" aria-live="polite"></div>`;
  const st = S = { sheet, view: sheet.body.querySelector('.sg-view'), id: null, mode: 'train', spin: true, raf: 0,
    disposed: false, held: [], scaleHeld: [] };
  try {
    const [THREE, { OrbitControls }, { RoomEnvironment }, stock3d] = await Promise.all([
      import('three'), import('three/addons/controls/OrbitControls.js'),
      import('three/addons/environments/RoomEnvironment.js'), import('../stock3d.js')]);
    if (st.disposed) return;
    Object.assign(st, { THREE, stock3d });
    const [index] = await Promise.all([stock3d.stockIndex(), loadStock()]);
    if (st.disposed) return;
    if (!index) throw new Error('no index');
    st.index = index;
    st.ids = Object.keys(index.stocks).sort((a, b) => (index.stocks[a].years?.[0] ?? 0) - (index.stocks[b].years?.[0] ?? 0));
    initViewer(st, OrbitControls, RoomEnvironment);
    drawStrip(st);
    const want = hub.store.get('stockgallery:last', null);
    select(st, st.ids.includes(want) ? want : (st.ids.includes('2009') ? '2009' : st.ids[0]));
  } catch (e) {
    console.error('[stockgallery]', e);
    if (!st.disposed) st.view.querySelector('.sg-status').textContent = 'Sorry, the trains could not be loaded.';
  }
}

function close() {
  const st = S;
  if (!st) return;
  S = null;
  st.disposed = true;
  cancelAnimationFrame(st.raf);
  clearTimeout(st.idle);
  st.cleanup?.forEach((fn) => { try { fn(); } catch {} });
  for (const m of [...st.held, ...st.scaleHeld]) st.stock3d?.releaseStockModel(m);
  if (st.renderer) {
    st.scene?.traverse((o) => {
      if (o.userData.own) { o.geometry?.dispose(); [].concat(o.material || []).forEach((m) => { m.map?.dispose(); m.dispose(); }); }
      if (o.userData.shadow) { o.geometry.dispose(); o.material.dispose(); }
    });
    st.shadowTex?.dispose();
    st.env?.dispose();
    st.controls?.dispose();
    st.renderer.dispose();
    st.renderer.forceContextLoss();
    st.renderer.domElement.remove();
  }
}

// ------------------------------------------------------------------------------------- the viewer
function initViewer(st, OrbitControls, RoomEnvironment) {
  const { THREE } = st;
  const renderer = st.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  st.view.prepend(renderer.domElement);
  const scene = st.scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1b1e24);
  const pm = new THREE.PMREMGenerator(renderer);
  st.env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  pm.dispose();
  scene.environment = st.env;
  scene.environmentIntensity = 0.9;
  const sun = new THREE.DirectionalLight(0xfff4e6, 1.6);
  sun.position.set(6, 10, 7);
  scene.add(sun);
  const cam = st.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
  const controls = st.controls = new OrbitControls(cam, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.minDistance = 3;
  controls.maxDistance = 80;
  controls.autoRotateSpeed = -0.7;
  controls.autoRotate = st.spin;
  controls.addEventListener('change', () => kick(st));
  controls.addEventListener('start', () => { controls.autoRotate = false; clearTimeout(st.idle); });
  controls.addEventListener('end', () => {
    clearTimeout(st.idle);
    st.idle = setTimeout(() => { if (st.spin && st.mode === 'train') { controls.autoRotate = true; kick(st); } }, 7000);
  });

  // ground: a soft pool of light, and a blurred shadow under the train
  const ground = own(new THREE.Mesh(new THREE.CircleGeometry(40, 64).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: radial(THREE, 'rgba(70,76,88,1)', 'rgba(27,30,36,1)'), depthWrite: false })));
  ground.position.y = -0.002;
  scene.add(ground);
  st.shadowTex = blob(THREE);
  st.train = new THREE.Group();
  st.scale = new THREE.Group();
  st.scale.visible = false;
  scene.add(st.train, st.scale);

  const ro = new ResizeObserver(() => resize(st));
  ro.observe(st.view);
  const vis = () => { if (document.hidden) { cancelAnimationFrame(st.raf); st.raf = 0; } else kick(st); };
  document.addEventListener('visibilitychange', vis);
  st.cleanup = [() => ro.disconnect(), () => document.removeEventListener('visibilitychange', vis)];

  st.view.querySelector('.sg-spin').addEventListener('click', (e) => {
    st.spin = !st.spin;
    e.currentTarget.setAttribute('aria-pressed', st.spin);
    controls.autoRotate = st.spin && st.mode === 'train';
    kick(st);
  });
  st.view.querySelectorAll('.sg-seg button').forEach((b) => b.addEventListener('click', () => setMode(st, b.dataset.v)));
  resize(st);
}

function own(o) { o.userData.own = true; return o; }

function radial(THREE, inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, inner);
  gr.addColorStop(1, outer);
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A soft rounded-rectangle shadow, stretched under each car. */
function blob(THREE) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.filter = 'blur(9px)';
  g.fillStyle = 'rgba(0,0,0,0.85)';
  g.beginPath();
  g.roundRect(22, 16, 212, 32, 14);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function resize(st) {
  const r = st.view.getBoundingClientRect();
  if (!r.width || !r.height) return;
  st.renderer.setSize(r.width, r.height, false);
  st.camera.aspect = r.width / r.height;
  st.camera.updateProjectionMatrix();
  kick(st);
}

/** Ask for a frame. Frames keep coming only while something moves (damping, the turntable). */
function kick(st) {
  if (st.disposed || st.raf || document.hidden || !st.renderer) return;
  st.raf = requestAnimationFrame(() => {
    st.raf = 0;
    // a hidden sheet (Map archive mode) draws nothing: the ResizeObserver asks again when it comes back
    if (st.disposed || !st.view.offsetWidth) return;
    const moved = st.controls.update();
    st.renderer.render(st.scene, st.camera);
    if (st.mode === 'scale') placeLabels(st);
    if (moved || st.controls.autoRotate) kick(st);
  });
}

function carMesh(st, part, m, x, flip) {
  const { THREE } = st;
  const g = new THREE.Group();
  const mesh = new THREE.Mesh(m[part].geometry, m[part].material);
  g.add(mesh);
  const L = part === 'cab' ? m.cabLength : m.middleLength;
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(L + 0.6, m.width + 1.3).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: st.shadowTex, transparent: true, depthWrite: false, opacity: 0.75 }));
  sh.userData.shadow = true;             // its texture is shared: dispose geometry and material, not the map
  sh.position.y = 0.004;
  g.add(sh);
  g.position.x = x;
  if (flip) g.rotation.y = Math.PI;
  return g;
}

function clearGroup(st, grp) {
  for (const c of [...grp.children]) {
    c.traverse((o) => {
      if (o.userData.shadow) { o.geometry.dispose(); o.material.dispose(); }
      if (o.userData.own) { o.geometry.dispose(); [].concat(o.material).forEach((mm) => mm.dispose()); }
    });
    grp.remove(c);
  }
}

function rails(st, grp, x0, x1) {
  const { THREE } = st;
  const mat = new THREE.MeshStandardMaterial({ color: 0x8c9096, metalness: 0.9, roughness: 0.35 });
  for (const z of [-0.7525, 0.7525]) {
    const r = own(new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.12, 0.07), z < 0 ? mat : mat.clone()));
    r.position.set((x0 + x1) / 2, -0.06, z);
    grp.add(r);
  }
}

async function showTrain(st, id) {
  const { stock3d } = st;
  const status = st.view.querySelector('.sg-status');
  status.hidden = false;
  status.textContent = 'Loading…';
  const m = await stock3d.loadStockModel(id, { lod: 0 });
  if (st.disposed || st.id !== id) { stock3d.releaseStockModel(m); return; }
  for (const old of st.held) stock3d.releaseStockModel(old);
  st.held = [m];
  clearGroup(st, st.train);
  // a cab car and the car behind it, centred
  const total = m.cabLength + m.middleLength;
  const lay = stock3d.trainLayout(m, 2);
  for (const c of lay) st.train.add(carMesh(st, c.part, m, c.x + total / 2, c.flip));
  rails(st, st.train, -total / 2 - 4, total / 2 + 4);
  status.hidden = true;
  st.model = m;
  if (st.mode === 'train') frameTrain(st, true);
  kick(st);
}

function frameTrain(st, reset) {
  const m = st.model;
  if (!m) return;
  const front = (m.cabLength + m.middleLength) / 2;
  const t = st.controls.target;
  t.set(front - 5.5, m.height * 0.45, 0);
  if (reset) {
    const s = (m.height / 2.9) * (st.camera.aspect < 1.4 ? 1.35 : 1);
    st.camera.fov = 32;
    st.camera.position.set(front + 6.5 * s, 2.3 * s, 8 * s);
    st.camera.updateProjectionMatrix();
  }
  st.controls.update();
}

// ---------------------------------------------------------------------------- the to-scale lineup
// one train of each kind; the chosen train stands in for its own kind
const LINEUP = { deep: '2009', subsurface: 'S7', mainline: '345' };
async function showScale(st) {
  const { THREE, stock3d } = st;
  // the chosen train goes by its own name, even one that shares another's model (an S8 isn't relabelled S7)
  const pick = { ...LINEUP };
  const fam = st.index.stocks[st.id]?.family;
  if (fam) pick[fam] = st.id;
  const ids = [...new Set(Object.values(pick).filter((i) => st.index.stocks[i]))];
  ids.sort((a, b) => st.index.stocks[a].height - st.index.stocks[b].height);
  const key = ids.join();
  if (st.scaleIds === key) { if (st.scaleItems) { drawLabels(st); kick(st); } return; }   // same line-up: move the highlight
  st.scaleIds = key;
  const models = await Promise.all(ids.map((i) => stock3d.loadStockModel(i, { lod: 0 })));
  // closed, or another line-up asked for while this one loaded (it must not land on top of that one)
  if (st.disposed || st.scaleIds !== key) { models.forEach((m) => stock3d.releaseStockModel(m)); return; }
  for (const old of st.scaleHeld) stock3d.releaseStockModel(old);
  st.scaleHeld = models;
  clearGroup(st, st.scale);
  // side by side across the view (along z), every cab facing the camera (+x)
  let z = 0;
  st.scaleItems = [];
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x8aa0c8, transparent: true, opacity: 0.55 });
  models.forEach((m, k) => {
    const w = Math.max(m.width, m.info.family === 'deep' ? TUNNEL_D : 0);
    if (k) z += w / 2 + 0.6;
    const car = carMesh(st, 'cab', m, -m.cabLength / 2, false);
    car.position.z = z;
    st.scale.add(car);
    if (m.info.family === 'deep') {
      const ring = own(new THREE.Mesh(new THREE.TorusGeometry(TUNNEL_D / 2, 0.035, 6, 64), k ? ringMat.clone() : ringMat));
      ring.rotation.y = Math.PI / 2;
      ring.position.set(0.25, TUNNEL_D / 2 - 0.42, z);
      st.scale.add(ring);
    }
    st.scaleItems.push({ id: ids[k], z, h: m.height, w: m.width, name: st.index.stocks[ids[k]].name });
    z += w / 2 + 0.6;
  });
  // a person for scale (1.75 m)
  const body = own(new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.1, 4, 10), new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.7 })));
  body.position.set(0.3, 0.75, z + 0.9);
  const head = own(new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), body.material.clone()));
  head.position.set(0.3, 1.62, z + 0.9);
  st.scale.add(body, head);
  st.scaleItems.push({ id: 'person', z: z + 0.9, h: 1.75, w: 0.5, name: 'You (1.75 m)' });
  // the row runs from the first train's far side to just past the person: centre that
  const z0 = -Math.max(models[0].width, models[0].info.family === 'deep' ? TUNNEL_D : 0) / 2;
  st.scaleWidth = z + 1.4 - z0;
  st.scale.position.z = -(z0 + z + 1.4) / 2;
  rails(st, st.scale, -6, 1);
  drawLabels(st);
  if (st.mode === 'scale') frameScale(st);
  kick(st);
}

function frameScale(st) {
  const W = st.scaleWidth || 12;
  const cam = st.camera;
  cam.fov = 10;                                      // long lens: nearly flat, like an elevation drawing
  cam.updateProjectionMatrix();
  const fitW = W / (2 * Math.tan((cam.fov * Math.PI) / 360) * cam.aspect);
  const fitH = 5.2 / (2 * Math.tan((cam.fov * Math.PI) / 360));
  const d = Math.max(fitW, fitH) * 1.22;
  st.controls.target.set(0, 1.75, 0);
  cam.position.set(d, 1.75 + d * 0.05, 0);          // head-on: the profiles are the point (drag to turn)
  st.controls.update();
}

function drawLabels(st) {
  const box = st.view.querySelector('.sg-labels');
  box.innerHTML = st.scaleItems.map((it) => `<span class="sg-label${it.id === st.id ? ' is-on' : ''}" data-id="${esc(it.id)}"><b>${esc(it.name)}</b>${it.id === 'person' ? '' : `<small>${it.h.toFixed(2)} m tall · ${it.w.toFixed(2)} m wide</small>`}</span>`).join('');
  st.labelEls = [...box.children];
}

function placeLabels(st) {
  if (!st.scaleItems || !st.labelEls) return;
  const { THREE } = st;
  const v = new THREE.Vector3();
  const r = st.renderer.domElement.getBoundingClientRect();
  const at = st.scaleItems.map((it) => {
    const up = it.id === 'person';                   // the person's label goes over their head, clear of the trains'
    v.set(0.3, up ? 2.05 : -0.25, it.z + st.scale.position.z).project(st.camera);
    return { up, x: ((v.x + 1) / 2) * r.width, y: ((1 - v.y) / 2) * r.height };
  });
  // the trains' labels: in one row if they fit, else every other one drops below, so the names never run together
  const els = st.labelEls;
  const row = at.map((_, i) => i).filter((i) => !at[i].up && els[i]).sort((a, b) => at[a].x - at[b].x);
  const gap = row.length > 1 ? (at[row[row.length - 1]].x - at[row[0]].x) / (row.length - 1) : r.width;
  for (const i of row) els[i].style.maxWidth = '';
  const tight = row.some((i) => els[i].offsetWidth > gap - 6);
  for (const i of row) els[i].style.maxWidth = `${Math.max(56, (tight ? 2 : 1) * gap - 6)}px`;
  const drop = tight ? Math.max(0, ...row.filter((_, k) => k % 2 === 0).map((i) => els[i].offsetHeight)) + 2 : 0;
  at.forEach((p, i) => {
    const el = els[i];
    if (!el) return;
    const half = el.offsetWidth / 2 + 2;
    const x = Math.max(half, Math.min(r.width - half, p.x));
    const y = p.y + (row.indexOf(i) % 2 === 1 ? drop : 0);
    el.style.transform = `translate(${x}px, ${y}px) translate(-50%, ${p.up ? '-100%' : '0'})`;
  });
}

function setMode(st, mode) {
  if (st.mode === mode || !st.renderer) return;
  st.mode = mode;
  st.view.querySelectorAll('.sg-seg button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === mode));
  st.train.visible = mode === 'train';
  st.scale.visible = mode === 'scale';
  st.view.querySelector('.sg-labels').hidden = mode !== 'scale';
  st.view.querySelector('.sg-spin').hidden = mode !== 'train';
  st.controls.autoRotate = mode === 'train' && st.spin;
  if (mode === 'scale') {
    st.controls.minDistance = 8;
    st.controls.maxDistance = 200;
    if (st.scaleWidth) frameScale(st);
    showScale(st).catch((e) => console.error('[stockgallery]', e));
  } else {
    st.controls.minDistance = 3;
    st.controls.maxDistance = 80;
    frameTrain(st, true);
  }
  kick(st);
}

// ---------------------------------------------------------------------------------- strip and facts
function yearsText(y) {
  if (!y) return '';
  return y[1] ? `${y[0]}–${y[1]}` : `${y[0]}–today`;
}

function drawStrip(st) {
  const net = hub.app?.net;
  const strip = st.sheet.body.querySelector('.sg-strip');
  strip.innerHTML = st.ids.map((id) => {
    const s = st.index.stocks[id];
    const dots = (s.lines || []).slice(0, 3).map((l) => `<i style="background:${esc(net ? net.color(l) : '#888')}"></i>`).join('');
    const pic = new URL(`../../models/stock/thumbs/${s.model || id}.webp`, import.meta.url).href;
    return `<button type="button" role="option" class="sg-chip" data-id="${esc(id)}" aria-selected="false"><img class="sg-thumb" src="${esc(pic)}" alt="" width="256" height="144" loading="lazy" decoding="async"><span class="sg-dots">${dots}</span><b>${esc(s.name)}</b><small>${esc(yearsText(s.years))}</small></button>`;
  }).join('');
  strip.addEventListener('click', (e) => {
    const b = e.target.closest('.sg-chip');
    if (b) select(st, b.dataset.id);
  });
  strip.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = st.ids.indexOf(st.id) + (e.key === 'ArrowRight' ? 1 : -1);
    if (st.ids[i]) { e.preventDefault(); select(st, st.ids[i]); strip.querySelector(`[data-id="${CSS.escape(st.ids[i])}"]`)?.focus(); }
  });
}

function select(st, id) {
  if (st.disposed || !st.index.stocks[id]) return;
  st.id = id;
  hub.store.set('stockgallery:last', id);
  st.sheet.body.querySelectorAll('.sg-chip').forEach((b) => {
    const on = b.dataset.id === id;
    b.setAttribute('aria-selected', on);
    b.classList.toggle('is-on', on);
    if (on) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  drawFacts(st, id);
  hub.emit('stock-viewed', { id });
  showTrain(st, id).catch((e) => {
    console.error('[stockgallery]', e);
    if (!st.disposed) st.view.querySelector('.sg-status').textContent = 'Sorry, that train could not be loaded.';
  });
  if (st.mode === 'scale') showScale(st).catch((e) => console.error('[stockgallery]', e));
  else if (st.labelEls) drawLabels(st);
}

function drawFacts(st, id) {
  const s = st.index.stocks[id];
  const net = hub.app?.net;
  const app = hub.app;
  const today = app?.YEAR_MAX ?? 2026;
  // live facts from data/stock.json for trains still running
  let fleet = null;
  for (const l of s.lines || []) {
    const f = stockFor(l, today);
    fleet = f?.fleets.find((x) => x.type === id) || fleet;
    if (fleet) break;
  }
  const lines = (s.lines || []).map((l) => `<span class="sg-line" style="--c:${esc(net ? net.color(l) : '#888')}">${esc(net ? net.lineName(l, s.years?.[1] ?? today) : l)}</span>`).join('');
  const rows = [
    ['In service', yearsText(s.years)],
    ['Type', FAMILY[s.family] || ''],
    ['Train', s.cars ? `${s.cars} cars` : ''],
    ['Car length', s.length ? `${s.length.cab.toFixed(2)} m driving · ${s.length.middle.toFixed(2)} m other` : ''],
    ['Size', `${s.width.toFixed(2)} m wide · ${s.height.toFixed(2)} m tall`],
    ['Top speed', fleet?.topSpeedKmh ? `${fleet.topSpeedKmh} km/h` : ''],
    ['Built by', fleet?.builder || s.builder || ''],
  ].filter(([, v]) => v);
  const note = s.note || fleet?.note || '';
  st.sheet.body.querySelector('.sg-facts').innerHTML = `
    <h3>${esc(s.name)}</h3>
    <div class="sg-lines">${lines}</div>
    <dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    ${note ? `<p class="sg-note">${esc(note)}</p>` : ''}
    <div class="sg-actions">${(s.lines || []).length ? '<button type="button" class="btn primary sg-where">See where it runs</button>' : ''}</div>
    <p class="sg-credit">Models are this site's own interpretations, built from published dimensions and photographs.</p>`;
  st.sheet.body.querySelector('.sg-where')?.addEventListener('click', () => seeWhere(st, id));
}

// ------------------------------------------------------------------------------- see where it runs
function seeWhere(st, id) {
  const app = hub.app;
  if (!app) return;
  const s = st.index.stocks[id];
  const y0 = s.years?.[0] ?? app.YEAR_MAX;
  const year = s.years?.[1] ? Math.min(s.years[1], Math.max(y0, Math.round((y0 + s.years[1]) / 2))) : app.YEAR_MAX;
  // the first of its lines that is on the map that year (O and P stock's Hammersmith & City had no line of its own in 1959)
  const fc = app.net.linesGeoJSON(year, app.state.groups, app.state.morph || 0, false);
  const line = s.lines.find((l) => fc.features.some((f) => f.properties.line === l && !f.properties.ghost)) || s.lines[0];
  if (app.state.mode !== 'map') app.setMode('map');
  app.setYear(year);
  const name = app.net.lineName(line, year);
  app.toast(`${s.name} on the ${name}, ${year}`);
  highlight(st, line, year);
}

function highlight(st, line, year) {
  const app = hub.app;
  const m = app.map2d?.map;
  if (!m) return;
  const fc = app.net.linesGeoJSON(year, app.state.groups, app.state.morph || 0, false);
  const feats = fc.features.filter((f) => f.properties.line === line && !f.properties.ghost);
  const data = { type: 'FeatureCollection', features: feats };
  const apply = () => {
    if (m.getSource('sg-hl')) m.getSource('sg-hl').setData(data);
    else {
      m.addSource('sg-hl', { type: 'geojson', data });
      app.map2d.keepSource?.('sg-hl');
      const before = m.getLayer('stations') ? 'stations' : undefined;
      m.addLayer({ id: 'sg-hl-glow', type: 'line', source: 'sg-hl', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffcf33', 'line-width': 18, 'line-opacity': 0.6, 'line-blur': 5 } }, before);
      m.addLayer({ id: 'sg-hl-core', type: 'line', source: 'sg-hl', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': app.net.color(line), 'line-width': 5, 'line-opacity': 1 } }, before);
    }
    m.setPaintProperty('sg-hl-core', 'line-color', app.net.color(line));
  };
  try { apply(); } catch (e) { console.error('[stockgallery] highlight', e); return; }
  // fit the line in the part of the map the sheet doesn't cover
  const xs = [], ys = [];
  for (const f of feats) for (const [x, y] of f.geometry.coordinates) { xs.push(x); ys.push(y); }
  if (xs.length) {
    const r = st.sheet.el.getBoundingClientRect();
    const wide = innerWidth > 760;
    const pad = { top: 90, right: 40, left: wide ? Math.min(r.right + 30, innerWidth * 0.6) : 30, bottom: wide ? 150 : Math.max(150, innerHeight - r.top + 20) };
    try { m.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: pad, duration: 1200, maxZoom: 13 }); } catch {}
  }
  clearTimeout(hlTimer);
  hlTimer = setTimeout(() => removeHighlight(), 15000);
}

function removeHighlight() {
  const m = hub.app?.map2d?.map;
  if (!m) return;
  for (const l of ['sg-hl-core', 'sg-hl-glow']) if (m.getLayer(l)) m.removeLayer(l);
  if (m.getSource('sg-hl')) m.removeSource('sg-hl');
}
