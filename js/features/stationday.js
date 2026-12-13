// Station of the day: one station a day, the same for everyone, numbered from #1 = 2026-11-18 (the quiz daily's
// day numbers, but its own sequence). Every station gets its turn, the ghosts included: day n shows the n-th
// station of one fixed, seeded order of all of them, so nothing comes round again until all have had a day.
// The order is a weighted shuffle that brings the stations with more of a story (old names, closures, early
// openings, breaks in service, great depth) nearer the front.
//
// The card says only what the app's own data says, or what can be worked out from it: data/network.json
// (through hub.app.net) for names, dates, lines, neighbours, depth and zone; the app's ghost model for what is
// left of a closed station; data/future.json for proposals; data/ghost-videos.json (through Ghost View) for films.
// A fact the data doesn't have is left out.
//
// Cheap: nothing runs while the sheet is closed except the launcher's badge check (today's number against the
// stored list) and one timer at local midnight to refresh that badge. The order is worked out once, lazily.
// Emits 'station-of-day' { day, station (its id), name, today, first } whenever a day's card is shown.
import { isOpen, morph } from '../network.js';

const ID = 'stationday';
const DAY0 = Date.UTC(2026, 10, 18) / 864e5;    // #1
const KEY = 'sotd';                               // hub.store: the day numbers whose cards have been opened
const STRIP = 30;                                 // days shown in the collection strip
const LEAD = 6;                                   // "Watch it open" starts this many years before
const END = Infinity;
const KX = Math.cos(51.5 * Math.PI / 180) * 111320, KY = 110540;   // metres per degree (London)
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/>'
  + '<path d="M3.5 9.5h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="15" r="2.6" fill="currentColor"/></svg>';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => innerWidth <= 760;
const shown = (n) => String(n).replace(/\s*\((?:rail|dlr(?:\s*\d+)?|met|tube|lu)\)\s*$/i, '').trim();
const list = (xs) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1));
const ord = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const span = ([a, b]) => (b === END ? `${a}–today` : a === b - 1 ? `${a}` : `${a}–${b}`);
/** Very dark line colours (the Northern's black) get lifted in dark mode (stationday.css), as stats.js does. */
const dark = (hex) => {
  const v = /^#?([\da-f]{6})$/i.exec(hex || '');
  if (!v) return false;
  const c = [0, 2, 4].map((k) => parseInt(v[1].slice(k, k + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] < 0.06;
};
const strip = (html) => String(html).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

// ---------------------------------------------------------------- days (local date; #1 = 2026-11-18)
export const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayNum = (key) => { const [y, m, d] = key.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
export const dayNo = (date) => Math.max(1, dayNum(dayKey(date)) - DAY0 + 1);
const dateOf = (n) => new Date((DAY0 + n - 1) * 864e5);
const fmtDay = (n, o) => dateOf(n).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });

// ---------------------------------------------------------------- the order
function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
/** mulberry32's first number for a seed, as in quiz.js: the same on every device. */
function unit(seed) {
  let t = (seed + 0x6D2B79F5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
}
/** Merge [a, b] intervals (b null = still open, as END). */
function merge(ivs) {
  const out = [];
  for (const [a, b] of ivs.map(([a, b]) => [a, b ?? END]).sort((p, q) => p[0] - q[0])) {
    if (out.length && a <= out.at(-1)[1]) out.at(-1)[1] = Math.max(out.at(-1)[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** What the order and the cards need about every station, worked out once. Pure (Node can run it). */
export function buildModel(net) {
  const info = net.stations.map((st, i) => {
    const iv = merge(Object.values(st.o).flat());
    const first = iv[0][0], last = iv.at(-1)[1];
    const olds = (st.old || []).filter(([until]) => until > first);
    const depth = st.g === undefined ? 0 : Math.max(0, ...(st.pl || []).filter((p) => !p[4]).map((p) => st.g - p[3]));
    return { i, id: st.id, iv, first, last, closed: last !== END, olds, depth, nLines: Object.keys(st.o).length };
  });
  const weight = (s) => 1
    + (s.closed ? 3 : 0)
    + Math.min(3, s.olds.length) * 1.2
    + (s.first < 1900 ? 1.5 : 0) + (s.first <= 1870 ? 1 : 0)
    + (s.iv.length > 1 ? 1 : 0)
    + (s.nLines >= 3 ? 0.5 : 0)
    + (s.depth > 35 ? 0.8 : 0);
  // a weighted shuffle (Efraimidis–Spirakis: sort by u^(1/w)), keyed by station id so it stays put if a station is added
  const perm = info.map((s) => ({ i: s.i, id: s.id, k: Math.log(unit(hash('tube-time-machine station of the day ' + s.id))) / weight(s) }))
    .sort((a, b) => b.k - a.k || (a.id < b.id ? -1 : 1)).map((x) => x.i);
  // one station can be several records (Liverpool Street's lines, and its Elizabeth line platforms): place[i] is
  // all of i's place, the first to open first. A place has its turn at its first record's spot in the order, and
  // its later records are passed over (which moves no day before #98, the first that would have repeated one).
  const place = placesOf(net, info), had = new Set();
  const order = perm.filter((i) => !had.has(place[i][0]) && had.add(place[i][0]));
  // how many stations first opened in each year, and before it
  const byYear = new Map();
  for (const s of info) if (place[s.i][0] === s.i) byYear.set(s.first, (byYear.get(s.first) || 0) + 1);
  const years = [...byYear.keys()].sort((a, b) => a - b), before = new Map();
  let n = 0;
  for (const y of years) { before.set(y, n); n += byYear.get(y); }
  return { info, perm: order, place, byYear, before, firstYear: years[0] };
}
/** Records still open under one name within 300 m of each other are one place. (A closed one stays itself: it was
 *  another station, with its own story. The two Bethnal Greens are too far apart to be one.) */
function placesOf(net, info) {
  const place = info.map((s) => [s.i]), byName = new Map();
  const near = (i, j) => {
    const a = net.stations[i].ll, b = net.stations[j].ll;
    return Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY) < 300;
  };
  for (const s of info) {
    if (s.closed) continue;
    const name = norm(net.stations[s.i].n);
    if (!byName.has(name)) byName.set(name, []);
    const groups = byName.get(name), g = groups.find((ids) => ids.some((j) => near(s.i, j)));
    if (g) { g.push(s.i); place[s.i] = g; } else groups.push(place[s.i]);
  }
  for (const ids of new Set(place)) ids.sort((a, b) => info[a].first - info[b].first || info[b].nLines - info[a].nLines || a - b);
  return place;
}
/** The whole place record i belongs to, as one station: { ids, i (the first to open), st, s (as M.info) }. */
export function wholeOf(M, net, i) {
  const ids = M.place[i], main = ids[0];
  if (ids.length === 1) return { ids, i: main, st: net.stations[main], s: M.info[main] };
  const recs = ids.map((j) => net.stations[j]), o = {};
  for (const r of recs) for (const [line, ivs] of Object.entries(r.o)) (o[line] ||= []).push(...ivs);
  // platform levels, each against its own record's ground level (old names stay the first record's own)
  const g = recs.find((r) => r.g !== undefined)?.g;
  const pl = recs.flatMap((r) => (r.g === undefined ? [] : (r.pl || []).map(([line, a, b, lv, est]) => [line, a, b, g - (r.g - lv), est])));
  const iv = merge(Object.values(o).flat()), last = iv.at(-1)[1];
  return { ids, i: main, st: { ...recs[0], o, g, pl, z: recs.find((r) => r.z)?.z },
    s: { ...M.info[main], iv, first: iv[0][0], last, closed: last !== END, nLines: Object.keys(o).length } };
}
/** The station index for day n (1 = 2026-11-18). */
export const pickFor = (M, n) => M.perm[(((Math.round(n) - 1) % M.perm.length) + M.perm.length) % M.perm.length];

// ---------------------------------------------------------------- neighbours in a year (walking the track)
const geoCache = new WeakMap();
function prep(f) {
  let g = geoCache.get(f);
  if (g) return g;
  const P = f.c.map(([x, y]) => [x * KX, y * KY]), S = [0];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let j = 0; j < P.length; j++) {
    if (j) S.push(S[j - 1] + Math.hypot(P[j][0] - P[j - 1][0], P[j][1] - P[j - 1][1]));
    x0 = Math.min(x0, P[j][0]); x1 = Math.max(x1, P[j][0]); y0 = Math.min(y0, P[j][1]); y1 = Math.max(y1, P[j][1]);
  }
  geoCache.set(f, (g = { P, S, L: S.at(-1), bb: [x0, y0, x1, y1] }));
  return g;
}
/** The nearest point of a feature to p (metres), as { d, s: distance along it }, if within max. */
function project(g, p, max) {
  const b = g.bb;
  if (p[0] < b[0] - max || p[0] > b[2] + max || p[1] < b[1] - max || p[1] > b[3] + max) return null;
  let best = null;
  for (let j = 1; j < g.P.length; j++) {
    const [ax, ay] = g.P[j - 1], dx = g.P[j][0] - ax, dy = g.P[j][1] - ay, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2)) : 0;
    const d = Math.hypot(ax + dx * t - p[0], ay + dy * t - p[1]);
    if (!best || d < best.d) best = { d, s: g.S[j - 1] + t * (g.S[j] - g.S[j - 1]) };
  }
  return best && best.d <= max ? best : null;
}
/** The stations next to station i along each line it had in year Y: [{ id, ks: [station index] }].
 *  It walks the line's track from the station both ways, across joins between pieces of track, to the first
 *  station open on that line that year. Pure (Node can run it). */
export function neighbours(net, i, Y) {
  const st = net.stations[i], out = [];
  const lines = Object.entries(st.o).filter(([, v]) => v.some(([a, b]) => isOpen(a, b, Y))).map(([id]) => id)
    .sort((a, b) => (net.order[a] ?? 99) - (net.order[b] ?? 99));
  for (const id of lines) {
    const F = net.features.filter((f) => f.o.some(([l, a, b]) => l === id && isOpen(a, b, Y))).map(prep);
    if (!F.length) continue;
    // where the line's stations sit along each piece of track (closed stations are only roughly placed: allow more)
    const stops = F.map(() => []);
    net.stations.forEach((s, k) => {
      if (!s.o[id]?.some(([a, b]) => isOpen(a, b, Y))) return;
      const p = [s.ll[0] * KX, s.ll[1] * KY], far = k === i ? 600 : 450;
      let best = null, hit = false;
      F.forEach((g, gi) => {
        const pr = project(g, p, far);
        if (!pr) return;
        if (pr.d < 200) { stops[gi].push({ k, s: pr.s }); hit = true; }
        if (!best || pr.d < best.d) best = { gi, s: pr.s, d: pr.d };
      });
      if (!hit && best) stops[best.gi].push({ k, s: best.s });
    });
    // where pieces of track join: an end of one within 40 m of another
    const links = F.map(() => []);
    for (let a = 0; a < F.length; a++) {
      for (let b = 0; b < F.length; b++) {
        if (a === b) continue;
        for (const end of [0, F[a].P.length - 1]) {
          const pr = project(F[b], F[a].P[end], 40);
          if (!pr) continue;
          const sa = F[a].S[end];
          links[a].push({ s: sa, to: b, ts: pr.s });
          links[b].push({ s: pr.s, to: a, ts: sa });
        }
      }
    }
    const marks = F.map((_, gi) => [...stops[gi], ...links[gi]]);
    const found = new Set(), done = new Set(), queue = [];
    stops.forEach((ss, gi) => ss.forEach((x) => { if (x.k === i) queue.push([gi, x.s, 1, 0], [gi, x.s, -1, 0]); }));
    for (let steps = 0; queue.length && steps < 400; steps++) {
      const [gi, s0, dir, d0] = queue.shift();
      const key = `${gi}:${dir}:${Math.round(s0 / 20)}`;
      if (done.has(key)) continue;
      done.add(key);
      const ahead = marks[gi].filter((m) => (dir > 0 ? m.s > s0 + 1 : m.s < s0 - 1)).sort((a, b) => dir * (a.s - b.s));
      for (const m of ahead) {
        const d = d0 + Math.abs(m.s - s0);
        if (d > 25000) break;
        if (m.k !== undefined) { if (m.k === i) continue; found.add(m.k); break; }
        queue.push([m.to, m.ts, 1, d], [m.to, m.ts, -1, d]);
      }
    }
    if (found.size) out.push({ id, ks: [...found] });
  }
  return out;
}

// ---------------------------------------------------------------- the card's facts
const norm = (n) => shown(n).toLowerCase().replace(/&/g, 'and').replace(/\bst\.?\s/g, 'st ').replace(/[’'.,()-]/g, '').replace(/\s+/g, ' ').trim();

/** The card for station i: { name, status, color, lines, rows: [{ k, html }] }. deps: { net, today, events, future,
 *  ghosts (the app's Ghosts, for what is left of a closed station), allGroups }. Pure apart from those. */
export function facts(M, rec, { net, today, future = [], ghosts = null, allGroups }) {
  const { ids, i, st, s } = wholeOf(M, net, rec);   // every record of the place, as one station
  const lname = (id, y) => net.lineName(id, y);
  const nameIn = (y) => shown(net.stationName(st, y));
  const lastOpen = s.closed ? s.last - 1 : today;
  const rows = [];

  // ---- names, with years
  if (s.olds.length) {
    let from = s.first;
    const chain = s.olds.map(([until, n]) => { const r = `${esc(shown(n))} <small>${from}–${until}</small>`; from = until; return r; });
    chain.push(`${esc(shown(st.n))} <small>${s.closed ? `${from}–${s.last}` : `since ${from}`}</small>`);
    rows.push({ k: `${chain.length} names`, html: `<ol class="sd-names">${chain.map((c) => `<li>${c}</li>`).join('')}</ol>` });
  }

  // ---- opened: on which lines, and its place in the order of openings
  const firstLines = Object.entries(st.o).filter(([, v]) => v.some(([a]) => a === s.first)).map(([id]) => id)
    .sort((a, b) => (net.order[a] ?? 99) - (net.order[b] ?? 99));
  const k = M.byYear.get(s.first), before = M.before.get(s.first);
  const nth = s.first === M.firstYear ? `One of the ${k} stations the network opened with.`
    : k === 1 ? `The ${ord(before + 1)} station on the network.`
    : k === 2 ? `One of 2 stations to join the network that year: the ${ord(before + 1)} and the ${ord(before + 2)}.`
    : `One of ${k} stations to join the network that year: the ${ord(before + 1)} to the ${ord(before + k)}.`;
  rows.push({ k: 'Opened', html: `<b>${s.first}</b>, on the ${esc(list(firstLines.map((id) => lname(id, s.first))))}. ${nth}` });

  // ---- neighbours in its opening year
  try {
    const byLine = new Map();
    for (const j of ids) for (const { id, ks } of neighbours(net, j, s.first)) {
      byLine.set(id, [...new Set([...(byLine.get(id) || []), ...ks.filter((k) => !ids.includes(k))])]);
    }
    const nb = [...byLine].map(([id, ks]) => ({ id, ks })).filter((x) => x.ks.length);
    if (nb.length) {
      const one = nb.length === 1;
      rows.push({ k: `Next stops in ${s.first}`, html: nb.map(({ id, ks }) =>
        `<span class="sd-nb">${esc(list(ks.map((j) => shown(net.stationName(net.stations[j], s.first)))))}${one ? '' : ` <small>(${esc(lname(id, s.first))})</small>`}</span>`).join('') });
    }
  } catch (e) { console.warn('[stationday] neighbours:', e); }

  // ---- the lines that served it, and when
  const lines = Object.entries(st.o).map(([id, v]) => ({ id, iv: merge(v), color: net.color(id) }))
    .map((l) => ({ ...l, name: lname(l.id, l.iv.at(-1)[1] === END ? today : l.iv.at(-1)[1] - 1) }))
    .sort((a, b) => a.iv[0][0] - b.iv[0][0] || (net.order[a.id] ?? 99) - (net.order[b.id] ?? 99));
  rows.push({ k: lines.length > 1 ? 'Lines' : 'Line', html: `<ul class="sd-lines">${lines.map((l) =>
    `<li><i class="sd-sw" style="--lc:${esc(l.color)}" aria-hidden="true"></i><span>${esc(l.name)}</span> <small>${l.iv.map(span).join(', ')}</small></li>`).join('')}</ul>` });

  // ---- a break in service
  if (s.iv.length > 1) {
    const gaps = s.iv.slice(1).map(([a], j) => `${s.iv[j][1]} to ${a}`);
    rows.push({ k: 'A break', html: `None of the lines in this app called here from ${esc(list(gaps))}.` });
  }

  // ---- depth (TfL's ground and platform levels)
  if (st.g !== undefined && st.pl?.length) {
    const by = new Map();
    for (const [id, , b, lv, est] of st.pl) {
      const d = st.g - lv;
      const t = (d > 3 ? `${Math.round(d)} m below the street` : d < -3 ? `${Math.round(-d)} m above the street` : 'at street level') + (est ? ' (estimated)' : '');
      const n = lname(id, b == null ? today : b - 1);
      if (!by.has(t)) by.set(t, []);
      if (!by.get(t).includes(n)) by.get(t).push(n);
    }
    const parts = [...by.entries()];
    rows.push({ k: parts.length > 1 ? 'Platforms' : 'Platform level', html: parts.map(([t, ns]) =>
      `<span class="sd-depth">${parts.length > 1 || lines.length > 1 ? `${esc(list(ns))}: ` : ''}${esc(t)}</span>`).join('') });
  }

  // ---- fare zone (open stations)
  if (!s.closed && st.z && st.z !== 'X') rows.push({ k: 'Fare zone', html: esc(st.z) });

  // ---- closed: when, and what is left of it today
  let status = { kind: 'open', text: `Open since ${s.first}` };
  if (s.closed) {
    let gd = null;
    try { gd = ghosts?.describe(i, today, allGroups) || null; } catch (e) { console.warn('[stationday] ghost note:', e); }
    status = gd?.handover ? { kind: 'handover', text: `Left the Underground in ${s.last}` }
      : { kind: 'ghost', text: `A ghost station since ${s.last}` };
    const lastName = nameIn(lastOpen);
    rows.push({ k: gd?.handover ? 'Left these lines' : 'Closed', html: `<b>${s.last}</b>, after ${s.last - s.first} years${s.iv.length > 1 ? ' (with a break)' : ''}.`
      + (lastName !== shown(st.n) ? ` Its name by then: ${esc(lastName)}.` : '') });
    if (gd?.lines?.length) rows.push({ k: 'Today', html: gd.lines.map((l) => `<span class="sd-ctx">${l}</span>`).join('') });
  } else if (s.iv.length > 1) status = { kind: 'open', text: `Open since ${s.iv.at(-1)[0]}, first in ${s.first}` };

  // ---- proposals that would call here (open stations only, matched by name and place)
  if (!s.closed) {
    const here = future.filter((p) => (p.stations || []).some((x) => x.existing && norm(x.n) === norm(st.n)
      && Math.hypot((x.ll[0] - st.ll[0]) * KX, (x.ll[1] - st.ll[1]) * KY) < 600));
    if (here.length) rows.push({ k: here.length > 1 ? 'In proposals' : 'In a proposal', html: here.map((p) =>
      `<span class="sd-prop">${esc(p.name)} <small>${esc([p.status, p.possible?.text].filter(Boolean).join(' · '))}</small></span>`).join('') });
  }

  // ---- the timeline's headline for its opening year
  const ev = (net.events || []).find((e) => e[0] === s.first);
  if (ev) rows.push({ k: `${s.first} on the timeline`, html: esc(ev[1]) });

  const top = net.stationLines(st, lastOpen, allGroups)[0] || lines[0]?.id;
  return { i, id: st.id, ids: ids.map((j) => net.stations[j].id), name: shown(st.n), status, color: top ? net.color(top) : '#8a909b', rows, closed: s.closed };
}

/** The card as plain text (for tests and for anyone checking a fact). */
export const factsText = (c) => [`${c.name} · ${c.status.text}`, ...c.rows.map((r) => `${r.k}: ${strip(r.html.replace(/<\/(li|span)>/g, '$&; '))}`
  .replace(/(; )+$/, '').replace(/;\s*;/g, ';').replace(/\s+/g, ' ').trim())].join('\n');

// ---------------------------------------------------------------- the feature
let hub, app, M = null, S = null, SEEN = null, watch = null;
let now = () => new Date();

const model = () => M || (M = buildModel(app.net));
const today = () => dayNo(now());
const seen = () => SEEN || (SEEN = new Set((Array.isArray(hub.store.get(KEY, [])) ? hub.store.get(KEY, []) : []).filter(Number.isInteger)));
const allGroups = () => new Set(Object.keys(app.net.lines).map((id) => app.net.group(id)));
const cardFor = (n) => facts(model(), pickFor(model(), n), { net: app.net, today: app.YEAR_MAX, future: app.future?.items || [],
  ghosts: app.map2d?.opts?.ghosts || null, allGroups: allGroups() });

export default function setup(h) {
  hub = h; app = h.app;
  hub.css('css/features/stationday.css');
  hub.register({ id: ID, group: 'explore', order: 8, title: 'Station of the day', icon: ICON, blurb, open: () => open(),
    badge: () => !seen().has(today()) });
  // at local midnight a new station is waiting: let the launcher's dot know (one timer a day)
  const tick = () => { hub.refreshBadges?.(); midnight(); };
  const midnight = () => { const d = now(), next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 5); setTimeout(tick, Math.max(60e3, next - d)); };
  midnight();
  window.__tt && (window.__tt.stationday = {
    open, day: today, seen: () => [...seen()].sort((a, b) => a - b),
    pick: (n) => { const i = pickFor(model(), n); const st = app.net.stations[i]; return { day: n, i, id: st.id, name: st.n }; },
    card: (n = today()) => factsText(cardFor(n)),
    get order() { return model().perm.slice(); },
    neighbours: (i, y) => neighbours(app.net, i, y),
    setNow(f) { now = f || (() => new Date()); },
    get isOpen() { return !!S; },
  });
}

function blurb() {
  const n = today();
  if (!seen().has(n)) return `Day #${n} is ready: one station's whole story, a new one every day`;
  const got = seen().size;
  return `Today: ${shown(app.net.stations[pickFor(model(), n)].n)} · ${got} collected`;
}

function markSeen(n) {
  const s = seen(), first = !s.has(n);
  if (first) { s.add(n); hub.store.set(KEY, [...s].sort((a, b) => a - b)); hub.refreshBadges?.(); }
  return first;
}

// ---------------------------------------------------------------- the sheet
function open(n = today()) {
  if (app.state.mode === 'archive') app.setMode('map');   // sheets aren't shown over the archive
  n = Math.max(1, Math.min(today(), Math.round(+n) || today()));
  if (!S) {
    const sheet = hub.sheet({ id: ID, title: 'Station of the day', wide: true, onClose: () => { S = null; } });
    S = { sheet, n: null };
    sheet.el.classList.add('sd');
    sheet.el.addEventListener('click', onClick);
    sheet.foot.addEventListener('keydown', onStripKey);
  }
  show(n);
  S.sheet.el.querySelector('.sd-acts button')?.focus({ preventScroll: true });
}

function show(n) {
  const c = cardFor(n), t = today();
  S.n = n; S.c = c;
  const first = markSeen(n);
  const when = n === t ? 'Today' : n === t - 1 ? 'Yesterday' : fmtDay(n, { weekday: 'long' });
  S.sheet.setTitle('Station of the day');
  S.sheet.body.innerHTML = `<article class="sd-card sd-${c.status.kind}${dark(c.color) ? ' is-dk' : ''}" style="--sd-c:${esc(c.color)}" aria-labelledby="sd-name">
      <p class="sd-kicker"><span>#${n}</span> ${esc(when)}, ${esc(fmtDay(n, { day: 'numeric', month: 'long', year: 'numeric' }))}</p>
      <h3 class="sd-name" id="sd-name">${esc(c.name)}</h3>
      <p class="sd-status"><span class="sd-tag">${c.status.kind === 'open' ? 'Open' : c.status.kind === 'ghost' ? 'Ghost station' : 'Ex-Underground'}</span> ${esc(c.status.text)}</p>
      <div class="sd-acts" role="group" aria-label="Go to ${esc(c.name)}">
        <button type="button" class="sd-act is-main" data-act="go" aria-label="Take me there: fly the map to ${esc(c.name)}${c.closed ? ' in a year it was open' : ''}"><span aria-hidden="true">➜</span> Take me there</button>
        <button type="button" class="sd-act" data-act="watch" aria-label="Watch it open: play the years up to ${esc(String(wholeOf(model(), app.net, c.i).s.first))}"><span aria-hidden="true">▶</span> Watch it open</button>
        <button type="button" class="sd-act" data-act="3d" aria-label="See ${esc(c.name)} in 3D, underground"><span aria-hidden="true">◩</span> See it in 3D</button>
      </div>
      <dl class="sd-facts">${c.rows.map((r) => `<div class="sd-row"><dt>${esc(r.k)}</dt><dd>${r.html}</dd></div>`).join('')}</dl>
      <div class="sd-gv" hidden></div>
      <p class="sd-fine">Everything here is worked out from the app’s own data. Dates are when the lines in this app first and
        last called, so some stations were open on other railways before or after; “the network” counts every station on the map.
        Platform levels are TfL’s (an FOI release).</p>
    </article>`;
  S.sheet.body.scrollTop = 0;
  drawStrip();
  ghostLink(c);
  hub.emit('station-of-day', { day: n, station: c.id, name: c.name, today: n === t, first });
}

/** If Ghost View has films of this station, a way in (Ghost View fetches its own list, once). */
function ghostLink(c) {
  const gv = window.__tt?.ghostview;
  if (!gv?.load) return;
  gv.load().then((P) => {
    const p = P.find((x) => c.ids.includes(x.key));
    const box = S?.c === c && S.sheet.body.querySelector('.sd-gv');
    if (!p || !box) return;
    c.gv = p.key;
    box.hidden = false;
    box.innerHTML = `${p.story ? `<p class="sd-story"><span>From Ghost View</span> ${esc(p.story)}</p>` : ''}
      <button type="button" class="sd-act is-ghost" data-act="ghost" aria-label="Open Ghost View: ${p.videos.length} films inside ${esc(c.name)}"><span aria-hidden="true">▶</span> Step inside: ${p.videos.length} ${p.videos.length === 1 ? 'film' : 'films'} in Ghost View</button>`;
  }).catch(() => {});
}

function drawStrip() {
  const t = today(), s = seen(), M_ = model(), from = Math.max(1, t - STRIP + 1), days = [];
  for (let n = t; n >= from; n--) days.push(n);
  const got = days.filter((n) => s.has(n)).length;
  S.sheet.foot.hidden = false;
  S.sheet.foot.innerHTML = `<div class="sd-strip-head"><b>Your collection</b> <small>${got} of ${days.length} ${days.length === 1 ? 'day' : 'days'}${t > STRIP ? ` (the last ${STRIP})` : ''}</small></div>
    <ol class="sd-strip" aria-label="Stations of the day, newest first">
      <li class="sd-tile is-next" aria-label="Day ${t + 1}, tomorrow: still a secret"><span class="sd-tile-n">#${t + 1}</span><span class="sd-tile-name" aria-hidden="true">?</span><span class="sd-tile-d">Tomorrow</span></li>
      ${days.map((n) => {
        const name = shown(app.net.stations[pickFor(M_, n)].n), on = n === S.n, have = s.has(n);
        const d = n === t ? 'Today' : fmtDay(n, { day: 'numeric', month: 'short' });
        return `<li><button type="button" class="sd-tile${have ? ' is-got' : ''}${n === t ? ' is-today' : ''}" data-day="${n}" aria-pressed="${on}" tabindex="${on ? 0 : -1}"
          aria-label="Day ${n}, ${esc(d)}: ${esc(name)}${have ? ', collected' : ', not opened yet'}"><span class="sd-tile-n">#${n}${have ? '<i class="sd-got" aria-hidden="true">✓</i>' : ''}</span>
          <span class="sd-tile-name">${esc(name)}</span><span class="sd-tile-d">${esc(d)}</span></button></li>`;
      }).join('')}
    </ol>`;
  S.sheet.foot.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

function onStripKey(e) {
  const b = e.target.closest?.('.sd-tile[data-day]');
  if (!b || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const all = [...S.sheet.foot.querySelectorAll('.sd-tile[data-day]')], k = all.indexOf(b);
  const j = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : Math.max(0, Math.min(all.length - 1, k + (e.key === 'ArrowRight' ? 1 : -1)));
  e.preventDefault();
  all.forEach((x, m) => (x.tabIndex = m === j ? 0 : -1));
  all[j].focus();
}

function onClick(e) {
  if (!S) return;
  const tile = e.target.closest('.sd-tile[data-day]');
  if (tile) { show(+tile.dataset.day); S.sheet.foot.querySelector(`[data-day="${tile.dataset.day}"]`)?.focus({ preventScroll: true }); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const i = S.c.i, act = b.dataset.act;
  const run = act === 'go' ? goThere : act === 'watch' ? watchOpen : act === '3d' ? see3D : act === 'ghost' ? ghost : null;
  Promise.resolve(run?.(i)).catch((err) => { console.error('[stationday]', err); app.toast('Sorry, that didn’t work.'); });
}

// ---------------------------------------------------------------- actions
/** The year to show station i in: the year on show if it was open then, today if it's open now, else its last year. */
function yearFor(i) {
  const { s } = wholeOf(model(), app.net, i), y = app.state.year;
  if (s.iv.some(([a, b]) => a <= y && y < b)) return y;
  return s.closed ? s.last - 1 : app.YEAR_MAX;
}

/** Room the map has around the sheet and the panels (as stats.js), so the station lands where it can be seen. */
function viewPad() {
  const box = app.map2d.map.getContainer().getBoundingClientRect();
  const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect();
  const card = document.getElementById('search-card');   // the station's own card, once it's picked
  const top = Math.max(0, Math.max(rect('.topbar')?.bottom ?? box.top, card && !card.hidden ? card.getBoundingClientRect().bottom : 0) - box.top) + 24;
  let bottom = Math.max(0, box.bottom - (rect('#timeline')?.top ?? box.bottom)) + 40, left = 32, right = 32;
  const sh = S?.sheet.el.getBoundingClientRect();
  if (sh && sh.width) { if (phone()) bottom = Math.max(bottom, box.bottom - sh.top + 16); else left = Math.max(left, sh.right - box.left + 24); }
  const panel = document.getElementById('panel');
  if (panel && !phone() && !panel.classList.contains('collapsed')) right = Math.max(right, box.right - panel.getBoundingClientRect().left + 24);
  const kx = Math.min(1, (box.width - 60) / (left + right)), ky = Math.min(1, (box.height - 60) / (top + bottom));
  return { top: top * ky, bottom: bottom * ky, left: left * kx, right: right * kx };
}
function fly(i, zoom) {
  const m = app.map2d.map, ll = app.net.stations[i].ll, p = viewPad();
  const opts = { center: morph(ll[0], ll[1], app.state.morph), zoom: Math.max(zoom, Math.min(15, m.getZoom())),
    offset: [(p.left - p.right) / 2, (p.top - p.bottom) / 2], speed: 1.6 };
  if (still()) opts.duration = 0;
  try { m.flyTo(opts); } catch {}
}
/** Its part of the network switched on, if the key has it off (as the search does). */
function switchOn(i) {
  const st = app.net.stations[i], gs = [...new Set(Object.keys(st.o).map((id) => app.net.group(id)))];
  if (gs.some((g) => app.state.groups.has(g))) return;
  for (const g of gs) {
    const cb = document.querySelector(`#group-chips input[data-group="${g}"]`);
    if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); } else app.state.groups.add(g);
  }
}
function stopWatch() { if (watch) { watch.off(); clearTimeout(watch.t); clearTimeout(watch.go); watch = null; } }

async function goThere(i) {
  stopWatch(); app.stopPlay();
  const y = yearFor(i);
  if (phone()) S?.sheet.close();
  if (y !== app.state.year) app.setYear(y);
  await app.selectStation(i, { fly: false });
  if (app.state.mode === 'map') fly(i, 14);
}

async function watchOpen(i) {
  stopWatch(); app.stopPlay();
  const Y = wholeOf(model(), app.net, i).s.first, from = Math.max(app.YEAR_MIN, Y - LEAD), name = shown(app.net.stations[i].n);
  if (app.state.mode !== 'map') await app.setMode('map');
  switchOn(i);
  if (phone()) S?.sheet.close();
  app.setYear(from);
  fly(i, 13.2);
  if (from >= Y) { app.toast(`${name} opened with the network, in ${Y}.`, 3000); await app.selectStation(i, { fly: false }); return; }
  app.toast(`${name} opens in ${Y}: watch the middle of the map.`, 3000);
  const btn = document.getElementById('btn-play');
  const done = () => stopWatch();
  const arrive = () => {
    stopWatch(); app.stopPlay();
    setTimeout(async () => { await app.selectStation(i, { fly: false }); if (app.state.mode === 'map') fly(i, 13.2); }, 0);   // (its card now in view too)
  };
  const start = () => {
    if (watch?.started) return;
    watch.started = true;
    if (btn) btn.click();                              // the timeline's own Play, so its button shows Pause and works
    else { const step = () => { if (!watch) return; app.setYear(app.state.year + 1); if (watch) watch.go = setTimeout(step, 400); }; step(); }
  };
  watch = {
    started: false,
    off: hub.on('render', ({ state }) => {
      if (!watch?.started) return;
      if (state.year >= Y) arrive();
      else if (btn && !btn.classList.contains('playing')) done();   // paused, or the slider moved: leave it there
    }),
    t: setTimeout(done, 60000),
    go: 0,
  };
  // start once the map has arrived (straight away when motion is reduced)
  if (still()) start();
  else { app.map2d.map.once('moveend', () => watch && start()); watch.go = setTimeout(() => watch && start(), 2500); }
}

async function see3D(i) {
  stopWatch(); app.stopPlay();
  const y = yearFor(i), ll = app.net.stations[i].ll;
  if (phone()) S?.sheet.close();
  if (y !== app.state.year) app.setYear(y);
  try { if (app.state.mode === 'map') app.map2d.map.jumpTo({ center: morph(ll[0], ll[1], app.state.morph) }); } catch {}
  await app.selectStation(i, { fly: false });
  await app.setMode('depth');
  const D = app.getDepth?.();
  if (D?.highlight) await D.highlight(i);
}

function ghost(i) {
  const gv = window.__tt?.ghostview;
  if (gv) gv.open(S?.c.gv || app.net.stations[i].id);
}
