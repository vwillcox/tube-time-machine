// Records & stats: the network in numbers. A chart of stations and route km for every year (proposals dashed),
// record cards that fly the map to the right place and year, a "This year" summary that follows the timeline,
// and a sortable line-by-line table with sparklines.
//
// Every number is worked out from the app's own data (data/network.json through hub.app.net, and the dated
// proposals in data/future.json) the first time the sheet opens, then cached per set of railways on show.
// Nothing runs while the sheet is closed: the render listener and the resize observer live only while it's open.
// Choosing a line (Line by line, a line record, or a line in This year) highlights it on the 2D map (Map2D.highlightLine)
// through every year until "Show all lines", Esc or closing the sheet; anything else chosen lets it go.
// Emits 'stats-viewed' { section } when a section opens, and { section: 'records', record } when a record is used
// (with line: its id, when the record is a line).
import { isOpen, morph } from '../network.js';

const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 20.5h18V22H3zM4.5 12h3.2v7H4.5zm5.9-7h3.2v14h-3.2zm5.9 4h3.2v10h-3.2z"/></svg>';
const KX = Math.cos(51.5 * Math.PI / 180) * 111.32, KY = 110.54;   // km per degree, as js/network.js
const END = Infinity;                                                 // "still open"
const GROUP_NAMES = { tube: 'Underground', dlr: 'DLR', overground: 'Overground', elizabeth: 'Elizabeth line' };
const SECTIONS = [['time', 'Over time'], ['records', 'Records'], ['year', 'This year'], ['lines', 'Line by line']];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => Math.round(n).toLocaleString('en-GB');
const fkm = (k) => (k < 10 ? k.toFixed(1) : fmt(k));
const sgn = (n, f = fmt) => (n > 0 ? '+' + f(n) : n < 0 ? '−' + f(-n) : '±0');
const plural = (n, w, ws = w + 's') => `${fmt(n)} ${n === 1 ? w : ws}`;
const gkey = (groups) => [...groups].sort().join();
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => innerWidth <= 760;
const list = (xs) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1));
/** Relative luminance of a #rrggbb colour (very dark line colours get lifted in dark mode, see stats.css). */
const lum = (hex) => {
  const v = /^#?([\da-f]{6})$/i.exec(hex || '');
  if (!v) return 1;
  const c = [0, 2, 4].map((k) => parseInt(v[1].slice(k, k + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const dk = (hex) => (lum(hex) < 0.06 ? ' is-dk' : '');
const sw = (hex) => `<i class="st-sw${dk(hex)}" style="--lc:${esc(hex)}" aria-hidden="true"></i>`;

/** Merge [a, b] intervals (b null = still open). */
function merge(ivs) {
  const out = [];
  for (const [a, b] of ivs.map(([a, b]) => [a, b ?? END]).sort((p, q) => p[0] - q[0])) {
    if (out.length && a <= out.at(-1)[1]) out.at(-1)[1] = Math.max(out.at(-1)[1], b);
    else out.push([a, b]);
  }
  return out;
}
const lenKm = (c) => { let L = 0; for (let i = 1; i < c.length; i++) L += Math.hypot((c[i][0] - c[i - 1][0]) * KX, (c[i][1] - c[i - 1][1]) * KY); return L; };
const flen = new WeakMap();
const featLen = (f) => { let L = flen.get(f); if (L === undefined) flen.set(f, (L = lenKm(f.c))); return L; };

// ============================================================================ the numbers
/** Everything the sheet shows, for the railways in `groups`. Pure: no DOM (so it can be checked in Node). */
export function compute(net, groups, { today, yearMin = 1863, futureMax = 2050, future = [] } = {}) {
  const on = (id) => groups.has(net.group(id));
  const Y0 = yearMin;

  // ---- stations: their open spans on the lines on show
  const S = [];
  net.stations.forEach((st, i) => {
    const iv = merge(Object.entries(st.o).filter(([id]) => on(id)).flatMap(([, v]) => v));
    if (iv.length) S.push({ i, st, iv, first: iv[0][0], last: iv.at(-1)[1] });
  });
  const openToday = S.filter((s) => s.last === END);

  // ---- every year: stations, km, lines, and what changed
  const years = [];
  for (let y = Y0; y <= today; y++) {
    years.push({ y, st: net.countStations(y, groups), km: net.lengthKm(y, groups), lines: net.activeLineIds(y, groups),
      opened: [], reopened: [], closed: [], renamed: [] });
  }
  const at = (y) => years[y - Y0];
  for (const s of S) {
    s.iv.forEach(([a, b], k) => {
      if (at(a)) (k ? at(a).reopened : at(a).opened).push(s.i);
      if (b !== END && at(b)) at(b).closed.push(s.i);
    });
    const old = s.st.old || [];
    old.forEach(([until, name], k) => {
      if (at(until) && s.iv.some(([a, b]) => a <= until && until <= b)) at(until).renamed.push({ i: s.i, from: name, to: old[k + 1]?.[1] ?? s.st.n });
    });
  }
  years.forEach((Y, k) => {
    const prev = years[k - 1];
    Y.dst = prev ? Y.st - prev.st : Y.st;
    Y.dkm = prev ? Y.km - prev.km : Y.km;
    Y.linesNew = prev ? Y.lines.filter((id) => !prev.lines.includes(id)) : Y.lines.slice();
    Y.linesGone = prev ? prev.lines.filter((id) => !Y.lines.includes(id)) : [];
    Y.event = net.events.find((e) => e[0] === Y.y)?.[1] || null;
  });
  const now = at(today);

  // ---- proposals: the dated ones, from their estimated year (drawn dashed, always labelled as proposals)
  const dated = future.filter((p) => groups.has(p.group || net.group(p.line)) && Number.isFinite(p.possible?.year)
    && p.possible.year > today && p.possible.year <= futureMax)
    .map((p) => ({ p, year: p.possible.year, newSt: p.stations.filter((s) => !s.existing).length,
      km: (p.route || []).reduce((L, c) => L + lenKm(c), 0) }));
  const proposals = [];
  for (let y = today + 1; y <= futureMax; y++) {
    const due = dated.filter((d) => d.year <= y), here = dated.filter((d) => d.year === y);
    proposals.push({ y, st: now.st + due.reduce((n, d) => n + d.newSt, 0), km: now.km + due.reduce((n, d) => n + d.km, 0), due: here });
  }

  // ---- lines: stations and km per year, peak, depth range
  const ids = [...new Set(net.features.flatMap((f) => f.o.map((o) => o[0])))].filter(on)
    .sort((a, b) => (net.order[a] ?? 99) - (net.order[b] ?? 99));
  const N = today - Y0 + 1;
  const lines = ids.map((id) => {
    const dSt = new Float64Array(N + 1), dKm = new Float64Array(N + 1);
    const add = (d, a, b, v) => { const i = Math.max(0, a - Y0), j = Math.min(N, (b === END ? today + 1 : b) - Y0); if (i < j) { d[i] += v; d[j] -= v; } };
    for (const s of S) if (s.st.o[id]) for (const [a, b] of merge(s.st.o[id])) add(dSt, a, b, 1);
    for (const f of net.features) {
      const iv = f.o.filter((o) => o[0] === id).map((o) => [o[1], o[2]]);
      if (iv.length) for (const [a, b] of merge(iv)) add(dKm, a, b, featLen(f));
    }
    const st = [], km = [];
    // (adding and taking away lengths can leave a crumb behind: a closed line is 0 km, not "0.0")
    for (let k = 0, a = 0, b = 0; k < N; k++) { a += dSt[k]; b += dKm[k]; st.push(Math.round(a)); km.push(b > 1e-6 ? b : 0); }
    const first = net.firstYear(id);
    let end = -1;
    for (const f of net.features) for (const [lid, , b] of f.o) if (lid === id) end = Math.max(end, b ?? END);
    const pk = (arr) => arr.reduce((best, v, k) => (v > best.v + 1e-9 ? { v, y: Y0 + k } : best), { v: -1, y: null });
    const depths = [];
    for (const s of S) for (const p of s.st.pl || []) if (p[0] === id && !p[4] && s.st.g !== undefined) depths.push(s.st.g - p[3]);
    const nameYear = end === END ? today : end - 1;
    return { id, first, end, gone: end !== END && end <= today, name: net.lineName(id, nameYear), nameYear, color: net.color(id),
      st, km, now: st[N - 1], kmNow: km[N - 1], peakSt: pk(st), peakKm: pk(km),
      dMin: depths.length ? Math.min(...depths) : null, dMax: depths.length ? Math.max(...depths) : null, names: net.lines[id]?.names || [] };
  });

  return { key: gkey(groups), today, yearMin: Y0, futureMax, S, openToday, years, now, proposals, dated, lines,
    records: records(net, groups, { S, openToday, years, lines, today, Y0, at }) };
}

/** The record cards: [{ id, label, value, sub, go, rows: [{ text, note, go }], note }] (go: where the map flies). */
function records(net, groups, { S, openToday, years, lines, today, Y0, at }) {
  const R = [];
  const nm = (i, y) => net.stationName(net.stations[i], y);
  const lastOpen = (s) => (s.last === END ? today : s.last - 1);
  const st = (i, year) => ({ kind: 'station', i, year });
  const ln = (id, year) => ({ kind: 'line', id, year });
  const lname = (id, y) => net.lineName(id, y);
  const ago = (y) => today - y;

  // ---- depth (TfL's ground and platform levels; estimated levels left out)
  const plats = [];
  for (const s of S) {
    if (s.st.g === undefined) continue;
    for (const [id, a, b, lv, est] of s.st.pl || []) {
      if (!groups.has(net.group(id)) || est) continue;
      plats.push({ i: s.i, id, d: s.st.g - lv, year: b === null || b === undefined ? today : b - 1 });
    }
  }
  const perStation = (pick) => {
    const m = new Map();
    for (const p of plats) { const q = m.get(p.i); if (!q || pick(p, q)) m.set(p.i, p); }
    return [...m.values()];
  };
  const estLeftOut = S.some((s) => (s.st.pl || []).some((p) => p[4] && groups.has(net.group(p[0]))));
  const depthNote = 'Station ground level minus platform level, from TfL’s station levels (an FOI release; Underground stations only).'
    + (estLeftOut ? ' Estimated levels, such as the Elizabeth line’s, are left out.' : '');
  if (plats.length) {
    const deep = perStation((p, q) => p.d > q.d || (p.d === q.d && p.year > q.year)).sort((a, b) => b.d - a.d).slice(0, 5);
    const d0 = deep[0];
    R.push({ id: 'deepest', label: 'Deepest platform in the data', value: `${d0.d.toFixed(1)} m`,
      sub: `${esc(nm(d0.i, d0.year))}, ${esc(lname(d0.id, d0.year))}, below its street`, go: st(d0.i, d0.year),
      rows: deep.slice(1).map((p) => ({ text: esc(nm(p.i, p.year)), note: `${p.d.toFixed(1)} m · ${esc(lname(p.id, p.year))}`, go: st(p.i, p.year) })),
      note: depthNote });
    const high = perStation((p, q) => p.d < q.d || (p.d === q.d && p.year > q.year)).filter((p) => p.d < -1).sort((a, b) => a.d - b.d).slice(0, 5);
    if (high.length) {
      const h0 = high[0];
      R.push({ id: 'shallowest', label: 'Shallowest: furthest above the street', value: `${(-h0.d).toFixed(1)} m up`,
        sub: `${esc(nm(h0.i, h0.year))}, ${esc(lname(h0.id, h0.year))}: its platform is above the station’s ground level`, go: st(h0.i, h0.year),
        rows: high.slice(1).map((p) => ({ text: esc(nm(p.i, p.year)), note: `${(-p.d).toFixed(1)} m up · ${esc(lname(p.id, p.year))}`, go: st(p.i, p.year) })),
        note: depthNote + ' Each station has one ground level, so platforms on a viaduct or embankment come out above it.' });
    }
  }

  // ---- oldest still open
  if (openToday.length) {
    const y0 = Math.min(...openToday.map((s) => s.first));
    const old = openToday.filter((s) => s.first === y0).sort((a, b) => nm(a.i, today).localeCompare(nm(b.i, today)));
    const gaps = old.filter((s) => s.iv.length > 1).length;
    R.push({ id: 'oldest', label: 'Oldest stations still open', value: String(y0),
      sub: `${plural(old.length, 'station')} first opened in ${y0} and still open today${gaps ? ` (${gaps} with a break in between)` : ''}`,
      go: st(old[0].i, y0),
      rows: old.map((s) => ({ text: esc(nm(s.i, y0)) + (nm(s.i, y0) !== nm(s.i, today) ? ` <small>now ${esc(nm(s.i, today))}</small>` : ''),
        note: (s.iv.length > 1 ? 'with a break · ' : '') + plural(net.stationLines(s.st, today, groups).length, 'line') + ' today',
        go: st(s.i, y0) })) });
  }

  // ---- most renamed
  // (only renamings while it was on the lines on show)
  const olds = (s) => (s.st.old || []).filter(([until]) => until > s.first && until <= today);
  const ren = S.filter((s) => olds(s).length).sort((a, b) => olds(b).length - olds(a).length || a.first - b.first);
  if (ren.length) {
    const top = ren.filter((s) => olds(s).length === olds(ren[0]).length);
    const chain = (s) => {
      const names = [...olds(s).map(([until, n]) => ({ n, until })), { n: s.st.n, until: null }];
      let from = s.first;
      return names.map(({ n, until }) => { const r = { n, from, until }; from = until ?? from; return r; });
    };
    const c = chain(top[0]);
    // counted as renamings, not names: a name can come back (Embankment was "Charing Cross" twice)
    R.push({ id: 'renamed', label: 'Most renamed station', value: plural(c.length - 1, 'renaming'),
      sub: `${esc(top[0].st.n)}${top.length > 1 ? ` (tied with ${esc(list(top.slice(1).map((s) => s.st.n)))})` : ''}`,
      go: st(top[0].i, c[0].from),
      rows: c.map((r) => ({ text: esc(r.n), note: r.until ? `${r.from}–${r.until}` : `since ${r.from}`,
        go: st(top[0].i, Math.max(r.from, top[0].first)) })) });
  }

  // ---- most lines at one station
  const cnt = (s, y) => net.stationLines(s.st, y, groups);
  const nowLines = openToday.map((s) => ({ s, ids: cnt(s, today) })).sort((a, b) => b.ids.length - a.ids.length);
  if (nowLines.length) {
    const best = nowLines.filter((x) => x.ids.length === nowLines[0].ids.length);
    let peak = null;   // the most lines any station has had at once, in any year
    for (const s of S) {
      for (const y of new Set(s.iv.length ? Object.entries(s.st.o).filter(([id]) => groups.has(net.group(id))).flatMap(([, v]) => v.map((iv) => iv[0])) : [])) {
        if (y > today) continue;
        const n = cnt(s, y).length;
        if (!peak || n > peak.n) peak = { s, y, n };
      }
    }
    const rows = best.map((x) => ({ text: esc(nm(x.s.i, today)), note: x.ids.map((id) => esc(lname(id, today).replace(/ line$/, ''))).join(', '), go: st(x.s.i, today) }));
    if (peak && peak.n > best[0].ids.length) rows.push({ text: `Record: ${esc(nm(peak.s.i, peak.y))}`, note: `${peak.n} lines in ${peak.y}`, go: st(peak.s.i, peak.y) });
    R.push({ id: 'mostlines', label: 'Most lines at one station', value: plural(best[0].ids.length, 'line'),
      sub: `${esc(list(best.map((x) => nm(x.s.i, today))))}, today`, go: st(best[0].s.i, today), rows,
      note: 'Counting only the lines in this app, as the map shows them.' });
  }

  // ---- longest and shortest lines
  const live = lines.filter((l) => !l.gone && l.now > 0);
  if (live.length) {
    const by = (f, dir) => live.slice().sort((a, b) => dir * (f(a) - f(b)))[0];
    const mostSt = by((l) => l.now, -1), fewSt = by((l) => l.now, 1), longKm = by((l) => l.kmNow, -1), shortKm = by((l) => l.kmNow, 1);
    const peakSt = lines.slice().sort((a, b) => b.peakSt.v - a.peakSt.v)[0], peakKm = lines.slice().sort((a, b) => b.peakKm.v - a.peakKm.v)[0];
    // the line that has shrunk most from its peak (stations)
    const shrunk = live.map((l) => ({ l, lost: l.peakSt.v - l.now })).sort((a, b) => b.lost - a.lost)[0];
    const rows = [
      { text: `Most stations: ${esc(mostSt.name)}`, note: `${mostSt.now} today`, go: ln(mostSt.id, today) },
      { text: `Fewest stations: ${esc(fewSt.name)}`, note: `${fewSt.now} today`, go: ln(fewSt.id, today) },
      { text: `Shortest: ${esc(shortKm.name)}`, note: `${fkm(shortKm.kmNow)} km today`, go: ln(shortKm.id, today) },
      { text: `Most stations ever: ${esc(lname(peakSt.id, peakSt.peakSt.y))}`, note: `${peakSt.peakSt.v} in ${peakSt.peakSt.y}`, go: ln(peakSt.id, peakSt.peakSt.y) },
      { text: `Longest ever: ${esc(lname(peakKm.id, peakKm.peakKm.y))}`, note: `${fkm(peakKm.peakKm.v)} km in ${peakKm.peakKm.y}`, go: ln(peakKm.id, peakKm.peakKm.y) },
    ];
    if (shrunk && shrunk.lost > 0) rows.push({ text: `Shrunk most: ${esc(shrunk.l.name)}`, note: `${shrunk.l.peakSt.v} stations in ${shrunk.l.peakSt.y}, ${shrunk.l.now} today`, go: ln(shrunk.l.id, shrunk.l.peakSt.y) });
    R.push({ id: 'lines', label: 'Longest line today', value: `${fkm(longKm.kmNow)} km`, sub: `${esc(longKm.name)}, ${longKm.now} stations`, go: ln(longKm.id, today), rows,
      note: 'Route km along the line’s own track; where lines share track, each counts it.' });
  }

  // ---- busiest years for openings, and the biggest losses
  const byOpen = years.filter((Y) => Y.opened.length).sort((a, b) => b.opened.length - a.opened.length || a.y - b.y);
  if (byOpen.length) {
    const t = byOpen[0];
    const via = [...new Set(t.opened.flatMap((i) => Object.keys(net.stations[i].o).filter((id) => { const v = net.stations[i].o[id]; return groups.has(net.group(id)) && v.some(([a]) => a === t.y); })))];
    const takeover = via.some((id) => ['overground', 'tflrail'].includes(id) || net.group(id) === 'overground');
    const kmTop = years.slice(1).sort((a, b) => b.dkm - a.dkm)[0];
    R.push({ id: 'busiest', label: 'Busiest year for new stations', value: String(t.y),
      sub: `${plural(t.opened.length, 'station')} joined, on the ${esc(list(via.map((id) => lname(id, t.y))))}`, go: { kind: 'year', year: t.y, fit: t.opened },
      rows: [...byOpen.slice(1, 4).map((Y) => ({ text: String(Y.y), note: plural(Y.opened.length, 'station'), go: { kind: 'year', year: Y.y, fit: Y.opened } })),
        { text: `Most route added: ${kmTop.y}`, note: `${sgn(kmTop.dkm)} km`, go: { kind: 'year', year: kmTop.y } }],
      note: 'Counted from the year each station first joined the lines on show.'
        + (takeover ? ' Overground and TfL Rail mostly took over stations that were already open on National Rail.' : '') });
  }
  const byClose = years.filter((Y) => Y.closed.length).sort((a, b) => b.closed.length - a.closed.length || a.y - b.y);
  if (byClose.length) {
    const t = byClose[0];
    R.push({ id: 'losses', label: 'Most stations lost in a year', value: String(t.y),
      sub: `${plural(t.closed.length, 'station')} left the lines on show: ${t.closed.length > 4
        ? `${esc(t.closed.slice(0, 3).map((i) => nm(i, t.y - 1)).join(', '))} and ${t.closed.length - 3} more`
        : esc(list(t.closed.map((i) => nm(i, t.y - 1))))}`,
      go: { kind: 'year', year: t.y - 1, fit: t.closed },
      rows: byClose.slice(1, 4).map((Y) => ({ text: String(Y.y), note: plural(Y.closed.length, 'station'), go: { kind: 'year', year: Y.y - 1, fit: Y.closed } })),
      note: 'A station that left the lines on show may have stayed open for other trains.' });
  }

  // ---- gone the longest, and the shortest-lived
  const gone = S.filter((s) => s.last !== END && s.last <= today).sort((a, b) => a.last - b.last || a.first - b.first);
  if (gone.length) {
    const g0 = gone[0];
    R.push({ id: 'longestclosed', label: 'Gone the longest', value: `${ago(g0.last)} years`,
      // `last` is the year it shut (as in the other records), so it can still have run for part of that year
      sub: `${esc(nm(g0.i, g0.last - 1))}, closed in ${g0.last}`, go: st(g0.i, g0.last - 1),
      rows: gone.slice(1, 6).map((s) => ({ text: esc(nm(s.i, s.last - 1)), note: `gone since ${s.last}`, go: st(s.i, s.last - 1) })),
      note: `${plural(gone.length, 'station')} in the data have left these lines. Some, like those handed over to British Rail, may still see trains; the data only follows these lines.` });
    const life = gone.map((s) => ({ s, yrs: s.iv.reduce((n, [a, b]) => n + b - a, 0) })).sort((a, b) => a.yrs - b.yrs || a.s.first - b.s.first);
    const l0 = life[0];
    R.push({ id: 'shortestlived', label: 'Shortest-lived station', value: plural(l0.yrs, 'year'),
      sub: `${esc(nm(l0.s.i, l0.s.first))}, open ${l0.s.iv.map(([a, b]) => `${a}–${b}`).join(', ')}`, go: st(l0.s.i, l0.s.first),
      rows: life.slice(1, 4).map(({ s, yrs }) => ({ text: esc(nm(s.i, s.first)), note: `${plural(yrs, 'year')}, ${s.first}–${s.last}`, go: st(s.i, s.first) })),
      note: 'Years open, counted to the year it closed; only stations that have closed.' });
  }

  // ---- away and back
  const back = S.filter((s) => s.iv.length > 1).map((s) => {
    let best = null;
    for (let k = 1; k < s.iv.length; k++) { const g = s.iv[k][0] - s.iv[k - 1][1]; if (!best || g > best.g) best = { g, from: s.iv[k - 1][1], to: s.iv[k][0] }; }
    return { s, ...best };
  }).filter((x) => x.to <= today).sort((a, b) => b.g - a.g || a.from - b.from);
  if (back.length) {
    const b0 = back[0], same = back.filter((x) => x.from === b0.from && x.to === b0.to);
    const ret = [...new Set(same.flatMap((x) => Object.entries(x.s.st.o).filter(([id, v]) => groups.has(net.group(id)) && v.some(([a]) => a === b0.to)).map(([id]) => id)))];
    R.push({ id: 'awayandback', label: 'Longest away and back', value: plural(b0.g, 'year'),
      sub: `${same.length > 3 ? `${esc(same.slice(0, 3).map((x) => nm(x.s.i, b0.to)).join(', '))} and ${same.length - 3} more` : esc(list(same.map((x) => nm(x.s.i, b0.to))))}: left in ${b0.from}, back in ${b0.to}${ret.length ? ` with the ${esc(list(ret.map((id) => lname(id, b0.to))))}` : ''}`,
      go: st(b0.s.i, b0.to),
      rows: same.slice(0, 6).map((x) => ({ text: esc(nm(x.s.i, b0.to)), note: `${b0.from}–${b0.to}`, go: st(x.s.i, b0.from - 1) })),
      note: 'Time away from the lines on show; the station may have stayed open for other trains in between.' });
  }

  // ---- lines that no longer exist
  const gl = lines.filter((l) => l.gone).sort((a, b) => a.end - b.end);
  if (gl.length) {
    const rows = gl.map((l) => {
      // what next ran on its track (the first year anything did): the line that took over most of it
      const mine = net.features.filter((f) => f.o.some(([id, a, b]) => id === l.id && isOpen(a, b, l.end - 1)));
      let share = new Map(), when = l.end;
      for (; when <= today && !share.size; when++) {
        for (const f of mine) for (const id of net.active(f, when, groups)) share.set(id, (share.get(id) || 0) + featLen(f));
      }
      when--;
      const top = [...share.entries()].sort((a, b) => b[1] - a[1])[0];
      const then = top ? `→ ${esc(lname(top[0], when).replace(/ \(Overground\)$/, ''))}${share.size > 1 ? ' and more' : ''}${when > l.end ? ` from ${when}` : ''}`
        : 'its track left these lines';
      return { text: `${sw(l.color)}${esc(l.name)}`, note: `${l.first}–${l.end} · ${then}`, go: ln(l.id, l.end - 1) };
    });
    R.push({ id: 'gonelines', label: 'Lines that no longer exist', value: String(gl.length),
      sub: 'Railways and lines that ran under their own name, then ended or were merged', go: rows[0].go, rows,
      note: '“→” names the line that next ran on most of its track, as far as the data shows.' });
  }

  // ---- compass points, today
  if (openToday.length) {
    const ex = (f) => openToday.reduce((b, s) => (f(s) > f(b) ? s : b));
    const pts = [['Northernmost', ex((s) => s.st.ll[1])], ['Southernmost', ex((s) => -s.st.ll[1])], ['Easternmost', ex((s) => s.st.ll[0])], ['Westernmost', ex((s) => -s.st.ll[0])]];
    R.push({ id: 'compass', label: 'Ends of the network today', value: esc(nm(pts[0][1].i, today)), sub: 'Northernmost station open today',
      go: st(pts[0][1].i, today), rows: pts.slice(1).map(([k, s]) => ({ text: esc(nm(s.i, today)), note: k, go: st(s.i, today) })) });
  }

  // ---- names
  if (openToday.length) {
    const letters = (s) => (nm(s.i, today).match(/\p{L}/gu) || []).length;
    const sorted = openToday.slice().sort((a, b) => letters(b) - letters(a) || nm(a.i, today).localeCompare(nm(b.i, today)));
    const lo = letters(sorted.at(-1)), shortest = sorted.filter((s) => letters(s) === lo);
    R.push({ id: 'names', label: 'Longest station name', value: `${letters(sorted[0])} letters`, sub: esc(nm(sorted[0].i, today)), go: st(sorted[0].i, today),
      rows: [...sorted.slice(1, 3).map((s) => ({ text: esc(nm(s.i, today)), note: `${letters(s)} letters`, go: st(s.i, today) })),
        ...shortest.slice(0, 4).map((s) => ({ text: `Shortest: ${esc(nm(s.i, today))}`, note: `${lo} letters`, go: st(s.i, today) }))],
      note: 'Letters only, not spaces or punctuation; stations open today.' });
  }

  // ---- the longest wait between new stations
  const oy = years.filter((Y) => Y.opened.length).map((Y) => Y.y);
  let wait = null;
  for (let k = 1; k < oy.length; k++) if (!wait || oy[k] - oy[k - 1] > wait.g) wait = { g: oy[k] - oy[k - 1], a: oy[k - 1], b: oy[k] };
  if (wait && wait.g > 1) {
    R.push({ id: 'drought', label: 'Longest wait for a new station', value: plural(wait.g - 1, 'year'),
      sub: `No station joined between ${wait.a} and ${wait.b}`, go: { kind: 'year', year: wait.b, fit: at(wait.b)?.opened },
      rows: (at(wait.b)?.opened || []).slice(0, 4).map((i) => ({ text: esc(nm(i, wait.b)), note: `joined ${wait.b}`, go: st(i, wait.b) })) });
  }

  // ---- most renamed line
  const ln2 = lines.filter((l) => l.names.length > 1).sort((a, b) => b.names.length - a.names.length || a.first - b.first);
  if (ln2.length) {
    const top = ln2.filter((l) => l.names.length === ln2[0].names.length);
    R.push({ id: 'linenames', label: 'Most renamed line', value: plural(top[0].names.length, 'name'),
      sub: esc(list(top.map((l) => l.name))), go: ln(top[0].id, Math.min(today, top[0].end - 1)),
      rows: top.flatMap((l) => l.names.map(([y, n], k) => ({ text: `${sw(l.color)}${esc(n)}`,
        note: `from ${Math.max(y, l.first)}`, go: ln(l.id, Math.min(Math.max(y, l.first), l.end === END ? today : l.end - 1)) }))) });
  }
  return R;
}

// ============================================================================ the sheet
let hub = null;
let S = null;               // the open sheet's state; null when closed
const cache = new Map();    // groups key -> computed model

export default function setup(h) {
  hub = h;
  hub.css('css/features/stats.css');
  hub.register({ id: 'stats', group: 'explore', order: 25, title: 'Records & stats', icon: ICON,
    blurb: 'Deepest, oldest, shortest-lived: the network in numbers, year by year', open });
  // Esc lets go of a highlighted line first, then closes the sheet as usual: this listener is added before any
  // sheet's own (also on window, capturing), so it sees the key first, and the sheet's leaves a handled key alone
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !S?.line) return;
    if (e.target.closest?.('input, textarea, select') && e.target.value) return;   // Esc clears a field first
    if (document.querySelector('.hub-launch:not([hidden])')) return;               // the launcher's own Esc
    e.preventDefault();
    setLine(null, true);
  }, true);
}

function model() {
  const a = hub.app, k = gkey(a.state.groups);
  let m = cache.get(k);
  if (!m) {
    if (cache.size > 6) cache.clear();
    m = compute(a.net, a.state.groups, { today: a.YEAR_MAX, yearMin: a.YEAR_MIN, futureMax: a.FUTURE_MAX, future: a.future?.items || [] });
    cache.set(k, m);
  }
  return m;
}

function open(section) {
  const sheet = hub.sheet({ id: 'stats', title: 'Records & stats', wide: true, onClose: close });
  const tab = section || hub.store.get('stats-tab', 'time');
  S = { sheet, tab: SECTIONS.some(([k]) => k === tab) ? tab : 'time', m: null, go: [], hover: null, year: hub.app.state.year, key: gkey(hub.app.state.groups),
    sort: hub.store.get('stats-sort', { k: 'order', dir: 1 }), offs: [] };
  sheet.body.innerHTML = `<div class="st-tabs" role="tablist" aria-label="Sections">${SECTIONS.map(([k, t]) =>
    `<button type="button" role="tab" id="st-tab-${k}" data-tab="${k}" aria-controls="st-pane" aria-selected="false">${t}</button>`).join('')}</div>
    <div class="st-pane" id="st-pane" role="tabpanel"></div>`;
  sheet.body.addEventListener('click', onClick);
  // on a phone the sheet folds down to its title bar while the map shows a record; this brings it back
  const back = document.createElement('button');
  back.type = 'button'; back.className = 'st-expand'; back.textContent = 'Show stats';
  back.addEventListener('click', () => peek(false));
  sheet.el.querySelector('.hub-sheet-x').before(back);
  sheet.el.querySelector('.hub-sheet-head h2').addEventListener('click', () => peek(false));
  // while a line is highlighted on the map: which one, and the way back to all of them. Under the title bar, so it
  // stays in view while a phone's sheet is folded down to that bar.
  S.bar = document.createElement('div');
  S.bar.className = 'st-hl'; S.bar.hidden = true;
  S.bar.innerHTML = '<span class="st-hl-txt"></span><button type="button" class="st-hl-all">Show all lines</button>';
  S.bar.querySelector('.st-hl-all').addEventListener('click', () => setLine(null, true));
  sheet.el.querySelector('.hub-sheet-head').after(S.bar);
  sheet.body.querySelector('.st-tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();   // otherwise the app's own arrow keys step the year as well
    const k = SECTIONS.findIndex(([t]) => t === S.tab), n = SECTIONS[(k + (e.key === 'ArrowRight' ? 1 : SECTIONS.length - 1)) % SECTIONS.length][0];
    show(n); sheet.body.querySelector(`[data-tab="${n}"]`).focus();
  });
  S.offs.push(hub.on('render', onRender));
  let rt = 0;
  // only the width shapes the chart: redrawing for a change of height (a fraction of a pixel is enough to be told of
  // one) would drop the keyboard's focus and the crosshair with it
  const ro = new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => {
    const host = S?.tab === 'time' && S.sheet.body.querySelector('.st-chart');
    if (host && host.clientWidth && Math.max(260, host.clientWidth) !== S.chart?.W) drawChart();
  }, 80); });
  ro.observe(sheet.body);
  S.offs.push(() => { ro.disconnect(); clearTimeout(rt); });
  try { S.m = model(); } catch (e) { console.error('[stats]', e); sheet.body.querySelector('.st-pane').innerHTML = '<p class="st-empty">Sorry, the numbers could not be worked out.</p>'; return; }
  show(S.tab);
}

function close() {
  if (!S) return;
  if (S.line) hub.app.map2d.highlightLine(null);
  S.offs.forEach((f) => f());
  S = null;
}

function show(tab, viewed = true) {
  S.tab = tab;
  hub.store.set('stats-tab', tab);
  for (const b of S.sheet.body.querySelectorAll('.st-tabs [role="tab"]')) {
    const on = b.dataset.tab === tab;
    b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1;
  }
  const pane = S.sheet.body.querySelector('.st-pane');
  pane.setAttribute('aria-labelledby', 'st-tab-' + tab);
  S.go = [];
  pane.innerHTML = tab === 'time' ? paneTime() : tab === 'records' ? paneRecords() : tab === 'year' ? paneYear() : paneLines();
  if (tab === 'time') {
    drawChart();
    const det = pane.querySelector('.st-table-wrap');   // the chart's table twin, built when first opened
    det?.addEventListener('toggle', () => { if (det.open && !det.querySelector('table')) det.querySelector('.st-yt').innerHTML = yearTable(); });
  }
  S.sheet.body.scrollTop = 0;
  if (viewed) hub.emit('stats-viewed', { section: tab });
}

/** Called after every redraw of the app while the sheet is open: follow the year and the railways on show. */
function onRender({ state }) {
  if (!S) return;
  // the highlighted line's stations, in the same task as the map's own update (only a check unless they've changed)
  if (S.line) { hub.app.map2d.highlightLine(S.line); lineBar(); }
  const k = gkey(state.groups);
  if (k !== S.key) { S.key = k; S.year = state.year; S.m = model(); show(S.tab, false); return; }
  if (state.year === S.year) return;
  S.year = state.year;
  if (S.tab === 'year') {
    S.go = [];
    S.sheet.body.querySelector('.st-pane').innerHTML = paneYear();
  } else if (S.tab === 'time') {
    markYear();
    if (S.hover === null) readout(state.year);
  }
}

const goRef = (go) => (S.go.push(go), S.go.length - 1);
const groupNote = () => {
  const g = [...hub.app.state.groups].map((x) => GROUP_NAMES[x] || x);
  return `<p class="st-scope">Counting the ${esc(list(g))}, as switched on in the map’s key.</p>`;
};

function onClick(e) {
  const t = e.target.closest('[data-tab],[data-go],[data-sort],[data-step]');
  if (!t || !S) return;
  if (t.dataset.tab) return show(t.dataset.tab);
  if (t.dataset.sort) {
    const k = t.dataset.sort;
    S.sort = { k, dir: S.sort.k === k ? -S.sort.dir : (k === 'order' || k === 'first' ? 1 : -1) };
    hub.store.set('stats-sort', S.sort);
    S.go = [];
    S.sheet.body.querySelector('.st-pane').innerHTML = paneLines();
    S.sheet.body.querySelector(`[data-sort="${k}"]`)?.focus();
    return;
  }
  if (t.dataset.step) return hub.app.setYear(hub.app.state.year + +t.dataset.step);
  const go = S.go[+t.dataset.go];
  if (go) {
    if (t.dataset.rec) hub.emit('stats-viewed', { section: 'records', record: t.dataset.rec, ...(go.kind === 'line' ? { line: go.id } : {}) });
    goTo(go);
  }
}

// ---------------------------------------------------------------------------- flying the map
function viewPad() {
  const box = hub.app.map2d.map.getContainer().getBoundingClientRect();
  const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect();
  const top = Math.max(0, (rect('.topbar')?.bottom ?? box.top) - box.top) + 24;
  let bottom = Math.max(0, box.bottom - (rect('#timeline')?.top ?? box.bottom)) + 40, left = 32, right = 32;
  const sh = S?.sheet.el.getBoundingClientRect();
  if (sh && sh.width) {
    if (phone()) bottom = Math.max(bottom, box.bottom - sh.top + 16);
    else left = Math.max(left, sh.right - box.left + 24);
  }
  const panel = document.getElementById('panel');
  if (panel && !phone() && !panel.classList.contains('collapsed')) right = Math.max(right, box.right - panel.getBoundingClientRect().left + 24);
  const kx = Math.min(1, (box.width - 60) / (left + right)), ky = Math.min(1, (box.height - 60) / (top + bottom));
  return { top: top * ky, bottom: bottom * ky, left: left * kx, right: right * kx };
}

function peek(on) {
  if (!S) return;
  S.sheet.el.classList.toggle('st-peek', on);
  if (!on && S.tab === 'time') drawChart();
}

async function goTo(go) {
  const a = hub.app, m = a.map2d.map;
  if (phone()) peek(true);
  a.setYear(go.year);
  setLine(go.kind === 'line' ? go.id : null);
  if (go.kind === 'station') {
    await a.selectStation(go.i, { fly: false });
    const ll = a.net.stations[go.i].ll, p = viewPad();
    // centred in the part of the map that the sheet and panels leave free (an offset, so the map's padding stays as it was)
    const opts = { center: morph(ll[0], ll[1], a.state.morph), zoom: Math.max(13.6, m.getZoom()), offset: [(p.left - p.right) / 2, (p.top - p.bottom) / 2], speed: 1.6 };
    if (still()) opts.duration = 0;
    try { m.flyTo(opts); } catch {}
  } else if (go.kind === 'line') {
    if (a.state.mode === 'archive') await a.setMode('map');
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const f of a.net.features) {
      if (!f.o.some(([id, p, q]) => id === go.id && isOpen(p, q, go.year))) continue;
      for (const c of f.c) { const [x, y] = morph(c[0], c[1], a.state.morph); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    if (x0 < x1) try { m.fitBounds([[x0, y0], [x1, y1]], { padding: viewPad(), maxZoom: 13.5, duration: still() ? 0 : 1000 }); } catch {}
    a.toast(`${a.net.lineName(go.id, go.year)} in ${go.year}`, 2600);
  } else {
    if (go.fit?.length) {   // the stations that opened (or went) that year
      if (a.state.mode === 'archive') await a.setMode('map');
      const pts = go.fit.map((i) => a.net.stations[i].ll).map((ll) => morph(ll[0], ll[1], a.state.morph));
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      try { m.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: viewPad(), maxZoom: 13, duration: still() ? 0 : 1000 }); } catch {}
    }
    a.toast(`${go.year}`, 1600);
  }
}

// ---------------------------------------------------------------------------- a line highlighted on the map
/** Highlight line id on the 2D map, through every year until it's let go; null shows every line again.
 *  refocus: the bar's button is going away, so move the focus to the line's own row (or the tab) instead. */
function setLine(id, refocus = false) {
  if (!S || (S.line ?? null) === id) return;
  const was = S.line;
  S.line = id;
  hub.app.map2d.highlightLine(id);
  lineBar();
  if (id === null && refocus) {
    // the first of these on screen (a phone's sheet folded to its title bar shows only the last two)
    const k = S.go.findIndex((g) => g.kind === 'line' && g.id === was), q = (sel, r = S.sheet.el) => r.querySelector(sel);
    [q(`[data-go="${k}"]`, S.sheet.body), q('.st-tabs [aria-selected="true"]'), q('.st-expand'), q('.hub-sheet-x')]
      .find((el) => el?.getClientRects().length)?.focus();
  }
}

/** The bar under the title: the line by its name in the year on show, or that it isn't on the map that year. */
function lineBar() {
  if (!S?.bar) return;
  S.bar.hidden = !S.line;
  if (!S.line) return;
  const a = hub.app, y = a.state.year, name = a.net.lineName(S.line, y);
  const on = a.net.activeLineIds(y, a.state.groups).includes(S.line);
  const html = `${sw(a.net.color(S.line))}<span><b>${esc(name)}</b> ${on ? 'highlighted' : `isn’t on the map in ${y}`}</span>`;
  if (html === S.barHtml) return;
  S.barHtml = html;
  S.bar.querySelector('.st-hl-txt').innerHTML = html;
  S.bar.querySelector('.st-hl-all').setAttribute('aria-label', `Show all lines, not just the ${name}`);
}

// ---------------------------------------------------------------------------- Over time
function paneTime() {
  const m = S.m, now = m.now;
  const ever = m.S.length, gone = m.S.filter((s) => s.last !== END).length;
  const tile = (k, v, d = '') => `<div class="st-tile"><span class="st-tile-k">${k}</span><span class="st-tile-v">${v}</span>${d ? `<span class="st-tile-d">${d}</span>` : ''}</div>`;
  return `<div class="st-tiles">
      ${tile('Stations today', fmt(now.st), `of ${fmt(ever)} ever`)}
      ${tile('Route km today', fmt(now.km))}
      ${tile('Lines today', now.lines.length, `${m.lines.length} in all`)}
      ${tile('Gone', fmt(gone), 'stations no longer on these lines')}
    </div>
    <div class="st-readout" aria-live="polite"></div>
    <div class="st-chart"></div>
    <p class="st-legend"><span class="st-lg"><span class="st-key st-key-solid"></span>Recorded network</span>
      <span class="st-lg"><span class="st-key st-key-dash"></span>Proposals with an estimated date, if each opened then (not commitments)</span>
      <span class="st-lg"><span class="st-key st-key-dot"></span>Biggest jumps</span>
      <span class="st-lg"><span class="st-key st-key-ring"></span>Biggest losses</span></p>
    <p class="st-hint">${phone() ? 'Drag across the chart to read any year; tap to go there on the map.' : 'Hover or drag to read any year; click to go there on the map. Arrow keys work too.'}</p>
    ${groupNote()}
    <details class="st-table-wrap"><summary>Every year as a table</summary><div class="st-yt"></div></details>`;
}

const point = (y) => (y <= S.m.today ? S.m.years[y - S.m.yearMin] : S.m.proposals[y - S.m.today - 1]);

function readout(y) {
  const el = S?.sheet.body.querySelector('.st-readout');
  if (!el) return;
  const p = point(Math.max(S.m.yearMin, Math.min(S.m.futureMax, y)));
  if (!p) return;
  const prev = point(p.y - 1);
  const fut = p.y > S.m.today;
  const ch = (d, f) => (prev && Math.abs(d) >= 0.05 ? `<span class="st-d">${sgn(d, f)}</span>` : '');
  el.innerHTML = `<b>${p.y}</b>${fut ? '<span class="st-tag">proposals</span>' : ''}
    <span><b>${fmt(p.st)}</b> stations ${ch(p.st - (prev?.st ?? 0), fmt)}</span>
    <span><b>${fmt(p.km)}</b> km ${ch(p.km - (prev?.km ?? 0), (v) => (v < 1 ? v.toFixed(1) : fmt(v)))}</span>
    ${p.y === hub.app.state.year ? '<span class="st-on">on the map</span>' : ''}`;
}

function drawChart() {
  const host = S?.sheet.body.querySelector('.st-chart');
  if (!host) return;
  const m = S.m, W = Math.max(260, host.clientWidth), small = W < 400;
  const L = 38, R = 10, T = 16, H1 = small ? 104 : 124, GAP = 22, H2 = small ? 78 : 92, XB = 20;
  const HT = T + H1 + GAP + H2 + XB;
  const xa = m.yearMin, xb = m.futureMax;
  const x = (y) => L + ((y - xa) / (xb - xa)) * (W - L - R);
  const all = [...m.years, ...m.proposals];
  const nice = (v) => { const raw = v / 3, p = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw); return s; };
  const panel = (key, top, h) => {
    const max = Math.max(...all.map((p) => p[key])), step = nice(max), ymax = Math.ceil(max / step) * step;
    const y = (v) => top + h - (v / ymax) * h;
    const ticks = []; for (let v = 0; v <= ymax + 1e-9; v += step) ticks.push(v);
    return { y, ticks, top, h };
  };
  const P1 = panel('st', T, H1), P2 = panel('km', T + H1 + GAP, H2);
  const path = (pts, P, key) => pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.y).toFixed(1)},${P.y(p[key]).toFixed(1)}`).join('');
  const past = m.years, fut = [m.now, ...m.proposals];
  const area = (P, key) => `${path(past, P, key)}L${x(m.today).toFixed(1)},${P.top + P.h}L${x(xa)},${P.top + P.h}Z`;
  const grid = (P, unit) => P.ticks.map((v) => `<line class="st-grid" x1="${L}" x2="${W - R}" y1="${P.y(v)}" y2="${P.y(v)}"/>`
    + `<text class="st-tick" x="${L - 6}" y="${P.y(v) + 3.5}" text-anchor="end">${fmt(v)}</text>`).join('')
    + `<text class="st-ptitle" x="${L}" y="${P.top - 5}">${unit}</text>`;
  const decades = []; for (let d = 1870; d <= xb; d += small ? 40 : 20) decades.push(d);
  const xticks = decades.map((d) => `<line class="st-grid" x1="${x(d)}" x2="${x(d)}" y1="${P2.top + P2.h}" y2="${P2.top + P2.h + 4}"/>`
    + `<text class="st-tick" x="${x(d)}" y="${HT - 5}" text-anchor="${x(d) > W - R - 14 ? 'end' : 'middle'}">${d}</text>`).join('');
  // the notable years: biggest jumps (filled) and losses (rings), kept apart so their labels don't collide
  const chosen = [];
  const pick = (cands, kind) => {   // the biggest one left that doesn't crowd one already chosen
    const Y = cands.find((c) => !chosen.some((k) => Math.abs(x(k.Y.y) - x(c.y)) < (small ? 40 : 46)));
    if (Y) chosen.push({ Y, kind });
  };
  const ups = m.years.slice(1).filter((Y) => Y.dst > 0).sort((a, b) => b.dst - a.dst);
  const downs = m.years.slice(1).filter((Y) => Y.dst < 0).sort((a, b) => a.dst - b.dst);
  for (let r = 0; r < (small ? 2 : 3); r++) { pick(ups, 'up'); if (r < 2) pick(downs, 'down'); }
  const marks = chosen.map(({ Y, kind }) => {
    const cx = x(Y.y), cy = P1.y(Y.st), up = kind === 'up';
    const lx = Math.min(W - R - 2, Math.max(L + 2, cx)), anchor = cx > W - 60 ? 'end' : cx < L + 30 ? 'start' : 'middle';
    const ly = up ? cy - 9 : Math.min(P1.top + P1.h - 3, cy + 17);
    return `<circle class="st-mark ${up ? 'is-up' : 'is-down'}" cx="${cx}" cy="${cy}" r="4"/>`
      + `<text class="st-mlabel" x="${lx}" y="${ly}" text-anchor="${anchor}">${Y.y} ${sgn(Y.dst)}</text>`;
  }).join('');
  const tx = x(m.today);
  host.innerHTML = `<svg class="st-svg" width="${W}" height="${HT}" viewBox="0 0 ${W} ${HT}" role="slider" tabindex="0"
      aria-label="Stations and route km, ${xa} to ${xb}. Arrow keys pick a year, Enter goes there on the map."
      aria-valuemin="${xa}" aria-valuemax="${xb}" aria-valuenow="${hub.app.state.year}">
    <rect class="st-future" x="${tx}" y="${T - 2}" width="${W - R - tx}" height="${H1 + GAP + H2 + 2}"/>
    ${grid(P1, 'Stations')}${grid(P2, 'Route km')}${xticks}
    <text class="st-ftitle" x="${W - R}" y="${T - 5}" text-anchor="end">Proposals</text>
    <path class="st-area" d="${area(P1, 'st')}"/><path class="st-area" d="${area(P2, 'km')}"/>
    <path class="st-line" d="${path(past, P1, 'st')}"/><path class="st-line" d="${path(past, P2, 'km')}"/>
    <path class="st-line is-dash" d="${path(fut, P1, 'st')}"/><path class="st-line is-dash" d="${path(fut, P2, 'km')}"/>
    <line class="st-today" x1="${tx}" x2="${tx}" y1="${T - 2}" y2="${P2.top + P2.h}"/>
    ${marks}
    <g class="st-cur"><line y1="${T - 2}" y2="${P2.top + P2.h}"/></g>
    <g class="st-cross" visibility="hidden"><line y1="${T - 2}" y2="${P2.top + P2.h}"/><circle class="c1" r="4"/><circle class="c2" r="4"/></g>
    <rect class="st-hit" x="${L}" y="0" width="${W - L - R}" height="${HT}"/>
  </svg>`;
  S.chart = { x, xa, xb, L, R, W, P1, P2 };
  markYear();
  readout(S.hover ?? hub.app.state.year);
  const svg = host.querySelector('svg');
  const yearAt = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    return Math.round(xa + ((px - L) / (W - L - R)) * (xb - xa));
  };
  let down = null;
  svg.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' || down) hover(yearAt(ev)); });
  svg.addEventListener('pointerdown', (ev) => { down = { x: ev.clientX, y: ev.clientY, moved: false }; hover(yearAt(ev)); });
  svg.addEventListener('pointerup', (ev) => {
    if (down && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < 8) setYear(yearAt(ev));
    down = null;
    if (ev.pointerType !== 'mouse') hover(null);
  });
  svg.addEventListener('pointercancel', () => { down = null; hover(null); });
  svg.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') hover(null); });
  svg.addEventListener('keydown', (ev) => {
    const cur = S.hover ?? hub.app.state.year;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[ev.key];
    if (step) { ev.preventDefault(); hover(cur + step); }
    else if (ev.key === 'Home' || ev.key === 'End') { ev.preventDefault(); hover(ev.key === 'Home' ? xa : xb); }
    else if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setYear(cur); }
  });
  svg.addEventListener('blur', () => hover(null));
}

function setYear(y) {
  y = Math.max(S.m.yearMin, Math.min(S.m.futureMax, y));
  hub.app.setYear(y);
  hub.app.toast(y > S.m.today ? `${y}: proposals shown dashed` : String(y), 1400);
}

function hover(y) {
  if (!S?.chart) return;
  const c = S.chart, g = S.sheet.body.querySelector('.st-cross');
  if (y === null) { S.hover = null; g?.setAttribute('visibility', 'hidden'); readout(hub.app.state.year); return; }
  y = Math.max(c.xa, Math.min(c.xb, y));
  S.hover = y;
  const p = point(y), X = c.x(y).toFixed(1);
  g.setAttribute('visibility', 'visible');
  g.querySelector('line').setAttribute('x1', X); g.querySelector('line').setAttribute('x2', X);
  g.querySelector('.c1').setAttribute('cx', X); g.querySelector('.c1').setAttribute('cy', c.P1.y(p.st).toFixed(1));
  g.querySelector('.c2').setAttribute('cx', X); g.querySelector('.c2').setAttribute('cy', c.P2.y(p.km).toFixed(1));
  S.sheet.body.querySelector('.st-svg')?.setAttribute('aria-valuetext', `${y}: ${fmt(p.st)} stations, ${fmt(p.km)} km${y > S.m.today ? ' (proposals)' : ''}`);
  readout(y);
}

function markYear() {
  const c = S?.chart, g = S?.sheet.body.querySelector('.st-cur');
  if (!c || !g) return;
  const y = Math.max(c.xa, Math.min(c.xb, hub.app.state.year)), X = c.x(y).toFixed(1);
  const l = g.querySelector('line'); l.setAttribute('x1', X); l.setAttribute('x2', X);
  S.sheet.body.querySelector('.st-svg')?.setAttribute('aria-valuenow', y);
}

function yearTable() {
  const m = S.m;
  const row = (p, prev, tag) => `<tr${tag ? ' class="is-fut"' : ''}><th scope="row">${p.y}${tag ? ' <small>proposed</small>' : ''}</th><td>${fmt(p.st)}</td><td>${prev ? sgn(p.st - prev.st) : ''}</td><td>${fmt(p.km)}</td></tr>`;
  return `<table class="st-tbl"><thead><tr><th scope="col">Year</th><th scope="col">Stations</th><th scope="col">Change</th><th scope="col">Route km</th></tr></thead><tbody>`
    + m.years.map((p, k) => row(p, m.years[k - 1])).join('')
    + m.proposals.filter((p) => p.due.length).map((p) => row(p, point(p.y - 1), true)).join('') + '</tbody></table>';
}

// ---------------------------------------------------------------------------- Records
function paneRecords() {
  const R = S.m.records;
  if (!R.length) return `<p class="st-empty">Switch on some railways in the map’s key to see their records.</p>`;
  return `<p class="st-lede">Tap a record to see it on the map, in its year.</p><div class="st-recs">${R.map((r) => `
    <article class="st-rec">
      <button type="button" class="st-rec-main" data-go="${goRef(r.go)}" data-rec="${r.id}">
        <span class="st-rec-k">${r.label}</span><span class="st-rec-v">${r.value}</span><span class="st-rec-s">${r.sub}</span>
      </button>
      ${r.rows?.length ? `<ol class="st-rec-list">${r.rows.map((x) => `<li><button type="button" data-go="${goRef(x.go)}" data-rec="${r.id}"><span>${x.text}</span><small>${x.note}</small></button></li>`).join('')}</ol>` : ''}
      ${r.note ? `<p class="st-rec-note">${r.note}</p>` : ''}
    </article>`).join('')}</div>${groupNote()}`;
}

// ---------------------------------------------------------------------------- This year
function paneYear() {
  const a = hub.app, net = a.net, m = S.m, y = a.state.year, fut = y > m.today;
  const p = point(y), prev = point(y - 1);
  const nav = `<div class="st-yhead"><button type="button" class="st-step" data-step="-1" aria-label="Year before" ${y <= m.yearMin ? 'disabled' : ''}>‹</button>
    <h3>${y}</h3><button type="button" class="st-step" data-step="1" aria-label="Year after" ${y >= m.futureMax ? 'disabled' : ''}>›</button></div>`;
  if (!p) return nav;
  const tile = (k, v, d) => `<div class="st-tile"><span class="st-tile-k">${k}</span><span class="st-tile-v">${v}</span><span class="st-tile-d">${d}</span></div>`;
  const vs = (d, f = fmt) => (prev ? `${sgn(d, f)} on ${y - 1}` : 'the first year');
  const lineIds = fut ? m.now.lines : p.lines;
  let html = nav + (fut ? '<p class="st-futnote">Beyond today these are proposals: today’s network plus the dated proposals due by then, if each opened on its estimated date.</p>' : '')
    + `<div class="st-tiles is-3">${tile('Stations', fmt(p.st), vs(p.st - (prev?.st ?? 0)))}${tile('Route km', fmt(p.km), vs(p.km - (prev?.km ?? 0), (v) => (v < 1 ? v.toFixed(1) : fmt(v))))}`
    + `${tile('Lines', lineIds.length, fut ? 'as today' : !prev ? 'the first year' : p.linesNew.length || p.linesGone.length ?`${p.linesNew.length ? '+' + p.linesNew.length : ''}${p.linesNew.length && p.linesGone.length ? ' ' : ''}${p.linesGone.length ? '−' + p.linesGone.length : ''} on ${y - 1}` : 'no change')}</div>`;
  if (!fut && p.event) html += `<p class="st-event">${esc(p.event)}</p>`;
  const chips = (ids, yy) => ids.map((i) => `<button type="button" class="st-chip" data-go="${goRef({ kind: 'station', i, year: yy })}">${esc(net.stationName(net.stations[i], yy))}</button>`).join('');
  const sec = (title, n, body) => `<section class="st-ysec"><h4>${title}${n !== null ? ` <span>${n}</span>` : ''}</h4>${body}</section>`;
  if (fut) {
    if (p.due.length) html += sec('Proposals due this year', p.due.length, `<ul class="st-ylist">${p.due.map((d) => `<li>${sw(d.p.color || net.color(d.p.line))}${esc(d.p.name)} <small>${plural(d.newSt, 'new station')} · ${esc(d.p.possible.text)}</small></li>`).join('')}</ul>`);
    else html += '<p class="st-quiet">No dated proposal is due this year.</p>';
    return html + groupNote();
  }
  if (p.opened.length) html += sec('Opened', p.opened.length, `<div class="st-chips">${chips(p.opened, y)}</div>`);
  if (p.reopened.length) html += sec('Back on these lines', p.reopened.length, `<div class="st-chips">${chips(p.reopened, y)}</div>`);
  if (p.closed.length) html += sec('Closed or left these lines', p.closed.length, `<div class="st-chips">${chips(p.closed, y - 1)}</div>`);
  if (p.renamed.length) html += sec('Renamed', p.renamed.length, `<ul class="st-ylist">${p.renamed.map((r) => `<li><button type="button" class="st-link" data-go="${goRef({ kind: 'station', i: r.i, year: y })}">${esc(r.from)} → ${esc(r.to)}</button></li>`).join('')}</ul>`);
  const lineRow = (id, yy, tag = '') => `<li><button type="button" class="st-link" data-go="${goRef({ kind: 'line', id, year: yy })}">${sw(net.color(id))}${esc(net.lineName(id, yy))}${tag}</button></li>`;
  if (p.linesNew.length && prev) html += sec('New lines', p.linesNew.length, `<ul class="st-ylist">${p.linesNew.map((id) => lineRow(id, y)).join('')}</ul>`);
  if (p.linesGone.length) html += sec('Lines gone', p.linesGone.length, `<ul class="st-ylist">${p.linesGone.map((id) => lineRow(id, y - 1)).join('')}</ul>`);
  if (!p.opened.length && !p.closed.length && !p.reopened.length && !p.renamed.length && !p.linesNew.length && !p.linesGone.length) {
    // the nearest years that did change something, to hop to
    const busy = (Y) => Y && (Y.opened.length || Y.closed.length || Y.reopened.length || Y.renamed.length);
    let b = y - 1; while (b >= m.yearMin && !busy(point(b))) b--;
    let n = y + 1; while (n <= m.today && !busy(point(n))) n++;
    html += `<p class="st-quiet">A quiet year: no station opened, closed or was renamed.${b >= m.yearMin ? ` <button type="button" class="st-link" data-go="${goRef({ kind: 'year', year: b })}">Last change: ${b}</button>` : ''}${n <= m.today ? ` <button type="button" class="st-link" data-go="${goRef({ kind: 'year', year: n })}">Next: ${n}</button>` : ''}</p>`;
  }
  html += sec('Lines running', lineIds.length, `<ul class="st-ylist st-cols">${lineIds.map((id) => lineRow(id, y)).join('')}</ul>`);
  return html + groupNote();
}

// ---------------------------------------------------------------------------- Line by line
function paneLines() {
  const m = S.m, { k, dir } = S.sort;
  const val = { order: (l, i) => i, first: (l) => l.first, st: (l) => l.now || -l.peakSt.v / 1000, km: (l) => l.kmNow || -l.peakKm.v / 1000, depth: (l) => l.dMax ?? -1 };
  const rows = m.lines.map((l, i) => ({ l, i })).sort((a, b) => dir * (val[k](a.l, a.i) - val[k](b.l, b.i)) || a.i - b.i);
  const th = (key, label, cls = '') => `<th scope="col" class="${cls}" aria-sort="${k === key ? (dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-sort="${key}">${label}<span aria-hidden="true">${k === key ? (dir > 0 ? '▲' : '▼') : ''}</span></button></th>`;
  const spark = (l) => {
    const w = 64, h = 20, max = Math.max(1, l.peakSt.v), n = l.st.length;
    let d = '', pen = false, end = null;
    l.st.forEach((v, j) => {
      if (!v && !pen) return;
      const X = ((j / (n - 1)) * w).toFixed(1), Y = (h - 1 - (v / max) * (h - 2)).toFixed(1);
      d += `${pen ? 'L' : 'M'}${X},${Y}`;
      pen = v > 0;
      if (v) end = [X, Y];
    });
    // a dot where it ends (or is today), so a line only a year or two old still shows
    const dot = end ? `<circle class="${dk(l.color)}" cx="${end[0]}" cy="${end[1]}" r="2" style="--lc:${l.color}"/>` : '';
    return `<svg class="st-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Stations ${l.first} to ${m.today}: peak ${l.peakSt.v} in ${l.peakSt.y}"><path class="${dk(l.color)}" d="${d}" style="--lc:${l.color}"/>${dot}</svg>`;
  };
  const num = (now, pk, f) => (now ? `${f(now)}${pk.v > now + (f === fmt ? 0 : 0.5) ? `<small>peak ${f(pk.v)}</small>` : ''}` : `<span class="st-dim">–</span><small>peak ${f(pk.v)}</small>`);
  const body = rows.map(({ l }) => `<tr${l.gone ? ' class="is-gone"' : ''}>
      <th scope="row"><button type="button" class="st-link" data-go="${goRef({ kind: 'line', id: l.id, year: l.gone ? l.end - 1 : m.today })}">${sw(l.color)}<span>${esc(l.name)}</span></button>${l.gone ? `<small>until ${l.end}</small>` : ''}</th>
      <td>${l.first}</td><td>${num(l.now, l.peakSt, fmt)}</td><td>${num(l.kmNow, l.peakKm, fkm)}</td>
      <td class="st-c-depth">${l.dMax === null ? '<span class="st-dim">–</span>' : `${Math.max(0, Math.round(l.dMin))}–${Math.round(l.dMax)}`}</td><td class="st-c-spark">${spark(l)}</td></tr>`).join('');
  return `<p class="st-lede">Today’s numbers, with each line’s peak where it was bigger. Tap a line to highlight it on the map, then move the timeline to watch it change.</p>
    <table class="st-tbl st-lines"><thead><tr>${th('order', 'Line')}${th('first', 'Opened')}${th('st', 'Stations')}${th('km', 'Km')}${th('depth', 'Depth m', 'st-c-depth')}<th scope="col" class="st-c-spark">Stations over time</th></tr></thead><tbody>${body}</tbody></table>
    <p class="st-rec-note">Depth: shallowest to deepest platform in TfL’s published levels (Underground lines only; 0 means at street level or above). Each sparkline runs from ${m.yearMin} to ${m.today}, scaled to that line’s own peak. Shared track counts for each line on it.</p>
    ${groupNote()}`;
}
