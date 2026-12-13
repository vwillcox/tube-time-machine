// Departure boards. For today, a dot-matrix platform display fed by TfL's arrival predictions for the
// station; for a past year, the platform indicator of that era, listing where a train from the station
// could have been heading, worked out from the network that year (never times: it is not a timetable).
// Boards can be pinned to a wall of up to four.
//
// Nothing runs while no board is open. While one is: a single 1 s timer (clock, countdowns, refreshes),
// a CSS animation for the scrolling line, and at most one request to TfL in flight, about every 30 s
// for each live board on show, only while the tab is visible. Past-year boards need no timer at all.
// Powered by TfL Open Data. Not affiliated with or endorsed by TfL.

import { isOpen } from '../network.js';

const API = 'https://api.tfl.gov.uk';
const KEY_STORE = 'tt-tfl-key';
const REFRESH = 30000;            // TfL caches arrivals for about 30 s
const GAP = 6000;                 // at least this long between two requests
const STATUS_EVERY = 5 * 60000;
const SAMPLE_DIR = 'tools/live/samples/';
const SAMPLES = { victoria: 3, central: 3, northern: 3, district: 3, elizabeth: 3, mildmay: 3, dlr: 1 };
const MAX_PINS = 4;
const TARGET_COLS = 150;          // about this many dots across a board

// the app's line ids -> TfL's
const TFL = {
  bakerloo: 'bakerloo', central: 'central', circle: 'circle', district: 'district', hammersmith: 'hammersmith-city',
  jubilee: 'jubilee', metropolitan: 'metropolitan', northern: 'northern', piccadilly: 'piccadilly', victoria: 'victoria',
  waterloo: 'waterloo-city', elizabeth: 'elizabeth', dlr: 'dlr', liberty: 'liberty', lioness: 'lioness', mildmay: 'mildmay',
  suffragette: 'suffragette', weaver: 'weaver', windrush: 'windrush',
};
const FROM_TFL = Object.fromEntries(Object.entries(TFL).map(([a, b]) => [b, a]));
// Stations whose arrivals TfL files under other StopPoint ids (the other way round from live.js's ALIAS)
const NAPTAN = {
  '940GZZLU991': ['940GZZBPSUST'], '940GZZLU990': ['940GZZNEUGST'],
  '910GPADTLL': ['910GPADTON'], '910GFNTLSR': ['910GFRNDXR'], '910G950': ['910GCANWHRF'], '910GABWD': ['910GABWDXR'],
  '910GCLPHMJ1': ['910GCLPHMJC'], '910GWCHAPEL': ['910GWCHAPEL', '910GWCHAPXR'],
  '940GZZLUHRC': ['940GZZLUHRC', '910GHTRWAPT'], '940GZZLUHR4': ['940GZZLUHR4', '910GHTRWTM4'], '940GZZLUHR5': ['940GZZLUHR5', '910GHTRWTM5'],
  '940GZZLURMD': ['940GZZLURMD', '910GRICHMND'], '940GZZLUKWG': ['940GZZLUKWG', '910GKEWGRDN'], '940GZZLUGBY': ['940GZZLUGBY', '910GGNRSBRY'],
  '940GZZLUWBN': ['940GZZLUWBN', '910GWBRMPTN'], '940GZZLUKOY': ['940GZZLUKOY', '910GKENOLYM'], '940GZZLUWJN': ['940GZZLUWJN', '910GWLSDJHL'],
};

// ------------------------------------------------------------------ the boards' own dot-matrix face
// Each glyph: its character, its width in dots, then nine rows (base 32, leftmost dot the high bit):
// rows 0–6 stand on the baseline, rows 7–8 hold descenders. Drawn for this app.
const FONT = "A5ehhvhhh00B5uhhuhhu00C5ehggghe00D5uhhhhhu00E5vgguggv00F5vgguggg00G5ehgnhhf00H5hhhvhhh00I3s88888s00"
  + "J572222ic00K5hikokih00L5ggggggv00M5hrllhhh00N5hhpljhh00O5ehhhhhe00P5uhhuggg00Q5ehhhlid00R5uhhukih00S5fgge11u00"
  + "T5v44444400U5hhhhhhe00V5hhhhha400W5hhhllla00X5hha4ahh00Y5hha444400Z5v1248gv00a500e1fhf00b5gguhhhu00c400eggge00"
  + "d511fhhhf00e500ehvge00f468u888800g500fhhhf1eh5gguhhhh00i1g0ggggg00j340444444ok4ggikoki00l2gggggg800m500qllll00"
  + "n500uhhhh00o500ehhhe00p500uhhhuggq500fhhhf11r400moggg00s500fge1u00t388s888400u500hhhhf00v500hhha400w500hhlla00"
  + "x500ha4ah00y500hhhhf1ez500v248v0005ehjlphe00138o8888s0025eh1248v0035v2421he004526aiv220055vgu11he006568guhhe00"
  + "75v1248880085ehhehhe0095ehhf12c00.1000000g00,20000088g0'1gg0000000:100g00g000-4000u00000&5cik8lid00/511248gg00"
  + "(348ggg8400)3g84448g00!1ggggg0g00?5eh1240400+5044v44000";
const GLYPHS = new Map();
for (let k = 0; k + 11 <= FONT.length; k += 11) {
  GLYPHS.set(FONT[k], { w: +FONT[k + 1], rows: [...FONT.slice(k + 2, k + 11)].map((c) => parseInt(c, 32)) });
}
const SPACE = 3;
const glyph = (c) => GLYPHS.get(c) || GLYPHS.get(c.toUpperCase()) || GLYPHS.get('?');
const clean = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[‘’`´]/g, "'")
  .replace(/["“”]/g, "'").replace(/[–—]/g, '-').replace(/…/g, '...').replace(/\s+/g, ' ').trim();
function textWidth(s) {
  let w = 0;
  for (const c of s) w += (c === ' ' ? SPACE : glyph(c).w) + 1;
  return Math.max(0, w - 1);
}
/** s cut down (with '..') to fit in w dots. */
function fit(s, w) {
  if (textWidth(s) <= w) return s;
  while (s.length > 1 && textWidth(s + '..') > w) s = s.slice(0, -1).trimEnd();
  return s + '..';
}

// a lit dot, drawn once per size: a hot core in a soft amber glow
const sprites = new Map();
function sprite(p, dpr) {
  const key = p * dpr;
  let c = sprites.get(key);
  if (c) return c;
  const n = Math.max(4, Math.ceil(p * dpr * 2));
  c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d'), r = n / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, '#fff3c6');
  grad.addColorStop(0.16, '#ffc04a');
  grad.addColorStop(0.27, '#ff9d14');
  grad.addColorStop(0.36, 'rgba(255,128,0,.42)');
  grad.addColorStop(1, 'rgba(255,110,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, n, n);
  sprites.set(key, c);
  return c;
}
/** Draw text in dots at dot column x, dot row y (top of the glyph cell), clipped at column maxX. */
function dots(g, s, x, y, p, maxX = Infinity) {
  const spr = sprite(p, devicePixelRatio || 1), d = p * 2;
  for (const ch of s) {
    if (ch === ' ') { x += SPACE + 1; continue; }
    const gl = glyph(ch);
    for (let r = 0; r < 9; r++) {
      const bits = gl.rows[r];
      if (!bits) continue;
      for (let cx = 0; cx < gl.w; cx++) {
        if (!(bits & (16 >> cx)) || x + cx >= maxX) continue;
        g.drawImage(spr, (x + cx + 0.5) * p - p, (y + r + 0.5) * p - p, d, d);
      }
    }
    x += gl.w + 1;
    if (x >= maxX) break;
  }
}

/** A dot-matrix panel of n text rows, cols dots wide: unlit dots are its CSS background, lit ones a canvas. */
function ledPanel(cols, n, p) {
  const el = document.createElement('div');
  el.className = 'bd-led';
  const h = n * 10 + 1, dpr = devicePixelRatio || 1;
  el.style.cssText = `--p:${p}px;width:${cols * p}px;height:${h * p}px`;
  const c = document.createElement('canvas');
  c.width = Math.round(cols * p * dpr); c.height = Math.round(h * p * dpr);
  el.appendChild(c);
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return {
    el, cols, sig: '',
    /** rows: [{ k, l, at, r, mid }]: a row number, left text from column `at`, right-aligned text, or centred text */
    draw(rows) {
      const sig = JSON.stringify(rows);
      if (sig === this.sig) return;
      this.sig = sig;
      g.clearRect(0, 0, cols * p, h * p);
      rows.forEach((row, k) => {
        if (!row) return;
        const y = 1 + k * 10;
        const rw = row.r ? textWidth(row.r) : 0, rx = cols - 2 - rw;
        if (row.k) dots(g, row.k, 2, y, p);
        if (row.mid) dots(g, row.mid, Math.max(1, Math.floor((cols - textWidth(row.mid)) / 2)), y, p, cols - 1);
        if (row.l) dots(g, fit(row.l, (row.r ? rx - 4 : cols - 2) - (row.at ?? 2)), row.at ?? 2, y, p, row.r ? rx - 2 : cols - 1);
        if (row.r) dots(g, row.r, rx, y, p);
      });
    },
  };
}

/** The scrolling line: a strip of text that a stepped CSS animation slides one dot at a time. */
function ledScroller(cols, p, text) {
  const el = document.createElement('div');
  el.className = 'bd-led bd-scroll';
  text = fit(clean(text), 2400);
  const tw = textWidth(text), total = cols + tw + 6, dpr = devicePixelRatio || 1;
  el.style.cssText = `--p:${p}px;width:${cols * p}px;height:${11 * p}px`;
  const c = document.createElement('canvas');
  c.width = Math.round(total * p * dpr); c.height = Math.round(11 * p * dpr);
  c.style.cssText = `width:${total * p}px;height:${11 * p}px;--dx:${-(cols + tw + 6) * p}px;--start:${-cols * p}px;`
    + `animation-duration:${Math.round(total * 42)}ms;animation-timing-function:steps(${cols + tw + 6})`;
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  dots(g, text, cols, 1, p);
  el.appendChild(c);
  el.setAttribute('aria-hidden', 'true');
  return el;
}

// ------------------------------------------------------------------ small helpers
const KX = Math.cos(51.5 * Math.PI / 180) * 111320, KY = 110540;   // metres per degree, in London
const dist = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const shortName = (s) => String(s || '').replace(/\s+(Underground|Rail|DLR|Overground|Elizabeth line)\s+Station$/i, '')
  .replace(/\s+\(London\)/, '').replace(/^London (?=Paddington|Liverpool|Euston|Bridge)/, '').trim();
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Europe/London' });
const HM = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/London' });
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Where a point falls on a polyline: [position (segment + fraction), distance in metres]. */
function foot(c, p) {
  let best = [0, Infinity];
  for (let i = 1; i < c.length; i++) {
    const ax = (p[0] - c[i - 1][0]) * KX, ay = (p[1] - c[i - 1][1]) * KY;
    const dx = (c[i][0] - c[i - 1][0]) * KX, dy = (c[i][1] - c[i - 1][1]) * KY, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, (ax * dx + ay * dy) / L2)) : 0;
    const d = Math.hypot(ax - dx * t, ay - dy * t);
    if (d < best[1]) best = [i - 1 + t, d];
  }
  return best;
}

// ------------------------------------------------------------------ where trains could be heading, from the network
/** The track as one graph, built once: station nodes (S<i>) and junction nodes (J<n>), with the edges
 *  between neighbours along every feature, so any line in any year is just a filter of it. */
function buildGraph(net) {
  const F = net.features, S = net.stations, SNAP = 60, STOP = 150, PAD = 0.0025;
  const bb = F.map((f) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of f.c) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return [x0 - PAD, y0 - PAD, x1 + PAD, y1 + PAD];
  });
  const near = (fi, p) => p[0] >= bb[fi][0] && p[0] <= bb[fi][2] && p[1] >= bb[fi][1] && p[1] <= bb[fi][3];
  // feature ends within SNAP metres of each other are one junction
  const ends = [];
  F.forEach((f, fi) => { ends.push({ fi, at: 0, p: f.c[0] }, { fi, at: f.c.length - 1, p: f.c[f.c.length - 1] }); });
  const par = ends.map((_, i) => i);
  const find = (i) => (par[i] === i ? i : (par[i] = find(par[i])));
  for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
    if (Math.abs(ends[i].p[1] - ends[j].p[1]) < 0.001 && dist(ends[i].p, ends[j].p) < SNAP) par[find(i)] = find(j);
  }
  const along = F.map(() => []), jpos = new Map();
  ends.forEach((e, k) => { e.node = 'J' + find(k); if (!jpos.has(e.node)) jpos.set(e.node, e.p); });
  // the ends sit just beyond their feature, so that a station at its very end comes before them
  for (const e of ends) along[e.fi].push([e.at ? e.at + 1 : -1, e.node]);
  // junctions part-way along a feature (a branch joining between two stations)
  const seen = new Set();
  for (const e of ends) {
    if (seen.has(e.node)) continue;
    seen.add(e.node);
    for (let fi = 0; fi < F.length; fi++) {
      if (!near(fi, e.p) || along[fi].some(([, n]) => n === e.node)) continue;
      const [x, d] = foot(F[fi].c, e.p);
      if (d < SNAP && x > 0.01 && x < F[fi].c.length - 1.01) along[fi].push([x, e.node]);
    }
  }
  S.forEach((st, si) => {
    for (let fi = 0; fi < F.length; fi++) {
      if (!near(fi, st.ll) || !F[fi].o.some(([id]) => st.o[id])) continue;   // only lines that ever called here
      const [x, d] = foot(F[fi].c, st.ll);
      if (d < STOP) along[fi].push([x, 'S' + si]);
    }
  });
  const pos = (n) => (n[0] === 'S' ? S[+n.slice(1)].ll : jpos.get(n));
  const edges = [];                            // [a, b, metres, feature index]
  along.forEach((pts, fi) => {
    pts.sort((a, b) => a[0] - b[0]);
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1][1], b = pts[k][1];
      if (a !== b) edges.push([a, b, dist(pos(a), pos(b)) + 1, fi]);
    }
  });
  return edges;
}

/** Where trains from station i on a line could be heading in a year: one entry per way out of the
 *  station, with the termini reached that way (by the shortest route) and the stations on the way. */
function directions(net, edges, i, line, year) {
  const adj = new Map();
  const add = (a, b, w) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push([b, w]); };
  for (const [a, b, w, fi] of edges) {
    if (!net.features[fi].o.some(([id, y0, y1]) => id === line && isOpen(y0, y1, year))) continue;
    add(a, b, w); add(b, a, w);
  }
  const served = new Map();
  const serves = (n) => {
    if (n[0] !== 'S') return false;
    let v = served.get(n);
    if (v === undefined) served.set(n, (v = !!net.stations[+n.slice(1)].o[line]?.some(([a, b]) => isOpen(a, b, year))));
    return v;
  };
  const src = 'S' + i;
  if (!adj.has(src)) return [];
  // Dijkstra from the station, remembering the first station passed on the way to everywhere
  const D = new Map([[src, 0]]), prev = new Map(), first = new Map(), done = [], fin = new Set();
  const q = [[0, src]];
  while (q.length) {
    let k = 0;
    for (let j = 1; j < q.length; j++) if (q[j][0] < q[k][0]) k = j;
    const [d, n] = q[k];
    q[k] = q[q.length - 1]; q.pop();
    if (fin.has(n)) continue;
    fin.add(n); done.push(n);
    for (const [m, w] of adj.get(n) || []) {
      const nd = d + w;
      if (nd < (D.get(m) ?? Infinity)) {
        D.set(m, nd); prev.set(m, n);
        first.set(m, n === src ? (serves(m) ? m : null) : (first.get(n) ?? (serves(m) ? m : null)));
        q.push([nd, m]);
      }
    }
  }
  // a terminus: a station served with only one way on to another served station
  const isTerminus = (n) => {
    const ways = new Set();
    for (const [m] of adj.get(n) || []) {
      const stack = [m], vis = new Set([n]);
      while (stack.length) {
        const x = stack.pop();
        if (vis.has(x)) continue;
        vis.add(x);
        if (serves(x)) { ways.add(m); break; }
        for (const [y] of adj.get(x) || []) stack.push(y);
      }
      if (ways.size > 1) return false;
    }
    return ways.size === 1;
  };
  const dirs = new Map();
  for (const n of done) {
    if (n === src || !serves(n) || !first.get(n)) continue;
    const f = first.get(n);
    if (!dirs.has(f)) dirs.set(f, { dests: [], far: n });
    const dd = dirs.get(f);
    if (D.get(n) > D.get(dd.far)) dd.far = n;
    if (isTerminus(n)) dd.dests.push(n);
  }
  const path = (n) => { const out = []; for (let x = n; x && x !== src; x = prev.get(x)) if (serves(x)) out.unshift(+x.slice(1)); return out; };
  return [...dirs.values()].map((dd) => ({
    far: path(dd.far),
    dests: dd.dests.sort((a, b) => D.get(b) - D.get(a)).map((n) => ({ i: +n.slice(1), calls: path(n) })),
  }));
}

const COMPASS = ['Northbound', 'Eastbound', 'Southbound', 'Westbound'];
const bearing = (a, b) => (Math.atan2((b[0] - a[0]) * KX, (b[1] - a[1]) * KY) * 180 / Math.PI + 360) % 360;

/** The past eras' indicators, by year. */
const ERAS = [
  { until: 1907, id: 'enamel', name: 'Hinged destination boards',
    blurb: 'Porters hung painted boards, or turned hinged plates, to show where the next train was bound. Tap a board to turn it.' },
  { until: 1933, id: 'lamp', name: 'Illuminated indicator',
    blurb: 'Electric indicators lit the destination behind glass. Tap a name to light it.' },
  { until: 1980, id: 'describer', name: 'Train describer',
    blurb: 'Train describers lit the destination and the stations a train would call at. Tap a destination to set it.' },
  { until: Infinity, id: 'led', name: 'Electronic indicator', blurb: 'Destinations spelled out in dots of light.' },
];
const eraOf = (y) => ERAS.find((e) => y < e.until);

// ------------------------------------------------------------------ the feature
export default function setup(hub) {
  const app = hub.app, net = app.net;
  hub.css('css/features/boards.css');
  const ALL = new Set(Object.values(net.lines).map((l) => l.group));
  const byId = new Map(net.stations.map((s, i) => [s.id, i]));

  let edges = null;                            // the track graph, built the first time a past board opens
  const routeMemo = new Map();
  let view = null;                             // { sheet, mode: 'pick'|'single'|'wall', i, boards, flip }
  let timer = 0, busy = false, lastReq = 0, abortCtl = null;
  let sampleMode = false, sampleTurn = 0;
  const sampleFiles = new Map();
  const live = new Map();                      // station index -> { rows, at, nextAt, fails, err, status, statusAt }
  let audio = null, chimeOn = false, lastChime = 0;

  const year = () => app.state.year;
  const isToday = (y) => y >= app.YEAR_MAX;
  const nameAt = (i, y) => net.stationName(net.stations[i], y);
  const pins = () => hub.store.get('boards-pins', []).map((id) => byId.get(id)).filter((i) => i != null);
  const setPins = (is) => hub.store.set('boards-pins', is.slice(0, MAX_PINS).map((i) => net.stations[i].id));

  /** What a board can show for station i in year y. */
  function standing(i, y) {
    const st = net.stations[i], today = isToday(y), at = today ? app.YEAR_MAX : y;
    const lines = net.stationLines(st, at, ALL);
    if (lines.length) return { kind: today ? 'live' : 'period', y: at, lines };
    const ivs = Object.values(st.o).flat();
    const ended = ivs.filter(([, b]) => b != null && b <= at).map(([, b]) => b);
    const later = ivs.filter(([a]) => a > at).map(([a]) => a);
    return { kind: ended.length ? 'closed' : 'notyet', y: at, last: ended.length ? Math.max(...ended) : null,
      next: later.length ? Math.min(...later) : null, lines: [] };
  }

  // ---------------------------------------------------------------- past years: the destinations
  function periodModel(i, y) {
    edges ||= buildGraph(net);
    const key = `${i}|${y}`;
    if (routeMemo.has(key)) return routeMemo.get(key);
    if (routeMemo.size > 400) routeMemo.clear();
    const st = net.stations[i], out = [];
    for (const line of net.stationLines(st, y, ALL)) {
      const dirs = directions(net, edges, i, line, y).map((d) => {
        const along = d.dests[0]?.calls || d.far;
        const ref = along[Math.min(2, along.length - 1)];
        const label = ref != null ? COMPASS[Math.round(bearing(st.ll, net.stations[ref].ll) / 90) % 4] : 'Platform';
        const loop = line === 'circle' && y < 2009;
        // one of each name (the two New Crosses until 1923): the farther one, as they are listed farthest first
        let dests = d.dests.map((x) => ({ name: nameAt(x.i, y), calls: x.calls.map((k) => nameAt(k, y)) }))
          .filter((x, k, all) => all.findIndex((o) => o.name === x.name) === k);
        if (!dests.length && d.far.length) {
          dests = [{ name: loop ? net.lineName(line, y) : nameAt(d.far[d.far.length - 1], y), calls: d.far.map((k) => nameAt(k, y)), loop }];
        }
        return { label, next: along.length ? nameAt(along[0], y) : '', dests };
      }).filter((d) => d.dests.length);
      // two ways out with the same compass point: say which way
      for (const d of dirs) if (dirs.filter((e) => e.label === d.label).length > 1) d.label += ` via ${d.next}`;
      dirs.sort((a, b) => a.label.localeCompare(b.label));
      if (dirs.length) out.push({ line, name: net.lineName(line, y), color: net.color(line), dirs });
    }
    routeMemo.set(key, out);
    return out;
  }

  // ---------------------------------------------------------------- today: TfL arrivals
  function tflKey() { try { return (localStorage.getItem(KEY_STORE) || '').trim(); } catch { return ''; } }
  async function tflGet(path, signal) {
    const k = tflKey();
    // nothing about the visitor goes to TfL: no cookies, no referrer, only the (optional) key they gave
    const r = await fetch(`${API}${path}${k ? `${path.includes('?') ? '&' : '?'}app_key=${encodeURIComponent(k)}` : ''}`,
      { credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors', signal });
    if (!r.ok) {
      const e = new Error(`HTTP ${r.status}`);
      e.status = r.status;
      if (r.status === 429) { const t = await r.text().catch(() => ''); e.retry = +(t.match(/(\d+)\s*second/i)?.[1] || 60); }
      throw e;
    }
    return r.json();
  }

  /** The StopPoint ids to ask about for station i (from the data, or found once by TfL's search and kept). */
  async function naptans(i, signal) {
    const st = net.stations[i];
    if (/^9[14]0G/.test(st.id)) return NAPTAN[st.id] || [st.id];
    const known = hub.store.get('boards-naptan', {});
    if (known[st.id]) return [known[st.id]];
    const res = await tflGet(`/StopPoint/Search/${encodeURIComponent(st.n)}?modes=tube,dlr,overground,elizabeth-line&maxResults=5`, signal);
    const hit = (res.matches || []).find((m) => /^9[14]0G/.test(m.id));
    if (!hit) throw Object.assign(new Error('not found'), { kind: 'unknown' });
    known[st.id] = hit.id;
    hub.store.set('boards-naptan', known);
    return [hit.id];
  }

  async function sampleJSON(f) {
    if (!sampleFiles.has(f)) sampleFiles.set(f, fetch(SAMPLE_DIR + f).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }));
    return sampleFiles.get(f);
  }
  /** Recorded polls (tools/live/samples) for the station's lines, a different poll each time. */
  async function sampleRows(i) {
    const st = net.stations[i], ids = new Set([st.id, ...(NAPTAN[st.id] || [])]);
    const lines = standing(i, app.YEAR_MAX).lines.filter((l) => SAMPLES[l]);
    if (!lines.length) throw Object.assign(new Error('no sample'), { kind: 'nosample' });
    const k = sampleTurn++, rows = [];
    for (const l of lines) {
      const n = SAMPLES[l];
      const all = await sampleJSON(n > 1 ? `${l}_poll${(k % n) + 1}.json` : `${l}_1.json`);
      rows.push(...all.filter((r) => ids.has(r.naptanId)));
    }
    return rows;
  }

  /** TfL's rows as board rows, each with when it is due by this device's clock. */
  function normalise(rows, sample) {
    const now = Date.now();
    const newest = rows.reduce((m, r) => Math.max(m, Date.parse(r.timestamp) || 0), 0);
    let ref = now;
    if (sample) ref = newest + 60000;                                  // a recording: as if it were a minute old
    else if (newest > now + 5000) ref = newest;                        // this clock is behind TfL's: go by theirs
    else if (newest && now - newest > 5 * 60000) ref = newest + 60000; // or far ahead of it
    return rows.map((r) => {
      const at = Date.parse(r.expectedArrival) || ((Date.parse(r.timestamp) || ref) + (r.timeToStation || 0) * 1000);
      return {
        key: `${r.vehicleId || r.id}|${r.lineId}|${r.destinationNaptanId || r.towards}`,
        line: FROM_TFL[r.lineId] || r.lineId,
        plat: clean(r.platformName) || 'Platform',
        dest: clean(shortName(r.destinationName) || r.towards || 'Check front of train'),
        dueAt: now + (at - ref),
      };
    });
  }

  function statusText(all, lines) {
    if (!Array.isArray(all)) return '';
    const good = [], bad = [];
    for (const l of lines) {
      const x = all.find((s) => s.id === TFL[l]);
      const ss = x?.lineStatuses || [];
      if (!ss.length) continue;
      const worst = ss.reduce((a, b) => (b.statusSeverity < a.statusSeverity ? b : a));
      if (worst.statusSeverity >= 10) { good.push(net.lineName(l, app.YEAR_MAX)); continue; }
      const why = [...new Set(ss.map((s) => s.reason).filter(Boolean))].join(' ').replace(/\s+/g, ' ').trim();
      bad.push(why ? why.slice(0, 220) : `${net.lineName(l, app.YEAR_MAX)}: ${worst.statusSeverityDescription}`);
    }
    const parts = [...bad];
    if (good.length) parts.push(`Good service on the ${list(good.map((n) => n.replace(/ line$/, '')))}${good.length > 1 ? ' lines' : / line$/.test(good[0]) ? ' line' : ''}`);
    return parts.join('  *  ');
  }

  const dataFor = (i) => {
    let d = live.get(i);
    if (!d) live.set(i, (d = { rows: null, at: 0, nextAt: 0, fails: 0, err: null, status: '', statusAt: 0 }));
    return d;
  };

  /** Ask for one thing, if anything is due: never two requests at once, never closer than GAP. */
  function pump(now) {
    if (busy || !view || document.visibilityState !== 'visible') return;
    if (!sampleMode && now - lastReq < GAP) return;
    const shown = view.boards.filter((b) => b.kind === 'live' && b.el.offsetParent !== null);
    let pick = null;
    for (const b of shown) { const d = dataFor(b.i); if (d.nextAt <= now && (!pick || d.nextAt < pick.d.nextAt)) pick = { b, d, what: 'arr' }; }
    if (!pick) for (const b of shown) { const d = dataFor(b.i); if (d.rows && d.statusAt <= now) { pick = { b, d, what: 'status' }; break; } }
    if (pick) request(pick);
  }

  async function request({ b, d, what }) {
    const i = b.i, ctl = new AbortController(), sample = sampleMode;
    busy = true; lastReq = Date.now(); abortCtl = ctl;
    try {
      if (what === 'arr') {
        let raw = [];
        if (sample) raw = await sampleRows(i);
        else for (const id of await naptans(i, ctl.signal)) raw.push(...await tflGet(`/StopPoint/${id}/Arrivals`, ctl.signal));
        d.rows = normalise(raw, sample); d.at = Date.now(); d.err = null; d.fails = 0; d.nextAt = d.at + REFRESH; d.sample = sample;
      } else {
        const lines = standing(i, app.YEAR_MAX).lines.filter((l) => TFL[l]);
        const all = sample ? await sampleJSON('status.json') : lines.length ? await tflGet(`/Line/${lines.map((l) => TFL[l]).join(',')}/Status`, ctl.signal) : [];
        d.status = statusText(all, lines); d.statusAt = Date.now() + STATUS_EVERY;
      }
    } catch (e) {
      if (e.name === 'AbortError') return;
      if (what === 'arr') {
        d.fails++;
        const wait = e.kind === 'nosample' || e.kind === 'unknown' ? 3600 : e.status === 429 ? e.retry : Math.min(300, 30 * 2 ** Math.min(d.fails - 1, 3));
        d.err = { kind: e.kind || (e.status === 429 ? 'slow' : e.status ? 'http' : 'offline'), wait };
        d.nextAt = Date.now() + wait * 1000;
      } else d.statusAt = Date.now() + STATUS_EVERY;
    } finally {
      busy = false;
      if (abortCtl === ctl) abortCtl = null;
    }
    view?.boards.forEach((x) => { if (x.i === i) x.update(Date.now(), true); });
  }

  // ---------------------------------------------------------------- the one timer
  function tick() {
    if (!view) return stopTimer();
    const now = Date.now();
    for (const b of view.boards) if (b.kind === 'live') b.update(now);
    pump(now);
  }
  function syncTimer() {
    const want = view && document.visibilityState === 'visible' && view.boards.some((b) => b.kind === 'live');
    if (want && !timer) { timer = setInterval(tick, 1000); tick(); }
    else if (!want) stopTimer();
  }
  function stopTimer() { clearInterval(timer); timer = 0; }
  document.addEventListener('visibilitychange', () => {
    if (!view) return;
    view.sheet.el.classList.toggle('bd-paused', document.visibilityState !== 'visible');
    syncTimer();
  });

  // ---------------------------------------------------------------- a soft chime, made on the spot
  let chimes = 0;
  function chime() {
    if (!audio || audio.state !== 'running') return;
    chimes++;
    const t = audio.currentTime + 0.02;
    [[659.25, 0], [523.25, 0.36]].forEach(([f, d]) => {
      for (const [mul, vol, type] of [[1, 0.07, 'sine'], [2, 0.012, 'triangle']]) {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = type; o.frequency.value = f * mul;
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(vol, t + d + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 1.4);
        o.connect(g).connect(audio.destination);
        o.start(t + d); o.stop(t + d + 1.5);
      }
    });
  }
  function toggleChime() {
    chimeOn = !chimeOn;
    if (chimeOn) {
      try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch { chimeOn = false; app.toast('Sorry, this browser cannot play the chime.'); }
      if (chimeOn) { lastChime = 0; setTimeout(chime, 60); }
    } else audio?.suspend();
    view?.sheet.el.querySelectorAll('[data-act="chime"]').forEach((b) => { b.setAttribute('aria-pressed', String(chimeOn)); b.lastChild.textContent = chimeOn ? 'Chime on' : 'Chime'; });
  }

  // ---------------------------------------------------------------- one board
  class Board {
    constructor(i, host) {
      this.i = i;
      this.el = document.createElement('article');
      this.el.className = 'bd-board';
      host.appendChild(this.el);
      this.w = 0; this.p = 3; this.cols = 0;
      this.due = new Set();
      // laying out changes the board's size, so do it a frame after the observer reports (no loop)
      this.ro = new ResizeObserver(() => { cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(() => this.resized()); });
      this.ro.observe(this.el);
      this.build();
    }
    destroy() { this.ro.disconnect(); cancelAnimationFrame(this.raf); this.el.remove(); }
    resized() {
      const w = this.ledHost?.clientWidth || 0;
      if (!w || Math.abs(w - this.w) < 2) return;
      this.w = w;
      // whole device pixels per dot, and at least TARGET_COLS dots across, so long names fit
      const dpr = devicePixelRatio || 1;
      this.p = Math.max(2, Math.floor((w / TARGET_COLS) * dpr) / dpr);
      this.cols = Math.floor(w / this.p);
      this.layout();
    }
    build() {
      const s = standing(this.i, year());
      Object.assign(this, { kind: s.kind, y: s.y, s, platSig: null, panels: new Map(), msg: null, ledHost: null, w: 0, clock: null, clockCols: 0, primed: false });
      this.el.dataset.kind = s.kind;
      const name = esc(nameAt(this.i, s.y)), chips = s.lines.map((l) => `<i style="--c:${net.color(l)}" title="${esc(net.lineName(l, s.y))}"></i>`).join('');
      const head = `<header class="bd-head"><h3>${name}</h3><span class="bd-chips">${chips}</span></header>`;
      if (s.kind === 'live') {
        this.el.innerHTML = head + '<div class="bd-face"><div class="bd-plats"></div><div class="bd-foot"></div></div>'
          + '<p class="bd-state" aria-live="polite"></p>'
          + '<p class="bd-attrib">Powered by TfL Open Data. Not affiliated with or endorsed by TfL.</p>';
        this.ledHost = this.el.querySelector('.bd-face');
      } else if (s.kind === 'period') {
        this.era = eraOf(s.y);
        this.model = periodModel(this.i, s.y);
        this.el.innerHTML = head + `<div class="bd-face bd-era-${this.era.id}">${this.periodHTML()}</div>`
          + `<p class="bd-note"><b>How the indicator might have read in ${s.y}</b>: destinations from the network that year; not a timetable. `
          + `<span>${esc(this.era.name)}. ${esc(this.era.blurb)}</span></p>`;
        if (this.era.id === 'led') this.ledHost = this.el.querySelector('.bd-face');
      } else {
        const st = net.stations[this.i];
        const go = s.kind === 'closed' ? s.last - 1 : s.next;
        const what = s.kind === 'closed'
          ? (isToday(year()) ? `No trains call here now: ${esc(st.n)} closed in ${s.last}${st.ghost ? ' and is a ghost station today' : ''}.` : `Closed by ${s.y}: it shut in ${s.last}${s.next ? `, and reopened in ${s.next}` : ''}.`)
          : `Not open yet in ${s.y}: the first trains called in ${s.next}.`;
        this.el.innerHTML = head + `<div class="bd-face bd-dark"><span>${s.kind === 'closed' ? 'No trains' : 'Not yet open'}</span></div>`
          + `<p class="bd-note">${what} ${go ? `<button type="button" class="bd-link" data-act="year" data-y="${go}">See its indicator in ${go}</button>` : ''}</p>`;
      }
      this.resized();
    }

    // ---- live
    rows(now) {
      const d = live.get(this.i);
      return (d?.rows || []).filter((r) => r.dueAt > now - 20000);
    }
    layout() {
      if (!this.cols) return;
      if (this.kind === 'live') {
        this.platSig = null; this.msg = null;
        this.update(Date.now(), true);
      } else if (this.kind === 'period' && this.era.id === 'led') {
        this.el.querySelectorAll('.bd-ledslot').forEach((slot) => {
          const dests = JSON.parse(slot.dataset.d);
          const pnl = ledPanel(this.cols, dests.length, this.p);
          pnl.draw(dests.map((n) => ({ l: n, at: 2 })));
          slot.replaceChildren(pnl.el);
        });
        const foot = this.el.querySelector('.bd-foot');
        foot?.replaceChildren(ledScroller(this.cols, this.p, `How the indicator might have read in ${this.y}  *  Destinations from the network that year; not a timetable  *  Please mind the gap`));
      }
    }
    update(now, fresh = false) {
      if (this.kind !== 'live' || !this.cols) return;
      const d = dataFor(this.i), rows = this.rows(now);
      // platforms, in number order; three trains each
      const plats = new Map();
      for (const r of rows.sort((a, b) => a.dueAt - b.dueAt)) {
        if (!plats.has(r.plat)) plats.set(r.plat, { name: r.plat, lines: new Set(), rows: [] });
        const p = plats.get(r.plat);
        p.lines.add(r.line);
        if (p.rows.length < 3) p.rows.push(r);
      }
      const num = (s) => +(s.match(/(\d+)/)?.[1] ?? 999);
      const order = [...plats.values()].sort((a, b) => num(a.name) - num(b.name) || a.name.localeCompare(b.name));
      const sig = order.map((p) => p.name + [...p.lines].join()).join('|') || (d.rows ? 'none' : 'wait');
      const host = this.el.querySelector('.bd-plats');
      if (sig !== this.platSig) {
        this.platSig = sig;
        this.panels.clear();
        host.replaceChildren();
        const sections = order.length ? order : [{ name: '', lines: new Set(), rows: [] }];
        for (const p of sections) {
          const sec = document.createElement('section');
          sec.className = 'bd-plat';
          const m = p.name.match(/^(.*?)\s*-\s*(Platform.*)$/);
          sec.innerHTML = p.name ? `<h4>${[...p.lines].map((l) => `<i style="--c:${net.color(l)}"></i>`).join('')}<span>${esc(m ? `${m[2]} · ${m[1]}` : p.name)}</span></h4>` : '';
          const pnl = ledPanel(this.cols, 3, this.p);
          sec.appendChild(pnl.el);
          host.appendChild(sec);
          this.panels.set(p.name, pnl);
        }
      }
      const fmt = (r) => { const s = (r.dueAt - now) / 1000; return s < 30 ? 'due' : `${Math.max(1, Math.round(s / 60))} min`; };
      if (order.length) {
        for (const p of order) this.panels.get(p.name)?.draw(p.rows.map((r, k) => ({ k: String(k + 1), l: r.dest, at: 10, r: fmt(r) })));
      } else {
        const msg = !d.rows ? (d.err ? 'No live information just now' : 'Asking TfL for the next trains...') : 'No trains due just now';
        this.panels.values().next().value?.draw([null, { mid: msg }, null]);
      }
      // the clock and the scrolling line
      const foot = this.el.querySelector('.bd-foot');
      if (!foot.firstChild || this.clockCols !== this.cols) {
        this.clockCols = this.cols;
        this.clock = ledPanel(this.cols, 1, this.p);
        this.msg = null;
        foot.replaceChildren(this.clock.el);
      }
      this.clock.draw([{ mid: CLOCK.format(now) }]);
      const text = (d.status ? d.status + '  *  ' : '') + 'Please mind the gap between the train and the platform  *  Powered by TfL Open Data';
      if (text !== this.msg) {
        this.msg = text;
        foot.querySelector('.bd-scroll')?.remove();
        foot.appendChild(ledScroller(this.cols, this.p, text));
      }
      // chime when a train becomes due (not for the ones already due when the board first filled)
      for (const p of order) {
        const r = p.rows[0];
        if (!r || r.dueAt - now >= 30000 || this.due.has(r.key)) continue;
        this.due.add(r.key);
        if (chimeOn && this.primed && now - lastChime > 12000 && this.el.offsetParent !== null) { lastChime = now; chime(); }
      }
      if (order.length) this.primed = true;
      if (fresh || now % 5000 < 1000) this.stateLine(now, d, rows);
    }
    stateLine(now, d, rows) {
      let t;
      if (d.err && d.err.kind === 'nosample') t = 'There is no recorded sample for this station’s lines.';
      else if (d.err && d.err.kind === 'unknown') t = 'Sorry, TfL has no live departures for this station.';
      else if (d.err) {
        const wait = Math.max(1, Math.round((d.nextAt - now) / 1000));
        t = (d.err.kind === 'slow' ? 'TfL asked us to slow down for a moment' : 'We could not reach TfL just now')
          + `${d.err.kind === 'offline' ? ' (are you offline?)' : ''}. Trying again in ${wait} s.`
          + (d.rows ? ` Showing what we heard at ${HM.format(d.at)}.` : '');
      } else if (!d.rows) t = 'Asking TfL…';
      else t = `${d.sample ? 'Recorded sample, replayed' : 'Live from TfL'} · updated ${Math.max(0, Math.round((now - d.at) / 1000))} s ago`;
      const el = this.el.querySelector('.bd-state');
      if (el && el.textContent !== t) el.textContent = t;
      // a short summary for screen readers (the dots are a picture)
      const face = this.el.querySelector('.bd-face');
      face.setAttribute('role', 'img');
      face.setAttribute('aria-label', rows.length ? rows.slice(0, 6).map((r) => `${r.dest}, ${Math.max(0, Math.round((r.dueAt - now) / 60000))} minutes`).join('; ') : 'No trains shown');
    }

    // ---- past years
    periodHTML() {
      const m = this.model, y = this.y, era = this.era.id;
      if (!m.length) return '<p class="bd-empty">The network that year gives no way out of here.</p>';
      let h = '';
      m.forEach((ln, li) => {
        h += `<section class="bd-line" style="--c:${ln.color}"><h4>${esc(ln.name)}</h4>`;
        ln.dirs.forEach((d, di) => {
          const id = `${li}.${di}`;
          if (era === 'enamel') {
            h += `<div class="bd-dir"><span class="bd-dlabel">${esc(d.label)}</span>`
              + `<button type="button" class="bd-plate" data-act="turn" data-d="${id}" data-k="0" aria-label="Turn to the next board (${d.dests.length})">`
              + `<small>Next train for</small><b>${esc(d.dests[0].name)}</b></button>`
              + (d.dests.length > 1 ? `<span class="bd-hook">Boards on this hook: ${esc(list(d.dests.map((x) => x.name)))}</span>` : '')
              + '</div>';
          } else if (era === 'lamp') {
            h += `<div class="bd-dir"><span class="bd-dlabel">${esc(d.label)}</span><ul class="bd-lamps">`
              + d.dests.map((x, k) => `<li><button type="button" data-act="lamp" class="${k ? '' : 'is-lit'}" aria-pressed="${!k}">${esc(x.name)}</button></li>`).join('')
              + '</ul></div>';
          } else if (era === 'describer') {
            h += `<div class="bd-dir" data-d="${id}"><span class="bd-dlabel">${esc(d.label)}</span>${this.describer(d, 0)}</div>`;
          } else {
            h += `<div class="bd-dir"><span class="bd-dlabel">${esc(d.label)}${d.next ? ` · next station ${esc(d.next)}` : ''}</span>`
              + `<div class="bd-ledslot" data-d="${esc(JSON.stringify(d.dests.slice(0, 6).map((x) => clean(x.name))))}"></div></div>`;
          }
        });
        h += '</section>';
      });
      if (era === 'led') h += '<div class="bd-foot"></div>';
      return h;
    }
    describer(d, k) {
      const x = d.dests[k], calls = x.loop ? x.calls : x.calls.slice(0, -1);
      const shown = calls.length > 9 ? [...calls.slice(0, 8), `and ${calls.length - 8} more`] : calls;
      return `<div class="bd-desc"><small>${x.loop ? 'Round the circle' : 'Next train to'}</small><b>${esc(x.name)}</b>`
        + `<ol>${shown.map((c, j) => `<li class="${j === shown.length - 1 && calls.length > 9 ? 'is-more' : ''}">${esc(c)}</li>`).join('')}`
        + `${x.loop ? '' : `<li class="is-end">${esc(x.name)}</li>`}</ol></div>`
        + (d.dests.length > 1 ? `<div class="bd-picks">${d.dests.map((o, j) => `<button type="button" data-act="desc" data-k="${j}" aria-pressed="${j === k}">${esc(o.name)}</button>`).join('')}</div>` : '');
    }
    click(b) {
      const act = b.dataset.act;
      if (act === 'turn') {
        const [li, di] = b.dataset.d.split('.').map(Number), d = this.model[li].dirs[di];
        if (d.dests.length < 2) return;
        const k = (+b.dataset.k + 1) % d.dests.length;
        b.dataset.k = k;
        b.classList.remove('is-turn'); void b.offsetWidth; b.classList.add('is-turn');
        setTimeout(() => { b.querySelector('b').textContent = d.dests[k].name; }, 150);
      } else if (act === 'lamp') {
        b.closest('ul').querySelectorAll('button').forEach((x) => { x.classList.toggle('is-lit', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      } else if (act === 'desc') {
        const wrap = b.closest('.bd-dir'), [li, di] = wrap.dataset.d.split('.').map(Number);
        wrap.innerHTML = `<span class="bd-dlabel">${esc(this.model[li].dirs[di].label)}</span>${this.describer(this.model[li].dirs[di], +b.dataset.k)}`;
      }
    }
  }

  // ---------------------------------------------------------------- the sheet: picker, one board, the wall
  function ensureSheet() {
    if (view?.sheet.el.isConnected) return view;
    const sheet = hub.sheet({ id: 'boards', title: 'Departure boards', wide: true, onClose: teardown });
    view = { sheet, mode: 'pick', i: null, boards: [], flip: 0, year: year() };
    sheet.body.addEventListener('click', onClick);
    sheet.body.addEventListener('input', (e) => { if (e.target.matches('.bd-find')) drawResults(e.target.value); });
    sheet.body.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('.bd-find')) sheet.body.querySelector('.bd-results button')?.click();
    });
    return view;
  }
  function teardown() {
    stopTimer();
    abortCtl?.abort();
    busy = false;
    view?.boards.forEach((b) => b.destroy());
    view = null;
    if (audio) { audio.close().catch(() => {}); audio = null; }
    chimeOn = false;
  }
  function clearBoards() { view.boards.forEach((b) => b.destroy()); view.boards = []; }

  function toolbar(extra = '') {
    const n = pins().length;
    return `<div class="bd-bar">${extra}<span class="bd-grow"></span>`
      + `<button type="button" data-act="wall" class="${view.mode === 'wall' ? 'is-on' : ''}" title="Your pinned boards, side by side">Board wall${n ? ` (${n})` : ''}</button>`
      + (view.boards.some((b) => b.kind === 'live') || view.mode !== 'pick' && isToday(year())
        ? `<button type="button" data-act="chime" aria-pressed="${chimeOn}" title="A soft chime when a train is due"><span aria-hidden="true">♪</span><span>${chimeOn ? 'Chime on' : 'Chime'}</span></button>` : '')
      + '</div>';
  }

  /** q: what's typed in the search box; focus: whether to put the cursor there (not on touch, unasked: it raises the keyboard). */
  function showPicker({ q = '', focus = !matchMedia('(pointer: coarse)').matches } = {}) {
    const v = ensureSheet();
    clearBoards(); stopTimer();
    v.sheet.el.classList.remove('bd-is-wall');
    v.mode = 'pick';
    v.sheet.setTitle('Departure boards');
    const y = year(), today = isToday(y);
    const tries = (today ? ['Oxford Circus', 'Bank', "King's Cross St. Pancras", 'Baker Street', 'Canary Wharf']
      : ['Bank', 'Baker Street', 'Aldwych', 'Moorgate', 'Camden Town', 'Earl\'s Court'])
      .map((n) => net.stations.findIndex((s) => s.n === n)).filter((i) => i >= 0 && standing(i, y).lines.length).slice(0, 5);
    const pinned = pins();
    v.sheet.body.innerHTML = toolbar()
      + `<p class="bd-intro">${today ? 'Live departures from TfL for any station today, on a dot-matrix board.' : `The platform indicators of ${y}: where a train could have been heading that year.`}</p>`
      + '<input class="bd-find" type="search" placeholder="Find a station…" aria-label="Find a station" autocomplete="off" spellcheck="false">'
      + '<ul class="bd-results"></ul>'
      + (pinned.length ? `<h4 class="bd-h">On your wall</h4><div class="bd-tries">${pinned.map(chip).join('')}</div>` : '')
      + (tries.length ? `<h4 class="bd-h">Try</h4><div class="bd-tries">${tries.map(chip).join('')}</div>` : '');
    function chip(i) {
      const ls = net.stationLines(net.stations[i], today ? app.YEAR_MAX : y, ALL);
      return `<button type="button" data-act="open" data-i="${i}">${ls.slice(0, 4).map((l) => `<i style="--c:${net.color(l)}"></i>`).join('')}${esc(nameAt(i, today ? app.YEAR_MAX : y))}</button>`;
    }
    const find = v.sheet.body.querySelector('.bd-find');
    if (q) { find.value = q; drawResults(q); }
    if (focus) find.focus();
  }
  function drawResults(q) {
    const ul = view?.sheet.body.querySelector('.bd-results');
    if (!ul) return;
    const y = isToday(year()) ? app.YEAR_MAX : year(), k = q.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!k) { ul.innerHTML = ''; return; }
    const hits = [];
    net.stations.forEach((st, i) => {
      const a = nameAt(i, y), n = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
      const at = Math.min(...[a, st.n].map((s) => { const x = n(s).indexOf(k); return x < 0 ? 99 : x; }));
      if (at < 99) hits.push([at, !standing(i, y).lines.length, a, i]);
    });
    hits.sort((x, z) => x[0] - z[0] || x[1] - z[1] || x[2].localeCompare(z[2]));
    const shown = hits.slice(0, 8);
    // two stations of one name (Liverpool Street's tube, rail and Elizabeth line boards): say which is which
    const which = (a, i) => (shown.some((o) => o[3] !== i && o[2] === a)
      ? net.stationLines(net.stations[i], y, ALL).map((l) => net.lineName(l, y).replace(/ line( \(Overground\))?$/, '')).join(', ') : '');
    ul.innerHTML = shown.map(([, gone, a, i]) => `<li><button type="button" data-act="open" data-i="${i}">`
      + `${net.stationLines(net.stations[i], y, ALL).slice(0, 4).map((l) => `<i style="--c:${net.color(l)}"></i>`).join('')}${esc(a)}`
      + `${gone ? '<small>not open this year</small>' : which(a, i) ? `<small>${esc(which(a, i))}</small>` : ''}</button></li>`).join('') || '<li class="bd-none">No station by that name.</li>';
  }

  function showBoard(i, quiet = false) {
    const v = ensureSheet();
    clearBoards();
    v.sheet.el.classList.remove('bd-is-wall');
    v.mode = 'single'; v.i = i; v.year = year();
    const s = standing(i, v.year);
    v.sheet.setTitle(s.kind === 'live' ? 'Departures' : s.kind === 'period' ? `Platform indicator, ${s.y}` : 'Departure board');
    const pinned = pins().includes(i);
    v.sheet.body.innerHTML = toolbar('<button type="button" data-act="pick" title="Choose another station">‹ Stations</button>'
      + `<button type="button" data-act="pin" aria-pressed="${pinned}" title="${pinned ? 'Take this board off your wall' : 'Pin this board to your wall'}">${pinned ? '★ Pinned' : '☆ Pin'}</button>`)
      + '<div class="bd-one"></div>';
    v.boards = [new Board(i, v.sheet.body.querySelector('.bd-one'))];
    syncTimer();
    if (!quiet) hub.emit('board-viewed', { station: i, live: s.kind === 'live' });
  }

  function showWall(quiet = false) {
    const v = ensureSheet();
    clearBoards();
    v.mode = 'wall'; v.year = year();
    const is = pins();
    v.flip = Math.min(v.flip, Math.max(0, is.length - 1));
    v.sheet.setTitle('Board wall');
    v.sheet.el.classList.add('bd-is-wall');
    v.sheet.body.innerHTML = toolbar('<button type="button" data-act="pick" title="Choose a station">‹ Stations</button>')
      + (is.length ? `<div class="bd-tabs" role="tablist">${is.map((i, k) => `<button type="button" role="tab" data-act="flip" data-k="${k}" aria-selected="${k === v.flip}">${esc(nameAt(i, isToday(v.year) ? app.YEAR_MAX : v.year))}</button>`).join('')}</div>`
        + '<div class="bd-wall"></div>'
        : `<p class="bd-intro">Pin up to ${MAX_PINS} boards to see them side by side: open a station’s board and press ☆ Pin.</p>`);
    const host = v.sheet.body.querySelector('.bd-wall');
    v.boards = is.map((i, k) => {
      const cell = document.createElement('div');
      cell.className = 'bd-cell' + (k === v.flip ? ' is-current' : '');
      cell.innerHTML = `<button type="button" class="bd-unpin" data-act="unpin" data-i="${i}" title="Take this board off the wall" aria-label="Unpin">✕</button>`;
      host.appendChild(cell);
      return new Board(i, cell);
    });
    syncTimer();
    if (!quiet) for (const b of v.boards) hub.emit('board-viewed', { station: b.i, live: b.kind === 'live' });
  }

  function rerender(quiet) {
    if (!view) return;
    if (view.mode === 'single') showBoard(view.i, quiet);
    else if (view.mode === 'wall') showWall(quiet);
    else showPicker();
  }

  function onClick(e) {
    const b = e.target.closest('button[data-act]');
    if (!b || !view) return;
    const act = b.dataset.act;
    if (act === 'open') showBoard(+b.dataset.i);
    else if (act === 'pick') showPicker();
    else if (act === 'wall') showWall(view.mode === 'wall');
    else if (act === 'chime') toggleChime();
    else if (act === 'year') app.setYear(+b.dataset.y);
    else if (act === 'pin') {
      const is = pins(), i = view.i, on = is.includes(i);
      if (!on && is.length >= MAX_PINS) { app.toast(`Your wall holds ${MAX_PINS} boards: unpin one first.`); return; }
      setPins(on ? is.filter((x) => x !== i) : [...is, i]);
      if (!on) app.toast(`Pinned ${nameAt(i, year())} to your board wall.`, 2500);
      showBoard(i);
    } else if (act === 'unpin') {
      setPins(pins().filter((x) => x !== +b.dataset.i));
      showWall();
    } else if (act === 'flip') {
      view.flip = +b.dataset.k;
      view.sheet.body.querySelectorAll('.bd-tabs button').forEach((t, k) => t.setAttribute('aria-selected', String(k === view.flip)));
      view.sheet.body.querySelectorAll('.bd-cell').forEach((c, k) => c.classList.toggle('is-current', k === view.flip));
      tick();
    } else {
      view.boards.find((x) => x.el.contains(b))?.click(b);
    }
  }

  // the year moved: boards follow it (past years are drawn once; nothing ticks for them)
  hub.on('render', ({ state }) => {
    if (!view || state.year === view.year) return;
    const was = isToday(view.year) ? 'today' : view.year;
    view.year = state.year;
    // (the picker redrawn for the new year, keeping what's typed, and not taking the keys from the timeline)
    if (view.mode === 'pick') {
      const find = view.sheet.body.querySelector('.bd-find');
      showPicker({ q: find?.value || '', focus: !!find && document.activeElement === find });
      return;
    }
    if (isToday(state.year) && was === 'today') return;
    rerender(true);
  });

  // the station card: a button for its board
  hub.on('station-card', ({ i, card }) => {
    if (!card || card.querySelector('.bd-cardbtn') || !net.stations[i]) return;
    const s = standing(i, year());
    const p = document.createElement('p');
    p.className = 'search-note bd-cardrow';
    p.innerHTML = `<button type="button" class="bd-cardbtn"><span class="bd-cardico" aria-hidden="true"></span>${s.kind === 'live' ? 'Departures' : 'Platform indicator'}</button>`;
    p.firstChild.title = s.kind === 'live' ? 'Live departures from TfL on a dot-matrix board'
      : s.kind === 'period' ? `How its platform indicator might have read in ${s.y}` : 'Its departure board';
    p.firstChild.addEventListener('click', () => { hub.emit('feature-open', { id: 'boards' }); showBoard(i); });
    card.appendChild(p);
  });

  hub.register({
    id: 'boards', group: 'explore', order: 20, title: 'Departure boards',
    blurb: () => (isToday(year()) ? 'Live departures on a dot-matrix board, and a wall of your favourites' : `The platform indicators of ${year()}: where trains were heading`),
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="12" rx="2" fill="#111"/><g fill="#ffa21a"><circle cx="6" cy="9" r="1"/><circle cx="9" cy="9" r="1"/><circle cx="12" cy="9" r="1"/><circle cx="15" cy="9" r="1"/><circle cx="6" cy="13" r="1"/><circle cx="9" cy="13" r="1"/><circle cx="18" cy="13" r="1"/></g><path d="M8 17v3M16 17v3" stroke="currentColor" stroke-width="1.6"/></svg>',
    open: () => showPicker(),
  });

  // for tests and the curious: __tt.boards.useSamples(true); __tt.boards.open('Oxford Circus')
  const api = {
    open(x) { const i = typeof x === 'number' ? x : net.stations.findIndex((s) => s.n === x); if (i >= 0) showBoard(i); return i; },
    wall: () => showWall(),
    picker: () => showPicker(),
    close: () => view?.sheet.close(),
    useSamples(on = true) { sampleMode = !!on; live.clear(); sampleTurn = 0; if (!on) sampleFiles.clear(); },
    /** Show recorded TfL arrivals rows on the open single board (no requests are made for it). */
    feed(rows, status = '') {
      if (!view || view.mode !== 'single') return false;
      const d = dataFor(view.i);
      Object.assign(d, { rows: normalise(rows, true), at: Date.now(), nextAt: Infinity, statusAt: Infinity, err: null, sample: true, status });
      view.boards[0]?.update(Date.now(), true);
      return true;
    },
    destinations: (i, y) => periodModel(i, y),
    state: () => ({ open: !!view, mode: view?.mode, timer: !!timer, busy, boards: view?.boards.map((b) => ({ i: b.i, kind: b.kind, p: b.p, cols: b.cols })) || [],
      sample: sampleMode, chime: chimeOn, audio: audio?.state || null, chimes }),
  };
  if (window.__tt) window.__tt.boards = api;
}
