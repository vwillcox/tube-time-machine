// The 2D map: London today underneath, the network for the chosen year on top,
// historic maps blended in between.

const OFM = 'https://tiles.openfreemap.org/styles/';
export const BASES = {
  light: { style: OFM + 'positron' },
  voyager: { style: OFM + 'liberty' },
  dark: { style: OFM + 'dark' },
  vintage: { style: OFM + 'positron', vintage: true },
};
// 'future' is future.js's proposed extensions: its layers ride along through base-style changes too
const MINE = new Set(['lines', 'stations', 'slice', 'junctions', 'live', 'overlay', 'nls', 'byo', 'future']);
const NO_FEATURES = { type: 'FeatureCollection', features: [] };
// The lines and stations sources hold empty slots, marked hide: 1 (see Map2D._send): every layer on them filters them out
const HIDDEN = { hide: 1 };
const SHOWN = ['!=', ['get', 'hide'], 1];
const shown = (filter) => ['all', SHOWN, filter];
// has a slot moved? (coordinates: a Point's [x, y] or a LineString's [[x, y], ...])
const sameCoords = (a, b) => a === b || (a.length === b.length && a.every((p, i) => (typeof p === 'number' ? p === b[i] : p[0] === b[i][0] && p[1] === b[i][1])));
const OPACITY_PROPS = {
  background: ['background-opacity'], fill: ['fill-opacity'], line: ['line-opacity'], symbol: ['text-opacity', 'icon-opacity'],
  raster: ['raster-opacity'], 'fill-extrusion': ['fill-extrusion-opacity'], circle: ['circle-opacity', 'circle-stroke-opacity'],
  hillshade: ['hillshade-exaggeration'],
};

// Turn any CSS colour into an old-paper, sepia version of itself.
const _cx = document.createElement('canvas').getContext('2d');
function sepia(c) {
  if (typeof c !== 'string') return c;
  _cx.fillStyle = '#000'; _cx.fillStyle = c;
  const v = _cx.fillStyle;
  let r, g, b, a = 1;
  if (v[0] === '#') { r = parseInt(v.slice(1, 3), 16); g = parseInt(v.slice(3, 5), 16); b = parseInt(v.slice(5, 7), 16); }
  else { const m = v.match(/[\d.]+/g); if (!m) return c; [r, g, b] = m.map(Number); a = m[3] !== undefined ? +m[3] : 1; }
  // put its brightness on an ink-to-paper ramp, stretched because Positron is so pale,
  // and keep a hint of the original so water and parks still read
  const t = Math.min(1, Math.max(0, ((0.299 * r + 0.587 * g + 0.114 * b) / 255 - 0.3) / 0.68));
  const ink = [70, 50, 32], paper = [244, 234, 211];
  const mix = (i) => Math.round((ink[i] + (paper[i] - ink[i]) * t) * 0.88 + [r, g, b][i] * 0.12);
  return `rgba(${mix(0)},${mix(1)},${mix(2)},${a})`;
}
// Sepia a paint value: a plain colour, the colours inside an expression, or old-style {stops}.
function tint(v, top = true) {
  if (typeof v === 'string') return top || /^(#|rgb|hsl)/i.test(v) ? sepia(v) : v;
  if (Array.isArray(v)) return v.map((x) => tint(x, false));
  if (v && typeof v === 'object' && Array.isArray(v.stops)) return { ...v, stops: v.stops.map(([z, c]) => [z, tint(c)]) };
  return v;
}

// OpenFreeMap's styles compare properties many features lack (ref_length, rank) in expression
// filters, so MapLibre's worker warns "Expected value to be of type number, but found null".
// Give a missing value a default that keeps the comparison false, as it was.
function quietFilter(f) {
  if (!Array.isArray(f)) return f;
  const [op, a, b] = f;
  if (['<', '<=', '>', '>='].includes(op) && Array.isArray(a) && a[0] === 'get' && a.length === 2 && typeof b === 'number') {
    return [op, ['coalesce', a, op[0] === '<' ? 1e9 : -1e9], b];
  }
  return f.map(quietFilter);
}

/** Get a base style ready: quieter filters, and the old-paper look for Vintage. Base layers only.
 *  (Exported for js/features/compare.js, whose second map must start on the same base style.) */
export function prepBase(style, vintage) {
  // road-number shields are clutter on a Tube map, and today's station icons would be wrong in 1900
  style.layers = style.layers.filter((l) => !/shield|poi_transit/.test(l.id));
  for (const l of style.layers) {
    if (l.filter) l.filter = quietFilter(l.filter);
    if (!vintage) continue;
    for (const [k, v] of Object.entries(l.paint || {})) if (k.endsWith('-color')) l.paint[k] = tint(v);
    if (l.type === 'background') l.paint = { ...(l.paint || {}), 'background-color': '#efe3c8' };
  }
  return style;
}

// Lighten a line colour that would vanish on a dark base map (the Northern line is black).
function lift(c) {
  const rgb = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  if (c.length !== 7 || rgb.some(Number.isNaN)) return c;
  const lum = (p) => p.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
  // a black or dark grey line goes nearly white, so it isn't mistaken for the silver Jubilee
  const goal = Math.max(...rgb) - Math.min(...rgb) < 0.06 && lum(rgb) < 0.12 ? 0.6 : 0.12;
  let t = 0, p = rgb;
  while (lum(p) < goal && t < 0.95) { t += 0.05; p = rgb.map((x) => x + (1 - x) * t); }
  return t ? '#' + p.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('') : c;
}

// ---------------------------------------------------- ghosts
// How closed routes look on each base map: a soft casing in the map's own paper colour, the ghost's
// dashes, a fill for the hollow station rings, muted italic names, and the halo round the icons.
const GHOST_LOOK = {
  light: { casing: 'rgba(255,255,255,0.9)', op: 0.85, fill: 'rgba(255,255,255,0.8)', label: '#5d636e', halo: 'rgba(255,255,255,0.95)' },
  voyager: { casing: 'rgba(255,255,255,0.9)', op: 0.85, fill: 'rgba(255,255,255,0.8)', label: '#5d636e', halo: 'rgba(255,255,255,0.95)' },
  dark: { casing: 'rgba(10,12,16,0.8)', op: 0.78, fill: 'rgba(16,18,23,0.85)', label: '#a9b0bb', halo: 'rgba(12,14,18,0.92)' },
  vintage: { casing: 'rgba(245,236,214,0.92)', op: 0.85, fill: 'rgba(245,236,214,0.85)', label: '#6b5843', halo: 'rgba(245,236,214,0.95)' },
};
// on the dark map a ghost is a pale tint of its line, so even the dark blues and the black Northern show
function pale(c) {
  const l = lift(c);
  if (l.length !== 7) return l;
  return '#' + [1, 3, 5].map((i) => Math.round(parseInt(l.slice(i, i + 2), 16) * 0.6 + 255 * 0.4).toString(16).padStart(2, '0')).join('');
}

/** A signed-distance icon (it takes any icon-color and a halo): sd(x, y) is the distance in px from
 *  the shape's edge, negative inside, with (0, 0) the middle. */
function sdfImage(size, sd) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 4;
      data[k] = data[k + 1] = data[k + 2] = 255;
      data[k + 3] = Math.max(0, Math.min(255, Math.round(191 - 32 * sd(x + 0.5 - size / 2, y + 0.5 - size / 2))));
    }
  }
  return { width: size, height: size, data };
}
/** A ring of radius R and half-thickness w: broken into `dashes`, or with a notch (half-angle, radians) at the top. */
function ringSD(R, w, { dashes = 0, on = 0.6, notch = 0 } = {}) {
  return (x, y) => {
    const v = Math.abs(Math.hypot(x, y) - R) - w;            // across the ring
    const a = Math.atan2(x, -y);                             // round it: 0 at the top, clockwise
    let u = -Infinity;                                       // along it, from the nearest end of the solid part
    if (dashes) {
      const per = (2 * Math.PI) / dashes, ph = ((a % per) + per) % per;
      u = (Math.abs(ph - per / 2) - (per * on) / 2) * R;
    } else if (notch) u = (notch - Math.abs(a)) * R;
    const ou = Math.max(u, 0), ov = Math.max(v, 0);
    return ou || ov ? Math.hypot(ou, ov) : Math.max(u, v);
  };
}
/** A disc of radius R with a rounded nose pointing north, its tip T from the middle (a tangent "teardrop"). */
function bulletSD(R, T, r = 2.5) {
  const h = T - r, b = (R - r) / h, a = Math.sqrt(1 - b * b);
  return (x, y) => {
    const u = Math.abs(x), v = -y;                           // v is up, towards the nose
    const k = a * v - b * u;
    if (k < 0) return Math.hypot(u, v) - R;                  // round the back of the disc
    if (k > a * h) return Math.hypot(u, v - h) - r;          // round the tip
    return a * u + b * v - R;                                // along the straight flanks
  };
}
/** A "^" pointing north: arms s either side, apex `up` above the middle, ends `down` below it, half-thickness w. */
function chevronSD(s, up, down, w) {
  const seg = (x, y, bx) => {
    const dx = bx, dy = down + up, t = Math.max(0, Math.min(1, (x * dx + (y + up) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - t * dx, y + up - t * dy);
  };
  return (x, y) => Math.min(seg(x, y, -s), seg(x, y, s)) - w;
}
const ICONS = {
  'tt-ghost-ring': () => sdfImage(48, ringSD(15, 2.6, { dashes: 8, on: 0.58 })),   // a closed station: a hollow, dashed ring
  'tt-junction': () => sdfImage(64, ringSD(21, 3.4, { notch: 0.55 })),              // where a ghost left: a ring, notched its way
  'tt-train': () => sdfImage(72, bulletSD(18, 28)),                                // a live train, nose to the way it's heading
  'tt-train-dot': () => sdfImage(52, (x, y) => Math.hypot(x, y) - 18),             // a DLR train: only a rough guess, so no heading
  'tt-chevron': () => sdfImage(32, chevronSD(7, 6, 3.5, 2.4)),                     // drawn over a train's disc, pointing the same way
};

// the search highlight's ring radius in px by zoom, just outside the station dot: [zoom, px]
const HL_STOPS = [[8, 6.5], [11, 10], [14, 16], [17, 23]];

// ---------------------------------------------------- live trains
// icon-size by zoom: a train's disc (18 icon px at pixelRatio 2, so 18 * size CSS px across) is well
// clear of an interchange's dot from zoom 12 on, and still a readable blob at 10-11
const LIVE_SIZE = [8, 0.5, 10, 0.64, 12, 0.9, 14, 1.25, 17, 1.75];
const LIVE_SIZE_EXPR = ['interpolate', ['linear'], ['zoom'], ...LIVE_SIZE];
/** The radius of a train's disc in CSS px at zoom z (for picking, and the selection ring). */
function liveRadius(z) {
  const s = LIVE_SIZE;
  let k = 2;
  while (k < s.length - 2 && z > s[k]) k += 2;
  const t = Math.max(0, Math.min(1, (z - s[k - 2]) / (s[k] - s[k - 2])));
  return 9 * (s[k - 1] + (s[k + 1] - s[k - 1]) * t);
}
// the casing round each train, and the labels, on each base map
const LIVE_LOOK = {
  light: { halo: '#ffffff', label: '#1b1d22', labelHalo: 'rgba(255,255,255,0.94)' },
  voyager: { halo: '#ffffff', label: '#1b1d22', labelHalo: 'rgba(255,255,255,0.94)' },
  dark: { halo: 'rgba(255,255,255,0.92)', label: '#f4f5f7', labelHalo: 'rgba(8,10,14,0.9)' },
  vintage: { halo: '#fbf6ea', label: '#3a2e21', labelHalo: 'rgba(245,236,214,0.94)' },
};

// Scale an opacity paint value by v, keeping any zoom curve it has (MapLibre only allows
// ["zoom"] at the top of an expression, so scale the curve's outputs instead of wrapping it).
function fade(orig, v) {
  if (v >= 0.999) return orig;
  if (orig === undefined || orig === null) return v;
  if (typeof orig === 'number') return orig * v;
  if (Array.isArray(orig)) {
    const [op] = orig, input = op === 'interpolate' ? orig[2] : op === 'step' ? orig[1] : null;
    if (Array.isArray(input) && input[0] === 'zoom') {
      const out = orig.slice();
      for (let i = op === 'interpolate' ? 4 : 2; i < out.length; i += 2) out[i] = fade(out[i], v);
      return out;
    }
    return ['*', v, orig];
  }
  if (typeof orig === 'object' && Array.isArray(orig.stops)) return { ...orig, stops: orig.stops.map(([z, o]) => [z, typeof o === 'number' ? o * v : o]) };
  return v;
}

export class Map2D {
  constructor(el, net, opts) {
    this.net = net;
    this.opts = opts;
    // a bright map under a dark interface glares: start on the dark base map in dark mode
    this.baseStyle = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    this.baseOpacity = 1;
    this.morphAmt = 0;
    this.overlay = null;
    this.overlayOpacity = 0.7;
    this.slicing = null;
    this.map = new maplibregl.Map({
      container: el,
      center: [-0.115, 51.515],
      zoom: 10.6,
      minZoom: 7,
      maxZoom: 18,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
      // No preserveDrawingBuffer: keeping it costs a full-canvas copy every frame (12 MB at a phone's 3×). The only
      // reader, _capture(), draws the canvas in the same task as m.redraw(), before the buffer is presented.
      // Phones at 3× draw at 2×: 2.25× fewer pixels to fill each frame, and lines and labels still look crisp.
      ...(window.devicePixelRatio > 2 ? { pixelRatio: 2 } : {}),
      maxTileCacheSize: 500,          // tiles kept in memory per source (default is about 60 at desktop size), so panning back is instant
      maxTileCacheZoomLevels: 8,      // keep parsed tiles from more zoom levels while zooming in and out
    });
    // set the style here rather than in the options, so it goes through prepBase like every later one
    this.map.setStyle(BASES[this.baseStyle].style, { transformStyle: (_, next) => prepBase(next, BASES[this.baseStyle].vintage) });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    this.ready = new Promise((res) => this.map.on('load', () => { this._setup(); res(); }));
  }

  _setup() {
    const m = this.map;
    this._loaded = true;
    m.addSource('lines', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('stations', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('slice', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('junctions', { type: 'geojson', data: NO_FEATURES });
    m.addSource('live', { type: 'geojson', data: this._data?.live || NO_FEATURES });
    this._icons();

    const W = ['interpolate', ['exponential', 1.6], ['zoom'], 8, 1.2, 11, 2.6, 14, 6, 17, 12];
    const off = (k) => ['interpolate', ['exponential', 1.6], ['zoom'], 8, ['*', ['get', 'off'], 1.2 * k], 11, ['*', ['get', 'off'], 2.6 * k], 14, ['*', ['get', 'off'], 6 * k], 17, ['*', ['get', 'off'], 12 * k]];
    // a ghost: dashes of its line's colour, a little thinner than a live line, on a soft casing of the map's paper
    const GW = ['interpolate', ['exponential', 1.6], ['zoom'], 8, 1.4, 11, 2.7, 14, 5, 17, 9.5];
    m.addLayer({ id: 'ghost-casing', type: 'line', source: 'lines', filter: shown(['==', ['get', 'ghost'], 1]),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': GHOST_LOOK.light.casing, 'line-blur': 1.2,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 8, 3, 11, 5.5, 14, 10, 17, 17] } });
    m.addLayer({ id: 'ghost-lines', type: 'line', source: 'lines', filter: shown(['==', ['get', 'ghost'], 1]),
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': GW, 'line-opacity': GHOST_LOOK.light.op, 'line-dasharray': [1.7, 1.15] } });
    // on the dark map only (see _theme), a pale edge under the darkest lines, which are still drawn in
    // their true colours: the Northern is black there too
    m.addLayer({ id: 'lines-casing', type: 'line', source: 'lines', filter: ['==', ['get', 'ghost'], -1],
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': '#e8e8e8', 'line-offset': off(1),
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 8, 3.4, 11, 4.8, 14, 8.2, 17, 14.2] } });
    m.addLayer({ id: 'lines', type: 'line', source: 'lines', filter: shown(['!=', ['get', 'ghost'], 1]),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': W, 'line-offset': off(1) } });
    const rr = (r) => ['case', ['==', ['get', 'ghost'], 1], r * 0.85, ['>', ['get', 'n'], 1], r * 1.25, r];
    const R = ['interpolate', ['linear'], ['zoom'], 8, rr(1.4), 11, rr(3), 14, rr(6.5), 17, rr(11)];
    const isGhost = ['==', ['get', 'ghost'], 1];
    m.addLayer({ id: 'stations', type: 'circle', source: 'stations', filter: SHOWN,
      paint: {
        'circle-radius': R,
        // a closed station is a hollow disc: its dashed ring is drawn over it by 'ghost-rings'
        'circle-color': ['case', isGhost, GHOST_LOOK.light.fill, '#ffffff'],
        'circle-stroke-color': ['case', isGhost, '#9a9a9a', ['>', ['get', 'n'], 1], '#111111', ['get', 'color']],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, 0.8, 13, 1.8, 17, 3],
        'circle-stroke-opacity': ['case', isGhost, 0, ['boolean', ['feature-state', 'hover'], false], 1, 0.95],
      } });
    const symbolOnTop = { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map' };
    m.addLayer({ id: 'ghost-rings', type: 'symbol', source: 'stations', filter: shown(isGhost),
      layout: { ...symbolOnTop, 'icon-image': 'tt-ghost-ring', 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.24, 11, 0.5, 14, 0.9, 17, 1.4] },
      paint: { 'icon-color': ['coalesce', ['get', 'gc'], '#8a8a8a'], 'icon-halo-color': GHOST_LOOK.light.halo, 'icon-halo-width': 0.6,
        'icon-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0.9] } });
    // junctions: a soft disc behind the ones that belong to the ghost on show, then a notched ring round each
    m.addLayer({ id: 'ghost-junction-hl', type: 'circle', source: 'junctions', filter: ['in', ['get', 'id'], ['literal', []]],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 8, 11, 13, 14, 23, 17, 33], 'circle-color': ['get', 'color'], 'circle-opacity': 0.16,
        'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.65 } });
    m.addLayer({ id: 'ghost-junctions', type: 'symbol', source: 'junctions',
      layout: { ...symbolOnTop, 'icon-image': 'tt-junction', 'icon-rotate': ['get', 'rot'],
        // clear of even an interchange's dot, and of the search's ring when one is on it
        'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.48, 11, 0.85, 14, 1.55, 17, 2.3] },
      paint: { 'icon-color': ['get', 'color'], 'icon-halo-color': GHOST_LOOK.light.halo, 'icon-halo-width': 1.2,
        'icon-opacity': ['case', ['==', ['get', 'kind'], 'live'], 1, 0.75] } });
    // live trains (from live.js): a ring round the selected one; each train a disc in its line's colour,
    // nosed and chevroned the way it's heading (a plain dot for the DLR's rough guesses); then the train
    // numbers once there's room, and the selected train's name, always
    const isSel = ['==', ['get', 'sel'], 1], notDot = ['!=', ['get', 'approx'], 1], op = ['get', 'op'];
    const byZoom = (f) => ['interpolate', ['linear'], ['zoom'], ...LIVE_SIZE.flatMap((v, i) => (i % 2 ? [] : [v, f(LIVE_SIZE[i + 1])]))];
    m.addLayer({ id: 'live-sel-ring', type: 'circle', source: 'live', filter: isSel,
      paint: { 'circle-radius': byZoom((s) => 14 * s + 3), 'circle-color': ['get', 'color'], 'circle-opacity': ['*', 0.16, op],
        'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2.5, 'circle-stroke-opacity': op } });
    m.addLayer({ id: 'live-trains', type: 'symbol', source: 'live',
      layout: { ...symbolOnTop, 'icon-image': ['case', notDot, 'tt-train', 'tt-train-dot'], 'icon-rotate': ['get', 'brg'],
        'icon-size': LIVE_SIZE_EXPR, 'symbol-sort-key': ['get', 'z'] },
      paint: { 'icon-color': ['get', 'color'], 'icon-opacity': op, 'icon-halo-color': LIVE_LOOK.light.halo,
        'icon-halo-width': ['interpolate', ['linear'], ['zoom'], 10, 1.2, 14, 2] } });
    m.addLayer({ id: 'live-chevrons', type: 'symbol', source: 'live', filter: notDot,
      layout: { ...symbolOnTop, 'icon-image': 'tt-chevron', 'icon-rotate': ['get', 'brg'], 'icon-size': LIVE_SIZE_EXPR, 'symbol-sort-key': ['get', 'z'] },
      paint: { 'icon-color': ['get', 'chev'], 'icon-opacity': op } });
    m.addLayer({ id: 'live-nums', type: 'symbol', source: 'live', minzoom: 12.5, filter: ['all', notDot, ['!', isSel]],
      layout: {
        'text-field': ['get', 'num'], 'text-font': ['literal', ['Noto Sans Bold']],
        'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 10, 17, 12.5],
        'text-variable-anchor': ['top', 'bottom', 'right', 'left'],
        'text-radial-offset': ['interpolate', ['linear'], ['zoom'], 12, 1.05, 14, 1.2, 17, 1.4], 'text-padding': 1,
      },
      paint: { 'text-color': LIVE_LOOK.light.label, 'text-halo-color': LIVE_LOOK.light.labelHalo, 'text-halo-width': 1.5, 'text-opacity': op } });
    m.addLayer({ id: 'station-labels', type: 'symbol', source: 'stations',
      minzoom: 11,
      filter: shown(['any', ['>', ['get', 'n'], 1], ['>=', ['zoom'], 12.2]]),
      layout: {
        'text-field': ['get', 'name'],
        // closed stations' names are in italics (and muted, in _theme)
        'text-font': ['case', ['==', ['get', 'ghost'], 1], ['literal', ['Noto Sans Italic']], ['literal', ['Noto Sans Regular']]],
        'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 14, 13.5, 17, 16],
        // right of the dot by preference, but any side that fits; busy interchanges get first pick
        'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
        'text-radial-offset': ['interpolate', ['linear'], ['zoom'], 11, 0.75, 14, 1, 17, 1.15],
        'text-justify': 'auto', 'symbol-sort-key': ['-', ['get', 'n']], 'text-optional': true, 'text-padding': 2,
      },
      paint: { 'text-color': ['case', ['==', ['get', 'ghost'], 1], '#8a8a8a', '#1b1d22'], 'text-halo-color': 'rgba(255,255,255,0.92)', 'text-halo-width': 1.6 } });
    // the selected train's name goes over the station names (they make way for it), so none can cover it
    m.addLayer({ id: 'live-sel-label', type: 'symbol', source: 'live', filter: isSel,
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['literal', ['Noto Sans Bold']],
        'text-size': ['interpolate', ['linear'], ['zoom'], 10, 12.5, 14, 14, 17, 16],
        // just outside the selection ring, and never hidden
        'text-anchor': 'left', 'text-max-width': 24, 'text-allow-overlap': true,
        'text-offset': ['interpolate', ['linear'], ['zoom'], 8, ['literal', [1.1, 0]], 10, ['literal', [1.3, 0]], 14, ['literal', [1.75, 0]], 17, ['literal', [1.95, 0]]],
      },
      paint: { 'text-color': LIVE_LOOK.light.label, 'text-halo-color': LIVE_LOOK.light.labelHalo, 'text-halo-width': 2, 'text-opacity': op } });
    m.addLayer({ id: 'slice-line', type: 'line', source: 'slice',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#c8102e', 'line-width': 3, 'line-dasharray': [2, 1.2] } });
    m.addLayer({ id: 'slice-pts', type: 'circle', source: 'slice', filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#c8102e', 'circle-stroke-width': 2.5 } });
    this._theme();

    // MapLibre logs errors itself only while nobody listens, so keep logging the ones that aren't ours to explain
    m.on('error', (e) => {
      if (e.sourceId === 'nls' && this._nlsFail) this._nlsFail(e);
      // a preview copy that won't load: fall back to the full-size map
      else if (e.sourceId === 'overlay' && this.overlay && this._overlayUrl?.includes('/overlay/sm/')) this.setOverlay(this.overlay);
      else console.error(e.error || e);
    });

    this._hover();
    this._liveClicks();
    this._sliceEvents();
  }

  /** My icons. A new base style clears the map's images, so they're put back whenever one is missed. */
  _icons() {
    const m = this.map;
    for (const [id, draw] of Object.entries(ICONS)) if (!m.hasImage(id)) m.addImage(id, draw(), { sdf: true, pixelRatio: 2 });
    if (!this._iconsBound) {
      this._iconsBound = true;
      m.on('styleimagemissing', (e) => { if (ICONS[e.id]) this._icons(); });
    }
  }

  _hover() {
    const m = this.map;
    const tip = document.getElementById('tooltip');
    let hovered = null;
    // the CSS nudges the tip 12px right and down; flip it to the other side near the window's edges
    const place = (x, y) => {
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = (x + 12 + tw > innerWidth - 8 ? Math.max(0, x - tw - 24) : x) + 'px';
      tip.style.top = (y + 12 + th > innerHeight - 8 ? Math.max(0, y - th - 24) : y) + 'px';
    };
    // a live train: its tip wins over a station's or a junction's under it. These handlers are bound
    // before theirs, so they see each mousemove first; liveOn says the pointer is on a train.
    let liveOn = false, liveXY = null, liveT = 0;
    const liveOff = () => {
      if (!liveOn) return;
      liveOn = false;
      if (this._liveTipKey != null) { this._liveTipKey = null; tip.hidden = true; }
      m.getCanvas().style.cursor = this.slicing ? 'crosshair' : '';
    };
    const liveShow = (f) => {
      // no tip for a tap: the tap selects the train, and its card says it all
      const html = this._ptr === 'touch' ? '' : this.liveTip?.(f.properties.key);
      this._liveTipKey = html ? f.properties.key : null;
      tip.hidden = !html;
      if (!html) return;
      tip.innerHTML = html;
      place(liveXY[0], liveXY[1]);
    };
    m.on('mousemove', 'live-trains', (e) => {
      const f = this.slicing ? null : this._liveNearest(e.features, e.point, 3);
      if (!f) { liveOff(); return; }
      liveOn = true;
      if (hovered !== null) { m.setFeatureState({ source: 'stations', id: hovered }, { hover: false }); hovered = null; }
      jShown = false;   // (declared below; these handlers only run once _hover is done)
      m.getCanvas().style.cursor = 'pointer';
      liveXY = [e.originalEvent.clientX, e.originalEvent.clientY]; liveT = performance.now();
      liveShow(f);
    });
    m.on('mouseleave', 'live-trains', liveOff);
    // trains move under a still mouse: setLiveTrains calls this to keep the tip current, and to drop it
    // once its train has moved on
    this._liveRetip = () => {
      const t = performance.now();
      if (t - liveT < 250 || !liveOn) return;
      liveT = t;
      const r = m.getCanvas().getBoundingClientRect(), p = { x: liveXY[0] - r.left, y: liveXY[1] - r.top };
      const f = this._liveNearest(m.queryRenderedFeatures([p.x, p.y], { layers: ['live-trains'] }), p, 3);
      if (f) liveShow(f); else liveOff();
    };
    // a ghost junction: what left the network here (over a station, the station's own tip says it)
    let jShown = false, jTimer = 0;
    const junction = (e, tapped) => {
      if (this.slicing || hovered !== null || liveOn || !this.opts.junctionTip) return;
      if (m.queryRenderedFeatures(e.point, { layers: ['stations'] }).length) return;
      const html = this.opts.junctionTip([...new Set(e.features.map((f) => f.properties.id))]);
      if (!html) return;
      m.getCanvas().style.cursor = 'help';
      tip.innerHTML = html;
      tip.hidden = false;
      jShown = true;
      const r = m.getContainer().getBoundingClientRect();
      place(r.left + e.point.x, r.top + e.point.y);
      clearTimeout(jTimer);
      if (tapped) jTimer = setTimeout(() => { if (jShown) { tip.hidden = true; jShown = false; } }, 5000);   // no mouse to move away
    };
    m.on('mousemove', 'ghost-junctions', (e) => junction(e, false));
    m.on('click', 'ghost-junctions', (e) => junction(e, true));
    m.on('mouseleave', 'ghost-junctions', () => {
      if (!jShown || hovered !== null) return;
      jShown = false; tip.hidden = true;
      m.getCanvas().style.cursor = this.slicing ? 'crosshair' : '';
    });
    // when the map moves under a still mouse (a fly-to) no mouseleave comes: drop the hover and its tip
    m.on('movestart', () => {
      if (hovered === null && !jShown) return;   // the tip isn't the map's (the 3D view shares it)
      if (hovered !== null) m.setFeatureState({ source: 'stations', id: hovered }, { hover: false });
      hovered = null; jShown = false; tip.hidden = true;
      m.getCanvas().style.cursor = this.slicing ? 'crosshair' : '';
    });
    m.on('mousemove', 'stations', (e) => {
      if (this.slicing || liveOn) return;   // a train on the station: its tip is up instead
      m.getCanvas().style.cursor = 'pointer';
      const f = e.features[0];
      if (hovered !== null) m.setFeatureState({ source: 'stations', id: hovered }, { hover: false });
      hovered = f.id;
      m.setFeatureState({ source: 'stations', id: hovered }, { hover: true });
      tip.innerHTML = this.opts.stationTip(f.id);
      tip.hidden = false;
      jShown = false;
      place(e.originalEvent.clientX, e.originalEvent.clientY);
    });
    m.on('mouseleave', 'stations', () => {
      if (hovered !== null) m.setFeatureState({ source: 'stations', id: hovered }, { hover: false });
      hovered = null;
      if (liveOn) return;   // still on a train, and its tip is up
      m.getCanvas().style.cursor = this.slicing ? 'crosshair' : '';
      tip.hidden = true;
    });
  }

  update(state) {
    const { year, groups, morph, ghosts } = state;
    this.morphAmt = morph;
    this._state = state;
    const m = this.map;
    // keep the data current even while a new base style loads: setBaseStyle hands it to the new style
    this._data = this._data || {};
    this._data.lines = this.net.linesGeoJSON(year, groups, morph, ghosts);
    this._data.stations = this.net.stationsGeoJSON(year, groups, morph, ghosts);
    if (this._hl != null && this._pulseData !== this._data.stations) this._pulseAt();   // the station may have moved, opened or closed
    // where ghosts left the network (cached per year, so the same object comes back while it's unchanged)
    this._data.junctions = ghosts && this.opts.ghosts ? this.opts.ghosts.junctionsGeoJSON(year, groups, morph) : NO_FEATURES;
    if (!m.getSource('lines')) return;
    // the network only hands back a new object when something has changed: most years nothing has, and
    // each change costs a worker round trip and a reload of every tile on screen (see _send)
    this._sent ||= {};
    for (const k of ['lines', 'stations']) {
      if (this._sent[k] === this._data[k]) continue;
      this._sent[k] = this._data[k];
      this._send(k, this._data[k], morph);
    }
    if (this._jShown !== this._data.junctions && m.getSource('junctions')) {
      // each year brings a new object, but usually the same junctions: only send them when they differ (a few KB to compare)
      const s = JSON.stringify(this._data.junctions);
      if (s !== this._jText) m.getSource('junctions').setData(this._data.junctions);
      this._jShown = this._data.junctions;
      this._jText = s;
    }
    m.setLayoutProperty('station-labels', 'visibility', state.labels ? 'visible' : 'none');
    this._applyBaseOpacity();
  }

  /** Bring source k ('lines' or 'stations') to fc, a year's collection from the network.
   *  setData would JSON.stringify all of it on the main thread (377 KB for the lines; 4-8 ms a year step on a
   *  phone) for the worker to parse and index again, though a year step changes a few features. So each source
   *  holds a fixed list of "slots" (lines: as many per piece of track as it ever carries at once; stations: one
   *  each), which fc's features fill in order, and a year step sends only the properties that changed
   *  (updateData; never the shapes, which cost more to pass to the worker than to stringify). A slot with nothing
   *  in it keeps its shape and is marked hide: 1, which every layer on these sources filters out (SHOWN), so the
   *  map draws exactly fc's features, with fc's properties, in fc's order, as before. A new morph sends it all. */
  _send(k, fc, morph) {
    const src = this.map.getSource(k), S = (this._slots ||= {})[k];
    const want = k === 'lines' ? this._fillLines(fc) : this._fillStations(fc);
    // not laid out as expected: the collection as it is (the next one tries the slots again)
    if (!want) { delete this._slots[k]; src.setData(fc); return; }
    if (!S || S.morph !== morph || S.feats.length !== want.length) {
      const feats = want.map((f, i) => ({ type: 'Feature', id: i, properties: f ? f.properties : HIDDEN, geometry: f ? f.geometry : this._slotShape(k, i, morph) }));
      this._slots[k] = { morph, feats };
      src.setData({ type: 'FeatureCollection', features: feats.slice() });
      return;
    }
    const update = [];
    for (let i = 0; i < want.length; i++) {
      const was = S.feats[i], f = want[i], Q = was.properties;
      if (!f) {
        if (Q.hide === 1) continue;
        S.feats[i] = { ...was, properties: { ...Q, hide: 1 } };
        update.push({ id: i, addOrUpdateProperties: [{ key: 'hide', value: 1 }] });
        continue;
      }
      const P = f.properties;
      if (P === Q && f.geometry === was.geometry) continue;    // the very feature sent before (stations keep theirs: Network)
      const add = [], rm = [];
      for (const key in P) if (P[key] !== Q[key]) add.push({ key, value: P[key] });
      for (const key in Q) if (!(key in P)) rm.push(key);
      const moved = !sameCoords(was.geometry.coordinates, f.geometry.coordinates);
      if (!add.length && !rm.length && !moved) continue;
      S.feats[i] = { type: 'Feature', id: i, properties: P, geometry: f.geometry };
      const u = { id: i };
      if (add.length) u.addOrUpdateProperties = add;
      if (rm.length) u.removeProperties = rm;
      if (moved) u.newGeometry = f.geometry;
      update.push(u);
    }
    if (update.length) src.updateData({ update });
  }
  /** An empty slot's shape: its piece of track (as the network would draw it), or its station's spot. If that's
   *  not where it turns out to be once filled (a station in the diagram morph), _send moves it then. */
  _slotShape(k, i, morph) {
    if (k === 'stations') return { type: 'Point', coordinates: this.net.stations[i].ll };
    const f = this.net.features[this._lineSlots.f[i]];
    return { type: 'LineString', coordinates: morph > 0 ? this.net.diagramCoords(f, morph) : f.c };
  }

  /** The year's lines in their slots (null where a slot is empty), or null if fc isn't laid out as expected. */
  _fillLines(fc) {
    const net = this.net, F = net.features, L = (this._lineSlots ||= this._layLines());
    // which piece of track each feature runs along: the network gives every feature on piece f the same
    // coordinate array (net.diagramCoords: f.c, or f._dc, its squeeze for the diagram morph)
    const of = new Map();
    for (let i = 0; i < F.length; i++) { of.set(F[i].c, i); if (F[i]._dc) of.set(F[i]._dc, i); }
    const want = new Array(L.n).fill(null), used = new Uint16Array(F.length);
    let last = -1;
    for (const x of fc.features) {
      const i = of.get(x.geometry?.coordinates);
      if (i === undefined || i < last || used[i] >= L.cap[i]) return null;
      last = i;
      want[L.at[i] + used[i]++] = x;
    }
    return want;
  }
  /** Slots for the lines: for each piece of track, the most features it ever carries in one year with every railway
   *  on show (fewer railways only mean fewer lines, or one ghost), at least one (a ghost). That count only changes in
   *  the piece's own opening and closing years, so those are the years to look at. */
  _layLines() {
    const net = this.net, all = new Set(net.features.flatMap((f) => f.o.map(([id]) => net.group(id))));
    const at = [], cap = [], f = [];
    let n = 0;
    net.features.forEach((x, i) => {
      let k = 1;
      for (const [, a, b] of x.o) for (const y of [a, b]) if (y != null) k = Math.max(k, net.active(x, y, all).length);
      at.push(n); cap.push(k); n += k;
      for (let j = 0; j < k; j++) f.push(i);
    });
    return { at, cap, n, f };   // f: each slot's piece of track
  }
  /** The year's stations in their slots (slot = station index = feature id), or null if fc isn't as expected. */
  _fillStations(fc) {
    const n = this.net.stations.length, want = new Array(n).fill(null);
    let last = -1;
    for (const x of fc.features) {
      if (!Number.isInteger(x.id) || x.id <= last || x.id >= n) return null;
      want[(last = x.id)] = x;
    }
    return want;
  }

  /** Features (js/features/) that add their own source call this, so its layers survive base-map switches
   *  and aren't faded or tinted with the base map. */
  keepSource(id) { MINE.add(id); }

  setBaseStyle(name) {
    if (name === this.baseStyle) return;
    this.baseStyle = name;
    const b = BASES[name];
    this.map.setStyle(b.style, {
      diff: false,
      transformStyle: (prev, next) => {
        const keep = (prev?.layers || []).filter((l) => l.source && MINE.has(l.source));
        const srcs = Object.fromEntries(Object.entries(prev?.sources || {}).filter(([k]) => MINE.has(k)));
        // geojson sources serialise their data; re-supply the live data instead
        for (const k of ['lines', 'stations', 'slice', 'junctions', 'live']) {
          if (!srcs[k]) continue;
          const S = (k === 'lines' || k === 'stations') && this._slots?.[k];   // in slots (see _send): the slots as they are
          srcs[k] = { type: 'geojson', data: S ? { type: 'FeatureCollection', features: S.feats.slice() } : this._data?.[k] || { type: 'FeatureCollection', features: [] } };
        }
        // (what update() last sent is in the new sources now; slots are brought up to date by the update() on style.load)
        this._sent = { lines: this._slots?.lines ? null : this._data?.lines, stations: this._slots?.stations ? null : this._data?.stations };
        this._jShown = this._data?.junctions; this._jText = null;
        // only the base layers get the vintage tint: mine keep their own colours
        const base = prepBase(next, b.vintage);
        return { ...base, sources: { ...base.sources, ...srcs }, layers: [...base.layers, ...keep] };
      },
    });
    this.map.once('style.load', () => {
      // new base layers: find them again, fade them to the sliders, and recolour my layers to suit
      this._baseLayers = null; this._baseApplied = false;
      this._theme();
      if (this._state) this.update(this._state); else this._applyBaseOpacity();
    });
  }

  /** Colour my layers to suit the base map: light labels on Dark, and a pale edge under the darkest lines there.
   *  Lines and station rings keep their true colours on every base (the Northern is black on Dark too). */
  _theme() {
    const m = this.map, dark = this.baseStyle === 'dark', paper = this.baseStyle === 'vintage';
    const col = ['get', 'color'];
    // the lines lift() would lighten are the ones too dark to see on Dark: edge each in a pale tint of its own colour
    const pairs = [...new Set(Object.values(this.net.lines).map((l) => l.color))].flatMap((c) => (lift(c) !== c ? [c, lift(c)] : []));
    m.setPaintProperty('lines', 'line-color', col);
    m.setLayoutProperty('lines-casing', 'visibility', dark && pairs.length ? 'visible' : 'none');
    if (pairs.length) {
      m.setFilter('lines-casing', ['all', SHOWN, ['!=', ['get', 'ghost'], 1], ['in', col, ['literal', pairs.filter((_, i) => i % 2 === 0)]]]);
      m.setPaintProperty('lines-casing', 'line-color', ['match', col, ...pairs, '#e8e8e8']);
    }
    m.setPaintProperty('stations', 'circle-stroke-color', ['case', ['==', ['get', 'ghost'], 1], '#9a9a9a', ['>', ['get', 'n'], 1], '#111111', col]);
    // ghosts: on the dark map a pale tint of each line's colour, elsewhere the colour itself
    const G = GHOST_LOOK[this.baseStyle] || GHOST_LOOK.light;
    const colours = [...new Set(Object.values(this.net.lines).map((l) => l.color))];
    const tinted = (get) => (dark ? ['match', get, ...colours.flatMap((c) => [c, pale(c)]), get] : get);
    m.setPaintProperty('ghost-casing', 'line-color', G.casing);
    m.setPaintProperty('ghost-lines', 'line-color', tinted(col));
    m.setPaintProperty('ghost-lines', 'line-opacity', G.op);
    m.setPaintProperty('stations', 'circle-color', ['case', ['==', ['get', 'ghost'], 1], G.fill, '#ffffff']);
    m.setPaintProperty('ghost-rings', 'icon-color', tinted(['coalesce', ['get', 'gc'], '#8a8a8a']));
    m.setPaintProperty('ghost-rings', 'icon-halo-color', G.halo);
    m.setPaintProperty('ghost-junctions', 'icon-color', tinted(col));
    m.setPaintProperty('ghost-junctions', 'icon-halo-color', G.halo);
    m.setPaintProperty('ghost-junction-hl', 'circle-color', tinted(col));
    m.setPaintProperty('ghost-junction-hl', 'circle-stroke-color', tinted(col));
    m.setPaintProperty('station-labels', 'text-color', ['case', ['==', ['get', 'ghost'], 1], G.label, dark ? '#f2f2f2' : '#1b1d22']);
    m.setPaintProperty('station-labels', 'text-halo-color', dark ? 'rgba(0,0,0,0.85)' : paper ? 'rgba(243,233,210,0.92)' : 'rgba(255,255,255,0.92)');
    // live trains keep their line's own colour on every base: only the casing and the labels change
    const L = LIVE_LOOK[this.baseStyle] || LIVE_LOOK.light;
    m.setPaintProperty('live-trains', 'icon-halo-color', L.halo);
    for (const id of ['live-nums', 'live-sel-label']) {
      m.setPaintProperty(id, 'text-color', L.label);
      m.setPaintProperty(id, 'text-halo-color', L.labelHalo);
    }
  }

  baseLayers() {
    if (!this._baseLayers) {
      this._baseLayers = this.map.getStyle().layers.filter((l) => !(l.source && MINE.has(l.source)) && !['ghost-lines', 'lines', 'stations', 'station-labels', 'slice-line', 'slice-pts'].includes(l.id))
        .map((l) => ({ id: l.id, type: l.type, orig: Object.fromEntries((OPACITY_PROPS[l.type] || []).map((p) => [p, l.paint?.[p]])) }));
    }
    return this._baseLayers;
  }

  setBaseOpacity(v) { this.baseOpacity = v; this._applyBaseOpacity(); }
  _applyBaseOpacity() {
    if (!this._loaded) return;
    // as the network morphs into a diagram, real geography fades away
    const v = this.baseOpacity * (1 - this.morphAmt);
    if (this._lastBase !== v || !this._baseApplied) {
      for (const l of this.baseLayers()) {
        if (l.type === 'background') continue;
        for (const [p, orig] of Object.entries(l.orig)) {
          if (p === 'hillshade-exaggeration') continue;
          try { this.map.setPaintProperty(l.id, p, fade(orig, v)); } catch {}
        }
      }
      this._lastBase = v; this._baseApplied = true;
    }
    if (this.map.getLayer('overlay')) this.map.setPaintProperty('overlay', 'raster-opacity', this.overlayOpacity * (1 - this.morphAmt));
    if (this.map.getLayer('nls')) this.map.setPaintProperty('nls', 'raster-opacity', (this.nlsOpacity ?? 0.8) * (1 - this.morphAmt));
  }

  /** Show a georeferenced historic map. entry.overlay = { file, corners:[[lon,lat] x4 (TL,TR,BR,BL)] } */
  /** preview: the 1024 px copy in maps/overlay/sm/ (same shape, so the same corners), for while the years
   *  are playing or being scrubbed; a full-size map is a texture of up to 40 MB, uploaded in one frame. */
  setOverlay(entry, { preview = false } = {}) {
    const m = this.map;
    const url = entry ? (preview ? entry.overlay.file.replace('/overlay/', '/overlay/sm/') : entry.overlay.file) : null;
    if (this.overlay?.id === entry?.id && this._overlayUrl === url) return;
    // mid base-style switch the map takes no new layers: try again once the style is in
    if (!m.style?._loaded) { m.once('style.load', () => this.setOverlay(entry, { preview })); return; }
    // the same map at the other size: swap the picture in place (the one on show stays up until the new one is in)
    if (entry && this.overlay?.id === entry.id && m.getSource('overlay')) {
      this._overlayUrl = url;
      if (!preview) {
        // decoded in the background first, so the swap is a single upload once it's ready
        const img = new Image(); img.src = url;
        img.decode().catch(() => {}).then(() => { if (this._overlayUrl === url && this.overlay?.id === entry.id) m.getSource('overlay')?.updateImage({ url, coordinates: entry.overlay.corners }); });
      } else m.getSource('overlay').updateImage({ url, coordinates: entry.overlay.corners });
      return;
    }
    this.overlay = entry;
    this._overlayUrl = url;
    if (m.getLayer('overlay')) m.removeLayer('overlay');
    if (m.getSource('overlay')) m.removeSource('overlay');
    if (!entry) return;
    m.addSource('overlay', { type: 'image', url, coordinates: entry.overlay.corners });
    m.addLayer({ id: 'overlay', type: 'raster', source: 'overlay', paint: { 'raster-opacity': this.overlayOpacity, 'raster-fade-duration': 0 } }, 'ghost-casing');
    this._baseLayers = null;
    this._applyBaseOpacity();
  }
  setOverlayOpacity(v) { this.overlayOpacity = v; this._applyBaseOpacity(); }

  /** Historic OS maps from the National Library of Scotland, through the user's own MapTiler key.
   *  onError(message) explains a failure (nearly always a bad key), once for each layer and key. */
  setNLS(layerId, key, opacity, onError) {
    const m = this.map;
    this.nlsOpacity = opacity;
    if (!m.style?._loaded) { m.once('style.load', () => this.setNLS(layerId, key, opacity, onError)); return; }
    const want = layerId && key ? `${layerId}|${key}` : null;
    this._nlsFail = (e) => {
      const s = e.error?.status, refused = s === 401 || s === 403;
      if (e.tile && !refused) return; // a missing tile just means the old map doesn't cover that spot
      if (this._nlsWarned === this._nls) return;
      this._nlsWarned = this._nls;
      onError?.(refused ? "MapTiler didn't accept that key. Check it at cloud.maptiler.com (keys are free)."
        : s === 404 ? "MapTiler doesn't have that historic map any more."
        : "Couldn't load the historic OS map. Check your connection and try again.");
    };
    if (this._nls !== want) {
      if (m.getLayer('nls')) m.removeLayer('nls');
      if (m.getSource('nls')) m.removeSource('nls');
      this._nls = want;
      this._nlsWarned = null;
      if (want) {
        m.addSource('nls', { type: 'raster', url: `https://api.maptiler.com/tiles/${layerId}/tiles.json?key=${encodeURIComponent(key)}`, tileSize: 256,
          attribution: '<a href="https://maps.nls.uk/">National Library of Scotland</a>' });
        m.addLayer({ id: 'nls', type: 'raster', source: 'nls', paint: { 'raster-opacity': opacity } }, m.getLayer('overlay') ? 'overlay' : 'ghost-casing');
      }
    }
    this._applyBaseOpacity();
  }

  // ---------------------------------------------------- your own map
  setBYO(url, opacity) {
    const m = this.map;
    if (!url) {
      if (m.getLayer('byo')) m.removeLayer('byo');
      if (m.getSource('byo')) m.removeSource('byo');
      (this._pins || []).forEach((p) => p.remove());
      this._pins = null;
      return;
    }
    const b = m.getBounds();
    const pad = (a, c, f) => a + (c - a) * f;
    let corners = this._byoCorners || [
      [pad(b.getWest(), b.getEast(), 0.15), pad(b.getNorth(), b.getSouth(), 0.15)],
      [pad(b.getWest(), b.getEast(), 0.85), pad(b.getNorth(), b.getSouth(), 0.15)],
      [pad(b.getWest(), b.getEast(), 0.85), pad(b.getNorth(), b.getSouth(), 0.85)],
      [pad(b.getWest(), b.getEast(), 0.15), pad(b.getNorth(), b.getSouth(), 0.85)],
    ];
    this._byoCorners = corners;
    if (m.getSource('byo')) { m.removeLayer('byo'); m.removeSource('byo'); }
    m.addSource('byo', { type: 'image', url, coordinates: corners });
    m.addLayer({ id: 'byo', type: 'raster', source: 'byo', paint: { 'raster-opacity': opacity, 'raster-fade-duration': 0 } }, 'ghost-casing');
    (this._pins || []).forEach((p) => p.remove());
    this._pins = corners.map((c, i) => {
      const el = document.createElement('div');
      el.className = 'byo-pin';
      const mk = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(c).addTo(m);
      mk.on('drag', () => {
        const ll = mk.getLngLat();
        corners[i] = [ll.lng, ll.lat];
        m.getSource('byo').setCoordinates(corners);
      });
      mk.on('dragend', () => this.opts.onBYOMoved?.(corners));
      return mk;
    });
  }
  setBYOOpacity(v) { if (this.map.getLayer('byo')) this.map.setPaintProperty('byo', 'raster-opacity', v); }

  // ---------------------------------------------------- slicing
  /** Let the user click out a slice. `done(pts)` when finished; `cancelled()` if they give up. */
  startSlice(done, cancelled) {
    this.slicing = { pts: [], done, cancelled };
    this.map.getCanvas().style.cursor = 'crosshair';
    this.map.doubleClickZoom.disable();
    document.getElementById('slice-hint').hidden = false;
    this._sliceHint();
    this._drawSlice([]);
  }
  cancelSlice() {
    if (!this.slicing) return;
    const { cancelled } = this.slicing;
    this.slicing = null;
    this.map.getCanvas().style.cursor = '';
    setTimeout(() => this.map.doubleClickZoom.enable(), 50);
    document.getElementById('slice-hint').hidden = true;
    this._drawSlice(this._shown || []); // put back the slice that was on show, if any
    cancelled?.();
  }
  _finishSlice() {
    const s = this.slicing;
    if (!s) return;
    // a double-click adds the same point twice
    const pts = s.pts.filter((p, i) => i === 0 || Math.hypot(p[0] - s.pts[i - 1][0], p[1] - s.pts[i - 1][1]) > 1e-5);
    if (pts.length < 2) return; // keep going until there is a line
    s.cancelled = null;
    this.cancelSlice();
    s.done(pts);
  }
  _sliceHint() {
    const b = document.getElementById('btn-slice-done');
    if (b) b.disabled = !this.slicing || this.slicing.pts.length < 2;
  }
  showSlice(pts) { this._shown = pts; this._drawSlice(pts); }
  _drawSlice(pts, cursor) {
    const all = cursor ? [...pts, cursor] : pts;
    const feats = all.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: {} }));
    if (all.length >= 2) feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: all }, properties: {} });
    this._data = this._data || {};
    this._data.slice = { type: 'FeatureCollection', features: feats };
    this.map.getSource('slice')?.setData(this._data.slice);
  }
  _sliceEvents() {
    const m = this.map;
    m.on('click', (e) => {
      if (!this.slicing) return;
      this.slicing.pts.push([e.lngLat.lng, e.lngLat.lat]);
      this._drawSlice(this.slicing.pts);
      this._sliceHint();
    });
    m.on('dblclick', (e) => {
      if (!this.slicing) return;
      e.preventDefault();
      this._finishSlice();
    });
    m.on('mousemove', (e) => {
      if (!this.slicing || !this.slicing.pts.length) return;
      this._drawSlice(this.slicing.pts, [e.lngLat.lng, e.lngLat.lat]);
    });
    window.addEventListener('keydown', (e) => {
      if (!this.slicing || (e.key !== 'Escape' && e.key !== 'Enter')) return;
      e.preventDefault(); // or Enter would also press whichever button has focus
      if (e.key === 'Escape') this.cancelSlice(); else this._finishSlice();
    });
    // buttons in the hint, for touch screens (no double-click or keyboard there)
    document.getElementById('btn-slice-done')?.addEventListener('click', () => this._finishSlice());
    document.getElementById('btn-slice-cancel')?.addEventListener('click', () => this.cancelSlice());
  }

  // ---------------------------------------------------- live trains
  /** Draw live.js's trains, about 20 times a second: a FeatureCollection of points with properties
   *  key, color, chev, brg, op, sel, approx, num, label and z (see the 'live-*' layers). Kept cheap: it
   *  only hands the data over (and, while a train's tip is up, keeps that tip current, a few times a second). */
  setLiveTrains(fc) {
    (this._data ||= {}).live = fc;
    this.map.getSource('live')?.setData(fc);
    this.liveRetip();
  }
  /** Keep a train's tip current (live.js calls this when it has no new positions to hand over). */
  liveRetip() { if (this._liveTipKey != null) this._liveRetip?.(); }

  /** Of features fs from 'live-trains', the train nearest p (px), if p is within slop px of its disc. */
  _liveNearest(fs, p, slop = 6) {
    const r = liveRadius(this.map.getZoom()) + slop;
    let best = null, bd = r * r;
    for (const f of fs) {
      if (!(f.properties.op > 0.1)) continue;   // all but faded away
      const q = this.map.project(f.geometry.coordinates), d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
      if (d <= bd) { bd = d; best = f; }
    }
    return best;
  }

  /** A click or a tap on a live train selects it (onLiveClick, from live.js). It's caught on its way down
   *  to the map and stopped there, so a station or ghost junction under the train doesn't get it too. */
  _liveClicks() {
    const m = this.map, el = m.getContainer();
    let down = null;
    const kind = (e) => { this._ptr = e.pointerType; };   // a mousemove that comes from a tap shows no hover tip
    el.addEventListener('pointermove', kind, { capture: true, passive: true });
    el.addEventListener('pointerdown', (e) => { kind(e); down = e.isPrimary ? [e.clientX, e.clientY] : null; }, true);
    el.addEventListener('click', (e) => {
      // on the map itself (not its buttons), and a click rather than the end of a drag
      if (this.slicing || !this.onLiveClick || !down || e.target !== m.getCanvas() || !m.getLayer('live-trains')) return;
      if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const r = m.getCanvas().getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top };
      const s = this._ptr === 'touch' ? 12 : 6;   // a fingertip is less exact
      const f = this._liveNearest(m.queryRenderedFeatures([[p.x - s, p.y - s], [p.x + s, p.y + s]], { layers: ['live-trains'] }), p, s);
      if (!f) return;
      e.stopPropagation();
      // the card says it all; the tip comes back when the mouse moves
      if (this._liveTipKey != null) { this._liveTipKey = null; document.getElementById('tooltip').hidden = true; }
      this.onLiveClick(f.properties.key);
    }, true);
  }

  // ---------------------------------------------------- station highlight (search)
  /** Ring, pulse and label one station (an index into net.stations); null clears it.
   *  The layers draw from the 'stations' source, so they follow the year, the diagram morph
   *  and base-style changes on their own. */
  setHighlight(idx) {
    const m = this.map;
    this._hl = Number.isInteger(idx) ? idx : null;
    if (this._gf && this._gf.st !== this._hl) this.setGhostFocus(null);   // its junctions go with it
    if (!m.getLayer('search-ring')) this._addHighlightLayers();
    const only = shown(['==', ['id'], this._hl ?? -1]);
    for (const id of ['search-halo', 'search-ring', 'search-label']) m.setFilter(id, only);
    // the highlight brings its own label, so hide the ordinary one underneath it
    if (m.getLayer('station-labels')) m.setPaintProperty('station-labels', 'text-opacity', this._hl === null ? 1 : ['case', ['==', ['id'], this._hl], 0, 1]);
    this._pulseAt();
  }

  /** Light up the junctions (ids from Ghosts) that belong to closed station st; null clears them.
   *  They stay lit while st is the highlighted station. */
  setGhostFocus(st, ids = []) {
    this._gf = st === null ? null : { st, ids };
    if (this.map.getLayer('ghost-junction-hl')) this.map.setFilter('ghost-junction-hl', ['in', ['get', 'id'], ['literal', this._gf ? ids : []]]);
  }

  /** Radius of the highlight ring, just outside the station dot at every zoom. */
  _hlRadius() { return ['interpolate', ['linear'], ['zoom'], ...HL_STOPS.flat()]; }
  /** The same radius in px at zoom z, for the pulse marker. */
  _hlPx(z) {
    const S = HL_STOPS;
    if (z <= S[0][0]) return S[0][1];
    for (let k = 1; k < S.length; k++) if (z <= S[k][0]) return S[k - 1][1] + (S[k][1] - S[k - 1][1]) * (z - S[k - 1][0]) / (S[k][0] - S[k - 1][0]);
    return S[S.length - 1][1];
  }

  _addHighlightLayers() {
    const m = this.map;
    const none = ['==', ['id'], -1];
    // the line's colour, red for an interchange, grey for a closed station
    const col = ['case', ['==', ['get', 'ghost'], 1], '#8a8a8a', ['>', ['get', 'n'], 1], '#c8102e', ['get', 'color']];
    const clear = 'rgba(0,0,0,0)';
    m.addLayer({ id: 'search-halo', type: 'circle', source: 'stations', filter: none,
      paint: { 'circle-radius': this._hlRadius(), 'circle-color': clear, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 8.5 } });
    m.addLayer({ id: 'search-ring', type: 'circle', source: 'stations', filter: none,
      paint: { 'circle-radius': this._hlRadius(), 'circle-color': clear, 'circle-stroke-color': col, 'circle-stroke-width': 4.5 } });
    // always drawn, even where it collides with other labels
    m.addLayer({ id: 'search-label', type: 'symbol', source: 'stations', filter: none,
      layout: {
        'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 8, 13, 14, 16, 17, 18],
        'text-anchor': 'left', 'text-max-width': 20, 'text-allow-overlap': true, 'text-ignore-placement': true,
        'text-offset': ['interpolate', ['linear'], ['zoom'], 8, ['literal', [1.0, 0]], 11, ['literal', [1.1, 0]], 14, ['literal', [1.4, 0]], 17, ['literal', [1.6, 0]]],
      },
      paint: { 'text-halo-width': 2.2 } });
    this._hlBase = null;
    this._hlColours();
    if (!this._hlBound) {
      this._hlBound = true;
      m.on('styledata', () => {
        // the layers ride along when the base style changes; put them back if they ever go missing
        if (!m.getLayer('search-ring')) { if (m.getSource('stations')) try { this.setHighlight(this._hl); } catch {} return; }
        this._hlColours();
      });
    }
  }

  /** Label colours to suit the base map (the vintage style also sepia-tints everything it inherits). */
  _hlColours() {
    const m = this.map;
    if (this._hlBase === this.baseStyle || !m.getLayer('search-label')) return;
    this._hlBase = this.baseStyle;
    const dark = this.baseStyle === 'dark';
    m.setPaintProperty('search-label', 'text-color', dark ? '#ffffff' : '#111318');
    m.setPaintProperty('search-label', 'text-halo-color', dark ? 'rgba(10,12,16,0.92)' : 'rgba(255,255,255,0.95)');
    m.setPaintProperty('search-halo', 'circle-stroke-color', '#ffffff');
  }

  /** The pulse round the highlighted station: an HTML marker whose rings grow and fade in CSS (transform and
   *  opacity only, run by the compositor; css/app.css .search-pulse), so the map itself never redraws for it
   *  and sits idle while a found station is shown. It moves with the station (year, diagram morph), takes the
   *  ring's size at each zoom, and hides whenever the ring layer is hidden (the name game, the 3D capture). */
  _pulseAt() {
    const m = this.map, d = this._data?.stations;
    this._pulseData = d;
    const f = this._hl === null ? null : d?.features.find((x) => x.id === this._hl);
    if (!f) { this._pulseMk?.remove(); this._pulseOn = false; return; }
    if (!this._pulseMk) {
      const el = document.createElement('div');
      el.className = 'search-pulse';
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<i></i><i></i>';
      this._pulseMk = new maplibregl.Marker({ element: el });
      m.on('zoom', () => { if (this._pulseOn) this._pulseSize(); });
      // O(1) per frame: only looks at whether the ring layer is showing
      m.on('render', () => { if (this._pulseOn) this._pulseVis(); });
    }
    const p = f.properties, el = this._pulseMk.getElement();
    el.style.setProperty('--c', p.ghost ? '#8a8a8a' : p.n > 1 ? '#c8102e' : p.color);
    this._pulseMk.setLngLat(f.geometry.coordinates);
    if (!this._pulseOn) { this._pulseMk.addTo(m); this._pulseOn = true; }
    this._pulseSize();
    this._pulseVis();
  }
  _pulseSize() {
    // the CSS ring is a 2.5 px border inside its box: centre it on the layer ring's radius
    const r = (this._hlPx(this.map.getZoom()) + 1.25).toFixed(1) + 'px';
    if (r !== this._pulseR) { this._pulseR = r; this._pulseMk.getElement().style.setProperty('--r', r); }
  }
  _pulseVis() {
    const m = this.map;
    const show = !!m.getLayer('search-ring') && m.getLayoutProperty('search-ring', 'visibility') !== 'none';
    if (show !== this._pulseShown) { this._pulseShown = show; this._pulseMk.getElement().style.display = show ? '' : 'none'; }
  }

  // ---------------------------------------------------- line highlight (Records & stats)
  /** Draw one line (an id, as in the lines source's 'line') at full strength and dim the rest: the other lines and
   *  their ghosts, stations not on it in the year on show, other lines' ghost junctions and live trains. null puts
   *  every layer back exactly as it was. Paint only, so no data is rebuilt or sent: lines dim by their 'line',
   *  junctions and trains by their colour, stations by a feature-state ('hl', set on the few that change when the
   *  year's stations do; Network hands back a new collection whenever any station's lines change). It keeps itself
   *  current: calling it again with the same id brings the stations up to the year (nothing to do unless they've
   *  changed), as do the stations source's updates; a new base style, or other code repainting one of these layers
   *  (the search's labels, _theme), is caught on 'styledata' and dimmed again. With no line highlighted it touches
   *  nothing, and its listeners return at once. */
  highlightLine(id = null) {
    const m = this.map;
    if (!this._loaded) {   // before the map is up: once it is
      this._lineWant = id;
      if (!this._lineWait) { this._lineWait = true; this.ready.then(() => this.highlightLine(this._lineWant)); }
      return;
    }
    const H = (this._lineHL ||= { id: null, col: null, paint: new Map(), on: new Set(), src: null, data: null });
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    // [layer, paint property, the features kept at full strength, how far the rest dim]
    const specs = () => {
      const byLine = ['==', ['get', 'line'], H.id], byColour = ['==', ['get', 'color'], H.col];
      const onLine = ['boolean', ['feature-state', 'hl'], false];
      const train = ['any', byColour, ['==', ['get', 'sel'], 1]];   // a selected train stays bright, whatever its line
      return [
        ['ghost-casing', 'line-opacity', byLine, 0.2], ['ghost-lines', 'line-opacity', byLine, 0.2],
        ['lines-casing', 'line-opacity', byLine, 0.16], ['lines', 'line-opacity', byLine, 0.16],
        ['stations', 'circle-opacity', onLine, 0.3], ['stations', 'circle-stroke-opacity', onLine, 0.3],
        ['ghost-rings', 'icon-opacity', onLine, 0.3], ['station-labels', 'text-opacity', onLine, 0.35],
        ['ghost-junctions', 'icon-opacity', byColour, 0.3],
        ['live-trains', 'icon-opacity', train, 0.35], ['live-chevrons', 'icon-opacity', train, 0.35], ['live-nums', 'text-opacity', train, 0.35],
      ];
    };
    // the layer's own value (undefined: the default), kept for `keep` and scaled by k for the rest
    const dim = (base, keep, k) => (base === undefined || base === null ? ['case', keep, 1, k]
      : typeof base === 'number' ? ['case', keep, base, Math.round(base * k * 1000) / 1000]
      : JSON.stringify(base).includes('"zoom"') ? null   // a zoom curve can't be scaled per feature (none of these has one)
      : ['*', base, ['case', keep, 1, k]]);
    const paint = () => {
      for (const [layer, prop, keep, k] of specs()) {
        if (!m.getLayer(layer)) continue;
        const key = layer + '|' + prop, rec = H.paint.get(key), cur = m.getPaintProperty(layer, prop);
        // still ours: dim the value from before (for a new line); anything else is someone else's new value, to dim
        const base = rec && same(cur, rec.mine) ? rec.base : cur, mine = dim(base, keep, k);
        if (!mine || same(cur, mine)) continue;
        m.setPaintProperty(layer, prop, mine);
        H.paint.set(key, { base, mine });
      }
    };
    const sync = () => {
      const src = m.getSource('stations'), d = this._data?.stations, s = this._state;
      if (!src || !d || !s) return;
      if (src !== H.src) { H.src = src; H.on = new Set(); H.data = null; }   // a new base style's source has no states
      if (d === H.data) return;
      H.data = d;
      const want = new Set(), y = s.year;
      if (s.groups.has(this.net.group(H.id))) {
        for (const f of d.features) {
          // on the line this year; or a closed station that once was
          const iv = this.net.stations[f.id]?.o[H.id];
          if (iv?.some(([a, b]) => a <= y && (f.properties.ghost === 1 || b == null || y < b))) want.add(f.id);
        }
      }
      for (const i of H.on) if (!want.has(i)) m.setFeatureState({ source: 'stations', id: i }, { hl: false });
      for (const i of want) if (!H.on.has(i)) m.setFeatureState({ source: 'stations', id: i }, { hl: true });
      H.on = want;
    };
    const unpaint = () => {
      for (const [key, rec] of H.paint) {
        const [layer, prop] = key.split('|');
        if (!m.getLayer(layer)) continue;   // a new base style still loading (it brings these values along): on 'styledata'
        if (same(m.getPaintProperty(layer, prop), rec.mine)) m.setPaintProperty(layer, prop, rec.base ?? null);
        H.paint.delete(key);
      }
    };
    if (!H.bound) {
      H.bound = true;
      m.on('styledata', () => { if (H.id !== null) { paint(); sync(); } else if (H.paint.size) unpaint(); });
      m.on('sourcedataloading', (e) => { if (H.id !== null && e.sourceId === 'stations') sync(); });
    }
    if (id === null) {
      if (H.id === null) return;
      H.id = H.col = null;
      unpaint();
      if (m.getSource('stations') === H.src) for (const i of H.on) m.removeFeatureState({ source: 'stations', id: i }, 'hl');
      H.on = new Set(); H.data = null;
      return;
    }
    // (the same line again: only the stations to bring up to date; 'styledata' keeps the paint as it should be)
    if (id !== H.id) { H.id = id; H.col = this.net.color(id); H.data = null; paint(); }
    sync();
  }

  center() { const c = this.map.getCenter(); return [c.lng, c.lat]; }
  resize() { this.map.resize(); }

  /** Render the current base map (plus any historic overlay) for a lon/lat box into a canvas,
   *  for use as the 3D ground texture. The map is briefly resized behind the 3D view, then put back. */
  async captureArea(bbox, maxPx = 2560) {
    // one capture at a time: each one resizes and moves the shared map
    const before = this._capJob;
    let release;
    this._capJob = new Promise((r) => (release = r));
    try { await before; await this.ready; return await this._capture(bbox, maxPx); } finally { release(); }
  }

  async _capture(bbox, maxPx) {
    const m = this.map, el = m.getContainer();
    const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
    const aspect = ((bbox[2] - bbox[0]) * Math.PI / 180) / (merc(bbox[3]) - merc(bbox[1]));
    const px = Math.round(maxPx / (m.getPixelRatio() || 1));   // the map's own ratio: capped at 2 on 3× phones
    const W = aspect >= 1 ? px : Math.round(px * aspect), H = aspect >= 1 ? Math.round(px / aspect) : px;
    const prev = { center: m.getCenter(), zoom: m.getZoom(), css: el.style.cssText, hidden: el.hidden, morph: this.morphAmt, minZoom: m.getMinZoom() };
    const mine = ['ghost-casing', 'ghost-lines', 'lines-casing', 'lines', 'stations', 'ghost-rings', 'ghost-junction-hl', 'ghost-junctions',
      'live-sel-ring', 'live-trains', 'live-chevrons', 'live-nums', 'live-sel-label', 'station-labels', 'slice-line', 'slice-pts', 'search-halo', 'search-ring', 'search-label',
      // and the proposed extensions (future.js), so the 3D ground never shows them
      ...m.getStyle().layers.filter((l) => l.source === 'future').map((l) => l.id)];
    const vis = mine.map((id) => m.getLayoutProperty(id, 'visibility'));
    try {
      el.hidden = false;
      el.style.cssText = `position:absolute;left:0;top:0;right:auto;bottom:auto;width:${W}px;height:${H}px;z-index:0`;
      m.resize();
      mine.forEach((id) => m.setLayoutProperty(id, 'visibility', 'none'));
      this.morphAmt = 0; this._baseApplied = false; this._applyBaseOpacity();
      m.setMinZoom(0);
      m.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 0, duration: 0 });
      // Draw synchronously and poll with timers rather than waiting for animation frames,
      // which browsers may throttle while the map is behind the 3D view.
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const t0 = performance.now();
      let settled = 0;
      while (performance.now() - t0 < 15000 && settled < 2) {
        m.redraw();
        await sleep(200);
        settled = m.isStyleLoaded() && m.areTilesLoaded() ? settled + 1 : 0;
      }
      await sleep(350);                                   // let labels finish fading in
      m.redraw();
      const src = m.getCanvas();
      const canvas = document.createElement('canvas');
      canvas.width = src.width; canvas.height = src.height;
      canvas.getContext('2d').drawImage(src, 0, 0);
      const b = m.getBounds();
      // the old map drawn into this picture, if any: whoever reuses the picture (3D ground, postcard) must credit it
      const overlay = this.overlay && this.overlayOpacity > 0 && m.getSource('overlay') ? this.overlay : null;
      return { canvas, overlay, west: b.getWest(), east: b.getEast(), north: b.getNorth(), south: b.getSouth() };
    } finally {
      el.style.cssText = prev.css; el.hidden = prev.hidden;
      mine.forEach((id, i) => m.setLayoutProperty(id, 'visibility', vis[i] || 'visible'));
      m.setMinZoom(prev.minZoom);
      m.resize();
      m.jumpTo({ center: prev.center, zoom: prev.zoom });
      this.morphAmt = prev.morph; this._baseApplied = false; this._applyBaseOpacity();
    }
  }
}
