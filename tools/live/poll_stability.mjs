// Poll several lines a few times, ~65 s apart (the API's edge cache TTL is 60 s),
// estimate positions each time, and check whether vehicleIds are stable enough
// to "follow" one train.
//
// Usage: node poll_stability.mjs [polls=3] [intervalSec=65] [lines...]
// Request budget: polls x lines arrivals calls + one Route/Sequence per line (cached).

import fs from 'node:fs';
import path from 'node:path';
import { getJson, loadLine, estimate } from './tfl_positions.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const dataDir = path.join(here, '..', 'data');
const outDir = path.join(here, '..', 'out');
fs.mkdirSync(outDir, { recursive: true });

// "offline" as the first argument re-analyses the saved data/{line}_pollN.json files
// (file mtime is used as the time of the poll) without any network requests.
const argv = process.argv.slice(2);
const OFFLINE = argv[0] === 'offline';
if (OFFLINE) argv.shift();
const [pollsArg, intArg, ...lineArgs] = argv;
const POLLS = +pollsArg || 3;
const INTERVAL = (+intArg || 65) * 1000;
const LINES = lineArgs.length ? lineArgs : ['victoria', 'central', 'northern', 'district', 'elizabeth', 'mildmay'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const graphs = {};
for (const l of LINES) {
  graphs[l] = (await loadLine(l, { arrivalsFile: path.join(dataDir, `${l}_1.json`), cacheDir: dataDir })).g;
  if (!OFFLINE) await sleep(1500);
}

const snaps = {}; // line -> [ {t, est, raw} ]
let requests = 0;
for (let i = 0; i < POLLS; i++) {
  const t0 = Date.now();
  for (const l of LINES) {
    const file = path.join(dataDir, `${l}_poll${i + 1}.json`);
    let body, headers, now;
    if (OFFLINE) {
      body = JSON.parse(fs.readFileSync(file, 'utf8'));
      headers = { age: '?' };
      now = fs.statSync(file).mtimeMs;
    } else {
      ({ body, headers } = await getJson(`https://api.tfl.gov.uk/Line/${l}/Arrivals`));
      requests++;
      now = Date.now();
      fs.writeFileSync(file, JSON.stringify(body));
    }
    const est = estimate(body, graphs[l], { nowMs: now });
    est.ageSec = Math.round((now - Date.parse(est.feedTimestamp)) / 1000);
    // per-id destination conflicts in the raw feed (= ids shared by >1 train)
    const dests = new Map();
    for (const p of body) {
      const v = (p.vehicleId || '').trim();
      if (!v) continue;
      if (!dests.has(v)) dests.set(v, new Set());
      dests.get(v).add(p.destinationNaptanId || p.destinationName || '?');
    }
    const conflicts = [...dests].filter(([, s]) => s.size > 1).map(([v]) => v);
    (snaps[l] ||= []).push({ t: now, age: headers.age, est, conflicts, zeroIds: body.filter((p) => /^0+$/.test((p.vehicleId || '').trim())).length, nPreds: body.length });
    console.log(`poll ${i + 1} ${l.padEnd(10)} preds=${body.length} trains=${est.trains.length} cacheAge=${headers.age}s feedAge=${est.ageSec}s zeroIdPreds=${snaps[l].at(-1).zeroIds} idsWithConflictingDest=${conflicts.length}`);
    if (!OFFLINE) await sleep(2500);
  }
  if (!OFFLINE && i < POLLS - 1) await sleep(Math.max(0, INTERVAL - (Date.now() - t0)));
}

// ---- stability analysis ----
const report = {};
for (const l of LINES) {
  const s = snaps[l];
  const rows = [];
  for (let i = 0; i + 1 < s.length; i++) {
    const A = new Map(s[i].est.trains.map((t) => [t.vehicleId, t]));
    const B = new Map(s[i + 1].est.trains.map((t) => [t.vehicleId, t]));
    let kept = 0, consistent = 0, sameDest = 0, moved = 0;
    const bad = [];
    for (const [id, a] of A) {
      const b = B.get(id);
      if (!b) continue;
      kept++;
      if (a.destination === b.destination) sameDest++;
      const okPos = a.upcoming.includes(b.to) || b.to === a.to || b.to === a.from || b.upcoming[0] === a.upcoming[0];
      if (okPos && a.destination === b.destination) consistent++;
      else bad.push(`${id}: ${a.where} -> ${b.where} (${a.destination} -> ${b.destination})`);
      if (a.from !== b.from || a.to !== b.to || a.frac !== b.frac) moved++;
    }
    rows.push({
      pair: `${i + 1}->${i + 2}`, trainsA: A.size, trainsB: B.size,
      idsKept: kept, pctKept: Math.round((100 * kept) / A.size),
      consistent, pctConsistent: Math.round((100 * consistent) / Math.max(1, kept)), moved, bad: bad.slice(0, 5),
    });
  }
  // follow one train through all polls
  const first = s[0].est.trains.find((t) => s.every((x) => x.est.trains.some((u) => u.vehicleId === t.vehicleId)) && t.where.startsWith('between')) || s[0].est.trains[0];
  const follow = s.map((x) => { const u = x.est.trains.find((v) => v.vehicleId === first.vehicleId); return u ? `${new Date(x.t).toISOString().slice(11, 19)}  ${u.where}  (next ${u.nextStation} in ${u.nextInSec}s)  [${u.ll}]` : `${new Date(x.t).toISOString().slice(11, 19)}  (not seen)`; });
  report[l] = { rows, zeroIdPreds: s.map((x) => x.zeroIds), conflicts: s.map((x) => x.conflicts.length), follow: { vehicleId: first.vehicleId, destination: first.destination, track: follow }, sample: s.at(-1).est.trains.slice(0, 8).map((t) => `#${t.vehicleId} to ${t.destination}: ${t.where}`) };
}
fs.writeFileSync(path.join(outDir, 'stability_report.json'), JSON.stringify(report, null, 1));
console.log(`\nrequests made: ${requests} arrivals calls`);
for (const [l, r] of Object.entries(report)) {
  console.log(`\n=== ${l} ===`);
  for (const row of r.rows) console.log(`  polls ${row.pair}: trains ${row.trainsA}->${row.trainsB}, ids kept ${row.idsKept} (${row.pctKept}%), consistent ${row.consistent} (${row.pctConsistent}%), moved ${row.moved}${row.bad.length ? '\n     inconsistent e.g. ' + row.bad.join('\n                       ') : ''}`);
  console.log(`  zero-id predictions per poll: ${r.zeroIdPreds.join(', ')}; ids with >1 destination per poll: ${r.conflicts.join(', ')}`);
  console.log(`  follow #${r.follow.vehicleId} to ${r.follow.destination}:`);
  for (const f of r.follow.track) console.log(`     ${f}`);
}
