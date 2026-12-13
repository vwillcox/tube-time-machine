// Proposed extensions: lines and stations being discussed for London's future network (data/future.json).
// Past today on the timeline, each one appears in the year its source says it could open; "Show proposed
// extensions" shows them all, the undated ones too. They're drawn in their real line colours as dotted
// lines on a soft glow, with ringed stations and italic names: never counted as real stations.
import { morph } from './network.js';

const LAYERS = ['future-glow', 'future-lines', 'future-st-glow', 'future-stations', 'future-st-dot', 'future-labels'];
// the glow, ring fill and names on each base map
const LOOK = {
  light: { label: '#30343c', halo: 'rgba(255,255,255,0.95)', fill: '#ffffff', glow: 0.2 },
  voyager: { label: '#30343c', halo: 'rgba(255,255,255,0.95)', fill: '#ffffff', glow: 0.2 },
  dark: { label: '#e4e7ec', halo: 'rgba(10,12,16,0.92)', fill: '#15171c', glow: 0.3 },
  vintage: { label: '#4a3a29', halo: 'rgba(245,236,214,0.95)', fill: '#f7f0de', glow: 0.22 },
};
const STATUS = {
  'proposed': 'Proposed', 'safeguarded': 'Route safeguarded', 'consulted': 'Consulted on', 'funded in principle': 'Funding agreed in principle',
  'funded': 'Funded', 'under construction': 'Under construction', 'shelved': 'Shelved',
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NONE = { type: 'FeatureCollection', features: [] };

// a very dark line (the Northern is black) glows pale on the dark map, so its dots still show
function glowFor(c, dark) {
  if (!dark || typeof c !== 'string' || c.length !== 7) return c;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 90 ? '#d6d9de' : c;
}

export class Future {
  /** items: data/future.json. deps: { net, today, onOpen(id)? } */
  constructor(items, { net, today }) {
    this.items = items;
    this.net = net;
    this.today = today;
    this.byId = new Map(items.map((p) => [p.id, p]));
    this.map2d = null;
    this._key = null;
    this._shown = [];
  }

  static async load(url, deps) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return new Future(await r.json(), deps);
  }

  colour(p) { return p.color || this.net.color(p.line); }
  group(p) { return p.group || this.net.group(p.line); }
  lineName(p) { return p.lineName || this.net.lineName(p.line, this.today); }

  /** Timeline notes for the proposals that have a date: [label, text, year], by year. */
  events() {
    return this.items.filter((p) => Number.isFinite(p.possible?.year) && p.event)
      .map((p) => [this.when(p), `${esc(p.event)}`, p.possible.year])
      .sort((a, b) => a[2] - b[2]);
  }
  when(p) {
    const t = p.possible?.text || '';
    return /^\d{4}$/.test(t) ? `c. ${t}` : t.replace(/^with HS2, /, '').replace(/^./, (c) => c.toUpperCase());
  }
  /** The latest proposal note at or before a future year, or null. */
  eventFor(year) {
    if (year <= this.today) return null;
    let e = null;
    for (const ev of this.events()) if (ev[2] <= year) e = ev;
    return e;
  }

  /** The proposals on show: none before today; past today the dated ones due by then, or every one
   *  (from today on) with "Show proposed extensions". The line-group chips apply to them too. */
  shown(state) {
    if (state.year < this.today) return [];
    return this.items.filter((p) => state.groups.has(this.group(p))
      && (state.showFuture || (state.year > this.today && Number.isFinite(p.possible?.year) && p.possible.year <= state.year)));
  }
  /** Proposed stations on show that aren't on the network already. */
  count(state) { return this.shown(state).reduce((n, p) => n + p.stations.filter((s) => !s.existing).length, 0); }

  legendHTML(state) {
    return this.shown(state).map((p) => `<li class="fut-legend"><i style="--c:${this.colour(p)}"></i><span>${esc(p.name)}</span><span class="new">proposed</span></li>`).join('');
  }

  // ------------------------------------------------------------ the map
  /** Add the source and layers to the 2D map (Map2D keeps 'future' layers through base-style changes). */
  attach(map2d) {
    this.map2d = map2d;
    const m = map2d.map;
    this._layers();
    // a new base style: the layers ride along (the 'future' source is one of Map2D's own), so recolour them
    m.on('style.load', () => { try { this._layers(); this._key = null; if (this._state) this.update(this._state); } catch (e) { console.warn('proposals:', e); } });
    // a click on a proposed line or station opens its card (unless it's on a real station, or slicing)
    m.on('click', (e) => {
      if (map2d.slicing || !m.getLayer('future-glow')) return;
      if (m.queryRenderedFeatures(e.point, { layers: ['stations'].filter((id) => m.getLayer(id)) }).length) return;
      const s = 8, p = e.point;
      const f = m.queryRenderedFeatures([[p.x - s, p.y - s], [p.x + s, p.y + s]], { layers: ['future-stations', 'future-st-glow', 'future-glow', 'future-lines'] })[0];
      if (f) this.open(f.properties.id);
    });
    for (const id of ['future-glow', 'future-st-glow']) {
      m.on('mouseenter', id, () => { if (!map2d.slicing) m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', id, () => { if (!map2d.slicing) m.getCanvas().style.cursor = ''; });
    }
    const card = document.getElementById('future-card');
    card?.addEventListener('click', (e) => { if (e.target.closest('.future-card-x')) this.close(); });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && card && !card.hidden && !map2d.slicing) this.close(); });
  }

  _layers() {
    const m = this.map2d.map;
    if (!m.getSource('future')) m.addSource('future', { type: 'geojson', data: this._fc || NONE });
    const before = (...ids) => ids.find((id) => m.getLayer(id));
    const W = ['interpolate', ['exponential', 1.6], ['zoom'], 8, 1.4, 11, 2.8, 14, 6, 17, 11];
    // ["zoom"] may only be the input of a top-level curve, so each size is a curve of its own
    const R = (k) => ['interpolate', ['linear'], ['zoom'], 8, 1.8 * k, 11, 3.6 * k, 14, 7 * k, 17, 11 * k];
    const isLine = ['==', ['geometry-type'], 'LineString'], isPt = ['==', ['geometry-type'], 'Point'];
    // lines under the real ones, so a real line still runs over the station it leaves from
    const under = before('lines-casing', 'lines');
    if (!m.getLayer('future-glow')) {
      m.addLayer({ id: 'future-glow', type: 'line', source: 'future', filter: isLine, layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'glow'], 'line-opacity': 0.2, 'line-blur': 2.5,
          'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 8, 6, 11, 10, 14, 20, 17, 34] } }, under);
      m.addLayer({ id: 'future-lines', type: 'line', source: 'future', filter: isLine, layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': W, 'line-dasharray': [0.01, 2] } }, under);
    }
    // stations over the real ones, under the live trains
    const over = before('live-sel-ring', 'station-labels');
    if (!m.getLayer('future-stations')) {
      m.addLayer({ id: 'future-st-glow', type: 'circle', source: 'future', filter: isPt,
        paint: { 'circle-radius': R(2), 'circle-color': ['get', 'glow'], 'circle-opacity': 0.2, 'circle-blur': 0.5 } }, over);
      m.addLayer({ id: 'future-stations', type: 'circle', source: 'future', filter: isPt,
        paint: { 'circle-radius': R(1), 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'color'],
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 13, 2, 17, 3] } }, over);
      m.addLayer({ id: 'future-st-dot', type: 'circle', source: 'future', filter: isPt,
        paint: { 'circle-radius': R(0.36), 'circle-color': ['get', 'color'] } }, over);
    }
    // names in italics, placed after the real stations' names (which go first)
    if (!m.getLayer('future-labels')) {
      m.addLayer({ id: 'future-labels', type: 'symbol', source: 'future', filter: isPt, minzoom: 10.5,
        layout: {
          'text-field': ['get', 'name'], 'text-font': ['literal', ['Noto Sans Italic']],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10.5, 10.5, 14, 13, 17, 15.5],
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
          'text-radial-offset': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 14, 1.05, 17, 1.2],
          'text-justify': 'auto', 'text-optional': true, 'text-padding': 2,
        },
        paint: { 'text-color': '#30343c', 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 1.6 } }, before('station-labels'));
    }
    this._theme();
  }

  _theme() {
    const m = this.map2d.map, L = LOOK[this.map2d.baseStyle] || LOOK.light;
    this._dark = this.map2d.baseStyle === 'dark';
    m.setPaintProperty('future-glow', 'line-opacity', L.glow);
    m.setPaintProperty('future-st-glow', 'circle-opacity', L.glow);
    m.setPaintProperty('future-stations', 'circle-color', L.fill);
    m.setPaintProperty('future-labels', 'text-color', L.label);
    m.setPaintProperty('future-labels', 'text-halo-color', L.halo);
  }

  /** Draw the proposals for this state (cheap when nothing has changed). */
  update(state) {
    this._state = state;
    const shown = this.shown(state);
    this._shown = shown;
    if (this._open && !shown.some((p) => p.id === this._open)) this.close();
    if (!this.map2d) return;
    const mo = state.morph || 0;
    const key = `${shown.map((p) => p.id).join()}|${mo}|${this.map2d.baseStyle}`;
    if (key === this._key) return;
    this._key = key;
    const at = (ll) => (mo > 0 ? morph(ll[0], ll[1], mo) : ll);
    const feats = [];
    for (const p of shown) {
      const color = this.colour(p), glow = glowFor(color, this._dark);
      for (const line of p.route || []) {
        if (line.length > 1) feats.push({ type: 'Feature', properties: { id: p.id, color, glow }, geometry: { type: 'LineString', coordinates: line.map(at) } });
      }
      // stations already on the network are drawn by it; only the new ones get a ring
      for (const s of p.stations) {
        if (!s.existing) feats.push({ type: 'Feature', properties: { id: p.id, name: s.n, color, glow }, geometry: { type: 'Point', coordinates: at(s.ll) } });
      }
    }
    this._fc = { type: 'FeatureCollection', features: feats };
    this.map2d.map.getSource('future')?.setData(this._fc);
  }

  // ------------------------------------------------------------ the card
  open(id) {
    const p = this.byId.get(id), card = document.getElementById('future-card');
    if (!p || !card) return;
    this._open = id;
    const c = this.colour(p);
    const stops = p.stations.filter((s) => !s.existing).map((s) => esc(s.n));
    card.style.setProperty('--c', c);
    card.innerHTML = `<button type="button" class="future-card-x" aria-label="Close">✕</button>
      <div class="future-card-head"><i class="future-ring" aria-hidden="true"></i><span>${esc(this.lineName(p))}</span>
        <span class="future-chip" data-s="${esc(p.status)}">${esc(STATUS[p.status] || p.status)}</span></div>
      <h3 class="future-name">${esc(p.name)}</h3>
      <p class="future-when"><span>Possible opening</span> <b>${esc(p.possible?.text || 'no date')}</b>${p.possible?.by ? `<small>${esc(p.possible.by)}</small>` : ''}</p>
      <p class="future-sum">${esc(p.summary)}</p>
      ${stops.length ? `<p class="future-stops"><span>Stations it would add</span>${stops.join(' · ')}</p>` : ''}
      <ul class="future-src">${(p.sources || []).map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul>
      <p class="future-caveat">A proposal, not a plan: dates are estimates and often slip, and the route drawn is indicative. Checked ${esc(p.checked)}.</p>`;
    card.hidden = false;
    card.scrollTop = 0;
  }
  close() {
    this._open = null;
    const card = document.getElementById('future-card');
    if (card) card.hidden = true;
  }
}
