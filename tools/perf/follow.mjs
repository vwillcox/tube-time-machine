// The first follow of a live train in the 3D view, on a fresh page: frame intervals from the click (live.follow, as
// the card's Follow button) to 2 s and 4 s after (the chase camera's swoop in, and its switch to the full-detail model),
// and the warm-up phase before it (the first 5 s after the first trains reach the 3D view). Sample trains only.
//
//   node tools/perf/follow.mjs                                        # victoria, central, district × desktop, phone
//   node tools/perf/follow.mjs --lines central --profiles phone --runs 3
//   node tools/perf/follow.mjs --ab DIR                               # before (files under DIR served in place) vs after
//   node tools/perf/follow.mjs --save NAME                            # results/follow-NAME.json
//
// Columns: frames over 17.7 ms (a missed vsync on the phone), over 34 ms (two or more missed; desktop: over 33 ms),
// over 50 ms, p99 and max (ms), long tasks (> 50 ms). Desktop is uncapped (a frame interval is its cost), the phone
// profile is 60 Hz with CPU ÷4. The app must be served on http://127.0.0.1:8765/. One Chromium at a time.
import { launch } from '../cdp.mjs';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.TT_URL || 'http://127.0.0.1:8765/';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const LINES = String(opt('lines', 'victoria,central,district')).split(',');
const PROFILES = String(opt('profiles', 'desktop,phone')).split(',');
const RUNS = +opt('runs', 1), AB = opt('ab', ''), SAVE = opt('save', ''), WAIT = +opt('wait', 1000);
const PROFILE_OPTS = {
  desktop: { width: 1440, height: 900, scale: 1, gpu: true, uncapped: !opt('capped', false) },   // --capped: 60 Hz, as a real screen
  phone: { width: 390, height: 844, scale: 3, gpu: true, mobile: true, cpuSlowdown: 4 },
};

function overrides(dir) {
  const out = new Map();
  const walk = (d, rel) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name), rel + e.name + '/'); else out.set(rel + e.name, readFileSync(join(d, e.name))); } };
  walk(dir, '');
  return out;
}

const stats = (d) => {
  const s = [...d].sort((a, b) => a - b), q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0;
  return { n: d.length, o17: d.filter((v) => v > 17.7).length, o34: d.filter((v) => v > 34).length, o50: d.filter((v) => v > 50).length, p99: +q(0.99).toFixed(1), max: +(s[s.length - 1] ?? 0).toFixed(1) };
};

async function once(line, profile, variant) {
  const b = await launch({ ...PROFILE_OPTS[profile], quiet: true });
  try {
    const files = variant === 'before' ? overrides(AB) : null;
    b.on('Fetch.requestPaused', (p) => {
      const body = files?.get(new URL(p.request.url).pathname.replace(/^\//, ''));
      if (body) b.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, body: body.toString('base64'), responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }, { name: 'Cache-Control', value: 'no-cache' }] });
      else b.send('Fetch.continueRequest', { requestId: p.requestId });
    });
    await b.send('Fetch.enable', { patterns: [{ urlPattern: BASE + '*', requestStage: 'Request' }] });
    await b.goto(`${BASE}#y=2026&m=depth&live=sample:${line}`);
    await b.ready(300000);
    await b.waitFor('__tt.depth && __tt.depth.ready && __tt.depth.trains3d', 240000);
    // frames, frame intervals and long tasks for `ms` ms, or from a click made by `click` (called once recording runs)
    const rec = (ms, click) => b.eval(`new Promise((res) => {
      const ts = [], lts = []; let t0 = performance.now();
      const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) lts.push([Math.round(e.startTime - t0), Math.round(e.duration)]); });
      try { po.observe({ type: 'longtask' }); } catch {}
      const f = (t) => { ts.push(t); if (performance.now() - t0 < ${ms}) requestAnimationFrame(f); else { po.disconnect(); res({ t0, ts, lts }); } };
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => { t0 = performance.now(); ${click || ''}; requestAnimationFrame(f); }, 0)));
    })`);
    const pre = await rec(5000);
    await b.waitFor('__tt.depth.trains3d.stockOk && __tt.depth.trains3d.poolList.length > 0 && [...__tt.depth.trains3d.trains.values()].some((t) => t.visible && t.model)', 240000);
    await b.sleep(WAIT);
    const model = await b.eval(`(() => { const c = [...__tt.depth.trains3d.trains.values()].filter((t) => t.visible && t.model && t.followable !== false);
      c.sort((a, b) => Math.hypot(a.mid.x, a.mid.z) - Math.hypot(b.mid.x, b.mid.z)); window.__fk = c[0].key; return c[0].model; })()`);
    const r = await rec(4000, '__tt.live.follow(window.__fk)');
    const iv = (x) => [x.ts[0] - x.t0, ...x.ts.slice(1).map((t, i) => t - x.ts[i])].map((v, i) => [x.ts[i] - x.t0, v]);
    const fr = iv(r), win = (lim) => fr.filter(([e]) => e <= lim).map(([, v]) => v);
    const errors = await b.eval('__errors.length');
    return { line, profile, variant, model, click2s: { ...stats(win(2000)), lt: r.lts.filter(([s]) => s < 2000).length }, click4s: { ...stats(win(4000)), lt: r.lts.length },
      warmup: { ...stats(iv(pre).slice(1).map(([, v]) => v)), lt: pre.lts.length }, long: fr.filter(([, v]) => v > 34).map(([e, v]) => [Math.round(e), +v.toFixed(1)]), errors };
  } finally { b.close(); }
}

const all = [];
for (const profile of PROFILES) for (const line of LINES) for (let i = 0; i < RUNS; i++) {
  const order = !AB ? ['after'] : i % 2 ? ['after', 'before'] : ['before', 'after'];
  for (const v of order) {
    try { const r = await once(line, profile, v); all.push(r); console.log(JSON.stringify(r)); }
    catch (e) { console.log(`${profile} ${line} ${v}: FAILED ${e.message}`); }
  }
}
const cell = (s) => `${s.o17} / ${s.o34} / ${s.o50} · p99 ${s.p99} · max ${s.max} · lt ${s.lt}`;
console.log('\n| profile | line (model) | variant | click → 2 s: >17.7 / >34 / >50 ms | click → 4 s | warm-up phase (5 s) |\n|---|---|---|---|---|---|');
for (const r of all) console.log(`| ${r.profile} | ${r.line} (${r.model}) | ${r.variant} | ${cell(r.click2s)} | ${cell(r.click4s)} | ${cell(r.warmup)} |`);
if (SAVE) { mkdirSync(join(HERE, 'results'), { recursive: true }); writeFileSync(join(HERE, 'results', `follow-${SAVE}.json`), JSON.stringify({ date: new Date().toISOString(), ab: AB || null, runs: all }, null, 1)); }
process.exit(0);
