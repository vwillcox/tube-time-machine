// Postcard from the past: the view on screen (the 2D map or the 3D view) turned into a postcard from the year on show,
// framed and toned in a style of its era (Victorian sepia to a blueprint of the proposals), with a back of facts worked
// out from the app's own data (data/network.json through hub.app.net, and the proposals in data/future.json), an
// original stamp (no portraits, no prices, no marks) and a postmark with the year.
//
// Nothing runs while the sheet is closed: its listeners live only while it's open, and the picture is taken only when
// it opens, or when the year or the view changes while it's open (debounced). The cards are drawn on 2D canvases.
// The "To:" line is drawn on the card and kept in memory only: it is never stored or sent anywhere.
//
// Emits 'postcard-made' { year, mode, era, station, via } when a card is saved or shared (station: its id, or null;
// via: 'save' or 'share').
import { morph, isOpen } from '../network.js';

const ID = 'postcard';
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/>'
  + '<path d="M12.5 7.5v9M5 9.5h5M5 12h5M5 14.5h3.5" stroke="currentColor" stroke-width="1.2" fill="none"/><rect x="15" y="7.5" width="4" height="4.6" rx=".4" fill="currentColor"/></svg>';
const W = 1800, H = 1200, FOOT = 56;   // the card in px; FOOT: the printer's strip along the bottom, for the credits
const TO_MAX = 28;                     // characters on the "To:" line

const DISPLAY = '"Fraunces", Georgia, "Times New Roman", serif';
const SERIF = 'Georgia, "Times New Roman", Times, serif';
const SANS = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace';
const HAND = '"Bradley Hand", "Segoe Print", "Noteworthy", Georgia, "Times New Roman", serif';

// The styles, by year. Each one's front is drawn by FRONTS[id]; `to` of 'modern' is today, set in setup().
const ERAS = [
  { id: 'victorian', name: 'Victorian', from: 1863, to: 1900, paper: '#ecdfc3', ink: '#3d2613', accent: '#7a4b22', hand: '#3a2412',
    stamp: ['#6e2b1f', '#efe2c4'], foot: '#e3d3b1', head: 'serif' },
  { id: 'edwardian', name: 'Edwardian', from: 1901, to: 1918, paper: '#f0e8d4', ink: '#2c3a21', accent: '#5d7a37', hand: '#2a2a40',
    stamp: ['#2f5d3a', '#f1e8d2'], foot: '#e6dcc2', head: 'serif' },
  { id: 'deco', name: 'Interwar', from: 1919, to: 1939, paper: '#efe5cc', ink: '#16233a', accent: '#b98a2e', hand: '#1c2a46',
    stamp: ['#16233a', '#e8c977'], foot: '#101a2e', footInk: '#d9c08a', head: 'deco' },
  { id: 'postwar', name: 'Post-war', from: 1940, to: 1964, paper: '#f6f1e6', ink: '#2c2a26', accent: '#b5412d', hand: '#22314f',
    stamp: ['#b5412d', '#f7efdf'], foot: '#ebe4d4', head: 'serif' },
  { id: 'chrome', name: 'Big-letter chrome', from: 1965, to: 1989, paper: '#fbf8f1', ink: '#2a2420', accent: '#e2601b', hand: '#1f3a8a',
    stamp: ['#e2601b', '#fff1cf'], foot: '#f1ebdf', head: 'sans' },
  { id: 'modern', name: 'Modern', from: 1990, to: 2026, paper: '#fbfbf9', ink: '#1d2026', accent: '#2a5fc4', hand: '#173a8c',
    stamp: ['#2a5fc4', '#eef3fb'], foot: '#efeff0', head: 'sans' },
  { id: 'blueprint', name: 'Blueprint', from: 2027, to: 2050, paper: '#eaf1fb', ink: '#0d2c5e', accent: '#2a6bb3', hand: '#0d2c5e',
    stamp: ['#0d2c5e', '#e3eefc'], foot: '#0b2550', footInk: '#bcd3f2', head: 'mono' },
];

// How each style tones the photograph: saturation, contrast, lift; a ramp of [shadow, mid, highlight] mixed in by `mix`
// (sepia, duotones, a hand-tint over a monochrome print); a colour cast `mul`; and film grain.
const TONES = {
  sepia: { sat: 0, con: 1.2, lift: -10, ramp: ['#22140a', '#8a6038', '#efdcb6'], mix: 1, grain: 22 },
  tint: { sat: 0.55, con: 1.1, lift: -8, ramp: ['#2a2219', '#837259', '#f1e6cf'], mix: 0.6, grain: 14 },
  deco: { sat: 0, con: 1.25, lift: -12, ramp: ['#0f1d33', '#4d7380', '#efe0bd'], mix: 1, grain: 12 },
  faded: { sat: 0.62, con: 0.84, lift: 14, mul: [1.07, 1.0, 0.84], grain: 10 },
  chrome: { sat: 1.45, con: 1.16, lift: -6, mul: [1.06, 0.98, 0.93], grain: 7 },
  hot: { sat: 1.8, con: 1.3, lift: -14, mul: [1.1, 1.0, 0.92], grain: 0 },
  modern: { sat: 1.1, con: 1.05, lift: 0, grain: 0 },
  cyan: { sat: 0, con: 1.12, lift: -4, ramp: ['#061f49', '#2967ad', '#e6f0ff'], mix: 1, grain: 6 },
};

let hub = null;
let S = null;              // the open sheet's state; null when closed
let lastStation = null;    // the station last picked (the card may have been cleared since: see selected())
let toLine = '';           // the "To:" line, for this visit only
let fontsP = null;

const $ = (s, r = document) => r.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (n) => Math.round(n).toLocaleString('en-GB');
const plural = (n, w, ws = w + 's') => `${fmt(n)} ${n === 1 ? w : ws}`;
const list = (xs) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1));
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const today = () => hub.app.YEAR_MAX;
const eraFor = (y) => ERAS.find((e) => y >= e.from && y <= e.to) || (y > today() ? ERAS.at(-1) : ERAS[0]);
const blank = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
/** A small seeded random number generator (mulberry32), so a card looks the same each time it's drawn. */
const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ============================================================================ setup
export default function setup(h) {
  hub = h;
  hub.css('css/features/postcard.css');
  ERAS.find((e) => e.id === 'modern').to = hub.app.YEAR_MAX;
  ERAS.find((e) => e.id === 'blueprint').from = hub.app.YEAR_MAX + 1;
  ERAS.find((e) => e.id === 'blueprint').to = hub.app.FUTURE_MAX;
  hub.register({ id: ID, group: 'you', order: 30, title: 'Postcard from the past', icon: ICON,
    blurb: 'Turn the view into a postcard from its year, with a stamp, a postmark and the news on the back', open: () => open() });
  hub.on('station', ({ i }) => {
    lastStation = Number.isInteger(i) ? i : null;
    if (S) schedule(400);
  });
  // the station card: a button to send a postcard from it (the card is redrawn often, so it's added again each time)
  hub.on('station-card', ({ i, card }) => {
    if (!card || card.querySelector('.pc-cardbtn') || !hub.app.net.stations[i]) return;
    const p = document.createElement('p');
    p.className = 'search-note pc-cardrow';
    p.innerHTML = '<button type="button" class="pc-cardbtn"><span aria-hidden="true">✉</span> Send a postcard</button>';
    p.firstChild.title = 'A postcard from here, in the year on show';
    p.firstChild.addEventListener('click', () => { hub.emit('feature-open', { id: ID }); open({ station: i }); });
    card.appendChild(p);
  });
  const api = {
    open: (opts) => open(opts),
    close: () => S?.sheet.close(),
    flip: (side) => flip(side),
    /** Resolves once the card on show is drawn (after the picture is taken). */
    ready: () => (S ? S.ready : Promise.resolve(false)),
    state: () => (S ? { open: true, year: S.info?.year ?? null, era: S.info?.era.id ?? null, mode: S.info?.mode ?? null, station: S.info?.station ?? null,
      side: S.side, tainted: !!S.tainted, size: [S.front.width, S.front.height], shot: S.shot ? [S.shot.width, S.shot.height] : null,
      share: !$('.pc-share', S.sheet.foot).hidden, builds: S.builds } : { open: false }),
    /** The card as a PNG data URL (for tests: the same pixels Save writes). */
    png: (side = 'front') => S && new Promise((r) => (side === 'back' ? S.back : S.front).toBlob((b) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }, 'image/png')),
    save: () => save(),
    facts: (y) => facts(y ?? hub.app.state.year, selected()),
    eras: () => ERAS.map(({ id, name, from, to }) => ({ id, name, from, to })),
  };
  if (window.__tt) window.__tt.postcard = api;
}

/** The station picked on the map or in the search, if its card is still up. */
function selected() {
  return lastStation !== null && $('#search')?.classList.contains('has-sel') ? lastStation : null;
}

// ============================================================================ the sheet
async function open(opts = {}) {
  const a = hub.app;
  if (a.state.mode === 'archive') await a.setMode('map');   // sheets aren't shown over the archive
  if (S) S.sheet.close();
  const sheet = hub.sheet({ id: ID, title: 'Postcard from the past', wide: true, onClose: close });
  S = { sheet, side: 'front', front: blank(W, H), back: blank(W, H), shot: null, info: null, key: null, seq: 0, builds: 0, t: 0, offs: [],
    ready: Promise.resolve(false), tainted: false };
  sheet.body.innerHTML = `
    <div class="pc-stage">
      <div class="pc-card">
        <div class="pc-face pc-front-face"></div>
        <div class="pc-face pc-back-face" aria-hidden="true"></div>
      </div>
      <p class="pc-dev" role="status" aria-live="polite">Developing…</p>
    </div>
    <div class="pc-tools">
      <button type="button" class="pc-btn pc-retake" aria-label="Take the picture again from the view on screen" title="Take the picture again"><span aria-hidden="true">◉</span> Retake</button>
    </div>
    <label class="pc-to"><span>To:</span><input type="text" maxlength="${TO_MAX}" autocomplete="off" spellcheck="false" enterkeyhint="done"
      placeholder="Who's it for? (optional)" aria-label="Who the postcard is to (optional; it is only drawn on the card)"></label>
    <p class="pc-small">Written on the back of the card only: it's never stored or sent anywhere.</p>
    <div class="pc-eras-head"><h3>Every era has its own card</h3><button type="button" class="pc-btn pc-rand" aria-label="Jump to a random year">Surprise me</button></div>
    <div class="pc-eras" role="group" aria-label="Postcard styles: each button goes to a year in that era"></div>
    <p class="pc-collect" aria-live="polite"></p>
    <p class="pc-small pc-sr" aria-live="polite"></p>`;
  S.front.className = 'pc-canvas'; S.back.className = 'pc-canvas';
  S.front.setAttribute('role', 'img'); S.back.setAttribute('role', 'img');
  $('.pc-front-face', sheet.body).appendChild(S.front);
  $('.pc-back-face', sheet.body).appendChild(S.back);
  sheet.foot.hidden = false;
  sheet.foot.innerHTML = `<div class="pc-actions">
      <button type="button" class="pc-btn pc-flip" aria-pressed="false" aria-label="Turn the card over to see the back"><span aria-hidden="true">↻</span> <span class="pc-flip-t">See the back</span></button>
      <button type="button" class="pc-btn pc-primary pc-save" aria-label="Save the card as a picture (PNG)"><span aria-hidden="true">⤓</span> <span class="pc-save-t">Save image</span></button>
      <button type="button" class="pc-btn pc-share" hidden aria-label="Share the card"><span aria-hidden="true">↗</span> Share</button>
    </div>`;
  // Share only where the browser can share a picture file
  try {
    const probe = new File([new Uint8Array(8)], 'postcard.png', { type: 'image/png' });
    $('.pc-share', sheet.foot).hidden = !(navigator.share && navigator.canShare?.({ files: [probe] }));
  } catch { $('.pc-share', sheet.foot).hidden = true; }

  const input = $('.pc-to input', sheet.body);
  input.value = toLine;
  let it = 0;
  input.addEventListener('input', () => {
    if (input.value.length > TO_MAX) input.value = input.value.slice(0, TO_MAX);
    toLine = input.value;
    clearTimeout(it); it = setTimeout(() => { if (S?.shot) { drawBack(); describe(); } }, 150);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); flip('back'); }
    // the sheet leaves Esc to a field with something in it: step out of the field (the name stays), so Esc again closes
    else if (e.key === 'Escape' && input.value) { e.preventDefault(); input.blur(); }
  });
  sheet.body.addEventListener('click', onClick);
  sheet.foot.addEventListener('click', onClick);
  drawEras();

  // while open: follow the year, the view and the railways on show
  S.offs.push(hub.on('render', () => schedule(500)));
  S.offs.push(hub.on('mode', ({ mode }) => { if (mode === 'archive') return; schedule(700, true); }));
  const m = a.map2d.map, moved = () => { if (a.state.mode === 'map') schedule(600); };
  m.on('moveend', moved);
  S.offs.push(() => m.off('moveend', moved));
  const dc = $('#depth-canvas'), cam = () => { if (a.state.mode === 'depth') schedule(1100); };
  if (dc) {
    for (const ev of ['pointerup', 'wheel']) dc.addEventListener(ev, cam, { passive: true });
    S.offs.push(() => { for (const ev of ['pointerup', 'wheel']) dc.removeEventListener(ev, cam); });
  }
  S.offs.push(() => clearTimeout(it));

  // sent from a station card: centre the map on it first
  const st = Number.isInteger(opts.station) ? a.net.stations[opts.station] : null;
  if (st) {
    lastStation = opts.station;
    if (a.state.mode === 'map') {
      const [lon, lat] = morph(st.ll[0], st.ll[1], a.state.morph);
      try { m.jumpTo({ center: [lon, lat], zoom: Math.max(13.5, m.getZoom()) }); } catch {}
    }
  }
  $('.pc-card', sheet.body).addEventListener('click', () => flip());   // a tap on the card turns it over too
  $('.pc-flip', sheet.foot).focus({ preventScroll: true });
  build(true);
}

function close() {
  if (!S) return;
  clearTimeout(S.t);
  S.offs.forEach((f) => f());
  // let the big canvases go
  for (const c of [S.front, S.back]) { c.width = c.height = 1; }
  S = null;
}

function onClick(e) {
  const t = e.target.closest('button');
  if (!t || !S) return;
  if (t.classList.contains('pc-flip')) flip();
  else if (t.classList.contains('pc-retake')) build(true);
  else if (t.classList.contains('pc-save')) save();
  else if (t.classList.contains('pc-share')) share();
  else if (t.classList.contains('pc-rand')) surprise();
  else if (t.dataset.era) goEra(t.dataset.era);
}

function flip(side) {
  if (!S) return;
  S.side = side || (S.side === 'front' ? 'back' : 'front');
  const back = S.side === 'back', b = S.sheet.body;
  $('.pc-card', b).classList.toggle('is-back', back);
  aspect();
  $('.pc-front-face', b).setAttribute('aria-hidden', back);
  $('.pc-back-face', b).setAttribute('aria-hidden', !back);
  const fl = $('.pc-flip', S.sheet.foot);
  fl.setAttribute('aria-pressed', back);
  fl.setAttribute('aria-label', back ? 'Turn the card over to see the front' : 'Turn the card over to see the back');
  $('.pc-flip-t', fl).textContent = back ? 'See the front' : 'See the back';
  $('.pc-save-t', S.sheet.foot).textContent = back ? 'Save the back' : 'Save image';
}

/** Era buttons: each goes to a year in its era (its milestones in turn), ticked once a card of it has been made. */
function drawEras() {
  if (!S) return;
  const made = hub.store.get('postcards', { n: 0, eras: {} });
  const cur = eraFor(S.info?.year ?? hub.app.state.year).id;
  $('.pc-eras', S.sheet.body).innerHTML = ERAS.map((e) => {
    const n = made.eras?.[e.id] || 0;
    return `<button type="button" class="pc-era${n ? ' is-made' : ''}" data-era="${e.id}" aria-pressed="${e.id === cur}"
      aria-label="${e.name}, ${e.from} to ${e.to}${n ? `, ${n} made` : ''}" style="--pc-a:${e.stamp[0]};--pc-b:${e.stamp[1]}">
      <i aria-hidden="true"></i><span><b>${e.name}</b><small>${e.from}–${e.to}</small></span>${n ? '<em aria-hidden="true">✓</em>' : ''}</button>`;
  }).join('');
  const got = ERAS.filter((e) => made.eras?.[e.id]).length;
  $('.pc-collect', S.sheet.body).textContent = made.n
    ? `You've made ${plural(made.n, 'postcard')} in ${got} of ${ERAS.length} styles.${got < ERAS.length ? ' Try another era.' : ' Every style: well travelled!'}`
    : 'Save or share a card to start your collection.';
}

function goEra(id) {
  const a = hub.app, e = ERAS.find((x) => x.id === id);
  if (!e) return;
  const y = a.state.year;
  // its milestone years (the timeline's notes, or the proposals' estimated years), in turn on each press
  const marks = id === 'blueprint' ? (a.future?.events() || []).map((v) => v[2]) : a.net.events.map((v) => v[0]);
  const ys = [...new Set(marks.filter((v) => v >= e.from && v <= e.to))].sort((p, q) => p - q);
  const next = ys.find((v) => v > y) ?? (y >= e.from && y <= e.to && ys.length ? ys[0] : (ys[0] ?? e.from));
  a.setYear(next);
  a.toast(`${next}: the ${e.name.toLowerCase()} card`, 1800);
}

function surprise() {
  const a = hub.app;
  let y;
  do { y = a.YEAR_MIN + Math.floor(Math.random() * (a.YEAR_MAX - a.YEAR_MIN + 1)); } while (y === a.state.year);
  a.setYear(y);
}

// ============================================================================ taking the picture
function schedule(ms = 500, force = false) {
  if (!S) return;
  clearTimeout(S.t);
  S.force ||= force;
  S.t = setTimeout(() => build(), ms);
}

/** What the picture depends on: when none of it has changed there's nothing to take again. */
function viewKey() {
  const a = hub.app, s = a.state, g = [...s.groups].sort().join();
  const base = `${s.year}|${g}|${selected()}|${s.showFuture ? 1 : 0}`;
  if (s.mode === 'depth') {
    const p = a.getDepth()?.cam?.position;
    return `d|${base}|${p ? [p.x, p.y, p.z].map((v) => v.toFixed(0)).join() : ''}`;
  }
  const m = a.map2d.map, c = m.getCenter();
  return `m|${base}|${s.morph}|${c.lng.toFixed(5)},${c.lat.toFixed(5)}|${m.getZoom().toFixed(2)}|${a.map2d.baseStyle}|${a.map2d.overlay?.id || ''}|${s.ghosts}|${s.labels}`;
}

function build(force = false) {
  if (!S) return Promise.resolve(false);
  force ||= S.force; S.force = false;
  clearTimeout(S.t);
  const key = viewKey();
  if (!force && key === S.key && S.shot) return S.ready;
  const seq = ++S.seq, mine = S;
  busy(true);
  S.ready = (async () => {
    await fonts();
    let shot;
    try { shot = await capture(); } catch (e) { console.error('[postcard] capture:', e); shot = null; }
    if (S !== mine || seq !== S.seq) return false;
    if (!shot) { busy(false, 'Sorry, the picture could not be taken. Try Retake.'); return false; }
    S.shot = shot; S.key = key; S.builds++;
    S.tainted = false;
    try { S.info = info(); drawFront(); drawBack(); } catch (e) { console.error('[postcard] draw:', e); busy(false, 'Sorry, this card could not be drawn.'); return false; }
    S.sheet.setTitle(S.info.year > today() ? 'Postcard from the future' : S.info.year === today() ? 'Postcard from today' : 'Postcard from the past');
    drawEras(); describe();
    const dis = S.tainted;
    for (const b of [$('.pc-save', S.sheet.foot), $('.pc-share', S.sheet.foot)]) b.disabled = dis;
    busy(false, dis ? 'This view holds a picture from another site that the browser won\'t let us save. Try another view.' : '');
    return true;
  })();
  return S.ready;
}

function busy(on, msg = '') {
  if (!S) return;
  const el = $('.pc-dev', S.sheet.body);
  el.textContent = on ? 'Developing…' : msg;
  el.hidden = !on && !msg;
  el.classList.toggle('is-msg', !on && !!msg);
  $('.pc-card', S.sheet.body).classList.toggle('is-busy', on && !!S.shot);
}

function fonts() {
  if (!document.fonts?.load) return Promise.resolve();
  // the faces the app already loads (Fraunces and Inter); the rest are the system's
  fontsP ||= Promise.race([Promise.all(['800 80px Fraunces', '600 80px Fraunces', '700 40px Inter', '500 20px Inter'].map((f) => document.fonts.load(f).catch(() => {}))), sleep(2500)]);
  return fontsP;
}

/** A copy of the view on screen: the 3D view's canvas, drawn now; or the map's, read in the frame it was drawn
 *  (neither keeps its drawing buffer, so it's copied before the frame ends). */
async function capture() {
  const a = hub.app;
  if (a.state.mode === 'depth') {
    let d = a.getDepth();
    for (let k = 0; !d && k < 60 && a.state.mode === 'depth'; k++) { await sleep(250); d = a.getDepth(); }
    if (d && a.state.mode === 'depth') {
      const src = d.renderer.domElement;
      const c = blank(src.width, src.height), x = c.getContext('2d');
      // the 3D view's own backdrop (its canvas is transparent; the page behind it is this gradient)
      const g = x.createRadialGradient(c.width / 2, c.height * 0.3, 0, c.width / 2, c.height * 0.3, Math.hypot(c.width, c.height) * 0.6);
      g.addColorStop(0, '#2a3442'); g.addColorStop(1, '#10141b');
      x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
      d.drawNow();
      x.drawImage(src, 0, 0);
      d.invalidate(false);   // back to drawing on its own
      // the old map on this ground, to credit: it's in the snapshot taken when the block was built, whatever the
      // 2D map shows since
      c.oldMap = d.tex?.overlay || null;
      return c;
    }
  }
  const m = a.map2d.map;
  return new Promise((resolve) => {
    let done = false, t = 0;
    const take = () => {
      if (done) return;
      done = true; clearTimeout(t);
      m.off('idle', take); m.off('render', take);
      const src = m.getCanvas(), c = blank(src.width, src.height);
      c.getContext('2d').drawImage(src, 0, 0);
      c.oldMap = a.map2d.overlayOpacity > 0 ? a.map2d.overlay : null;   // the old map laid over it, if one is on show
      resolve(c);
    };
    // 'idle' comes at the end of a frame with everything loaded and placed, in the task that drew it
    m.once('idle', take);
    // (a map that never rests, with live trains moving on it say: the next frame drawn, after a moment)
    t = setTimeout(() => { m.off('idle', take); m.once('render', take); m.triggerRepaint(); }, 3000);
    m.triggerRepaint();
  });
}

// ============================================================================ the facts
function info() {
  const a = hub.app, y = a.state.year, i = selected();
  const st = i !== null ? a.net.stations[i] : null;
  return { year: y, era: eraFor(y), mode: a.state.mode, station: st ? st.id : null, i, stationName: st ? a.net.stationName(st, y) : null };
}

/** The back's message: sentences worked out from the data for year y, the most telling first. */
function facts(y, i = null) {
  const a = hub.app, net = a.net, G = a.state.groups, T = today();
  const out = [];
  const lname = (id, yr = y) => net.lineName(id, yr);
  if (y > T) {
    const nsT = net.countStations(T, G);
    out.push(`It's ${y}, or it might be: this is London as the proposals see it.`);
    out.push(`Built by ${T}: ${plural(nsT, 'station')}.`);
    const shown = a.future ? a.future.shown({ ...a.state, year: y }) : [];
    const n = a.future ? a.future.count({ ...a.state, year: y }) : 0;
    if (shown.length) {
      out.push(`On the map: ${plural(shown.length, 'proposal')}${n ? ` with ${plural(n, 'new station')}` : ''}, such as ${list(shown.slice(0, 2).map((p) => (/^the /i.test(p.name) ? p.name : 'the ' + p.name)))}.`);
      out.push('Their dates are estimates, not promises.');
    } else out.push('No proposal on the map has a date this far on yet.');
    return out;
  }
  const ns = net.countStations(y, G), km = net.lengthKm(y, G), ids = net.activeLineIds(y, G);
  const linesTxt = ids.length && ids.length <= 2 ? `on the ${list(ids.map((id) => lname(id)))}` : `on ${plural(ids.length, 'line')}`;
  out.push(`Here in ${y} there ${ns === 1 ? 'is' : 'are'} ${plural(ns, 'station')} open ${linesTxt}, about ${km < 10 ? km.toFixed(1) : fmt(km)} km of route.`);

  if (i !== null && net.stations[i]) {
    const st = net.stations[i], name = net.stationName(st, y), ivs = Object.values(st.o).flat();
    const first = Math.min(...ivs.map((v) => v[0]));
    const openNow = ivs.some(([p, q]) => isOpen(p, q, y));
    if (y < first) out.push(`${name} won't open until ${first}.`);
    else if (!openNow) out.push(`${name} has been off these lines since ${Math.max(...ivs.map(([, q]) => (q != null && q <= y ? q : -Infinity)))}.`);
    else {
      const on = net.stationLines(st, y, G).map((id) => lname(id));
      out.push(`${first === y ? `${name} opens this year!` : `${name} first opened in ${first}.`}${on.length ? ` Trains call on the ${list(on)}.` : ''}`);
    }
    if (name !== st.n && y < T) out.push(`(Today it's called ${st.n}.)`);
  }

  // what happened this year
  const opened = [], closed = [], renamed = [];
  net.stations.forEach((st) => {
    const now = net.stationLines(st, y, G).length > 0, before = y > a.YEAR_MIN && net.stationLines(st, y - 1, G).length > 0;
    if (now && !before && y > a.YEAR_MIN) opened.push(net.stationName(st, y));
    if (!now && before) closed.push(net.stationName(st, y - 1));
    for (const [until, nm] of st.old || []) if (until === y && now) renamed.push([nm, net.stationName(st, y)]);
  });
  const ev = net.events.find((e) => e[0] === y)?.[1];
  if (ev) out.push(ev);
  const newLines = ids.filter((id) => net.firstYear(id) === y).map((id) => lname(id)).filter((n) => !ev?.includes(n));
  if (newLines.length) out.push(`New this year: the ${list(newLines)}.`);
  const some = (xs) => (xs.length > 3 ? `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more` : list(xs));
  if (opened.length) out.push(`${opened.length === 1 ? 'New station' : `${opened.length} new stations`}: ${some(opened)}.`);
  if (renamed.length) out.push(renamed.length === 1 ? `${renamed[0][0]} is now called ${renamed[0][1]}.` : `Renamed: ${some(renamed.map(([p, q]) => `${p} (now ${q})`))}.`);
  if (closed.length) out.push(`Gone this year: ${some(closed)}.`);
  if (!opened.length && !closed.length && !ev && y > a.YEAR_MIN) out.push('A quiet year: no stations opened or closed.');
  const y0 = net.events[0]?.[0];
  if (y0 && y > y0) out.push(`It's ${plural(y - y0, 'year')} since the first underground trains ran in ${y0}.`);
  return out;
}

/** The cards' text for screen readers (canvases are pictures). */
function describe() {
  if (!S?.info) return;
  const I = S.info, f = facts(I.year, I.i);
  S.front.setAttribute('aria-label', `Postcard front, ${I.era.name} style: the ${I.mode === 'depth' ? '3D view' : 'map'} of London in ${I.year}${I.stationName ? `, at ${I.stationName}` : ''}.`);
  S.back.setAttribute('aria-label', `Postcard back. ${toLine ? `To ${toLine}. ` : ''}${f.join(' ')}`);
}

// ============================================================================ drawing: shared pieces
function noiseTile() {
  if (noiseTile.c) return noiseTile.c;
  const c = blank(256, 256), x = c.getContext('2d'), im = x.createImageData(256, 256), r = rng(11);
  for (let i = 0; i < im.data.length; i += 4) { const v = 96 + r() * 64; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
  x.putImageData(im, 0, 0);
  return (noiseTile.c = c);
}

/** Card stock: a colour, a fine grain and a little ageing towards the edges. */
function paper(x, X, Y, w, h, colour, grain = 0.09, edge = 0.1) {
  x.save();
  x.fillStyle = colour; x.fillRect(X, Y, w, h);
  x.globalAlpha = grain; x.globalCompositeOperation = 'overlay';
  x.fillStyle = x.createPattern(noiseTile(), 'repeat'); x.fillRect(X, Y, w, h);
  x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  if (edge) {
    const g = x.createRadialGradient(X + w / 2, Y + h / 2, Math.min(w, h) * 0.35, X + w / 2, Y + h / 2, Math.hypot(w, h) * 0.62);
    g.addColorStop(0, 'rgba(90,60,20,0)'); g.addColorStop(1, `rgba(90,60,20,${edge})`);
    x.fillStyle = g; x.fillRect(X, Y, w, h);
  }
  x.restore();
}

function rampLUT(cols) {
  const rgb = cols.map((c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)));
  const L = [new Uint8ClampedArray(256), new Uint8ClampedArray(256), new Uint8ClampedArray(256)];
  for (let v = 0; v < 256; v++) {
    const t = v / 255, [p, q, u] = t < 0.5 ? [rgb[0], rgb[1], t * 2] : [rgb[1], rgb[2], (t - 0.5) * 2];
    for (let k = 0; k < 3; k++) L[k][v] = p[k] + (q[k] - p[k]) * u;
  }
  return L;
}

/** The picture, cropped to fill w×h (zoomed in by `zoom`), toned in a style. */
function toned(src, w, h, tone, { zoom = 1, seed = 1 } = {}) {
  const c = blank(w, h), x = c.getContext('2d');
  const sa = src.width / src.height, da = w / h;
  let sw = sa > da ? src.height * da : src.width, sh = sa > da ? src.height : src.width / da;
  sw /= zoom; sh /= zoom;
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, w, h);
  const T = TONES[tone];
  let img;
  try { img = x.getImageData(0, 0, c.width, c.height); } catch (e) { if (S) S.tainted = true; return c; }   // a tainted canvas: shown, not saved
  const d = img.data, n = d.length;
  const C = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) C[v] = (v - 128) * T.con + 128 + (T.lift || 0);
  const R = T.ramp ? rampLUT(T.ramp) : null, mix = R ? T.mix : 0;
  const sat = T.sat ?? 1, [mr, mg, mb] = T.mul || [1, 1, 1], gr = (T.grain || 0) / 128;
  let k = seed | 0;
  for (let i = 0; i < n; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2];
    const l = (r * 54 + g * 183 + b * 19) >> 8;
    if (sat !== 1) { r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat; }
    r = C[r < 0 ? 0 : r > 255 ? 255 : r | 0]; g = C[g < 0 ? 0 : g > 255 ? 255 : g | 0]; b = C[b < 0 ? 0 : b > 255 ? 255 : b | 0];
    if (mix) { const t = C[l]; r += (R[0][t] - r) * mix; g += (R[1][t] - g) * mix; b += (R[2][t] - b) * mix; }
    let z = 0;
    if (gr) { k = (Math.imul(k, 1664525) + 1013904223) | 0; z = ((k >>> 24) - 128) * gr; }
    d[i] = r * mr + z; d[i + 1] = g * mg + z; d[i + 2] = b * mb + z;
  }
  x.putImageData(img, 0, 0);
  return c;
}

function vignette(x, X, Y, w, h, colour, inner = 0.42) {
  const g = x.createRadialGradient(X + w / 2, Y + h / 2, Math.min(w, h) * inner, X + w / 2, Y + h / 2, Math.hypot(w, h) * 0.56);
  g.addColorStop(0, colour.replace(/[\d.]+\)$/, '0)')); g.addColorStop(1, colour);
  x.save(); x.fillStyle = g; x.fillRect(X, Y, w, h); x.restore();
}

/** Old prints: specks of dust and a few fine scratches. */
function wear(x, X, Y, w, h, r, n = 60, light = 'rgba(255,248,230,.5)', dark = 'rgba(40,25,10,.35)') {
  x.save();
  for (let k = 0; k < n; k++) {
    x.fillStyle = r() < 0.6 ? light : dark;
    x.beginPath(); x.arc(X + r() * w, Y + r() * h, 0.6 + r() * 2.2, 0, Math.PI * 2); x.fill();
  }
  x.strokeStyle = light; x.lineWidth = 1;
  for (let k = 0; k < 5; k++) {
    const sx = X + r() * w, sy = Y + r() * h * 0.3, len = h * (0.3 + r() * 0.6);
    x.globalAlpha = 0.25 + r() * 0.3;
    x.beginPath(); x.moveTo(sx, sy); x.quadraticCurveTo(sx + (r() - 0.5) * 40, sy + len / 2, sx + (r() - 0.5) * 60, Math.min(Y + h, sy + len)); x.stroke();
  }
  x.restore();
}

function rrect(x, X, Y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  x.beginPath();
  x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r);
  x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath();
}

/** Text, centred by default; shrunk to fit maxW; with optional letter-spacing, outline and shadow. */
function txt(x, s, X, Y, { font, color = '#000', align = 'center', base = 'alphabetic', spacing = 0, maxW = 0, stroke = null, strokeW = 0, shadow = null, rot = 0 } = {}) {
  x.save();
  x.translate(X, Y); if (rot) x.rotate(rot);
  x.textAlign = align; x.textBaseline = base;
  const set = (f, sp) => { x.font = f; if ('letterSpacing' in x) x.letterSpacing = `${sp}px`; };
  set(font, spacing);
  if (maxW) {
    const wd = x.measureText(s).width;
    if (wd > maxW) {
      const k = maxW / wd;
      set(font.replace(/([\d.]+)px/, (_, v) => `${Math.floor(v * k)}px`), spacing * k);
    }
  }
  if (shadow) { [x.shadowColor, x.shadowBlur, x.shadowOffsetX, x.shadowOffsetY] = shadow; }
  if (stroke) { x.lineJoin = 'round'; x.strokeStyle = stroke; x.lineWidth = strokeW; x.strokeText(s, 0, 0); x.shadowColor = 'transparent'; }
  if (color) { x.fillStyle = color; x.fillText(s, 0, 0); }
  x.restore();
}

function wrap(x, s, maxW) {
  const words = s.split(/\s+/), lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (line && x.measureText(t).width > maxW) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

/** Letters round a circle: on top reading clockwise, or along the bottom reading left to right. */
function arcText(x, s, r, top, font, spacing = 0) {
  x.save();
  x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle';
  if ('letterSpacing' in x) x.letterSpacing = '0px';
  const ws = [...s].map((ch) => x.measureText(ch).width + spacing);
  const span = (ws.reduce((p, q) => p + q, 0) - spacing) / r;
  let a = top ? -Math.PI / 2 - span / 2 : Math.PI / 2 + span / 2;
  [...s].forEach((ch, k) => {
    const half = (ws[k] - spacing) / 2 / r;
    a += top ? half : -half;
    x.save(); x.rotate(a); x.translate(r, 0); x.rotate(top ? Math.PI / 2 : -Math.PI / 2); x.fillText(ch, 0, 0); x.restore();
    a += top ? half + spacing / r : -half - spacing / r;
  });
  x.restore();
}

// ============================================================================ the fronts
function drawFront() {
  // landscape, or portrait when the view on screen is (a phone held upright): the same number of pixels either way
  const I = S.info, tall = S.shot.height > S.shot.width * 1.15, fw = tall ? H : W, fh = tall ? W : H;
  if (S.front.width !== fw || S.front.height !== fh) { S.front.width = fw; S.front.height = fh; }
  const x = S.front.getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, fw, fh);
  x.save();
  FRONTS[I.era.id](x, fw, fh - FOOT, S.shot, I, I.era, rng(I.year * 7919 + 17));
  x.restore();
  footer(x, I.era, fw, fh);
  aspect();
}

/** The preview takes the shape of the side on show. */
function aspect() {
  const c = S.side === 'back' ? S.back : S.front;
  $('.pc-card', S.sheet.body).style.setProperty('--pc-ar', `${c.width} / ${c.height}`);
}

const FRONTS = {
  // ---- an albumen print with an arched top, mounted on card with ruled borders and corner ornaments
  victorian(x, w, h, src, I, E, r) {
    paper(x, 0, 0, w, h, E.paper, 0.1, 0.16);
    x.strokeStyle = E.ink; x.lineWidth = 7; x.strokeRect(26, 26, w - 52, h - 52);
    x.lineWidth = 2; x.strokeRect(42, 42, w - 84, h - 84);
    for (const [cx, cy] of [[42, 42], [w - 42, 42], [w - 42, h - 42], [42, h - 42]]) {
      x.fillStyle = E.paper; x.fillRect(cx - 17, cy - 17, 34, 34);
      x.save(); x.translate(cx, cy); x.rotate(Math.PI / 4);
      x.strokeStyle = E.ink; x.lineWidth = 2.5; x.strokeRect(-12, -12, 24, 24);
      x.fillStyle = E.accent; x.fillRect(-5, -5, 10, 10); x.restore();
    }
    const px = 120, py = 96, pw = w - 240, ph = Math.round(h * 0.65), R = 150;
    const arch = (o) => {
      x.beginPath(); x.moveTo(px - o, py + ph + o); x.lineTo(px - o, py + R);
      x.arcTo(px - o, py - o, px + R, py - o, R + o); x.lineTo(px + pw - R, py - o);
      x.arcTo(px + pw + o, py - o, px + pw + o, py + R, R + o); x.lineTo(px + pw + o, py + ph + o); x.closePath();
    };
    x.save(); x.shadowColor = 'rgba(60,35,10,.35)'; x.shadowBlur = 12; x.shadowOffsetY = 3; arch(0); x.fillStyle = '#2a1a0c'; x.fill(); x.restore();
    x.save(); arch(0); x.clip();
    x.drawImage(toned(src, pw, ph, 'sepia', { seed: I.year }), px, py);
    vignette(x, px, py, pw, ph, 'rgba(55,30,10,.6)', 0.3);
    wear(x, px, py, pw, ph, r, 90);
    x.restore();
    arch(16); x.strokeStyle = E.ink; x.lineWidth = 2; x.stroke();
    const cy = py + ph + 16, room = h - 52 - cy;
    const lines = I.stationName ? 3 : 2, step = room / (lines + 0.6);
    txt(x, 'GREETINGS FROM LONDON', w / 2, cy + step * 1.05, { font: `600 64px ${DISPLAY}`, color: E.ink, spacing: 10, maxW: w - 320 });
    let ly = cy + step * 2;
    if (I.stationName) { txt(x, I.stationName, w / 2, ly - 4, { font: `italic 46px ${SERIF}`, color: E.accent, maxW: w - 420 }); ly += step; }
    txt(x, String(I.year), w / 2, ly, { font: `800 44px ${DISPLAY}`, color: E.ink, spacing: 6 });
    x.save(); x.strokeStyle = E.ink; x.lineWidth = 2;
    for (const s of [-1, 1]) { x.beginPath(); x.moveTo(w / 2 + s * 90, ly - 15); x.lineTo(w / 2 + s * 260, ly - 15); x.stroke(); x.beginPath(); x.arc(w / 2 + s * 274, ly - 15, 5, 0, Math.PI * 2); x.fillStyle = E.ink; x.fill(); }
    x.restore();
  },

  // ---- a hand-tinted print with rounded corners in an art-nouveau frame of whiplash curls, a souvenir title in red
  edwardian(x, w, h, src, I, E, r) {
    paper(x, 0, 0, w, h, E.paper, 0.08, 0.12);
    const px = 74, py = 74, pw = w - 148, ph = h - 148;
    x.save(); rrect(x, px, py, pw, ph, 30); x.clip();
    x.drawImage(toned(src, pw, ph, 'tint', { seed: I.year }), px, py);
    vignette(x, px, py, pw, ph, 'rgba(70,50,25,.5)', 0.36);
    wear(x, px, py, pw, ph, r, 50);
    x.restore();
    x.strokeStyle = E.accent; x.lineWidth = 4; rrect(x, px - 18, py - 18, pw + 36, ph + 36, 44); x.stroke();
    x.lineWidth = 1.6; rrect(x, px - 30, py - 30, pw + 60, ph + 60, 54); x.stroke();
    const curl = () => {   // a whiplash curl and a three-petal bud, for the top-left corner (mirrored for the others)
      x.beginPath(); x.moveTo(0, 150); x.bezierCurveTo(0, 40, 40, 0, 150, 0); x.stroke();
      x.beginPath(); x.moveTo(26, 120); x.bezierCurveTo(30, 60, 70, 30, 120, 26); x.bezierCurveTo(90, 50, 60, 70, 46, 46); x.stroke();
      for (const a of [-0.5, 0.2, 0.9]) { x.save(); x.translate(44, 44); x.rotate(a - Math.PI / 4); x.beginPath(); x.ellipse(0, -16, 7, 16, 0, 0, Math.PI * 2); x.fill(); x.restore(); }
    };
    x.save(); x.strokeStyle = E.accent; x.fillStyle = E.accent; x.lineWidth = 3;
    for (const [tx, ty, sx, sy] of [[px - 18, py - 18, 1, 1], [px + pw + 18, py - 18, -1, 1], [px + pw + 18, py + ph + 18, -1, -1], [px - 18, py + ph + 18, 1, -1]]) {
      x.save(); x.translate(tx, ty); x.scale(sx, sy); curl(); x.restore();
    }
    x.restore();
    const red = '#9b1f1a', cream = 'rgba(247,240,222,.96)';
    txt(x, 'A Souvenir of London', px + 70, py + ph - 108, { font: `italic 700 96px ${SERIF}`, color: red, align: 'left', stroke: cream, strokeW: 14, maxW: pw - 140 });
    txt(x, I.stationName ? `${I.stationName} · ${I.year}` : String(I.year), px + 76, py + ph - 46, { font: `italic 700 50px ${SERIF}`, color: red, align: 'left', stroke: cream, strokeW: 10, maxW: pw - 160 });
  },

  // ---- a duotone print in a stepped Art Deco window, gold lines, a sunburst behind the title
  deco(x, w, h, src, I, E) {
    x.fillStyle = '#15213a'; x.fillRect(0, 0, w, h);
    x.save(); x.globalAlpha = 0.07; x.globalCompositeOperation = 'overlay'; x.fillStyle = x.createPattern(noiseTile(), 'repeat'); x.fillRect(0, 0, w, h); x.restore();
    const gold = '#d6ad55', px = 96, py = 84, pw = w - 192, ph = h - 84 - 318;
    const stepped = (o, s = 54) => {
      const X = px - o, Y = py - o, Wd = pw + 2 * o, Ht = ph + 2 * o, q = s / 2;
      x.beginPath();
      x.moveTo(X + s, Y); x.lineTo(X + Wd - s, Y); x.lineTo(X + Wd - s, Y + q); x.lineTo(X + Wd - q, Y + q); x.lineTo(X + Wd - q, Y + s); x.lineTo(X + Wd, Y + s);
      x.lineTo(X + Wd, Y + Ht - s); x.lineTo(X + Wd - q, Y + Ht - s); x.lineTo(X + Wd - q, Y + Ht - q); x.lineTo(X + Wd - s, Y + Ht - q); x.lineTo(X + Wd - s, Y + Ht);
      x.lineTo(X + s, Y + Ht); x.lineTo(X + s, Y + Ht - q); x.lineTo(X + q, Y + Ht - q); x.lineTo(X + q, Y + Ht - s); x.lineTo(X, Y + Ht - s);
      x.lineTo(X, Y + s); x.lineTo(X + q, Y + s); x.lineTo(X + q, Y + q); x.lineTo(X + s, Y + q); x.lineTo(X + s, Y); x.closePath();
    };
    x.save(); stepped(0); x.clip();
    x.drawImage(toned(src, pw, ph, 'deco', { seed: I.year }), px, py);
    vignette(x, px, py, pw, ph, 'rgba(10,18,32,.5)', 0.35);
    x.restore();
    x.strokeStyle = gold; x.lineWidth = 4; stepped(16, 62); x.stroke();
    x.lineWidth = 1.6; stepped(28, 70); x.stroke();
    // the sunburst, from below the card
    const top = py + ph + 44, bot = h - 34, cx = w / 2;
    x.save(); x.beginPath(); x.rect(40, top, w - 80, bot - top); x.clip();
    x.fillStyle = 'rgba(255,236,190,.055)';
    for (let k = 0; k < 28; k += 2) {
      const a0 = Math.PI + (k / 28) * Math.PI, a1 = Math.PI + ((k + 1) / 28) * Math.PI;
      x.beginPath(); x.moveTo(cx, bot + 140); x.lineTo(cx + Math.cos(a0) * 2000, bot + 140 + Math.sin(a0) * 2000); x.lineTo(cx + Math.cos(a1) * 2000, bot + 140 + Math.sin(a1) * 2000); x.closePath(); x.fill();
    }
    x.restore();
    x.strokeStyle = gold; x.lineWidth = 2;
    for (const yy of [top, bot]) { x.beginPath(); x.moveTo(60, yy); x.lineTo(w - 60, yy); x.stroke(); }
    txt(x, 'GREETINGS FROM', cx, top + 64, { font: `600 34px ${DISPLAY}`, color: '#efe2c0', spacing: 16 });
    const g = x.createLinearGradient(0, top + 90, 0, top + 230);
    g.addColorStop(0, '#f4d98c'); g.addColorStop(0.55, '#c99a3e'); g.addColorStop(1, '#f0d27f');
    txt(x, 'LONDON', cx, top + 206, { font: `800 150px ${DISPLAY}`, color: g, spacing: 30, maxW: w - 300 });
    // the year (and station) on a plate across the bottom of the picture
    const label = I.stationName ? `${I.stationName.toUpperCase()} · ${I.year}` : String(I.year);
    x.font = `700 34px ${DISPLAY}`; if ('letterSpacing' in x) x.letterSpacing = '6px';
    const lw = Math.min(pw - 200, x.measureText(label).width + 80);
    x.fillStyle = '#15213a'; x.strokeStyle = gold; x.lineWidth = 3;
    x.beginPath(); x.moveTo(cx - lw / 2 - 26, py + ph + 16); x.lineTo(cx - lw / 2, py + ph - 14); x.lineTo(cx + lw / 2, py + ph - 14); x.lineTo(cx + lw / 2 + 26, py + ph + 16);
    x.lineTo(cx + lw / 2, py + ph + 46); x.lineTo(cx - lw / 2, py + ph + 46); x.closePath(); x.fill(); x.stroke();
    if ('letterSpacing' in x) x.letterSpacing = '0px';
    txt(x, label, cx, py + ph + 28, { font: `700 34px ${DISPLAY}`, color: '#f0d690', spacing: 6, maxW: lw - 40 });
  },

  // ---- a faded colour print with a scalloped edge in a white border, a script greeting across it
  postwar(x, w, h, src, I, E, r) {
    paper(x, 0, 0, w, h, '#f7f3ea', 0.06, 0.06);
    const m = 54, px = m, py = m, pw = w - 2 * m, ph = h - 2 * m - 70;
    const scallop = () => {   // a deckled edge: little bumps all round
      const s = 22;
      x.beginPath(); x.moveTo(px, py);
      for (let X = px; X < px + pw; X += s) x.quadraticCurveTo(X + s / 2, py - 7, Math.min(px + pw, X + s), py);
      for (let Y = py; Y < py + ph; Y += s) x.quadraticCurveTo(px + pw + 7, Y + s / 2, px + pw, Math.min(py + ph, Y + s));
      for (let X = px + pw; X > px; X -= s) x.quadraticCurveTo(X - s / 2, py + ph + 7, Math.max(px, X - s), py + ph);
      for (let Y = py + ph; Y > py; Y -= s) x.quadraticCurveTo(px - 7, Y - s / 2, px, Math.max(py, Y - s));
      x.closePath();
    };
    x.save(); x.shadowColor = 'rgba(0,0,0,.25)'; x.shadowBlur = 10; x.shadowOffsetY = 2; scallop(); x.fillStyle = '#ccc'; x.fill(); x.restore();
    x.save(); scallop(); x.clip();
    x.drawImage(toned(src, pw, ph, 'faded', { seed: I.year }), px, py);
    vignette(x, px, py, pw, ph, 'rgba(90,60,30,.32)', 0.45);
    wear(x, px, py, pw, ph, r, 24, 'rgba(255,255,255,.35)', 'rgba(60,40,20,.2)');
    x.restore();
    txt(x, 'Greetings from London', px + 70, py + ph - 90, { font: `italic 700 112px ${SERIF}`, color: '#fffaf0', align: 'left', rot: -0.07,
      shadow: ['rgba(30,15,5,.55)', 10, 4, 5], maxW: pw - 160 });
    const cap = `${I.stationName ? I.stationName + ', ' : ''}London · ${I.year}`;
    txt(x, cap, px + 6, h - m + 2, { font: `italic 36px ${SERIF}`, color: '#5b5048', align: 'left', maxW: pw * 0.7 });
    txt(x, String(I.year), px + pw - 6, h - m + 2, { font: `600 36px ${DISPLAY}`, color: E.accent, align: 'right', spacing: 4 });
  },

  // ---- the big-letter card: LONDON in giant letters filled with the picture, over a punchy colour print
  chrome(x, w, h, src, I, E) {
    x.fillStyle = '#fbf8f1'; x.fillRect(0, 0, w, h);
    const m = 36, px = m, py = m, pw = w - 2 * m, ph = h - 2 * m;
    x.save(); rrect(x, px, py, pw, ph, 34); x.clip();
    x.drawImage(toned(src, pw, ph, 'chrome', { seed: I.year }), px, py);
    x.fillStyle = 'rgba(25,12,45,.32)'; x.fillRect(px, py, pw, ph);
    x.restore();
    const word = 'LONDON', cx = w / 2;
    x.font = `800 100px ${DISPLAY}`; if ('letterSpacing' in x) x.letterSpacing = '6px';
    const fs = Math.min(380, Math.floor((pw * (w < h ? 0.9 : 0.84)) / x.measureText(word).width * 100));
    const font = `800 ${fs}px ${DISPLAY}`, base = py + ph / 2 + fs * 0.36;
    const sp = fs * 0.06;
    // the extrusion, then a white outline, then the letters filled with a hotter, closer crop of the picture
    for (let k = 22; k >= 1; k--) txt(x, word, cx + k * 1.6, base + k * 1.6, { font, color: k > 18 ? '#3a0f05' : '#c2410c', spacing: sp });
    txt(x, word, cx, base, { font, color: null, stroke: '#ffffff', strokeW: 22, spacing: sp });
    const L = toned(src, w, h, 'hot', { zoom: 1.7, seed: I.year + 1 }), lx = L.getContext('2d');
    // a sunset wash over the letters' picture, the way the old big-letter cards were printed
    const sun = lx.createLinearGradient(0, base - fs * 0.75, 0, base);
    sun.addColorStop(0, '#ffe066'); sun.addColorStop(0.5, '#ff9a3c'); sun.addColorStop(1, '#ff4f7b');
    lx.globalCompositeOperation = 'multiply'; lx.fillStyle = sun; lx.fillRect(0, 0, w, h);
    lx.globalCompositeOperation = 'destination-in';
    txt(lx, word, cx, base, { font, color: '#000', spacing: sp });
    x.drawImage(L, 0, 0);
    txt(x, word, cx, base, { font, color: null, stroke: 'rgba(30,10,0,.8)', strokeW: 3, spacing: sp });
    txt(x, 'Greetings from', cx - fs * 1.15, base - fs * 0.86, { font: `italic 700 ${Math.round(fs * 0.3)}px ${SERIF}`, color: '#fff', align: 'left', rot: -0.08,
      stroke: '#c2410c', strokeW: 10, shadow: ['rgba(0,0,0,.45)', 8, 3, 4] });
    // the year on a round sticker; the station on a ribbon
    const sx = px + pw - 150, sy = py + ph - 140;
    x.save(); x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = 12; x.shadowOffsetY = 4;
    x.fillStyle = '#ffd23f'; x.beginPath(); x.arc(sx, sy, 104, 0, Math.PI * 2); x.fill(); x.restore();
    x.strokeStyle = '#c2410c'; x.lineWidth = 5; x.beginPath(); x.arc(sx, sy, 90, 0, Math.PI * 2); x.stroke();
    txt(x, String(I.year), sx, sy + 24, { font: `800 72px ${DISPLAY}`, color: '#c2410c', rot: -0.12 });
    if (I.stationName) {
      x.font = `700 44px ${SANS}`;
      const tw = Math.min(pw * 0.55, x.measureText(I.stationName).width + 70);
      x.save(); x.translate(px + 60, py + ph - 140); x.rotate(-0.03);
      x.fillStyle = '#fff'; rrect(x, 0, 0, tw, 76, 38); x.shadowColor = 'rgba(0,0,0,.3)'; x.shadowBlur = 10; x.fill();
      x.shadowColor = 'transparent';
      txt(x, I.stationName, tw / 2, 52, { font: `700 44px ${SANS}`, color: '#2a2420', maxW: tw - 50 });
      x.restore();
    }
  },

  // ---- a clean full-bleed photo with a keyline and a quiet title
  modern(x, w, h, src, I) {
    x.drawImage(toned(src, w, h, 'modern', { seed: I.year }), 0, 0);
    const g = x.createLinearGradient(0, h * 0.55, 0, h);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.6)');
    x.fillStyle = g; x.fillRect(0, h * 0.55, w, h * 0.45);
    x.strokeStyle = 'rgba(255,255,255,.92)'; x.lineWidth = 5; x.strokeRect(30, 30, w - 60, h - 60);
    txt(x, 'London', 92, h - 150, { font: `700 132px ${SANS}`, color: '#fff', align: 'left', spacing: -2, shadow: ['rgba(0,0,0,.35)', 12, 0, 2] });
    txt(x, I.stationName ? `${I.stationName} · ${I.year}` : String(I.year), 98, h - 84, { font: `500 46px ${SANS}`, color: 'rgba(255,255,255,.92)', align: 'left', maxW: w - 220 });
  },

  // ---- the proposals: a cyanotype print on blueprint paper with a grid and a drawing's title block
  blueprint(x, w, h, src, I) {
    x.fillStyle = '#0d2c5e'; x.fillRect(0, 0, w, h);
    const m = 44, px = m, py = m, pw = w - 2 * m, ph = h - 2 * m;
    x.drawImage(toned(src, pw, ph, 'cyan', { seed: I.year }), px, py);
    x.save(); x.strokeStyle = 'rgba(255,255,255,.1)'; x.lineWidth = 1;
    for (let X = px; X <= px + pw; X += 60) { x.beginPath(); x.moveTo(X + 0.5, py); x.lineTo(X + 0.5, py + ph); x.stroke(); }
    for (let Y = py; Y <= py + ph; Y += 60) { x.beginPath(); x.moveTo(px, Y + 0.5); x.lineTo(px + pw, Y + 0.5); x.stroke(); }
    x.restore();
    x.strokeStyle = 'rgba(235,244,255,.9)'; x.lineWidth = 3; x.strokeRect(px, py, pw, ph); x.lineWidth = 1.5; x.strokeRect(px + 14, py + 14, pw - 28, ph - 28);
    // the title block
    const bw = 700, bh = 210, bx = px + pw - 14 - bw, by = py + ph - 14 - bh;
    x.fillStyle = 'rgba(9,34,74,.9)'; x.fillRect(bx, by, bw, bh);
    x.strokeStyle = 'rgba(235,244,255,.9)'; x.lineWidth = 2; x.strokeRect(bx, by, bw, bh);
    x.beginPath(); x.moveTo(bx, by + 92); x.lineTo(bx + bw, by + 92); x.moveTo(bx, by + 152); x.lineTo(bx + bw, by + 152); x.moveTo(bx + 330, by + 92); x.lineTo(bx + 330, by + 152); x.stroke();
    const ink = '#e8f2ff';
    txt(x, 'POSTCARD FROM THE FUTURE?', bx + 24, by + 60, { font: `700 38px ${MONO}`, color: ink, align: 'left', maxW: bw - 48 });
    txt(x, `YEAR ${I.year}`, bx + 24, by + 134, { font: `700 34px ${MONO}`, color: ink, align: 'left' });
    txt(x, I.stationName ? I.stationName.toUpperCase() : 'LONDON', bx + 354, by + 134, { font: `600 30px ${MONO}`, color: ink, align: 'left', maxW: bw - 378 });
    txt(x, 'PROPOSALS ONLY · DATES ARE ESTIMATES', bx + 24, by + 192, { font: `500 24px ${MONO}`, color: '#a9c6ee', align: 'left', maxW: bw - 48 });
  },
};

/** The printer's strip: the map's credits and ours, on every card. */
function footer(x, E, W = 1800, H = 1200) {
  const y = H - FOOT;
  x.save();
  x.fillStyle = E.foot; x.fillRect(0, y, W, FOOT);
  x.fillStyle = E.footInk || 'rgba(40,36,30,.78)';
  x.textBaseline = 'middle';
  const right = 'Tube Time Machine · not affiliated with TfL';
  const left = credits();
  let fs = 19;
  for (; fs > 13; fs--) {
    x.font = `500 ${fs}px ${SANS}`;
    if (x.measureText(left).width + x.measureText(right).width + 80 <= W - 56) break;
  }
  x.font = `500 ${fs}px ${SANS}`;
  if (x.measureText(left).width + x.measureText(right).width + 80 <= W - 56) {
    x.textAlign = 'left'; x.fillText(left, 28, y + FOOT / 2);
    x.textAlign = 'right'; x.fillText(right, W - 28, y + FOOT / 2);
  } else {   // two lines
    x.font = `500 14px ${SANS}`;
    x.textAlign = 'left'; x.fillText(left, 28, y + FOOT / 2 - 9, W - 56);
    x.fillText(right, 28, y + FOOT / 2 + 11, W - 56);
  }
  x.restore();
}

function credits() {
  const a = hub.app, parts = [];
  // the base map's own credits, as its attribution control shows them
  const attr = ($('.maplibregl-ctrl-attrib-inner', a.map2d.map.getContainer())?.textContent || '').replace(/\s+/g, ' ').replace(/\s*\|\s*/g, ' ').trim();
  if (attr) parts.push(`Map: ${attr}`);
  // the lines and stations drawn on it
  const lines = (a.net.attribution || []).find((s) => /^Track and station geometry/i.test(s));
  if (lines) parts.push('Lines: ' + lines.replace(/^Track and station geometry:\s*/i, '').replace(/,\s*derived from.*$/i, ''));
  // the old map in the picture, if there is one (noted by capture())
  const ov = S?.shot?.oldMap;
  if (ov) parts.push(`Old map: ${ov.title} (${ov.year}), ${ov.credit}${ov.license ? `, ${ov.license}` : ''}`);
  return parts.join(' · ');
}

// ============================================================================ the back
function drawBack() {
  const I = S.info, E = I.era, x = S.back.getContext('2d'), h = H - FOOT;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, W, H);
  paper(x, 0, 0, W, h, E.paper, 0.08, 0.08);
  const mid = Math.round(W * 0.56);
  x.strokeStyle = E.ink; x.globalAlpha = 0.85;
  if (E.id === 'blueprint') { x.setLineDash([10, 8]); }
  x.lineWidth = 2.5; x.strokeRect(30, 30, W - 60, h - 60);
  x.setLineDash([]); x.globalAlpha = 1;
  // the heading
  const head = { serif: [`600 54px ${DISPLAY}`, 'POST CARD', 18], deco: [`800 54px ${DISPLAY}`, 'POST CARD', 24], sans: [`700 46px ${SANS}`, 'POSTCARD', 10], mono: [`700 42px ${MONO}`, 'POSTCARD // FROM THE FUTURE?', 4] }[E.head];
  txt(x, head[1], W / 2, 112, { font: head[0], color: E.ink, spacing: head[2] });
  txt(x, `${E.name} series · London · ${I.year}`, W / 2, 156, { font: E.head === 'mono' ? `500 24px ${MONO}` : `italic 26px ${SERIF}`, color: E.accent, maxW: W - 400 });
  if (E.head === 'deco') {   // a gold lozenge either side of the heading
    x.font = head[0]; if ('letterSpacing' in x) x.letterSpacing = `${head[2]}px`;
    const d = x.measureText(head[1]).width / 2 + 34;
    if ('letterSpacing' in x) x.letterSpacing = '0px';
    x.fillStyle = E.accent;
    for (const s of [-1, 1]) { const cx = W / 2 + s * d; x.beginPath(); x.moveTo(cx - 12, 94); x.lineTo(cx, 82); x.lineTo(cx + 12, 94); x.lineTo(cx, 106); x.closePath(); x.fill(); }
  }
  // the dividing line
  x.strokeStyle = E.ink; x.lineWidth = 2; x.globalAlpha = 0.7;
  x.beginPath(); x.moveTo(mid, 200); x.lineTo(mid, h - 70); x.stroke(); x.globalAlpha = 1;

  // ---- the message, in "handwriting", on faint rules
  const f = facts(I.year, I.i);
  const fs = 37, lh = 56, mx = 84, mw = mid - mx - 60, top = 250, bottom = h - 80;
  x.font = `italic 400 ${fs}px ${HAND}`;
  const greet = toLine.trim() ? `Dear ${toLine.trim()},` : 'Greetings from London!';
  const sign = I.year > today() ? 'Wish you were here… one day!' : 'Wish you were here!';
  const maxLines = Math.floor((bottom - top) / lh) + 1;
  const out = [[greet]];
  let used = 1 + 1;   // the greeting, and the sign-off
  for (const s of f) {
    const ls = wrap(x, s, mw - 22);   // (each one's first line is indented)
    if (used + ls.length > maxLines) continue;   // too long for what's left: a shorter one may still fit
    out.push(ls); used += ls.length;
  }
  out.push([sign]);
  x.save();
  x.strokeStyle = E.ink; x.globalAlpha = 0.12; x.lineWidth = 1.5;
  for (let k = 0; k < maxLines; k++) { const yy = top + k * lh + 12; x.beginPath(); x.moveTo(mx, yy); x.lineTo(mid - 50, yy); x.stroke(); }
  x.restore();
  x.fillStyle = E.hand; x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  let ln = 0;
  out.forEach((ls, k) => {
    for (const s of ls) {
      const indent = k === 0 || k === out.length - 1 ? 0 : (ls[0] === s ? 22 : 0);
      x.fillText(s, mx + indent, top + ln * lh);
      ln++;
    }
  });

  // ---- the stamp, the postmark, the address
  const sw = 236, sh = 286, sx = W - 84 - sw, sy = 206;
  x.drawImage(stamp(sw, sh, I, E), sx - 12, sy - 12);
  postmark(x, sx - 50, sy + sh - 56, 112, I, E);
  const ax = mid + 70, aw = W - 90 - ax;
  x.strokeStyle = E.ink; x.lineWidth = 2; x.globalAlpha = 0.55;
  for (let k = 0; k < 4; k++) { const yy = 640 + k * 92; x.beginPath(); x.moveTo(ax, yy); x.lineTo(ax + aw, yy); x.stroke(); }
  x.globalAlpha = 1;
  txt(x, 'To:', ax, 626, { font: E.head === 'mono' ? `600 30px ${MONO}` : `600 30px ${DISPLAY}`, color: E.ink, align: 'left' });
  if (toLine.trim()) txt(x, toLine.trim(), ax + 70, 624, { font: `italic 400 44px ${HAND}`, color: E.hand, align: 'left', maxW: aw - 80 });
  footer(x, E);
}

/** An original stamp: a tunnel mouth with rails running in, framed in the era's colours, with perforated edges.
 *  No portrait, no value, no one's mark: just "LONDON" and the year. */
function stamp(w, h, I, E) {
  const c = blank(w + 24, h + 24), x = c.getContext('2d');
  const [ink, ground] = E.stamp;
  x.save(); x.translate(12, 12);
  x.shadowColor = 'rgba(0,0,0,.22)'; x.shadowBlur = 8; x.shadowOffsetY = 2;
  x.fillStyle = '#fbf7ee'; x.fillRect(0, 0, w, h);
  x.restore();
  // perforations: bites out of the edge
  x.save(); x.globalCompositeOperation = 'destination-out';
  const p = 18, rad = 6;
  for (let X = 12 + p / 2; X < w + 12; X += p) for (const Y of [12, h + 12]) { x.beginPath(); x.arc(X, Y, rad, 0, Math.PI * 2); x.fill(); }
  for (let Y = 12 + p / 2; Y < h + 12; Y += p) for (const X of [12, w + 12]) { x.beginPath(); x.arc(X, Y, rad, 0, Math.PI * 2); x.fill(); }
  x.restore();
  x.save(); x.translate(12, 12);
  const m = 18, iw = w - 2 * m, ih = h - 2 * m;
  x.fillStyle = ink; x.fillRect(m, m, iw, ih);
  const fx = m + 10, fy = m + 46, fw = iw - 20, fh = ih - 98;
  x.fillStyle = ground; x.fillRect(fx, fy, fw, fh);
  x.save(); x.beginPath(); x.rect(fx, fy, fw, fh); x.clip();
  // engraved hatching for the older styles; a sunburst for the interwar one
  if (E.id === 'victorian' || E.id === 'edwardian') {
    x.strokeStyle = ink; x.globalAlpha = 0.22; x.lineWidth = 1;
    for (let k = -fh; k < fw; k += 6) { x.beginPath(); x.moveTo(fx + k, fy); x.lineTo(fx + k + fh, fy + fh); x.stroke(); }
    x.globalAlpha = 1;
  } else if (E.id === 'deco') {
    x.fillStyle = ink; x.globalAlpha = 0.18;
    for (let k = 0; k < 18; k += 2) { const a0 = Math.PI + (k / 18) * Math.PI, a1 = Math.PI + ((k + 1) / 18) * Math.PI, ox = fx + fw / 2, oy = fy + fh * 0.62; x.beginPath(); x.moveTo(ox, oy); x.lineTo(ox + Math.cos(a0) * 300, oy + Math.sin(a0) * 300); x.lineTo(ox + Math.cos(a1) * 300, oy + Math.sin(a1) * 300); x.fill(); }
    x.globalAlpha = 1;
  }
  // the tunnel mouth: a portal of the frame colour, a dark bore, light at the far end, rails running in
  const ox = fx + fw / 2, base = fy + fh, ar = fw * 0.36, ay = base - fh * 0.5;
  x.fillStyle = ink;
  x.beginPath(); x.moveTo(ox - ar - 22, base); x.lineTo(ox - ar - 22, ay); x.arc(ox, ay, ar + 22, Math.PI, 0); x.lineTo(ox + ar + 22, base); x.closePath(); x.fill();
  x.fillStyle = E.id === 'blueprint' ? '#082048' : '#1b1712';
  x.beginPath(); x.moveTo(ox - ar, base); x.lineTo(ox - ar, ay); x.arc(ox, ay, ar, Math.PI, 0); x.lineTo(ox + ar, base); x.closePath(); x.fill();
  x.fillStyle = ground; x.globalAlpha = 0.85;
  x.beginPath(); x.arc(ox, ay + ar * 0.25, ar * 0.22, 0, Math.PI * 2); x.fill(); x.globalAlpha = 1;
  x.strokeStyle = ground; x.lineWidth = 3;
  const vy = ay + ar * 0.42;
  for (const s of [-1, 1]) { x.beginPath(); x.moveTo(ox + s * ar * 0.08, vy); x.lineTo(ox + s * ar * 0.85, base); x.stroke(); }
  x.lineWidth = 2;
  for (let k = 1; k <= 4; k++) { const t = (k / 4) ** 1.6, yy = vy + (base - vy) * t, hw = ar * (0.08 + 0.77 * t) + 6; x.beginPath(); x.moveTo(ox - hw, yy); x.lineTo(ox + hw, yy); x.stroke(); }
  // voussoirs round the arch
  x.strokeStyle = ground; x.globalAlpha = 0.5; x.lineWidth = 1.5;
  for (let k = 1; k < 9; k++) { const a = Math.PI + (k / 9) * Math.PI; x.beginPath(); x.moveTo(ox + Math.cos(a) * ar, ay + Math.sin(a) * ar); x.lineTo(ox + Math.cos(a) * (ar + 22), ay + Math.sin(a) * (ar + 22)); x.stroke(); }
  x.globalAlpha = 1;
  x.restore();
  const face = E.head === 'mono' ? MONO : E.head === 'sans' ? SANS : DISPLAY;
  txt(x, 'LONDON', w / 2, m + 33, { font: `700 26px ${face}`, color: ground, spacing: 6, maxW: iw - 20 });
  txt(x, String(I.year), w / 2, h - m - 16, { font: `800 38px ${face}`, color: ground, spacing: 3 });
  x.restore();
  return c;
}

/** A postmark: a double ring with LONDON and the year, and wavy lines running across the stamp. */
function postmark(x, cx, cy, r, I, E) {
  x.save();
  x.translate(cx, cy); x.rotate(-0.16);
  const ink = E.id === 'blueprint' ? 'rgba(13,44,94,.8)' : 'rgba(26,26,34,.72)';
  x.strokeStyle = ink; x.fillStyle = ink;
  x.lineWidth = 5; x.beginPath(); x.arc(0, 0, r, 0, Math.PI * 2); x.stroke();
  x.lineWidth = 3; x.beginPath(); x.arc(0, 0, r - 40, 0, Math.PI * 2); x.stroke();
  arcText(x, 'LONDON', r - 20, true, `700 26px ${SANS}`, 7);
  arcText(x, 'TUBE TIME MACHINE', r - 20, false, `600 17px ${SANS}`, 2.5);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `800 46px ${DISPLAY}`; if ('letterSpacing' in x) x.letterSpacing = '1px';
  x.fillText(String(I.year), 0, 2);
  x.fillRect(-34, -34, 68, 3); x.fillRect(-34, 34, 68, 3);
  // the wavy cancellation lines
  x.lineWidth = 4;
  for (let k = -2; k <= 2; k++) {
    x.beginPath();
    for (let X = r + 14; X <= r + 200; X += 6) { const Y = k * 22 + Math.sin((X / 60) * Math.PI * 2) * 7; X === r + 14 ? x.moveTo(X, Y) : x.lineTo(X, Y); }
    x.stroke();
  }
  x.restore();
}

// ============================================================================ saving and sharing
function cardBlob() {
  const c = S.side === 'back' ? S.back : S.front;
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
const fileName = () => `postcard-${S.info.year}-${S.info.era.id}${S.side === 'back' ? '-back' : ''}.png`;

function made(via) {
  const I = S.info;
  const log = hub.store.get('postcards', { n: 0, eras: {} });
  log.n = (log.n || 0) + 1;
  log.eras = log.eras || {};
  log.eras[I.era.id] = (log.eras[I.era.id] || 0) + 1;
  hub.store.set('postcards', log);
  hub.emit('postcard-made', { year: I.year, mode: I.mode, era: I.era.id, station: I.station, via });
  drawEras();
}

async function save() {
  if (!S?.info || S.tainted) return false;
  await S.ready;
  if (!S?.info) return false;
  const blob = await cardBlob();
  if (!blob) { hub.app.toast('Sorry, the card could not be saved.'); return false; }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = fileName();
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  made('save');
  hub.app.toast('Postcard saved to your downloads.', 2600);
  return true;
}

async function share() {
  if (!S?.info || S.tainted) return;
  await S.ready;
  if (!S?.info) return;
  const blob = await cardBlob();
  const file = blob && new File([blob], fileName(), { type: 'image/png' });
  if (!file || !navigator.canShare?.({ files: [file] })) { hub.app.toast('Sharing pictures isn\'t available here: try Save image.'); return; }
  try {
    await navigator.share({ files: [file], title: `A postcard from London, ${S.info.year}` });
    if (S) made('share');
  } catch (e) {
    if (e?.name !== 'AbortError') hub.app.toast('Sorry, the card could not be shared.');
  }
}
