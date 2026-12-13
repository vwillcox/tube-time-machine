// Name the stations: a typing quiz on the map. Name every station on today's network, on one line, on
// the network as it was in any year since 1863, or the lost (closed) stations. Each name pops up on the
// map the moment it's right; per-line bars, hints, an optional clock, personal bests, and the game is
// saved as it goes, so closing the sheet or reloading never loses it.
//
// Kept cheap: everything is worked out once when a game starts (the stations in play, and every spelling
// the matcher accepts, keyed by a normalised form). A keystroke is a Map lookup; the map gets new data
// only when a station is found; while the game is closed nothing of it runs at all.
import { morph } from '../network.js';

const SRC = 'namegame';
const LAYERS = ['ng-dots', 'ng-labels', 'ng-new'];
// the app's own layers that would give names away (station names, hover tips, the search's label,
// ghost-junction tips): hidden while a game is on, and put back as they were after
const HIDE = ['stations', 'ghost-rings', 'ghost-junctions', 'ghost-junction-hl', 'search-pulse', 'search-halo', 'search-ring', 'search-label'];
// old maps laid over London have the names printed on them
const OVERLAYS = ['overlay', 'nls', 'byo'];
const NEVER = ['==', ['get', 'n'], -999];          // a filter nothing passes
const TIMED_MS = 15 * 60 * 1000;
const PENDING_MS = 700;   // a name that's also the start of a longer one (West Ham, West Hampstead) waits this long
const NOTE_MS = 900;      // "Bank isn't on the Victoria line" waits for a pause in the typing
const SAVE_KEY = 'namegame:save', BEST_KEY = 'namegame:best', PREFS_KEY = 'namegame:prefs';
const SCOPES = { tube: ['tube'], all: ['tube', 'dlr', 'overground', 'elizabeth'] };
const YEARS = [1863, 1890, 1900, 1907, 1933, 1950, 1968, 1999];
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12.5" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/>'
  + '<path d="M6.2 10h.6M9.7 10h.6M13.2 10h.6M16.7 10h.6M6.2 13.6h.6M17 13.6h.6M9.2 14.6h5.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

// how the dots and names look on each base map
const LOOK = {
  light: { hollow: 'rgba(255,255,255,0.92)', ring: '#6f7580', edge: '#ffffff', ix: '#1b1d22', ixEdge: '#ffffff', label: '#1b1d22', halo: 'rgba(255,255,255,0.95)', miss: '#d91e2b', missText: '#b3121e' },
  dark: { hollow: 'rgba(24,26,32,0.92)', ring: '#a3aab6', edge: '#ffffff', ix: '#ffffff', ixEdge: '#15171c', label: '#f2f3f5', halo: 'rgba(10,12,16,0.92)', miss: '#ff4855', missText: '#ff7a83' },
  vintage: { hollow: 'rgba(248,241,224,0.95)', ring: '#85745c', edge: '#fbf6ea', ix: '#3a2e21', ixEdge: '#fbf6ea', label: '#3a2e21', halo: 'rgba(245,236,214,0.95)', miss: '#c0262f', missText: '#a51e26' },
};
LOOK.voyager = LOOK.light;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => innerWidth <= 760;
const fmt = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------- matching
// "Bank (DLR)", "Euston (Rail)": the same station on another network, so the same answer
const QUAL = /\s*\((?:rail|dlr(?:\s*\d+)?|met|tube|lu)\)\s*$/i;
const shown = (n) => String(n).replace(QUAL, '').trim();
// words people shorten or spell out; "St" is Saint at the front and Street at the end, so all three are one
const ABBR = {
  saint: 'st', street: 'st', str: 'st', rd: 'road', ave: 'avenue', av: 'avenue', pk: 'park', gdns: 'gardens', gdn: 'gardens',
  sq: 'square', ln: 'lane', gn: 'green', grn: 'green', hth: 'heath', mt: 'mount', gt: 'great', pl: 'place', x: 'cross',
  jct: 'junction', jn: 'junction', jcn: 'junction', junc: 'junction', upr: 'upper', intl: 'international', int: 'international',
  n: 'north', s: 'south', e: 'east', w: 'west', nth: 'north', sth: 'south',
  one: '1', two: '2', three: '3', four: '4', five: '5', v: '5', fifth: '5',
};
// words that don't decide anything: "Harrow-on-the-Hill", "Heathrow Terminal 5", "Bank station"
const DROP = new Set(['and', 'the', 'terminal', 'terminals', 't', 'station', 'stn', 'underground', 'tube', 'dlr', 'rail']);
// the short forms, which may just be the start of the word still being typed ("Leicester Sq…uare")
const SHORT = new Set(['st', ...Object.keys(ABBR).filter((w) => !['saint', 'street', 'one', 'two', 'three', 'four', 'five', 'fifth'].includes(w))]);
/** Might the typing still be mid-word? Its last word is a short form, with nothing typed after it. */
const midWord = (raw) => {
  if (/[^\p{L}\p{N}]$/u.test(raw)) return false;
  const w = raw.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’‘`´]/g, '').toLowerCase().match(/([a-z]+)$/);
  return !!w && SHORT.has(w[1]);
};
// short forms everyone uses
const ALIASES = {
  "King's Cross St. Pancras": ["King's Cross", 'St Pancras'],
  'Heathrow Terminals 2 & 3': ['Heathrow 2', 'Heathrow 3'],
  'Heathrow Terminals 1, 2, 3': ['Heathrow 1', 'Heathrow 2', 'Heathrow 3'],
  'High Street Kensington': ['High Street Ken'],
  'London City Airport': ['City Airport'],
  'Battersea Power Station': ['Battersea'],
};

/** A name boiled down for matching: case, accents, apostrophes, punctuation, spaces, "&"/"and",
 *  "St"/"St."/"Saint"/"Street" and the usual short forms all stop mattering. */
export function canon(s) {
  const t = String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['’‘`´]/g, '').replace(/[&+]/g, ' and ')
    .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
  let out = '';
  for (let w of t.split(/[^a-z0-9]+/)) {
    if (!w) continue;
    w = ABBR[w] || w;
    if (!DROP.has(w)) out += w;
  }
  return out;
}

/** Every way of writing a name that counts: without its network tag, either half of "A (B)" or
 *  "A / B", the start of "A for B", and the short forms. */
function variants(n) {
  const base = shown(n), out = [n, base];
  const p = base.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (p) out.push(p[1], p[2]);
  if (base.includes('/')) out.push(...base.split('/'));
  const f = base.match(/^(.+?)\s+for\s+.+$/i);
  if (f) out.push(f[1]);
  if (ALIASES[base]) out.push(...ALIASES[base]);
  return out;
}

/** Edit distance (with swapped neighbours as one edit), giving up past max. */
function dist(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let pp = null, p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2] + 1);
      c[j] = v;
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    pp = p; p = c;
  }
  return p[b.length];
}

// ---------------------------------------------------------------- state
let hub, app;
let sheet = null;       // the open sheet
let G = null;           // the game in play (or just finished)
let el = {};            // the sheet's live elements
let mapOn = null;       // what the game changed on the map, to put back: { groups, ghosts, hid, labels, offs }
let prefs;
let keyFn = null, vvFn = null;
let shownAt = 0;        // when the sheet's screen last changed
const markers = new Set();
let globalIdx = null;   // every name of every station, for "that's not in this round" notes (built on first use)
const counts = new Map();

export default function setup(h) {
  hub = h; app = h.app;
  hub.css('css/features/namegame.css');
  prefs = { kind: 'today', scope: 'tube', line: 'victoria', year: 1900, timed: false, ...hub.store.get(PREFS_KEY, {}) };
  hub.register({
    id: 'namegame', group: 'play', order: 10, title: 'Name the stations', icon: ICON,
    blurb: () => {
      const s = hub.store.get(SAVE_KEY);
      return s?.total ? `Carry on: ${s.score} of ${s.total} named so far` : 'How many stations can you name from memory?';
    },
    open,
  });
}

// ---------------------------------------------------------------- the games
const net = () => app.net;
const today = () => app.YEAR_MAX;
const yearOf = (cfg) => (cfg.kind === 'year' ? cfg.year : today());
const groupsOf = (cfg) => (cfg.kind === 'line' ? [net().group(cfg.line)] : SCOPES[cfg.scope] || SCOPES.tube);
const lineLabel = (id, y = today()) => { const n = net().lineName(id, y); return n === 'Docklands Light Railway' ? 'DLR' : n.replace(/ \(Overground\)$/, ''); };
const lineShort = (id, y) => lineLabel(id, y).replace(/ line$/, '');
const modeKey = (c) => (c.kind === 'line' ? `line:${c.line}` : c.kind === 'year' ? `year:${c.year}:${c.scope}` : `${c.kind}:${c.scope}`) + (c.timed ? '|15' : '');
const bestKey = modeKey;

function modeTitle(c) {
  if (c.kind === 'line') return lineLabel(c.line);
  if (c.kind === 'year') return c.scope === 'tube' || c.year < 1987 ? `The Underground in ${c.year}` : `The network in ${c.year}`;
  if (c.kind === 'lost') return c.scope === 'tube' ? 'Lost Underground stations' : 'Lost stations';
  return c.scope === 'tube' ? 'The Tube today' : 'The whole network today';
}
/** "212/272 Tube stations" for the share text. */
function sharePhrase(c, n, t) {
  if (c.kind === 'line') return `${n}/${t} ${lineLabel(c.line)} stations`;
  if (c.kind === 'year') return `${n}/${t} ${c.scope === 'tube' || c.year < 1987 ? 'Underground ' : ''}stations open in ${c.year}`;
  if (c.kind === 'lost') return `${n}/${t} lost ${c.scope === 'tube' ? 'Underground ' : ''}stations`;
  return c.scope === 'tube' ? `${n}/${t} Tube stations` : `${n}/${t} Tube, DLR, Overground and Elizabeth line stations`;
}

/** Is station st one of this game's, and on which lines (for its bars)? null if not. */
function placeIn(st, cfg, Y, groups) {
  const N = net();
  if (cfg.kind === 'lost') {
    if (N.stationLines(st, Y, groups).length || !N.stationEverClosed(st, Y, groups)) return null;
    const l = N.stationLastLine(st, Y, groups);
    return { lines: l ? [l] : [], all: l ? [l] : [] };
  }
  const all = N.stationLines(st, Y, groups);
  if (!all.length) return null;
  if (cfg.kind === 'line') return all.includes(cfg.line) ? { lines: [cfg.line], all } : null;
  return { lines: all, all };
}

function countFor(cfg) {
  const k = modeKey({ ...cfg, timed: false });
  if (!counts.has(k)) {
    const Y = yearOf(cfg), groups = new Set(groupsOf(cfg));
    counts.set(k, net().stations.reduce((n, st) => n + (placeIn(st, cfg, Y, groups) ? 1 : 0), 0));
  }
  return counts.get(k);
}

/** Work out a game once: its stations (dots), the answers they group into (one per name: both Edgware
 *  Roads are one answer that lights two dots), and the index of every accepted spelling. */
function buildGame(cfg) {
  const N = net(), Y = yearOf(cfg), groups = new Set(groupsOf(cfg));
  const dots = [], answers = [], byKey = new Map();
  N.stations.forEach((st, i) => {
    const at = placeIn(st, cfg, Y, groups);
    if (!at) return;
    const name = shown(N.stationName(st, Y)), key = canon(name) || st.id;
    let a = byKey.get(key);
    if (a === undefined) { a = answers.length; byKey.set(key, a); answers.push({ name, key, dots: [], lines: [] }); }
    const lead = at.lines[0] || at.all[0];
    const d = { i, a, lines: at.lines, c: lead ? N.color(lead) : '#8a8a8a', x: cfg.kind !== 'line' && cfg.kind !== 'lost' && at.all.length > 1 ? 1 : 0 };
    dots.push(d);
    answers[a].dots.push(d);
    for (const l of at.lines) if (!answers[a].lines.includes(l)) answers[a].lines.push(l);
  });
  // every spelling: p0 the name in the game's year, p1 today's name (in a past year), p2 any other name it's had
  const index = new Map();
  const add = (v, a, p, via) => {
    const k = canon(v);
    if (!k) return;
    let list = index.get(k);
    if (!list) index.set(k, (list = []));
    const e = list.find((x) => x.a === a);
    if (!e) list.push({ a, p, via });
    else if (p < e.p) { e.p = p; e.via = via; }
  };
  answers.forEach((ans, a) => {
    for (const d of ans.dots) {
      const st = N.stations[d.i];
      for (const v of variants(N.stationName(st, Y))) add(v, a, 0, null);
      if (Y !== today()) for (const v of variants(st.n)) add(v, a, 1, { name: shown(st.n) });
      let from = null;
      for (const [until, nm] of st.old || []) {
        for (const v of variants(nm)) add(v, a, 2, { name: shown(nm), from, until });
        from = until;
      }
    }
    ans.lines.sort((p, q) => (N.order[p] ?? 99) - (N.order[q] ?? 99));
  });
  const lineIds = [...new Set(dots.flatMap((d) => d.lines))].sort((p, q) => (N.order[p] ?? 99) - (N.order[q] ?? 99));
  const lineTot = Object.fromEntries(lineIds.map((l) => [l, 0])), lineFound = Object.fromEntries(lineIds.map((l) => [l, 0]));
  for (const d of dots) for (const l of d.lines) lineTot[l]++;
  return {
    cfg, Y, dots, answers, index, keys: [...index.keys()].sort(), lineIds, lineTot, lineFound,
    found: new Uint8Array(answers.length), rank: new Int32Array(answers.length), order: [], nFound: 0, total: dots.length,
    hints: 0, elapsed: 0, t0: null, iv: 0, phase: 'play', last: -1, morph: null, coords: null,
    hint: { line: null, target: null, shown: 0 }, cheered: new Set(),
  };
}

/** What a typed key names: { hit: entries } (unfound answers to accept) or { dup: entries } (all found). */
function resolve(key) {
  const ents = G.index.get(key);
  if (!ents) return null;
  const near = ents.filter((e) => e.p <= 1);
  if (near.length) {
    // the year's own name first; today's name for a station that had another then (Charing Cross in 1930
    // was what's now Embankment, so the second "Charing Cross" means today's)
    for (const p of [0, 1]) { const un = near.filter((e) => e.p === p && !G.found[e.a]); if (un.length) return { hit: un }; }
    return { dup: near };
  }
  // a former name, only when it isn't any station's name in play
  const un = ents.filter((e) => !G.found[e.a]);
  return un.length ? { hit: un } : { dup: ents };
}

/** Could the typing still be heading for the longer name of another unfound station ("West Ham" on its
 *  way to "West Hampstead")? A longer name of the same station doesn't count: "Moorgate" is taken at once,
 *  and a " Street" typed on after it is let go (see trailing()). */
function longer(key, hit = []) {
  const K = G.keys, same = new Set(hit.map((e) => e.a));
  let lo = 0, hi = K.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (K[m] < key) lo = m + 1; else hi = m; }
  for (let i = lo; i < K.length && K[i].startsWith(key); i++) {
    if (K[i] !== key && G.index.get(K[i]).some((e) => e.p <= 1 && !G.found[e.a] && !same.has(e.a))) return true;
  }
  return false;
}
const startsAny = (key) => { const K = G.keys; let lo = 0, hi = K.length; while (lo < hi) { const m = (lo + hi) >> 1; if (K[m] < key) lo = m + 1; else hi = m; } return lo < K.length && K[lo].startsWith(key); };

/** A close spelling (on Enter): one slip in a name of 5+ letters, two in one of 10+, if only one station fits. */
function fuzzy(key, found = false) {
  if (key.length < 5) return null;
  const max = key.length >= 10 ? 2 : 1;
  let best = max + 1, hit = null, tie = false;
  for (const [k, ents] of G.index) {
    const un = ents.filter((e) => e.p <= 1 && !G.found[e.a] !== found);
    if (!un.length) continue;
    const d = dist(key, k, max);
    if (d > max) continue;
    if (d < best) { best = d; hit = un; tie = false; } else if (d === best && hit && hit[0].a !== un[0].a) tie = true;
  }
  return hit && !tie ? hit : null;
}

/** For a name that isn't in this round: a friendly note on why ("Brixton didn't open until 1971"). */
function outside(key) {
  const N = net(), S = N.stations;
  if (!globalIdx) {
    globalIdx = new Map();
    S.forEach((st, i) => {
      for (const nm of [st.n, ...(st.old || []).map((o) => o[1])]) for (const v of variants(nm)) {
        const k = canon(v);
        if (k) { const l = globalIdx.get(k) || []; if (!l.includes(i)) l.push(i); globalIdx.set(k, l); }
      }
    });
  }
  const ids = globalIdx.get(key);
  if (!ids) return null;
  const all = new Set(SCOPES.all), T = today(), c = G.cfg;
  const openOn = (st, y, g) => N.stationLines(st, y, g).length > 0;
  const ivs = (st) => Object.values(st.o).flat();
  const firstOpen = (st) => Math.min(...ivs(st).map((v) => v[0]));
  const closedIn = (st) => Math.max(...ivs(st).map((v) => (v[1] ?? -Infinity)));
  const live = ids.find((i) => openOn(S[i], T, all));
  const i = live ?? ids[0], st = S[i], nm = esc(shown(live !== undefined ? st.n : N.stationName(st, Math.min(closedIn(st) - 1, T))));
  if (c.kind === 'lost') return live !== undefined ? `${nm} is still open! This round is all closed stations.` : null;
  if (c.kind === 'line') return live !== undefined ? `${nm} isn't on the ${esc(lineLabel(c.line))}.` : `${nm} closed in ${closedIn(st)}.`;
  if (c.kind === 'year') {
    const Y = G.Y, inYear = ids.find((j) => openOn(S[j], Y, all));
    if (inYear !== undefined) return `${esc(shown(N.stationName(S[inYear], Y)))} wasn't on the Underground in ${Y}.`;
    const f = Math.min(...ids.map((j) => firstOpen(S[j])));
    if (f > Y) return `${nm} didn't open until ${f}.`;
    return `${nm} had closed by ${Y}.`;
  }
  if (live !== undefined) return c.scope === 'tube' ? `${nm} isn't on the Underground. The whole network is a round of its own!` : null;
  return `${nm} closed in ${closedIn(st)}. There's a round for lost stations too!`;
}

// ---------------------------------------------------------------- the sheet
function open() {
  if (app.state.mode === 'archive') app.setMode('map');   // sheets aren't shown over the archive
  if (sheet) { el.input?.focus(); return; }
  // before the sheet's own Esc handler, so Esc can pause a game instead of closing it
  keyFn = onKey;
  addEventListener('keydown', keyFn, true);
  sheet = hub.sheet({ id: 'namegame', title: 'Name the stations', onClose });
  sheet.el.classList.add('ng');
  // one click handler for the sheet's life, whatever is drawn in it
  sheet.el.addEventListener('click', (e) => {
    if (!sheet) return;   // the ✕ has just closed it: the click still bubbles up to here
    // a double tap on Start mustn't land on Pause, nor one on "Another round" start a game
    if (e.target.closest('.hub-sheet-foot') && tooSoon(shownAt)) return;
    if (!G) setupClick(e);
    else if (G.phase === 'done') onResultClick(e);
    else onPlayClick(e);
  });
  watchKeyboard(true);
  drawSetup();
}

function onClose() {
  removeEventListener('keydown', keyFn, true);
  keyFn = null;
  watchKeyboard(false);
  if (G && G.phase !== 'done') {
    stopClock();
    save();
    app.toast('Game saved. Open “Name the stations” again to carry on.', 4500);
  }
  endGame();
  sheet = null; el = {};
}

function onKey(e) {
  if (!sheet) return;
  if (e.key === 'Escape') {
    // over the About box, Esc is the box's: don't pause, and don't let the sheet close underneath it
    if (e.target.closest?.('dialog')) { e.stopImmediatePropagation(); return; }
    if (e.target === el.input && el.input.value) { e.preventDefault(); el.input.value = ''; onInput(); return; }
    if (G?.phase === 'play') { e.preventDefault(); pause(); }
    return;   // otherwise the sheet closes (a game in progress is saved first)
  }
  // a letter typed while the focus is elsewhere (a button just pressed) still goes into the box
  if (G?.phase === 'play' && el.input && document.activeElement !== el.input && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey
    && /[\p{L}\p{N}]/u.test(e.key) && !e.target.closest?.('input, textarea, select, [contenteditable], dialog')) el.input.focus();
}

/** On a phone, keep the box above the on-screen keyboard (and the sheet small while it's up). */
function watchKeyboard(on) {
  const vv = window.visualViewport;
  if (!vv) return;
  if (on && !vvFn) {
    vvFn = () => {
      if (!sheet) return;
      const kb = Math.max(0, document.documentElement.clientHeight - vv.height - vv.offsetTop);
      const up = kb > 120 && phone();
      sheet.el.classList.toggle('ng-kb', up);
      sheet.el.style.setProperty('--ng-kb', `${Math.round(kb)}px`);
      sheet.el.style.setProperty('--ng-vvh', `${Math.round(vv.height)}px`);
    };
    vv.addEventListener('resize', vvFn);
    vv.addEventListener('scroll', vvFn);
    vvFn();
  } else if (!on && vvFn) {
    vv.removeEventListener('resize', vvFn);
    vv.removeEventListener('scroll', vvFn);
    vvFn = null;
  }
}

const foot = (html) => { sheet.foot.innerHTML = html; sheet.foot.hidden = !html; };
const setPhase = (p) => { shownAt = performance.now(); for (const c of ['setup', 'playing', 'paused', 'done']) sheet.el.classList.toggle('ng-' + c, c === p); };
/** Straight after a screen changes, or an "are you sure?", a second tap is the tail of a double tap. */
const tooSoon = (since) => performance.now() - since < 450;

// ---------------------------------------------------------------- start screen
function drawSetup() {
  setPhase('setup');
  const saved = hub.store.get(SAVE_KEY);
  const lines = net().activeLineIds(today(), new Set(SCOPES.all));
  sheet.body.innerHTML = `<div class="ng-setup">
    <p class="ng-intro">Type every station you can remember. The moment a name is right it pops up on the map: no need to press Enter.</p>
    ${saved?.total ? `<div class="ng-resume">
      <div><b>Unfinished game</b><span>${esc(modeTitle(saved.cfg))} · ${saved.score} of ${saved.total} · ${fmt(saved.elapsed)}${saved.hints ? ` · ${plural(saved.hints, 'hint')}` : ''}</span></div>
      <button type="button" class="ng-btn primary" data-act="resume">Carry on</button></div>` : ''}
    <h3 class="ng-h">What to name</h3>
    <div class="ng-kinds" role="radiogroup" aria-label="What to name">
      ${[['today', "Today's network"], ['line', 'One line'], ['year', 'Back in time'], ['lost', 'Lost stations']].map(([k, t]) =>
        `<button type="button" role="radio" class="ng-kind" data-kind="${k}"><b>${t}</b><small></small></button>`).join('')}
    </div>
    <div class="ng-opt" data-for="today year lost">
      <span class="ng-lab" id="ng-scope-lab">Which lines</span>
      <div class="ng-seg" role="radiogroup" aria-labelledby="ng-scope-lab">
        <button type="button" role="radio" data-scope="tube">Underground</button>
        <button type="button" role="radio" data-scope="all">Whole network</button>
      </div>
    </div>
    <div class="ng-opt" data-for="line">
      <div class="ng-linegrid" role="radiogroup" aria-label="Line">
        ${lines.map((l) => `<button type="button" role="radio" class="ng-lineopt${dark(net().color(l)) ? ' is-dark' : ''}" data-line="${l}" style="--c:${net().color(l)}">
          <i aria-hidden="true"></i><span>${esc(lineShort(l))}</span><small>${countFor({ kind: 'line', line: l })}</small></button>`).join('')}
      </div>
    </div>
    <div class="ng-opt" data-for="year">
      <div class="ng-years">${YEARS.map((y) => `<button type="button" data-year="${y}">${y}</button>`).join('')}</div>
      <label class="ng-yearpick"><span>Year <output class="ng-yearout"></output></span>
        <input type="range" class="ng-yearrange" min="${app.YEAR_MIN}" max="${today() - 1}" step="1"></label>
      <p class="ng-yearnote-s"></p>
    </div>
    <div class="ng-opt" data-for="today line year lost">
      <span class="ng-lab" id="ng-clock-lab">Clock</span>
      <div class="ng-seg" role="radiogroup" aria-labelledby="ng-clock-lab">
        <button type="button" role="radio" data-timed="0">No clock</button>
        <button type="button" role="radio" data-timed="1">15 minutes</button>
      </div>
    </div>
    <p class="ng-best"></p>
  </div>`;
  foot('<button type="button" class="ng-btn primary ng-go" data-act="start">Start</button>');
  sheet.body.scrollTop = 0;
  const range = sheet.body.querySelector('.ng-yearrange');
  range.addEventListener('input', () => { prefs.year = +range.value; refreshSetup(); });
  range.addEventListener('change', () => hub.store.set(PREFS_KEY, prefs));
  refreshSetup();
}

function setupClick(e) {
  const b = e.target.closest('button');
  if (!b || !sheet.el.classList.contains('ng-setup')) return;
  if (b.dataset.act === 'start') {
    // starting over loses the unfinished game: ask first
    if (hub.store.get(SAVE_KEY)?.total && b.dataset.sure !== '1') {
      b.dataset.sure = '1';
      b._at = performance.now();
      b.textContent = 'Start anyway? Your unfinished game will go';
      clearTimeout(b._t);
      b._t = setTimeout(() => { b.dataset.sure = ''; refreshSetup(); }, 4000);
      return;
    }
    if (b.dataset.sure === '1' && tooSoon(b._at)) return;
    startGame(cfgFromPrefs());
    return;
  }
  if (b.dataset.act === 'resume') { const s = hub.store.get(SAVE_KEY); if (s?.cfg) startGame(s.cfg, s); return; }
  if (b.dataset.kind) prefs.kind = b.dataset.kind;
  else if (b.dataset.scope) prefs.scope = b.dataset.scope;
  else if (b.dataset.line) prefs.line = b.dataset.line;
  else if (b.dataset.year) prefs.year = +b.dataset.year;
  else if (b.dataset.timed) prefs.timed = b.dataset.timed === '1';
  else return;
  hub.store.set(PREFS_KEY, prefs);
  refreshSetup();
}

function cfgFromPrefs() {
  const c = { kind: prefs.kind, timed: !!prefs.timed };
  if (c.kind === 'line') c.line = net().lines[prefs.line] ? prefs.line : 'victoria';
  else c.scope = prefs.scope === 'all' ? 'all' : 'tube';
  if (c.kind === 'year') {
    c.year = Math.max(app.YEAR_MIN, Math.min(today() - 1, Math.round(prefs.year) || 1900));
    if (c.year < 1987) c.scope = 'tube';   // nothing but the Underground before the DLR
  }
  return c;
}

function refreshSetup() {
  const root = sheet?.body.querySelector('.ng-setup');
  if (!root) return;
  const c = cfgFromPrefs();
  const press = (sel, on) => root.querySelectorAll(sel).forEach((b) => b.setAttribute('aria-checked', String(on(b))));
  press('[data-kind]', (b) => b.dataset.kind === c.kind);
  press('[data-scope]', (b) => b.dataset.scope === (c.scope || prefs.scope));
  press('[data-line]', (b) => b.dataset.line === c.line);
  press('[data-year]', (b) => +b.dataset.year === c.year);
  press('[data-timed]', (b) => (b.dataset.timed === '1') === c.timed);
  root.querySelectorAll('.ng-opt').forEach((o) => { o.hidden = !o.dataset.for.split(' ').includes(c.kind) || (c.kind === 'year' && o.querySelector('[data-scope]') && c.year < 1987); });
  const sc = prefs.scope === 'all' ? 'all' : 'tube';
  const small = (k, t) => { root.querySelector(`[data-kind="${k}"] small`).textContent = t; };
  small('today', `${countFor({ kind: 'today', scope: sc })} stations`);
  small('line', `${root.querySelectorAll('[data-line]').length} lines to choose from`);
  small('year', 'Any year since 1863');
  small('lost', `${countFor({ kind: 'lost', scope: sc })} ${sc === 'tube' ? 'gone from the Tube' : 'ghost stations'}`);
  if (c.kind === 'year') {
    const r = root.querySelector('.ng-yearrange');
    if (+r.value !== c.year) r.value = c.year;
    root.querySelector('.ng-yearout').textContent = c.year;
    root.querySelector('.ng-yearnote-s').textContent = `${countFor(c)} stations were open in ${c.year}. The map goes back to then.`;
  }
  const b = hub.store.get(BEST_KEY, {})[bestKey(c)];
  root.querySelector('.ng-best').innerHTML = b ? `Your best: <b>${b.score} / ${b.total}</b> in ${fmt(b.seconds * 1000)}${b.hints ? ` · ${plural(b.hints, 'hint')}` : ''}` : '';
  const go = sheet.foot.querySelector('.ng-go');
  if (go && go.dataset.sure !== '1') go.textContent = `Start: ${countFor(c)} to name${c.timed ? ' in 15 minutes' : ''}`;
}

// ---------------------------------------------------------------- playing
async function startGame(cfg, saved) {
  if (!sheet) return;
  endGame();
  G = buildGame(cfg);
  const g = G;
  if (saved) {
    const byId = new Map(net().stations.map((st, i) => [st.id, i]));
    const dotOf = new Map(G.dots.map((d) => [d.i, d]));
    for (const id of saved.found || []) { const d = dotOf.get(byId.get(id)); if (d && !G.found[d.a]) markFound(d.a); }
    G.hints = saved.hints || 0;
    G.elapsed = saved.elapsed || 0;
  }
  app.stopPlay?.();
  if (app.state.mode !== 'map') await app.setMode('map');
  if (G !== g || !sheet) return;
  activateMap();
  hub.emit('game-started', { id: 'namegame', mode: modeKey(G.cfg) });
  app.setYear(G.Y);
  drawPlay();
  pushData();
  fit();
  startClock();          // a saved game whose time had already run out ends here
  save();
  el.input?.focus({ preventScroll: true });
}

function markFound(a) {
  G.found[a] = 1;
  G.rank[a] = G.order.push(a);
  for (const d of G.answers[a].dots) { G.nFound++; for (const l of d.lines) G.lineFound[l]++; }
}

function drawPlay() {
  setPhase('playing');
  const c = G.cfg, N = net();
  sheet.body.innerHTML = `<div class="ng-play">
    <div class="ng-entry">
      <div class="ng-top"><span class="ng-what">${esc(modeTitle(c))}</span><span class="ng-clock" role="timer" aria-label="Time"></span></div>
      <input class="ng-input" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"
        aria-label="Type a station name" placeholder="Type a station name…">
      <p class="ng-fb" role="status" aria-live="polite"></p>
    </div>
    <div class="ng-total">
      <div class="ng-count"><b class="ng-n">0</b><span>/ ${G.total}</span><em class="ng-pct"></em><span class="ng-hintcount" hidden></span></div>
      <div class="ng-bar" aria-hidden="true"><i></i></div>
    </div>
    <p class="ng-yearnote" hidden><span></span> <button type="button" class="ng-link" data-act="year">Back to ${G.Y}</button></p>
    <div class="ng-hintbox" hidden>
      <p class="ng-hintfor"></p>
      <p class="ng-pattern" aria-live="polite"></p>
      <div class="ng-row"><button type="button" class="ng-btn" data-act="letter">Next letter</button><button type="button" class="ng-btn" data-act="flash">Show me where</button></div>
      <small class="ng-fine">Hints are noted on your score.</small>
    </div>
    ${G.lineIds.length > 1 ? `<p class="ng-lineshead">By line <small>tap one for a hint</small></p><ul class="ng-lines">${G.lineIds.map((l) => `<li><button type="button" class="ng-line${dark(N.color(l)) ? ' is-dark' : ''}" data-line="${l}" aria-pressed="false" style="--c:${N.color(l)}">
      <span class="ng-ln"><i aria-hidden="true"></i>${esc(lineShort(l, G.Y))}</span><span class="ng-lc"></span><span class="ng-lb" aria-hidden="true"><i></i></span></button></li>`).join('')}</ul>` : ''}
    <div class="ng-pause" hidden>
      <p class="ng-pause-t">Paused</p>
      <p class="ng-pause-s">The clock has stopped. Your game is saved.</p>
      <div class="ng-col">
        <button type="button" class="ng-btn primary" data-act="resume">Carry on</button>
        <button type="button" class="ng-btn" data-act="close">Save and close</button>
        <button type="button" class="ng-btn ng-warn" data-act="giveup">Give up and see the answers</button>
      </div>
      <p class="ng-fine">Esc again saves and closes.</p>
    </div>
  </div>`;
  foot(`<div class="ng-actions">
    <button type="button" class="ng-btn" data-act="hint" aria-expanded="false">Hint</button>
    <button type="button" class="ng-btn" data-act="fit" title="Zoom the map to fit every station in this round">Fit map</button>
    <button type="button" class="ng-btn" data-act="pause" title="Pause (Esc)">Pause</button>
    <button type="button" class="ng-btn ng-warn" data-act="giveup">Give up</button></div>`);
  sheet.body.scrollTop = 0;   // or a setup screen scrolled down to Start leaves the score out of sight
  const $ = (s) => sheet.el.querySelector(s);
  el = { input: $('.ng-input'), fb: $('.ng-fb'), clock: $('.ng-clock'), n: $('.ng-n'), pct: $('.ng-pct'), bar: $('.ng-bar i'), hc: $('.ng-hintcount'),
    yearNote: $('.ng-yearnote'), hintBox: $('.ng-hintbox'), hintFor: $('.ng-hintfor'), pattern: $('.ng-pattern'), pause: $('.ng-pause'),
    rows: new Map([...sheet.el.querySelectorAll('.ng-line')].map((b) => [b.dataset.line, { b, ct: b.querySelector('.ng-lc'), fill: b.querySelector('.ng-lb i') }])) };
  el.input.addEventListener('input', onInput);
  el.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); onEnter(); } });
  updateScore(); updateLines(G.lineIds); updateHintUI(); onRender({ state: app.state });
}

function onPlayClick(e) {
  if (!G || G.phase === 'done' || !el.input) return;
  const row = e.target.closest('.ng-line');
  if (row) {
    G.hint.line = G.hint.line === row.dataset.line ? null : row.dataset.line;
    if (G.hint.target != null && G.hint.line && !G.answers[G.hint.target].lines.includes(G.hint.line)) G.hint = { ...G.hint, target: null, shown: 0 };
    el.hintBox.hidden = false;
    updateHintUI();
    if (!phone()) el.input.focus({ preventScroll: true });
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'hint') { el.hintBox.hidden = !el.hintBox.hidden; updateHintUI(); if (!el.hintBox.hidden) el.hintBox.scrollIntoView({ block: 'nearest' }); }
  else if (act === 'letter' || act === 'flash') hint(act);
  else if (act === 'fit') fit();
  else if (act === 'pause') pause();
  else if (act === 'resume') resume();
  else if (act === 'close') sheet.close();
  else if (act === 'year') app.setYear(G.Y);
  else if (act === 'giveup') {
    // from the pause panel it's already a considered choice; from the bar, ask once
    if (!b.closest('.ng-pause') && b.dataset.sure !== '1') {
      b.dataset.sure = '1'; b._at = performance.now(); b.textContent = 'Sure? Show answers';
      clearTimeout(b._t); b._t = setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Give up'; }, 3500);
      return;
    }
    if (!b.closest('.ng-pause') && tooSoon(b._at)) return;
    finish('gaveup');
    return;
  }
  if (G?.phase === 'play' && !phone() && act !== 'hint') el.input?.focus({ preventScroll: true });
}

function onInput() {
  if (!G || G.phase !== 'play') return;
  clearTimeout(G.pend); clearTimeout(G.noteT);
  const raw = el.input.value, key = canon(raw);
  if (!key) { if (!raw) el.input.classList.remove('is-dup'); return; }
  const r = resolve(key);
  el.input.classList.toggle('is-dup', !!r?.dup);
  if (r?.hit) {
    // "West Ham" might be on its way to "West Hampstead", "Baker St" to "Baker Street": give it a
    // moment (Enter, or a space or full stop after the short form, takes it at once)
    if (longer(key, r.hit) || midWord(raw)) G.pend = setTimeout(() => { if (canon(el.input.value) === key) accept(r.hit); }, PENDING_MS);
    else accept(r.hit);
    return;
  }
  if (r?.dup) {
    say(`Already found: <b>${esc(G.answers[r.dup[0].a].name)}</b>`, 'dup');
    if (!longer(key)) G.pend = setTimeout(() => { if (canon(el.input.value) === key) clearBox(); }, 650);
    return;
  }
  // the rest of a name just taken, typed on ("Westminster" was taken; " Bridge" follows): let it go quietly
  if (trailing(raw)) { G.pend = setTimeout(() => { if (el.input.value === raw) clearBox(); }, PENDING_MS); return; }
  if (!startsAny(key)) G.noteT = setTimeout(() => { if (canon(el.input.value) !== key) return; const n = outside(key); if (n) say(n, 'info'); }, NOTE_MS);
}

function onEnter() {
  if (!G || G.phase !== 'play') return;
  clearTimeout(G.pend); clearTimeout(G.noteT);
  const key = canon(el.input.value);
  if (!key) return;
  const r = resolve(key);
  if (r?.hit) return accept(r.hit);
  if (r?.dup || trailing(el.input.value)) return clearBox();
  const f = fuzzy(key);
  if (f) return accept(f, 'close');
  const d = fuzzy(key, true);
  if (d) { say(`Already found: <b>${esc(G.answers[d[0].a].name)}</b>`, 'dup'); return clearBox(); }
  say(outside(key) || 'Not one we know. Check the spelling?', 'bad');
  shake();
}

const clearBox = () => { el.input.value = ''; el.input.classList.remove('is-dup'); };
/** Text that starts with a space just after a name was taken is the end of that name, not a new one. */
const trailing = (raw) => /^\s/.test(raw) && performance.now() - (G.acceptT || 0) < 3000;
function say(html, kind) { el.fb.innerHTML = html; el.fb.dataset.kind = kind; }
function shake() { if (!still()) el.input.animate?.([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: 220 }); }

/** The names in entries are right: light them up. */
function accept(entries, how) {
  const fresh = [...new Set(entries.map((e) => e.a))].filter((a) => !G.found[a]);
  if (!fresh.length) return;
  const before = G.nFound / G.total, touched = new Set();
  for (const a of fresh) { markFound(a); G.answers[a].lines.forEach((l) => touched.add(l)); }
  const a = fresh[fresh.length - 1], ans = G.answers[a], e = entries.find((x) => x.a === a);
  G.last = a;
  G.acceptT = performance.now();
  clearBox();
  pushData();
  for (const k of fresh) pop(k);
  // what to say: the name, its lines, and a note (an old name, a close spelling, or a fact)
  const n = ans.dots.length > 1 ? ` <span class="ng-x">×${ans.dots.length}</span>` : '';
  say(`<span class="ng-tick" aria-hidden="true">✓</span> <b>${esc(ans.name)}</b>${n} ${chips(ans.lines)}<small>${esc(noteFor(a, e, how))}</small>`, 'ok');
  // cheers: a line finished, a milestone passed
  const cheers = [];
  for (const l of touched) {
    if (G.lineFound[l] < G.lineTot[l] || G.lineIds.length < 2 || G.cheered.has(l)) continue;
    G.cheered.add(l);
    cheers.push(`Every ${G.cfg.kind === 'lost' ? 'lost ' : ''}${lineLabel(l, G.Y)} station!`);
  }
  const after = G.nFound / G.total;
  for (const [t, msg] of [[0.25, 'A quarter of the way!'], [0.5, 'Halfway there!'], [0.75, 'Three quarters done!'], [0.9, 'Ninety per cent. Nearly there!']]) if (before < t && after >= t && after < 1) cheers.push(msg);
  if (cheers.length) el.fb.insertAdjacentHTML('beforeend', `<span class="ng-cheer">${esc(cheers.join(' '))}</span>`);
  updateScore(true);
  updateLines([...touched]);
  if (G.hint.target != null && G.found[G.hint.target]) { G.hint.target = null; G.hint.shown = 0; updateHintUI(); }
  saveSoon();
  if (G.nFound >= G.total) finish('complete');
}

function noteFor(a, e, how) {
  const N = net(), ans = G.answers[a], Y = G.Y, T = today();
  if (how === 'close') return 'Close enough!';
  if (e?.p === 1) return `In ${Y} it was called ${ans.name}.`;
  if (e?.p === 2) {
    const v = e.via;
    if (Y === T) return `${v.name} was its name until ${v.until}.`;
    if (v.until <= Y) return `${v.name} was its name until ${v.until}; by ${Y} it was ${ans.name}.`;
    return `It was ${ans.name} in ${Y}; ${v.name} came later.`;
  }
  const st = N.stations[ans.dots[0].i];
  if (Y !== T && shown(st.n) !== ans.name) return `Now called ${shown(st.n)}.`;
  const ivs = ans.dots.flatMap((d) => Object.values(N.stations[d.i].o).flat());
  if (G.cfg.kind === 'lost') { const c = Math.max(...ivs.map((v) => v[1] ?? -Infinity)); return Number.isFinite(c) ? `Closed ${c}.` : ''; }
  const o = Math.min(...ivs.map((v) => v[0]));
  return o === Y ? `Opened this year, ${Y}.` : `Opened ${o}.`;
}

function chips(lines) {
  return `<span class="ng-chips">${lines.map((l) => `<i style="--c:${net().color(l)}" title="${esc(lineLabel(l, G.Y))}"${dark(net().color(l)) ? ' class="is-dark"' : ''}></i>`).join('')}</span>`;
}
function dark(c) {
  if (typeof c !== 'string' || c.length !== 7) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 80;
}

function updateScore(bump) {
  el.n.textContent = G.nFound;
  const p = G.nFound / G.total;
  el.pct.textContent = `${Math.floor(p * 100)}%`;
  el.bar.style.width = `${p * 100}%`;
  el.hc.hidden = !G.hints;
  el.hc.textContent = plural(G.hints, 'hint');
  if (bump && !still()) el.n.animate?.([{ transform: 'scale(1.18)' }, { transform: 'none' }], { duration: 240, easing: 'ease-out' });
}

function updateLines(ids) {
  for (const l of ids) {
    const r = el.rows?.get(l);
    if (!r) continue;
    const f = G.lineFound[l], t = G.lineTot[l];
    r.ct.textContent = `${f}/${t}`;
    r.fill.style.width = `${(f / t) * 100}%`;
    r.b.classList.toggle('is-done', f === t);
    r.b.setAttribute('aria-label', `${lineLabel(l, G.Y)}: ${f} of ${t}${G.phase === 'play' ? '. Tap for a hint' : ''}`);
  }
}

// ---------------------------------------------------------------- hints
function hint(kind) {
  if (G.phase !== 'play') return;
  const h = G.hint;
  if (h.target == null || G.found[h.target]) {
    const pool = [];
    G.answers.forEach((ans, a) => { if (!G.found[a] && (!h.line || ans.lines.includes(h.line))) pool.push(a); });
    if (!pool.length) { el.pattern.textContent = h.line ? `You've named every ${lineLabel(h.line, G.Y)} station already.` : 'Nothing left to find!'; return; }
    h.target = pool[Math.floor(Math.random() * pool.length)];
    h.shown = 0;
  }
  const letters = G.answers[h.target].name.replace(/[^\p{L}\p{N}]/gu, '').length;
  if (kind === 'letter') {
    if (h.shown >= letters) return;
    h.shown++;
  } else flash(h.target);
  G.hints++;
  updateScore();
  updateHintUI();
  saveSoon();
}

function updateHintUI() {
  if (!el.hintBox) return;
  const h = G.hint, lineMode = G.lineIds.length <= 1;
  sheet.foot.querySelector('[data-act="hint"]')?.setAttribute('aria-expanded', String(!el.hintBox.hidden));
  for (const [l, r] of el.rows || []) r.b.setAttribute('aria-pressed', String(h.line === l && !el.hintBox.hidden));
  el.hintFor.innerHTML = lineMode ? `A hint on the ${esc(lineLabel(G.lineIds[0] || G.cfg.line, G.Y))}`
    : h.line ? `A hint on the <b>${esc(lineLabel(h.line, G.Y))}</b>` : 'A hint from <b>any line</b>. Tap a line below to choose one.';
  if (h.target == null || G.found[h.target]) { el.pattern.textContent = ''; return; }
  const ans = G.answers[h.target], lines = ans.lines.map((l) => lineShort(l, G.Y));
  let k = 0;
  const pat = [...ans.name].map((ch) => (/[\p{L}\p{N}]/u.test(ch) ? (k++ < h.shown ? ch : '_') : ch === ' ' ? ' ' : ch)).join('');
  el.pattern.innerHTML = `<span class="ng-pat">${esc(pat)}</span><small>${esc(lines.join(', '))}</small>`;
}

// ---------------------------------------------------------------- clock, pause, save
function elapsed() { return G.elapsed + (G.t0 != null ? performance.now() - G.t0 : 0); }
function startClock() {
  if (G.t0 != null) return;
  G.t0 = performance.now();
  clearInterval(G.iv);
  G.iv = setInterval(tick, 500);
  tick();
}
function stopClock() {
  if (!G) return;
  if (G.t0 != null) { G.elapsed += performance.now() - G.t0; G.t0 = null; }
  clearInterval(G.iv); G.iv = 0;
}
function tick() {
  if (!G || !el.clock) return;
  const e = elapsed();
  let t;
  if (G.cfg.timed) {
    const left = TIMED_MS - e;
    t = `${fmt(Math.ceil(left / 1000) * 1000)} left`;
    el.clock.classList.toggle('is-low', left < 60000);
    if (left <= 0) { finish('time'); return; }
  } else t = fmt(e);
  if (el.clock.textContent !== t) el.clock.textContent = t;
}

function pause() {
  if (!G || G.phase !== 'play') return;
  G.phase = 'paused';
  stopClock();
  clearTimeout(G.pend); clearTimeout(G.noteT);
  save();
  setPhase('paused');
  el.input.blur();
  el.input.disabled = true;
  el.pause.hidden = false;
  el.pause.querySelector('[data-act="resume"]').focus({ preventScroll: true });
}
function resume() {
  if (!G || G.phase !== 'paused') return;
  if (app.state.mode !== 'map') app.setMode('map');
  G.phase = 'play';
  setPhase('playing');
  el.pause.hidden = true;
  el.input.disabled = false;
  startClock();
  el.input.focus({ preventScroll: true });
}

function save() {
  if (!G || G.phase === 'done') return;
  clearTimeout(G.saveT);
  const S = net().stations;
  hub.store.set(SAVE_KEY, { v: 1, cfg: G.cfg, found: G.order.map((a) => S[G.answers[a].dots[0].i].id), hints: G.hints,
    elapsed: Math.round(elapsed()), score: G.nFound, total: G.total, at: Date.now() });
}
function saveSoon() { clearTimeout(G.saveT); G.saveT = setTimeout(save, 800); }

// ---------------------------------------------------------------- the end
function finish(reason) {
  if (!G || G.phase === 'done') return;
  stopClock();
  clearTimeout(G.pend); clearTimeout(G.noteT); clearTimeout(G.saveT);
  G.phase = 'done';
  G.reason = reason;
  G.last = -1;
  pushData();
  const seconds = Math.round(Math.min(elapsed(), G.cfg.timed ? TIMED_MS : Infinity) / 1000);
  const rec = { score: G.nFound, total: G.total, seconds, hints: G.hints, date: new Date().toISOString().slice(0, 10) };
  const bests = hub.store.get(BEST_KEY, {}), k = bestKey(G.cfg), old = bests[k];
  const better = !old || rec.score > old.score || (rec.score === old.score && (rec.hints < old.hints || (rec.hints === old.hints && rec.seconds < old.seconds)));
  if (better && rec.score > 0) { bests[k] = rec; hub.store.set(BEST_KEY, bests); }
  G.result = { ...rec, best: better && rec.score > 0 ? null : old, isBest: better && rec.score > 0 && !!old };
  hub.store.set(SAVE_KEY, null);
  hub.emit('game-finished', { id: 'namegame', mode: modeKey(G.cfg), score: G.nFound, total: G.total, seconds, hints: G.hints, reason });
  drawResults();
}

function drawResults() {
  setPhase('done');
  const c = G.cfg, r = G.result, N = net();
  const title = { complete: 'You named them all!', time: "Time's up!", gaveup: "Here's what you missed" }[G.reason] || 'Well played';
  const missed = G.answers.map((ans, a) => ({ ans, a })).filter((x) => !G.found[x.a]).sort((p, q) => p.ans.name.localeCompare(q.ans.name));
  const hintTxt = r.hints ? ` · ${plural(r.hints, 'hint')}` : ' · no hints';
  const timeTxt = c.timed && G.reason === 'time' ? '15 minutes' : fmt(r.seconds * 1000);
  const share = shareText();
  sheet.body.innerHTML = `<div class="ng-result">
    <p class="ng-kicker">${esc(modeTitle(c))}${c.timed ? ' · 15 minutes' : ''}</p>
    <h3 class="ng-rt">${esc(title)}</h3>
    <div class="ng-big"><b>${r.score}</b><span>/ ${r.total}</span></div>
    <p class="ng-sub">${Math.floor((r.score / r.total) * 100)}% · ${timeTxt}${hintTxt}</p>
    ${r.isBest ? '<p class="ng-pb is-new">New personal best!</p>' : r.best ? `<p class="ng-pb">Your best: ${r.best.score} / ${r.best.total} in ${fmt(r.best.seconds * 1000)}${r.best.hints ? ` · ${plural(r.best.hints, 'hint')}` : ''}</p>` : '<p class="ng-pb">Your first go at this one. Now it\'s the score to beat.</p>'}
    ${G.lineIds.length > 1 ? `<ul class="ng-lines is-static">${G.lineIds.map((l) => `<li><div class="ng-line${G.lineFound[l] === G.lineTot[l] ? ' is-done' : ''}${dark(N.color(l)) ? ' is-dark' : ''}" style="--c:${N.color(l)}">
      <span class="ng-ln"><i aria-hidden="true"></i>${esc(lineShort(l, G.Y))}</span><span class="ng-lc">${G.lineFound[l]}/${G.lineTot[l]}</span><span class="ng-lb" aria-hidden="true"><i style="width:${(G.lineFound[l] / G.lineTot[l]) * 100}%"></i></span></div></li>`).join('')}</ul>` : ''}
    ${missed.length ? `<details class="ng-missed" ${missed.length <= 40 ? 'open' : ''}><summary>Missed: ${missed.length} name${missed.length === 1 ? '' : 's'} <small>in red on the map</small></summary>
      <ul>${missed.map(({ ans, a }) => `<li><button type="button" data-goto="${a}">${chips(ans.lines)}<span>${esc(ans.name)}</span></button></li>`).join('')}</ul></details>` : ''}
    <div class="ng-share">
      <p class="ng-sharetext">${esc(share)}</p>
      <div class="ng-row"><button type="button" class="ng-btn" data-act="copy">Copy</button>${navigator.share ? '<button type="button" class="ng-btn" data-act="share">Share…</button>' : ''}</div>
    </div>
  </div>`;
  foot(`<div class="ng-actions"><button type="button" class="ng-btn primary" data-act="again">Play again</button>
    <button type="button" class="ng-btn" data-act="new">Another round</button><button type="button" class="ng-btn" data-act="fit">Fit map</button></div>`);
  el = {};
  sheet.body.scrollTop = 0;
  if (G.reason === 'complete' || r.isBest) confetti();
}

function onResultClick(e) {
  const go = e.target.closest('[data-goto]');
  if (go) { const a = +go.dataset.goto; flyTo(a); flash(a, false); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'again') startGame(G.cfg);
  else if (act === 'new') { endGame(); drawSetup(); }
  else if (act === 'fit') fit();
  else if (act === 'copy') copy(shareText(), b);
  else if (act === 'share') navigator.share?.({ text: shareText() }).catch(() => {});
}

function shareText() {
  const c = G.cfg, r = G.result;
  const time = c.timed && G.reason === 'time' ? '15 minutes' : fmt(r.seconds * 1000);
  const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname) || location.protocol === 'file:';
  return `I named ${sharePhrase(c, r.score, r.total)} in ${time}${r.hints ? ` (with ${plural(r.hints, 'hint')})` : ''} on Tube Time Machine${local ? '' : ` ${location.origin}${location.pathname}`}`;
}

function copy(text, b) {
  const done = (ok) => { b.textContent = ok ? 'Copied!' : 'Select and copy it above'; setTimeout(() => { b.textContent = 'Copy'; }, 2000); };
  const fallback = () => {
    const t = document.createElement('textarea');
    t.value = text; t.style.cssText = 'position:fixed;opacity:0;left:0;top:0';
    document.body.appendChild(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {}
    t.remove(); done(ok);
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => done(true), fallback); else fallback();
}

function confetti() {
  if (still() || !sheet) return;
  const box = document.createElement('div');
  box.className = 'ng-confetti';
  box.setAttribute('aria-hidden', 'true');
  const cols = G.lineIds.length ? G.lineIds.map((l) => net().color(l)) : ['#c8102e'];
  for (let i = 0; i < 36; i++) {
    const p = document.createElement('i');
    p.style.cssText = `--x:${Math.random() * 100}%;--d:${(Math.random() * 0.5).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg;background:${cols[i % cols.length]}`;
    box.appendChild(p);
  }
  sheet.el.appendChild(box);
  setTimeout(() => box.remove(), 2600);
}

/** Leave the game: its clock and timers stop, and the map goes back as it was. */
function endGame() {
  if (G) { stopClock(); clearTimeout(G.pend); clearTimeout(G.noteT); clearTimeout(G.saveT); }
  G = null;
  deactivateMap();
}

// ---------------------------------------------------------------- the map
const map = () => app.map2d.map;
const styleReady = () => !!map().style?._loaded;

/** Line groups and ghosts through the panel's own switches when they're there, so they stay in step. */
function setGroups(want) {
  const s = app.state, on = new Set(want);
  for (const g of SCOPES.all) {
    if (s.groups.has(g) === on.has(g)) continue;
    const cb = document.querySelector(`#group-chips input[data-group="${g}"]`);
    if (cb) { cb.checked = on.has(g); cb.dispatchEvent(new Event('change', { bubbles: true })); }
    if (s.groups.has(g) !== on.has(g)) { if (on.has(g)) s.groups.add(g); else s.groups.delete(g); }
  }
}
function setGhosts(v) {
  const s = app.state;
  if (s.ghosts === v) return;
  const cb = document.getElementById('opt-ghosts');
  if (cb) { cb.checked = v; cb.dispatchEvent(new Event('change', { bubbles: true })); }
  s.ghosts = v;
}

function activateMap() {
  const m = map(), s = app.state;
  if (!mapOn) {
    mapOn = { groups: [...s.groups], ghosts: s.ghosts, year: s.year, gameYear: G.Y, hid: [], labels: undefined, offs: [] };
    // a station picked in the search shows its name: let it go
    document.querySelector('#search-card:not([hidden]) .search-card-close')?.click();
    app.map2d.keepSource(SRC);
    hideApp();
    mapOn.offs.push(hub.on('render', onRender), hub.on('mode', ({ mode }) => { if (mode !== 'map') pause(); }));
    const onStyle = () => { if (G && mapOn) { try { addLayers(); hideApp(); pushData(true); } catch (e) { console.warn('namegame:', e); } } };
    m.on('style.load', onStyle);
    mapOn.offs.push(() => m.off('style.load', onStyle));
    const onVis = () => { if (document.hidden) pause(); };
    const onHide = () => save();
    document.addEventListener('visibilitychange', onVis);
    addEventListener('pagehide', onHide);
    mapOn.offs.push(() => document.removeEventListener('visibilitychange', onVis), () => removeEventListener('pagehide', onHide));
  }
  setGroups(G.cfg.kind === 'line' ? [net().group(G.cfg.line)] : groupsOf(G.cfg));
  if (G.cfg.kind === 'lost') setGhosts(true);
  if (styleReady()) addLayers(); else m.once('style.load', () => { if (G && mapOn) { addLayers(); hideApp(); pushData(true); } });
}

/** Hide what gives names away, remembering how it was (once): the app's names and tips, the base map's
 *  own words (London's place names are so often its station names) and any old map laid over it. */
function hideApp() {
  const m = map();
  if (!styleReady()) return;
  const words = m.getStyle().layers.filter((l) => l.type === 'symbol' && m.getSource(l.source)?.type === 'vector').map((l) => l.id);
  for (const id of [...HIDE, ...OVERLAYS, ...words]) hideLayer(id);
  // the names: by filter, as the app sets their visibility itself on every redraw
  if (m.getLayer('station-labels')) {
    if (mapOn.labels === undefined) mapOn.labels = m.getFilter('station-labels') ?? null;
    m.setFilter('station-labels', NEVER);
  }
}

function hideLayer(id) {
  const m = map();
  if (!m.getLayer(id)) return;
  const was = m.getLayoutProperty(id, 'visibility') || 'visible';
  if (was === 'none') return;
  const h = mapOn.hid.find(([x]) => x === id);
  if (h) h[1] = was; else mapOn.hid.push([id, was]);
  m.setLayoutProperty(id, 'visibility', 'none');
}

function deactivateMap() {
  clearMarkers();
  if (!mapOn) return;
  const m = map(), was = mapOn;
  mapOn = null;
  was.offs.forEach((f) => { try { f(); } catch {} });
  const undo = () => {
    for (const id of LAYERS) if (m.getLayer(id)) m.removeLayer(id);
    if (m.getSource(SRC)) m.removeSource(SRC);
    for (const [id, v] of was.hid) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', v);
    if (was.labels !== undefined && m.getLayer('station-labels')) m.setFilter('station-labels', was.labels);
  };
  if (styleReady()) undo(); else m.once('style.load', undo);
  setGroups(was.groups);
  setGhosts(was.ghosts);
  // the year too, unless the player has since moved it themselves
  if (app.state.year === was.gameYear && was.year !== was.gameYear) app.setYear(was.year); else app.render();
}

function addLayers() {
  const m = map(), L = LOOK[app.map2d.baseStyle] || LOOK.light;
  if (!m.getSource(SRC)) m.addSource(SRC, { type: 'geojson', data: G ? collection() : { type: 'FeatureCollection', features: [] } });
  const before = (...ids) => ids.find((id) => m.getLayer(id));
  const s = ['get', 's'];
  // unfound: a small hollow ring; found: a dot in its line's colour (an interchange's is black, white on Dark); missed: red
  const r = (u, f) => ['case', ['==', s, 0], u, f];
  if (!m.getLayer('ng-dots')) {
    m.addLayer({ id: 'ng-dots', type: 'circle', source: SRC,
      layout: { 'circle-sort-key': ['get', 's'] },
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, r(1.5, 2.3), 11, r(2.6, 4), 14, r(4.6, 7.2), 17, r(7, 11)],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, r(0.8, 1), 13, r(1.4, 1.8), 17, r(2, 2.6)] } }, before('live-sel-ring', 'station-labels'));
  }
  const font = (w) => ['literal', [`Noto Sans ${w}`]];
  if (!m.getLayer('ng-labels')) {
    m.addLayer({ id: 'ng-labels', type: 'symbol', source: SRC, filter: ['all', ['!=', s, 0], ['!=', ['get', 'a'], -1]],
      layout: { 'text-field': ['get', 'n'], 'text-font': font('Regular'),
        'text-size': ['interpolate', ['linear'], ['zoom'], 9, 10, 12, 11.5, 14, 13.5, 17, 16],
        'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
        'text-radial-offset': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 0.95, 17, 1.15],
        'text-justify': 'auto', 'text-padding': 2, 'symbol-sort-key': ['-', 0, ['get', 'k']] },
      paint: { 'text-halo-width': 1.6 } }, before('live-sel-label', 'slice-line'));
  }
  if (!m.getLayer('ng-new')) {
    // the latest find's name: always shown, bold, and the others make way for it
    m.addLayer({ id: 'ng-new', type: 'symbol', source: SRC, filter: ['==', ['get', 'a'], -1],
      layout: { 'text-field': ['get', 'n'], 'text-font': font('Bold'), 'text-allow-overlap': true,
        'text-size': ['interpolate', ['linear'], ['zoom'], 9, 12.5, 14, 15, 17, 17],
        'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
        'text-radial-offset': ['interpolate', ['linear'], ['zoom'], 9, 0.75, 14, 1.05, 17, 1.25], 'text-justify': 'auto' },
      paint: { 'text-halo-width': 2 } }, before('live-sel-label', 'slice-line'));
  }
  const x = ['==', ['get', 'x'], 1];
  m.setPaintProperty('ng-dots', 'circle-color', ['case', ['==', s, 0], L.hollow, ['==', s, 2], L.miss, x, L.ix, ['get', 'c']]);
  m.setPaintProperty('ng-dots', 'circle-stroke-color', ['case', ['==', s, 0], L.ring, ['all', ['==', s, 1], x], L.ixEdge, L.edge]);
  m.setPaintProperty('ng-labels', 'text-color', ['case', ['==', s, 2], L.missText, L.label]);
  m.setPaintProperty('ng-labels', 'text-halo-color', L.halo);
  m.setPaintProperty('ng-new', 'text-color', L.label);
  m.setPaintProperty('ng-new', 'text-halo-color', L.halo);
}

/** Where the dots go: on the map, squeezed like everything else when the diagram slider is up. */
function coords() {
  const mo = app.state.morph || 0;
  if (G.coords && G.morph === mo) return G.coords;
  G.morph = mo;
  const S = net().stations;
  return (G.coords = G.dots.map((d) => (mo > 0 ? morph(S[d.i].ll[0], S[d.i].ll[1], mo) : S[d.i].ll)));
}

function collection() {
  const xy = coords(), done = G.phase === 'done';
  return { type: 'FeatureCollection', features: G.dots.map((d, j) => ({ type: 'Feature', id: d.i,
    properties: { a: d.a, s: G.found[d.a] ? 1 : done ? 2 : 0, c: d.c, x: d.x, n: G.answers[d.a].name, k: G.rank[d.a] },
    geometry: { type: 'Point', coordinates: xy[j] } })) };
}

/** New data for the map: only when the found set (or the diagram squeeze) changes. */
function pushData() {
  const m = map();
  if (!G || !mapOn || !m.getSource(SRC)) return;
  m.getSource(SRC).setData(collection());
  const a = G.last;
  if (m.getLayer('ng-new')) {
    m.setFilter('ng-new', ['==', ['get', 'a'], a]);
    m.setFilter('ng-labels', ['all', ['!=', ['get', 's'], 0], ['!=', ['get', 'a'], a]]);
  }
}

function onRender({ state }) {
  if (!G) return;
  if ((state.morph || 0) !== G.morph) pushData();
  // a new year can bring a new old map with it (the app adds it just after this): keep it hidden too
  if (state.year !== G.seenYear) { G.seenYear = state.year; setTimeout(() => { if (mapOn && styleReady()) OVERLAYS.forEach(hideLayer); }, 0); }
  if (el.yearNote) {
    const off = state.year !== G.Y;
    el.yearNote.hidden = !off;
    if (off) el.yearNote.firstElementChild.textContent = `The map is showing ${state.year}.`;
  }
}

/** The part of the map not under the sheet, the panel, the top bar or the timeline, as padding. */
function viewPad() {
  const mr = map().getContainer().getBoundingClientRect();
  const pad = { top: 40, bottom: 40, left: 40, right: 40 };
  const box = (s) => { const n = document.querySelector(s); const r = n?.getBoundingClientRect(); return r && r.width && r.height && getComputedStyle(n).display !== 'none' ? r : null; };
  const top = box('.topbar');
  if (top) pad.top = Math.max(pad.top, top.bottom - mr.top + 16);
  const tl = box('#timeline');
  if (tl) pad.bottom = Math.max(pad.bottom, mr.bottom - tl.top + 16);
  const sr = sheet?.el.getBoundingClientRect();
  if (sr?.width) {
    if (phone()) pad.bottom = Math.max(pad.bottom, mr.bottom - sr.top + 14);
    else pad.left = Math.max(pad.left, sr.right - mr.left + 24);
  }
  const panel = document.getElementById('panel');
  if (panel && !panel.classList.contains('collapsed') && !phone()) { const pr = box('#panel'); if (pr) pad.right = Math.max(pad.right, mr.right - pr.left + 24); }
  // never squeeze the view to nothing
  const h = mr.height - pad.top - pad.bottom, w = mr.width - pad.left - pad.right;
  if (h < 90) { const k = Math.max(0, (mr.height - 90) / (pad.top + pad.bottom)); pad.top *= k; pad.bottom *= k; }
  if (w < 90) { const k = Math.max(0, (mr.width - 90) / (pad.left + pad.right)); pad.left *= k; pad.right *= k; }
  return pad;
}

function fit() {
  if (!G || !G.dots.length) return;
  const xy = coords();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of xy) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  map().fitBounds([[x0, y0], [x1, y1]], { padding: viewPad(), maxZoom: 14.5, duration: still() ? 0 : 800 });
}

function flyTo(a) {
  const xy = coords(), j = G.dots.findIndex((d) => d.a === a);
  if (j < 0) return;
  const m = map();
  m.easeTo({ center: xy[j], zoom: Math.max(m.getZoom(), 12.5), padding: viewPad(), duration: still() ? 0 : 700 });
}

/** A quick ring that pops out of each of answer a's dots when it's found. */
function pop(a) {
  if (still() || !window.maplibregl) return;
  const xy = coords();
  G.answers[a].dots.forEach((d) => {
    const n = document.createElement('div');
    n.className = 'ng-pop';
    n.style.setProperty('--c', d.x ? '#1b1d22' : d.c);
    addMarker(n, xy[G.dots.indexOf(d)], 900);
  });
}
/** Answer a's dots pulse a few times (a hint), the map moving to them if they're out of sight. */
function flash(a, move = true) {
  if (!window.maplibregl) return;
  const xy = coords(), m = map(), pad = viewPad(), c = m.getContainer();
  const pts = G.answers[a].dots.map((d) => xy[G.dots.indexOf(d)]);
  const seen = pts.some((p) => { const q = m.project(p); return q.x > pad.left && q.x < c.clientWidth - pad.right && q.y > pad.top && q.y < c.clientHeight - pad.bottom; });
  if (move && !seen) m.easeTo({ center: pts[0], padding: pad, duration: still() ? 0 : 700 });
  for (const p of pts) {
    const n = document.createElement('div');
    n.className = 'ng-flash';
    addMarker(n, p, 3000);
  }
}
function addMarker(node, ll, ms) {
  const mk = new maplibregl.Marker({ element: node }).setLngLat(ll).addTo(map());
  markers.add(mk);
  setTimeout(() => { mk.remove(); markers.delete(mk); }, ms);
}
function clearMarkers() { for (const mk of markers) mk.remove(); markers.clear(); }
