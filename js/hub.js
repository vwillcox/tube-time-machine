// The hub: one shared plug-in point for features (games, journeys, the passport, boards, tours...).
//
// A feature is a module in js/features/ listed in FEATURES below. It exports a default setup function:
//
//   export default function setup(hub) {
//     hub.css('css/features/myfeature.css');
//     hub.register({ id: 'myfeature', group: 'play', title: 'Name the stations', blurb: 'How many can you name?',
//                    icon: '⌨', order: 10, open: () => { const s = hub.sheet({ id: 'myfeature', title: '…' }); … } });
//     hub.on('render', ({ state }) => { … });     // after every redraw (year, groups, mode changes)
//   }
//
// What the hub gives a feature:
//   hub.app      the app: { net, map2d, state, render, setYear(y), setMode(m), toast(msg, ms), selectStation(i, opts),
//                stopPlay(), getDepth(), live, future, ghosts (js/ghosts.js), YEAR_MIN, YEAR_MAX (today), FUTURE_MAX }
//   hub.register(feature)        adds a card to the Explore launcher (groups: 'play', 'explore', 'you')
//        optional feature.badge: () => bool, true while it has something new (a dot on its card and the Explore
//        button); call hub.refreshBadges() when that changes
//   hub.on(type, fn) / emit(type, detail)   app-wide events, as window CustomEvents named 'tt:<type>':
//        'render' {state}  ·  'mode' {mode}  ·  'station' {i}  ·  'station-card' {i, card}  (add buttons to the
//        station card; it is re-rendered often, so add them again each time)  ·  'feature-open' {id}
//        Features may emit their own, e.g. 'game-finished' {id, score}; the passport listens for them.
//   hub.store.get(key, fallback) / set(key, value)   JSON in localStorage, never throws
//   hub.css(href)                loads a stylesheet once
//   hub.sheet({ id, title, wide, onClose })   a standard floating panel (left card on desktop, bottom sheet on
//        phones); returns { el, body, foot, setTitle(t), close() }. One sheet at a time; Esc closes it.
//
// A feature that fails to load or throws in setup is skipped; the rest of the app is unaffected.

const FEATURES = [
  // each line: a module path relative to this file
  './features/namegame.js',
  './features/passport.js',
  './features/journey.js',
  './features/stockgallery.js',
  './features/ghostview.js',
  './features/quiz.js',
  './features/boards.js',
  './features/tours.js',
  './features/stats.js',
  './features/cabride.js',
  './features/stationday.js',
  './features/postcard.js',
  './features/compare.js',
  './features/myline.js',
  './features/timelapse.js',
];

const $ = (s, r = document) => r.querySelector(s);
const features = new Map();
let launcherEl = null, buttonEl = null, current = null;

export const hub = {
  app: null,
  register(f) {
    if (!f || !f.id || features.has(f.id)) return;
    features.set(f.id, { group: 'explore', order: 50, icon: '•', blurb: '', ...f });
    refreshButton();
    if (launcherEl && !launcherEl.hidden) drawLauncher();
  },
  features: () => [...features.values()],
  on(type, fn) {
    const h = (e) => { try { fn(e.detail || {}); } catch (err) { console.error(`[hub] ${type} handler:`, err); } };
    window.addEventListener('tt:' + type, h);
    return () => window.removeEventListener('tt:' + type, h);
  },
  emit(type, detail = {}) { window.dispatchEvent(new CustomEvent('tt:' + type, { detail })); },
  store: {
    get(key, fallback = null) { try { const v = localStorage.getItem('tt:' + key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem('tt:' + key, JSON.stringify(value)); } catch {} },
  },
  css(href) {
    if (document.querySelector(`link[data-hub-css="${href}"]`)) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = href; l.dataset.hubCss = href;
    document.head.appendChild(l);
  },
  sheet({ id, title = '', wide = false, onClose } = {}) {
    current?.close();
    const el = document.createElement('section');
    el.className = 'hub-sheet' + (wide ? ' is-wide' : '');
    el.dataset.feature = id || '';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', title);
    el.innerHTML = '<header class="hub-sheet-head"><h2></h2><button type="button" class="hub-sheet-x" aria-label="Close" title="Close (Esc)">✕</button></header>'
      + '<div class="hub-sheet-body"></div><footer class="hub-sheet-foot" hidden></footer>';
    $('h2', el).textContent = title;
    $('#app').appendChild(el);
    document.getElementById('app').classList.add('hub-open');
    const s = {
      el, body: $('.hub-sheet-body', el), foot: $('.hub-sheet-foot', el),
      setTitle(t) { $('h2', el).textContent = t; el.setAttribute('aria-label', t); },
      close() {
        if (current !== s) return;
        current = null;
        el.remove();
        document.getElementById('app').classList.remove('hub-open');
        removeEventListener('keydown', onKey, true);
        try { onClose?.(); } catch (e) { console.error(e); }
      },
    };
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (launcherEl && !launcherEl.hidden) return;   // the Explore list is on top: Esc closes that first
      if (e.target.closest?.('input, textarea, select') && e.target.value) return;   // Esc clears a field first
      e.preventDefault(); s.close();
    };
    $('.hub-sheet-x', el).addEventListener('click', () => s.close());
    addEventListener('keydown', onKey, true);
    current = s;
    return s;
  },
  closeSheet() { current?.close(); },
  refreshBadges() { refreshButton(); },
  openLauncher,
  closeLauncher,
};

/** Called once by main.js after the app has booted. */
export function initHub(app) {
  hub.app = app;
  hub.css('css/hub.css');
  buttonEl = document.createElement('button');
  buttonEl.className = 'icon-btn hub-btn';
  buttonEl.id = 'btn-explore';
  buttonEl.type = 'button';
  buttonEl.title = 'Explore: games, journeys and more';
  buttonEl.setAttribute('aria-label', 'Explore');
  buttonEl.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 2.5l2.6 6.1 6.6.6-5 4.4 1.5 6.5L12 16.7l-5.7 3.4 1.5-6.5-5-4.4 6.6-.6z" fill="currentColor"/></svg><span class="hub-dot" hidden></span>';
  buttonEl.addEventListener('click', () => (launcherEl && !launcherEl.hidden ? closeLauncher() : openLauncher()));
  const actions = $('.top-actions');
  actions?.insertBefore(buttonEl, actions.firstChild);
  // load the features once the first frame is up, so they never slow the boot
  const go = () => FEATURES.forEach((p) => import(p).then((m) => m.default?.(hub)).catch((e) => console.error(`[hub] feature ${p} failed:`, e)));
  (window.requestIdleCallback || setTimeout)(go, { timeout: 1500 });
}

function seen() { return new Set(hub.store.get('seen-features', [])); }
const badged = (f) => { try { return !!f.badge?.(); } catch { return false; } };
function refreshButton() {
  if (!buttonEl) return;
  const s = seen();
  $('.hub-dot', buttonEl).hidden = ![...features.values()].some((f) => !s.has(f.id) || badged(f));
}

const GROUPS = [['play', 'Play'], ['explore', 'Explore'], ['you', 'Your journey']];
function drawLauncher() {
  const s = seen();
  const all = hub.features().sort((a, b) => a.order - b.order);
  const body = $('.hub-launch-body', launcherEl);
  body.innerHTML = '';
  for (const [g, name] of GROUPS) {
    const list = all.filter((f) => f.group === g);
    if (!list.length) continue;
    const sec = document.createElement('section');
    sec.innerHTML = `<h3>${name}</h3><div class="hub-grid"></div>`;
    for (const f of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hub-card';
      b.innerHTML = '<span class="hub-ico" aria-hidden="true"></span><span class="hub-txt"><b></b><small></small></span>';
      $('.hub-ico', b).innerHTML = f.icon;          // icons are the features' own markup (emoji or inline SVG)
      $('b', b).textContent = f.title;
      $('small', b).textContent = typeof f.blurb === 'function' ? f.blurb() : f.blurb;
      if (!s.has(f.id)) b.insertAdjacentHTML('beforeend', '<span class="hub-new">New</span>');
      else if (badged(f)) b.insertAdjacentHTML('beforeend', '<span class="hub-badge" role="img" aria-label="(something new)"></span>');
      b.addEventListener('click', () => {
        const nowSeen = seen(); nowSeen.add(f.id); hub.store.set('seen-features', [...nowSeen]);
        refreshButton();
        closeLauncher();
        hub.emit('feature-open', { id: f.id });
        try { f.open(); } catch (e) { console.error(`[hub] ${f.id} open:`, e); hub.app?.toast('Sorry, that feature hit a problem.'); }
      });
      $('.hub-grid', sec).appendChild(b);
    }
    body.appendChild(sec);
  }
  if (!all.length) body.innerHTML = '<p class="hub-empty">Games and explorations are on their way.</p>';
}

function openLauncher() {
  if (!launcherEl) {
    launcherEl = document.createElement('div');
    launcherEl.className = 'hub-launch';
    launcherEl.hidden = true;
    launcherEl.innerHTML = '<div class="hub-launch-panel" role="dialog" aria-modal="true" aria-label="Explore"><header><h2>Explore</h2>'
      + '<button type="button" class="hub-sheet-x" aria-label="Close" title="Close (Esc)">✕</button></header><div class="hub-launch-body"></div></div>';
    launcherEl.addEventListener('click', (e) => { if (e.target === launcherEl || e.target.closest('.hub-sheet-x')) closeLauncher(); });
    $('#app').appendChild(launcherEl);
  }
  drawLauncher();
  launcherEl.hidden = false;
  buttonEl?.setAttribute('aria-expanded', 'true');
  addEventListener('keydown', onLaunchKey, true);
  $('.hub-card', launcherEl)?.focus();
}

// while the launcher is up: Esc closes it wherever the focus is, and Tab stays inside it (it covers the app)
function onLaunchKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLauncher(); return; }
  if (e.key !== 'Tab') return;
  const stops = [...launcherEl.querySelectorAll('button')];
  if (!stops.length) return;
  const first = stops[0], last = stops[stops.length - 1], at = document.activeElement;
  if (!launcherEl.contains(at) || at === (e.shiftKey ? first : last)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
}

function closeLauncher() {
  if (!launcherEl || launcherEl.hidden) return;
  launcherEl.hidden = true;
  removeEventListener('keydown', onLaunchKey, true);
  buttonEl?.setAttribute('aria-expanded', 'false');
  buttonEl?.focus();
}
