// Tube Time Machine 3D depth-view benchmark: frame times, per-frame JS, GPU time (EXT_disjoint_timer_query_webgl2),
// draw calls, triangles, main-thread busy time, long tasks and heap, for the 3D view's key interactions, on a desktop
// (real GPU, no vsync) and a phone-like profile (390×844 @3x, touch, CPU ÷4, vsync).
//
//   node tools/perf/bench3d.mjs                                  # every scenario, both profiles, 3 runs each
//   node tools/perf/bench3d.mjs --only orbit,idle --profiles desktop --runs 1
//   node tools/perf/bench3d.mjs --save baseline                  # writes tools/perf/results/3d-baseline.json (+ .md)
//   node tools/perf/bench3d.mjs --compare baseline               # adds before → after columns
//   node tools/perf/bench3d.mjs --only orbit --cpuprofile DIR    # also saves .cpuprofile files and prints the top functions
//   node tools/perf/bench3d.mjs --shots DIR [--profiles desktop] # screenshots of fixed areas × camera presets (PNG)
//   node tools/perf/bench3d.mjs --diff DIR_A DIR_B               # pixel diff of two --shots folders (no browser)
//   node tools/perf/bench3d.mjs --only live,chase --boxes --save boxes   # live trains as box cars, not stock models (A/B)
//
// Scenarios: open (click → first full frame → interactive), idle, orbit, zoom, pan, hover (desktop), presets,
// exag / ground / tube slider drags, year (a timeline drag), cut (orbit and cut sliders with the ground cut open),
// live (40+ sample trains, never TfL), chase (the chase camera), areas (every area preset, Whole network included),
// reopen (3D opened again after a reload, with a warm cache).
//
// The app must already be served at http://127.0.0.1:8765/ (tools/serve.py). One Chromium at a time.
// Map tiles and terrain come from the internet, so open and area times include network time: compare medians.
import { launch } from '../cdp.mjs';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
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
const CPUPROFILE = opt('cpuprofile', '');
const SHOTS = opt('shots', '');
const QUIET = !!opt('quiet', false);
// --boxes: live trains as plain box cars instead of the stock models (an A/B run on the same machine, same load)
const BOXES = !!opt('boxes', false);
const BOX_INIT = BOXES ? `try { localStorage.setItem('tt-box-trains', '1'); } catch {}` : `try { localStorage.removeItem('tt-box-trains'); } catch {}`;

const PROFILE_OPTS = {
  desktop: { width: 1440, height: 900, scale: 1, gpu: true, uncapped: true },
  phone: { width: 390, height: 844, scale: 3, gpu: true, mobile: true, cpuSlowdown: 4 },
};
const AREA_NAMES = ['Central London', 'Bank & the City', 'Westminster & Waterloo', "King's Cross & Euston", 'Hampstead heights', 'Docklands', 'Whole network'];

// ------------------------------------------------------------------ in-page recorder
// Every requestAnimationFrame callback is timed and grouped by frame; a tick loop (only while recording) gives one
// timestamp per frame even when the app draws nothing. The 3D renderer's render() is wrapped once the view exists:
// CPU time, a GPU timer query, draw calls and triangles per render. Some Depth3D methods are timed too.
const RECORDER = `
(() => {
  const P = window.__p3 = { rec: false, ticks: [], fr: new Map(), renders: [], lts: [], marks: {}, timers: {}, nRenders: 0, curT: -1, gpuOn: true };
  const raf = window.requestAnimationFrame.bind(window);
  P.raf = raf;
  let cur = null, curT = -2;
  window.requestAnimationFrame = function (cb) {
    return raf((t) => {
      P.curT = t;
      const s = performance.now();
      try { return cb(t); } finally {
        if (P.rec) { if (t !== curT) { curT = t; cur = P.fr.get(t); if (!cur) { cur = { js: 0, n: 0 }; P.fr.set(t, cur); } } cur.js += performance.now() - s; cur.n++; }
      }
    });
  };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) P.lts.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true }); } catch {}
  const tick = (t) => { if (!P.rec || !P.ticking) return; P.ticks.push(t); raf(tick); };
  P.start = (o = {}) => {
    P.ticks = []; P.fr = new Map(); P.renders = []; P.timers = {}; P.rec = true; P.ticking = o.ticks !== false; P.t0 = performance.now(); P.n0 = P.nRenders;
    if (P.ticking) raf(tick);
    return true;
  };
  P.stop = () => {
    P.rec = false; P.t1 = performance.now();
    P.poll && P.poll();
    const frames = [];
    for (let i = 1; i < P.ticks.length; i++) { const t = P.ticks[i]; frames.push([t - P.ticks[i - 1], P.fr.get(t)?.js ?? 0]); }
    let rafJs = 0, rafFrames = 0; for (const [t, v] of P.fr) if (t >= P.t0 - 20) { rafJs += v.js; rafFrames++; }
    const lt = P.lts.filter(([s]) => s >= P.t0 && s <= P.t1).map(([, d]) => d);
    const d = window.__tt?.depth;
    return { frames, dur: P.t1 - P.t0, lt, rafJs, rafFrames, renders: P.renders.map((e) => [e.cpu, e.gpu ?? null, e.calls, e.tris]), nRenders: P.nRenders - P.n0,
      timers: P.timers, labels: d ? [...d.labelEl.children].filter((e) => e.style.display !== 'none').length : 0 };
  };
  const time = (obj, name, key = name) => {
    const f = obj && obj[name];
    if (typeof f !== 'function' || f.__p3) return;
    const w = function (...a) {
      const s = performance.now(), r = f.apply(this, a);
      const add = () => { if (!P.rec) return; const T = P.timers[key] || (P.timers[key] = []); T.push(performance.now() - s); };
      if (r && typeof r.then === 'function') r.then(add, add); else add();
      return r;
    };
    w.__p3 = true;
    obj[name] = w;
  };
  P.hook = () => {
    const d = window.__tt?.depth;
    if (!d || d.__p3) return !!d;
    d.__p3 = true;
    const r = d.renderer, gl = r.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const orig = r.render.bind(r), pend = [];
    P.poll = () => {
      while (pend.length) {
        const q = pend[0];
        if (!gl.getQueryParameter(q.q, gl.QUERY_RESULT_AVAILABLE)) break;
        pend.shift();
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) q.e.gpu = gl.getQueryParameter(q.q, gl.QUERY_RESULT) / 1e6;
        gl.deleteQuery(q.q);
      }
    };
    r.render = function (scene, cam) {
      const s = performance.now();
      let q = null;
      if (ext && P.gpuOn) { P.poll(); q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
      orig(scene, cam);
      if (q) gl.endQuery(ext.TIME_ELAPSED_EXT);
      const e = { cpu: performance.now() - s, calls: r.info.render.calls, tris: r.info.render.triangles };
      if (q) pend.push({ q, e });
      P.nRenders++;
      if (P.rec) P.renders.push(e);
      if (d.ready && d.state && P.marks.firstFull == null) P.marks.firstFull = performance.now();
    };
    for (const n of ['update', 'setExaggeration', 'setTubeScale', 'setGroundOpacity', 'setCut', 'setArea', '_labels', '_stations', '_buildGround', '_buildBlock', '_applyCut', '_cutDiscs', 'setTrains']) time(d, n);
    time(d.controls, 'update', 'controls.update');
    return true;
  };
  P.hookTrains = () => { const t = window.__tt?.depth?.trains3d; if (t && !t.__p3) { t.__p3 = true; time(t, 'frame', 'trains.frame'); } return !!t; };
})();
`;

// ------------------------------------------------------------------ stats
const q = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p + 0.5))]; };
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const median = (a) => { const v = a.filter((x) => x != null && Number.isFinite(x)); return v.length ? q(v, 0.5) : null; };

function summarise(raw, perf0, perf1, heap, wall) {
  const dt = raw.frames.map((f) => f[0]), js = raw.frames.map((f) => f[1]);
  const rc = raw.renders.map((r) => r[0]), gpu = raw.renders.map((r) => r[1]).filter((x) => x != null);
  const calls = raw.renders.map((r) => r[2]), tris = raw.renders.map((r) => r[3]);
  const m = (k) => (perf1[k] ?? 0) - (perf0[k] ?? 0);
  const s = {
    frames: dt.length, fps: dt.length ? r1(dt.length / (raw.dur / 1000)) : null,
    p50: r2(q(dt, 0.5)), p95: r2(q(dt, 0.95)), p99: r2(q(dt, 0.99)), max: r1(dt.length ? Math.max(...dt) : null),
    long33: dt.filter((x) => x > 34).length, long50: dt.filter((x) => x > 50).length,
    jsP50: r2(q(js, 0.5)), jsP95: r2(q(js, 0.95)),
    renders: raw.nRenders, rendersPerS: r1(raw.nRenders / (raw.dur / 1000)),
    renderCpuP50: r2(q(rc, 0.5)), renderCpuP95: r2(q(rc, 0.95)),
    gpuP50: r2(q(gpu, 0.5)), gpuP95: r2(q(gpu, 0.95)), gpuMax: r2(gpu.length ? Math.max(...gpu) : null),
    calls: q(calls, 0.5), callsMax: calls.length ? Math.max(...calls) : null, tris: q(tris, 0.5),
    busyPct: r1((m('TaskDuration') / (raw.dur / 1000)) * 100), scriptMs: r1(m('ScriptDuration') * 1000),
    layoutMs: r1(m('LayoutDuration') * 1000), styleMs: r1(m('RecalcStyleDuration') * 1000), layouts: m('LayoutCount'), styles: m('RecalcStyleCount'),
    longTasks: raw.lt.length, longTaskMax: r1(raw.lt.length ? Math.max(...raw.lt) : 0), longTaskSum: r1(raw.lt.reduce((a, b) => a + b, 0)),
    heapMB: r1(heap.end / 1048576), heapMaxMB: r1(heap.max / 1048576), allocMBs: r2(heap.alloc / 1048576 / (wall / 1000)),
    labels: raw.labels, dur: Math.round(raw.dur),
  };
  for (const [k, v] of Object.entries(raw.timers || {})) { s['t.' + k + '.n'] = v.length; s['t.' + k + '.p50'] = r2(q(v, 0.5)); s['t.' + k + '.max'] = r2(Math.max(...v)); }
  return s;
}

// ------------------------------------------------------------------ driver helpers
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function perfMetrics(b) {
  const r = await b.send('Performance.getMetrics');
  return Object.fromEntries((r.result?.metrics || []).map((x) => [x.name, x.value]));
}
function heapPoll(b) {
  let on = true, last = null, alloc = 0, max = 0, end = 0;
  const loop = (async () => {
    while (on) {
      const r = await b.send('Runtime.getHeapUsage');
      const u = r.result?.usedSize ?? 0;
      if (last != null && u > last) alloc += u - last;
      last = u; end = u; max = Math.max(max, u);
      await sleep(50);
    }
  })();
  return { async stop() { on = false; await loop; return { alloc, max, end }; } };
}

/** Run fn while recording; returns the summary (plus fn's own result as .x). */
async function measure(b, fn, { ticks = true, cpu = null } = {}) {
  await b.eval('__p3.hook(), __p3.hookTrains(), true');
  if (cpu) { await b.send('Profiler.enable'); await b.send('Profiler.setSamplingInterval', { interval: 200 }); await b.send('Profiler.start'); }
  const p0 = await perfMetrics(b);
  const hp = heapPoll(b);
  await b.eval(`__p3.start({ ticks: ${ticks} })`);
  const t0 = Date.now();
  const x = await fn();
  const wall = Date.now() - t0;
  await b.eval('__p3.poll && __p3.poll(), true');
  await sleep(60);                                   // let the last GPU queries land
  const raw = await b.eval('__p3.stop()');
  const heap = await hp.stop();
  const p1 = await perfMetrics(b);
  if (cpu) { const r = await b.send('Profiler.stop'); cpu(r.result.profile); }
  const s = summarise(raw, p0, p1, heap, wall);
  if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) s['x.' + k] = v;
  return s;
}

function topFunctions(profile, n = 15) {
  const self = new Map(), byId = new Map(profile.nodes.map((nd) => [nd.id, nd]));
  const dts = profile.timeDeltas; let total = 0;
  profile.samples.forEach((id, i) => {
    const nd = byId.get(id), f = nd.callFrame;
    const k = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`;
    self.set(k, (self.get(k) || 0) + (dts[i] || 0)); total += dts[i] || 0;
  });
  return [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${(v / 1000).toFixed(1).padStart(8)} ms ${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
}

class Input {
  constructor(b, prof) { this.b = b; this.touch = !!PROFILE_OPTS[prof].mobile; const o = PROFILE_OPTS[prof]; this.W = o.width; this.H = o.height; }
  mouse(type, x, y, extra = {}) { return this.b.send('Input.dispatchMouseEvent', { type, x, y, ...extra }); }
  /** Steps along `fn(k)` (k 0→1) for `ms`, one event about every 12 ms. fingers: array of fn for touch. */
  async path(ms, step) {
    const t0 = Date.now();
    for (;;) { const k = Math.min(1, (Date.now() - t0) / ms); await step(k); if (k >= 1) break; await sleep(12); }
  }
  async drag(fns, ms, button = 'left') {
    const pts = (k) => fns.map((f) => f(k));
    if (this.touch) {
      const tp = (k) => pts(k).map(([x, y], i) => ({ x, y, id: i, radiusX: 4, radiusY: 4, force: 1 }));
      await this.b.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(0) });
      await this.path(ms, (k) => this.b.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(k) }));
      await this.b.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      const buttons = button === 'right' ? 2 : 1, [x0, y0] = pts(0)[0];
      await this.mouse('mouseMoved', x0, y0);
      await this.mouse('mousePressed', x0, y0, { button, buttons, clickCount: 1 });
      let last = [x0, y0];
      await this.path(ms, (k) => { last = pts(k)[0]; return this.mouse('mouseMoved', last[0], last[1], { button, buttons }); });
      await this.mouse('mouseReleased', last[0], last[1], { button, buttons: 0, clickCount: 1 });
    }
  }
  // the middle of the 3D view, clear of the top bar, the panel (desktop) and the timeline
  get cx() { return this.touch ? this.W / 2 : 560; }
  get cy() { return this.touch ? 420 : 430; }
  get rx() { return this.touch ? 120 : 300; }
  orbit(ms) { const { cx, cy, rx } = this; return this.drag([(k) => [cx + rx * Math.sin(k * Math.PI * 2), cy + 60 * Math.sin(k * Math.PI * 4)]], ms); }
  pan(ms) {
    const { cx, cy, rx } = this, f = (dx) => (k) => [cx + dx + rx * 0.6 * Math.sin(k * Math.PI * 2), cy + 80 * Math.sin(k * Math.PI * 2)];
    return this.touch ? this.drag([f(-50), f(50)], ms) : this.drag([f(0)], ms, 'right');
  }
  async zoom(ms) {
    const { cx, cy } = this;
    if (this.touch) {           // pinch out then in
      const s = (k) => 40 + 90 * Math.sin(k * Math.PI);
      return this.drag([(k) => [cx - s(k), cy], (k) => [cx + s(k), cy]], ms);
    }
    let n = 0;
    await this.path(ms, (k) => this.mouse('mouseWheel', cx + 80, cy - 40, { deltaX: 0, deltaY: (k < 0.5 ? -1 : 1) * 60, n: n++ }));
  }
  hover(ms) {
    const { cx, cy, rx } = this;
    return this.path(ms, (k) => this.mouse('mouseMoved', cx + rx * Math.sin(k * Math.PI * 6), cy + 160 * Math.sin(k * Math.PI * 2.3)));
  }
}

// ------------------------------------------------------------------ the app
async function boot(b, hash = '#y=2026') {
  await b.send('Performance.enable', { timeDomain: 'timeTicks' });
  await b.goto(BASE + hash);
  await b.ready(300000);
  await b.eval('__p3.hook(), true');
}
const resetView = (b) => b.eval(`(() => { const d = __tt.depth; d.follow(null); if (d.cut.on) { document.querySelector('#opt-cut').checked = false; d.setCut(false, 0, 0); } d.camera('oblique', true); return true; })()`);
async function waitArea(b, timeout = 240000) {
  await b.waitFor('__tt.depth && __tt.depth.ready && __tt.depth.state && !__tt.depth._keepLoad', timeout);
  await b.eval('__frames(3)');
}
async function setArea(b, i) {
  await b.eval(`(__tt.depth.ready = false, document.querySelectorAll('#depth-areas button')[${i}].click(), true)`);
  await waitArea(b);
}
const sliderScript = (sel, values, gap = 33) => `(async () => {
  const el = document.querySelector('${sel}'), out = [];
  for (const v of ${JSON.stringify(values)}) {
    el.value = v; const s = performance.now(); el.dispatchEvent(new Event('input', { bubbles: true })); out.push(performance.now() - s);
    await new Promise((r) => setTimeout(r, ${gap}));
  }
  // let go, as a real drag ends (the stretch and tunnel-size sliders rebuild then): time to the frame after
  const s = performance.now();
  el.dispatchEvent(new Event('change', { bubbles: true }));
  await __frames(3);
  const release = performance.now() - s;
  const q = (a, p) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * p + 0.5)];
  return { stepP50: Math.round(q(out, 0.5) * 100) / 100, stepMax: Math.round(Math.max(...out) * 100) / 100, steps: out.length, release: Math.round(release) };
})()`;
const range = (a, b, s) => { const o = []; if (a <= b) for (let v = a; v <= b; v += s) o.push(v); else for (let v = a; v >= b; v -= s) o.push(v); return o; };

// ------------------------------------------------------------------ scenarios
async function runProfile(prof, run) {
  const o = PROFILE_OPTS[prof];
  const b = await launch({ ...o, init: RECORDER + BOX_INIT, quiet: true });
  const inp = new Input(b, prof);
  const out = {};
  const want = (n) => !ONLY || ONLY.includes(n);
  const log = (...a) => { if (!QUIET) console.log(`  [${prof} ${run + 1}]`, ...a); };
  const cpu = (name) => (CPUPROFILE ? (p) => {
    const dir = typeof CPUPROFILE === 'string' ? CPUPROFILE : join(RESULTS, 'cpu3d'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${prof}-${name}-${run + 1}.cpuprofile`), JSON.stringify(p));
    console.log(`  top self time, ${prof} ${name}:\n    ` + topFunctions(p).join('\n    '));
  } : null);
  const sc = async (name, fn, opts) => {
    if (!want(name)) return;
    try { out[name] = await measure(b, fn, { ...opts, cpu: cpu(name) }); log(name, brief(out[name])); }
    catch (e) { log(name, 'FAILED', e.message); out[name] = { error: String(e.message).slice(0, 200) }; }
  };
  try {
    await boot(b);
    // ---- open: click → first full frame → interactive
    {
      const s = await measure(b, async () => {
        const t = await b.eval(`(() => { __p3.marks = {}; const t0 = performance.now(); document.querySelector('.modes button[data-mode="depth"]').click(); return t0; })()`);
        await b.waitFor('window.__tt.depth', 120000);
        const tImport = await b.eval('performance.now()');
        await b.eval('__p3.hook(), true');
        await b.waitFor('__p3.marks.firstFull != null', 300000);
        await sleep(1500);
        const m = await b.eval(`(() => { const f = __p3.marks.firstFull; const ticks = __p3.ticks.filter((x) => x >= f);
          let ok = 0, ti = null; for (let i = 1; i < ticks.length; i++) { if (ticks[i] - ticks[i - 1] < 50) { if (++ok >= 5) { ti = ticks[i - 5]; break; } } else ok = 0; }
          return { f, ti }; })()`);
        return { import: Math.round(tImport - t), firstFull: Math.round(m.f - t), interactive: m.ti != null ? Math.round(m.ti - t) : null };
      }, { cpu: cpu('open') });
      out.open = s; log('open', `import ${s['x.import']} ms, first full frame ${s['x.firstFull']} ms, interactive ${s['x.interactive']} ms`);
    }
    await waitArea(b);
    await resetView(b); await sleep(1500);
    await sc('idle', () => sleep(3000), { ticks: false });
    await resetView(b); await sleep(300);
    await sc('orbit', async () => { await inp.orbit(3000); await sleep(1000); });
    await resetView(b); await sleep(300);
    await sc('zoom', async () => { await inp.zoom(2500); await sleep(800); });
    await resetView(b); await sleep(300);
    await sc('pan', async () => { await inp.pan(2500); await sleep(800); });
    await resetView(b); await sleep(300);
    if (!inp.touch) { await sc('hover', async () => { await inp.hover(3000); await inp.mouse('mouseMoved', 5, 5); }); await resetView(b); await sleep(300); }
    await sc('presets', async () => {
      for (const p of ['above', 'side', 'under', 'oblique']) { await b.eval(`__tt.depth.camera('${p}'), true`); await sleep(1100); }
    });
    await resetView(b); await sleep(300);
    await sc('exag', () => b.eval(sliderScript('#rng-exag', [...range(8, 14, 1), ...range(13, 3, 1), ...range(4, 8, 1)])));
    await sc('ground', () => b.eval(sliderScript('#rng-ground', [...range(35, 100, 5), ...range(95, 0, 5), ...range(5, 35, 5)])));
    await sc('tube', () => b.eval(sliderScript('#rng-tube', [...range(6, 12, 1), ...range(11, 1, 1), ...range(2, 6, 1)])));
    await b.eval('__frames(5)');
    await resetView(b); await sleep(300);
    await sc('year', () => b.eval(sliderScript('#rng-year', [...range(2026, 1900, 3), ...range(1903, 2026, 3), 2026], 40)));
    await b.eval('__frames(5)');
    await resetView(b); await sleep(300);
    await sc('cut', async () => {
      await b.eval(`(() => { const c = document.querySelector('#opt-cut'); c.checked = true; c.dispatchEvent(new Event('change')); __tt.depth.camera('side', true); return true; })()`);
      await sleep(300);
      await inp.orbit(2000); await sleep(500);
      await b.eval(sliderScript('#rng-cut', [...range(0, 60, 4), ...range(56, -60, 4), ...range(-56, 0, 4)]));
      await b.eval(sliderScript('#rng-cutang', [...range(0, 90, 6), ...range(84, 0, 6)]));
    });
    await resetView(b); await sleep(300);
    if (want('live') || want('chase')) {
      // most of the Northern line (about 45 of its trains in the recording) in one block of ground
      await b.eval(`(__tt.depth.ready = false, __tt.depth.setArea([-0.23, 51.43, -0.04, 51.61]), true)`);
      await waitArea(b);
      await b.eval(`__tt.live.useSamples('northern', { speed: 4 }).then(() => true)`);
      try { await b.waitFor('__tt.depth.trains3d && __tt.depth.trains3d.nt >= 40', 60000); } catch {}
      await resetView(b); await sleep(1500);
      await sc('live', async () => { await sleep(3000); await inp.orbit(2000); await sleep(500); return { trains: await b.eval('__tt.depth.trains3d?.nt ?? 0') }; });
      await setArea(b, 0);
      await resetView(b); await sleep(1500);
      await sc('chase', async () => {
        const key = await b.eval(`(() => { const t = __tt.depth.trains3d; const c = [...t.trains.values()].filter((T) => T.visible && T.followable !== false);
          c.sort((a, b) => Math.hypot(a.mid.x, a.mid.z) - Math.hypot(b.mid.x, b.mid.z)); return c[0]?.key ?? null; })()`);
        if (key == null) throw new Error('no train to follow');
        await b.eval(`(__tt.live.follow(${JSON.stringify(key)}), true)`);
        await sleep(7000);
        const f = await b.eval('__tt.depth.following');
        return { following: f != null ? 1 : 0 };
      });
      await b.eval('(__tt.live.follow(null), __tt.live.stop(), true)');
      await sleep(500);
      await resetView(b);
    }
    if (want('areas')) {
      out.areas = {};
      for (const i of [1, 2, 3, 4, 5, 6, 0]) {
        const name = AREA_NAMES[i];
        try {
          const s = await measure(b, async () => {
            const t0 = Date.now(); await setArea(b, i); const build = Date.now() - t0;
            await sleep(400);
            await inp.orbit(1500); await sleep(400);
            return { build };
          }, { cpu: cpu('area' + i) });
          out.areas[name] = s; log('area', name, `build ${s['x.build']} ms,`, brief(s));
        } catch (e) { log('area', name, 'FAILED', e.message); out.areas[name] = { error: e.message }; }
      }
      await resetView(b);
    }
    if (want('reopen')) {
      await b.send('Page.reload'); await b.ready(300000); await b.eval('__p3.hook(), true');
      const s = await measure(b, async () => {
        const t = await b.eval(`(() => { __p3.marks = {}; const t0 = performance.now(); document.querySelector('.modes button[data-mode="depth"]').click(); return t0; })()`);
        await b.waitFor('window.__tt.depth', 120000);
        const tImport = await b.eval('performance.now()');
        await b.eval('__p3.hook(), true');
        await b.waitFor('__p3.marks.firstFull != null', 300000);
        await sleep(1500);
        const m = await b.eval(`(() => { const f = __p3.marks.firstFull; const ticks = __p3.ticks.filter((x) => x >= f);
          let ok = 0, ti = null; for (let i = 1; i < ticks.length; i++) { if (ticks[i] - ticks[i - 1] < 50) { if (++ok >= 5) { ti = ticks[i - 5]; break; } } else ok = 0; }
          return { f, ti }; })()`);
        return { import: Math.round(tImport - t), firstFull: Math.round(m.f - t), interactive: m.ti != null ? Math.round(m.ti - t) : null };
      });
      out.reopen = s; log('reopen', `import ${s['x.import']} ms, first full frame ${s['x.firstFull']} ms, interactive ${s['x.interactive']} ms`);
    }
    out.contextLost = (await b.eval('!!__tt.depth?.renderer.getContext().isContextLost()')) ? 1 : 0;
    if (out.contextLost) log('WEBGL CONTEXT LOST');
    out.errors = (await b.eval('window.__errors')).length + b.logs.filter((l) => l.startsWith('[exception]')).length;
    if (out.errors) log('PAGE ERRORS', JSON.stringify(await b.eval('window.__errors')).slice(0, 800), b.logs.slice(0, 5));
  } finally { b.close(); }
  return out;
}

const brief = (s) => s.error ? 'error' : `p50 ${s.p50} p95 ${s.p95} p99 ${s.p99} max ${s.max} ms · long>50 ${s.long50} · js ${s.jsP50} ms · ${s.rendersPerS} renders/s · gpu ${s.gpuP50} ms · ${s.calls} calls · ${s.tris} tris · busy ${s.busyPct}% · alloc ${s.allocMBs} MB/s`;

// ------------------------------------------------------------------ screenshots and pixel diffs
async function shots(prof, dir) {
  mkdirSync(dir, { recursive: true });
  // with vsync on: an uncapped headless GPU sometimes leaves the WebGL canvas out of a screenshot
  const b = await launch({ ...PROFILE_OPTS[prof], uncapped: false, init: RECORDER, quiet: true });
  try {
    await boot(b);
    await b.eval(`document.querySelector('.modes button[data-mode="depth"]').click(), true`);
    await b.waitFor('window.__tt.depth', 120000);
    await waitArea(b);
    // the WebGL image straight from the drawing buffer (premultiplied, so over black), and the labels as data
    const readGL = `(() => { const d = __tt.depth, r = d.renderer, gl = r.getContext();
      r.render(d.scene, d.cam);
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let s = ''; for (let i = 0; i < px.length; i += 32768) s += String.fromCharCode.apply(null, px.subarray(i, i + 32768));
      const labels = [...d.labelEl.querySelectorAll('.lbl3d')].filter((e) => e.offsetParent !== null && getComputedStyle(e).display !== 'none')
        .map((e) => { const b = e.getBoundingClientRect(); return [e.textContent, Math.round(b.x), Math.round(b.y), e.className]; });
      return { w, h, data: btoa(s), labels }; })()`;
    const snap = async (name) => {
      await b.eval('__frames(4)'); await sleep(500); await b.eval('__frames(2)');
      const r = await b.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(dir, `${prof}-${name}.png`), Buffer.from(r.result.data, 'base64'));
      const g = await b.eval(readGL), px = Buffer.from(g.data, 'base64'), out = Buffer.alloc(px.length);
      for (let y = 0; y < g.h; y++) px.copy(out, (g.h - 1 - y) * g.w * 4, y * g.w * 4, (y + 1) * g.w * 4);
      for (let i = 3; i < out.length; i += 4) out[i] = 255;
      writeFileSync(join(dir, `${prof}-${name}-gl.png`), encodePNG(g.w, g.h, out));
      writeFileSync(join(dir, `${prof}-${name}-labels.json`), JSON.stringify(g.labels));
      // DIAG=1: does drawing the unchanged scene again give the same image (as is, after resetState, after rebuilding
      // the line programs, without the tunnels, with only the tunnels)? Prints same/DIFF for each.
      if (process.env.DIAG) {
        const sum = `(() => { const d = __tt.depth, r = d.renderer, gl = r.getContext(); r.render(d.scene, d.cam);
          const px = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4); gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, px);
          let h = 0; for (let i = 0; i < px.length; i += 4) h = (h * 31 + px[i] + px[i + 1] * 7 + px[i + 2] * 13) | 0; return h; })()`;
        const h0 = await b.eval(sum), h1 = await b.eval(sum);
        await b.eval('(__tt.depth.renderer.resetState(), true)'); const h2 = await b.eval(sum);
        await b.eval('([...__tt.depth.lineMats.values()].forEach((m) => (m.needsUpdate = true)), true)'); const h3 = await b.eval(sum);
        await b.eval('(__tt.depth.tunnels.visible = false, true)'); const h4 = await b.eval(sum), h5 = await b.eval(sum);
        await b.eval('(__tt.depth.tunnels.visible = true, __tt.depth.world.children.forEach((o) => { if (o !== __tt.depth.tunnels) { o.userData.v = o.visible; o.visible = false; } }), true)');
        const h6 = await b.eval(sum), h7 = await b.eval(sum);
        await b.eval('(__tt.depth.world.children.forEach((o) => { if (o !== __tt.depth.tunnels) o.visible = o.userData.v; }), true)');
        console.log(`DIAG ${prof}-${name} again ${h1 === h0 ? 'same' : 'DIFF'} reset ${h2 === h1 ? 'same' : 'DIFF'} needsUpdate ${h3 === h2 ? 'same' : 'DIFF'} no-tunnels ${h5 === h4 ? 'same' : 'DIFF'} tunnels-only ${h7 === h6 ? 'same' : 'DIFF'}`);
      }
    };
    for (const i of [0, 1, 6]) {
      if (i !== 0) await setArea(b, i);
      await sleep(1200);
      for (const p of ['above', 'oblique', 'side', 'under']) {
        await b.eval(`(__tt.depth.camera('${p}', true), true)`);
        await snap(`a${i}-${p}`);
      }
      if (i === 0) {
        await b.eval(`(() => { const c = document.querySelector('#opt-cut'); c.checked = true; c.dispatchEvent(new Event('change')); __tt.depth.camera('side', true); return true; })()`);
        await snap('a0-cut-side');
        await b.eval(`(__tt.depth.camera('oblique', true), true)`);
        await snap('a0-cut-oblique');
        await b.eval(`(() => { const c = document.querySelector('#opt-cut'); c.checked = false; c.dispatchEvent(new Event('change')); return true; })()`);
        await b.eval(`(() => { const e = document.querySelector('#rng-ground'); e.value = 100; e.dispatchEvent(new Event('input')); __tt.depth.camera('oblique', true); return true; })()`);
        await snap('a0-seethrough');
        await b.eval(`(() => { const e = document.querySelector('#rng-ground'); e.value = 35; e.dispatchEvent(new Event('input')); return true; })()`);
        await b.eval(`(() => { const e = document.querySelector('#rng-year'); e.value = 1930; e.dispatchEvent(new Event('input')); return true; })()`);
        await b.eval('__frames(3)');
        await b.eval(`(__tt.depth.camera('oblique', true), true)`);
        await snap('a0-1930');
        await b.eval(`(() => { const e = document.querySelector('#rng-year'); e.value = 2026; e.dispatchEvent(new Event('input')); return true; })()`);
        await b.eval('__frames(3)');
      }
    }
    const errs = await b.eval('window.__errors');
    const lost = await b.eval('__tt.depth.renderer.getContext().isContextLost()');
    console.log(`shots: ${readdirSync(dir).filter((f) => f.startsWith(prof)).length} ${prof} files in ${dir}; page errors: ${errs.length}; WebGL context lost: ${lost}`);
  } finally { b.close(); }
}

function decodePNG(buf) {
  let p = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || d[12]) throw new Error('unsupported PNG'); }
    else if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const bpp = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct], raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp;
  const out = Buffer.alloc(w * h * 4), cur = Buffer.alloc(stride), prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (bpp >= 3) { out[o] = cur[x * bpp]; out[o + 1] = cur[x * bpp + 1]; out[o + 2] = cur[x * bpp + 2]; }
      else out[o] = out[o + 1] = out[o + 2] = cur[x * bpp];
      out[o + 3] = 255;
    }
    cur.copy(prev);
  }
  return { w, h, data: out };
}
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const chunk = (type, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(type), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function diffDirs(A, B) {
  const files = readdirSync(A).filter((f) => f.endsWith('.png') && !f.includes('.diff') && existsSync(join(B, f)));
  const rows = [];
  for (const f of files) {
    const a = decodePNG(readFileSync(join(A, f))), b = decodePNG(readFileSync(join(B, f)));
    if (a.w !== b.w || a.h !== b.h) { rows.push([f, 'size differs']); continue; }
    const n = a.w * a.h, vis = Buffer.alloc(n * 4);
    let d8 = 0, d32 = 0, sum = 0, mx = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 4, d = Math.max(Math.abs(a.data[o] - b.data[o]), Math.abs(a.data[o + 1] - b.data[o + 1]), Math.abs(a.data[o + 2] - b.data[o + 2]));
      sum += d; if (d > mx) mx = d; if (d > 8) d8++; if (d > 32) d32++;
      const g = (a.data[o] + a.data[o + 1] + a.data[o + 2]) / 12;
      vis[o] = d > 8 ? 255 : g; vis[o + 1] = d > 32 ? 0 : g; vis[o + 2] = d > 8 ? 0 : g; vis[o + 3] = 255;
    }
    if (d8) writeFileSync(join(B, f.replace('.png', '.diff.png')), encodePNG(a.w, a.h, vis));
    rows.push([f, ((d8 / n) * 100).toFixed(3) + '%', ((d32 / n) * 100).toFixed(3) + '%', (sum / n).toFixed(3), mx]);
  }
  console.log('| shot | pixels off by >8 | by >32 | mean abs diff | max |\n|---|---|---|---|---|');
  for (const r of rows) console.log('| ' + r.join(' | ') + ' |');
  // labels: the same names shown, in the same places?
  const lrows = [];
  for (const f of readdirSync(A).filter((f) => f.endsWith('-labels.json') && existsSync(join(B, f)))) {
    const a = JSON.parse(readFileSync(join(A, f), 'utf8')), b = JSON.parse(readFileSync(join(B, f), 'utf8'));
    const mb = new Map(b.map((l) => [l[0] + '|' + l[3], l]));
    let same = 0, moved = 0, dmax = 0;
    for (const l of a) { const o = mb.get(l[0] + '|' + l[3]); if (!o) continue; same++; const d = Math.hypot(o[1] - l[1], o[2] - l[2]); if (d > 1.5) moved++; dmax = Math.max(dmax, d); }
    lrows.push([f.replace('-labels.json', ''), a.length, b.length, same, moved, dmax.toFixed(1)]);
  }
  if (lrows.length) {
    console.log('\n| shot | labels before | after | in both | moved >1.5px | max move px |\n|---|---|---|---|---|---|');
    for (const r of lrows) console.log('| ' + r.join(' | ') + ' |');
  }
  return rows;
}

// ------------------------------------------------------------------ main
function flatten(o, pre = '', out = {}) {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, pre + k + '/', out);
    else out[pre + k] = v;
  }
  return out;
}
function mediansOf(runs) {
  const keys = new Set(runs.flatMap((r) => Object.keys(r)));
  const m = {};
  for (const k of keys) { const vs = runs.map((r) => r[k]).filter((v) => typeof v === 'number'); m[k] = vs.length ? median(vs) : runs.find((r) => r[k] != null)?.[k] ?? null; }
  return m;
}
const SHOW = ['p50', 'p95', 'p99', 'max', 'long50', 'jsP50', 'rendersPerS', 'gpuP50', 'calls', 'tris', 'busyPct', 'allocMBs', 'x.stepP50', 'x.stepMax', 'x.build', 'x.import', 'x.firstFull', 'x.interactive', 'x.trains', 'longTaskMax'];
function table(res, cmp) {
  const lines = [];
  for (const prof of Object.keys(res)) {
    lines.push(`\n### ${prof}\n`);
    const scen = [...new Set(Object.keys(res[prof]).filter((k) => k.includes('/')).map((k) => k.slice(0, k.lastIndexOf('/'))))];
    if (res[prof].errors != null) lines.push(`page errors: ${res[prof].errors}${cmp ? ` (before: ${cmp[prof]?.errors ?? '?'})` : ''}\n`);
    lines.push(cmp ? '| scenario | metric | before | after | change |\n|---|---|---|---|---|' : '| scenario | ' + SHOW.join(' | ') + ' |\n|---|' + SHOW.map(() => '---').join('|') + '|');
    for (const s of scen) {
      if (cmp) {
        for (const k of SHOW) {
          const a = cmp[prof]?.[s + '/' + k], b = res[prof][s + '/' + k];
          if (a == null && b == null) continue;
          const ch = typeof a === 'number' && typeof b === 'number' && a ? `${b - a >= 0 ? '+' : ''}${Math.round(((b - a) / Math.abs(a)) * 100)}%` : '';
          lines.push(`| ${s} | ${k} | ${a ?? ''} | ${b ?? ''} | ${ch} |`);
        }
      } else lines.push(`| ${s} | ` + SHOW.map((k) => res[prof][s + '/' + k] ?? '').join(' | ') + ' |');
    }
  }
  return lines.join('\n');
}

async function main() {
  if (args.includes('--diff')) { const i = args.indexOf('--diff'); diffDirs(args[i + 1], args[i + 2]); return; }
  if (SHOTS) { for (const p of PROFILES) await shots(p, typeof SHOTS === 'string' ? SHOTS : join(RESULTS, 'shots3d')); return; }
  const res = {}, all = {};
  for (const prof of PROFILES) {
    const runs = [];
    for (let r = 0; r < RUNS; r++) {
      console.log(`${prof}: run ${r + 1}/${RUNS}`);
      runs.push(flatten(await runProfile(prof, r)));
      if (SAVE) { mkdirSync(RESULTS, { recursive: true }); writeFileSync(join(RESULTS, `3d-${SAVE}.partial.json`), JSON.stringify({ ...all, [prof]: runs }, null, 1)); }
    }
    res[prof] = mediansOf(runs); all[prof] = runs;
  }
  mkdirSync(RESULTS, { recursive: true });
  const meta = { date: new Date().toISOString(), runs: RUNS, host: os.hostname(), cpus: os.cpus().length, load: os.loadavg().map((x) => +x.toFixed(2)) };
  let cmp = null;
  if (COMPARE) { const f = join(RESULTS, `3d-${COMPARE}.json`); if (existsSync(f)) cmp = JSON.parse(readFileSync(f, 'utf8')).medians; else console.log('no such result:', f); }
  const md = table(res, cmp);
  console.log(md);
  if (SAVE) {
    writeFileSync(join(RESULTS, `3d-${SAVE}.json`), JSON.stringify({ meta, medians: res, runs: all }, null, 1));
    writeFileSync(join(RESULTS, `3d-${SAVE}.md`), `# 3D bench: ${SAVE}\n\n${JSON.stringify(meta)}\n${md}\n`);
    console.log('saved', join(RESULTS, `3d-${SAVE}.json`));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
