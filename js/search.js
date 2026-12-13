// Station search: find a station by its name today or any former name, then fly to it and
// highlight it on the map (and in 3D). If it wasn't open in the year on show, the timeline
// jumps to a year when it was.

import { morph, isOpen } from './network.js';
import { hub } from './hub.js';

const MAX_RESULTS = 8;
const FLY_ZOOM = 14.5;
const NARROW = '(max-width: 900px)';   // same as the CSS that folds the box away behind a button
const INTERCHANGE = '#c8102e', CLOSED = '#8a8a8a';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ------------------------------------------------------------------ matching
const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "King's Cross St. Pancras" -> ['kings', 'cross', 'st', 'pancras']. Case, accents and punctuation
 *  don't count, '&' reads as 'and', and 'St.', 'Street' and 'Saint' are all the same word. */
function words(s) {
  return fold(s).replace(/['’‘`]/g, '').replace(/&/g, ' and ').split(/[^a-z0-9]+/).filter(Boolean)
    .map((w) => (w === 'street' || w === 'saint' ? 'st' : w));
}

/** Does name word w match query word q? The word still being typed only has to start it. */
function wordMatch(w, q, typing) {
  if (w === q) return true;
  if (!typing) return false;
  return w.startsWith(q) || (w === 'st' && q.length > 1 && ('street'.startsWith(q) || 'saint'.startsWith(q)));
}

/** How well name words N match query words Q: 0 (not at all) up to 100 (exactly). */
function score(N, Q) {
  const k = Q.length;
  const runAt = (p) => Q.every((q, i) => p + i < N.length && wordMatch(N[p + i], q, i === k - 1));
  if (runAt(0)) return N[k - 1] !== Q[k - 1] ? 90 : k === N.length ? 100 : 95;  // how it starts; in whole words; all of it
  for (let p = 1; p + k <= N.length; p++) if (runAt(p)) return 70;          // from a later word
  if (Q.every((q) => N.some((w) => wordMatch(w, q, true)))) return 55;     // all the words, in any order
  return N.join('').includes(Q.join('')) ? 40 : 0;                         // anywhere, ignoring spaces
}

/** Underline the part of `text` that the query matched (letters and digits only, so "kings cross"
 *  marks "King's Cross"). Prefers a match that starts a word. */
function mark(text, query) {
  const pos = [];
  let hay = '';
  for (let i = 0; i < text.length; i++) {
    const c = fold(text[i])[0];
    if (c && /[a-z0-9]/.test(c)) { hay += c; pos.push(i); }
  }
  const needle = fold(query).replace(/[^a-z0-9]/g, '');
  let at = -1;
  for (let j = needle ? hay.indexOf(needle) : -1; j >= 0; j = hay.indexOf(needle, j + 1)) {
    if (at < 0) at = j;
    if (pos[j] === 0 || /[\s(\-/&.]/.test(text[pos[j] - 1])) { at = j; break; }
  }
  if (at < 0) return esc(text);
  const a = pos[at], b = pos[at + needle.length - 1] + 1;
  return `${esc(text.slice(0, a))}<mark>${esc(text.slice(a, b))}</mark>${esc(text.slice(b))}`;
}

// ------------------------------------------------------------------ module state
let net, map2d, state, render, setMode, getDepth, stationTip;
let index = [], ALL = new Set();
let el = {};
let results = [], active = -1;
let sel = null;            // { i, via, notes:[], jump:{from,to,text}|null }
let pendingFly = false;    // picked while the map was hidden: fly there when it comes back
let depthShown = null;     // the station the 3D view was last asked to highlight
let depthTimer = 0, statusTimer = 0;

export function initSearch(deps) {
  try { setup(deps); } catch (e) { console.error('Station search could not start:', e); }
}

function setup(deps) {
  ({ net, map2d, state, render, setMode, getDepth, stationTip } = deps);
  el = {
    app: $('#app'), root: $('#search'), toggle: $('#search-toggle'), box: $('#search-box'), input: $('#search-input'),
    clear: $('#search-clear'), drop: $('#search-drop'), list: $('#search-list'), empty: $('#search-empty'),
    hint: $('.search-hint'), card: $('#search-card'), status: $('#search-status'), year: $('#rng-year'),
  };
  if (!el.root || !el.input) return;
  ALL = new Set(Object.keys(net.lines).map((id) => net.group(id)));
  index = net.stations.map((st, i) => {
    const names = [{ text: st.n, now: true }];
    for (const [until, text] of st.old || []) names.push({ text, until });
    for (const nm of names) nm.words = words(nm.text);
    const ivs = Object.values(st.o).flat();
    const opened = Math.min(...ivs.map((v) => v[0]));
    const closed = ivs.every((v) => v[1] != null) ? Math.max(...ivs.map((v) => v[1])) : null;
    return { i, st, names, opened, closed };
  });
  map2d.setHighlight(null);   // creates the (empty) highlight layers
  bindBox();
  bindMap();
  watchApp();
  // a cross-section's "View in 3D" moves on from any station picked: its card and marker go (on the way down,
  // before main.js switches views, so the 3D view doesn't also set off flying to the station)
  $('#btn-slice-3d')?.addEventListener('click', () => { if (sel) { el.input.value = ''; clearSel(); } }, true);   // as its ✕ does
}

// ------------------------------------------------------------------ finding
function find(query) {
  const Q = words(query);
  if (!Q.length) return [];
  const hits = [];
  for (const e of index) {
    let best = null;
    for (const nm of e.names) {
      const s = score(nm.words, Q) - (nm.now ? 0 : 5);   // today's name wins a tie with a former one
      if (s > 0 && (!best || s > best.s)) best = { s, nm };
    }
    if (best) hits.push({ e, s: best.s, via: best.nm.now ? null : best.nm });
  }
  hits.sort((a, b) => b.s - a.s || a.e.st.n.length - b.e.st.n.length
    || Object.keys(b.e.st.o).length - Object.keys(a.e.st.o).length || a.e.i - b.e.i);
  return hits.slice(0, MAX_RESULTS);
}

/** If station st isn't open in year y (counting lines in groups G), a year when it is:
 *  { year, why: 'opened' | 'reopened' | 'closed', closedIn }. Null if it's open (or never in G). */
function whenOpen(st, y, G) {
  const ivs = Object.entries(st.o).filter(([id]) => G.has(net.group(id))).flatMap(([, v]) => v);
  if (!ivs.length || ivs.some(([a, b]) => isOpen(a, b, y))) return null;
  let next = null, last = null;          // next opening after y; latest closing at or before y
  for (const [a, b] of ivs) {
    if (a > y && (next === null || a < next)) next = a;
    if (b != null && b <= y && (last === null || b > last)) last = b;
  }
  if (next !== null && next <= +el.year.max && (last === null || next - y <= y - (last - 1))) {
    return { year: next, why: last === null ? 'opened' : 'reopened' };
  }
  if (last !== null) return { year: Math.max(+el.year.min, last - 1), why: 'closed', closedIn: last };
  return null;
}

// ------------------------------------------------------------------ the box and its list
function bindBox() {
  const { input, list, toggle, clear, card, root } = el;

  input.addEventListener('input', () => {
    syncClear();
    if (!input.value.trim()) { closeList(); if (!input.value) clearSel(); return; }
    showList();
  });

  let keepSelected = false;   // the click that gave the box the focus mustn't undo the selection made there
  input.addEventListener('focus', () => {
    // coming back to the name of the station on show: select it, so typing starts a new search rather
    // than adding to the end of that name
    if (sel && input.value === shownName(sel.i)) { input.select(); keepSelected = true; return; }
    // reopen the list for a half-typed search
    if (input.value.trim()) showList();
  });
  input.addEventListener('mouseup', (e) => { if (keepSelected) e.preventDefault(); keepSelected = false; });
  input.addEventListener('blur', () => { keepSelected = false; });
  input.addEventListener('keydown', () => { keepSelected = false; });

  input.addEventListener('keydown', (e) => {
    const open = !el.drop.hidden;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { if (input.value.trim()) showList(); return; }
      if (!results.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
      markActive(true);
    } else if (e.key === 'Enter') {
      if (open && results[active]) { e.preventDefault(); e.stopPropagation(); pick(active); }
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (open) closeList();
      else if (input.value || sel) { input.value = ''; syncClear(); clearSel(); }
      else { input.blur(); collapse(); }
    } else if (e.key === 'Tab') closeList();
  });

  list.addEventListener('mousedown', (e) => e.preventDefault());   // keep the focus in the box
  list.addEventListener('mousemove', (e) => {
    const li = e.target.closest('.search-opt');
    if (li && +li.dataset.k !== active) { active = +li.dataset.k; markActive(false); }
  });
  list.addEventListener('click', (e) => {
    const li = e.target.closest('.search-opt');
    if (li) pick(+li.dataset.k);
  });

  toggle.addEventListener('click', () => { expand(); el.input.focus(); });
  clear.addEventListener('click', () => {
    if (input.value || sel) { input.value = ''; syncClear(); clearSel(); closeList(); input.focus(); }
    else collapse();
  });

  card.addEventListener('click', (e) => {
    if (e.target.closest('.search-card-close')) { input.value = ''; syncClear(); clearSel(); return; }
    if (e.target.closest('.search-back') && sel?.jump) {
      const y = sel.jump.from;
      sel.jump = null; sel.notes = [];
      stopPlay();
      state.year = y;
      render();
      renderCard();
    }
  });

  // click or tap anywhere else: close the list (and the box, where it folds away)
  document.addEventListener('pointerdown', (e) => {
    if (root.contains(e.target)) return;
    closeList();
    if (root.classList.contains('open')) collapse();
  });

  // '/' anywhere jumps to the box
  window.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const t = e.target;
    if (t?.closest?.('input, textarea, select') || t?.isContentEditable || document.querySelector('dialog[open], .hub-launch:not([hidden])')) return;
    e.preventDefault();
    expand();
    input.focus();
    input.select();
  });
}

const narrow = () => matchMedia(NARROW).matches;

function expand() {
  el.root.classList.add('open');
  el.toggle.setAttribute('aria-expanded', 'true');
  syncClear();
}
function collapse() {
  if (!el.root.classList.contains('open')) return;
  el.root.classList.remove('open');
  el.toggle.setAttribute('aria-expanded', 'false');
  closeList();
}

function syncClear() {
  const hasText = !!el.input.value;
  el.root.classList.toggle('has-text', hasText);
  // where the box folds away, its ✕ also closes it
  const closes = !hasText && !sel && narrow() && el.root.classList.contains('open');
  el.clear.hidden = !hasText && !sel && !closes;
  el.clear.setAttribute('aria-label', closes ? 'Close search' : 'Clear search');
  el.clear.title = closes ? 'Close search' : 'Clear search';
}

function showList() {
  const q = el.input.value;
  results = find(q);
  const count = {};
  for (const r of results) count[r.e.st.n] = (count[r.e.st.n] || 0) + 1;
  el.list.innerHTML = results.map((r, k) => optionHTML(r, k, q, count[r.e.st.n] > 1)).join('');
  el.list.hidden = !results.length;
  el.hint.hidden = !results.length;
  el.empty.hidden = !!results.length;
  el.empty.textContent = results.length ? '' : `No station matches “${q.trim()}”.`;
  active = results.length ? 0 : -1;
  el.drop.hidden = false;
  el.card.hidden = true;
  el.input.setAttribute('aria-expanded', 'true');
  markActive(true);
  announce(results.length ? `${results.length} station${results.length > 1 ? 's' : ''} found` : 'No stations found', 500);
}

function closeList() {
  el.drop.hidden = true;
  el.input.setAttribute('aria-expanded', 'false');
  el.input.removeAttribute('aria-activedescendant');
  active = -1;
  el.card.hidden = !sel;
}

function markActive(scroll) {
  [...el.list.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === active)));
  const li = el.list.children[active];
  if (!li) { el.input.removeAttribute('aria-activedescendant'); return; }
  el.input.setAttribute('aria-activedescendant', li.id);
  if (scroll) li.scrollIntoView({ block: 'nearest' });
}

/** One result: line dots, name (and the former name it matched, or its lines if the name is shared), years. */
function optionHTML(r, k, q, shared) {
  const { st, opened, closed } = r.e;
  const y = whenOpen(st, state.year, ALL)?.year ?? state.year;   // the year it would be shown in
  const lines = net.stationLines(st, y, ALL);
  const names = lines.map((id) => net.lineName(id, y));
  const dots = lines.map((id, j) => `<i style="background:${net.color(id)}" title="${esc(names[j])}"></i>`).join('');
  const sub = r.via ? `Called ${mark(r.via.text, q)} until ${r.via.until}` : shared ? esc(names.join(', ')) : '';
  const years = closed ? `${opened}–${closed}` : `since ${opened}`;
  const label = [st.n, r.via && `called ${r.via.text} until ${r.via.until}`, names.join(', '),
    closed ? `open ${opened} to ${closed}` : `open since ${opened}`].filter(Boolean).join(', ');
  return `<li class="search-opt" role="option" id="search-opt-${k}" data-k="${k}" aria-selected="false" aria-label="${esc(label)}">`
    + `<span class="search-dots" aria-hidden="true">${dots}</span>`
    + `<span class="search-name"><span>${r.via ? esc(st.n) : mark(st.n, q)}</span>${sub ? `<small>${sub}</small>` : ''}</span>`
    + `<span class="search-years">${years}</span></li>`;
}

function pick(k) {
  const r = results[k];
  if (r) select(r.e.i, { via: r.via });
}

/** Show station i as a search pick does: ring it, fly there and show its card (see select() for opts).
 *  For other parts of the app, such as the ghost-stations tour. */
export function selectStation(i, opts = {}) {
  if (!el.card) return Promise.resolve();   // the search never started
  return select(i, opts);
}

// ------------------------------------------------------------------ showing a station
/** Highlight station i. opts.via: the former name it was found by; opts.fly / opts.jump: false to
 *  leave the camera / the timeline alone (as when a station is clicked on the map); opts.frame: more
 *  [lon, lat] places to fit in view with it; opts.extra: a function giving more HTML for its card. */
async function select(i, opts = {}) {
  const st = net.stations[i];
  hub.emit('station', { i });
  const notes = [];
  let jump = null;
  closeList();
  if (state.mode === 'archive') await setMode('map');
  if (opts.jump !== false) {
    // its whole part of the network is switched off: switch it on
    const groups = [...new Set(Object.keys(st.o).map((id) => net.group(id)))];
    if (!groups.some((g) => state.groups.has(g))) {
      for (const g of groups) {
        const cb = document.querySelector(`#group-chips input[data-group="${g}"]`);
        if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); } else state.groups.add(g);
        notes.push(`Switched on ${esc(cb?.nextElementSibling?.textContent || g)}.`);
      }
    }
    const w = whenOpen(st, state.year, state.groups);
    if (w) {
      stopPlay();
      jump = { from: state.year, to: w.year,
        text: w.why === 'closed' ? `Jumped to ${w.year}, its last year open (it closed in ${w.closedIn}).` : `Jumped to ${w.year}, when it ${w.why}.` };
      state.year = w.year;
      render();
    }
  }
  sel = { i, via: opts.via || null, notes, jump, frame: opts.frame || null, extra: opts.extra || null };
  el.input.value = shownName(i);
  el.root.classList.add('has-sel');
  syncClear();
  map2d.setHighlight(i);
  renderCard();
  announce([shownName(i), ...notes, jump?.text].filter(Boolean).join('. '));
  pendingFly = false;
  if (opts.fly !== false) {
    if (state.mode === 'map') flyTo(i, sel.frame);
    else pendingFly = true;
  }
  depthShown = null;
  if (state.mode === 'depth') show3D(i);
  if (narrow()) { el.input.blur(); collapse(); }
}

function clearSel() {
  const had = sel !== null || depthShown !== null;
  sel = null;
  pendingFly = false;
  clearTimeout(depthTimer);
  map2d.setHighlight(null);
  if (had) { depthShown = null; depthHighlight(null); }
  el.root.classList.remove('has-sel');
  el.card.hidden = true;
  el.card.innerHTML = '';
  syncClear();
}

const shownName = (i) => net.stationName(net.stations[i], state.year);

function renderCard() {
  if (!sel) { el.card.hidden = true; return; }
  const st = net.stations[sel.i];
  const lines = net.stationLines(st, state.year, state.groups);
  el.card.style.setProperty('--ring', lines.length > 1 ? INTERCHANGE : lines.length ? net.color(lines[0]) : CLOSED);
  const notes = [...sel.notes];
  if (sel.via && net.stationName(st, state.year) !== sel.via.text) notes.unshift(`Called ${esc(sel.via.text)} until ${sel.via.until}.`);
  if (sel.jump) notes.push(`${sel.jump.text} <button type="button" class="search-back">Back to ${sel.jump.from}</button>`);
  el.card.innerHTML = '<button type="button" class="search-card-close" aria-label="Clear highlight" title="Clear highlight">✕</button>'
    + stationTip(sel.i) + notes.map((n) => `<p class="search-note">${n}</p>`).join('') + (sel.extra ? sel.extra() : '');
  el.card.hidden = !el.drop.hidden;
  // features (departure boards, journeys...) add their buttons here; the card is redrawn often, so they re-add each time
  hub.emit('station-card', { i: sel.i, card: el.card });
}

/** Fly the map to station i, centred in the part of the map that isn't under the panels
 *  (fitting in the places in `frame` too, if any). */
function flyTo(i, frame) {
  const st = net.stations[i], m = map2d.map;
  const box = m.getContainer().getBoundingClientRect();
  if (!box.width) return;
  const bottomOf = (n) => (n && !n.hidden ? n.getBoundingClientRect().bottom : 0);
  const top = Math.max(bottomOf($('.topbar')), bottomOf(el.card)) - box.top;
  const profile = $('#profile');
  const lowest = profile && !profile.hidden ? profile.getBoundingClientRect().top : $('#timeline').getBoundingClientRect().top;
  const bottom = box.bottom - lowest;
  const panel = $('#panel');
  const right = !panel || panel.classList.contains('collapsed') || box.width <= 760 ? 0 : box.right - panel.getBoundingClientRect().left;
  if (frame?.length) {
    const pts = [st.ll, ...frame].map((p) => morph(p[0], p[1], state.morph));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    // (more below: the attribution, scale bar and zoom buttons sit just above the timeline)
    const pad = { top: top + 40, bottom: bottom + 70, left: 40, right: right + 40 };
    // never ask for more margin than the map has (MapLibre would then not move at all)
    const kx = Math.min(1, (box.width - 80) / (pad.left + pad.right)), ky = Math.min(1, (box.height - 80) / (pad.top + pad.bottom));
    for (const s of ['left', 'right']) pad[s] *= kx;
    for (const s of ['top', 'bottom']) pad[s] *= ky;
    m.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: pad, maxZoom: FLY_ZOOM + 0.5, speed: 1.6 });
    return;
  }
  m.flyTo({
    center: morph(st.ll[0], st.ll[1], state.morph),
    zoom: Math.max(FLY_ZOOM, m.getZoom()),
    offset: [-right / 2, (top - bottom) / 2],
    speed: 1.6,
  });
}

/** Ask the 3D view to highlight station i, once it exists and has caught up with the year. */
function show3D(i) {
  clearTimeout(depthTimer);
  let tries = 0;
  const go = () => {
    if (state.mode !== 'depth' || sel?.i !== i) return;
    if (getDepth()) { depthShown = i; depthHighlight(i); } else if (++tries < 150) depthTimer = setTimeout(go, 200);
  };
  depthTimer = setTimeout(go, 150);
}
function depthHighlight(i) {
  try { Promise.resolve(getDepth()?.highlight?.(i)).catch((e) => console.warn('3D highlight:', e)); } catch (e) { console.warn('3D highlight:', e); }
}

// ------------------------------------------------------------------ the map and the rest of the app
function bindMap() {
  // clicking a station on the map highlights it too
  map2d.map.on('click', 'stations', (e) => {
    if (map2d.slicing) return;
    const id = e.features?.[0]?.id;
    if (!Number.isInteger(id)) return;
    $('#tooltip').hidden = true;   // the card says the same; the hover tip comes back as the mouse moves
    select(id, { fly: false, jump: false });
  });
}

function watchApp() {
  // switching views: catch up with a station picked while the map or the 3D view was hidden
  new MutationObserver(() => {
    if (!sel) return;
    const mode = el.app.dataset.mode;
    if (mode === 'map' && pendingFly) { pendingFly = false; requestAnimationFrame(() => sel && flyTo(sel.i, sel.frame)); }
    if (mode === 'depth' && depthShown !== sel.i) {
      // only if it's in view, so the 3D view isn't dragged away from wherever the map was looking
      const st = net.stations[sel.i];
      if (map2d.map.getBounds().contains(morph(st.ll[0], st.ll[1], state.morph))) show3D(sel.i);
    }
  }).observe(el.app, { attributes: true, attributeFilter: ['data-mode'] });

  // the year changed: refresh the card (and drop a "jumped to" note that no longer applies)
  new MutationObserver(() => {
    if (!sel) return;
    if (sel.jump && state.year !== sel.jump.to) { sel.jump = null; sel.notes = []; }
    renderCard();
  }).observe($('#year'), { childList: true, characterData: true, subtree: true });

  // the folding breakpoint can change with the window
  matchMedia(NARROW).addEventListener?.('change', () => { if (!narrow()) collapse(); syncClear(); });
}

function stopPlay() {
  const b = $('#btn-play');
  if (b?.classList.contains('playing')) b.click();
}

function announce(msg, delay = 0) {
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { el.status.textContent = msg; }, delay);
}
