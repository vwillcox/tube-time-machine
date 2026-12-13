// Story tours: guided, narrated journeys through the network's history that play on their own (or step
// with the arrow keys), moving the timeline and the camera and dropping into the 3D view, the map archive,
// Ghost View, the departure boards, the stock gallery and the proposals along the way.
//
// The facts rule: every year, name, depth and claim in a caption is read from the app's own data at the
// moment the tour is built (data/network.json through hub.app.net, data/ghost-videos.json, data/stock.json,
// models/stock/index.json, data/maps.json, data/future.json through hub.app.future). A stop whose fact is
// missing from the data is dropped, never filled in.
//
// The year, view, camera, line groups, proposals, old-map overlay and live trains are noted when a tour
// starts and put back however it ends. Cheap: nothing runs while no tour is on. While one is, there is one
// setTimeout for the auto-advance (a CSS animation draws its progress), a short setTimeout chain while the
// years tick between stops, MapLibre's own flyTo, and a few listeners (keys, the map being dragged, the
// year slider) that go when the tour does. A finished tour emits 'tour-finished' {id} for the passport.

const ID = 'tours';
const ALL = ['tube', 'dlr', 'overground', 'elizabeth'];
const DONE = 'tours:done';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M5 18.5c2.5-6 5.5-1 8-6.5s4.5-3.5 6-6"/><circle cx="5" cy="18.5" r="2.2" fill="currentColor"/><path fill="currentColor" d="M15.5 3.5h5v5z"/></svg>';
const SVG = {
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6 5h2.4v14H6zM20 5v14L9.5 12z"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.6 5H18v14h-2.4zM4 5l10.5 7L4 19z"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 4.5v15l12.5-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.5 4.5h4v15h-4zm7 0h4v15h-4z"/></svg>',
};

let hub = null, app = null;
let data = null;          // the extra data files, loaded the first time the picker opens
let P = null;             // the tour on show, null when none is
let taken = null;         // how the app was before the tour
let homing = null;        // the camera being eased back to after a tour

// ------------------------------------------------------------------------------------ facts from the data
/** Helpers over the app's data for the tour builders. Every caption is made from these. */
function facts() {
  const N = app.net, S = N.stations, Y = app.YEAR_MAX, groups = new Set(ALL);
  const ivs = (i) => Object.values(S[i].o).flat();
  const D = {
    N, Y,
    id: (id) => S.findIndex((s) => s.id === id),
    named: (n, line) => S.findIndex((s) => s.n === n && (!line || s.o[line])),
    opened: (i) => Math.min(...ivs(i).map((v) => v[0])),
    shut: (i) => (ivs(i).every((v) => v[1] != null) ? Math.max(...ivs(i).map((v) => v[1])) : null),
    first: (i, line) => (S[i].o[line] ? Math.min(...S[i].o[line].map((v) => v[0])) : null),
    name: (i, y) => N.stationName(S[i], y),
    ll: (i) => S[i].ll,
    lls: (is) => is.map((i) => S[i].ll),
    /** stations whose first year on a line is y */
    opening: (line, y) => S.map((_, i) => i).filter((i) => D.first(i, line) === y),
    /** stations open on any line in y */
    openIn: (y) => S.map((_, i) => i).filter((i) => N.stationLines(S[i], y, groups).length),
    /** the timeline's note for exactly year y, or null */
    ev: (y) => N.events.find((e) => e[0] === y)?.[1] || null,
    line: (id, y = Y) => N.lineName(id, y),
    lastLine: (i, y) => N.stationLastLine(S[i], y, groups),
    km: (y) => { const k = N.lengthKm(y, groups); return k < 20 ? k.toFixed(1) : String(Math.round(k)); },
    count: (y) => N.countStations(y, groups),
    /** names in year y, each once, west to east */
    names: (is, y) => [...new Set([...is].sort((a, b) => S[a].ll[0] - S[b].ll[0]).map((i) => D.name(i, y)))],
    list: (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`),
    /** the two stations furthest apart: the ends of a stretch */
    ends: (is) => {
      let best = [is[0], is[0]], d = -1;
      for (const a of is) for (const b of is) {
        const x = Math.hypot((S[a].ll[0] - S[b].ll[0]) * 0.62, S[a].ll[1] - S[b].ll[1]);
        if (x > d) { d = x; best = [a, b]; }
      }
      return S[best[0]].ll[0] <= S[best[1]].ll[0] ? best : [best[1], best[0]];
    },
    /** platforms open in year y with a known depth: [{ i, line, lv, d (m below the street), g, est }] */
    platforms: (y = Y) => {
      const out = [];
      S.forEach((st, i) => {
        if (st.g === undefined || !st.pl) return;
        for (const p of st.pl) if (p[1] <= y && (p[2] == null || y < p[2])) out.push({ i, line: p[0], lv: p[3], d: st.g - p[3], g: st.g, est: !!p[4] });
      });
      return out;
    },
    /** the deepest open platform at one station */
    depthAt: (i, line, y = Y) => D.platforms(y).filter((p) => p.i === i && (!line || p.line === line)).sort((a, b) => b.d - a.d)[0] || null,
    story: (key) => data?.ghosts?.stations?.[key]?.story || data?.ghosts?.points?.find((p) => p.id === key)?.story || null,
    train: (id) => data?.models?.[id] || null,
    map: (id) => data?.maps?.find((m) => m.id === id) || null,
  };
  return D;
}
const m = (d) => String(Math.round(d));
const est = (p) => (p.est ? ' (an estimate)' : '');
const sentence = (s) => (String(s).match(/^.*?[.!?](?=\s|$)/)?.[0] || String(s)).trim().replace(/([^.!?])$/, '$1.');

// ------------------------------------------------------------------------------------ actions
const act = {
  ghost: (key) => ({ label: 'Open in Ghost View', run: () => window.__tt?.ghostview?.open(key) }),
  board: (i) => ({ label: 'See its departure board', run: () => window.__tt?.boards?.open(i) }),
  train: (id) => ({ label: 'Look at this train', run: () => {
    const f = hub.features().find((x) => x.id === 'stockgallery');
    if (!f) return;
    hub.store.set('stockgallery:last', id);          // the gallery opens on the train it showed last
    hub.emit('feature-open', { id: f.id });
    f.open();
  } }),
  archive: () => ({ label: 'Open the map archive', run: () => app.setMode('archive') }),
  proposal: (id) => ({ label: 'Read the proposal', run: () => app.future?.open(id) }),
  depth: () => ({ label: 'Explore it in 3D', run: () => app.setMode('depth') }),
};

function trainStop(D, id, year, at, extra = {}) {
  const t = D.train(id);
  if (!t) return null;
  const yrs = t.years?.[1] ? `${t.years[0]}–${t.years[1]}` : `since ${t.years?.[0]}`;
  return { year, kicker: 'The trains', title: t.name, text: `${t.note ? sentence(t.note) + ' ' : ''}In service ${yrs}; built by ${t.builder}.`,
    at, zoom: 14.6, pitch: 55, bearing: -20, act: act.train(id), ...extra };
}

// ------------------------------------------------------------------------------------ the tours
const TOURS = [
  {
    id: 'first', year: 1863, title: 'The first underground, 1863',
    blurb: 'The world’s first underground railway, its steam trains, an early map, and the circle that followed.',
    build(D) {
      const y = 1863, met = D.opening('metropolitan', y), names = D.names(met, y);
      const bs = D.named('Baker Street', 'metropolitan'), map = D.map('1867-met');
      const dist = D.opening('district', 1868);
      return [
        D.ev(y) && met.length && { year: y, title: 'The first underground railway', text: D.ev(y), fit: D.lls(met) },
        met.length && { year: y, title: `${names.length} stations`, text: `In ${y} its stations were ${D.list(names)}: about ${D.km(y)} km of line in all.`,
          fit: D.lls(met), pitch: 50, bearing: -12 },
        bs >= 0 && trainStop(D, 'met1863', y, D.ll(bs), { station: bs }),
        map?.overlay && { year: map.year, kicker: 'From the map archive', title: map.title,
          text: `From ${map.year}: a map by ${map.credit}, laid over today's streets so you can compare the two.`,
          overlay: map.id, fit: map.overlay.corners, act: act.archive() },
        D.ev(1868) && dist.length && { year: 1868, title: D.line('district', 1868), text: D.ev(1868), fit: D.lls(dist) },
        D.ev(1884) && { year: 1884, title: `The network in 1884`, text: `${D.ev(1884)} By then the map shows ${D.count(1884)} stations.`,
          fit: D.lls(D.openIn(1884).filter((i) => Math.abs(D.ll(i)[0] + 0.12) < 0.2 && Math.abs(D.ll(i)[1] - 51.51) < 0.06)) },
      ];
    },
  },
  {
    id: 'deep', year: 1890, title: 'Going deep: the first tubes',
    blurb: 'Electric trains in deep tunnels, the Twopenny Tube, and the first joint map.',
    build(D) {
      const csl = D.opening('csl', 1890), kws = D.id('X_KingWilliamStreet'), sw = D.named('Stockwell', 'csl');
      const wc = D.opening('waterloo', 1898), cen = D.opening('central', 1900);
      const yp = [...D.opening('bakerloo', 1906), ...D.opening('piccadilly', 1906)];
      const hs = D.opening('ccehr', 1907), gg = D.named('Golders Green'), ct = D.named('Camden Town');
      const [a, b] = csl.length ? D.ends(csl) : [];
      const kwShut = kws >= 0 ? D.shut(kws) : null;
      return [
        D.ev(1890) && csl.length && { year: 1890, title: 'Deep below the streets', text: `${D.ev(1890)} It ran from ${D.name(a, 1890)} to ${D.name(b, 1890)}.`, fit: D.lls(csl) },
        sw >= 0 && trainStop(D, 'csl1890', 1890, D.ll(sw), { station: sw }),
        D.ev(1898) && wc.length && { year: 1898, title: D.line('waterloo', 1898), text: `${D.ev(1898)} It has just ${wc.length} stations: ${D.list(D.names(wc, 1898))}.`, fit: D.lls(wc), pitch: 40 },
        kws >= 0 && kwShut && D.story('X_KingWilliamStreet') && { year: kwShut - 1, kicker: `${D.opened(kws)}–${kwShut}`, title: D.name(kws, kwShut - 1),
          text: D.story('X_KingWilliamStreet'), station: kws, at: D.ll(kws), zoom: 15.2, pitch: 45, act: act.ghost('X_KingWilliamStreet') },
        D.ev(1900) && cen.length && { year: 1900, title: D.line('central', 1900), text: `${D.ev(1900)} ${cen.length} stations opened on it that year.`, fit: D.lls(cen) },
        D.ev(1906) && yp.length && { year: 1906, title: 'Two more tubes', text: D.ev(1906), fit: D.lls(yp) },
        D.ev(1907) && hs.length && { year: 1907, title: D.line('ccehr', 1907), text: D.ev(1907), fit: D.lls(hs), station: gg >= 0 ? gg : undefined },
        D.ev(1908) && { year: 1908, view: 'archive', kicker: 'The map archive', title: 'One name, one map', text: `${D.ev(1908)} Here are the maps of the time.` },
        D.ev(1924) && ct >= 0 && { year: 1924, title: D.name(ct, 1924), text: D.ev(1924), station: ct, at: D.ll(ct), zoom: 14, pitch: 45 },
      ];
    },
  },
  {
    id: 'lost', year: 1900, title: 'Lost stations',
    blurb: 'Six stations the trains no longer stop at, and the films that take you inside.',
    build(D) {
      const keys = ['G_SouthKentishTown', 'G_DownStreet', 'G_BritishMuseum', 'G_BromptonRoad', 'X_Brill', 'X_Aldwych'];
      const stops = keys.map((k) => {
        const i = D.id(k), shut = i >= 0 ? D.shut(i) : null, story = D.story(k);
        if (i < 0 || !shut || !story) return null;
        const y = shut - 1, line = D.lastLine(i, y);
        return { year: y, kicker: `${D.opened(i)}–${shut}${line ? ' · ' + D.line(line, y) : ''}`, title: D.name(i, y), text: story,
          station: i, at: D.ll(i), zoom: k === 'X_Brill' ? 12.5 : 15.2, pitch: 45, bearing: 15, act: act.ghost(k), shut };
      }).filter(Boolean).sort((a, b) => a.shut - b.shut);
      const n = data?.ghosts ? Object.keys(data.ghosts.stations || {}).length + (data.ghosts.points || []).length : 0;
      if (n) stops.push({ year: D.Y, title: 'Find the rest', text: `Ghost View has films of ${n} closed stations and lost places. Drag the little explorer by the zoom buttons onto any glowing spot.`,
        at: [-0.125, 51.513], zoom: 12.3, act: { label: 'Try Ghost View', run: () => window.__tt?.ghostview?.enter('tap') } });
      return stops;
    },
  },
  {
    id: 'victoria', year: 1968, title: 'The Victoria line',
    blurb: 'Its openings year by year, its deepest platforms in 3D, and the trains that run it today.',
    build(D) {
      const yrs = [...new Set(D.N.stations.map((_, i) => D.first(i, 'victoria')).filter(Boolean))].sort((a, b) => a - b);
      const all = D.N.stations.map((_, i) => i).filter((i) => D.first(i, 'victoria'));
      const deep = D.platforms().filter((p) => p.line === 'victoria').sort((a, b) => b.d - a.d)[0];
      const fleet = data?.stock?.lines?.victoria?.fleets?.[0], type = fleet && data.stock.types?.[fleet.type], note = data?.stock?.lines?.victoria?.note;
      const stops = yrs.map((y, k) => {
        const is = D.opening('victoria', y), names = D.list(D.names(is, y));
        if (k === 0) {
          const [a, b] = D.ends(is);
          return D.ev(y) && { year: y, title: D.line('victoria', y), text: `${D.ev(y)} ${is.length} stations opened that year, from ${D.name(a, y)} to ${D.name(b, y)}.`, fit: D.lls(is) };
        }
        const end = is.find((i) => D.N.stations[i].n === 'Brixton');
        return { year: y, title: is.length === 1 ? `${y}: ${names}` : `${y}: ${is.length} new stations`, text: is.length === 1 ? `${names} opened in ${y}.` : `In ${y} the line added ${names}.`,
          fit: D.lls(all.filter((i) => D.first(i, 'victoria') <= y)), station: end, act: end != null ? act.board(end) : undefined };
      });
      if (deep) stops.push({ year: D.Y, view: 'depth', kicker: 'In 3D', title: `Deep at ${D.name(deep.i, D.Y)}`, station: deep.i,
        text: `The line's deepest platforms in the app's data are at ${D.name(deep.i, D.Y)}, about ${m(deep.d)} m below the street${est(deep)}. Drag to look around.` });
      if (type && fleet) stops.push({ year: D.Y, kicker: 'The trains today', title: type.name, fit: D.lls(all), pitch: 30, act: act.train(fleet.type),
        text: `${fleet.cars}-car trains, in service since ${fleet.introduced} and built by ${type.builder}.${note ? ` Each is ${sentence(note)}` : ''}` });
      return stops;
    },
  },
  {
    id: 'depths', year: null, title: 'Deepest and highest',
    blurb: 'Down to the deepest platforms in 3D, below sea level, then up to the highest ground.',
    build(D) {
      const pl = D.platforms(), byI = new Map();
      for (const p of pl) if (!byI.has(p.i) || byI.get(p.i).d < p.d) byI.set(p.i, p);
      const seen = new Set(), deep = [...byI.values()].sort((a, b) => b.d - a.d).filter((p) => { const n = D.name(p.i, D.Y); return !seen.has(n) && seen.add(n); });
      const low = [...pl].sort((a, b) => a.lv - b.lv)[0];
      const st = [...byI.values()];
      const lowG = [...st].sort((a, b) => a.g - b.g)[0], highG = [...st].sort((a, b) => b.g - a.g)[0];
      const nm = (p) => D.name(p.i, D.Y), ln = (p) => D.line(p.line);
      const [d0, d1, d2] = deep;
      return [
        d0 && { year: D.Y, view: 'depth', kicker: 'The deepest', title: nm(d0), station: d0.i,
          text: `Its ${ln(d0)} platforms are about ${m(d0.d)} m below the street${est(d0)}: the deepest in the app's data. The ground above is ${m(d0.g)} m above sea level.` },
        d1 && d2 && { year: D.Y, kicker: 'Close behind', title: `${nm(d1)} and ${nm(d2)}`, station: d1.i, fit: D.lls([d1.i, d2.i]),
          text: `Next deepest are ${nm(d1)}, about ${m(d1.d)} m down on the ${ln(d1)}, and ${nm(d2)}, about ${m(d2.d)} m down on the ${ln(d2)}.` },
        low && { year: D.Y, view: 'depth', kicker: 'Below sea level', title: nm(low), station: low.i,
          text: `${nm(low)}'s ${ln(low)} platforms are about ${m(-low.lv)} m below sea level${est(low)}, the lowest in the app's data, under ground just ${m(low.g)} m above it.` },
        lowG && { year: D.Y, kicker: 'The lowest ground', title: nm(lowG), station: lowG.i, at: D.ll(lowG.i), zoom: 13.8, pitch: 40,
          text: `${nm(lowG)} stands on the lowest ground of any station in the app's data, about ${m(lowG.g)} m above sea level.` },
        highG && { year: D.Y, kicker: 'The highest ground', title: nm(highG), station: highG.i, at: D.ll(highG.i), zoom: 12.6, pitch: 55, bearing: -25,
          text: `Out on the ${ln(highG)}, ${nm(highG)} stands ${m(highG.g)} m above sea level: the highest station in the app's data.` },
      ];
    },
  },
  {
    id: 'c21', year: 2007, title: 'The 21st century network',
    blurb: 'The Overground, the Circle that stopped being a circle, the Elizabeth line, and today.',
    build(D) {
      const og = D.opening('overground', 2007), circ = D.N.stations.map((_, i) => i).filter((i) => D.N.stations[i].o.circle && D.N.stationLines(D.N.stations[i], 2009, new Set(ALL)).includes('circle'));
      const tr = D.opening('tflrail', 2015), bps = D.named('Battersea Power Station'), ls = D.named('Liverpool Street', 'elizabeth');
      const eliz = D.opening('elizabeth', 2022), lsd = ls >= 0 ? D.depthAt(ls, 'elizabeth') : null;
      const named = ['lioness', 'mildmay', 'windrush', 'weaver', 'suffragette', 'liberty'];
      const og24 = D.openIn(2024).filter((i) => named.some((l) => D.N.stations[i].o[l]));
      const now = D.openIn(D.Y).filter((i) => Math.abs(D.ll(i)[0] + 0.12) < 0.45);
      return [
        D.ev(2007) && og.length && { year: 2007, title: D.line('overground', 2007), text: D.ev(2007), fit: D.lls(og) },
        D.ev(2009) && circ.length && { year: 2009, title: 'The tea-cup', text: D.ev(2009), fit: D.lls(circ), pitch: 35 },
        D.ev(2015) && tr.length && { year: 2015, title: D.line('tflrail', 2015), text: D.ev(2015), fit: D.lls(tr) },
        D.ev(2021) && bps >= 0 && { year: 2021, title: D.name(bps, 2021), text: D.ev(2021), station: bps, at: D.ll(bps), zoom: 14, pitch: 50, bearing: 20 },
        D.ev(2022) && eliz.length && { year: 2022, title: D.line('elizabeth', 2022), text: `${D.ev(2022)}${lsd ? ` At Liverpool Street its platforms are about ${m(lsd.d)} m below the street.` : ''}`,
          view: lsd ? 'depth' : 'map', station: lsd ? ls : undefined, fit: D.lls(eliz), act: act.train('345') },
        D.ev(2024) && og24.length && { year: 2024, title: 'Six names', text: D.ev(2024), fit: D.lls(og24) },
        { year: D.Y, title: `The network in ${D.Y}`, text: `With every line switched on, the map shows ${D.count(D.Y)} stations and about ${D.km(D.Y)} km of route.`, fit: D.lls(now) },
      ];
    },
  },
  {
    id: 'future', year: 2026, title: 'What might come next',
    blurb: 'The proposed extensions: what they are, where they would go, and how sure anyone is.',
    build(D) {
      const F = app.future?.items || [];
      if (!F.length) return [];
      const dated = F.filter((p) => Number.isFinite(p.possible?.year)).sort((a, b) => a.possible.year - b.possible.year);
      const undated = F.filter((p) => !Number.isFinite(p.possible?.year));
      const ll = (ps) => ps.flatMap((p) => p.stations.map((s) => s.ll));
      const checked = F.map((p) => p.checked).filter(Boolean).sort().pop();
      return [
        { year: D.Y, future: true, proposal: true, kicker: 'Proposals, not plans', title: 'What might come next', fit: ll(F),
          text: `From here on the map shows proposals. The app lists ${F.length} of them${checked ? `, checked ${checked}` : ''}. Dates are estimates, and they often slip.` },
        ...dated.map((p) => ({ year: p.possible.year, proposal: true, kicker: `Proposal · ${p.status}`, title: p.name, fit: ll([p]), act: act.proposal(p.id),
          text: `${sentence(p.summary)} Possible opening: ${p.possible.text}.` })),
        undated.length && { year: D.Y, future: true, proposal: true, kicker: 'Proposals · no date', title: 'No date yet', fit: ll(undated), act: act.proposal(undated[0].id),
          text: `${undated.length} more have no possible opening date in the app's data, among them ${D.list(undated.slice(0, 2).map((p) => p.name))}.` },
      ];
    },
  },
];

// ------------------------------------------------------------------------------------ setup and picker
export default function setup(h) {
  hub = h;
  app = hub.app;
  hub.css('css/features/tours.css');
  hub.register({ id: ID, group: 'explore', order: 5, title: 'Story tours', icon: ICON, open: openPicker,
    blurb: () => { const n = done().size; return n ? `${n} of ${TOURS.length} tours finished. Sit back and watch the next.` : 'Sit back and watch guided journeys through the network’s history'; } });
  if (window.__tt) window.__tt.tours = { ids: () => TOURS.map((t) => t.id), open: openPicker, start, stop, step, toggle: togglePlay, done: () => [...done()],
    stops: (id) => (data ? build(TOURS.find((t) => t.id === id)) : null), get state() { return P ? { id: P.T.id, k: P.k, n: P.stops.length, playing: P.playing, ready: P.ready, done: P.done } : null; } };
}

const done = () => new Set(hub.store.get(DONE, []));

async function load() {
  if (data) return data;
  const get = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [ghosts, models, stock, maps] = await Promise.all([get('data/ghost-videos.json'), get('models/stock/index.json'), get('data/stock.json'), get('data/maps.json')]);
  data = { ghosts, models: models?.stocks || {}, stock, maps: Array.isArray(maps) ? maps : [] };
  return data;
}

function build(T) {
  let stops = [];
  try { stops = (T.build(facts()) || []).filter((s) => s && s.title && s.text && Number.isFinite(s.year)); } catch (e) { console.error(`[tours] ${T.id}:`, e); }
  return stops;
}
const dwell = (s) => clamp(5000 + 52 * (s.title.length + s.text.length), 8500, 15000);
const minutes = (stops) => Math.max(1, Math.round(stops.reduce((t, s) => t + dwell(s) + 3500, 0) / 60000));

async function openPicker() {
  const sheet = hub.sheet({ id: ID, title: 'Story tours' });
  sheet.body.innerHTML = '<p class="tr-intro">Loading the tours…</p>';
  await load();
  if (!sheet.el.isConnected) return;
  const fin = done();
  const rows = TOURS.map((T) => ({ T, stops: build(T) })).filter((r) => r.stops.length);
  sheet.body.innerHTML = `<p class="tr-intro">Sit back and watch, or step through with <kbd>←</kbd> <kbd>→</kbd>. <kbd>Space</kbd> pauses, <kbd>Esc</kbd> leaves and puts the map back as it was.</p>
    <ul class="tr-list">${rows.map(({ T, stops }) => `<li><button type="button" class="tr-card${fin.has(T.id) ? ' is-done' : ''}" data-id="${T.id}">
      <span class="tr-yr" aria-hidden="true">${esc(T.year ?? stops[0].year)}</span>
      <span class="tr-txt"><b>${esc(T.title)}</b><small>${stops.length} stops · about ${minutes(stops)} min${fin.has(T.id) ? ' · <span class="tr-tick">Finished</span>' : ''}</small><span class="tr-blurb">${esc(T.blurb)}</span></span>
      <span class="tr-go" aria-hidden="true">${SVG.play}</span></button></li>`).join('')}</ul>`;
  sheet.foot.hidden = false;
  const n = rows.filter((r) => fin.has(r.T.id)).length;
  sheet.foot.innerHTML = `<p class="tr-foot">${n ? `${n} of ${rows.length} finished.` : 'Finish a tour to earn a passport badge.'} Captions come from the app’s own data.</p>`;
  sheet.body.addEventListener('click', (e) => { const b = e.target.closest('.tr-card'); if (b) start(b.dataset.id); });
  sheet.body.querySelector('.tr-card')?.focus();
}

// ------------------------------------------------------------------------------------ borrowing the app
function toggle(sel, on) {
  const cb = $(sel);
  if (cb && cb.checked !== on) { cb.checked = on; cb.dispatchEvent(new Event('change', { bubbles: true })); }
}
function setGroups(want) {
  const s = app.state, on = new Set(want);
  for (const g of ALL) {
    if (s.groups.has(g) === on.has(g)) continue;
    toggle(`#group-chips input[data-group="${g}"]`, on.has(g));
    if (s.groups.has(g) !== on.has(g)) { if (on.has(g)) s.groups.add(g); else s.groups.delete(g); }
  }
}
function setFuture(on) {
  if (!!app.state.showFuture === on) return false;
  const f = $('#opt-future'); if (f) f.checked = on;
  app.state.showFuture = on;
  return true;
}
function setOverlay(id) {
  const sel = $('#sel-overlay'), follow = $('#opt-overlay-follow');
  if (!sel || ((sel.value || '') === (id || '') && !follow?.checked)) return;
  sel.value = id || '';
  sel.dispatchEvent(new Event('change', { bubbles: true }));   // turns following off too
}

function take() {
  if (taken) return;
  const s = app.state, mp = app.map2d.map;
  taken = { year: s.year, mode: s.mode, groups: [...s.groups], future: !!s.showFuture,
    follow: !!$('#opt-overlay-follow')?.checked, sel: $('#sel-overlay')?.value || '', live: !!$('#live-on')?.checked,
    cam: homing || { center: mp.getCenter(), zoom: mp.getZoom(), bearing: mp.getBearing(), pitch: mp.getPitch() }, offs: [] };
  // the 3D view's area and camera too, when it is on: a 3D stop may build another area and fly about
  const D = s.mode === 'depth' ? app.getDepth?.() : null;
  // ('network', not today's box of it, so the block keeps growing and shrinking with the years afterwards)
  if (D?.bbox) taken.d3 = { bbox: D.whole ? 'network' : D.bbox.slice(), pos: D.cam.position.clone(), target: D.controls.target.clone() };
  document.documentElement.dataset.ttTour = 'on';
  app.stopPlay?.();
  $('#search-card:not([hidden]) .search-card-close')?.click();
  if (taken.live) toggle('#live-on', false);
  setOverlay(null);
  // the viewer takes the wheel: dragging the map or the years pauses the tour
  const grab = (e) => { if (e.originalEvent && P?.playing) pause(); };
  mp.on('movestart', grab);
  taken.offs.push(() => mp.off('movestart', grab));
  const rng = $('#rng-year'), slide = () => { if (P?.playing && !P.sweeping) pause(); };
  rng?.addEventListener('input', slide);
  taken.offs.push(() => rng?.removeEventListener('input', slide));
  taken.offs.push(hub.on('feature-open', () => pause()));   // another feature's sheet covers the player
  addEventListener('keydown', onKey, true);
  taken.offs.push(() => removeEventListener('keydown', onKey, true));
}

function giveBack() {
  const t = taken;
  if (!t) return;
  taken = null;
  t.offs.forEach((f) => { try { f(); } catch {} });
  delete document.documentElement.dataset.ttTour;
  try { app.map2d.setHighlight(null); } catch {}
  if (t.hl3d) Promise.resolve().then(() => app.getDepth()?.highlight(null)).catch(() => {});
  app.future?.close?.();
  setGroups(t.groups);
  setFuture(t.future);
  app.setYear(t.year);                              // before the overlay, which follows the year
  if (t.follow) { const f = $('#opt-overlay-follow'); if (f) { f.checked = true; f.dispatchEvent(new Event('change', { bubbles: true })); } }
  else setOverlay(t.sel);
  if (t.live) toggle('#live-on', true);
  const back = app.state.mode !== t.mode ? app.setMode(t.mode) : null;
  if (t.d3) Promise.resolve(back).then(() => restore3d(t.d3)).catch(() => {});
  homing = t.cam;                                   // a tour started while this eases home notes home, not halfway
  app.map2d.map.once('moveend', () => { homing = null; });
  try { app.map2d.map.easeTo({ ...t.cam, duration: reduced() ? 0 : 900 }); } catch { homing = null; }
  app.render();
}

/** The 3D view as the tour found it: its area first (if a stop built another), then a short flight to its camera. */
async function restore3d({ bbox, pos, target }) {
  const D = app.getDepth?.();
  if (!D || taken || app.state.mode !== 'depth') return;   // gone, or another tour has already begun
  // 'network' is still in place only if the block is the size today's year asks for (else depth3d would re-fit it
  // a moment later, and swing the camera off with it)
  const whole = bbox === 'network', box = whole ? D._wholeBox(app.state.year) : bbox;
  const same = D.bbox && !!D.whole === whole && D.bbox.every((v, i) => Math.abs(v - box[i]) < 1e-9);
  if (!same) await D.setArea(bbox);
  if (taken || app.state.mode !== 'depth') return;
  D._fly(pos, target, reduced());
}

// ------------------------------------------------------------------------------------ the player
function start(id, k = 0) {
  const T = TOURS.find((t) => t.id === id);
  if (!T || !data) return;
  const stops = build(T);
  if (!stops.length) { app.toast('Sorry, that tour could not be put together.'); return; }
  if (P) end(false);
  hub.closeSheet();
  take();
  P = { T, stops, k: -1, playing: true, ready: false, done: false, seq: 0, timer: 0, sweepT: 0, left: 0, t0: 0, el: player(T) };
  hub.emit('tour-started', { id: T.id });
  go(k);
}

function player(T) {
  const el = document.createElement('section');
  el.className = 'tour-player';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', `Story tour: ${T.title}`);
  el.innerHTML = `<header class="tp-head"><span class="tp-tour"></span><button type="button" class="tp-x" aria-label="Leave the tour" title="Leave the tour (Esc)">✕</button></header>
    <div class="tp-main" aria-live="polite"><div class="tp-year"></div><div class="tp-copy"><p class="tp-kicker"></p><h3 class="tp-title"></h3><p class="tp-text"></p></div></div>
    <div class="tp-acts"></div>
    <div class="tp-bar" aria-hidden="true"><i></i></div>
    <footer class="tp-ctl">
      <button type="button" class="tp-btn" data-do="prev" aria-label="Previous stop" title="Previous (←)">${SVG.prev}</button>
      <button type="button" class="tp-btn tp-play" data-do="play" aria-label="Pause" title="Play or pause (Space)">${SVG.pause}</button>
      <button type="button" class="tp-btn" data-do="next" aria-label="Next stop" title="Next (→)">${SVG.next}</button>
      <ol class="tp-dots"></ol><span class="tp-count"></span>
    </footer>`;
  $('.tp-tour', el).textContent = T.title;
  el.addEventListener('click', onClick);
  $('#app').appendChild(el);
  return el;
}

function onClick(e) {
  if (!P) return;
  const b = e.target.closest('button');
  if (!b) return;
  if (b.classList.contains('tp-x')) return stop();
  if (b.dataset.k) return go(+b.dataset.k);
  const d = b.dataset.do;
  if (d === 'prev') step(-1);
  else if (d === 'next') step(1);
  else if (d === 'play') togglePlay();
  else if (d === 'act') {
    const a = P.done ? null : P.stops[P.k]?.act;
    if (a) { pause(); try { a.run(); } catch (err) { console.error(err); } }
  } else if (d === 'again') { const id = P.T.id; end(false); start(id); }
  else if (d === 'more') { stop(); openPicker(); }
  else if (d === 'close') stop();
}

function onKey(e) {
  if (!P || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  if ($('#app')?.classList.contains('hub-open') || $('.hub-launch:not([hidden])')) return;   // another sheet is on top: it has the keys
  if ($('#app')?.classList.contains('cab-riding')) return;   // a cab ride started while the tour waits: Space and Esc are the ride's
  if (e.target.closest?.('input, select, textarea, [contenteditable]')) return;
  if (e.key === 'Escape') {
    if ($('.gv-hint')) return;                         // Ghost View is asking for a station: its own Esc cancels just that
    if ($('#future-card:not([hidden])')) return;       // a proposal card is open: Esc closes just that (future.js)
    e.preventDefault(); stop();
  }
  else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  else if (e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); togglePlay(); }
}

function step(d) {
  if (!P) return;
  if (P.done) { if (d < 0) go(P.stops.length - 1); return; }
  if (P.k + d >= P.stops.length) return finish();
  go(clamp(P.k + d, 0, P.stops.length - 1));
}

function draw() {
  const el = P.el, s = P.stops[P.k], n = P.stops.length;
  el.classList.remove('is-done');
  el.classList.toggle('is-proposal', !!s.proposal);
  $('.tp-year', el).textContent = s.year;
  $('.tp-kicker', el).textContent = s.kicker || '';
  $('.tp-kicker', el).hidden = !s.kicker;
  $('.tp-title', el).textContent = s.title;
  $('.tp-text', el).textContent = s.text;
  $('.tp-main', el).scrollTop = 0;                     // it scrolls on a short screen
  $('.tp-acts', el).innerHTML = s.act ? `<button type="button" class="tp-act" data-do="act">${esc(s.act.label)}</button>` : '';
  $('.tp-dots', el).innerHTML = P.stops.map((x, k) => `<li><button type="button" data-k="${k}" aria-label="Stop ${k + 1}: ${esc(x.title)}"${k === P.k ? ' aria-current="step"' : ''} class="${k < P.k ? 'is-past' : ''}"></button></li>`).join('');
  $('.tp-count', el).textContent = `${P.k + 1} / ${n}`;
  $('[data-do="prev"]', el).disabled = P.k === 0;
  bar(0);
  syncPlay();
}
function syncPlay() {
  const b = $('.tp-play', P.el);
  b.innerHTML = P.playing ? SVG.pause : SVG.play;
  b.setAttribute('aria-label', P.playing ? 'Pause' : 'Play');
  P.el.classList.toggle('is-paused', !P.playing);
}
/** The progress bar: a CSS animation over ms (0: empty and still). */
function bar(ms) {
  const i = $('.tp-bar i', P.el);
  i.classList.remove('is-run');
  if (!ms) return;
  void i.offsetWidth;                                 // restart the animation
  i.style.animationDuration = ms + 'ms';
  i.classList.add('is-run');
}

async function go(k) {
  if (!P) return;
  const seq = ++P.seq;
  clearTimeout(P.timer); clearTimeout(P.sweepT);
  delete document.documentElement.dataset.ttSweep;
  P.timer = 0; P.sweeping = false; P.ready = false; P.done = false;
  document.documentElement.dataset.ttTour = 'on';
  P.k = clamp(k, 0, P.stops.length - 1);
  const s = P.stops[P.k];
  app.future?.close?.();                              // a proposal card read at the last stop isn't about this one
  draw();
  try { await arrive(s, seq); } catch (e) { console.error('[tours]', e); }
  if (!P || seq !== P.seq) return;
  P.ready = true;
  P.left = dwell(s);
  bar(P.left);
  if (P.playing) arm();
}
function arm() {
  if (!P || !P.ready || P.done) return;
  clearTimeout(P.timer);
  P.t0 = performance.now();
  P.timer = setTimeout(() => step(1), P.left);
}
function pause() {
  if (!P || !P.playing) return;
  P.playing = false;
  if (P.timer) { clearTimeout(P.timer); P.timer = 0; P.left = Math.max(400, P.left - (performance.now() - P.t0)); }
  syncPlay();
}
function play() {
  if (!P || P.playing) return;
  if (P.done) { const id = P.T.id; end(false); start(id); return; }
  P.playing = true;
  syncPlay();
  arm();
}
function togglePlay() { if (P) (P.playing ? pause() : play()); }

/** Move the app to a stop: view, lines, proposals, old map, highlight, then the years and the camera together. */
async function arrive(s, seq) {
  const st = app.state, view = s.view || 'map';
  const live = () => P && seq === P.seq;
  setGroups(s.groups || ALL);
  const fut = setFuture(!!s.future);
  setOverlay(s.overlay || null);
  try { app.map2d.setHighlight(Number.isInteger(s.station) ? s.station : null); } catch {}
  if (view === 'map') {
    if (st.mode !== 'map') await app.setMode('map');
    if (!live()) return;
    const moved = fly(s);
    const swept = sweep(s.year, seq);
    if (fut && st.year === s.year) app.render();
    await Promise.all([moved, swept]);
  } else {
    if (st.year !== s.year || fut) app.setYear(s.year);
    if (st.mode !== view) await app.setMode(view);
    if (!live()) return;
    if (view === 'depth' && Number.isInteger(s.station)) { if (taken) taken.hl3d = true; await app.getDepth()?.highlight(s.station); }
  }
}

/** The years tick over to the stop's on a short setTimeout chain (at most ~1.6 s; a jump when far or still). */
function sweep(to, seq) {
  const from = app.state.year, gap = to - from;
  if (!gap) return Promise.resolve();
  if (reduced() || Math.abs(gap) > 150) { app.setYear(to); return Promise.resolve(); }
  const n = Math.min(Math.abs(gap), 16), ms = clamp(1600 / n, 70, 160);
  P.sweeping = true;
  return new Promise((res) => {
    let k = 0;
    const tick = () => {
      if (!P || seq !== P.seq) return res();
      k++;
      // only the stop's own year is a visit: the passport skips the years while <html data-tt-sweep> is set
      // (render() comes a frame after setYear, so it stays on until the next tick)
      if (k < n) document.documentElement.dataset.ttSweep = ''; else delete document.documentElement.dataset.ttSweep;
      app.setYear(Math.round(from + (gap * k) / n));
      if (k >= n) { P.sweeping = false; return res(); }
      P.sweepT = setTimeout(tick, ms);
    };
    tick();
  });
}

/** Room left on the map for the stop: the header above, the player (and timeline) below. */
function padding() {
  const W = innerWidth, H = innerHeight, r = P.el.getBoundingClientRect(), narrow = W < 760;
  const top = narrow ? 70 : 90, side = narrow ? 28 : 70;
  const bottom = clamp(H - r.top + 18, 60, H - top - 120);
  return { top, bottom, left: side, right: side };
}

/** MapLibre's own flight to the stop; resolves when the camera settles. */
function fly(s) {
  const mp = app.map2d.map, pad = padding(), quick = reduced();
  let cam = null;
  const pts = s.fit?.filter((p) => Array.isArray(p) && p.length >= 2) || [];
  if (pts.length > 1 && !s.at) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    try { cam = mp.cameraForBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: pad, maxZoom: s.zoom || 14.5, bearing: s.bearing || 0 }); } catch {}
  }
  const at = s.at || (Number.isInteger(s.station) ? app.net.stations[s.station].ll : pts[0]);
  if (!cam && !at) return Promise.resolve();
  const opts = cam ? { center: cam.center, zoom: cam.zoom } : { center: at, zoom: s.zoom ?? 14, offset: [0, (pad.top - pad.bottom) / 2] };
  return new Promise((res) => {
    let t = 0;
    const fin = () => { clearTimeout(t); mp.off('moveend', fin); res(); };
    mp.on('moveend', fin);
    t = setTimeout(fin, quick ? 50 : 6500);
    mp.flyTo({ ...opts, bearing: s.bearing ?? 0, pitch: s.pitch ?? 0, speed: 0.75, curve: 1.45, maxDuration: 5200, essential: true, ...(quick ? { duration: 0 } : {}) });
  });
}

function finish() {
  if (!P || P.done) return;
  clearTimeout(P.timer); P.timer = 0;
  P.done = true; P.ready = false;
  document.documentElement.dataset.ttTour = 'done';    // the passport may show its badge now
  const id = P.T.id, fin = done();
  if (!fin.has(id)) { fin.add(id); hub.store.set(DONE, [...fin]); }
  hub.emit('tour-finished', { id });
  const el = P.el, left = TOURS.filter((t) => !fin.has(t.id)).length;
  el.classList.add('is-done');
  el.classList.remove('is-proposal');
  $('.tp-year', el).textContent = '✓';
  $('.tp-kicker', el).hidden = false;
  $('.tp-kicker', el).textContent = 'Tour complete';
  $('.tp-title', el).textContent = P.T.title;
  $('.tp-text', el).textContent = left ? `${TOURS.length - left} of ${TOURS.length} tours finished. ${left === 1 ? 'One more to go' : `${left} more to go`}.` : `All ${TOURS.length} tours finished. That’s the grand tour.`;
  $('.tp-acts', el).innerHTML = '<button type="button" class="tp-act" data-do="more">More tours</button><button type="button" class="tp-act is-quiet" data-do="again">Watch again</button><button type="button" class="tp-act is-quiet" data-do="close">Done</button>';
  $('.tp-dots', el).querySelectorAll('button').forEach((b) => { b.className = 'is-past'; b.removeAttribute('aria-current'); });
  bar(0);
  P.playing = false;
  syncPlay();
  $('.tp-act', el)?.focus({ preventScroll: true });
}

/** Leave the tour: the player goes and the app is put back. */
function stop() { end(true); }
function end(restore) {
  if (!P) return;
  clearTimeout(P.timer); clearTimeout(P.sweepT);
  delete document.documentElement.dataset.ttSweep;
  P.seq++;
  P.el.remove();
  P = null;
  if (restore) giveBack();
}
