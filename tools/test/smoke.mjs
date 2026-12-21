// Integration smoke test: boots the app in headless Chromium, visits every view, opens every Explore feature,
// and reports page errors and failed requests. Never starts real TfL polling (only the recorded samples).
//
//   node tools/test/smoke.mjs                       # desktop and phone, against http://127.0.0.1:8765/
//   node tools/test/smoke.mjs --only phone --shots DIR --url http://127.0.0.1:8080/
//
// For the hosted demo (deploy/) add --demo, and --insecure for a self-signed certificate. It then also checks that
// visits are counted for the usage page. The demo doesn't ship the recorded samples, so the live-train step is left
// out. With --login user:password as well, it checks signing in (keeping the #… of the address), the account button,
// and that after signing out the app still opens, without the account button.
// Exit code 1 if anything went wrong. Start the server first: python3 -I tools/serve.py 8765
import { mkdirSync } from 'node:fs';
import { launch } from '../cdp.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : fallback; };
const URL_ = arg('url', 'http://127.0.0.1:8765/');
const SHOTS = arg('shots', null);
const LOGIN = arg('login', null);
const DEMO = Boolean(LOGIN) || process.argv.includes('--demo');
const ONLY = arg('only', null);
const FEATURES = 15;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const PROFILES = {
  desktop: { width: 1440, height: 900, gpu: true },
  phone: { width: 390, height: 844, scale: 2, mobile: true, gpu: true },
};

async function run(name, opts) {
  const problems = [], warnings = new Set();
  const b = await launch({ ...opts, quiet: true });
  await b.send('Network.enable');
  const urls = new Map();
  let tflRequests = 0, beats = 0;
  b.on('Network.requestWillBeSent', (p) => { urls.set(p.requestId, p.request.url); if (p.request.url.includes('api.tfl.gov.uk')) tflRequests++; });
  b.on('Network.responseReceived', (p) => {
    if (p.response.status >= 400) problems.push(`HTTP ${p.response.status} ${p.response.url}`);
    if (p.response.status === 204 && new URL(p.response.url).pathname === '/auth/beat') beats++;
  });
  b.on('Network.loadingFailed', (p) => {
    // a request the page itself gave up on (a tile no longer wanted) isn't a fault
    if (!p.canceled && p.errorText !== 'net::ERR_ABORTED') problems.push(`failed: ${p.errorText} ${urls.get(p.requestId) || ''}`);
  });
  const shot = async (label) => { if (SHOTS) await b.shot(`${SHOTS}/${name}-${label}.jpg`, 80); };
  const step = async (label, fn) => {
    try { await fn(); } catch (e) { problems.push(`${label}: ${String(e.message).slice(0, 300)}`); }
  };
  if (process.argv.includes('--insecure')) await b.send('Security.setIgnoreCertificateErrors', { ignore: true });
  const signIn = async (user, password) => {
    await b.waitFor(`document.querySelector('form input[name=password]')`, 30000);
    await b.eval(`(() => { document.querySelector('input[name=username]').value = ${JSON.stringify(user)};
      document.querySelector('input[name=password]').value = ${JSON.stringify(password)};
      document.querySelector('form button[type=submit]').click(); })()`);
  };
  try {
    if (LOGIN) {
      const [user, ...rest] = LOGIN.split(':');
      await b.goto(URL_ + 'auth/login#y=1908');
      await b.waitFor(`document.querySelector('form input[name=password]')`, 30000);
      await shot('00-signin');
      await signIn(user, rest.join(':'));
      await b.ready(180000);
      await step('sign-in keeps the address', async () => {
        await b.waitFor(`document.querySelector('#year').textContent === '1908'`, 10000);
      });
      await step('account button', async () => {
        await b.waitFor(`document.querySelector('#btn-account')`, 10000);
        await b.eval(`document.querySelector('#btn-account').click()`);
        await b.waitFor(`document.querySelector('.demo-menu:not([hidden]) .demo-who b')?.textContent === ${JSON.stringify(user)}`, 10000);
        await shot('00-account');
        await b.eval(`document.querySelector('#btn-account').click()`);
      });
      await b.goto('about:blank');
    }
    await b.goto(URL_);
    await b.ready(180000);
    await b.sleep(2500);                       // features load in idle time after the first frame
    await shot('01-map');
    await step('features', async () => {
      await b.waitFor(`__tt.hub && __tt.hub.features().length >= ${FEATURES}`, 30000);
    });
    const ids = await b.eval('__tt.hub.features().map((f) => f.id)');
    for (const id of ids) {
      await step('feature ' + id, async () => {
        await b.eval(`__tt.hub.features().find((f) => f.id === ${JSON.stringify(id)}).open()`);
        await b.sleep(1800);
        const open = await b.eval(`!!document.querySelector('.hub-sheet, [role=dialog]:not([hidden]), dialog[open]')`);
        if (!open) problems.push(`feature ${id}: nothing opened`);
        await shot('feature-' + id);
        await b.eval(`(() => { __tt.hub.closeSheet(); __tt.hub.closeLauncher(); })()`);
        for (let i = 0; i < 2; i++) await b.eval(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
        await b.sleep(600);
      });
    }
    // a fresh page, so whatever a feature left behind can't hide a fault in the views
    await b.goto(URL_ + '#y=2026');
    await b.eval('location.reload()').catch(() => {});
    await b.sleep(500);
    await b.ready(180000);
    await step('years', async () => {
      for (const y of [1863, 1908, 1950, 2040, 2026]) {
        await b.eval(`(() => { const r = document.querySelector('#rng-year'); r.value = ${y}; r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        await b.sleep(700);
        const shown = await b.eval(`document.querySelector('#year').textContent`);
        if (String(shown) !== String(y)) problems.push(`year ${y} shows ${shown}`);
      }
    });
    await step('3D', async () => {
      await b.eval(`document.querySelector('.modes [data-mode=depth]').click()`);
      await b.waitFor('__tt.depth', 60000);
      await b.sleep(5000);
      await shot('02-depth');
    });
    await step('archive', async () => {
      await b.eval(`document.querySelector('.modes [data-mode=archive]').click()`);
      await b.sleep(3000);
      await shot('03-archive');
    });
    await step('slice', async () => {
      await b.eval(`document.querySelector('.modes [data-mode=map]').click()`);
      await b.sleep(800);
      await b.eval(`document.querySelector('#slice-presets button').click()`);
      await b.waitFor(`!document.querySelector('#profile').hidden && document.querySelector('#profile-body svg')`, 60000);
      await shot('04-slice');
      await b.eval(`document.querySelector('#btn-profile-close').click()`);
    });
    await step('about', async () => {
      await b.eval(`document.querySelector('#btn-about').click()`);
      await b.waitFor(`document.querySelector('#about[open]')`, 5000);
      // on the demo it tells visitors that visits are counted
      const told = await b.eval(`[...document.querySelectorAll('#about-body h3')].some((h) => h.textContent === 'Visits')`);
      if (told !== DEMO) problems.push(DEMO ? 'about: the note on counting visits is missing' : 'about: the demo’s note on counting visits shows outside the demo');
      await shot('05-about');
      await b.eval(`document.querySelector('#about').close()`);
    });
    if (DEMO && !beats) problems.push('no visit counted for the usage page (POST /auth/beat)');
    if (!DEMO) await step('live sample', async () => {
      await b.eval(`__tt.live.useSamples('victoria', { speed: 4 })`);
      await b.sleep(5000);
      const n = await b.eval(`(() => { const t = __tt.live.trains; return typeof t === 'function' ? t().length : t?.length ?? 0; })()`);
      if (!n) problems.push('live sample: no trains');
      await shot('06-live');
    });
    if (tflRequests) problems.push(`${tflRequests} request(s) to api.tfl.gov.uk (tests must not poll TfL)`);
    for (const e of await b.eval('window.__errors || []')) problems.push('page error: ' + e);
    if (LOGIN) {
      // last, as it ends the session: afterwards the app still opens (it needs no sign-in), without the account button
      await step('sign out', async () => {
        await b.eval(`(() => { document.querySelector('#btn-account').click(); })()`);
        await b.eval(`document.querySelector('.demo-menu button[type=submit]').click()`);
        await b.waitFor(`location.pathname === '/auth/login' && document.querySelector('.msg')?.textContent.includes('signed out')`, 15000);
        await shot('07-signed-out');
        await b.goto(URL_);
        await b.ready(180000);
        await b.sleep(1500);
        if (await b.eval(`Boolean(document.querySelector('#btn-account'))`)) throw new Error('account button still there after signing out');
      });
    }
    for (const l of b.logs) {
      if (l.startsWith('[exception]') || l.startsWith('[console.error]')) problems.push(l);
      else warnings.add(l.slice(0, 200));
    }
    return { name, features: ids.length, problems: [...new Set(problems)], warnings: [...warnings] };
  } catch (e) {
    await shot('99-failed');
    return { name, features: 0, problems: [...new Set([...problems, String(e.message).slice(0, 400), ...b.logs.slice(0, 10)])], warnings: [] };
  } finally {
    b.close();
  }
}

let bad = false;
for (const [name, opts] of Object.entries(PROFILES)) {
  if (ONLY && ONLY !== name) continue;
  const r = await run(name, opts);
  console.log(`\n== ${r.name}: ${r.features} features, ${r.problems.length} problem(s), ${r.warnings.length} warning(s)`);
  for (const p of r.problems) console.log('  ✗ ' + (process.env.SMOKE_FULL ? p.replace(/\n/g, '\n      ') : p.split('\n')[0]));   // SMOKE_FULL=1: the whole message
  for (const w of r.warnings.slice(0, 8)) console.log('  ! ' + w.split('\n')[0]);
  if (r.problems.length) bad = true;
}
process.exit(bad ? 1 : 0);
