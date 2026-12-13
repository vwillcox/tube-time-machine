// Estimate live train positions on one TfL line from the Unified API
// arrival predictions (countdowns), with no API key.
//
// Usage:
//   node tfl_positions.mjs victoria                # live fetch, print positions
//   node tfl_positions.mjs central --json out.json  # also save the estimates
//   node tfl_positions.mjs victoria --arrivals file.json --sequence seq.json  # offline
//
// Output per train: "between A and B, about k% of the way", plus a lat/lon
// interpolated in a straight line between the two stations (the app would
// interpolate along its own track geometry instead).

import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.tfl.gov.uk';
const UA = 'generic-research-client/1.0';
const NETWORK = new URL('../../data/network.json', import.meta.url).pathname; // read only

// Stations whose TfL NaPTAN differs from the app's id (read-only lookup).
const ALIAS = {
  '940GZZBPSUST': '940GZZLU991', // Battersea Power Station (app placeholder id)
  '940GZZNEUGST': '940GZZLU990', // Nine Elms
};

export async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return { body: await res.json(), headers: Object.fromEntries(res.headers) };
}

// ---------- names ----------
export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\s+platform\s+\w+$/i, '')
    .replace(/ (underground|rail|dlr|tram) (station|stop)$/, '')
    .replace(/\(.*?\)/g, '')
    .replace(/&/g, 'and')
    .replace(/\bst\.?\b/g, 'st')
    .replace(/[^a-z0-9]/g, '');
}

// ---------- currentLocation parser ----------
// Returns {kind, a, b} with raw station-name tokens.
export function parseLocation(text) {
  const t = String(text || '').trim().replace(/\s+Platform\s+\w+$/i, '');
  let m;
  if (!t) return { kind: 'none' };
  if (/^At Platform$/i.test(t)) return { kind: 'atPlatform' };
  if ((m = t.match(/^At (.+)$/i))) return { kind: 'at', a: m[1] };
  if ((m = t.match(/^Approaching (.+)$/i))) return { kind: 'approaching', a: m[1] };
  if ((m = t.match(/^(?:Departed|Left|Leaving) (.+)$/i))) return { kind: 'departed', a: m[1] };
  if ((m = t.match(/^Between (.+)$/i))) {
    // station names may contain " and " (e.g. Elephant and Castle): keep every split
    const parts = m[1].split(' and ');
    const splits = [];
    for (let i = 1; i < parts.length; i++) splits.push([parts.slice(0, i).join(' and '), parts.slice(i).join(' and ')]);
    return { kind: 'between', splits };
  }
  if ((m = t.match(/^(?:North|South|East|West) of (.+)$/i))) return { kind: 'near', a: m[1] };
  if ((m = t.match(/^(?:Near )?(.+?) Area$/i))) return { kind: 'near', a: m[1] };
  if (/sidings|depot/i.test(t)) return { kind: 'depot', a: t };
  return { kind: 'unknown', raw: t };
}

// ---------- network graph from Route/Sequence ----------
export function buildGraph(seq, appStations) {
  const st = new Map(); // id -> {id, name, ll}
  const adj = new Map(); // id -> Set(id)
  const byName = new Map(); // norm(name) -> id
  const canon = new Map(); // raw NaPTAN -> canonical id (rail stations with 2 ids, e.g. Paddington)
  const appById = new Map(appStations.map((s) => [s.id, s]));
  // National Rail style ids (910G...) under one hub are one station for our purposes
  // (Elizabeth line: 910GPADTLL "Paddington" + 910GPADTON "London Paddington").
  // Tube ids are left alone: the Circle line really does call at two Paddingtons.
  const hubPick = new Map();
  for (const s of seq.stopPointSequences || []) for (const sp of s.stopPoint) {
    const hub = sp.topMostParentId;
    if (!/^910G/.test(sp.id) || !/^HUB/.test(hub || '')) continue;
    const cur = hubPick.get(hub);
    if (!cur || (!appById.has(cur) && appById.has(sp.id))) hubPick.set(hub, sp.id);
  }
  for (const s of seq.stopPointSequences || []) for (const sp of s.stopPoint) {
    canon.set(sp.id, (/^910G/.test(sp.id) && hubPick.get(sp.topMostParentId)) || sp.id);
  }
  const add = (sp0) => {
    const id = canon.get(sp0.id) || sp0.id;
    const sp = { ...sp0, name: id === sp0.id ? sp0.name : (sp0.name || '').replace(/^London /, '') };
    if (!st.has(id)) {
      const app = appById.get(ALIAS[id] || id);
      st.set(id, { id, name: sp.name, ll: app ? app.ll : [sp.lon, sp.lat], inApp: !!app });
      byName.set(norm(sp.name), id);
      adj.set(id, new Set());
    }
    return id;
  };
  for (const s of seq.stopPointSequences || []) {
    let prev = null;
    for (const sp of s.stopPoint) {
      const id = add(sp);
      if (prev && prev !== id) { adj.get(prev).add(id); adj.get(id).add(prev); }
      prev = id;
    }
  }
  return { st, adj, byName, canon };
}

// Find the station id for a (possibly truncated) name token.
export function lookup(g, token) {
  const n = norm(token);
  if (!n) return null;
  if (g.byName.has(n)) return g.byName.get(n);
  let best = null, bestLen = 0;
  for (const [name, id] of g.byName) {
    if (name.startsWith(n) || n.startsWith(name)) {
      const l = Math.min(n.length, name.length);
      if (l > bestLen && l >= 4) { best = id; bestLen = l; }
    }
  }
  return best;
}

function haversine([lo1, la1], [lo2, la2]) {
  const R = 6371000, r = Math.PI / 180;
  const a = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

// ---------- main estimator ----------
// preds: array from /Line/{id}/Arrivals ; nowMs: reference time (defaults to feed timestamp)
export function estimate(preds, g, { nowMs = null } = {}) {
  const feedTs = Math.max(...preds.map((p) => Date.parse(p.timestamp)));
  const now = nowMs ?? feedTs;

  // group by vehicle; drop empty / all-zero ids (DLR, some District/Circle trains)
  const groups = new Map();
  let anonymous = 0;
  for (const p of preds) {
    const v = (p.vehicleId || '').trim();
    if (!v || /^0+$/.test(v)) { anonymous++; continue; }
    const key = `${v}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }

  // observed run times between adjacent stations: tts(next) - tts(this) along each train
  const run = new Map();
  const chains = new Map();
  for (const [key, ps] of groups) {
    const byStation = new Map();
    for (const p of ps) {
      const cid = g.canon.get(p.naptanId) || p.naptanId;
      const id = g.st.has(cid) ? cid : lookup(g, p.stationName);
      if (!id) continue;
      const t = (Date.parse(p.expectedArrival) - now) / 1000;
      if (!byStation.has(id) || byStation.get(id).t > t) byStation.set(id, { id, t, p });
    }
    let chain = [...byStation.values()].sort((a, b) => a.t - b.t);
    // stop at a big gap (layover / next trip on Overground) or a non-adjacent jump
    const cut = [];
    for (const c of chain) {
      const last = cut[cut.length - 1];
      if (last && (c.t - last.t > 900)) break;
      cut.push(c);
    }
    chain = cut;
    // the feed is 1-1.5 min old by the time we read it, so the first rows are
    // often stations the train has already left: drop them (keep at least one)
    const observed = chain.slice();
    while (chain.length > 1 && chain[0].t < -30) chain.shift();
    chains.set(key, chain);
    chain = observed;
    for (let i = 0; i + 1 < chain.length; i++) {
      const a = chain[i], b = chain[i + 1];
      if (g.adj.get(a.id)?.has(b.id)) {
        const k = `${a.id}>${b.id}`;
        if (!run.has(k)) run.set(k, []);
        run.get(k).push(b.t - a.t);
      }
    }
  }
  const runTime = (a, b) => {
    const xs = run.get(`${a}>${b}`);
    if (xs && xs.length) return { s: median(xs), src: 'observed' };
    const d = haversine(g.st.get(a).ll, g.st.get(b).ll);
    return { s: Math.max(60, d / 11 + 30), src: 'distance' }; // ~40 km/h + 30 s dwell
  };

  const out = [];
  for (const [key, chain] of chains) {
    if (!chain.length) continue;
    const n1 = chain[0], n2 = chain[1];
    const p0 = n1.p;
    // vote on the currentLocation text (rows for one train often disagree: each
    // station's board is refreshed separately)
    const votes = new Map();
    for (const c of chain) {
      const txt = (c.p.currentLocation || '').trim();
      if (!txt || /^At Platform$/i.test(txt)) continue;
      votes.set(txt, (votes.get(txt) || 0) + 1);
    }
    const text = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || (p0.currentLocation || '');
    const loc = parseLocation(text);

    // where did it come from?
    const nbrs = [...(g.adj.get(n1.id) || [])].filter((x) => !n2 || x !== n2.id);
    let prev = null, textFrom = null, textTo = null;
    if (loc.kind === 'between') {
      for (const [x, y] of loc.splits) {
        const a = lookup(g, x), b = lookup(g, y);
        if (a && b) { textFrom = a; textTo = b; break; }
      }
    } else if (loc.a) textFrom = lookup(g, loc.a);
    if (textTo === n1.id && nbrs.includes(textFrom)) prev = textFrom;
    else if (loc.kind !== 'between' && nbrs.includes(textFrom)) prev = textFrom;
    else if (nbrs.length === 1) prev = nbrs[0];
    else if (nbrs.length > 1 && textFrom && nbrs.includes(textFrom)) prev = textFrom;
    else if (nbrs.length > 1) {
      // junction: pick the neighbour that other trains to this destination came from
      prev = nbrs[0];
    }

    let t = Math.max(0, n1.t);
    let seg, frac, conf = 'countdown';
    const at = (id) => ({ from: id, to: id });
    if (!prev) {
      seg = at(n1.id); frac = 1; conf = t > 120 ? 'waiting at origin?' : 'terminus/start';
    } else {
      let a = prev, b = n1.id, T = runTime(a, b);
      // train more than one segment away: walk backwards
      let hops = 0;
      while (t > T.s * 1.15 && hops < 3) {
        const back = [...(g.adj.get(a) || [])].filter((x) => x !== b);
        if (back.length !== 1) break;
        t -= T.s; b = a; a = back[0]; T = runTime(a, b); hops++;
      }
      frac = Math.min(1, Math.max(0, 1 - t / T.s));
      seg = { from: a, to: b };
      if (T.src === 'distance') conf += '+distance-runtime';
      // let the text nudge the countdown
      if (loc.kind === 'at' && textFrom === b && t < 60) frac = 1;
      else if (loc.kind === 'at' && textFrom === a) { frac = 0; conf = 'text(at)'; }
      else if (loc.kind === 'atPlatform' && t < 45) frac = 1;
      else if (loc.kind === 'approaching' && textFrom === b) frac = Math.max(frac, 0.7);
      else if (loc.kind === 'departed' && textFrom === a) frac = Math.min(Math.max(frac, 0.05), 0.35);
      if (loc.kind === 'between' && textFrom && textTo && !(textFrom === a && textTo === b)) conf += ' (text disagrees: ' + text + ')';
      if (t < 20 && frac > 0.9) frac = 1;
    }
    const A = g.st.get(seg.from), B = g.st.get(seg.to);
    const ll = [A.ll[0] + (B.ll[0] - A.ll[0]) * frac, A.ll[1] + (B.ll[1] - A.ll[1]) * frac];
    const short = (s) => s.name.replace(/ (Underground|Rail|DLR) Station$/, '');
    const where = seg.from === seg.to || frac >= 1 ? `at ${short(B)}` : frac <= 0 ? `at ${short(A)}` : `between ${short(A)} and ${short(B)}, about ${Math.round(frac * 100)}% of the way`;
    out.push({
      vehicleId: key,
      destination: (p0.destinationName || p0.towards || '').replace(/ (Underground|Rail|DLR) Station$/, ''),
      platform: p0.platformName,
      where,
      from: seg.from, to: seg.to, frac: +frac.toFixed(2),
      nextStation: short(g.st.get(n1.id)), nextInSec: Math.round(n1.t),
      upcoming: chain.map((c) => c.id),
      ll: ll.map((x) => +x.toFixed(5)),
      text, conf,
    });
  }
  return { feedTimestamp: new Date(feedTs).toISOString(), ageSec: Math.round((Date.now() - feedTs) / 1000), anonymousPredictions: anonymous, trains: out };
}

export async function loadLine(line, { arrivalsFile, sequenceFile, cacheDir } = {}) {
  const net = JSON.parse(fs.readFileSync(NETWORK, 'utf8'));
  let seq;
  const seqCache = cacheDir && path.join(cacheDir, `${line}_seq.json`);
  if (sequenceFile) seq = JSON.parse(fs.readFileSync(sequenceFile, 'utf8'));
  else if (seqCache && fs.existsSync(seqCache)) seq = JSON.parse(fs.readFileSync(seqCache, 'utf8'));
  else {
    seq = (await getJson(`${API}/Line/${line}/Route/Sequence/outbound`)).body;
    if (seqCache) fs.writeFileSync(seqCache, JSON.stringify(seq));
  }
  const g = buildGraph(seq, net.stations);
  const preds = arrivalsFile ? JSON.parse(fs.readFileSync(arrivalsFile, 'utf8')) : (await getJson(`${API}/Line/${line}/Arrivals`)).body;
  return { g, preds };
}

// ---------- CLI ----------
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const line = args[0] || 'victoria';
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const here = path.dirname(new URL(import.meta.url).pathname);
  const { g, preds } = await loadLine(line, {
    arrivalsFile: opt('--arrivals'), sequenceFile: opt('--sequence'), cacheDir: path.join(here, '..', 'data'),
  });
  const r = estimate(preds, g, { nowMs: opt('--arrivals') ? null : Date.now() });
  console.log(`${line}: ${r.trains.length} trains, feed timestamp ${r.feedTimestamp} (${r.ageSec}s old), ${r.anonymousPredictions} predictions without a usable vehicleId`);
  for (const t of r.trains.sort((a, b) => a.destination.localeCompare(b.destination))) {
    console.log(`  #${t.vehicleId.padEnd(15)} to ${t.destination.padEnd(22)} ${t.where}   [${t.ll.join(', ')}]  text="${t.text}"${t.conf !== 'countdown' ? '  {' + t.conf + '}' : ''}`);
  }
  if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(r, null, 1));
}
