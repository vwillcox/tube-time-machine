import { Network } from './network.js';
import { Map2D } from './map2d.js';
import { Slice, analyseSlice, drawProfile } from './slice.js';
import { Archive } from './archive.js';
import { aboutHTML, EXTERNAL_MAPS } from './about.js';
import { initSearch, selectStation } from './search.js';
import { Ghosts, initGhostTour } from './ghosts.js';
import { Live } from './live.js';
import { Future } from './future.js';
import { initHub, hub } from './hub.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const app = $('#app');

// YEAR_MAX is today; the timeline runs on to FUTURE_MAX, through extensions that are only proposals
const YEAR_MIN = 1863, YEAR_MAX = 2026, FUTURE_MAX = 2050;
const state = {
  year: YEAR_MAX,
  groups: new Set(['tube', 'dlr', 'overground', 'elizabeth']),
  morph: 0,
  ghosts: true,
  labels: true,
  showFuture: false,
  mode: 'map',
};

const SLICE_PRESETS = [
  // across Bank and Monument, so the Central, W&C and District/Circle are cut end-on above the Northern
  { name: 'Bank: five lines stacked', pts: [[-0.0930, 51.5165], [-0.0850, 51.5090]] },
  { name: 'Under the Thames', pts: [[-0.1262, 51.5092], [-0.1126, 51.5009]] },
  // north–south through King's Cross St. Pancras: four lines on top of each other, the Piccadilly along it
  { name: "King's Cross tangle", pts: [[-0.1225, 51.5360], [-0.1235, 51.5250]] },
  // follows the Northern line from Golders Green under the Heath to Hampstead and Belsize Park
  { name: 'Hampstead, the deepest', pts: [[-0.1960, 51.5730], [-0.1873, 51.5710], [-0.1817, 51.5684], [-0.1797, 51.5640], [-0.1794, 51.5591], [-0.1782, 51.5564], [-0.1640, 51.5498]] },
  { name: 'Oxford Street', pts: [[-0.1600, 51.5133], [-0.1270, 51.5168]] },
  { name: 'North to south', pts: [[-0.1300, 51.5650], [-0.1270, 51.5270], [-0.1150, 51.4620]] },
];
const AREAS = [
  { name: 'Central London', bbox: [-0.200, 51.488, -0.050, 51.540] },
  { name: 'Bank & the City', bbox: [-0.112, 51.503, -0.068, 51.523] },
  { name: 'Westminster & Waterloo', bbox: [-0.150, 51.494, -0.100, 51.516] },
  { name: "King's Cross & Euston", bbox: [-0.150, 51.518, -0.108, 51.540] },
  { name: 'Hampstead heights', bbox: [-0.210, 51.535, -0.140, 51.582] },
  { name: 'Docklands', bbox: [-0.070, 51.488, 0.020, 51.515] },
  // all the track open in the year shown, out to Reading, Shenfield or (in its day) Brill: depth3d.js works it out
  { name: 'Whole network', bbox: 'network' },
];

let net, map2d, archive, ghosts, depth = null, depthLoading = null, live = null, future = null;
let maps = [];
let currentSlice = null, sliceAnalysis = null;

function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false; toast._welcome = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), ms);
}

// ------------------------------------------------------------------ boot
async function boot() {
  // keep map tiles, fonts and terrain on disk between visits (a service worker; never TfL's live data)
  const cache = import('./cache.js').then((m) => { m.initCache(); return m; }).catch(() => null);
  // on the hosted demo (deploy/ marks the page), visit counting and, when signed in, the account button; first, so
  // signing out works whatever else goes wrong
  if (document.documentElement.hasAttribute('data-demo') || /(?:^|; )tt_demo=1/.test(document.cookie)) {
    import('./demo.js').then((m) => m.initDemo()).catch((e) => console.error('Demo account button could not start:', e));
  }
  net = await Network.load('data/network.json');
  try { maps = await (await fetch('data/maps.json')).json(); } catch { maps = []; }
  // proposed extensions: the app works without them if they can't be loaded
  try { future = await Future.load('data/future.json', { net, today: YEAR_MAX }); } catch (e) { console.error('Proposed extensions could not load:', e); }
  let thames = null;
  fetch('data/thames.json').then((r) => r.json()).then((t) => { thames = t.features[0].geometry.coordinates; window.__thames = thames; });

  ghosts = new Ghosts(net);
  map2d = new Map2D('map', net, { stationTip, onBYOMoved: saveBYOCorners, ghosts,
    junctionTip: (ids) => ghosts.junctionTip(ids, state.year, state.groups) });
  archive = new Archive(maps, { onYear: (y) => { stopPlay(); state.year = y; render(); } });
  buildTimeline();
  await map2d.ready;
  try { future?.attach(map2d); } catch (e) { console.error('Proposed extensions could not be drawn:', e); future = null; }
  buildPanel();
  if (matchMedia('(pointer: coarse)').matches) $('#depth-hint').textContent = 'Drag to orbit · two-finger drag to pan · pinch to zoom';
  initSearch({ net, map2d, state, render, setMode, getDepth: () => depth, stationTip });
  let tour = null;
  try { tour = initGhostTour({ net, ghosts, map2d, state, render, selectStation }); } catch (e) { console.error('Ghost tour could not start:', e); }
  try {
    live = new Live({ net, map2d, state, today: YEAR_MAX, getDepth: () => depth, setMode, toast,
      setYear: (y) => { stopPlay(); state.year = y; render(); } });
  } catch (e) { console.error('Live trains could not start:', e); }
  restoreFromHash();
  render();
  window.__tt = { net, map2d, state, get depth() { return depth; }, ghosts: tour, live: live?.api, future };
  cache.then((m) => { if (m) window.__tt.cache = { stats: m.cacheStats, clear: m.clearCache }; });
  // games, journeys, the passport and other features plug in through the hub (js/hub.js, js/features/)
  try {
    initHub({ net, map2d, state, render, toast, selectStation, stopPlay, setMode, live: live?.api, future, ghosts,
      getDepth: () => depth, setYear: (y) => { stopPlay(); state.year = Math.max(YEAR_MIN, Math.min(FUTURE_MAX, Math.round(y))); render(); },
      YEAR_MIN, YEAR_MAX, FUTURE_MAX });
    window.__tt.hub = hub;
  } catch (e) { console.error('Explore features could not start:', e); }
  // fetch the 3D view's code (and three.js) quietly once the map has settled, so opening 3D is instant;
  // skipped when the visitor has asked to save data
  if (!navigator.connection?.saveData) {
    setTimeout(() => (window.requestIdleCallback || setTimeout)(() => import('./depth3d.js').catch(() => {}), { timeout: 5000 }), 3000);
  }
  // #live=sample:northern replays recorded TfL data (no requests to TfL), for testing and demos
  const lp = new URLSearchParams(location.hash.slice(1)).get('live');
  if (live && lp?.startsWith('sample')) live.useSamples(lp.split(':')[1] || 'northern').catch((e) => console.error(e));
  welcomeTip();
}

// One-time hint for first-time visitors. It gets out of the way as soon as they do anything.
function welcomeTip() {
  try { if (localStorage.getItem('tt-welcomed')) return; localStorage.setItem('tt-welcomed', '1'); } catch {}
  let gone = false;
  const dismiss = () => {
    if (!gone) { gone = true; clearTimeout(timer); if (toast._welcome) $('#toast').hidden = true; }
    for (const ev of ['pointerdown', 'keydown']) removeEventListener(ev, dismiss, true);
  };
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, dismiss, true);
  const timer = setTimeout(() => {
    if (gone) return;
    toast('Press ▶ to watch the Underground grow from 1863, or drag the timeline.', 6000);
    toast._welcome = true;
  }, 900);
}

// ------------------------------------------------------------------ render
let raf = 0, lastYear = null;
// Only write what has changed: while the years play, most of the timeline's text stays the same, and every
// write makes the browser recalculate styles and lay the page out again.
const setText = (sel, v) => { const el = $(sel); v = String(v); if (el && el.textContent !== v) el.textContent = v; };
const setHTML = (el, html) => { if (el && el._html !== html) { el.innerHTML = html; el._html = html; } };
function render() {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => {
    const y = state.year;
    if (y !== YEAR_MAX) pausedOnToday = false;
    setText('#year', y);
    const rng = $('#rng-year');
    if (+rng.value !== y) rng.value = y;
    setText('#legend-year', y);
    const ns = net.countStations(y, state.groups);
    const km = net.lengthKm(y, state.groups);
    // proposed stations are never counted as real ones
    const np = future ? future.count(state) : 0;
    setText('#stats', y > YEAR_MAX || np ? `${ns} today · ${np} proposed` : `${ns} stations · ~${Math.round(km / 5) * 5} km`);
    // past today, the notes are the proposals' (as [label, text, year])
    const ev = y > YEAR_MAX ? (future?.eventFor(y) || ['Future', 'Only proposals from here on: their dates are estimates.', YEAR_MAX + 1]) : net.eventFor(y);
    const evEl = $('#event');
    setHTML(evEl, ev ? `<b>${ev[0]}</b> · ${ev[1]}` : '');
    const evOp = ev && (ev[2] ?? ev[0]) === y ? '1' : '0.75';
    if (evEl.style.opacity !== evOp) evEl.style.opacity = evOp;
    $('#timeline').classList.toggle('is-future', y > YEAR_MAX);
    buildLegend();
    if (state.mode === 'map') {
      map2d.update(state);
      future?.update(state);
      followOverlay();
      // a year on from the last (playing, or the slider moving on): next year's ghost junctions in the quiet time
      // before it's due, not in the frame that draws it (nothing to do if they're the same as this year's)
      if (y === lastYear + 1 && state.ghosts && ghosts) {
        const next = y + 1, groups = new Set(state.groups), m = state.morph;
        (window.requestIdleCallback || setTimeout)(() => { try { ghosts.junctionsGeoJSON(next, groups, m); } catch {} }, { timeout: 150 });
      }
    }
    lastYear = y;
    if (state.mode === 'depth' && depth) depth.update(state);
    if (state.mode === 'archive') archive.followYear(y);
    if (currentSlice && !$('#profile').hidden) refreshProfile();
    live?.onRender();
    writeHash();
    hub.emit('render', { state });
  });
}

function buildLegend() {
  const ids = net.activeLineIds(state.year, state.groups);
  setHTML($('#legend'), ids.map((id) => {
    const isNew = state.year - net.firstYear(id) <= 2;
    return `<li><i style="background:${net.color(id)}"></i><span>${net.lineName(id, state.year)}</span>${isNew ? '<span class="new">new</span>' : ''}</li>`;
  }).join('') + (future?.legendHTML(state) || '') || '<li>Nothing open yet</li>');
}

function stationTip(idx) {
  const st = net.stations[idx];
  const y = state.year;
  const lines = net.stationLines(st, y, state.groups);
  const name = net.stationName(st, y);
  const rows = [];
  const pls = (st.pl || []).filter(([id, a, b]) => a <= y && (b === null || y < b));
  for (const id of lines) {
    const pl = pls.filter((p) => p[0] === id);
    const depthTxt = pl.length && st.g !== undefined ? pl.map((p) => {
      const d = st.g - p[3];
      return d > 3 ? `${Math.round(d)} m down${p[4] ? ' (est.)' : ''}` : 'at street level';
    })[0] : '';
    rows.push(`<div class="lv"><i style="background:${net.color(id)}"></i>${net.lineName(id, y)}${depthTxt ? ' · ' + depthTxt : ''}</div>`);
  }
  const ivs = Object.values(st.o).flat();
  const opened = Math.min(...ivs.map((iv) => iv[0]));
  // open on any line at all (the group chips may be hiding the ones that are)
  const openNow = ivs.some(([a, b]) => a <= y && (b === null || b === undefined || y < b));
  // what's left of it, if it has closed, and any closed line that left the network here
  let gd = null;
  try { gd = ghosts?.describe(idx, y, state.groups); } catch (e) { console.warn('ghost note:', e); }
  let when;
  if (y < opened) when = `Opens ${opened}`;
  else if (openNow) when = `Opened ${opened}`;
  // some "closed" stations only left the Underground: National Rail still calls
  else when = `Opened ${opened} · ${gd?.handover ? 'left the Underground in' : 'closed'} ${Math.max(...ivs.map(([, b]) => (b != null && b <= y ? b : -Infinity)))}`;
  const later = name !== st.n ? `<div>Now called ${st.n}</div>` : '';
  const ctx = gd?.lines.length ? `<div class="ghost-ctx">${gd.lines.map((l) => `<p>${l}</p>`).join('')}</div>` : '';
  return `<b>${name}</b>${later}<div>${when}</div>${rows.join('')}${ctx}`;
}

// ------------------------------------------------------------------ timeline
function buildTimeline() {
  const r = $('#rng-year');
  r.min = YEAR_MIN; r.max = FUTURE_MAX; r.dataset.today = YEAR_MAX;
  r.addEventListener('input', () => { stopPlay(); state.year = +r.value; render(); });
  const span = FUTURE_MAX - YEAR_MIN, pct = (y) => ((y - YEAR_MIN) / span) * 100;
  const futEv = future ? future.events() : [];
  const strip = (s) => s.replace(/<[^>]*>/g, '').replace(/"/g, '&quot;');
  $('#ticks').innerHTML = net.events.map(([y, t]) => `<i style="left:${pct(y)}%" title="${y}: ${t.replace(/"/g, '&quot;')}"></i>`).join('')
    + futEv.map(([label, t, y]) => `<i class="fut" style="left:${pct(y)}%" title="${strip(label)}: ${strip(t)}"></i>`).join('');
  // the future: a hatched stretch of track from today on
  $('#future-zone').style.left = `calc(8px + (100% - 16px) * ${pct(YEAR_MAX) / 100})`;
  const dec = [];
  // (css/app.css hides every other one on narrower screens, so a resized or turned screen stays readable)
  for (let y = 1870; y <= 2020; y += 10) dec.push(`<span${y % 20 ? ' class="dec-odd"' : ''} style="left:${pct(y)}%">${y}</span>`);
  dec.push('<span class="dec-future">Future<span class="dec-more"> · proposals</span></span>');
  $('#decades').innerHTML = dec.join('');
  $('#btn-play').addEventListener('click', () => (playing ? stopPlay() : startPlay()));
  // milestones: the openings, today, then the proposals' possible years
  const evYears = [...new Set([...net.events.map((e) => e[0]), YEAR_MAX, ...futEv.map((e) => e[2])])].sort((a, b) => a - b);
  $('#btn-next').addEventListener('click', () => { stopPlay(); const n = evYears.find((y) => y > state.year); if (n) { state.year = n; render(); } });
  $('#btn-prev').addEventListener('click', () => { stopPlay(); const p = [...evYears].reverse().find((y) => y < state.year); if (p) { state.year = p; render(); } });
  // ← → step a year and space plays, even just after clicking a button, unless the key is
  // meant for something else: a text box, slider or list, the About box, the Explore list, or a map that
  // pans with arrows. (Space also plays from the timeline's own slider, where dragging leaves the focus.)
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (document.querySelector('.hub-launch:not([hidden])')) return;
    if (t.closest?.('input, select, textarea, dialog, [contenteditable], canvas') && !(e.key === ' ' && t.id === 'rng-year')) return;
    if (e.key === ' ' && !t.closest?.('button, a, summary')) { e.preventDefault(); playing ? stopPlay() : startPlay(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault(); stopPlay();
      state.year = Math.min(FUTURE_MAX, Math.max(YEAR_MIN, state.year + (e.key === 'ArrowRight' ? 1 : -1)));
      render();
    }
  });
}
let playing = false, playTimer = 0;
let pausedOnToday = false;   // play was stopped as it passed today: Play then carries on into the proposals
function startPlay() {
  playing = true;
  $('#btn-play').textContent = '❚❚'; $('#btn-play').classList.add('playing'); $('#btn-play').setAttribute('aria-label', 'Pause'); $('#btn-play').title = 'Pause (space bar)';
  // it plays on through today into the proposals, pausing on today and on each proposal's year.
  // From today (as on a first visit) or the far end, it tells the story from the start, as the welcome tip says
  if (state.year >= FUTURE_MAX || (state.year === YEAR_MAX && !pausedOnToday)) state.year = YEAR_MIN - 1;
  pausedOnToday = false;
  const evYears = new Set([...net.events.map((e) => e[0]), YEAR_MAX, ...(future ? future.events().map((e) => e[2]) : [])]);
  const step = () => {
    if (!playing) return;
    state.year += 1;
    render();
    if (state.year >= FUTURE_MAX) return stopPlay();
    playTimer = setTimeout(step, evYears.has(state.year) ? 1500 : 170);
    // (render() works out next year's ghosts in the quiet time before it's due)
  };
  step();
}
function stopPlay() {
  // the old map that followed the years in its small copy: the full one once play has rested
  if (playing) { clearTimeout(followSharp); followSharp = setTimeout(sharpenOverlay, 400); pausedOnToday = state.year === YEAR_MAX; }
  playing = false; clearTimeout(playTimer);
  // (dragging the slider calls this on every move: leave the button alone when it already says Play)
  const b = $('#btn-play');
  if (b.textContent === '▶︎' && !b.classList.contains('playing')) return;
  b.textContent = '▶︎'; b.classList.remove('playing'); b.setAttribute('aria-label', 'Play'); b.title = 'Play (space bar)';
}

// ------------------------------------------------------------------ panel
function buildPanel() {
  // the panel starts put away (so phones never flash it); it comes out on wider screens
  $('#btn-panel').addEventListener('click', () => setPanel($('#panel').classList.contains('collapsed')));
  $('#pnl-close').addEventListener('click', () => { setPanel(false); $('#btn-panel').focus(); });
  $('#panel').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.target.closest('input, select, textarea')) return;
    e.preventDefault(); setPanel(false); $('#btn-panel').focus();
  });
  // (not on a phone held sideways either: wide enough, but there it would cover much of the map)
  setPanel(window.innerWidth >= 760 && window.innerHeight > 500, true);
  initSections();
  $('#pnl-reset').addEventListener('click', resetView);
  $('#pnl-alert-fix').addEventListener('click', showAllLines);
  $('#pnl-about').addEventListener('click', () => $('#btn-about').click());
  $$('.modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $$('#group-chips input').forEach((cb) => cb.addEventListener('change', () => {
    cb.checked ? state.groups.add(cb.dataset.group) : state.groups.delete(cb.dataset.group); render();
  }));
  $('#opt-labels').addEventListener('change', (e) => { state.labels = e.target.checked; render(); });
  $('#opt-ghosts').addEventListener('change', (e) => { state.ghosts = e.target.checked; render(); });
  // every proposal, the undated ones too, from today on: so ticking it before today comes to today
  $('#opt-future').disabled = !future;
  $('#opt-future').addEventListener('change', (e) => {
    state.showFuture = e.target.checked;
    if (state.showFuture && state.year < YEAR_MAX) { stopPlay(); state.year = YEAR_MAX; toast(`Proposed extensions show from ${YEAR_MAX} onwards.`); }
    render();
  });
  const bindRange = (id, out, fmt, fn) => {
    const el = $(id);
    const go = () => { if (out) $(out).textContent = fmt(+el.value); fn(+el.value); };
    el.addEventListener('input', go);
    go();
  };
  bindRange('#rng-base', '#out-base', (v) => v + '%', (v) => map2d.setBaseOpacity(v / 100));
  bindRange('#rng-morph', '#out-morph', (v) => v + '%', (v) => { state.morph = v / 100; render(); });
  bindRange('#rng-overlay', '#out-overlay', (v) => v + '%', (v) => map2d.setOverlayOpacity(v / 100));
  $$('#base-style button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.style === map2d.baseStyle));
  $$('#base-style button').forEach((b) => b.addEventListener('click', () => {
    $$('#base-style button').forEach((x) => x.setAttribute('aria-pressed', x === b));
    map2d.ready.then(() => map2d.setBaseStyle(b.dataset.style));
  }));

  // overlay list
  const sel = $('#sel-overlay');
  const geo = maps.filter((m) => m.overlay).sort((a, b) => a.year - b.year);
  sel.innerHTML = '<option value="">None</option>' + geo.map((m) => `<option value="${m.id}">${m.year} · ${m.title}</option>`).join('');
  sel.addEventListener('change', () => {
    $('#opt-overlay-follow').checked = false;
    setOverlay(maps.find((m) => m.id === sel.value) || null);
  });
  // on: the map for the year on show; off: keep whatever is chosen (and say so)
  $('#opt-overlay-follow').addEventListener('change', (e) => {
    if (e.target.checked) followOverlay(true);
    else setOverlay(maps.find((m) => m.id === sel.value) || null);
  });

  // NLS
  let key = ''; try { key = localStorage.getItem('nlsKey') || ''; } catch {}
  $('#nls-key').value = key;
  const applyNLS = () => {
    const k = $('#nls-key').value.trim();
    try { localStorage.setItem('nlsKey', k); } catch {}
    const layer = $('#sel-nls').value;
    if (layer && !k) toast('Add a free MapTiler key first (cloud.maptiler.com).');
    map2d.ready.then(() => map2d.setNLS(layer, k, +$('#rng-nls').value / 100, (msg) => toast(msg, 6000)));
  };
  $('#nls-key').addEventListener('change', applyNLS);
  $('#sel-nls').addEventListener('change', applyNLS);
  bindRange('#rng-nls', '#out-nls', (v) => v + '%', () => map2d.ready.then(applyNLS));

  // your own map
  // where the four pins start: inside the part of the map that nothing covers, so all of them can be reached
  const freeCorners = () => {
    const mr = $('#map').getBoundingClientRect(), panel = $('#panel');
    // (on a phone the search button hangs below the top bar; the scale bar and credits sit just above the timeline)
    const top = Math.max($('.topbar').getBoundingClientRect().bottom, $('.search > .search-toggle')?.getBoundingClientRect().bottom || 0);
    const bottom = $('#timeline').getBoundingClientRect().top - 44;
    const right = panel.classList.contains('collapsed') ? mr.right : panel.getBoundingClientRect().left;
    const at = (fx, fy) => { const p = map2d.map.unproject([(right - mr.left) * fx, top - mr.top + (bottom - top) * fy]); return [p.lng, p.lat]; };
    return [at(0.12, 0.12), at(0.88, 0.12), at(0.88, 0.88), at(0.12, 0.88)];
  };
  $('#byo-file').addEventListener('change', async (e) => {
    const input = e.target, f = input.files[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    const img = new Image(); img.src = url;
    try { await img.decode(); } catch {
      URL.revokeObjectURL(url); input.value = '';
      toast('That file couldn’t be opened as a picture. Try a JPEG or PNG.', 6000);
      return;
    }
    tuckPanel(); // on a phone the panel would hide the map and its pins
    let saved = null; try { saved = JSON.parse(localStorage.getItem('byoCorners') || 'null'); } catch {}
    map2d._byoCorners = saved || freeCorners();
    map2d.setBYO(url, +$('#rng-byo').value / 100);
    $('#byo-remove').hidden = false;
    toast('Drag the four red pins to line your map up with London.');
  });
  bindRange('#rng-byo', '#out-byo', (v) => v + '%', (v) => map2d.ready.then(() => map2d.setBYOOpacity(v / 100)));
  $('#byo-remove').addEventListener('click', () => { map2d.setBYO(null); $('#byo-remove').hidden = true; $('#byo-file').value = ''; });

  // slicing
  const narrowScreen = () => window.innerWidth < 760;
  // on a phone the panel covers the map: put it away so the map and the cross-section can be seen
  const tuckPanel = () => { if (narrowScreen() || window.innerHeight <= 500) setPanel(false, true); };
  const markPreset = (b) => $$('#slice-presets button').forEach((x) => x.setAttribute('aria-pressed', x === b));
  // fit a slice into the part of the map left visible between the top bar, the panel and the cross-section
  const fitSlice = (pts) => {
    const lons = pts.map((q) => q[0]), lats = pts.map((q) => q[1]);
    const mr = $('#map').getBoundingClientRect(), pr = $('#profile').getBoundingClientRect();
    const panelOpen = !$('#panel').classList.contains('collapsed');
    const pad = { top: narrowScreen() ? 128 : 84, bottom: Math.max(40, mr.bottom - pr.top + 24), left: 40, right: 40 };
    if (panelOpen && !narrowScreen()) pad.right = Math.max(40, mr.right - $('#panel').getBoundingClientRect().left + 24);
    if (mr.height - pad.top - pad.bottom < 80) pad.top = pad.bottom = Math.max(10, (mr.height - 80) / 2);
    map2d.map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: pad, duration: 800, maxZoom: 16.5 });
  };
  $('#btn-slice').addEventListener('click', (e) => {
    e.currentTarget.blur(); // Enter finishes a slice; it must not press this button again
    setMode('map');
    tuckPanel();
    markPreset(null);
    // the sheet would cover the bottom of the map while drawing; bring it back if the drawing is abandoned
    const hadSheet = !$('#profile').hidden;
    $('#profile').hidden = true;
    const finished = (pts) => {
      const done = openSlice(pts);
      // if the sheet now hides part of the line, move the map so all of it shows
      const mr = $('#map').getBoundingClientRect(), pr = $('#profile').getBoundingClientRect();
      if (pts.some((p) => map2d.map.project(p).y > pr.top - mr.top - 12)) fitSlice(pts);
      return done;
    };
    map2d.startSlice(finished, () => { if (hadSheet && currentSlice && state.mode === 'map') { $('#profile').hidden = false; refreshProfile(); } });
  });
  $('#slice-presets').innerHTML = SLICE_PRESETS.map((p, i) => `<button data-i="${i}" aria-pressed="false">${p.name}</button>`).join('');
  $$('#slice-presets button').forEach((b) => b.addEventListener('click', () => {
    const p = SLICE_PRESETS[+b.dataset.i];
    map2d.cancelSlice();
    markPreset(b);
    tuckPanel();
    const done = openSlice(p.pts, p.name); // shows the sheet first, so the line can be fitted above it
    fitSlice(p.pts);
    return done;
  }));
  $('#btn-profile-close').addEventListener('click', () => {
    $('#profile').hidden = true; currentSlice = null;
    map2d.showSlice([]); cursorMarker(null); markPreset(null);
    $('#tooltip').hidden = true;
  });
  $('#opt-true-scale').addEventListener('change', () => refreshProfile());
  bindRange('#rng-corr', '#out-corr', (v) => v + ' m', () => refreshProfile());
  $('#btn-slice-3d').addEventListener('click', () => { if (currentSlice) sliceTo3D(currentSlice.pts); });
  window.addEventListener('resize', () => refreshProfile());

  // depth panel
  $('#depth-areas').innerHTML = AREAS.map((a, i) => `<button data-i="${i}">${a.name}</button>`).join('');
  $$('#depth-areas button').forEach((b) => b.addEventListener('click', () => {
    $$('#depth-areas button').forEach((x) => x.setAttribute('aria-pressed', x === b));
    if (!depth) return;
    hub.emit('area3d', { name: AREAS[+b.dataset.i].name });
    toast(`Building ${AREAS[+b.dataset.i].name} in 3D…`, 2500);
    depth.setArea(AREAS[+b.dataset.i].bbox).catch((e) => { console.error(e); toast('Could not build that area: ' + e.message, 5000); });
  }));
  bindRange('#rng-exag', '#out-exag', (v) => v + '×', (v) => {
    $('#exag-note').textContent = v === 1 ? 'True scale: depths and distances match. London is very flat!' : `Depths are stretched ${v}× so you can see them. Set it to 1× for true scale.`;
    setStatus('view', v === 1 ? 'True scale' : `${v}× deep`);
    depth?.setExaggeration(v);
  });
  bindRange('#rng-ground', '#out-ground', (v) => v + '%', (v) => depth?.setGroundOpacity(1 - v / 100));
  bindRange('#rng-tube', '#out-tube', (v) => '×' + v, (v) => depth?.setTubeScale(v));
  $('#opt-strata').addEventListener('change', (e) => depth?.setStrata(e.target.checked));
  $('#opt-3dlabels').addEventListener('change', (e) => depth?.setLabels(e.target.checked));
  $('#opt-shafts').addEventListener('change', (e) => depth?.setShafts(e.target.checked));
  // station interiors (js/stations3d.js): off until switched on, then remembered; the depths are real, the layout isn't
  $('#opt-shafts').closest('label').insertAdjacentHTML('afterend', '<label class="tgl"><span class="tgl-txt">Station interiors<small>Platforms at their real depths. The layout (platforms, ticket hall, escalators, stairs) is illustrative, not the real station.</small></span><input type="checkbox" role="switch" id="opt-interiors"></label>');
  try { $('#opt-interiors').checked = localStorage.getItem('tt-interiors') === '1'; } catch {}
  $('#opt-interiors').addEventListener('change', (e) => { try { localStorage.setItem('tt-interiors', e.target.checked ? '1' : '0'); } catch {} depth?.setInteriors(e.target.checked); });
  $$('#cam-presets button').forEach((b) => b.addEventListener('click', () => depth?.camera(b.dataset.cam)));
  const cut = () => { depth?.setCut($('#opt-cut').checked, +$('#rng-cut').value / 100, +$('#rng-cutang').value); setStatus('cut', $('#opt-cut').checked ? 'On' : '', 'on'); };
  $('#opt-cut').addEventListener('change', cut);
  $('#rng-cut').addEventListener('input', () => { $('#opt-cut').checked = true; cut(); });
  bindRange('#rng-cutang', '#out-cutang', (v) => v + '°', () => { if (depth) { $('#opt-cut').checked = true; cut(); } });

  // archive panel
  archive.bindUI();
  $('#external-maps').innerHTML = EXTERNAL_MAPS.map((l) => `<li><a href="${l.url}" target="_blank" rel="noopener">${l.title}</a>${l.note ? ` · <span class="note">${l.note}</span>` : ''}</li>`).join('');

  // about
  $('#btn-about').addEventListener('click', () => { $('#about-body').innerHTML = aboutHTML(net, maps); $('#about').showModal(); });

  // the status pills on the section heads follow the controls (never the timeline's frames)
  $('#panel').addEventListener('change', refreshPanelStatus);
  $('#panel').addEventListener('click', (e) => { if (e.target.closest('.seg button, .presets button')) refreshPanelStatus(); });
  for (const el of [$('#live-sec'), $('#live-badge')]) new MutationObserver(refreshPanelStatus).observe(el, { attributes: true, attributeFilter: ['class', 'hidden'] });
  const first = hub.on('render', () => { first(); refreshPanelStatus(); });   // once the ghost tour and the hash are in
}

// ------------------------------------------------------------------ panel: open, sections, status, reset
/** Show or put away the panel. `quiet` skips resizing the views (nothing under it changes size). */
function setPanel(open, quiet) {
  const p = $('#panel');
  p.classList.toggle('collapsed', !open);
  app.classList.toggle('panel-hidden', !open);
  $('#btn-panel').setAttribute('aria-expanded', open);
  if (!open && p.contains(document.activeElement)) $('#btn-panel').focus();   // focus never stays in a hidden panel
  if (!quiet) setTimeout(() => { map2d.resize(); depth?.resize(); refreshProfile(); }, 50);
}

// One section open at a time, remembered for each view, and the "More options" boxes too.
// First visit: the map's sections start closed, a short menu that shows everything there is; 3D opens
// its view controls and the archive its comparison (on a wide screen; a phone starts with menus).
const PANEL_STORE = 'tt-panel';
const panelPrefs = (() => {
  const first = window.innerWidth >= 760 ? { map: '', depth: 'view', archive: 'compare' } : { map: '', depth: '', archive: '' };
  let p = null; try { p = JSON.parse(localStorage.getItem(PANEL_STORE)); } catch {}
  return { open: { ...first, ...(p?.open || {}) }, more: { ...(p?.more || {}) } };
})();
function savePanelPrefs() { try { localStorage.setItem(PANEL_STORE, JSON.stringify(panelPrefs)); } catch {} }
const shownIn = (el, mode) => !el.dataset.show || el.dataset.show.split(' ').includes(mode);

function openSection(id, remember = true) {
  const mode = app.dataset.mode;
  for (const sec of $$('#panel .acc')) {
    if (!shownIn(sec, mode)) continue;
    const on = sec.dataset.acc === id;
    sec.classList.toggle('is-open', on);
    sec.querySelector('.acc-btn').setAttribute('aria-expanded', on);
    sec.querySelector('.acc-body').hidden = !on;
  }
  if (remember) { panelPrefs.open[mode] = id || ''; savePanelPrefs(); }
}

function initSections() {
  const body = $('#pnl-body'), calm = matchMedia('(prefers-reduced-motion: reduce)');
  $$('#panel .acc-btn').forEach((b) => b.addEventListener('click', () => {
    const sec = b.closest('.acc');
    openSection(sec.classList.contains('is-open') ? '' : sec.dataset.acc);
    // an opened section that runs off the bottom scrolls up into view, its head no higher than the top
    // (on a very short screen it's the whole panel that scrolls, under its head)
    const all = getComputedStyle(body).overflowY === 'visible';
    const box = all ? $('#panel') : body;
    const r = sec.getBoundingClientRect(), br = box.getBoundingClientRect();
    const top = br.top + (all ? $('.pnl-head').offsetHeight : 0);
    if (r.top < top) box.scrollTop += r.top - top;
    else if (r.bottom > br.bottom) box.scrollBy({ top: Math.min(r.bottom - br.bottom, r.top - top), behavior: calm.matches ? 'auto' : 'smooth' });
  }));
  const setMore = (b, on) => { b.setAttribute('aria-expanded', on); document.getElementById(b.getAttribute('aria-controls')).hidden = !on; };
  $$('#panel .more-btn').forEach((b) => {
    setMore(b, !!panelPrefs.more[b.dataset.more]);
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-expanded') !== 'true';
      setMore(b, on); panelPrefs.more[b.dataset.more] = on; savePanelPrefs();
    });
  });
  openSection(panelPrefs.open[app.dataset.mode], false);
  // another view: its own sections, opened as it was left
  new MutationObserver(() => { openSection(panelPrefs.open[app.dataset.mode], false); refreshPanelStatus(); })
    .observe(app, { attributes: true, attributeFilter: ['data-mode'] });
}

/** The little pill on a section's head: what's on in there. tone: '' | 'on' | 'warn'. */
function setStatus(id, text = '', tone = '') {
  const el = $('#st-' + id);
  if (!el || (el.textContent === text && (el.dataset.tone || '') === tone)) return;
  el.textContent = text; el.dataset.tone = tone;
  el.classList.toggle('is-on', tone === 'on' && !!text); el.classList.toggle('is-warn', tone === 'warn');
}
function refreshPanelStatus() {
  if (!map2d) return;
  const groups = $$('#group-chips input'), on = groups.filter((g) => g.checked).length;
  setStatus('lines', on === groups.length ? 'All on' : on ? `${on} of ${groups.length} on` : 'None on', on ? '' : 'warn');
  // every line off looks like a broken map: say so at the top of the panel, and on its button
  const empty = on === 0, btn = $('#btn-panel');
  $('#pnl-alert').hidden = !empty;
  if (btn.classList.contains('needs-look') !== empty) {
    btn.classList.toggle('needs-look', empty);
    btn.setAttribute('aria-label', empty ? 'Controls: every line is switched off' : 'Controls');
  }
  const ov = maps.find((m) => m.id === $('#sel-overlay').value);
  setStatus('old', ov ? `${ov.year} map` : $('#opt-overlay-follow').checked ? 'Auto' : 'Off', ov ? 'on' : '');
  const liveOn = $('#live-on').checked, paused = liveOn && $('#live-badge').hidden;
  setStatus('live', !liveOn ? '' : paused ? 'Paused' : ($('#live-line').selectedOptions[0]?.textContent || '').replace(/ \(.*\)$/, ''), paused ? 'warn' : 'on');
  const nGhosts = $$('#ghost-list button').length;
  setStatus('ghosts', nGhosts ? `${nGhosts} to visit` : '');
  setStatus('slice', currentSlice && !$('#profile').hidden ? 'Open' : '', 'on');
  setStatus('style', $('#base-style [aria-pressed="true"]')?.textContent || '');
  setStatus('area', $('#depth-areas [aria-pressed="true"]')?.textContent || '');
  setStatus('cut', $('#opt-cut').checked ? 'On' : '', 'on');
  setStatus('compare', $('#arch-mode [aria-pressed="true"]')?.textContent || '');
}

function showAllLines() {
  for (const cb of $$('#group-chips input')) if (!cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
}

/** "Reset": this view's settings back to how they started, and the camera back to its first view. */
function resetView() {
  const put = (el, v) => {
    if (typeof el === 'string') el = $(el);
    if (el.type === 'checkbox') { if (el.checked === v) return; el.checked = v; el.dispatchEvent(new Event('change', { bubbles: true })); return; }
    if (el.value === String(v)) return;
    el.value = v;
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  if (state.mode === 'map') {
    $$('#group-chips input').forEach((cb) => put(cb, true));
    put('#opt-labels', true); put('#opt-ghosts', true); put('#opt-future', false);
    put('#rng-base', 100); put('#rng-morph', 0); put('#rng-overlay', 70);
    put('#opt-overlay-follow', true);
    put('#sel-nls', ''); put('#rng-nls', 80); put('#rng-byo', 70);
    if (!$('#byo-remove').hidden) $('#byo-remove').click();   // their own map comes off too (where they pinned it is kept)
    $(`#base-style button[data-style="${matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'}"]`).click();
    if (!$('#profile').hidden) $('#btn-profile-close').click();
    map2d.map.easeTo({ center: [-0.115, 51.515], zoom: 10.6, bearing: 0, pitch: 0, duration: 900 });
  } else if (state.mode === 'depth') {
    $$('#group-chips input').forEach((cb) => put(cb, true));
    put('#rng-exag', 8); put('#rng-ground', 35); put('#rng-tube', 6);
    put('#opt-strata', true); put('#opt-3dlabels', true); put('#opt-shafts', true); put('#opt-interiors', false);
    $('#rng-cut').value = 0; $('#rng-cutang').value = 0; $('#out-cutang').textContent = '0°';
    $('#opt-cut').checked = false; $('#opt-cut').dispatchEvent(new Event('change', { bubbles: true }));
    depth?.camera('oblique');
  } else {
    $('#arch-mode button[data-am="fade"]').click();
    put('#opt-arch-follow', true);
    $('.arch-tools button[data-zoom="fit"]').click();
  }
  refreshPanelStatus();
  toast('Back to how it started.', 2500);
}

let overlayShown = null;   // the old map last announced to features
function setOverlay(entry, preview = false) {
  if ((entry?.id || null) !== overlayShown) { overlayShown = entry?.id || null; hub.emit('overlay', { id: overlayShown, year: entry?.year ?? null }); }
  map2d.ready.then(() => map2d.setOverlay(entry, { preview }));
  $('#sel-overlay').value = entry ? entry.id : '';
  // following the timeline, but no old map near this year: say which years have one
  const yrs = maps.filter((m) => m.overlay).map((m) => m.year);
  const none = $('#opt-overlay-follow').checked && yrs.length
    ? `No old map is close to this year. Move the timeline to a year between ${Math.min(...yrs)} and ${Math.max(...yrs) + OVERLAY_YEARS} to see one.` : '';
  $('#overlay-note').innerHTML = entry ? `${entry.title} (${entry.year}). ${entry.credit.replace(/\.?$/, '.')} <i>${entry.license}</i>. ${entry.overlay?.note || 'Aligned by hand, so expect some wobble.'}` : none;
  refreshPanelStatus();
}
let lastFollow = null, followYear = null, followAt = 0, followSharp = 0;
const OVERLAY_YEARS = 30;   // following the timeline, an old map stays up for this many years after its own
function followOverlay(force) {
  if (!$('#opt-overlay-follow').checked) return;
  // while the years play or the slider is dragged, the 1024 px copy of each map (a full one is a texture of up to
  // 40 MB, uploaded in a single frame); the full map once the year has rested for 400 ms, or play stops
  const now = performance.now(), quick = !force && (playing || (state.year !== followYear && now - followAt < 400));
  if (state.year !== followYear) { followYear = state.year; followAt = now; }
  const geo = maps.filter((m) => m.overlay && m.year <= state.year && state.year - m.year <= OVERLAY_YEARS).sort((a, b) => b.year - a.year);
  const pick = geo[0] || null;
  if (force || pick?.id !== lastFollow) { lastFollow = pick?.id ?? null; setOverlay(pick, quick); }
  clearTimeout(followSharp);
  if (quick && pick) followSharp = setTimeout(sharpenOverlay, 400);
}
function sharpenOverlay() {
  if (playing || !$('#opt-overlay-follow').checked) return;
  const entry = maps.find((m) => m.id === lastFollow);
  if (entry) map2d.ready.then(() => map2d.setOverlay(entry));
}

// ------------------------------------------------------------------ slice
async function openSlice(pts, name) {
  pts = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-5);
  if (pts.length < 2) return;
  currentSlice = { pts, name };
  hub.emit('slice', { name: name || null, pts });
  map2d.showSlice(pts);
  $('#profile').hidden = false;
  $('#profile-title').textContent = name ? `Cross-section: ${name}` : 'Cross-section';
  $('#profile-body').innerHTML = '<p class="note" style="padding:16px">Measuring the ground…</p>';
  await refreshProfile(true);
}
let profileSeq = 0;
async function refreshProfile(reanalyse) {
  if (!currentSlice || $('#profile').hidden) return;
  const seq = ++profileSeq;
  const corr = +$('#rng-corr').value;
  const key = `${state.year}|${[...state.groups].join()}|${corr}|${JSON.stringify(currentSlice.pts)}`;
  if (reanalyse || !sliceAnalysis || sliceAnalysis.key !== key) {
    let A;
    try {
      A = await analyseSlice(net, new Slice(currentSlice.pts), state.year, state.groups, corr, window.__thames);
    } catch (e) {
      console.error(e);
      if (seq === profileSeq) $('#profile-body').innerHTML = '<p class="note" style="padding:16px">Sorry, this cross-section could not be worked out.</p>';
      return;
    }
    // while the ground was being measured the year, corridor or slice may have changed again, or the sheet closed
    if (seq !== profileSeq || !currentSlice || $('#profile').hidden) return;
    A.key = key;
    sliceAnalysis = A;
  }
  const info = drawProfile($('#profile-body'), net, sliceAnalysis, {
    trueScale: $('#opt-true-scale').checked,
    onCursor: (p) => map2d.map.getSource('slice') && cursorMarker(p),
  });
  const deep = info.deepest;
  const where = !deep ? '' : deep.name ? ` at ${deep.name}` : ` (${net.lineName(deep.id, state.year)})`;
  $('#profile-title').textContent = `${currentSlice.name || 'Cross-section'} · ${(info.L / 1000).toFixed(1)} km${deep && deep.d > 3 ? ` · deepest ${Math.round(deep.d)} m${where}` : ''}`;
}
let cursorMk = null;
function cursorMarker(p) {
  if (!p) { cursorMk?.remove(); cursorMk = null; return; }
  if (!cursorMk) {
    const el = document.createElement('div');
    el.style.cssText = 'width:12px;height:12px;border-radius:50%;background:#c8102e;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)';
    cursorMk = new maplibregl.Marker({ element: el }).setLngLat(p).addTo(map2d.map);
  } else cursorMk.setLngLat(p);
}

// ------------------------------------------------------------------ modes
async function setMode(mode) {
  if (state.mode === mode) return;
  state.mode = mode;
  app.dataset.mode = mode;
  $$('.modes button').forEach((b) => b.setAttribute('aria-selected', b.dataset.mode === mode));
  $('#map').hidden = mode !== 'map';
  $('#depth').hidden = mode !== 'depth';
  $('#archive').hidden = mode !== 'archive';
  if (mode !== 'map') { $('#profile').hidden = true; map2d.cancelSlice(); }
  if (mode === 'map') { map2d.resize(); if (currentSlice) $('#profile').hidden = false; }
  if (mode === 'depth') await ensureDepth();
  if (mode === 'archive') archive.show(state.year);
  live?.onMode(mode);
  hub.emit('mode', { mode });
  render();
}

async function ensureDepth(bbox) {
  if (depth) { depth.resize(); if (bbox) depth.setArea(bbox); return depth; }
  if (!depthLoading) {
    depthLoading = (async () => {
      toast('Building the 3D view…', 2500);
      const { Depth3D } = await import('./depth3d.js');
      const c = map2d.center();
      const area = bbox || AREAS.find((a) => c[0] > a.bbox[0] && c[0] < a.bbox[2] && c[1] > a.bbox[1] && c[1] < a.bbox[3] && a.name !== 'Whole network')?.bbox || AREAS[0].bbox;
      depth = new Depth3D($('#depth-canvas'), $('#depth-labels'), net, {
        exaggeration: +$('#rng-exag').value, groundOpacity: 1 - $('#rng-ground').value / 100, tubeScale: +$('#rng-tube').value,
        strata: $('#opt-strata').checked, labels: $('#opt-3dlabels').checked, shafts: $('#opt-shafts').checked,
        interiors: $('#opt-interiors').checked,
        stationTip,
        capture: (bbox) => map2d.captureArea(bbox),
      });
      await depth.setArea(area);
      depth.update(state);
      return depth;
    })().catch((e) => { console.error(e); toast('Sorry, the 3D view could not start: ' + e.message, 6000); depthLoading = null; });
  }
  await depthLoading;
  if (bbox) await depth.setArea(bbox);
  return depth;
}

async function sliceTo3D(pts) {
  const lons = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
  const padX = Math.max(0.01, (Math.max(...lons) - Math.min(...lons)) * 0.25), padY = Math.max(0.006, (Math.max(...lats) - Math.min(...lats)) * 0.25);
  const bbox = [Math.min(...lons) - padX, Math.min(...lats) - padY, Math.max(...lons) + padX, Math.max(...lats) + padY];
  await setMode('depth');
  await ensureDepth(bbox);
  depth.cutAlong(pts[0], pts[pts.length - 1]);
  $('#opt-cut').checked = true;
  refreshPanelStatus();
  depth.camera('side');
}

// ------------------------------------------------------------------ hash
let hashAt = 0, hashT = 0, hashAsked = -1e9;
function writeHash() {
  // at most every 200 ms, and the last one always lands: dragging the slider renders every frame, and
  // Chrome stops a page that rewrites its URL more than 200 times in 10 s ("Throttling navigation").
  // While renders come less than 400 ms apart (the years playing, the slider moving), it waits until they have
  // rested for 400 ms (a milestone's pause, the end): each rewrite took a few ms on a phone, in a year's frame
  clearTimeout(hashT);
  if (document.documentElement.dataset.ttQuiz) return;   // a quiz is on: the year in the URL would give it away
  const now = performance.now(), busy = now - hashAsked < 400;
  hashAsked = now;
  const wait = busy ? 400 : hashAt + 200 - now;
  if (wait > 0) { hashT = setTimeout(putHash, wait); return; }
  putHash();
}
function putHash() {
  if (document.documentElement.dataset.ttQuiz) return;
  hashAt = performance.now();
  const h = `#y=${state.year}${state.mode !== 'map' ? '&m=' + state.mode : ''}`;
  if (location.hash !== h) history.replaceState(null, '', h);
}
function restoreFromHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const y = +p.get('y');
  if (y >= YEAR_MIN && y <= FUTURE_MAX) state.year = y;
  const m = p.get('m') || 'map';
  if (m === 'map' || m === 'depth' || m === 'archive') setMode(m);
}
// pasting or editing a link like #y=1908&m=depth in the address bar takes effect straight away
window.addEventListener('hashchange', () => { if (!net) return; restoreFromHash(); render(); });
function saveBYOCorners(c) { try { localStorage.setItem('byoCorners', JSON.stringify(c)); } catch {} }

boot().catch((e) => {
  console.error(e);
  // the map draws with WebGL: without it there is nothing to show, so say why and leave the message up
  if (/webgl/i.test(String(e?.message))) {
    toast('This needs WebGL (3D graphics), which this browser has switched off or can’t use. Try another browser, or turn on hardware acceleration.', 3600000);
  } else toast('Something went wrong loading the data: ' + e.message, 8000);
});
