// Guess the year: the map shows the network at a secret year with every year cue hidden; the player slides
// to a guess, the timeline runs from their guess to the truth, and the app's own data says what gave it away.
// Five rounds of up to 1000 points. A daily challenge (the same five years for everyone, from a PRNG seeded
// by the date, no server) with a streak and a shareable emoji grid. Two lighter modes for variety:
// "Which station is this?" (a close-up with no names, pick from four) and "Lost or living?".
//
// While a game is open, <html data-tt-quiz="round|reveal|done"> hides the timeline (during a round), the
// panel, the view tabs, the search and the map tips (css/features/quiz.css), and main.js's writeHash()
// leaves the URL alone. Overlay following, proposals, live trains, the line chips, the year, the view and
// the camera are noted when the game starts and put back when the sheet closes, however it closes.
//
// Cheap: nothing of it runs while closed. A round sets the year once; the reveal steps setYear on rAF for
// about a second; the only listeners (keys, render, mode, style) live as long as the game.
import { morph } from '../network.js';

const ID = 'quiz';
const ROUNDS = 5, MAX = 1000, OUT = 40;            // 1000 for the exact year, falling smoothly to 0 at 40 years out
const DAY0 = Date.UTC(2026, 10, 18) / 864e5;        // daily #1
const KEY = { best: 'quiz:best', daily: 'quiz:daily', save: 'quiz:save' };
const ALL = ['tube', 'dlr', 'overground', 'elizabeth'];
const LONDON = [[-0.5, 51.4], [0.2, 51.66]];        // the frame every year round starts from
const NEVER = ['==', ['get', 'n'], -999];
const YEAR_MODES = new Set(['daily', 'free']);
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3h11M6.5 21h11M7.6 3c0 4.6 4.4 6 4.4 9s-4.4 4.4-4.4 9M16.4 3c0 4.6-4.4 6-4.4 9s4.4 4.4 4.4 9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M9.6 18.6c.8-1.4 4-1.4 4.8 0z" fill="currentColor"/></svg>';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => innerWidth <= 760;
const sum = (a) => a.reduce((n, x) => n + x, 0);
const num = (n) => n.toLocaleString('en-GB');
const shown = (n) => String(n).replace(/\s*\((?:rail|dlr(?:\s*\d+)?|met|tube|lu)\)\s*$/i, '').trim();

// ---------------------------------------------------------------- pure parts (exported for tests)
/** Points for a guess: 1000 bang on, smoothly down to 0 at 40 years out. */
export function scoreFor(guess, year) {
  const d = Math.abs(guess - year);
  return d >= OUT ? 0 : Math.round(MAX * Math.pow(1 - d / OUT, 1.5));
}
/** The share grid's square for a round's points. */
export const square = (p) => (p >= 900 ? '🟩' : p >= 650 ? '🟨' : p >= 300 ? '🟧' : '🟥');
const tier = (p) => (p >= 900 ? 'good' : p >= 650 ? 'fair' : p >= 300 ? 'meh' : 'bad');

function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
/** mulberry32: a small seeded PRNG, the same numbers on every device. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffle = (a, rand) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** Five years, one from each fifth of [lo, hi] so every game spans the eras, in a shuffled order. */
export function pickYears(rand, lo, hi, n = ROUNDS) {
  const span = hi - lo + 1, out = [];
  for (let k = 0; k < n; k++) {
    const a = lo + Math.floor((k * span) / n), b = lo + Math.floor(((k + 1) * span) / n) - 1;
    out.push(a + Math.floor(rand() * (b - a + 1)));
  }
  return shuffle(out, rand);
}
export const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayNum = (key) => { const [y, m, d] = key.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
export const dailyNo = (key) => dayNum(key) - DAY0 + 1;
/** The daily's five years for a date: the same for everyone, no server. */
export function dailyYears(key, lo = 1863, hi = 9999) {
  return pickYears(seeded(hash('tube-time-machine daily ' + key)), lo, Math.min(hi, +key.slice(0, 4)));
}
/** The streak record after finishing the daily of day `key` (another finish the same day changes nothing). */
export function streakAfter(d, key) {
  if (d.last === key) return d;
  const run = d.last && dayNum(key) - dayNum(d.last) === 1 ? (d.streak || 0) + 1 : 1;
  return { ...d, last: key, streak: run, best: Math.max(d.best || 0, run) };
}
/** The streak as it stands on day `key`: alive if the last daily was today or yesterday. */
export const streakOn = (d, key) => (d?.last && dayNum(key) - dayNum(d.last) <= 1 && dayNum(key) >= dayNum(d.last) ? d.streak || 0 : 0);

let now = () => new Date();
export const __test = { setNow(f) { now = f || (() => new Date()); } };

// ---------------------------------------------------------------- state
let hub, app;
let sheet = null;      // the open sheet
let G = null;          // the game: { mode, key, items, g (answers), s (points), i, phase, guess, over }
let taken = null;      // what the game changed, to put back: see take()
let anim = 0, pin = null, pauseEl = null, homing = null;

const net = () => app.net;
const map = () => app.map2d.map;
const styleReady = () => !!map().style?._loaded;
const today = () => app.YEAR_MAX;
const MID = () => Math.round((app.YEAR_MIN + app.YEAR_MAX) / 2);
const yearMode = () => G && YEAR_MODES.has(G.mode);
const html = document.documentElement;
const daily = () => hub.store.get(KEY.daily, {}) || {};
const lineLabel = (id, y) => net().lineName(id, y).replace(/ \(Overground\)$/, '');
const nameIn = (i, y) => shown(net().stationName(net().stations[i], y));

export default function setup(h) {
  hub = h; app = h.app;
  hub.css('css/features/quiz.css');
  hub.register({ id: ID, group: 'play', order: 12, title: 'Guess the year', icon: ICON, blurb, open });
}

function blurb() {
  const key = dayKey(now()), d = daily(), sv = hub.store.get(KEY.save);
  if (d.days?.[key]) return `Today's daily is done: ${num(sum(d.days[key].s))}. Back tomorrow!`;
  if (sv?.key === key && sv.g?.length) return `Carry on today's daily: round ${sv.g.length + 1} of ${ROUNDS}`;
  const st = streakOn(d, key);
  return `The map at a secret year: when is it? Daily #${dailyNo(key)} is ready${st ? ` · 🔥 ${st}` : ''}`;
}

// ---------------------------------------------------------------- the sheet
function open() {
  if (app.state.mode === 'archive') app.setMode('map');   // sheets aren't shown over the archive
  if (sheet) sheet.close();
  // before the hub's own Esc handler, so a game in play pauses rather than closes
  addEventListener('keydown', onKey, true);
  sheet = hub.sheet({ id: ID, title: 'Guess the year', onClose });
  sheet.el.classList.add('qz');
  sheet.el.addEventListener('click', onClick);
  sheet.el.addEventListener('input', onInput);
  // the ✕ mid-game asks first, like Esc
  sheet.el.addEventListener('click', (e) => {
    if (e.target.closest('.hub-sheet-x') && playing()) { e.stopPropagation(); e.preventDefault(); setPause(true); }
  }, true);
  drawMenu();
}

function onClose() {
  removeEventListener('keydown', onKey, true);
  stopAnim();
  giveBack();
  G = null; sheet = null; pauseEl = null;
}

const playing = () => !!G && !G.over && (G.phase === 'round' || G.phase === 'reveal');
const paused = () => !!pauseEl && !pauseEl.hidden;
const body = (h) => { sheet.body.innerHTML = h; sheet.body.scrollTop = 0; };
const foot = (h) => { sheet.foot.innerHTML = h || ''; sheet.foot.hidden = !h; };

function onKey(e) {
  if (!sheet) return;
  // over the About box, keys are the box's (Esc closes it, not the game or the sheet underneath)
  if (e.target.closest?.('dialog')) { if (e.key === 'Escape') e.stopImmediatePropagation(); return; }
  if (e.key === 'Escape') {
    if (paused()) { e.preventDefault(); setPause(false); }
    else if (playing()) { e.preventDefault(); setPause(true); }
    return;                                    // otherwise the hub closes the sheet
  }
  // Enter held down: one press, one step (each repeat would otherwise press the button that has just taken focus)
  if (e.key === 'Enter' && e.repeat && G) { e.preventDefault(); return; }
  if (!G || G.phase !== 'round' || paused() || e.altKey || e.ctrlKey || e.metaKey) return;
  const t = e.target, field = t.closest?.('input, select, textarea, [contenteditable]');
  // the app's own keys would move or play the timeline: in a round they tune the guess instead
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !field && !t.closest?.('canvas')) {
    e.preventDefault();
    if (yearMode()) nudge((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1));
  } else if (e.key === ' ' && !field && !t.closest?.('button, a, summary')) e.preventDefault();
  else if (e.key === 'Enter' && !e.repeat && yearMode() && !t.closest?.('button, a, select, textarea')) { e.preventDefault(); lock(); }
}

function onInput(e) {
  if (!e.target.matches('.qz-range') || !G) return;
  setGuess(+e.target.value, false);
}

function onClick(e) {
  const b = e.target.closest('button');
  if (!b || !sheet || !sheet.el.contains(b) || b.disabled) return;
  if (b.dataset.nudge) return nudge(+b.dataset.nudge);
  if (b.dataset.pick != null) return lock(b.dataset.pick);
  const a = b.dataset.act;
  if (a === 'daily') startGame('daily');
  else if (a === 'today') showToday();
  else if (a === 'free' || a === 'station' || a === 'lost') startGame(a);
  else if (a === 'lock') lock();
  else if (a === 'next') next();
  else if (a === 'menu') { stopAnim(); giveBack(); G = null; drawMenu(); }
  else if (a === 'copy') copy(b);
  else if (a === 'share') share();
  else if (a === 'resume') setPause(false);
  else if (a === 'quit' || a === 'close') sheet.close();
}

// ---------------------------------------------------------------- menu
function drawMenu() {
  sheet.setTitle('Guess the year');
  const key = dayKey(now()), d = daily(), sv = hub.store.get(KEY.save), best = hub.store.get(KEY.best, {}) || {};
  const st = streakOn(d, key), done = d.days?.[key], part = !done && sv?.key === key && sv.g?.length ? sv.g.length : 0;
  const card = (act, ico, title, sub, side = '', cls = '') => `<button type="button" class="qz-card ${cls}" data-act="${act}">`
    + `<span class="qz-card-ico" aria-hidden="true">${ico}</span><span class="qz-card-txt"><b>${title}</b><small>${sub}</small></span>`
    + (side ? `<span class="qz-card-side">${side}</span>` : '') + '</button>';
  const fire = st ? `<span title="Daily streak">🔥 ${st}</span>` : '';
  const dailyCard = done
    ? card('today', '✅', `Daily #${dailyNo(key)}: ${num(sum(done.s))} / ${num(ROUNDS * MAX)}`, `Done for today. See your result and share it. A new one at midnight.`, fire, 'is-daily is-done')
    : card('daily', '📅', `Daily #${dailyNo(key)}`, part ? `Carry on: round ${part + 1} of ${ROUNDS}` : 'Five secret years, the same for everyone today', fire, 'is-daily');
  const b = (m) => (best[m] ? `<span class="qz-best">Best ${num(best[m])}</span>` : '');
  body(`<p class="qz-intro">The map's been sent back to a secret year. Read the clues, slide to your guess and see how close you get.</p>`
    + dailyCard
    + '<h3 class="qz-h">Free play</h3>'
    + card('free', '⏳', 'Guess the year', 'Five random years, as often as you like', b('free'))
    + card('station', '🔍', 'Which station is this?', 'A close-up with the names rubbed out: pick from four', b('station'))
    + card('lost', '👻', 'Lost or living?', 'A station name: is it still open, or long gone?', b('lost'))
    + (d.best ? `<p class="qz-fine">Longest daily streak: ${d.best} ${d.best === 1 ? 'day' : 'days'}.</p>` : ''));
  foot('');
}

// ---------------------------------------------------------------- a game
function startGame(mode) {
  stopAnim();
  const key = dayKey(now());
  let items, g = [], s = [];
  if (mode === 'daily') {
    if (daily().days?.[key]) return showToday();
    items = dailyYears(key, app.YEAR_MIN, app.YEAR_MAX);
    const sv = hub.store.get(KEY.save);
    if (sv?.key === key && Array.isArray(sv.g) && Array.isArray(sv.s)) { g = sv.g.slice(0, ROUNDS); s = sv.s.slice(0, ROUNDS); }
    else hub.store.set(KEY.save, null);
  } else if (mode === 'free') items = pickYears(Math.random, app.YEAR_MIN, app.YEAR_MAX);
  else if (mode === 'station') items = stationRounds(Math.random);
  else items = lostRounds(Math.random);
  G = { mode, key, items, g, s, i: g.length, phase: 'round', guess: MID(), over: false };
  take();
  if (mode === 'station' || mode === 'lost') hideWords(); else showWords();
  hub.emit('game-started', { id: ID, mode });
  if (G.i >= ROUNDS) { G.i = ROUNDS - 1; complete(); return results(); }
  startRound();
}

const roundYear = () => (yearMode() ? G.items[G.i] : today());

function startRound() {
  setPause(false);
  clearPin();
  G.phase = 'round'; G.guess = MID(); G.pick = null;
  html.dataset.ttQuiz = 'round';
  $('#timeline')?.setAttribute('inert', '');
  app.setYear(roundYear());
  drawRound();
  frame();
}

/** Where the round starts: all of London for a year, the station close up for "which station". */
function frame() {
  const m = map(), duration = still() ? 0 : 700, padding = pad();
  try {
    if (G.mode === 'station') m.easeTo({ center: at(G.items[G.i].st), zoom: phone() ? 15 : 15.4, bearing: 0, pitch: 0, padding, duration });
    else m.fitBounds(LONDON, { padding, bearing: 0, pitch: 0, duration });
  } catch (e) { console.warn('quiz frame:', e); }
}
const at = (i) => { const ll = net().stations[i].ll, mo = app.state.morph || 0; return mo > 0 ? morph(ll[0], ll[1], mo) : ll; };

/** The part of the map not under the sheet or the top bar, as padding. */
function pad() {
  const mr = map().getContainer().getBoundingClientRect(), p = { top: 24, bottom: 24, left: 24, right: 24 };
  const top = $('.topbar')?.getBoundingClientRect();
  if (top?.height) p.top = Math.max(p.top, top.bottom - mr.top + 12);
  const sr = sheet?.el.getBoundingClientRect();
  if (sr?.width) { if (phone()) p.bottom = Math.max(p.bottom, mr.bottom - sr.top + 12); else p.left = Math.max(p.left, sr.right - mr.left + 16); }
  if (mr.height - p.top - p.bottom < 140) { const k = Math.max(0, (mr.height - 140) / (p.top + p.bottom)); p.top *= k; p.bottom *= k; }
  if (mr.width - p.left - p.right < 140) p.left = p.right = 12;
  return p;
}

function head() {
  const dots = Array.from({ length: ROUNDS }, (_, k) => `<i class="${k < G.s.length ? 't-' + tier(G.s[k]) : k === G.i ? 'is-now' : ''}"></i>`).join('');
  return `<div class="qz-top"><span class="qz-dots" aria-hidden="true">${dots}</span><span>Round ${G.i + 1} of ${ROUNDS} · <b>${num(sum(G.s))}</b> pts</span></div>`;
}
const titleOf = (m) => (m === 'daily' ? `Daily #${dailyNo(G.key)}` : m === 'station' ? 'Which station is this?' : m === 'lost' ? 'Lost or living?' : 'Guess the year');

function drawRound() {
  sheet.setTitle(titleOf(G.mode));
  const it = G.items[G.i];
  if (yearMode()) {
    const lo = app.YEAR_MIN, hi = app.YEAR_MAX, pc = (y) => ((y - lo) / (hi - lo)) * 100;
    const scale = [1870, 1900, 1930, 1960, 1990, 2020].filter((y) => y <= hi).map((y) => `<span style="left:${pc(y)}%">${y}</span>`).join('');
    body(head() + '<p class="qz-ask">When is this map from? Pan and zoom for clues: the lines, the stations, even their names.</p>'
      + `<div class="qz-dial"><output class="qz-guess">${G.guess}</output>`
      + `<input type="range" class="qz-range" min="${lo}" max="${hi}" step="1" value="${G.guess}" aria-label="Your guess: the year">`
      + `<div class="qz-scale" aria-hidden="true">${scale}</div></div>`
      + `<div class="qz-nudge" role="group" aria-label="Fine tune your guess">${[-10, -1, 1, 10].map((d) => `<button type="button" class="qz-btn" data-nudge="${d}" aria-label="${d > 0 ? 'Add' : 'Take away'} ${Math.abs(d)} ${Math.abs(d) === 1 ? 'year' : 'years'}">${d > 0 ? '+' : '−'}${Math.abs(d)}</button>`).join('')}</div>`);
    foot(`<button type="button" class="qz-btn primary qz-go" data-act="lock">Lock in ${G.guess}</button>`);
  } else if (G.mode === 'station') {
    body(head() + '<p class="qz-ask">Which station is this? The names are rubbed out, so read the lines: their colours, their shapes, what crosses what.</p>'
      + `<div class="qz-opts">${it.opts.map((i) => `<button type="button" class="qz-opt" data-pick="${i}">${esc(nameIn(i, today()))}</button>`).join('')}</div>`);
    foot('');
  } else {
    body(head() + `<div class="qz-name">${esc(it.name)}</div><p class="qz-ask">Lost or living? Is this station open today, or did it close for good?</p>`
      + '<div class="qz-opts is-two"><button type="button" class="qz-opt" data-pick="lost">👻 Lost</button><button type="button" class="qz-opt" data-pick="living">🚇 Living</button></div>');
    foot('');
  }
}

function setGuess(y, moveSlider = true) {
  if (!G || G.phase !== 'round') return;
  G.guess = Math.max(app.YEAR_MIN, Math.min(app.YEAR_MAX, Math.round(y)));
  const o = $('.qz-guess', sheet.body), r = $('.qz-range', sheet.body), go = $('.qz-go', sheet.foot);
  if (o) o.textContent = G.guess;
  if (r && moveSlider) r.value = G.guess;
  if (go) go.textContent = `Lock in ${G.guess}`;
}
const nudge = (d) => setGuess(G.guess + d);

function lock(pick) {
  if (!G || G.phase !== 'round' || paused()) return;
  const it = G.items[G.i];
  let pts, answer;
  if (yearMode()) { answer = G.guess; pts = scoreFor(answer, it); }
  else if (G.mode === 'station') { answer = +pick; pts = answer === it.st ? MAX : 0; }
  else { answer = pick; pts = (pick === 'lost') === it.lost ? MAX : 0; }
  G.g.push(answer); G.s.push(pts);
  G.phase = 'reveal';
  if (G.mode === 'daily') hub.store.set(KEY.save, { key: G.key, g: G.g, s: G.s });
  if (G.g.length >= ROUNDS) complete();
  html.dataset.ttQuiz = 'reveal';
  $('#timeline')?.removeAttribute('inert');
  drawReveal(it, answer, pts);
  if (yearMode()) {
    const roll = $('.qz-tyear', sheet.body), box = $('.qz-reveal', sheet.body);
    animateYear(answer, it, (y) => { if (roll) roll.textContent = y; }, () => box?.classList.add('is-in'));
  } else {
    const i = G.mode === 'station' ? it.st : it.i;
    try { map().easeTo({ center: at(i), zoom: G.mode === 'station' ? 13.4 : 13.6, padding: pad(), duration: still() ? 0 : 900 }); } catch {}
    if (G.mode === 'lost') dropPin(i);
  }
  $('.qz-go', sheet.foot)?.focus({ preventScroll: true });
}

function drawReveal(it, answer, pts) {
  const last = G.g.length >= ROUNDS;
  const pts$ = `<div class="qz-pts t-${tier(pts)}"><b>+${num(pts)}</b><span class="qz-bar"><i style="width:${pts / 10}%"></i></span></div>`;
  if (yearMode()) {
    const d = Math.abs(answer - it);
    const off = d === 0 ? 'Spot on! Bang on the year.' : d === 1 ? `You said ${answer}: just one year out.` : `You said ${answer}: ${d} years ${answer < it ? 'too early' : 'too late'}.`;
    body(head() + `<div class="qz-reveal${still() ? ' is-in' : ''}"><div class="qz-truth"><small>It was</small><b class="qz-tyear">${answer}</b></div>`
      + `<p class="qz-off">${off}</p>${pts$}<h3 class="qz-h">What gave it away</h3><ul class="qz-clues">${clues(it).map((c) => `<li class="${c.k}"><b>${c.y}</b><span>${c.t}</span></li>`).join('')}</ul></div>`);
  } else if (G.mode === 'station') {
    const Y = today();
    const { first, lines } = placeFacts(it.st);
    body(head() + `<div class="qz-reveal is-in"><p class="qz-verdict">${answer === it.st ? 'Right!' : 'Not quite.'} It's <b>${esc(nameIn(it.st, Y))}</b>.</p>`
      + `<div class="qz-opts">${it.opts.map((i) => `<button type="button" class="qz-opt${i === it.st ? ' is-right' : i === answer ? ' is-wrong' : ''}" disabled>${esc(nameIn(i, Y))}</button>`).join('')}</div>`
      + pts$ + `<ul class="qz-clues"><li><b>${first}</b><span>Opened, and today served by the ${esc(list(lines))}.</span></li></ul></div>`);
  } else {
    const right = (answer === 'lost') === it.lost;
    body(head() + `<div class="qz-reveal is-in"><div class="qz-name">${esc(it.name)}</div>`
      + `<p class="qz-verdict">${right ? 'Right!' : 'Not quite.'} It's <b>${it.lost ? 'lost' : 'living'}</b>${it.lost ? ': a ghost now. It\'s marked on the map.' : ', and on the map today.'}</p>`
      + pts$ + `<ul class="qz-clues"><li><b>${it.y}</b><span>${esc(it.fact)}</span></li></ul></div>`);
  }
  foot(`<button type="button" class="qz-btn primary qz-go" data-act="next">${last ? 'See how you did' : 'Next round →'}</button>`);
}
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

/** "What gave it away", all from the app's own data: the latest timeline event, the newest station on the
 *  map, the next one it was still waiting for, and a recent closure. */
function clues(Y) {
  const N = net(), groups = new Set(ALL), out = [];
  const ev = N.eventFor(Y);
  if (ev) out.push({ y: ev[0], t: esc(ev[1]), k: ev[0] === Y ? 'is-now' : '' });
  let newest = null, next = null, gone = null;
  N.stations.forEach((st, i) => {
    let firstAny = Infinity;
    for (const [id, ivs] of Object.entries(st.o)) if (groups.has(N.group(id))) for (const [a] of ivs) firstAny = Math.min(firstAny, a);
    for (const [id, ivs] of Object.entries(st.o)) {
      if (!groups.has(N.group(id))) continue;
      for (const [a, b] of ivs) {
        const fresh = a === firstAny;
        if (a <= Y && (b == null || b > Y)) { if (!newest || a > newest.a) newest = { i, id, a, fresh }; }
        else if (a > Y && (!next || a < next.a)) next = { i, id, a, fresh };
        if (b != null && b <= Y && (!gone || b > gone.b)) gone = { i, id, b };
      }
    }
  });
  // "the Central line", but plain "TfL Rail"
  const the = (id, y) => { const l = lineLabel(id, y); return (/^TfL /.test(l) ? '' : 'the ') + esc(l); };
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  if (newest && Y - newest.a <= 25) {
    const n = esc(nameIn(newest.i, Y)), l = the(newest.id, newest.a);
    out.push({ y: newest.a, k: '', t: newest.fresh ? `${n} opens on ${l}: the newest station on the map.` : `${cap(l)} reaches ${n}: the newest arrival on the map.` });
  }
  if (gone && Y - gone.b <= 8 && out.length < 2) {
    out.push({ y: gone.b, k: '', t: `${esc(nameIn(gone.i, gone.b - 1))} closes on ${the(gone.id, gone.b - 1)}.` });
  }
  if (next && next.a - Y <= 25) {
    const n = esc(nameIn(next.i, next.a)), l = the(next.id, next.a);
    out.push({ y: next.a, k: 'is-later', t: next.fresh ? `Still to come: ${n} opens on ${l}.` : `Still to come: ${l} reaches ${n}.` });
  }
  return out.slice(0, 3);
}

function next() {
  if (!G) return;
  stopAnim();
  if (G.g.length < ROUNDS) { G.i = G.g.length; startRound(); }
  else results();
}

/** The game's over (the last answer is in): record it, once, and tell the passport. */
function complete() {
  if (G.over) return;
  G.over = true;
  const total = sum(G.s);
  let d = daily();
  if (G.mode === 'daily') {
    d = streakAfter(d, G.key);
    const days = { ...(d.days || {}), [G.key]: { g: G.g, s: G.s } };
    for (const k of Object.keys(days).sort().slice(0, -60)) delete days[k];
    d = { ...d, days };
    hub.store.set(KEY.daily, d);
    hub.store.set(KEY.save, null);
  } else {
    const best = hub.store.get(KEY.best, {}) || {};
    G.prevBest = best[G.mode] || 0;
    if (total > G.prevBest) { best[G.mode] = total; hub.store.set(KEY.best, best); }
  }
  hub.emit('game-finished', { id: ID, mode: G.mode, score: total, total: ROUNDS * MAX, streak: streakOn(d, dayKey(now())) });
}

// ---------------------------------------------------------------- results
const VERDICTS = [[4800, 'Signal perfect. Are you secretly a time-travelling driver?'], [4000, 'Station master material.'],
  [3000, 'A seasoned commuter: you know your network.'], [2000, 'Mind the gap: decent, with a few wobbles.'],
  [1000, 'A few wrong turns at the junctions.'], [0, 'Last train to nowhere. Have another go!']];

function shareText() {
  const total = sum(G.s), grid = G.s.map(square).join('');
  const what = G.mode === 'daily' ? `daily #${dailyNo(G.key)}` : `· ${titleOf(G.mode)}`;
  const url = /^https?:/.test(location.protocol) ? `\n${location.origin}${location.pathname}` : '';
  return `Tube Time Machine ${what} — ${total}/${ROUNDS * MAX}\n${grid}${url}`;
}

function results() {
  G.phase = 'done';
  html.dataset.ttQuiz = 'done';
  $('#timeline')?.removeAttribute('inert');
  sheet.setTitle(titleOf(G.mode));
  const total = sum(G.s), Y = today();
  const rows = G.s.map((p, k) => {
    const it = G.items[k], a = G.g[k];
    let what, said;
    if (YEAR_MODES.has(G.mode)) { what = it; said = a === it ? 'spot on' : `you said ${a}`; }
    else if (G.mode === 'station') { what = esc(nameIn(it.st, Y)); said = a === it.st ? 'got it' : `you said ${esc(nameIn(a, Y))}`; }
    else { what = esc(it.name); said = `${it.lost ? 'lost' : 'living'}${p ? '' : ': you said ' + a}`; }
    return `<li><span class="qz-sq" aria-hidden="true">${square(p)}</span><b>${what}</b><span>${said}</span><em>${num(p)}</em></li>`;
  }).join('');
  let extra = '';
  if (G.mode === 'daily') {
    const d = daily(), st = streakOn(d, dayKey(now()));
    const t = now(), mid = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1), mins = Math.max(1, Math.round((mid - t) / 60000));
    extra = `<p class="qz-streak">${st ? `🔥 <b>${st}-day streak</b>` : 'Streak: play tomorrow to start one'}${d.best > 1 ? ` · best ${d.best}` : ''}</p>`
      + `<p class="qz-tomorrow">Come back tomorrow for daily #${dailyNo(G.key) + 1}: a new puzzle in ${mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}.</p>`;
  } else if (G.prevBest !== undefined) {
    extra = `<p class="qz-streak">${total > G.prevBest ? (G.prevBest ? `🏆 <b>New best!</b> (was ${num(G.prevBest)})` : '🏆 <b>Your first score.</b> Now beat it!') : `Your best: ${num(G.prevBest)}`}</p>`;
  }
  const txt = shareText();
  body(`<div class="qz-total"><b>${num(total)}</b><span>/ ${num(ROUNDS * MAX)}</span></div>`
    + `<p class="qz-verdict">${VERDICTS.find(([n]) => total >= n)[1]}</p>${extra}`
    + `<div class="qz-share"><textarea class="qz-share-txt" readonly rows="${txt.split('\n').length}" aria-label="Your result to share">${esc(txt)}</textarea>`
    + `<div class="qz-row"><button type="button" class="qz-btn" data-act="copy">Copy</button>${navigator.share ? '<button type="button" class="qz-btn" data-act="share">Share…</button>' : ''}</div></div>`
    + `<h3 class="qz-h">Round by round</h3><ol class="qz-rows">${rows}</ol>`);
  // tall enough for the lines as they wrap, so the web address isn't cut off
  const ta = $('.qz-share-txt', sheet.body);
  if (ta?.scrollHeight) ta.style.height = `${ta.scrollHeight}px`;
  foot(G.mode === 'daily'
    ? '<button type="button" class="qz-btn" data-act="menu">More games</button><button type="button" class="qz-btn primary qz-go" data-act="free">Free play</button>'
    : `<button type="button" class="qz-btn" data-act="menu">Menu</button><button type="button" class="qz-btn primary qz-go" data-act="${G.mode}">Play again</button>`);
}

/** Today's finished daily, from the record (no game, so nothing on the map changes). */
function showToday() {
  const key = dayKey(now()), rec = daily().days?.[key];
  if (!rec) return startGame('daily');
  G = { mode: 'daily', key, items: dailyYears(key, app.YEAR_MIN, app.YEAR_MAX), g: rec.g, s: rec.s, i: ROUNDS - 1, phase: 'done', over: true };
  results();
  if (!taken) delete html.dataset.ttQuiz;
}

async function copy(b) {
  const txt = shareText(), ta = $('.qz-share-txt', sheet.body);
  let ok = false;
  try { await navigator.clipboard.writeText(txt); ok = true; } catch {
    try { ta?.select(); ok = document.execCommand('copy'); } catch {}
  }
  b.textContent = ok ? 'Copied!' : 'Select and copy';
  setTimeout(() => { if (b.isConnected) b.textContent = 'Copy'; }, 2000);
}
function share() { navigator.share?.({ text: shareText() }).catch(() => {}); }

// ---------------------------------------------------------------- pause
function setPause(on) {
  if (!sheet) return;
  if (!on) { if (pauseEl) pauseEl.hidden = true; return; }
  if (!pauseEl) {
    pauseEl = document.createElement('div');
    pauseEl.className = 'qz-pause';
    pauseEl.setAttribute('role', 'alertdialog');
    pauseEl.setAttribute('aria-label', 'Paused');
    sheet.el.appendChild(pauseEl);
  }
  const why = G?.mode === 'daily' ? "Your daily is saved: pick it up again any time today." : 'Quit now and this game is lost.';
  pauseEl.innerHTML = `<div><b>Paused</b><p>${why}</p><div class="qz-row"><button type="button" class="qz-btn primary" data-act="resume">Keep playing</button><button type="button" class="qz-btn" data-act="quit">Quit</button></div></div>`;
  pauseEl.hidden = false;
  $('[data-act="resume"]', pauseEl).focus();
}

// ---------------------------------------------------------------- the reveal's timeline run
function animateYear(from, to, step, done) {
  stopAnim();
  if (still() || from === to) { app.setYear(to); step(to); done(); return; }
  const dur = Math.min(1800, 500 + Math.abs(to - from) * 16), t0 = performance.now();
  let last = from;
  // the years on the way aren't visits (the passport skips them while <html data-tt-sweep> is set); `to` is.
  // render() comes a frame after setYear, so the flag stays on until the run lands (or stopAnim)
  const show = (y) => {
    if (y === to) delete html.dataset.ttSweep; else html.dataset.ttSweep = '';
    app.setYear(y);
  };
  show(from);
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / dur), y = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (y !== last) { last = y; show(y); step(y); }
    if (k < 1) anim = requestAnimationFrame(tick); else { anim = 0; done(); }
  };
  anim = requestAnimationFrame(tick);
}
function stopAnim() { delete html.dataset.ttSweep; if (anim) { cancelAnimationFrame(anim); anim = 0; } }

function dropPin(i) {
  clearPin();
  const el = document.createElement('div');
  el.className = 'qz-pin';
  try { pin = new window.maplibregl.Marker({ element: el }).setLngLat(at(i)).addTo(map()); } catch {}
}
function clearPin() { pin?.remove(); pin = null; }

// ---------------------------------------------------------------- the variety rounds
/** When the station first opened and what serves it today, over every entry of that name on the spot: some
 *  interchanges have one per railway (Paddington's Elizabeth line platforms are their own entry). */
function placeFacts(i) {
  const N = net(), Y = today(), groups = new Set(ALL), st = N.stations[i], name = nameIn(i, Y);
  const same = N.stations.filter((s, j) => nameIn(j, Y) === name && Math.hypot((s.ll[0] - st.ll[0]) * 0.62, s.ll[1] - st.ll[1]) < 0.0035);
  const first = Math.min(...same.flatMap((s) => Object.values(s.o).flat().map((v) => v[0])));
  const ids = [...new Set(same.flatMap((s) => N.stationLines(s, Y, groups)))].sort((a, b) => (N.order[a] ?? 99) - (N.order[b] ?? 99));
  return { first, lines: [...new Set(ids.map((id) => lineLabel(id, Y)))] };
}

function stationRounds(rand) {
  const N = net(), Y = today(), groups = new Set(ALL), open = [], name = new Map();
  N.stations.forEach((st, i) => { if (N.stationLines(st, Y, groups).length) { open.push(i); name.set(i, nameIn(i, Y)); } });
  const busy = open.filter((i) => N.stationLines(N.stations[i], Y, groups).length > 1);
  const used = new Set(), out = [];
  for (let guard = 0; out.length < ROUNDS && guard < 500; guard++) {
    const pool = busy.length && rand() < 0.6 ? busy : open, i = pool[Math.floor(rand() * pool.length)];
    if (used.has(name.get(i))) continue;
    used.add(name.get(i));
    const [x, y] = N.stations[i].ll, seen = new Set([name.get(i)]), near = [];
    for (const [j] of open.map((j) => [j, ((N.stations[j].ll[0] - x) * 0.62) ** 2 + (N.stations[j].ll[1] - y) ** 2]).sort((p, q) => p[1] - q[1])) {
      if (seen.has(name.get(j))) continue;
      seen.add(name.get(j)); near.push(j);
      if (near.length >= 10) break;
    }
    out.push({ st: i, opts: shuffle([i, ...shuffle(near, rand).slice(0, 3)], rand) });
  }
  return out;
}

function lostRounds(rand) {
  const N = net(), Y = today(), groups = new Set(ALL), lost = [], living = [], openNames = new Set();
  N.stations.forEach((st, i) => {
    const ivs = Object.entries(st.o).filter(([id]) => groups.has(N.group(id))).flatMap(([, v]) => v);
    if (!ivs.length) return;
    const lines = N.stationLines(st, Y, groups), closed = ivs.some(([, b]) => b != null);
    if (lines.length) openNames.add(nameIn(i, Y).toLowerCase());
    if (!lines.length && closed && ivs.every(([a]) => a <= Y)) {
      const b = Math.max(...ivs.map(([, e]) => e ?? -Infinity)), lastLine = N.stationLastLine(st, Y, groups);
      lost.push({ i, lost: true, name: nameIn(i, b - 1), y: b, fact: `Closed in ${b}${lastLine ? `, last served by the ${lineLabel(lastLine, b - 1)}` : ''}.` });
    } else if (lines.length && !closed) {
      living.push({ i, lost: false, name: nameIn(i, Y) });
    }
  });
  // a lost name that's also an open station's would be a trick question
  const fair = lost.filter((x) => !openNames.has(x.name.toLowerCase()));
  const out = [], used = new Set();
  for (let guard = 0; out.length < ROUNDS && guard < 500; guard++) {
    const want = out.length === ROUNDS - 1 && out.every((x) => x.lost === out[0]?.lost) ? !out[0].lost : rand() < 0.5;
    const pool = want && fair.length ? fair : living, x = pool[Math.floor(rand() * pool.length)];
    if (!x || used.has(x.name)) continue;
    used.add(x.name);
    if (x.lost) { out.push(x); continue; }
    const f = placeFacts(x.i);
    out.push({ ...x, y: f.first, fact: `Open since ${f.first}, today on the ${list(f.lines)}.` });
  }
  return out;
}

// ---------------------------------------------------------------- borrowing the app, and giving it back
function toggle(sel, on) {
  const cb = $(sel);
  if (cb && cb.checked !== on) { cb.checked = on; cb.dispatchEvent(new Event('change', { bubbles: true })); }
}
function setGroups(want) {
  const s = app.state, on = new Set(want);
  for (const g of ALL) {
    if (s.groups.has(g) === on.has(g)) continue;
    toggle(`#group-chips input[data-group="${g}"]`, on.has(g));
    if (s.groups.has(g) !== on.has(g)) { if (on.has(g)) s.groups.add(g); else s.groups.delete(g); }
  }
}

/** Note how the app is, once per sheet, and turn off everything that tells the year. */
function take() {
  if (taken) return;
  const s = app.state, m = map();
  taken = {
    year: s.year, mode: s.mode, groups: [...s.groups], ghosts: s.ghosts, future: !!s.showFuture,
    follow: !!$('#opt-overlay-follow')?.checked, sel: $('#sel-overlay')?.value || '', live: !!$('#live-on')?.checked,
    // (still easing home from the last game? then home is where it's going)
    cam: homing || { center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() },
    hid: [], labels: undefined, offs: [],
  };
  html.dataset.ttQuiz = 'round';
  app.stopPlay?.();
  // a station picked in the search shows its card: let it go
  document.querySelector('#search-card:not([hidden]) .search-card-close')?.click();
  if (s.mode !== 'map') app.setMode('map');
  if (taken.live) toggle('#live-on', false);
  // old maps carry their year: following off, and none chosen (the select's change turns following off)
  const sel = $('#sel-overlay');
  if (sel && (sel.value || taken.follow)) { sel.value = ''; sel.dispatchEvent(new Event('change', { bubbles: true })); }
  if (s.showFuture) { const f = $('#opt-future'); if (f) f.checked = false; s.showFuture = false; }
  setGroups(ALL);
  if (!s.ghosts) toggle('#opt-ghosts', true);
  s.ghosts = true;
  // the round's year stays put: the hash, or anything else that moves it, is moved back
  taken.offs.push(hub.on('render', ({ state }) => {
    if (G?.phase === 'round' && state.year !== roundYear()) app.setYear(roundYear());
  }));
  taken.offs.push(hub.on('mode', ({ mode }) => { if (mode !== 'map' && G && G.phase !== 'done') app.setMode('map'); }));
  const onStyle = () => { if (taken?.hid.length || taken?.labels !== undefined) { try { hideWords(); } catch {} } };
  m.on('style.load', onStyle);
  taken.offs.push(() => m.off('style.load', onStyle));
  app.render();
}

/** Put everything back as it was before the first game. */
function giveBack() {
  clearPin();
  if (!taken) { delete html.dataset.ttQuiz; return; }
  const t = taken, s = app.state;
  t.offs.forEach((f) => { try { f(); } catch {} });
  t.offs = [];
  showWords();
  taken = null;
  delete html.dataset.ttQuiz;
  $('#timeline')?.removeAttribute('inert');
  setGroups(t.groups);
  if (s.ghosts !== t.ghosts) toggle('#opt-ghosts', t.ghosts);
  s.ghosts = t.ghosts;
  app.setYear(t.year);                         // before the overlay, which follows the year
  if (t.future) { const f = $('#opt-future'); if (f) f.checked = true; s.showFuture = true; }
  if (t.follow) { const f = $('#opt-overlay-follow'); if (f) { f.checked = true; f.dispatchEvent(new Event('change', { bubbles: true })); } }
  else if (t.sel) { const sel = $('#sel-overlay'); if (sel) { sel.value = t.sel; sel.dispatchEvent(new Event('change', { bubbles: true })); } }
  if (t.live) toggle('#live-on', true);
  if (t.mode !== 'map') app.setMode(t.mode);
  homing = t.cam;
  map().once('moveend', () => { homing = null; });
  try { map().easeTo({ ...t.cam, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: still() ? 0 : 700 }); } catch {}
  app.render();
}

/** The names on the map, for the station rounds: the app's labels by filter, the base map's words by visibility. */
function hideWords() {
  const m = map();
  if (!taken || !styleReady()) return;
  const words = m.getStyle().layers.filter((l) => l.type === 'symbol' && m.getSource(l.source)?.type === 'vector').map((l) => l.id);
  for (const id of [...words, 'search-label', 'ghost-junctions']) {
    if (!m.getLayer(id)) continue;
    const was = m.getLayoutProperty(id, 'visibility') || 'visible';
    if (was === 'none') continue;
    if (!taken.hid.some(([x]) => x === id)) taken.hid.push([id, was]);
    m.setLayoutProperty(id, 'visibility', 'none');
  }
  if (m.getLayer('station-labels')) {
    if (taken.labels === undefined) taken.labels = m.getFilter('station-labels') ?? null;
    m.setFilter('station-labels', NEVER);
  }
}
function showWords() {
  if (!taken) return;
  const m = map(), hid = taken.hid, labels = taken.labels;
  taken.hid = []; taken.labels = undefined;
  if (!hid.length && labels === undefined) return;
  const undo = () => {
    for (const [id, v] of hid) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', v);
    if (labels !== undefined && m.getLayer('station-labels')) m.setFilter('station-labels', labels);
  };
  if (styleReady()) undo(); else m.once('style.load', undo);
}
