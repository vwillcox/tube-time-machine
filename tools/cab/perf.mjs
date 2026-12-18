// Cab ride performance: ride a line for a while at a set speed and report frame times and what the world costs.
//
//   node tools/cab/perf.mjs <line> <year> [route] [seconds] [speed] [options]
//     defaults: metropolitan 2026 0 20 8 (8× speed, the hardest case: the world's built fastest)
//     --only track,tunnel   load just these cab world builders (track, tunnel, station, land)
//     --phone         a phone-sized screen (the desktop's GPU still: not a phone's speed)
//     --url http://127.0.0.1:8765/  the app (start tools/serve.py first)
//
// It prints how long the ride took to start, frame-time percentiles in ms (16.7 = 60 fps), each builder's ms per
// 100 m chunk (p50 and the most), draw calls and triangles in the last frame, and any cab world warnings.
import { launch } from '../cdp.mjs';

const VALUED = new Set(['--url', '--only']);
const args = process.argv.slice(2), pos = args.filter((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1]));
const [line = 'metropolitan', year = '2026', route = '0', secs = '20', speed = '8'] = pos;
const flag = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const phone = args.includes('--phone'), URL_ = flag('url', 'http://127.0.0.1:8765/'), only = flag('only', null);

const b = await launch(phone ? { width: 390, height: 844, scale: 2, mobile: true, gpu: true, quiet: true } : { width: 1440, height: 900, gpu: true, quiet: true });
await b.goto(URL_ + '#y=' + year);
await b.ready(180000);
await b.waitFor('window.__tt && __tt.cab', 60000);
await b.eval(only ? `localStorage.setItem('tt-cab-only', ${JSON.stringify(only)}), true` : `localStorage.removeItem('tt-cab-only'), true`);
const t0 = Date.now();
await b.eval(`__tt.cab.start({ line: '${line}', year: ${year}, route: ${route} }), true`);
await b.waitFor(`__tt.cab.ride && __tt.cab.ride.started`, 240000);
console.log('start took', Date.now() - t0, 'ms; warm-up', Math.round(await b.eval('__tt.cab.ride.stats.warmMs')), 'ms');
await b.eval(`(() => { const R = __tt.cab.ride; R._setSpeed(${speed}); R.stats.frames.length = 0; return true; })()`);
await b.sleep(+secs * 1000);
const r = await b.eval(`(() => { const R = __tt.cab.ride, f = R.stats.frames.slice().sort((a, b) => a - b), W = R.world;
  const q = (p) => +f[Math.min(f.length - 1, Math.floor(f.length * p))].toFixed(1);
  const bs = {}; for (const k in (W?.stats || {})) { const a = W.stats[k].slice().sort((x, y) => x - y); bs[k] = { chunks: a.length, p50: a[a.length >> 1], max: a[a.length - 1] }; }
  return { frames: f.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1), over50ms: f.filter((x) => x > 50).length, s: Math.round(R.s),
    chunks: W?.chunks.size, laid: W && W.done + '/' + W.n, tiles: W && W.survey?.done + '/' + W.survey?.plan.length, builders: bs,
    calls: R.D.renderer.info.render.calls, tris: R.D.renderer.info.render.triangles };
})()`);
console.log(JSON.stringify(r, null, 1));
const errs = await b.eval('window.__errors');
if (errs.length) console.log('ERRORS', errs);
for (const l of b.logs) if (/cab world/.test(l)) console.log('LOG', l.slice(0, 400));
b.close();
process.exit(errs.length ? 1 : 0);
