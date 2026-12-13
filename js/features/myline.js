// Build your own line: draw the line you wish London had, over any year's network, see what it would add,
// then save it and share it.
//
// Drawing (on the 2D map): while the editor is open, a tap or click on a station adds it (it snaps to the station's
// own dot from the 'stations' layer, so only stations on show that year); a tap on empty streets adds a new
// station there, which can be renamed, dragged and removed; Undo steps back. The search box adds stations open
// that year by name: the keyboard path, as the map itself can't be drawn on by keyboard. The map's own clicks
// (station cards, proposals, trains) are taken over only while drawing, by a capturing listener on the map's
// container, as map2d.js does for live trains; the double-click zoom is off then too, as when slicing.
//
// The readout is all worked out from hub.app.net: stops, route km along the drawn curve, the lines open that year
// that each stop meets, brand-new stations, and an end-to-end time from journey.js's own model for modern tube trains.
//
// Cost: none until a line is drawn or shown: no source, no layers, no listeners doing work. With lines on show,
// one GeoJSON source, sent again only when a line changes (or the diagram morph moves it), never per year.
// The 3D view is left alone (the 2D map, and these layers with it, are hidden there).
//
// Lines are kept in localStorage ('tt:mylines'). A share link carries one in the address: #y=1935&myline=<base64url>
// (station ids for real stations, rounded coordinates and a name for new ones). Names typed by the user never
// leave the browser except in a link they choose to copy. When the user saves a line of their own it emits
//   'myline-saved' { stops, km, interchanges, newStations, lines, year }
// (stops: how many; km: route length, 0.1 km; interchanges: stops that meet a line open that year; newStations:
// stops that aren't real stations; lines: how many different lines it meets; year: the year it's proposed in).
import { morph } from '../network.js';

const ID = 'myline', SRC = 'myline';
const TITLE = 'Build your own line';
const MAX_STOPS = 60, MAX_LINES = 40, NAME_MAX = 40, ST_MAX = 32, UNDO_MAX = 80;
// generic colours for fantasy lines (none of them a real line's)
const PALETTE = [['#e4007c', 'Magenta'], ['#00a19a', 'Teal'], ['#f57c00', 'Orange'], ['#6a3fb5', 'Violet'], ['#3a9b3f', 'Leaf green'],
  ['#c99a06', 'Mustard'], ['#1f6fd1', 'Cobalt'], ['#b3122e', 'Crimson'], ['#8a5a2b', 'Chestnut'], ['#56606e', 'Slate']];
// as network.js: the diagram morph's centre, and km per degree
const C = { lon: -0.1160, lat: 51.5130 };
const KX = Math.cos(51.5 * Math.PI / 180) * 111.32, KY = 110.54;
// a fantasy line: the line's colour on a pale casing, edged in ink, so it reads as yours over the real ones
const LOOK = {
  light: { edge: '#1b1d22', casing: '#ffffff', label: '#15171c', halo: 'rgba(255,255,255,0.95)' },
  voyager: { edge: '#1b1d22', casing: '#ffffff', label: '#15171c', halo: 'rgba(255,255,255,0.95)' },
  vintage: { edge: '#2e2418', casing: '#fbf6ea', label: '#2e2418', halo: 'rgba(247,240,222,0.95)' },
  dark: { edge: '#eef0f4', casing: '#16181d', label: '#f4f5f7', halo: 'rgba(10,12,16,0.9)' },
};
const LAYERS = ['myline-edge', 'myline-casing', 'myline-line', 'myline-stops', 'myline-labels'];
const NONE = { type: 'FeatureCollection', features: [] };
const SHORT = '940GZZ';   // most station ids start so: links leave it out
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 18.5c4.5 0 4-11 8.5-11s4 11 8.5 11" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>'
  + '<circle cx="3.8" cy="18.5" r="2.3" fill="currentColor"/><circle cx="12" cy="7.5" r="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/>'
  + '<circle cx="20.2" cy="18.5" r="2.3" fill="currentColor"/></svg>';
const SVG = {
  eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>',
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  bin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  undo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7L4.5 11.5 9 16M5 11.5h9a5 5 0 0 1 0 10h-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  fold: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

let hub = null, app = null, net = null, map = null;
let ALL = null;              // every railway in the data (interchanges count them all, shown or not)
let idIndex = null;          // station id → index into net.stations
let lines = [];              // saved lines: { id, name, color, year, stops: [{ s } | { n, ll }], loop, shown }
let draft = null;            // the line being drawn (the same shape; id is the saved line's when editing one)
let shared = null;           // a line opened from a link, not saved
let S = null;                // the open sheet
let view = 'home';           // 'home' | 'edit' | 'shared'
let undo = [];
let fc = NONE, layersOn = false, styleHooked = false, offRender = null, shownMorph = 0;
let drawing = false, down = null, drag = null, quietUntil = 0, dblWas = true;
let KINDS = null;            // journey.js's time model, once it has loaded
let findCache = { y: null, list: [] };

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => matchMedia('(max-width: 760px)').matches;
const coarse = () => matchMedia('(pointer: coarse)').matches;
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const plural = (n, w, ws = w + 's') => `${n} ${n === 1 ? w : ws}`;
const fold = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’‘`.]/g, '');
const cleanName = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const newId = () => 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const colorOk = (c) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : PALETTE[0][0]);
const morphNow = () => app.state.morph || 0;
const at = (p, m = morphNow()) => (m > 0 ? morph(p[0], p[1], m) : p);

export default function setup(h) {
  hub = h; app = h.app; net = app.net; map = app.map2d.map;
  ALL = new Set(Object.values(net.lines).map((l) => l.group || 'tube'));
  idIndex = new Map(net.stations.map((st, i) => [st.id, i]));
  hub.css('css/features/myline.css');
  hub.register({ id: ID, group: 'play', order: 20, title: TITLE, icon: ICON,
    blurb: 'Draw the line you wish London had, then share it', open: () => open() });
  const kept = hub.store.get('mylines', []);
  lines = (Array.isArray(kept) ? kept : []).map((o) => fromStored(o, 2)).filter(Boolean).slice(0, MAX_LINES);
  const d = hub.store.get('myline-draft', null);
  if (d) draft = fromStored(d, 0);
  import('./journey.js').then((m) => { KINDS = m.KINDS || null; if (S) refresh(); }).catch(() => {});
  if (window.__tt) window.__tt.myline = api;
  if (lines.some((L) => L.shown)) build();
  // a link with myline=… shows that line. The app rewrites its address as it starts, so look at the one it was opened with.
  const code = linkCode(performance.getEntriesByType?.('navigation')?.[0]?.name);
  if (code) openShared(code);
  addEventListener('hashchange', () => { const c = linkCode(location.href); if (c) openShared(c); });
}

// ============================================================================ lines: storing, links
function cleanStop(x) {
  if (typeof x === 'string') {
    const i = idIndex.get(x) ?? idIndex.get(SHORT + x);
    return i == null ? null : { s: i };
  }
  if (x && Array.isArray(x.ll)) {
    const lon = +x.ll[0], lat = +x.ll[1];
    if (!(lon >= -1.5 && lon <= 0.8 && lat >= 51 && lat <= 52.1)) return null;
    return { n: cleanName(x.n, ST_MAX) || 'New station', ll: [r5(lon), r5(lat)] };
  }
  return null;
}
/** A line from storage or a link, checked and cleaned (null if it isn't one, or has fewer than min stops). */
function fromStored(o, min = 2) {
  if (!o || typeof o !== 'object' || !Array.isArray(o.stops)) return null;
  const stops = [], seen = new Set();
  for (const x of o.stops.slice(0, MAX_STOPS)) {
    const s = cleanStop(x);
    if (!s || (s.s != null && seen.has(s.s))) continue;
    if (s.s != null) seen.add(s.s);
    stops.push(s);
  }
  if (stops.length < min) return null;
  const y = Math.round(+o.year);
  return {
    id: typeof o.id === 'string' && /^[a-z0-9]{1,24}$/i.test(o.id) ? o.id : (min ? newId() : null),
    name: cleanName(o.name, NAME_MAX), color: colorOk(o.color),
    year: y >= app.YEAR_MIN && y <= app.FUTURE_MAX ? y : app.state.year,
    stops, loop: !!o.loop && stops.length >= 3, shown: o.shown !== false,
  };
}
function toStored(L) {
  return { id: L.id, name: L.name, color: L.color, year: L.year, loop: !!L.loop, shown: !!L.shown,
    stops: L.stops.map((s) => (s.s != null ? net.stations[s.s].id : { n: s.n, ll: s.ll })) };
}
const saveLines = () => hub.store.set('mylines', lines.map(toStored));
const saveDraft = () => hub.store.set('myline-draft', draft ? toStored(draft) : null);

const b64url = (s) => { let t = ''; for (const c of new TextEncoder().encode(s)) t += String.fromCharCode(c); return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64url = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
/** A line as a short code: [1, name, colour, year, stops, loop?], stops as station ids (most without their
 *  common prefix) or [lon×10⁴, lat×10⁴, name] for new ones, as JSON in base64url. */
function encode(L) {
  const p = [1, L.name, L.color.slice(1), L.year,
    L.stops.map((s) => (s.s != null ? (net.stations[s.s].id.startsWith(SHORT) ? net.stations[s.s].id.slice(SHORT.length) : net.stations[s.s].id)
      : [Math.round(s.ll[0] * 1e4), Math.round(s.ll[1] * 1e4), s.n]))];
  if (L.loop) p.push(1);
  return b64url(JSON.stringify(p));
}
function decode(code) {
  try {
    if (typeof code !== 'string' || code.length > 6000) return null;
    const p = JSON.parse(unb64url(code));
    if (!Array.isArray(p) || p[0] !== 1 || !Array.isArray(p[4])) return null;
    const stops = p[4].map((x) => (Array.isArray(x) && x.length >= 2 ? { n: x[2], ll: [+x[0] / 1e4, +x[1] / 1e4] } : x));
    const L = fromStored({ name: p[1], color: '#' + String(p[2] ?? ''), year: p[3], stops, loop: p[5] === 1 }, 2);
    if (L) L.id = null;
    return L;
  } catch { return null; }
}
function linkCode(url) {
  const m = /[#&]myline=([A-Za-z0-9_-]{4,6000})(?:&|$)/.exec(url || '');
  return m ? m[1] : null;
}
const shareURL = (L) => `${location.origin}${location.pathname}#y=${L.year}&myline=${encode(L)}`;

// ============================================================================ geometry and the readout
const pos = (s) => (s.s != null ? net.stations[s.s].ll : s.ll);
const stopName = (s, y) => (s.s != null ? net.stationName(net.stations[s.s], y) : s.n);

/** Centripetal Catmull–Rom through p1→p2 (p0 and p3 steer it), at u in [0, 1]: smooth, and never loops or overshoots. */
function cr(p0, p1, p2, p3, u) {
  const tj = (a, b) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  const t0 = 0, t1 = tj(p0, p1), t2 = t1 + tj(p1, p2), t3 = t2 + tj(p2, p3), t = t1 + (t2 - t1) * u;
  const mix = (a, b, ta, tb) => { const w = (tb - t) / (tb - ta); return [a[0] * w + b[0] * (1 - w), a[1] * w + b[1] * (1 - w)]; };
  const A1 = mix(p0, p1, t0, t1), A2 = mix(p1, p2, t1, t2), A3 = mix(p2, p3, t2, t3);
  return mix(mix(A1, A2, t0, t2), mix(A2, A3, t1, t3), t1, t2);
}
/** The line's drawn curve, smooth through every stop: { pts (lon/lat), seg (km, stop to stop), km }. Cached until it changes. */
function curve(L) {
  const P = L.stops.map(pos), loop = L.loop && P.length >= 3;
  const key = (loop ? 'o' : '') + P.map((p) => p[0] + ',' + p[1]).join(';');
  if (L._ck === key) return L._cv;
  const n = P.length, o = P[0] || [0, 0];
  // in km, from the first stop (a flat projection is plenty at London's size)
  const X = P.map(([x, y]) => [(x - o[0]) * KX, (y - o[1]) * KY]);
  const get = (i) => {
    if (loop) return X[(i + n) % n];
    if (i < 0) return [2 * X[0][0] - X[1][0], 2 * X[0][1] - X[1][1]];
    if (i >= n) return [2 * X[n - 1][0] - X[n - 2][0], 2 * X[n - 1][1] - X[n - 2][1]];
    return X[i];
  };
  const out = n ? [X[0]] : [], seg = [];
  for (let i = 0; i < (n < 2 ? 0 : loop ? n : n - 1); i++) {
    const p1 = get(i), p2 = get(i + 1), p0 = get(i - 1), p3 = get(i + 2);
    const k = Math.max(2, Math.min(40, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 0.06)));
    let len = 0, prev = p1;
    for (let j = 1; j <= k; j++) {
      const q = j === k ? p2 : cr(p0, p1, p2, p3, j / k);
      len += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      out.push((prev = q));
    }
    seg.push(len);
  }
  L._ck = key;
  return (L._cv = { pts: out.map(([x, y]) => [r5(o[0] + x / KX), r5(o[1] + y / KY)]), seg, km: seg.reduce((a, b) => a + b, 0) });
}

/** Everything the readout says about line L in year y, from the network data. */
function analyse(L, y) {
  const per = L.stops.map((s) => {
    if (s.s == null) return { kind: 'new', lines: [] };
    const st = net.stations[s.s], ls = net.stationLines(st, y, ALL);
    if (ls.length) return { kind: 'open', lines: ls };
    if (net.stationEverClosed(st, y, ALL)) return { kind: 'closed', lines: ls };
    const from = Math.min(...Object.values(st.o).flat().map((iv) => iv[0]).filter((a) => a > y));
    return { kind: 'later', lines: ls, from: Number.isFinite(from) ? from : null };
  });
  const met = new Set();
  for (const p of per) for (const id of p.lines) met.add(id);
  const cv = curve(L), K = KINDS?.tube, legs = cv.seg.length;
  // journey.js's model: each stretch at the trains' running speed plus time to brake and pull away, and a dwell at
  // every stop on the way (no wait for the first train)
  const min = K && legs ? cv.seg.reduce((t, km) => t + (km / K.v) * 60 + K.stop / 60, 0) + (K.dwell / 60) * (legs - 1) : null;
  return {
    n: L.stops.length, km: cv.km, per, min,
    inter: per.filter((p) => p.lines.length).length,
    lines: [...met].sort((a, b) => (net.order[a] ?? 99) - (net.order[b] ?? 99)),
    fresh: per.filter((p) => p.kind === 'new').length,
    reopen: per.filter((p) => p.kind === 'closed').length,
    later: per.filter((p) => p.kind === 'later').length,
  };
}

/** A point on the map (perhaps squeezed by the diagram morph) back to where it is on the ground. */
function unmorph(lon, lat, m = morphNow()) {
  if (m <= 0) return [lon, lat];
  const dx = (lon - C.lon) * KX, dy = (lat - C.lat) * KY, R = Math.hypot(dx, dy);
  if (R < 1e-9) return [lon, lat];
  // morph moves a point r km out to r(1 − m) + m·2.1r/(1 + r/6.5) km: that only grows with r, so halve the gap
  let lo = 0, hi = 80;
  for (let i = 0; i < 50; i++) {
    const r = (lo + hi) / 2;
    if (r * (1 - m) + (m * 2.1 * r) / (1 + r / 6.5) < R) lo = r; else hi = r;
  }
  const k = (lo + hi) / 2 / R;
  return [C.lon + (dx * k) / KX, C.lat + (dy * k) / KY];
}

// ============================================================================ the map
/** Put every line on show into the one source (the shown saved lines, a shared one, the one being drawn). */
function build() {
  const m = morphNow();
  shownMorph = m;
  const lf = [], pf = [];
  const add = (L, d) => {
    const cv = curve(L);
    if (cv.pts.length >= 2) lf.push({ type: 'Feature', properties: { k: 'line', color: L.color, d }, geometry: { type: 'LineString', coordinates: cv.pts.map((p) => at(p, m)) } });
    L.stops.forEach((s, j) => pf.push({ type: 'Feature', properties: { k: s.s != null ? 'st' : 'new', color: L.color, d, j, name: s.s != null ? '' : s.n },
      geometry: { type: 'Point', coordinates: at(pos(s), m) } }));
  };
  const editing = S && view === 'edit' && draft;
  for (const L of lines) if (L.shown && !(editing && draft.id === L.id)) add(L, 0);
  if (S && view === 'shared' && shared) add(shared, 0);
  if (editing) add(draft, 1);
  fc = { type: 'FeatureCollection', features: [...lf, ...pf] };
  if (!fc.features.length) dropLayers();
  else if (ensureLayers()) map.getSource(SRC)?.setData(fc);
  watchRender();
}

function ensureLayers() {
  if (layersOn && map.getSource(SRC)) return true;
  app.map2d.keepSource(SRC);
  if (!styleHooked) {
    styleHooked = true;
    // a new base map keeps my source and layers (keepSource): recolour them to suit it
    map.on('style.load', () => { if (!layersOn) return; try { addLayers(); theme(); map.getSource(SRC)?.setData(fc); } catch (e) { console.warn('[myline]', e); } });
  }
  try { addLayers(); theme(); } catch (e) { console.warn('[myline] layers:', e); return false; }
  layersOn = true;
  return true;
}
function addLayers() {
  if (!map.getSource(SRC)) map.addSource(SRC, { type: 'geojson', data: fc });
  if (map.getLayer('myline-line')) return;
  const before = (...ids) => ids.find((id) => map.getLayer(id));
  const W = (a, b, c, d) => ['interpolate', ['exponential', 1.6], ['zoom'], 8, a, 11, b, 14, c, 17, d];
  const isLine = ['==', ['get', 'k'], 'line'], isPt = ['==', ['geometry-type'], 'Point'], round = { 'line-cap': 'round', 'line-join': 'round' };
  // over the real lines but under their station dots, like a line of the network's own, only edged
  const under = before('stations');
  map.addLayer({ id: 'myline-edge', type: 'line', source: SRC, filter: isLine, layout: round, paint: { 'line-color': '#1b1d22', 'line-width': W(5.4, 8.2, 14.5, 23.5) } }, under);
  map.addLayer({ id: 'myline-casing', type: 'line', source: SRC, filter: isLine, layout: round, paint: { 'line-color': '#ffffff', 'line-width': W(3.6, 5.8, 10.6, 17.5) } }, under);
  map.addLayer({ id: 'myline-line', type: 'line', source: SRC, filter: isLine, layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': W(1.9, 3.2, 6.4, 11) } }, under);
  // its stops over the network's dots (a real station: white with a ring of the line's colour; a new one: filled)
  const big = ['==', ['get', 'd'], 1];
  map.addLayer({ id: 'myline-stops', type: 'circle', source: SRC, filter: isPt,
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, ['case', big, 3.6, 2.6], 11, ['case', big, 6, 4.4], 14, ['case', big, 9.5, 7.5], 17, ['case', big, 13.5, 11]],
      'circle-color': ['case', ['==', ['get', 'k'], 'new'], ['get', 'color'], '#ffffff'], 'circle-stroke-color': ['get', 'color'],
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, 1.6, 12, 2.6, 16, 3.6] } }, before('live-sel-ring', 'station-labels'));
  // new stations' names (the map already names the real ones)
  map.addLayer({ id: 'myline-labels', type: 'symbol', source: SRC, filter: ['all', isPt, ['==', ['get', 'k'], 'new']],
    layout: { 'text-field': ['get', 'name'], 'text-font': ['literal', ['Noto Sans Bold']],
      'text-size': ['interpolate', ['linear'], ['zoom'], 9, 10.5, 14, 13.5, 17, 15.5],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 1.05, 'text-justify': 'auto', 'text-padding': 2, 'text-optional': true },
    paint: { 'text-color': '#15171c', 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 1.8 } });
}
function theme() {
  if (!map.getLayer('myline-line')) return;
  const L = LOOK[app.map2d.baseStyle] || LOOK.light;
  map.setPaintProperty('myline-edge', 'line-color', L.edge);
  map.setPaintProperty('myline-casing', 'line-color', L.casing);
  map.setPaintProperty('myline-stops', 'circle-color', ['case', ['==', ['get', 'k'], 'new'], ['get', 'color'], L.casing]);
  map.setPaintProperty('myline-stops', 'circle-stroke-color', ['case', ['==', ['get', 'k'], 'new'], L.edge, ['get', 'color']]);
  map.setPaintProperty('myline-labels', 'text-color', L.label);
  map.setPaintProperty('myline-labels', 'text-halo-color', L.halo);
}
function dropLayers() {
  if (!layersOn) return;
  layersOn = false;
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}

/** Listen to the app's renders only while there's something to keep up: lines on the map (the diagram morph moves
 *  them) or the sheet (its readout follows the year). */
function watchRender() {
  const want = layersOn || !!S;
  if (want && !offRender) offRender = hub.on('render', onRender);
  else if (!want && offRender) { offRender(); offRender = null; }
}
function onRender({ state }) {
  if (layersOn && (state.morph || 0) !== shownMorph) build();
  if (S && (state.year !== S.year || state.mode !== S.mode)) { S.year = state.year; S.mode = state.mode; refresh(); }
}

/** Fit a line into the part of the map that the top bar, the timeline, the sheet and the panel leave free. */
function fit(L) {
  const cs = curve(L).pts.map((p) => at(p));
  if (!cs.length || app.state.mode !== 'map') return;
  const box = map.getContainer().getBoundingClientRect();
  if (!box.width) return;
  const rect = (sel) => { const r = (typeof sel === 'string' ? $(sel) : sel)?.getBoundingClientRect(); return r && r.width > 0 && r.height > 0 ? r : null; };
  const pad = { top: 40, bottom: 40, left: 40, right: 60 };
  const top = rect('.topbar'), tl = rect('#timeline'), sh = S ? rect(S.el) : null, panel = rect('#panel');
  if (top) pad.top = Math.max(pad.top, top.bottom - box.top + 24);
  if (tl) pad.bottom = Math.max(pad.bottom, box.bottom - tl.top + 40);
  if (sh && phone()) pad.bottom = Math.max(pad.bottom, box.bottom - sh.top + 24);
  else if (sh) pad.left = Math.max(pad.left, sh.right - box.left + 40);
  if (panel && !phone() && !$('#panel')?.classList.contains('collapsed')) pad.right = Math.max(pad.right, box.right - panel.left + 60);
  const kx = Math.min(1, (box.width - 60) / (pad.left + pad.right)), ky = Math.min(1, (box.height - 60) / (pad.top + pad.bottom));
  pad.left *= kx; pad.right *= kx; pad.top *= ky; pad.bottom *= ky;
  const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
  map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: pad, maxZoom: 14.5, duration: still() ? 0 : 700 });
}

// ============================================================================ drawing on the map
function startDrawing() {
  if (drawing) return;
  drawing = true;
  const el = map.getContainer();
  el.addEventListener('pointerdown', onDown, true);
  el.addEventListener('click', onClick, true);
  map.on('mousedown', onDragStart);
  map.on('touchstart', onDragStart);
  addEventListener('keydown', onKey);
  dblWas = map.doubleClickZoom.isEnabled();
  map.doubleClickZoom.disable();   // two quick taps add two stations, not a zoom
  $('#app')?.classList.add('ml-drawing');
}
function stopDrawing() {
  if (!drawing) return;
  drawing = false;
  const el = map.getContainer();
  el.removeEventListener('pointerdown', onDown, true);
  el.removeEventListener('click', onClick, true);
  map.off('mousedown', onDragStart);
  map.off('touchstart', onDragStart);
  removeEventListener('keydown', onKey);
  endDrag();
  if (dblWas) setTimeout(() => { if (!drawing) map.doubleClickZoom.enable(); }, 50);
  $('#app')?.classList.remove('ml-drawing');
}
function onDown(e) { down = e.isPrimary ? { x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse' } : null; }
/** A click or tap on the map while drawing is mine: it's caught on its way down and goes no further, so the app
 *  doesn't open a station's card or a proposal's under it. A pan (the pointer moved) is left alone. */
function onClick(e) {
  if (!drawing || e.target !== map.getCanvas()) return;
  e.stopPropagation();
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || performance.now() < quietUntil) return;
  if (app.state.mode !== 'map' || !draft || view !== 'edit') return;
  const r = map.getCanvas().getBoundingClientRect();
  tap({ x: e.clientX - r.left, y: e.clientY - r.top }, down.touch);
  // a tap leaves the station's hover tip up (no mouse to move away), over the map being drawn on
  if (down.touch && $('#tooltip')) $('#tooltip').hidden = true;
}
/** The stop of the line being drawn nearest p (px), within r px (only new stations, if onlyNew); -1 if none. */
function nearestStop(p, r, onlyNew = false) {
  if (!draft) return -1;
  let best = -1, bd = r * r;
  draft.stops.forEach((s, j) => {
    if (onlyNew && s.s != null) return;
    const q = map.project(at(pos(s))), d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
    if (d <= bd) { bd = d; best = j; }
  });
  return best;
}
function tap(p, touch) {
  const j = nearestStop(p, touch ? 22 : 12);
  if (j >= 0) { tapStop(j); return; }
  // a station on show that year (its dot, or near it: a fingertip is less exact)
  const s = touch ? 16 : 8;
  const fs = map.getLayer('stations') ? map.queryRenderedFeatures([[p.x - s, p.y - s], [p.x + s, p.y + s]], { layers: ['stations'] }) : [];
  let best = null, bd = Infinity;
  for (const f of fs) {
    if (!Number.isInteger(f.id) || !net.stations[f.id]) continue;
    const q = map.project(f.geometry.coordinates), d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
    if (d < bd) { bd = d; best = f.id; }
  }
  if (best != null) { addStation(best); return; }
  const ll = map.unproject([p.x, p.y]);
  addNew(unmorph(ll.lng, ll.lat), { focus: !touch });
}
function tapStop(j) {
  if (j === 0 && draft.stops.length >= 3 && !draft.loop) { closeLoop(); return; }
  select(j, !coarse());
  const s = draft.stops[j];
  if (s.s != null) say(`${stopName(s, app.state.year)} is already on your line.`, true);
}
function onKey(e) {
  if (!drawing || view !== 'edit' || e.defaultPrevented) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !e.target.closest?.('input, textarea')) {
    e.preventDefault();
    doUndo();
  }
}
// dragging a new station: the map's own mousedown/touchstart, so preventDefault stops the map panning instead
function onDragStart(e) {
  if (!drawing || view !== 'edit' || !draft || drag) return;
  const touch = e.type === 'touchstart';
  if (touch && e.points?.length !== 1) return;
  const j = nearestStop(e.point, touch ? 22 : 12, true);
  if (j < 0) return;
  e.preventDefault();
  drag = { j, moved: false, touch };
  map.on(touch ? 'touchmove' : 'mousemove', onDragMove);
  map.on(touch ? 'touchend' : 'mouseup', endDrag);
  if (touch) map.on('touchcancel', endDrag);
}
function onDragMove(e) {
  if (!drag || !draft?.stops[drag.j]) return;
  if (!drag.moved) { snapshot(); drag.moved = true; $('#tooltip') && ($('#tooltip').hidden = true); }
  draft.stops[drag.j].ll = unmorph(e.lngLat.lng, e.lngLat.lat).map(r5);
  if (!drag.raf) drag.raf = requestAnimationFrame(() => { if (drag) drag.raf = 0; build(); });
}
function endDrag() {
  map.off('mousemove', onDragMove); map.off('touchmove', onDragMove);
  map.off('mouseup', endDrag); map.off('touchend', endDrag); map.off('touchcancel', endDrag);
  const d = drag;
  drag = null;
  if (!d) return;
  cancelAnimationFrame(d.raf);
  if (d.moved) { quietUntil = performance.now() + 350; changed(); select(d.j, false); }
}

// ============================================================================ editing
function snapshot() {
  undo.push(JSON.stringify({ stops: draft.stops, loop: draft.loop }));
  if (undo.length > UNDO_MAX) undo.shift();
}
function doUndo() {
  const u = undo.pop();
  if (!u || !draft) return;
  const v = JSON.parse(u);
  draft.stops = v.stops; draft.loop = v.loop; draft._ck = null;
  if (S) S.sel = -1;
  changed();
  say('Undone.');
}
function changed(msg) {
  saveDraft();
  build();
  refresh();
  if (msg) say(msg);
}
function addStation(i, { via } = {}) {
  if (!draft || !net.stations[i]) return false;
  const y = app.state.year, name = net.stationName(net.stations[i], y);
  const k = draft.stops.findIndex((s) => s.s === i);
  if (k === 0 && draft.stops.length >= 3 && !draft.loop) { closeLoop(); return true; }
  if (k >= 0) { select(k, false); say(`${name} is already on your line.`, true); return false; }
  if (draft.stops.length >= MAX_STOPS) { say(`That's the most a line can have: ${MAX_STOPS} stops.`, true); return false; }
  snapshot();
  draft.stops.push({ s: i });
  if (S) S.sel = draft.stops.length - 1;
  changed(`Added ${name}. ${summary()}`);
  if (via === 'search' && draft.stops.length >= 2) fit(draft);
  return true;
}
function addNew(ll, { name, focus = false } = {}) {
  if (!draft) return false;
  if (draft.stops.length >= MAX_STOPS) { say(`That's the most a line can have: ${MAX_STOPS} stops.`, true); return false; }
  snapshot();
  const n = cleanName(name, ST_MAX) || `New station ${draft.stops.filter((s) => s.s == null).length + 1}`;
  draft.stops.push({ n, ll: [r5(ll[0]), r5(ll[1])] });
  if (S) S.sel = draft.stops.length - 1;
  changed(`Added a new station, ${n}. ${summary()}`);
  if (focus) { const f = $(`.ml-rn[data-j="${draft.stops.length - 1}"]`, S?.body); if (f) { f.focus(); f.select(); } }
  return true;
}
function closeLoop() {
  snapshot();
  draft.loop = true;
  changed(`Your line now loops back to ${stopName(draft.stops[0], app.state.year)}. ${summary()}`);
}
function removeStop(j) {
  if (!draft?.stops[j]) return;
  snapshot();
  const name = stopName(draft.stops[j], app.state.year);
  draft.stops.splice(j, 1);
  if (draft.stops.length < 3) draft.loop = false;
  if (S) S.sel = -1;
  changed(`Removed ${name}. ${summary()}`);
}
function rename(j, v) {
  const s = draft?.stops[j];
  if (!s || s.s != null) return;
  s.n = cleanName(v, ST_MAX) || 'New station';
  saveDraft();
  clearTimeout(rename.t);
  rename.t = setTimeout(build, 150);   // the label on the map, once typing pauses
}
function summary() {
  const a = analyse(draft, app.state.year);
  return `${plural(a.n, 'stop')}, ${a.km.toFixed(1)} km.`;
}
function nextColour() {
  const used = new Set(lines.map((L) => L.color));
  return (PALETTE.find(([c]) => !used.has(c)) || PALETTE[lines.length % PALETTE.length])[0];
}
function newLine() {
  draft = { id: null, name: '', color: nextColour(), year: app.state.year, stops: [], loop: false, shown: true };
  undo = [];
  saveDraft();
  if (app.state.mode !== 'map') app.setMode('map');
  open({ to: 'edit', compact: phone() });
}
function editLine(k) {
  const L = lines[k];
  if (!L) return;
  draft = { ...L, stops: L.stops.map((s) => ({ ...s, ...(s.ll ? { ll: [...s.ll] } : {}) })), _ck: null, _cv: null };
  undo = [];
  saveDraft();
  if (app.state.mode !== 'map') app.setMode('map');
  if (app.state.year !== L.year) app.setYear(L.year);   // edit it in the year it was proposed in
  open({ to: 'edit', compact: phone() });
  fit(draft);
}
function saveLine() {
  if (!draft) return false;
  if (draft.stops.length < 2) { say('Add at least two stops first.', true); return false; }
  const y = app.state.year;   // the year on show is the year it's proposed in
  const name = cleanName(draft.name, NAME_MAX) || `My line ${lines.length + 1}`;
  const rec = { id: draft.id || newId(), name, color: colorOk(draft.color), year: y, loop: !!draft.loop && draft.stops.length >= 3,
    shown: true, stops: draft.stops.map((s) => (s.s != null ? { s: s.s } : { n: s.n, ll: [...s.ll] })) };
  const k = lines.findIndex((L) => L.id === rec.id);
  if (k < 0 && lines.length >= MAX_LINES) { say(`You can keep up to ${MAX_LINES} lines: delete one first.`, true); return false; }
  if (k >= 0) lines[k] = rec; else lines.unshift(rec);
  saveLines();
  const a = analyse(rec, y);
  draft = null; undo = [];
  saveDraft();
  hub.emit('myline-saved', { stops: a.n, km: Math.round(a.km * 10) / 10, interchanges: a.inter, newStations: a.fresh, lines: a.lines.length, year: y });
  app.toast(`Saved “${name}”. It stays on the map in every year until you hide it.`);
  if (S) show('home'); else build();
  return true;
}
function discard() {
  draft = null; undo = [];
  saveDraft();
  show('home');
}
function importShared() {
  if (!shared) return;
  if (lines.length >= MAX_LINES) { app.toast(`You can keep up to ${MAX_LINES} lines: delete one first.`); return; }
  const rec = { ...shared, id: newId(), name: shared.name || `Shared line ${lines.length + 1}`, shown: true, _ck: null, _cv: null };
  lines.unshift(rec);
  saveLines();
  shared = null;
  app.toast(`Saved “${rec.name}” to your lines.`);
  show('home');
}
function openShared(code) {
  const L = decode(code);
  if (!L) { app.toast('Sorry, that line link could not be read.'); return; }
  shared = L;
  if (app.state.mode !== 'map') app.setMode('map');
  if (app.state.year !== L.year) app.setYear(L.year);
  open({ to: 'shared' });
  requestAnimationFrame(() => fit(L));
}
async function copyLink(L, btn) {
  const url = shareURL(L);
  let ok = false;
  try { await navigator.clipboard.writeText(url); ok = true; } catch {}
  const lab = btn?.querySelector('.ml-bl');
  if (lab) { const was = lab.textContent; lab.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(() => { lab.textContent = was; }, 1800); }
  const box = S && $('.ml-linkbox', S.el);
  if (box) {
    if (!ok) setCompact(false);   // the folded panel on a phone hides the box
    box.hidden = false; const i = $('input', box); i.value = url; if (!ok) { i.focus(); i.select(); }
  }
  else if (!ok) app.toast(url, 9000);   // at least show it, to copy by hand
  // (the list's link buttons have no words to change: say it in a toast there)
  if (ok) say('Link copied. Anyone who opens it sees your line.', !lab);
  else if (box) say('Copy the link from the box.');
  return url;
}
/** Two presses to do something that can't be undone: the first asks. */
function twoStep(b, ask, fn) {
  if (b.dataset.armed) { fn(); return; }
  b.dataset.armed = '1';
  const lab = b.getAttribute('aria-label'), txt = b.querySelector('.ml-bl');
  const was = txt?.textContent;
  b.setAttribute('aria-label', ask); b.classList.add('is-armed');
  if (txt) txt.textContent = 'Sure?';
  setTimeout(() => { delete b.dataset.armed; b.classList.remove('is-armed'); if (lab) b.setAttribute('aria-label', lab); if (txt) txt.textContent = was; }, 3000);
}

// ============================================================================ the sheet
function open({ to, compact } = {}) {
  if (!S) {
    const sh = hub.sheet({ id: ID, title: TITLE, onClose });
    S = { sh, el: sh.el, body: sh.body, foot: sh.foot, year: app.state.year, mode: app.state.mode, sel: -1, compact: false };
    sh.el.classList.add('ml-sheet');
    // on a phone the sheet folds down to a strip, to leave the map free to tap
    const f = document.createElement('button');
    f.type = 'button'; f.className = 'ml-fold';
    f.innerHTML = SVG.fold;
    f.addEventListener('click', () => setCompact(!S.compact));
    $('.hub-sheet-x', sh.el)?.before(f);
    for (const el of [sh.body, sh.foot]) el.addEventListener('click', onAct);
    sh.body.addEventListener('input', onInput);
    sh.body.addEventListener('change', onInput);
    sh.foot.hidden = false;
  }
  show(to || (shared ? 'shared' : draft ? 'edit' : 'home'));
  setCompact(compact ?? S.compact);
}
function onClose() {
  stopDrawing();
  S = null;
  shared = null;
  view = 'home';
  build();
}
function setCompact(on) {
  if (!S) return;
  S.compact = !!on;
  S.el.classList.toggle('ml-compact', S.compact);
  const f = $('.ml-fold', S.el);
  f.setAttribute('aria-expanded', String(!S.compact));
  f.title = S.compact ? 'Show the whole panel' : 'Fold the panel, to see more of the map';
  f.setAttribute('aria-label', f.title);
}
function show(v) {
  if (!S) return;
  view = v === 'edit' && !draft ? 'home' : v === 'shared' && !shared ? 'home' : v;
  S.sel = -1;
  if (view === 'edit') startDrawing(); else stopDrawing();
  S.body.innerHTML = view === 'edit' ? editHTML() : view === 'shared' ? sharedHTML() : homeHTML();
  S.foot.innerHTML = view === 'edit' ? editFoot() : view === 'shared' ? sharedFoot() : '';
  S.foot.hidden = view === 'home';
  if (view === 'edit') {
    $('.ml-name', S.body).value = draft.name;
    bindFind();
  }
  S.sh.setTitle(view === 'shared' ? 'A line shared with you' : TITLE);
  refresh();
  build();
}
/** Bring the year-dependent parts of the view up to date. */
function refresh() {
  if (!S) return;
  if (view === 'edit' && draft) {
    const y = app.state.year, a = analyse(draft, y);
    setHTML($('.ml-hint', S.body), hintHTML(a));
    setHTML($('.ml-read', S.body), readHTML(draft, a, y));
    const ae = document.activeElement, keep = ae?.classList?.contains('ml-rn') && S.body.contains(ae) ? { j: ae.dataset.j, a: ae.selectionStart, b: ae.selectionEnd } : null;
    setHTML($('.ml-stops', S.body), stopsHTML(draft, a, y, true));
    if (keep) { const f = $(`.ml-rn[data-j="${keep.j}"]`, S.body); if (f) { f.focus(); try { f.setSelectionRange(keep.a, keep.b); } catch {} } }
    const u = $('[data-act="undo"]', S.foot), sv = $('[data-act="save"]', S.foot), sh = $('[data-act="share-draft"]', S.foot);
    if (u) u.disabled = !undo.length;
    if (sv) sv.disabled = draft.stops.length < 2;
    if (sh) sh.disabled = draft.stops.length < 2;
    $('.ml-yr', S.body) && ($('.ml-yr', S.body).textContent = y);
  } else if (view === 'shared' && shared) {
    setHTML($('.ml-read', S.body), readHTML(shared, analyse(shared, shared.year), shared.year));
  }
}
const setHTML = (el, h) => { if (el && el._h !== h) { el.innerHTML = h; el._h = h; } };
function say(msg, toast = false) {
  const el = S && $('.ml-say', S.body);
  if (el) el.textContent = msg;
  if (toast || !el) app.toast(msg, 2600);
}
function select(j, focus) {
  if (!S) return;
  S.sel = j;
  for (const li of S.body.querySelectorAll('.ml-stop')) li.classList.toggle('is-sel', +li.dataset.j === j);
  const li = $(`.ml-stop[data-j="${j}"]`, S.body);
  li?.scrollIntoView?.({ block: 'nearest' });
  const f = focus && li && $('.ml-rn', li);
  if (f) { f.focus(); f.select(); }
}

function dotsHTML(ids, y) {
  return ids.map((id) => `<i style="background:${net.color(id)}" title="${esc(net.lineName(id, y))}"></i>`).join('');
}
function homeHTML() {
  const items = lines.map((L, k) => {
    const a = analyse(L, L.year), nm = esc(L.name);
    return `<li class="ml-item" data-k="${k}">
      <span class="ml-swl" style="--c:${L.color}" aria-hidden="true"></span>
      <button type="button" class="ml-meta" data-act="fit" aria-label="Go to ${nm} on the map"><b>${nm}</b>
        <small>${plural(a.n, 'stop')} · ${a.km.toFixed(1)} km · ${L.year}${L.loop ? ' · loop' : ''}</small></button>
      <button type="button" class="ml-ib" data-act="toggle" aria-pressed="${L.shown}" aria-label="Show ${nm} on the map" title="Show on the map">${SVG.eye}</button>
      <button type="button" class="ml-ib" data-act="edit" aria-label="Edit ${nm}" title="Edit">${SVG.edit}</button>
      <button type="button" class="ml-ib" data-act="share" aria-label="Copy a link to ${nm}" title="Copy a link">${SVG.link}</button>
      <button type="button" class="ml-ib ml-del" data-act="del" aria-label="Delete ${nm}" title="Delete">${SVG.bin}</button>
    </li>`;
  }).join('');
  const t = coarse() ? 'Tap' : 'Click';
  return `<div class="ml">
    <p class="ml-intro">Draw the line you wish London had. ${t} stations to join them up, ${t.toLowerCase()} empty streets for new ones, then save it or share a link.</p>
    <div class="ml-row">
      <button type="button" class="ml-btn ml-primary" data-act="new"${lines.length >= MAX_LINES ? ' disabled' : ''}>Start a new line</button>
      ${draft ? `<button type="button" class="ml-btn" data-act="resume">Carry on drawing</button>` : ''}
    </div>
    <h3 class="ml-h">Your lines</h3>
    ${lines.length ? `<ul class="ml-saved">${items}</ul>` : '<p class="ml-empty">None yet. Lines you save are listed here, and stay on the map in every year until you hide them.</p>'}
    <p class="ml-small">Your lines are kept in this browser only. A fan’s sketchbook: not affiliated with or endorsed by TfL.</p>
    <p class="ml-say vh" aria-live="polite"></p>
  </div>`;
}
function editHTML() {
  const sw = PALETTE.map(([c, name]) => `<label class="ml-sw" style="--c:${c}" title="${name}"><input type="radio" name="ml-col" value="${c}" aria-label="${name}"${c === draft.color ? ' checked' : ''}><span></span></label>`).join('');
  return `<div class="ml ml-edit">
    <div class="ml-top"><button type="button" class="ml-back" data-act="home">‹ My lines</button><span class="ml-in">Proposed in <b class="ml-yr">${app.state.year}</b></span></div>
    <div class="ml-form">
      <input class="ml-name" type="text" maxlength="${NAME_MAX}" aria-label="Line name" placeholder="Name your line" autocomplete="off" spellcheck="false">
      <div class="ml-colours" role="radiogroup" aria-label="Line colour">${sw}</div>
    </div>
    <p class="ml-hint"></p>
    <div class="ml-find">
      <input class="ml-q" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="ml-opts"
        aria-label="Add a station by name" placeholder="Add a station by name…" autocomplete="off" spellcheck="false">
      <ul class="ml-opts" id="ml-opts" role="listbox" aria-label="Stations open this year" hidden></ul>
    </div>
    <div class="ml-read"></div>
    <ol class="ml-stops" aria-label="Your stops, in order"></ol>
    <p class="ml-say vh" aria-live="polite"></p>
  </div>`;
}
function editFoot() {
  return `<div class="ml-acts">
    <button type="button" class="ml-btn" data-act="undo" aria-label="Undo" title="Undo (Ctrl+Z)">${SVG.undo}<span class="ml-bl">Undo</span></button>
    <button type="button" class="ml-btn ml-quiet" data-act="discard" aria-label="Discard this line"><span class="ml-bl">Discard</span></button>
    <span class="ml-gap"></span>
    <button type="button" class="ml-btn" data-act="share-draft" aria-label="Copy a link to this line">${SVG.link}<span class="ml-bl">Share</span></button>
    <button type="button" class="ml-btn ml-primary" data-act="save"><span class="ml-bl">Save</span></button>
  </div>
  <p class="ml-linkbox" hidden><input type="text" readonly aria-label="Link to your line"></p>`;
}
function sharedHTML() {
  const L = shared, a = analyse(L, L.year);
  return `<div class="ml ml-shared">
    <p class="ml-intro">Someone drew this line and sent you a link. It isn’t saved in this browser yet.</p>
    <div class="ml-title"><span class="ml-swl" style="--c:${L.color}" aria-hidden="true"></span><b>${esc(L.name || 'Untitled line')}</b><span class="ml-in">proposed in ${L.year}</span></div>
    <div class="ml-read"></div>
    <ol class="ml-stops is-ro" aria-label="Its stops, in order">${stopsHTML(L, a, L.year, false)}</ol>
    <p class="ml-small">A fan’s sketch: not affiliated with or endorsed by TfL.</p>
    <p class="ml-say vh" aria-live="polite"></p>
  </div>`;
}
function sharedFoot() {
  return `<div class="ml-acts"><button type="button" class="ml-btn ml-quiet" data-act="close"><span class="ml-bl">Close</span></button><span class="ml-gap"></span>
    <button type="button" class="ml-btn ml-primary" data-act="import"><span class="ml-bl">Save to my lines</span></button></div>`;
}
function hintHTML(a) {
  if (app.state.mode !== 'map') return 'Switch to the Map view to draw.';
  const t = coarse() ? 'Tap' : 'Click';
  if (!a.n) return `${t} a station to start, or ${t.toLowerCase()} empty streets for a new station.`;
  if (a.n === 1) return `Now ${t.toLowerCase()} the next stop.`;
  return `${t} more stops to carry on.${a.fresh ? ' Drag a new station to move it.' : ''}${a.n >= 3 && !draft.loop ? ` ${t} the first stop to make a loop.` : ''}`;
}
function readHTML(L, a, y) {
  const num = (v, label) => `<div><b>${v}</b><span>${label}</span></div>`;
  const K = KINDS?.tube;
  let h = `<div class="ml-nums">${num(a.n, a.n === 1 ? 'stop' : 'stops')}${num(a.km.toFixed(1), 'km')}${num(a.inter, a.inter === 1 ? 'interchange' : 'interchanges')}${num(a.fresh, 'new')}`
    + (a.min != null ? num('~' + Math.round(a.min), 'min ride') : '') + '</div>';
  const notes = [];
  if (a.lines.length) notes.push(`Meets ${a.lines.map((id) => `<span class="ml-ln"><i style="background:${net.color(id)}"></i>${esc(net.lineName(id, y))}</span>`).join(' ')}`);
  else if (a.n) notes.push(`Meets no line open in ${y}.`);
  if (a.reopen) notes.push(`Reopens ${plural(a.reopen, 'station')} closed by ${y}.`);
  if (a.later) notes.push(`${plural(a.later, 'stop')} not open yet in ${y}.`);
  if (notes.length) h += `<p class="ml-meets">${notes.join(' ')}</p>`;
  if (a.min != null && K) h += `<p class="ml-note">Time: an estimate from the journey planner’s model for modern tube trains (${K.v} km/h, ${K.stop} s to brake and pull away, ${K.dwell} s at each stop), with no wait for the first train.</p>`;
  return h;
}
function stopsHTML(L, a, y, edit) {
  const items = L.stops.map((s, j) => {
    const p = a.per[j], name = stopName(s, y), nm = esc(name);
    const tag = p.kind === 'new' ? 'new' : p.kind === 'closed' ? 'closed' : p.kind === 'later' ? (p.from ? `opens ${p.from}` : 'not open') : '';
    const met = p.lines.length ? `<span class="vh">, meets ${esc(p.lines.map((id) => net.lineName(id, y)).join(', '))}</span>` : '';
    const label = edit && s.s == null
      ? `<input class="ml-rn" data-j="${j}" type="text" value="${nm}" maxlength="${ST_MAX}" aria-label="Name of new station, stop ${j + 1}" autocomplete="off" spellcheck="false">`
      : `<span class="ml-sn">${nm}${met}</span>`;
    return `<li class="ml-stop is-${p.kind}${S?.sel === j ? ' is-sel' : ''}${j === L.stops.length - 1 ? ' is-last' : ''}" data-j="${j}"><span class="ml-pin" style="--c:${L.color}" aria-hidden="true"></span>${label}
      <span class="ml-dots" aria-hidden="true">${dotsHTML(p.lines, y)}</span>${tag ? `<small class="ml-tag">${tag}</small>` : ''}
      ${edit ? `<button type="button" class="ml-x" data-act="rm" data-j="${j}" aria-label="Remove ${nm}" title="Remove">✕</button>` : ''}</li>`;
  });
  if (L.loop && L.stops.length >= 3) {
    items.push(`<li class="ml-stop ml-loop"><span class="ml-pin" style="--c:${L.color}" aria-hidden="true"></span><span class="ml-sn">↺ back to ${esc(stopName(L.stops[0], y))}</span>
      ${edit ? `<button type="button" class="ml-x" data-act="unloop" aria-label="Don't loop back" title="Don't loop back">✕</button>` : ''}</li>`);
  }
  return items.join('');
}

function onAct(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act, k = +b.closest('[data-k]')?.dataset.k, L = lines[k];
  // starting another line, or editing a saved one, replaces an unsaved one: ask first
  if ((act === 'new' || act === 'edit') && draft?.stops.length && !(act === 'edit' && L && draft.id === L.id) && !b.dataset.armed) {
    twoStep(b, 'Press again to replace the line you haven’t saved', () => {});
    say('You have a line you haven’t saved: press again to replace it, or Carry on drawing.', true);
    return;
  }
  switch (act) {
    case 'new': newLine(); break;
    case 'resume': show('edit'); setCompact(phone()); break;
    case 'home': show('home'); setCompact(false); break;
    case 'toggle':
      if (!L) break;
      L.shown = !L.shown; saveLines(); build();
      b.setAttribute('aria-pressed', String(L.shown));
      say(L.shown ? `${L.name} is on the map.` : `${L.name} is hidden.`);
      break;
    case 'fit':
      if (!L) break;
      if (!L.shown) { L.shown = true; saveLines(); build(); $('[data-act="toggle"]', b.parentElement)?.setAttribute('aria-pressed', 'true'); }
      if (app.state.mode !== 'map') app.setMode('map');
      fit(L);
      break;
    case 'edit': editLine(k); break;
    case 'share': if (L) copyLink(L, b); break;
    case 'del':
      if (!L) break;
      if (!b.dataset.armed) say(`Press the bin again to delete “${L.name}”.`, true);   // (red alone doesn't say it)
      twoStep(b, `Press again to delete ${L.name}`, () => { lines.splice(k, 1); saveLines(); build(); show('home'); say(`Deleted ${L.name}.`, true); });
      break;
    case 'undo': doUndo(); break;
    case 'discard':
      if (!draft?.stops.length) discard(); else twoStep(b, 'Press again to throw this line away', discard);
      break;
    case 'save': saveLine(); break;
    case 'share-draft': if (draft?.stops.length >= 2) copyLink({ ...draft, year: app.state.year, name: cleanName(draft.name, NAME_MAX) }, b); break;
    case 'rm': removeStop(+b.dataset.j); break;
    case 'unloop': snapshot(); draft.loop = false; changed('It no longer loops back.'); break;
    case 'import': importShared(); break;
    case 'close': S?.sh.close(); break;
  }
}
function onInput(e) {
  const t = e.target;
  if (!draft || view !== 'edit') return;
  if (t.classList.contains('ml-name')) { draft.name = cleanName(t.value, NAME_MAX); saveDraft(); }
  else if (t.name === 'ml-col' && t.checked) { draft.color = colorOk(t.value); saveDraft(); build(); refresh(); }
  else if (t.classList.contains('ml-rn') && e.type === 'input') rename(+t.dataset.j, t.value);
  else if (t.classList.contains('ml-rn') && e.type === 'change') { t.value = draft.stops[+t.dataset.j]?.n ?? t.value; }
}

// ---------------------------------------------------------------- the station search (the keyboard path)
function stationsOpen(y) {
  if (findCache.y === y) return findCache.list;
  const list = [];
  net.stations.forEach((st, i) => {
    const ls = net.stationLines(st, y, ALL);
    if (!ls.length) return;
    const name = net.stationName(st, y), f = fold(name);
    list.push({ i, name, lines: ls, f, words: f.split(/[^a-z0-9]+/).filter(Boolean) });
  });
  list.sort((a, b) => a.name.localeCompare(b.name));
  return (findCache = { y, list }).list;
}
function findStations(q, y) {
  const Q = fold(q).trim();
  if (!Q) return [];
  const qw = Q.split(/[^a-z0-9]+/).filter(Boolean);
  const hits = [];
  for (const e of stationsOpen(y)) {
    const sc = e.f.startsWith(Q) ? 3 : qw.every((w) => e.words.some((x) => x.startsWith(w))) ? 2 : e.f.includes(Q) ? 1 : 0;
    if (sc) hits.push({ ...e, sc });
  }
  hits.sort((a, b) => b.sc - a.sc || a.name.length - b.name.length || a.name.localeCompare(b.name));
  return hits.slice(0, 8);
}
function bindFind() {
  const q = $('.ml-q', S.body), list = $('.ml-opts', S.body);
  let hits = [], active = -1;
  const close = () => { list.hidden = true; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); active = -1; };
  const mark = () => {
    [...list.children].forEach((li, n) => li.setAttribute('aria-selected', String(n === active)));
    const li = list.children[active];
    if (li?.id) { q.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); }
  };
  const showList = () => {
    const y = app.state.year;
    hits = findStations(q.value, y);
    const on = new Set(draft.stops.map((s) => s.s));
    // two stations of one name (Liverpool Street's tube, rail and Elizabeth line records): say which is which
    const which = (h) => (hits.some((o) => o !== h && o.name === h.name)
      ? ` <i>· ${esc(h.lines.map((id) => net.lineName(id, y).replace(/ line( \(Overground\))?$/, '')).join(', '))}</i>` : '');
    list.innerHTML = hits.map((h, n) => `<li class="ml-opt${on.has(h.i) ? ' is-on' : ''}" role="option" id="ml-o${n}" data-n="${n}" aria-selected="false">
        <span class="ml-dots" aria-hidden="true">${dotsHTML(h.lines.slice(0, 6), y)}</span><b>${esc(h.name)}${which(h)}</b>${on.has(h.i) ? '<small>on your line</small>' : ''}</li>`).join('')
      || `<li class="ml-none" role="presentation">No station open in ${y} matches “${esc(q.value.trim())}”.</li>`;
    list.hidden = false;
    q.setAttribute('aria-expanded', 'true');
    active = hits.length ? 0 : -1;
    mark();
  };
  const pick = (n) => {
    const h = hits[n];
    if (!h) return;
    q.value = '';
    close();
    addStation(h.i, { via: 'search' });
    q.focus();
  };
  q.addEventListener('input', () => (q.value.trim() ? showList() : close()));
  q.addEventListener('blur', () => setTimeout(close, 150));
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) { if (q.value.trim()) showList(); return; }
      if (!hits.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
      mark();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!list.hidden && hits[active]) pick(active);
    } else if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault(); e.stopPropagation(); close();
    }
  });
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => { const li = e.target.closest('[data-n]'); if (li) pick(+li.dataset.n); });
}

// ============================================================================ the test hook (window.__tt.myline)
const api = {
  open: () => open(),
  close: () => S?.sh.close(),
  start: () => newLine(),
  addStation: (i) => addStation(i),
  addStationById: (id) => addStation(idIndex.get(id)),
  addNew: (lon, lat, name) => addNew([lon, lat], { name }),
  remove: (j) => removeStop(j),
  rename: (j, v) => { rename(j, v); build(); refresh(); },
  undo: () => doUndo(),
  setName: (v) => { if (draft) { draft.name = cleanName(v, NAME_MAX); saveDraft(); const i = S && $('.ml-name', S.body); if (i) i.value = draft.name; } },
  setColor: (c) => { if (draft) { draft.color = colorOk(c); saveDraft(); build(); } },
  save: () => saveLine(),
  edit: (k) => editLine(k),
  toggle: (k) => { if (lines[k]) { lines[k].shown = !lines[k].shown; saveLines(); build(); if (S && view === 'home') show('home'); } },
  del: (k) => { lines.splice(k, 1); saveLines(); build(); if (S && view === 'home') show('home'); },
  lines: () => lines.map(toStored),
  draft: () => (draft ? toStored(draft) : null),
  readout: (y = app.state.year) => (draft ? analyse(draft, y) : null),
  analyse: (stored, y) => { const L = fromStored(stored, 1); return L ? analyse(L, y ?? L.year) : null; },
  encode: (stored) => { const L = fromStored(stored, 1); return L ? encode(L) : null; },
  decode: (code) => { const L = decode(code); return L ? toStored(L) : null; },
  link: (k) => (k == null ? (draft ? shareURL({ ...draft, year: app.state.year }) : null) : lines[k] ? shareURL(lines[k]) : null),
  unmorph, curveKm: (stored) => { const L = fromStored(stored, 1); return L ? curve(L).km : null; },
  get view() { return view; }, get drawing() { return drawing; }, get layers() { return layersOn; },
  get listening() { return !!offRender; }, fc: () => fc,
};
