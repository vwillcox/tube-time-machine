// Only on the hosted demo (deploy/): the beats behind the usage page (see startBeats), for every visitor; and for
// someone signed in (an admin, say), an account button saying who and until when, with "Sign out", and a notice if
// the session ends while the app is open. main.js loads this only on the page deploy/web.Dockerfile marks
// (data-demo) or when the sign-in service has set its marker cookie, so nothing here runs (or is requested) anywhere else.

const CHECK_MS = 5 * 60 * 1000;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let me = null, button = null, menu = null, ended = null, lastCheck = 0;

export function initDemo() {
  startBeats();
  if (/(?:^|; )tt_demo=1/.test(document.cookie)) initAccount();
}

function initAccount() {
  const actions = document.querySelector('.top-actions');
  if (!actions) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = 'css/demo.css';
  document.head.appendChild(css);

  button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn demo-btn';
  button.id = 'btn-account';
  button.title = 'Your demo login';
  button.setAttribute('aria-label', 'Your demo login');
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="8.2" r="3.9"/><path d="M4.6 20c.9-3.8 3.8-5.6 7.4-5.6s6.5 1.8 7.4 5.6"/></svg>';
  actions.appendChild(button);

  menu = document.createElement('div');
  menu.className = 'demo-menu';
  menu.hidden = true;
  menu.innerHTML = '<p class="demo-who">Demo login</p><p class="demo-until" hidden></p>'
    + '<form method="post" action="auth/logout"><button type="submit" class="btn small">Sign out</button></form>';
  document.getElementById('app').appendChild(menu);

  const form = menu.querySelector('form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    // empty this browser's copies of the demo's files first, without letting that hold up signing out
    Promise.race([forget(), new Promise((r) => setTimeout(r, 1500))]).then(() => form.submit());
  });
  button.addEventListener('click', () => toggle(menu.hidden));
  addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !button.contains(e.target)) toggle(false); }, true);
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || menu.hidden) return;
    e.preventDefault(); e.stopImmediatePropagation(); toggle(false); button.focus();
  }, true);

  check();
  setInterval(() => { if (document.visibilityState === 'visible') check(); }, CHECK_MS);
  // back to a tab left open for a while: find out at once, rather than when something fails to load
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - lastCheck > 30000) check(); });
  // Back after signing out brings the whole app back from the browser's memory without asking the server:
  // ask now, and if the session has gone, load the page afresh, which leads to the sign-in page
  addEventListener('pageshow', async (e) => {
    if (!e.persisted) return;
    try { if ((await fetch('auth/me', { cache: 'no-store', credentials: 'same-origin' })).status === 401) location.reload(); } catch {}
  });
}

// For the usage page (deploy/auth/stats.py): how long the app is in use. While it is in front and has been touched,
// clicked or typed in within the last 10 minutes, it adds up the time and says so every half minute, and once more
// when it goes out of sight. No cookie and nothing saved: the random number that ties one visit's beats together
// lives only in this page's memory. Back after half an hour or more away, it counts as a new visit.
const BEAT_MS = 30000, TICK_MS = 5000, IDLE_MS = 10 * 60000, NEW_VISIT_MS = 30 * 60000;
let visit = '', used = 0, sent = -1, lastTick = 0, lastInput = Date.now(), lastBeat = 0;

function newVisit() {
  visit = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  used = 0; sent = -1;
}

const inUse = () => document.visibilityState === 'visible' && Date.now() - lastInput < IDLE_MS;

/** Add the time since the last tally, if the app was in use all that while. */
function tally(wasInUse) {
  const now = Date.now();
  if (wasInUse) used += Math.min(now - lastTick, TICK_MS * 2);       // a laptop that slept doesn't add its sleep
  lastTick = now;
}

function beat(leaving = false) {
  const seconds = Math.round(used / 1000);
  if (seconds === sent && leaving) return;
  sent = seconds; lastBeat = Date.now();
  const body = new URLSearchParams({ v: visit, a: String(seconds) });
  try {
    if (leaving && navigator.sendBeacon?.('auth/beat', body)) return;
    fetch('auth/beat', { method: 'POST', body, credentials: 'same-origin', keepalive: true }).catch(() => {});
  } catch {}
}

function resume() {
  if (Date.now() - lastBeat > NEW_VISIT_MS) newVisit();
  lastTick = Date.now();
  beat();
}

function startBeats() {
  newVisit();
  lastTick = Date.now();
  beat();
  setInterval(() => {
    const using = inUse();
    tally(using);
    if (using && Date.now() - lastBeat >= BEAT_MS) beat();
  }, TICK_MS);
  const touched = () => {
    const wasIdle = Date.now() - lastInput >= IDLE_MS;
    lastInput = Date.now();
    if (wasIdle && document.visibilityState === 'visible') resume();
  };
  for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(type, touched, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { tally(Date.now() - lastInput < IDLE_MS); beat(true); }
    else { lastInput = Date.now(); resume(); }
  });
  addEventListener('pagehide', () => { tally(inUse()); beat(true); });
}

/** Drop the service worker's copies of the demo's own pictures and data (sw.js), which it would otherwise serve
    without asking the server. Map tiles and libraries from elsewhere stay. */
async function forget() {
  try { for (const k of await caches.keys()) if (/^tt-(static|data)-/.test(k)) await caches.delete(k); } catch {}
}

function toggle(open) {
  menu.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  if (open) {
    menu.style.top = `${Math.round(button.getBoundingClientRect().bottom + 8)}px`;
    check();
  }
}

async function check() {
  lastCheck = Date.now();
  let res;
  try { res = await fetch('auth/me', { cache: 'no-store', credentials: 'same-origin' }); } catch { return; }   // offline: say nothing
  if (res.status === 401) return sessionEnded();
  if (!res.ok) return;
  try { me = await res.json(); } catch { return; }
  if (me.public) freshDay();
  ended?.remove(); ended = null;
  menu.querySelector('.demo-who').innerHTML = `Signed in as <b>${esc(me.user)}</b>`;
  const until = menu.querySelector('.demo-until');
  until.hidden = !me.expires;
  if (me.expires) {
    // `expires` is the last day it works
    const day = new Date(me.expires + 'T00:00:00Z');
    const left = Math.round((day - Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z')) / 86400000);
    const date = day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
    until.textContent = left <= 0 ? 'Your access ends today.' : `Your access runs until ${date}.`;
    button.classList.toggle('is-ending', left <= 2);
  }
}

// A public login (tt-user add NAME --public) is shared by everyone who reads its password, so its visitors get a
// fresh start each day. The first time the app sees one after midnight UK time, it empties this browser's saved
// progress (the tt: keys of js/hub.js: passport, postcards, My Line, recent journeys and the like) and loads
// afresh. Named logins keep theirs.
const DAY_KEY = 'tt-demo-day';
const londonDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());   // 2026-12-13

function wipeProgress() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith('tt:')) keys.push(k); }
  for (const k of keys) localStorage.removeItem(k);
  return keys.length;
}

function freshDay() {
  try {
    const today = londonDay(), last = localStorage.getItem(DAY_KEY);
    if (last === today) return;
    localStorage.setItem(DAY_KEY, today);
    if (last === null || !wipeProgress()) return;    // first time in this browser, or nothing saved: carry on
    // some features save what they hold as the page goes (passport, name game): listening last, wipe that too
    addEventListener('pagehide', wipeProgress);
    document.addEventListener('visibilitychange', () => { if (document.hidden) wipeProgress(); });
    location.reload();
  } catch {}       // storage switched off: nothing was saved anyway
}

function sessionEnded() {
  if (ended) return;
  forget();
  toggle(false);
  ended = document.createElement('div');
  ended.className = 'demo-ended';
  ended.setAttribute('role', 'alert');
  ended.innerHTML = '<span>You’ve been signed out.</span> <button type="button" class="btn small primary">Sign in again</button>';
  // the sign-in page keeps the part after #, so this comes back to the same year and view
  ended.querySelector('button').addEventListener('click', () =>
    location.assign(`auth/login?next=${encodeURIComponent(location.pathname)}${location.hash}`));
  document.getElementById('app').appendChild(ended);
}
