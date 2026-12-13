// Tube Time Machine benchmark: frame times, long tasks, main-thread time and heap for the 2D app's key
// interactions, on a desktop (real GPU, no vsync) and a phone-like profile (390×844 @3x, touch, CPU ÷4, vsync).
//
//   node tools/perf/bench.mjs                                   # every scenario, both profiles, 3 runs each
//   node tools/perf/bench.mjs --only play,scrub --profiles desktop --runs 5
//   node tools/perf/bench.mjs --save baseline                   # writes tools/perf/results/baseline.json (+ .md)
//   node tools/perf/bench.mjs --compare baseline                # adds before → after columns
//   node tools/perf/bench.mjs --only play --cpuprofile          # also saves a .cpuprofile and prints the top functions
//   node tools/perf/bench.mjs --only play --trace               # also saves a Chrome trace (open in DevTools > Performance)
//
// The app must already be served at http://127.0.0.1:8765/ (tools/serve.py). One Chromium at a time.
// Base-map tiles come from the internet, so boot and fly numbers include network time: compare medians.
import { launch } from '../cdp.mjs';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const RESULTS = join(HERE, 'results');
const BASE = process.env.TT_URL || 'http://127.0.0.1:8765/';

// ------------------------------------------------------------------ options
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); return i < 0 ? def : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const RUNS = +opt('runs', 3);
const ONLY = opt('only', '') ? String(opt('only')).split(',') : null;
const PROFILES = String(opt('profiles', 'desktop,phone')).split(',');
const SAVE = opt('save', '');
const COMPARE = opt('compare', '');
const CPUPROFILE = !!opt('cpuprofile', false);
const TRACE = !!opt('trace', false);
const QUIET = !!opt('quiet', false);
const LABEL = opt('label', '') || '';

const PROFILE_OPTS = {
  desktop: { width: 1440, height: 900, scale: 1, gpu: true, uncapped: true },
  phone: { width: 390, height: 844, scale: 3, gpu: true, mobile: true, cpuSlowdown: 4 },
};

// ------------------------------------------------------------------ in-page recorder
// Frame intervals from requestAnimationFrame (with vsync off they are the true cost of each frame), long tasks
// from a PerformanceObserver, and boot marks: first WebGL draw on the map, the app booted (window.__tt), map idle.
const RECORDER = `
(() => {
  const P = window.__perf = { rec: false, frames: [], lts: [], marks: {} };
  let last = 0;
  const loop = (t) => { if (!P.rec) return; if (last) P.frames.push(t - last); last = t; requestAnimationFrame(loop); };
  P.start = () => { P.frames = []; last = 0; P.rec = true; P.t0 = performance.now(); requestAnimationFrame(loop); return true; };
  P.stop = () => {
    P.rec = false; P.t1 = performance.now();
    const lt = P.lts.filter(([s]) => s >= P.t0 && s <= P.t1).map(([, d]) => d);
    return { frames: P.frames, dur: P.t1 - P.t0, lt };
  };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) P.lts.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true }); } catch {}
  // the first draw call on a WebGL context: the map's first paint
  const gc = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, o) {
    const ctx = gc.call(this, type, o);
    if (ctx && /webgl/.test(type) && !ctx.__perfHooked && !P.marks.firstDraw) {
      ctx.__perfHooked = true;
      for (const fn of ['drawElements', 'drawArrays']) {
        const orig = ctx[fn];
        ctx[fn] = function (...a) { if (!P.marks.firstDraw) P.marks.firstDraw = performance.now(); delete ctx.drawElements; delete ctx.drawArrays; return orig.apply(this, a); };
      }
    }
    return ctx;
  };
  // window.__tt is set once boot() has finished
  let tt;
  Object.defineProperty(window, '__tt', { configurable: true, get: () => tt, set: (v) => {
    tt = v;
    if (!P.marks.appReady) {
      P.marks.appReady = performance.now();
      const m = v?.map2d?.map;
      setTimeout(() => { if (m) { m.once('idle', () => { P.marks.idle = performance.now(); }); m.triggerRepaint(); } }, 0);
    }
  } });
})();
`;

// ------------------------------------------------------------------ helpers
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const median = (a) => { const v = a.filter((x) => Number.isFinite(x)); if (!v.length) return null; const s = [...v].sort((x, y) => x - y); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const log = (...a) => { if (!QUIET) console.error(...a); };

async function metrics(b) {
  const r = await b.send('Performance.getMetrics');
  return Object.fromEntries((r.result?.metrics || []).map((m) => [m.name, m.value]));
}
async function heapMB(b) { const r = await b.send('Runtime.getHeapUsage'); return (r.result?.usedSize || 0) / 1048576; }

/** Run fn between the recorder's start and stop; returns the scenario's numbers. */
async function measure(b, name, fn, ctx) {
  const m0 = await metrics(b);
  let prof = false, traceDone = null;
  if (CPUPROFILE) { await b.send('Profiler.enable'); await b.send('Profiler.setSamplingInterval', { interval: 200 }); await b.send('Profiler.start'); prof = true; }
  if (TRACE) {
    const chunks = [];
    b.on('Tracing.dataCollected', (p) => chunks.push(...p.value));
    traceDone = new Promise((res) => b.on('Tracing.tracingComplete', () => res(chunks)));
    await b.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'v8.execute', 'blink.user_timing', 'gpu', 'disabled-by-default-v8.cpu_profiler', 'latencyInfo'] } });
  }
  await b.eval('__perf.start()');
  const extra = (await fn()) || {};
  const rec = await b.eval('__perf.stop()');
  if (prof) {
    const p = (await b.send('Profiler.stop')).result.profile;
    const f = join(RESULTS, `${ctx.profile}-${name}${LABEL ? '-' + LABEL : ''}.cpuprofile`);
    writeFileSync(f, JSON.stringify(p));
    printTop(p, `${ctx.profile} ${name}`, f);
  }
  if (TRACE) {
    await b.send('Tracing.end');
    const ev = await traceDone;
    const f = join(RESULTS, `${ctx.profile}-${name}${LABEL ? '-' + LABEL : ''}.trace.json`);
    writeFileSync(f, JSON.stringify({ traceEvents: ev }));
    log(`  trace: ${f}`);
  }
  const m1 = await metrics(b);
  const fr = rec.frames;
  const d = (k) => ((m1[k] || 0) - (m0[k] || 0)) * 1000;
  return {
    frames: fr.length,
    fps: r1(fr.length / (rec.dur / 1000)),
    p50: r1(pct(fr, 50)), p95: r1(pct(fr, 95)), p99: r1(pct(fr, 99)), max: r1(fr.length ? Math.max(...fr) : 0),
    // a frame over budget: 1 ms of slack so vsync jitter (16.6-16.8 ms) doesn't count as a miss
    over16: fr.filter((x) => x > 17.7).length,
    over50: fr.filter((x) => x > 50).length,
    longTasks: rec.lt.length,
    tbt: r1(rec.lt.reduce((s, x) => s + Math.max(0, x - 50), 0)),
    scriptMs: r1(d('ScriptDuration')), layoutMs: r1(d('LayoutDuration')), styleMs: r1(d('RecalcStyleDuration')), taskMs: r1(d('TaskDuration')),
    heapMB: r1(await heapMB(b)),
    ...extra,
  };
}

/** Bottom-up self time by function, from a V8 CPU profile. */
function printTop(p, title, file, n = 28) {
  const byId = new Map(p.nodes.map((x) => [x.id, x]));
  const self = new Map();
  const dt = p.timeDeltas; let total = 0;
  for (let i = 0; i < p.samples.length; i++) {
    const node = byId.get(p.samples[i]); const t = (dt[i] || 0) / 1000; total += t;
    const cf = node.callFrame; const k = `${cf.functionName || '(anon)'}  ${cf.url.replace(/^.*\//, '')}:${cf.lineNumber + 1}`;
    self.set(k, (self.get(k) || 0) + t);
  }
  const rows = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
  console.error(`\n  CPU profile ${title} (${file}), total ${total.toFixed(0)} ms; top self time:`);
  for (const [k, t] of rows) console.error(`  ${t.toFixed(1).padStart(8)} ms  ${(100 * t / total).toFixed(1).padStart(5)}%  ${k}`);
}

// --no-follow: switch off "Match the timeline year" (historic overlays following the year), which the panel
// turned on by default after the first baseline, so play and scrub can be compared with it
const NO_FOLLOW = !!opt('no-follow', false);
async function fresh(b, hash = '#y=2026') {
  await b.goto('about:blank');
  await b.goto(BASE + hash);
  await b.ready(180000);
  if (NO_FOLLOW) await b.eval(`(() => { const c = document.getElementById('opt-overlay-follow'); if (c?.checked) { c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); } const s = document.getElementById('sel-overlay'); if (s && s.value) { s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
  await sleep(800);
}
const app = (b, expr) => b.eval(`(async () => { const tt = window.__tt, map = tt.map2d.map, app = tt.hub?.app; ${expr} })()`);
const idle = (b, ms = 20000) => b.eval(`__idle(${ms})`);
const moveEnd = `new Promise((r) => { if (!map.isMoving()) setTimeout(() => r(), 50); map.once('moveend', () => r()); })`;

// ------------------------------------------------------------------ scenarios
const SCENARIOS = {
  /** First navigation in a fresh browser profile (cold caches), then a second one (warm HTTP cache and service worker). */
  async boot(b, ctx) {
    const once = async (label) => {
      await b.goto('about:blank'); await sleep(300);
      const m0 = await metrics(b);
      await b.goto(BASE + '#y=2026');
      await b.waitFor('window.__perf && __perf.marks.idle', 180000);
      const marks = await b.eval('__perf.marks');
      const nav = await b.eval(`(() => { const n = performance.getEntriesByType('navigation')[0]; const rs = performance.getEntriesByType('resource');
        return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, requests: rs.length, kb: Math.round(rs.reduce((s, r) => s + (r.transferSize || 0), 0) / 1024) }; })()`);
      const lt = await b.eval(`__perf.lts.filter(([s]) => s <= __perf.marks.idle).map(([, d]) => d)`);
      const m1 = await metrics(b);
      return {
        [`${label}FirstDraw`]: r1(marks.firstDraw), [`${label}AppReady`]: r1(marks.appReady), [`${label}Idle`]: r1(marks.idle),
        [`${label}Dcl`]: r1(nav.dcl), [`${label}KB`]: nav.kb, [`${label}Requests`]: nav.requests,
        [`${label}LongTasks`]: lt.length, [`${label}Tbt`]: r1(lt.reduce((s, x) => s + Math.max(0, x - 50), 0)),
        [`${label}ScriptMs`]: r1(((m1.ScriptDuration || 0) - (m0.ScriptDuration || 0)) * 1000),
      };
    };
    const cold = await once('cold');
    await sleep(1500);
    const warm = await once('warm');
    return { ...cold, ...warm, heapMB: r1(await heapMB(b)) };
  },

  /** Programmatic flights across London: out to Heathrow, over to Stratford, a pan, a zoom out and back in. */
  async fly(b, ctx) {
    await fresh(b);
    return measure(b, 'fly', async () => {
      await app(b, `
        map.flyTo({ center: [-0.4543, 51.4700], zoom: 13, duration: 3000 }); await ${moveEnd};
        map.flyTo({ center: [-0.0035, 51.5413], zoom: 14, duration: 3000 }); await ${moveEnd};
        map.panBy([500, 250], { duration: 1500 }); await ${moveEnd};
        map.easeTo({ zoom: 9.6, duration: 1500 }); await ${moveEnd};
        map.easeTo({ center: [-0.12, 51.512], zoom: 12.6, duration: 1500 }); await ${moveEnd};`);
    }, ctx);
  },

  /** The signature feature: the years 1863 → 2026, one every 170 ms, through the same state.year += 1; render()
   *  as the play button's loop (without its 1.5 s pauses on milestone years, to keep the run short). */
  async play(b, ctx) {
    await fresh(b, '#y=1863');
    return measure(b, 'play', async () => {
      const t = await app(b, `
        const st = tt.state, t0 = performance.now(); st.year = 1862;
        await new Promise((res) => { const step = () => { st.year += 1; app.render(); if (st.year >= 2026) return res(); setTimeout(step, 170); }; step(); });
        await __frames(3); return performance.now() - t0;`);
      return { wallMs: r1(t) };
    }, ctx);
  },

  /** Dragging the year slider fast: an input event every 8 ms, 1863 → 2050 → 1863. */
  async scrub(b, ctx) {
    await fresh(b);
    return measure(b, 'scrub', async () => {
      await app(b, `
        const r = document.getElementById('rng-year'), ys = [];
        for (let y = 1863; y <= 2050; y++) ys.push(y);
        for (let y = 2049; y >= 1863; y--) ys.push(y);
        await new Promise((res) => { let i = 0; const go = () => { if (i >= ys.length) return res(); r.value = ys[i++]; r.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(go, 8); }; go(); });
        await __frames(4);`);
    }, ctx);
  },

  /** The mouse sweeping over about 60 stations in central London (real mouse events). Desktop only. */
  async hover(b, ctx) {
    if (ctx.profile === 'phone') return null;
    await fresh(b);
    await app(b, `map.jumpTo({ center: [-0.118, 51.513], zoom: 13.4 }); await __idle();`);
    await sleep(500);
    const pts = await app(b, `
      const fs = map.queryRenderedFeatures({ layers: ['stations'] }), seen = new Set(), pts = [];
      const W = map.getCanvas().clientWidth, H = map.getCanvas().clientHeight;
      for (const f of fs) { if (seen.has(f.id)) continue; seen.add(f.id); const p = map.project(f.geometry.coordinates); if (p.x > 60 && p.x < W - 380 && p.y > 120 && p.y < H - 140) pts.push([p.x, p.y]); }
      // nearest-neighbour tour
      const out = []; let cur = pts.shift(); while (cur && out.length < 60) { out.push(cur); let bi = -1, bd = 1e9; pts.forEach((q, i) => { const d = (q[0]-cur[0])**2 + (q[1]-cur[1])**2; if (d < bd) { bd = d; bi = i; } }); cur = bi >= 0 ? pts.splice(bi, 1)[0] : null; }
      return out;`);
    return measure(b, 'hover', async () => {
      let prev = pts[0];
      const t0 = Date.now();
      for (const p of pts) {
        for (let k = 1; k <= 4; k++) {
          await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: prev[0] + ((p[0] - prev[0]) * k) / 4, y: prev[1] + ((p[1] - prev[1]) * k) / 4 });
          await sleep(8);
        }
        prev = p;
      }
      await b.eval('__frames(4)');
      return { stations: pts.length, moves: pts.length * 4, wallMs: Date.now() - t0 };
    }, ctx);
  },

  /** Live trains replaying a recording (never TfL): the Northern line at 4× speed, still, then a pan. */
  async live(b, ctx) {
    await fresh(b, '#live=sample:victoria');
    await app(b, `await tt.live.useSamples('northern', { speed: 4 }); for (let i = 0; i < 80 && !(tt.live.status().trains > 0); i++) await new Promise((r) => setTimeout(r, 100));
      map.jumpTo({ center: [-0.135, 51.53], zoom: 12.3 }); await __idle(8000);`);
    await sleep(1000);
    return measure(b, 'live', async () => {
      const n = await app(b, `await new Promise((r) => setTimeout(r, 6000)); map.panBy([300, -200], { duration: 2000 }); await ${moveEnd}; return tt.live.status().trains;`);
      return { trains: n };
    }, ctx);
  },

  /** Base maps: Colour, Dark, Vintage, Light, each to idle. */
  async base(b, ctx) {
    await fresh(b);
    return measure(b, 'base', async () => {
      const times = await app(b, `
        const out = {};
        for (const s of ['voyager', 'dark', 'vintage', 'light']) {
          const t0 = performance.now();
          document.querySelector('#base-style button[data-style="' + s + '"]').click();
          await new Promise((r) => map.once('style.load', r)); await __idle(20000);
          out[s] = Math.round(performance.now() - t0);
        }
        return out;`);
      return { switchMs: Object.values(times).reduce((s, x) => s + x, 0) / 4, ...Object.fromEntries(Object.entries(times).map(([k, v]) => ['to_' + k, v])) };
    }, ctx);
  },

  /** Historic overlays: four maps in turn, each to idle, then none. */
  async overlay(b, ctx) {
    await fresh(b);
    return measure(b, 'overlay', async () => {
      const ms = await app(b, `
        const sel = document.getElementById('sel-overlay'), out = [];
        for (const id of ['1867-met', '1908-tube', '1926-stingemore', '1946-plan', '']) {
          const t0 = performance.now(); sel.value = id; sel.dispatchEvent(new Event('change', { bubbles: true }));
          await __frames(2); await __idle(20000); out.push(performance.now() - t0);
        }
        return out;`);
      return { switchMs: r1(ms.reduce((s, x) => s + x, 0) / ms.length) };
    }, ctx);
  },

  /** The proposals: 2026 → 2050 a year every 170 ms, back to 2030, then "Show proposed extensions" on and off. */
  async future(b, ctx) {
    await fresh(b);
    return measure(b, 'future', async () => {
      await app(b, `
        const st = tt.state;
        const run = (ys) => new Promise((res) => { let i = 0; const step = () => { if (i >= ys.length) return res(); st.year = ys[i++]; app.render(); setTimeout(step, 170); }; step(); });
        const up = [], down = []; for (let y = 2027; y <= 2050; y++) up.push(y); for (let y = 2049; y >= 2030; y--) down.push(y);
        await run(up); await run(down);
        const cb = document.getElementById('opt-future');
        for (let k = 0; k < 2; k++) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 400)); }
        await __frames(3);`);
    }, ctx);
  },

  /** Search: type three station names and press Enter; each flies the map there. */
  async search(b, ctx) {
    await fresh(b);
    return measure(b, 'search', async () => {
      const t0 = Date.now();
      for (const q of ['Bank', 'Heathrow Terminal 5', 'Walthamstow Central']) {
        await app(b, `const t = document.getElementById('search-toggle'); const i = document.getElementById('search-input');
          if (getComputedStyle(i).visibility === 'hidden' || !i.offsetParent) t?.click(); i.focus(); i.select();`);
        await b.send('Input.insertText', { text: q });
        await sleep(150);
        await b.key('keyDown', 'Enter', 'Enter', { windowsVirtualKeyCode: 13 });
        await b.key('keyUp', 'Enter', 'Enter', { windowsVirtualKeyCode: 13 });
        // (not to idle: the found station's pulsing ring keeps the map drawing)
        await app(b, `await __frames(2); await ${moveEnd};`);
        await sleep(800);
      }
      return { wallMs: Date.now() - t0 };
    }, ctx);
  },

  /** The side panel: shut and open three times (the map resizes each time). */
  async panel(b, ctx) {
    await fresh(b);
    return measure(b, 'panel', async () => {
      await app(b, `for (let k = 0; k < 6; k++) { document.getElementById('btn-panel').click(); await new Promise((r) => setTimeout(r, 900)); }`);
    }, ctx);
  },
};

// ------------------------------------------------------------------ run
// --ab DIR: an A/B comparison under the same machine load. Every run measures twice, alternating which goes
// first: "after" (the files as they are) and "before" (any file found under DIR, e.g. DIR/js/map2d.js, is
// served instead of the project's own, through CDP request interception).
const AB = opt('ab', '');
function overrides(dir) {
  const out = new Map();
  const walk = (d, rel) => { for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(d, e.name), rel + e.name + '/'); else out.set(rel + e.name, readFileSync(join(d, e.name)));
  } };
  walk(dir, '');
  return out;
}
async function runProfile(profile, run, variant = null) {
  const b = await launch({ ...PROFILE_OPTS[profile], init: RECORDER, quiet: true });
  const out = {};
  try {
    if (variant) {
      const files = overrides(variant);
      b.on('Fetch.requestPaused', (p) => {
        const path = new URL(p.request.url).pathname.replace(/^\//, '');
        const body = files.get(path);
        if (body) b.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, body: body.toString('base64'),
          responseHeaders: [{ name: 'Content-Type', value: path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'application/octet-stream' }, { name: 'Cache-Control', value: 'no-cache' }] });
        else b.send('Fetch.continueRequest', { requestId: p.requestId });
      });
      await b.send('Fetch.enable', { patterns: [{ urlPattern: BASE + '*', requestStage: 'Request' }] });
      log(`  (${profile} run ${run + 1}: before, ${files.size} file(s) from ${variant})`);
    } else if (AB) {
      // the same interception, passing everything through, so both sides pay the same small cost
      b.on('Fetch.requestPaused', (p) => b.send('Fetch.continueRequest', { requestId: p.requestId }));
      await b.send('Fetch.enable', { patterns: [{ urlPattern: BASE + '*', requestStage: 'Request' }] });
      log(`  (${profile} run ${run + 1}: after)`);
    }
    await b.send('Performance.enable', { timeDomain: 'timeTicks' });
    for (const [name, fn] of Object.entries(SCENARIOS)) {
      if (ONLY && !ONLY.includes(name)) continue;
      const t0 = Date.now();
      try {
        const r = await fn(b, { profile, run });
        if (r) out[name] = r;
        const errs = await b.eval('window.__errors || []').catch(() => []);
        if (errs.length) { out[name] = { ...(out[name] || {}), pageErrors: errs.length }; log(`  !! ${name}: page errors`, errs.slice(0, 3)); }
        log(`  ${profile} run ${run + 1} ${name}: ${((Date.now() - t0) / 1000).toFixed(1)} s`, r ? JSON.stringify(summary(r)) : '(skipped)');
      } catch (e) {
        log(`  ${profile} run ${run + 1} ${name} FAILED: ${e.message}`);
        out[name] = { failed: String(e.message).slice(0, 200) };
      }
    }
    const exc = b.logs.filter((l) => l.startsWith('[exception]'));
    if (exc.length) log(`  exceptions (${profile} run ${run + 1}):`, exc.slice(0, 5));
  } finally { b.close(); }
  return out;
}
const summary = (r) => Object.fromEntries(['fps', 'p50', 'p95', 'p99', 'max', 'over16', 'over50', 'longTasks', 'scriptMs', 'coldIdle', 'warmIdle', 'switchMs']
  .filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));

function aggregate(runs) {
  const out = {};
  for (const sc of new Set(runs.flatMap((r) => Object.keys(r)))) {
    const rs = runs.map((r) => r[sc]).filter(Boolean);
    const keys = new Set(rs.flatMap((r) => Object.keys(r)));
    out[sc] = {};
    for (const k of keys) {
      const vals = rs.map((r) => r[k]);
      out[sc][k] = typeof vals.find((v) => v != null) === 'number' ? r1(median(vals)) : vals[0];
    }
    out[sc].runs = rs.length;
  }
  return out;
}

const COLS = {
  default: ['fps', 'p50', 'p95', 'p99', 'max', 'over16', 'over50', 'longTasks', 'tbt', 'scriptMs', 'heapMB'],
  boot: ['coldFirstDraw', 'coldAppReady', 'coldIdle', 'warmFirstDraw', 'warmAppReady', 'warmIdle', 'coldTbt', 'warmTbt', 'coldKB', 'heapMB'],
};
function table(res, before) {
  const lines = [];
  for (const [profile, scs] of Object.entries(res)) {
    lines.push(`\n### ${profile}\n`);
    const boot = scs.boot;
    if (boot) {
      lines.push('| boot (ms) | ' + COLS.boot.join(' | ') + ' |', '|---|' + COLS.boot.map(() => '---:').join('|') + '|');
      lines.push('| boot | ' + COLS.boot.map((k) => cell(boot[k], before?.[profile]?.boot?.[k])).join(' | ') + ' |', '');
    }
    lines.push('| scenario | ' + COLS.default.join(' | ') + ' |', '|---|' + COLS.default.map(() => '---:').join('|') + '|');
    for (const [sc, r] of Object.entries(scs)) {
      if (sc === 'boot') continue;
      lines.push(`| ${sc} | ` + COLS.default.map((k) => cell(r[k], before?.[profile]?.[sc]?.[k])).join(' | ') + ' |');
    }
  }
  return lines.join('\n');
}
function cell(v, b) {
  if (v == null) return '';
  if (b == null || b === v) return String(v);
  return `${b} → ${v}`;
}

const t0 = Date.now();
mkdirSync(RESULTS, { recursive: true });
const all = {}, allBefore = {};
for (const profile of PROFILES) {
  const runs = [], runsB = [];
  for (let i = 0; i < RUNS; i++) {
    if (!AB) { runs.push(await runProfile(profile, i)); continue; }
    // alternate which side goes first, so a change in machine load hits both alike
    if (i % 2) { runsB.push(await runProfile(profile, i, AB)); runs.push(await runProfile(profile, i)); }
    else { runs.push(await runProfile(profile, i)); runsB.push(await runProfile(profile, i, AB)); }
  }
  all[profile] = aggregate(runs);
  if (AB) allBefore[profile] = aggregate(runsB);
}
const before = AB ? allBefore : COMPARE ? JSON.parse(readFileSync(existsSync(COMPARE) ? COMPARE : join(RESULTS, COMPARE + '.json'), 'utf8')).results : null;
const doc = { date: new Date().toISOString(), runs: RUNS, label: LABEL, host: { cpus: os.cpus().length, load: os.loadavg().map((x) => +x.toFixed(2)) }, results: all, ...(AB ? { before: allBefore, ab: AB } : {}) };
const md = `Tube Time Machine benchmark, ${doc.date} (median of ${RUNS} run${RUNS > 1 ? 's' : ''}${LABEL ? ', ' + LABEL : ''}; load ${doc.host.load.join(' ')})\n` + table(all, before);
if (SAVE) {
  writeFileSync(join(RESULTS, SAVE + '.json'), JSON.stringify(doc, null, 1));
  writeFileSync(join(RESULTS, SAVE + '.md'), md + '\n');
}
console.log(JSON.stringify(doc));
console.error('\n' + md + `\n\n(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
process.exit(0);
