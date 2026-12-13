// Then & now: two years over the same view, split by a divider you drag (mouse, touch, or the arrow keys).
//
// The main map keeps showing the app's own year on the left ("then"), so the timeline, the old-map setting and
// everything else in the app go on working on that side as before. A second MapLibre map, built by the same
// Map2D code (so its base map and network look exactly the same), shows the other year on the right, inside the
// main map's container (under its controls and attribution), clipped by CSS clip-path. Dragging the divider only
// changes that clip-path: neither map draws again. The second map takes no input of its own: it follows the main
// map's camera, and draws in the same frame as it (see follow()).
//
// Nothing exists while it's closed: the second map, its WebGL context and every listener are made when it opens
// and removed when it closes. The year and view it changed are put back then.
//
// Every number in the readout is worked out from hub.app.net. Emits 'compare-viewed' { then, now } once per pair of
// years, when the divider has been moved or the pair has been on show for about a second.
import { Map2D, BASES, prepBase } from '../map2d.js';

const ID = 'compare';
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/>'
  + '<path d="M5.5 4.5H12v15H5.5A2.5 2.5 0 0 1 3 17V7a2.5 2.5 0 0 1 2.5-2.5z" fill="currentColor" opacity=".3"/><path d="M12 2v20" stroke="currentColor" stroke-width="2"/>'
  + '<circle cx="12" cy="12" r="3.2" fill="currentColor"/></svg>';
const PRESETS = [1863, 1900, 1933, 1968];
const OVERLAY_YEARS = 30;   // as main.js: following the timeline, an old map is shown for this many years after its own

let hub = null;
let C = null;               // the comparison on show, or null
let maps = null;            // data/maps.json (the old maps), fetched the first time it opens
const viewed = new Set();   // pairs already announced with 'compare-viewed'

const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = (n) => Math.round(n).toLocaleString('en-GB');
const sgn = (n) => (n > 0 ? '+' + fmt(n) : n < 0 ? '−' + fmt(-n) : '±0');
const gkey = (g) => [...g].sort().join();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// write only what has changed: draw() runs on every app render, which is every frame while the timeline is dragged
const setText = (el, v) => { v = String(v); if (el.textContent !== v) el.textContent = v; };
const setAttr = (el, k, v) => { v = String(v); if (el.getAttribute(k) !== v) el.setAttribute(k, v); };

/** The second map: Map2D's own map and layers, without its controls' input, hover tips, train clicks or slicing. */
class Twin extends Map2D {
  constructor(el, main) {
    super(el, main.net, main.opts);
    // no controls: the main map's sit on top (its attribution too), and the scale bar would redo itself every frame
    for (const k of [...(this.map._controls || [])]) this.map.removeControl(k);
    this.baseOpacity = main.baseOpacity;
    this.overlayOpacity = main.overlayOpacity;
    // start on the main map's base style (the constructor picks one from the colour scheme)
    if (main.baseStyle !== this.baseStyle && BASES[main.baseStyle]) {
      const b = BASES[(this.baseStyle = main.baseStyle)];
      this.map.setStyle(b.style, { diff: false, transformStyle: (_, next) => prepBase(next, b.vintage) });
    }
  }
  _hover() {}
  _liveClicks() {}
  _sliceEvents() {}
}

export default function setup(h) {
  hub = h;
  hub.css('css/features/compare.css');
  hub.register({ id: ID, group: 'explore', order: 12, title: 'Then & now', icon: ICON,
    blurb: 'Drag a divider between two years over the same streets', open: () => open() });
  hub.on('feature-open', ({ id }) => { if (C && id !== ID) close(); });
  if (window.__tt) window.__tt.compare = api;
  // a link with cmp=YYYY opens it. The app rewrites its address as it starts, so look at the address it was opened with.
  const y = linkYear(performance.getEntriesByType?.('navigation')?.[0]?.name);
  if (y) open({ now: y });
  addEventListener('hashchange', () => { const v = linkYear(location.href); if (v) open({ now: v }); });
}

function linkYear(url) {
  const m = /[#&]cmp=(\d{4})(?:&|$)/.exec(url || '');
  const y = m ? +m[1] : 0, a = hub.app;
  return y >= a.YEAR_MIN && y <= a.YEAR_MAX ? y : 0;
}

const api = {
  open: (o) => open(o),
  close: () => close(),
  get isOpen() { return !!C; },
  get twin() { return C?.twin || null; },
  /** { then, now, split, ready } */
  state: () => (C ? { then: C.a, now: C.b, split: C.split, ready: !!C.twin?._loaded } : null),
  setYears: (then, now) => setYears(then, now),
  setSplit: (f) => { if (C) { setSplit(f); seen(); } },
  swap: () => swap(),
  readout: () => (C ? diff(C.a, C.b) : null),
};

// ============================================================================ opening and closing
async function open({ then, now, split } = {}) {
  const a = hub.app;
  if (!a?.map2d) return;
  if (C) { setYears(then ?? C.a, now ?? C.b); if (split != null) setSplit(split); return; }
  a.stopPlay?.();
  const prev = { year: a.state.year, mode: a.state.mode };
  // the main map is the left ("then") side: the app's own year, unless that's today (then 1863 against today)
  let A = then ?? (a.state.year > a.YEAR_MAX ? a.YEAR_MAX : a.state.year);
  const B = clamp(now ?? a.YEAR_MAX, a.YEAR_MIN, a.YEAR_MAX);
  if (A === B) A = B === a.YEAR_MIN ? a.YEAR_MAX : a.YEAR_MIN;
  C = { a: A, b: B, prev, split: 0.5, offs: [], timers: new Set(), raf: 0 };
  const c = C;
  if (a.state.mode !== 'map') await a.setMode('map');
  if (C !== c) return;
  if (a.state.year !== A) a.setYear(A);
  // the controls panel covers the right-hand side: put it away while comparing (it comes back on close)
  if ($('#panel') && !$('#panel').classList.contains('collapsed')) { c.panelWas = true; $('#btn-panel')?.click(); }
  build();
  C.split = clamp(split ?? defaultSplit(), 0, 1);
  paintSplit();
  if (!maps) fetch('data/maps.json').then((r) => r.json()).then((m) => { maps = m; if (C) { syncOverlay(); draw(); } }).catch(() => { maps = []; });
}

function close() {
  if (!C) return;
  if (C.sheet) C.sheet.close();   // its onClose tears down
  else teardown();
}

/** The middle of the part of the map you can see (the controls panel covers its right on a wide screen). */
function defaultSplit() {
  const el = hub.app.map2d.map.getContainer(), W = el.clientWidth || innerWidth;
  const p = $('#panel');
  const r = p && !p.classList.contains('collapsed') && innerWidth > 760 ? p.getBoundingClientRect() : null;
  const right = r && r.left > W * 0.4 ? r.left - el.getBoundingClientRect().left : W;
  return clamp(right / 2 / W, 0.1, 0.9);
}

function build() {
  const a = hub.app, main = a.map2d, m = main.map, c = C;
  const mapEl = m.getContainer();

  // ---- the second map, inside the main map's container: over its canvas and markers, under its controls
  const twinEl = document.createElement('div');
  twinEl.className = 'cmp-twin is-loading';
  // its size can't wait for compare.css: opened from a #cmp= link the stylesheet may still be loading, and MapLibre,
  // given a box with no height, makes a 300 px strip that it never resizes
  twinEl.style.cssText = 'position:absolute;inset:0';
  twinEl.inert = true;
  twinEl.setAttribute('aria-hidden', 'true');
  mapEl.insertBefore(twinEl, $('.maplibregl-control-container', mapEl));
  const twin = new Twin(twinEl, main);
  c.twinEl = twinEl; c.twin = twin; c.mapEl = mapEl;
  twin.map.jumpTo(cam(m));
  twin.ready.then(() => {
    if (C !== c) return;
    twin.map.getCanvas().tabIndex = -1;
    syncTwin(true);
    syncOverlay();
    twin.map.once('idle', () => { if (C === c) { twinEl.classList.remove('is-loading'); arm(); } });
  });
  follow(m, twin.map);

  // ---- the divider and the year in each corner, over the map
  const ui = document.createElement('div');
  ui.className = 'cmp-ui';
  ui.innerHTML = `<div class="cmp-tag a"><b></b><small></small></div><div class="cmp-tag b"><b></b><small></small></div>
    <div class="cmp-div"><div class="cmp-line"></div><div class="cmp-knob" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100"
      aria-label="Divider between the two years. Use the left and right arrow keys to move it."><svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 7l-5 5 5 5M15 7l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>`;
  mapEl.after(ui);
  c.ui = ui; c.div = $('.cmp-div', ui); c.knob = $('.cmp-knob', ui);
  dividerInput(c);

  // ---- the controls: a compact sheet (the hub's, so one feature at a time, and Esc closes it)
  const sheet = hub.sheet({ id: ID, title: 'Then & now', onClose: () => teardown(true) });
  c.sheet = sheet;
  const Y = [];
  for (let y = a.YEAR_MIN; y <= a.YEAR_MAX; y++) Y.push(y);
  const ev = (y) => a.net.events.find((e) => e[0] === y)?.[1] || '';
  const options = `<optgroup label="Quick picks">${[...PRESETS, a.YEAR_MAX].map((y) => `<option value="${y}">${y === a.YEAR_MAX ? `Today (${y})` : y}</option>`).join('')}</optgroup>`
    + `<optgroup label="Every year">${Y.map((y) => `<option value="${y}">${y}</option>`).join('')}</optgroup>`;
  const side = (k, name) => `<div class="cmp-side" data-side="${k}">
      <button type="button" class="cmp-step" data-step="-1" aria-label="${name}: a year earlier">‹</button>
      <label class="cmp-year"><span class="cmp-year-v" aria-hidden="true"></span><select aria-label="${name}">${options}</select></label>
      <button type="button" class="cmp-step" data-step="1" aria-label="${name}: a year later">›</button></div>`;
  sheet.body.innerHTML = `<div class="cmp-row">${side('a', 'Year on the left')}
      <button type="button" class="cmp-swap" aria-label="Swap the two years" title="Swap the two years"><svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 8.5h14.5M15 5l3.5 3.5L15 12M20 15.5H5.5M9 12l-3.5 3.5L9 19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      ${side('b', 'Year on the right')}</div>
    <p class="cmp-read" aria-live="polite"></p>
    <div class="cmp-row cmp-tools"><div class="cmp-presets" role="group" aria-label="Quick picks for the left side">${PRESETS.map((y) =>
      `<button type="button" data-y="${y}" title="${esc(ev(y))}">${y}</button>`).join('')}</div>
      <button type="button" class="cmp-old" aria-pressed="false" hidden>Old maps</button>
      <button type="button" class="cmp-link" title="Copy a link to this comparison" aria-label="Copy a link to this comparison"><svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg><span>Copy link</span></button></div>`;
  sheet.body.addEventListener('click', onClick);
  sheet.body.addEventListener('change', onChange);
  sheet.body.addEventListener('toggle', (e) => { if (e.target.matches?.('.cmp-lines')) c.linesOpen = e.target.open; }, true);
  sheet.el.addEventListener('keydown', (e) => {
    // the hub leaves Esc to a field that has a value, and a select always has one
    if (e.key === 'Escape' && e.target.tagName === 'SELECT') { e.preventDefault(); close(); }
  });

  // ---- the app: its renders (the year, railways, diagram look), view changes, the old-map switch
  c.offs.push(hub.on('render', onRender));
  c.offs.push(hub.on('mode', ({ mode }) => { if (mode !== 'map' && C) { C.prev.mode = mode; close(); } }));
  // the old map on the left changed: main.js announces it just before the map takes it, so look a moment later
  c.offs.push(hub.on('overlay', () => { const t = setTimeout(() => { if (C === c) draw(); }, 0); c.timers.add(t); }));
  const onStyle = () => syncLook();
  m.on('styledata', onStyle);
  c.offs.push(() => m.off('styledata', onStyle));
  const followEl = $('#opt-overlay-follow'), selEl = $('#sel-overlay');
  c.oldWas = { follow: followEl?.checked, sel: selEl?.value };
  const onOld = () => { syncOverlay(); draw(); };
  followEl?.addEventListener('change', onOld); selEl?.addEventListener('change', onOld);
  c.offs.push(() => { followEl?.removeEventListener('change', onOld); selEl?.removeEventListener('change', onOld); });

  // ---- the right-hand side is the second map's: no tips or clicks there for the main map's hidden stations
  pointerSides(c);
  const onResize = () => { c.W = 0; paintSplit(); };
  addEventListener('resize', onResize);
  c.offs.push(() => removeEventListener('resize', onResize));
  draw();
  arm();
}

function teardown(restore = true) {
  const c = C;
  if (!c) return;
  C = null;
  cancelAnimationFrame(c.raf);
  for (const t of c.timers) clearTimeout(t);
  for (const off of c.offs) { try { off(); } catch {} }
  document.documentElement.classList.remove('cmp-on-b');
  try { c.twin?.map.remove(); } catch (e) { console.error(e); }
  c.twinEl?.remove(); c.ui?.remove();
  if (c.sheet) { const s = c.sheet; c.sheet = null; s.close(); }
  // put back the old-map setting, if it was changed here
  const followEl = $('#opt-overlay-follow'), selEl = $('#sel-overlay');
  if (followEl && c.oldWas && followEl.checked !== c.oldWas.follow) {
    if (c.oldWas.follow) { followEl.checked = true; followEl.dispatchEvent(new Event('change')); }
    else { selEl.value = c.oldWas.sel; selEl.dispatchEvent(new Event('change')); }
  }
  if (c.panelWas && $('#panel')?.classList.contains('collapsed')) $('#btn-panel')?.click();
  if (!restore) return;
  const a = hub.app;
  if (a.state.year !== c.prev.year) a.setYear(c.prev.year);
  if (c.prev.mode !== a.state.mode && c.prev.mode !== 'map' && a.state.mode === 'map') a.setMode(c.prev.mode);
}

// ============================================================================ the second map
const cam = (m) => ({ center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch(), padding: m.getPadding() });

/** Keep the two cameras together, both ways, without echoes. A move of the main map happens inside its frame,
 *  after the browser has taken this frame's animation callbacks, so the second map's own redraw would come a frame
 *  late and the halves would shear while panning: it's drawn straight away instead, right after the main map. */
function follow(m, t) {
  let busy = false, due = false;
  const toTwin = () => { if (busy) return; busy = true; try { t.jumpTo(cam(m)); } finally { busy = false; } due = true; };
  const toMain = () => { if (busy) return; busy = true; try { m.jumpTo(cam(t)); } finally { busy = false; } };
  const drawn = () => { if (due && C?.twin?._loaded) { due = false; t.redraw(); } };
  m.on('move', toTwin); t.on('move', toMain); m.on('render', drawn);
  C.offs.push(() => { m.off('move', toTwin); m.off('render', drawn); });
}

/** The second map's network: the app's railways, diagram look, ghosts and labels, at the right-hand year. */
function syncTwin(force) {
  const c = C, s = hub.app.state;
  if (!c?.twin?._loaded) return;
  const key = `${c.b}|${gkey(s.groups)}|${s.morph}|${s.ghosts}|${s.labels}`;
  if (!force && key === c.twinKey) return;
  c.twinKey = key;
  c.twin.update({ ...s, year: c.b });
}

/** Follow the main map's base style and fades. */
function syncLook() {
  const t = C?.twin, main = hub.app.map2d;
  if (!t?._loaded) return;
  if (t.baseStyle !== main.baseStyle) t.setBaseStyle(main.baseStyle);
  if (t.baseOpacity !== main.baseOpacity) t.setBaseOpacity(main.baseOpacity);
  if (t.overlayOpacity !== main.overlayOpacity) t.setOverlayOpacity(main.overlayOpacity);
}

/** The old map closest to year y, as the app picks one when it follows the timeline. */
function oldMap(y) {
  return (maps || []).filter((m) => m.overlay && m.year <= y && y - m.year <= OVERLAY_YEARS).sort((p, q) => q.year - p.year)[0] || null;
}
const following = () => !!$('#opt-overlay-follow')?.checked;

/** The right-hand side gets an old map when the app's "Match the timeline year" is on, as the left one does. */
function syncOverlay() {
  const c = C;
  if (!c?.twin?._loaded || !maps) return;
  const want = following() ? oldMap(c.b) : null;
  if ((want?.id ?? null) === (c.twin.overlay?.id ?? null) && c.ovFull) return;
  clearTimeout(c.ovT);
  // the 1024 px copy straight away, the full map once the year has rested (a full one is a big texture to upload)
  c.twin.setOverlay(want, { preview: !!want });
  c.ovFull = !want;
  if (want) {
    c.ovT = setTimeout(() => { if (C === c && c.twin.overlay?.id === want.id) { c.twin.setOverlay(want); c.ovFull = true; } }, 450);
    c.timers.add(c.ovT);
  }
}

// ============================================================================ the divider
function setSplit(f) {
  const c = C;
  if (!c) return;
  c.split = clamp(+f || 0, 0, 1);
  if (!c.raf) c.raf = requestAnimationFrame(() => { c.raf = 0; paintSplit(); });
}
/** Only the clip and the divider move: compositing, no map draws. */
function paintSplit() {
  const c = C;
  if (!c) return;
  if (!c.W) { const r = c.mapEl.getBoundingClientRect(); c.W = r.width; c.L = r.left; }
  const x = Math.round(c.split * c.W);
  if (x !== c.x) {
    c.x = x;
    c.twinEl.style.clipPath = `inset(0 0 0 ${x}px)`;
    c.div.style.transform = `translateX(${x}px)`;
  }
  sliderText();
  // a year's corner label steps aside when the divider is right up against it
  const lo = c.split < 0.14, hi = c.split > 0.86;
  if (lo !== c.lo) { c.lo = lo; c.ui.classList.toggle('is-left', lo); }
  if (hi !== c.hi) { c.hi = hi; c.ui.classList.toggle('is-right', hi); }
}
function sliderText() {
  const c = C, pct = Math.round(c.split * 100);
  setAttr(c.knob, 'aria-valuenow', pct);
  setAttr(c.knob, 'aria-valuetext', `${c.a} on the left, ${c.b} on the right; the divider is ${pct}% of the way across`);
}

function dividerInput(c) {
  const el = c.div;
  let id = null;
  const at = (e) => { if (!c.W) paintSplit(); setSplit((e.clientX - c.L) / c.W); };
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || id !== null) return;
    e.preventDefault();
    id = e.pointerId;
    try { el.setPointerCapture(id); } catch {}
    c.knob.focus({ preventScroll: true });
    el.classList.add('is-dragging');
    c.W = 0; at(e);
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === id) at(e); });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    el.classList.remove('is-dragging');
    seen();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
  c.knob.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowUp: 0.02, PageDown: -0.1, PageUp: 0.1 }[e.key];
    let v = null;
    if (step != null) v = c.split + step * (e.shiftKey ? 5 : 1);
    else if (e.key === 'Home') v = 0;
    else if (e.key === 'End') v = 1;
    if (v == null) return;
    e.preventDefault();
    setSplit(v);
    seen();
  });
}

/** Over the right-hand side the main map's stations are hidden: hide their tips, and let a click pick the second
 *  map's station instead (its card, as when a station is clicked, without moving the map or the year). */
function pointerSides(c) {
  const el = c.mapEl, canvas = hub.app.map2d.map.getCanvas();
  let onB = false, down = null;
  const side = (e) => {
    if (!c.W) paintSplit();
    const b = e.clientX - c.L > c.x;
    if (b !== onB) { onB = b; document.documentElement.classList.toggle('cmp-on-b', b); }
  };
  const pd = (e) => { side(e); down = e.isPrimary ? [e.clientX, e.clientY] : null; };
  const click = (e) => {
    if (e.target !== canvas) return;
    side(e);
    if (!onB) return;
    e.stopPropagation();
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || !c.twin?._loaded) return;
    const r = canvas.getBoundingClientRect(), p = [e.clientX - r.left, e.clientY - r.top], s = e.pointerType === 'touch' ? 12 : 6;
    const f = c.twin.map.queryRenderedFeatures([[p[0] - s, p[1] - s], [p[0] + s, p[1] + s]], { layers: ['stations'] })
      .sort((u, v) => d2(c.twin.map, u, p) - d2(c.twin.map, v, p))[0];
    if (Number.isInteger(f?.id)) hub.app.selectStation(f.id, { fly: false, jump: false });
  };
  el.addEventListener('pointermove', side, { passive: true });
  el.addEventListener('pointerdown', pd, { capture: true, passive: true });
  el.addEventListener('click', click, true);
  c.offs.push(() => { el.removeEventListener('pointermove', side); el.removeEventListener('pointerdown', pd, true); el.removeEventListener('click', click, true); });
}
const d2 = (m, f, p) => { const q = m.project(f.geometry.coordinates); return (q.x - p[0]) ** 2 + (q.y - p[1]) ** 2; };

// ============================================================================ the years
function setYears(then, now) {
  const c = C, a = hub.app;
  if (!c) return;
  const B = clamp(Math.round(+now || c.b), a.YEAR_MIN, a.YEAR_MAX);
  const A = clamp(Math.round(+then || c.a), a.YEAR_MIN, a.YEAR_MAX);
  if (B !== c.b) { c.b = B; syncTwin(); syncOverlay(); }
  if (A !== a.state.year) a.setYear(A);   // its render brings c.a along (onRender)
  draw();
  arm();
}

function swap() {
  const c = C;
  if (c) setYears(c.b, Math.min(c.a, hub.app.YEAR_MAX));
}

function onRender({ state }) {
  const c = C;
  if (!c) return;
  if (state.year !== c.a) { c.a = state.year; arm(); }
  syncTwin();
  draw();
}

function onClick(e) {
  const c = C, b = e.target.closest('button');
  if (!c || !b) return;
  if (b.dataset.step) {
    const k = b.closest('.cmp-side').dataset.side, d = +b.dataset.step;
    if (k === 'a') setYears(c.a + d, c.b); else setYears(c.a, c.b + d);
  } else if (b.classList.contains('cmp-swap')) swap();
  else if (b.dataset.y) setYears(+b.dataset.y, c.b);
  else if (b.classList.contains('cmp-old')) {
    // the app's own switch (Map controls › Old maps › Match the timeline year); put back on close
    const followEl = $('#opt-overlay-follow'), selEl = $('#sel-overlay');
    if (followEl.checked) { selEl.value = ''; selEl.dispatchEvent(new Event('change')); }
    else { followEl.checked = true; followEl.dispatchEvent(new Event('change')); }
  } else if (b.classList.contains('cmp-link')) copyLink(b);
}

function onChange(e) {
  const c = C, s = e.target.closest('select');
  if (!c || !s) return;
  const k = s.closest('.cmp-side').dataset.side;
  if (k === 'a') setYears(+s.value, c.b); else setYears(c.a, +s.value);
}

function copyLink(btn) {
  const c = C;
  const url = `${location.origin}${location.pathname}#y=${c.a}&cmp=${c.b}`;
  const say = (t, label) => { btn.lastElementChild.textContent = t; btn.setAttribute('aria-label', label); };
  const done = (ok) => {
    say(ok ? 'Copied' : 'Copy failed', ok ? 'Link copied' : 'Could not copy the link');
    if (!ok) hub.app.toast?.(url, 8000);   // at least show it, to copy by hand
    clearTimeout(c.linkT);
    c.linkT = setTimeout(() => say('Copy link', 'Copy a link to this comparison'), 1800);
    c.timers.add(c.linkT);
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(() => done(true), () => done(false));
  else done(false);
}

// ============================================================================ the readout
const memo = new Map();
/** What changed between the two years, for the railways on show: all from the network data. */
function diff(y1, y2) {
  const a = hub.app, net = a.net, g = a.state.groups;
  const lo = Math.min(y1, y2), hi = Math.max(y1, y2), key = `${lo}|${hi}|${gkey(g)}`;
  let d = memo.get(key);
  if (d) return d;
  let opened = 0, closed = 0, between = 0;   // between: open at some point in the gap, but at neither end
  for (const st of net.stations) {
    const x = net.stationLines(st, lo, g).length > 0, y = net.stationLines(st, hi, g).length > 0;
    if (y && !x) opened++; else if (x && !y) closed++;
    else if (!x && !y && st.o && Object.values(st.o).some((spans) => spans.some(([f]) => f > lo && f < hi && net.stationLines(st, f, g).length > 0))) between++;
  }
  const L0 = net.activeLineIds(lo, g), L1 = net.activeLineIds(hi, g);
  d = { lo, hi, nLo: net.countStations(lo, g), nHi: net.countStations(hi, g), opened, closed, between,
    kmLo: net.lengthKm(lo, g), kmHi: net.lengthKm(hi, g),
    added: L1.filter((id) => !L0.includes(id)).map((id) => ({ id, name: net.lineName(id, hi), color: net.color(id) })),
    gone: L0.filter((id) => !L1.includes(id)).map((id) => ({ id, name: net.lineName(id, lo), color: net.color(id) })) };
  if (memo.size > 200) memo.clear();
  memo.set(key, d);
  return d;
}

function readoutHTML(d) {
  const a = hub.app;
  if (d.lo === d.hi) return `<span>Both sides show ${d.lo}. Pick another year for one of them.</span>`;
  const km = (k) => '~' + fmt(Math.round(k / 5) * 5);
  const sw = (l) => `<i style="--lc:${esc(l.color)}"></i>`;
  const names = (xs) => xs.map((l) => `<span class="cmp-ln">${sw(l)}${esc(l.name)}</span>`).join(' ');
  const fut = d.hi > a.YEAR_MAX ? ' <span class="cmp-note">(no proposals counted)</span>' : '';
  let h = `<span class="cmp-big"><b>${fmt(d.nLo)}</b> → <b>${fmt(d.nHi)}</b> stations <em>${sgn(d.nHi - d.nLo)}</em></span>`
    + `<span>${fmt(d.opened)} opened, ${fmt(d.closed)} closed${d.between ? `, ${fmt(d.between)} came and went in between` : ''}${fut}</span>`
    + `<span>route ${km(d.kmLo)} → ${km(d.kmHi)} km</span>`;
  // the lines: a count and their colours, with the names a press away
  const n = (k, one, many) => (k === 1 ? one : `${k} ${many}`);
  const sum = [d.added.length && n(d.added.length, 'A line added', 'lines added'), d.gone.length && n(d.gone.length, 'one gone', 'gone')].filter(Boolean);
  if (sum.length) {
    h += `<details class="cmp-lines"${C?.linesOpen ? ' open' : ''}><summary>${sum.join(' · ')}<span class="cmp-sw" aria-hidden="true">${d.added.map(sw).join('')}</span></summary>`
      + (d.added.length ? `<div><span class="cmp-k">Added since ${d.lo}:</span> ${names(d.added)}</div>` : '')
      + (d.gone.length ? `<div><span class="cmp-k">Gone by ${d.hi}:</span> ${names(d.gone)}</div>` : '') + '</details>';
  }
  return h;
}

/** Everything on show that depends on the years. */
function draw() {
  const c = C, a = hub.app;
  if (!c?.sheet) return;
  const body = c.sheet.body;
  for (const [k, y] of [['a', c.a], ['b', c.b]]) {
    const s = $(`.cmp-side[data-side="${k}"]`, body), selEl = $('select', s);
    setText($('.cmp-year-v', s), y);
    if (!selEl.querySelector(`option[value="${y}"]`)) selEl.insertAdjacentHTML('beforeend', `<option value="${y}">${y}</option>`);
    if (+selEl.value !== y) selEl.value = String(y);
    const [down, up] = s.querySelectorAll('.cmp-step');
    if (down.disabled !== y <= a.YEAR_MIN) down.disabled = y <= a.YEAR_MIN;
    if (up.disabled !== y >= a.YEAR_MAX) up.disabled = y >= a.YEAR_MAX;
    // the year in its corner, with the old map on that side, if there is one
    const tag = $(`.cmp-tag.${k}`, c.ui);
    const ov = k === 'a' ? a.map2d.overlay : c.twin?.overlay;
    setText($('b', tag), y);
    setText($('small', tag), y > a.YEAR_MAX ? 'with proposals' : y === a.YEAR_MAX ? 'today' : ov ? `on the ${ov.year} map` : '');
  }
  for (const b of body.querySelectorAll('.cmp-presets button')) setAttr(b, 'aria-pressed', +b.dataset.y === c.a);
  const html = readoutHTML(diff(c.a, c.b));
  const rd = $('.cmp-read', body);
  if (rd._h !== html) { rd.innerHTML = html; rd._h = html; }
  // the old-maps switch, where there's an old map for either year (or one is up)
  const old = $('.cmp-old', body), on = following(), hide = !maps || !(oldMap(c.a) || oldMap(c.b) || a.map2d.overlay);
  if (old.hidden !== hide) old.hidden = hide;
  setAttr(old, 'aria-pressed', on);
  setAttr(old, 'title', on ? 'Old maps are on: each side shows the old map closest to its year. Press to hide them.'
    : 'Show the old map closest to each year, where there is one');
  if (c.x != null) sliderText();
}

// ============================================================================ the passport's event
/** Announce the pair once it has been looked at for about a second (or the divider has moved). */
function arm() {
  const c = C;
  if (!c) return;
  clearTimeout(c.seenT);
  c.timers.delete(c.seenT);
  c.seenT = setTimeout(() => { if (C === c) (c.twin?._loaded ? seen() : arm()); }, 1000);
  c.timers.add(c.seenT);
}
function seen() {
  const c = C;
  if (!c || c.a === c.b) return;
  const k = `${Math.min(c.a, c.b)}-${Math.max(c.a, c.b)}`;
  if (viewed.has(k)) return;
  viewed.add(k);
  hub.emit('compare-viewed', { then: c.a, now: c.b });
}
