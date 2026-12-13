// Headless Chromium driver for testing and benchmarking Tube Time Machine (no dependencies; Node 22+).
//
//   import { launch, TEST_INIT } from './tools/cdp.mjs';
//   const b = await launch({ width: 1440, height: 900, gpu: true });
//   await b.goto('http://127.0.0.1:8765/#y=1910');
//   await b.ready();                        // app booted and map idle
//   await b.shot('/path/out.jpg');
//   b.close();
//
// Options:
//   gpu        true (default): render WebGL on the real GPU through ANGLE/OpenGL. false: SwiftShader (slow, CPU-heavy).
//   uncapped   true: no vsync or frame-rate cap, so requestAnimationFrame runs as fast as the page can draw;
//              use for benchmarks. Default false (60 Hz like a normal screen).
//   mobile     true: emulate a phone (touch events, mobile viewport). Use with width 390, height 844, scale 3.
//   cpuSlowdown  e.g. 4: CPU throttling, roughly a mid-range phone.
//   init       extra script injected before the app loads (after TEST_INIT if testInit is true).
//   testInit   true (default): inject TEST_INIT (skips the welcome toast, adds __idle/__frames/__errors helpers).
//              It does NOT replace requestAnimationFrame, so frame timing is real.
//
// Under heavy machine load, give boots a long timeout: b.ready(300000).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const TEST_INIT = `
  try { localStorage.setItem('tt-welcomed', '1'); } catch {}
  window.__errors = [];
  addEventListener('error', (e) => window.__errors.push(String(e.error?.stack || e.message).slice(0, 500)));
  addEventListener('unhandledrejection', (e) => window.__errors.push('rejection: ' + String(e.reason?.stack || e.reason).slice(0, 500)));
  window.__frames = (n = 2) => new Promise((r) => { const f = () => (--n <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); });
  window.__idle = (ms = 15000) => new Promise((r) => {
    const m = window.__tt?.map2d?.map; if (!m) return r(false);
    let done = false; const fin = () => { if (!done) { done = true; r(true); } };
    m.once('idle', fin); setTimeout(fin, ms); m.triggerRepaint();
  });
`;

export async function launch({ width = 1440, height = 900, scale = 1, gpu = true, uncapped = false, mobile = false,
  cpuSlowdown = 0, init = '', testInit = true, quiet = false } = {}) {
  const port = 9100 + Math.floor(Math.random() * 800);
  const prof = mkdtempSync(join(tmpdir(), 'ttcdp-'));
  const flags = ['--headless=new', '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`,
    `--window-size=${width},${height}`, '--hide-scrollbars', '--ignore-gpu-blocklist',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
  if (gpu) flags.push('--use-angle=gl', '--enable-gpu-rasterization', '--enable-zero-copy');
  else flags.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
  if (uncapped) flags.push('--disable-frame-rate-limit', '--disable-gpu-vsync');
  const ch = spawn('chromium', [...flags, 'about:blank'], { stdio: 'ignore' });
  const cleanup = () => { try { ch.kill('SIGKILL'); } catch {} try { rmSync(prof, { recursive: true, force: true }); } catch {} };
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { cleanup(); process.exit(1); });
  process.on('exit', cleanup);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let ws;
  for (let i = 0; i < 100 && !ws; i++) {
    try {
      const pg = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
      if (pg) ws = new WebSocket(pg.webSocketDebuggerUrl);
    } catch {}
    if (!ws) await sleep(200);
  }
  if (!ws) { cleanup(); throw new Error('Chromium did not start'); }
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pend = new Map(); const listeners = new Map();
  const logs = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    // a tiny live screencast keeps Chromium producing frames, so it never treats the page as unwatched
    if (m.method === 'Page.screencastFrame') ws.send(JSON.stringify({ id: ++id, method: 'Page.screencastFrameAck', params: { sessionId: m.params.sessionId } }));
    if (m.method === 'Runtime.exceptionThrown') {
      const t = '[exception] ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 500);
      logs.push(t); if (!quiet) console.log(t);
    }
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) {
      const t = `[console.${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 400);
      logs.push(t); if (!quiet && m.params.type === 'error') console.log(t);
    }
    for (const fn of listeners.get(m.method) || []) fn(m.params);
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.bringToFront'); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.startScreencast', { format: 'jpeg', quality: 5, maxWidth: 96, maxHeight: 54, everyNthFrame: 1 });
  const src = (testInit ? TEST_INIT : '') + (init || '');
  if (src) await send('Page.addScriptToEvaluateOnNewDocument', { source: src });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  if (cpuSlowdown) await send('Emulation.setCPUThrottlingRate', { rate: cpuSlowdown });
  const api = {
    send, sleep, logs,
    on(method, fn) { if (!listeners.has(method)) listeners.set(method, []); listeners.get(method).push(fn); },
    async goto(url) { await send('Page.navigate', { url }); },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
      return r.result?.result?.value;
    },
    async waitFor(expr, timeout = 60000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        try { if (await api.eval(`(() => { try { return !!(${expr}); } catch { return false; } })()`)) return true; } catch {}
        await sleep(250);
      }
      throw new Error('timeout waiting for ' + expr);
    },
    /** The app has booted and the 2D map has finished loading what's on screen. */
    async ready(timeout = 120000) {
      await api.waitFor('window.__tt && __tt.map2d && __tt.map2d.map.loaded()', timeout);
      await api.eval('__idle()');
    },
    async shot(path, quality = 90) {
      const r = await send('Page.captureScreenshot', { format: 'jpeg', quality });
      writeFileSync(path, Buffer.from(r.result.data, 'base64'));
    },
    async key(type, key, code, extra = {}) { await send('Input.dispatchKeyEvent', { type, key, code, ...extra }); },
    /** A real mouse drag from (x0,y0) to (x1,y1) in CSS pixels. */
    async drag(x0, y0, x1, y1, steps = 12) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', clickCount: 1 });
      for (let i = 1; i <= steps; i++) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps, button: 'left', buttons: 1 });
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', clickCount: 1 });
    },
    async click(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    },
    close() { try { ws.close(); } catch {} cleanup(); },
  };
  return api;
}
