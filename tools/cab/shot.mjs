// Cab ride screenshots: ride a line and take a picture at chosen legs, part-way along each.
//
//   node tools/cab/shot.mjs <outdir> <line> <year> [route] [legs|all] [options]
//     legs        comma list of leg numbers (leg i runs from stop i to stop i+1), or all; default 0,3,8
//     --frac 0,0.5    where along each leg (0 = standing at the stop, 0.97 = arriving at the next)
//     --only track,tunnel   load just these cab world builders (track, tunnel, station, land)
//     --view watch    the camera behind the train;  --xray  the X-ray view instead of the real world
//     --dwell         at frac 0: standing at the stop, part-way through its dwell (the platform screens' doors open)
//     --phone         a phone-sized screen;  --url http://127.0.0.1:8765/  the app (start tools/serve.py first)
//     --no-wait       don't wait for all the route's map tiles first (see below)
//
// It prints the routes, the world's summary (spans of open/tube/box/bridge, the stations it found) and each picture's
// path. By default it waits for every map tile along the route before jumping about: the track is laid once, and a
// stretch laid before its tiles are in is laid from the data's depths alone, so a jump ahead of them can show it wrong.
import { mkdirSync } from 'node:fs';
import { launch } from '../cdp.mjs';

const VALUED = new Set(['--frac', '--view', '--url', '--only']);
const args = process.argv.slice(2), pos = args.filter((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1]));
const [out, line = 'metropolitan', year = '2026', route = '0', legsArg = '0,3,8'] = pos;
const flag = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
if (!out) { console.log('usage: node tools/cab/shot.mjs <outdir> <line> <year> [route] [legs|all] [--frac 0,0.5] [--only …] [--view watch] [--xray] [--dwell] [--phone] [--url …] [--no-wait]'); process.exit(2); }
const fracs = flag('frac', '0,0.5').split(',').map(Number);
const phone = args.includes('--phone'), URL_ = flag('url', 'http://127.0.0.1:8765/'), only = flag('only', null);
mkdirSync(out, { recursive: true });

const b = await launch(phone ? { width: 390, height: 844, scale: 2, mobile: true, gpu: true, quiet: true } : { width: 1440, height: 900, gpu: true, quiet: true });
await b.goto(URL_ + '#y=' + year);
await b.ready(180000);
await b.waitFor('window.__tt && __tt.cab', 60000);
console.log('routes', JSON.stringify(await b.eval(`__tt.cab.routes('${line}', ${year}).map(r => r.stations[0] + ' → ' + r.stations.at(-1) + ' ' + r.km + 'km')`)));
await b.eval(only ? `localStorage.setItem('tt-cab-only', ${JSON.stringify(only)}), true` : `localStorage.removeItem('tt-cab-only'), true`);
await b.eval(`__tt.cab.start({ line: '${line}', year: ${year}, route: ${route} }), true`);
await b.waitFor(`__tt.cab.ride && __tt.cab.ride.started`, 240000);
await b.eval(`__tt.cab.ride._pause(), true`);
if (!args.includes('--no-wait')) {
  await b.waitFor(`(() => { const W = __tt.cab.ride.world; return !W || W.survey.done === W.survey.plan.length; })()`, 240000).catch(() => console.log('tiles: timed out'));
  await b.sleep(1500);
}
if (flag('view', null) === 'watch') await b.eval(`__tt.cab.ride._act('view'), true`);
if (args.includes('--xray')) await b.eval(`__tt.cab.ride._act('real'), true`);
console.log('world', JSON.stringify(await b.eval(`(() => { const R = __tt.cab.ride, W = R.world; if (!W) return null;
  return { real: R.real, laid: W.done + '/' + W.n, builders: W.builders.map((b) => b.name), tiles: W.survey?.done + '/' + W.survey?.plan?.length,
    spans: W.spans.map((s) => s.env + ':' + Math.round(s.s1 - Math.max(0, s.s0))).slice(0, 40),
    stations: W.stations.filter(Boolean).map((S) => S.name + ' ' + S.kind + ' ' + S.side + (S.surveyed ? '*' : '') + ' edge ' + S.edge.toFixed(2) + ' len ' + Math.round(S.s1 - S.s0)) }; })()`)));
const names = await b.eval(`__tt.cab.ride.route.stops.map((s) => __tt.cab.ride.net.stations[s.si].n)`), n = names.length;
console.log(n, 'stops:', names.join(', '));
const legs = legsArg === 'all' ? [...Array(n - 1).keys()] : legsArg.split(',').map(Number).filter((i) => i < n - 1);
for (const i of legs) {
  for (const f of fracs) {
    const info = await b.eval(`(() => { const R = __tt.cab.ride; const a = R.stopS[${i}], z = R.stopS[${i} + 1];
      R.idx = ${i}; R.phase = 'run'; R.s = a + (z - a) * ${f}; R.v = 15; R.dir = null;
      if (${args.includes('--dwell')} && ${f} === 0) { R.phase = 'dwell'; R.t = 5; R.dwellT = 30; R.v = 0; }   // standing, doors open
      R._place(0); R._hud(0, true); R.D.drawNow();
      return { s: Math.round(R.s), env: R.world?.envAt(R.s) }; })()`);
    await b.sleep(400);
    await b.eval(`__tt.cab.ride.D.drawNow(), true`);
    const file = `${out}/${line}-${year}-${String(i).padStart(2, '0')}-${f}.jpg`;
    await b.shot(file, 85);
    console.log(file, names[i], '→', names[i + 1], JSON.stringify(info));
  }
}
const errs = await b.eval('window.__errors');
if (errs.length) console.log('ERRORS', errs);
for (const l of b.logs) if (/cab world/.test(l)) console.log('LOG', l.slice(0, 400));
b.close();
process.exit(errs.length ? 1 : 0);
