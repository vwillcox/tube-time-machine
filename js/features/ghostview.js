// Ghost View: a Street View-style way into the ghost stations.
//
// Drag the little lantern-bearer (the explorer, beside the zoom buttons) and every ghost station and closed
// stretch with films lights up, the way Street View coverage turns blue; drop it on one (or, on a phone, tap
// the explorer and then a glowing place) to open a big viewer of YouTube films of its platforms, tunnels and
// track. The films are listed by hand in data/ghost-videos.json, each checked against YouTube's oEmbed.
//
// Privacy: nothing is asked of YouTube until a film is picked; then it plays from youtube-nocookie.com.
// Smoothness: while Ghost View is closed nothing runs. The glow layer exists only in explorer mode, and
// closing the viewer takes the player (and so the playback) with it.

const DATA = 'data/ghost-videos.json';
const SRC = 'gv-places';
const LAYERS = ['gv-glow', 'gv-ring', 'gv-dot', 'gv-label'];
const KINDS = [['platform', 'Platform'], ['tunnel', 'Tunnels'], ['track', 'Track'], ['surface', 'Above ground'], ['tour', 'Tours'], ['history', 'History']];
const KIND = Object.fromEntries(KINDS);
const GLOW = '#3d9bff';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clock = (s) => {
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
const ytLink = (v) => `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}${v.start ? `&t=${v.start}s` : ''}`;
const embedSrc = (v) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?start=${v.start | 0}&rel=0&modestbranding=1&playsinline=1&autoplay=1`;
const streetView = (p) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.ll[1].toFixed(5)},${p.ll[0].toFixed(5)}`;

// The explorer: our own little figure in a long coat and a brimmed hat, holding up a lantern.
const FIGURE = '<svg class="gv-fig" viewBox="0 0 32 32" aria-hidden="true">'
  + '<circle class="gv-fig-halo" cx="23" cy="19" r="8.5"/><circle class="gv-fig-halo2" cx="23" cy="19" r="5"/>'
  + '<path class="gv-fig-coat" d="M8.4 14.2c0-2 1.6-3.2 4.6-3.2s4.6 1.2 4.6 3.2l1 9.4c.1 1-.6 1.8-1.6 1.8H9c-1 0-1.7-.8-1.6-1.8z"/>'
  + '<path class="gv-fig-arm" d="M16.6 14.4l4.8 2.6"/>'
  + '<path class="gv-fig-legs" d="M11 25.2v4M15 25.2v4"/>'
  + '<circle class="gv-fig-face" cx="13" cy="8.2" r="3.3"/>'
  + '<path class="gv-fig-hat" d="M9.2 7.4c0-2.8 1.7-4.6 3.8-4.6s3.8 1.8 3.8 4.6z"/><path class="gv-fig-brim" d="M7.6 7.5h10.8"/>'
  + '<path class="gv-fig-bail" d="M21.6 15.6c0-1 .7-1.6 1.4-1.6s1.4.6 1.4 1.6"/>'
  + '<rect class="gv-fig-lamp" x="20.8" y="16" width="4.4" height="5.6" rx="1.3"/><path class="gv-fig-cap" d="M20.9 16.2h4.2M20.9 21.4h4.2"/>'
  + '</svg>';

export default function setup(hub) {
  hub.css('css/features/ghostview.css');
  const app = hub.app, net = app.net, map2d = app.map2d, map = map2d.map;
  const $ = (s, r = document) => r.querySelector(s);

  // ------------------------------------------------------------------ the data (fetched once, on first need)
  let loading = null, places = [], byKey = new Map();
  const load = () => loading || (loading = fetch(DATA).then((r) => r.json()).then(build).catch((e) => { loading = null; throw e; }));
  const allGroups = () => new Set(Object.keys(net.lines).map((id) => net.group(id)));

  function build(d) {
    const out = [];
    for (const [key, s] of Object.entries(d.stations || {})) {
      const i = net.stations.findIndex((st) => st.id === key);
      if (i < 0 || !s.videos?.length) continue;
      const st = net.stations[i], ivs = Object.values(st.o).flat();
      const opened = Math.min(...ivs.map((v) => v[0])), closed = Math.max(...ivs.map((v) => v[1] ?? Infinity));
      let line = null;
      try { line = net.stationLastLine(st, closed, allGroups()); } catch {}
      const old = (st.old || []).map(([y, n]) => `${n} until ${y}`).join(', ');
      out.push({ key, i, name: st.n, ll: st.ll, years: `${opened}–${Number.isFinite(closed) ? closed : 'today'}`, old,
        line: line ? net.lineName(line, closed - 1) : '', color: line ? net.color(line) : '#8a909b', story: s.story || '', videos: s.videos });
    }
    for (const p of d.points || []) {
      if (!p.videos?.length) continue;
      out.push({ key: p.id, i: -1, name: p.label, ll: [p.lng, p.lat], years: p.years || '', old: '', point: true,
        line: p.line ? net.lineName(p.line, 1950) : '', color: p.line ? net.color(p.line) : '#8a909b', story: p.story || '', videos: p.videos });
    }
    const order = d.playlist || [];
    const rank = (p) => { const r = order.indexOf(p.key); return r < 0 ? 1e3 : r; };
    places = out.sort((a, b) => rank(a) - rank(b));
    byKey = new Map(places.map((p) => [p.key, p]));
    return places;
  }

  // ------------------------------------------------------------------ the explorer control
  const ctrl = {
    onAdd() {
      const d = document.createElement('div');
      d.className = 'maplibregl-ctrl maplibregl-ctrl-group gv-ctrl';
      d.innerHTML = `<button type="button" class="gv-peg" aria-pressed="false" aria-label="Ghost View: drag the explorer onto a glowing ghost station, or tap it"
        title="Ghost View: drag me onto a glowing ghost station (or tap me)">${FIGURE}</button>`;
      this.el = d;
      return d;
    },
    onRemove() { this.el?.remove(); },
  };
  map.addControl(ctrl, 'bottom-right');
  const peg = $('.gv-peg', ctrl.el);

  let mode = null;            // null | 'drag' | 'tap'
  let press = null;           // the pointer on the explorer: { id, x0, y0, moved }
  let floater = null, hint = null, hot = null;
  // listening from the start, so Esc reaches the explorer before a sheet opened later: one press, one thing closed
  addEventListener('keydown', onKey, true);

  peg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    load().catch(() => {});                               // warm the data while the finger is down
    try { peg.setPointerCapture(e.pointerId); } catch {}
    press = { id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false };
  });
  peg.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (!press.moved) {
      if (Math.hypot(e.clientX - press.x0, e.clientY - press.y0) < 6) return;
      press.moved = true;
      enter('drag');
      floater = document.createElement('div');
      floater.className = 'gv-floater';
      floater.innerHTML = FIGURE;
      document.body.appendChild(floater);
    }
    floater.style.transform = `translate(${e.clientX - 24}px, ${e.clientY - 46}px)`;
    setHot(nearest(toMap(e.clientX, e.clientY), 30));
    floater.classList.toggle('is-hot', !!hot);
  });
  peg.addEventListener('pointerup', (e) => {
    if (!press || e.pointerId !== press.id) return;
    const { moved } = press;
    press = null;
    if (moved) {
      const p = nearest(toMap(e.clientX, e.clientY), 30);
      exit();
      if (p) open(p.key);
      else app.toast('Drop the explorer right onto a glowing ghost station.', 2600);
    } else if (mode === 'tap') exit();
    else enter('tap');
  });
  peg.addEventListener('pointercancel', () => { press = null; exit(); });
  peg.addEventListener('click', (e) => { if (e.detail === 0) (mode ? exit() : enter('tap')); });   // keyboard

  const toMap = (cx, cy) => { const r = map.getContainer().getBoundingClientRect(); return { x: cx - r.left, y: cy - r.top }; };
  function nearest(pt, r) {
    let best = null, bd = r;
    for (const p of places) {
      const q = map.project(p.ll), d = Math.hypot(q.x - pt.x, q.y - pt.y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  function setHot(p) {
    if (p === hot) return;
    if (hot && map.getSource(SRC)) map.setFeatureState({ source: SRC, id: hot.key }, { hot: false });
    hot = p;
    if (hot && map.getSource(SRC)) map.setFeatureState({ source: SRC, id: hot.key }, { hot: true });
  }

  async function enter(kind) {
    if (mode === kind) return;
    if (mode) exit();
    if (app.state.mode !== 'map') app.setMode?.('map');
    mode = kind;
    peg.classList.add('is-on');
    peg.setAttribute('aria-pressed', 'true');
    hint = document.createElement('div');
    hint.className = 'gv-hint';
    hint.setAttribute('role', 'status');
    const touch = matchMedia('(pointer: coarse)').matches;
    hint.innerHTML = `<span class="gv-hint-fig" aria-hidden="true">${FIGURE}</span><span>${kind === 'drag'
      ? 'Drop the explorer on a glowing ghost station'
      : `${touch ? 'Tap' : 'Click'} a glowing ghost station to step inside`}</span><button type="button" class="gv-hint-x">Cancel</button>`;
    $('.gv-hint-x', hint).addEventListener('click', exit);
    $('#app').appendChild(hint);
    let P;
    try { P = await load(); } catch (e) { console.error('[ghostview]', e); exit(); app.toast('Sorry, the ghost films could not be loaded.'); return; }
    if (mode !== kind) return;                             // cancelled while loading
    addGlow(P);
    frame(P);
    if (kind === 'tap') map.on('click', onMapClick);
  }

  function exit() {
    if (!mode && !floater && !hint) return;
    mode = null;
    setHot(null);
    floater?.remove(); floater = null;
    hint?.remove(); hint = null;
    peg.classList.remove('is-on');
    peg.setAttribute('aria-pressed', 'false');
    map.off('click', onMapClick);
    removeGlow();
  }

  function onKey(e) {
    if (e.key !== 'Escape' || !mode || $('.hub-launch:not([hidden])') || e.target.closest?.('dialog')) return;
    e.preventDefault(); e.stopPropagation();
    press = null;
    exit();
  }
  function onMapClick(e) {
    const p = nearest(e.point, matchMedia('(pointer: coarse)').matches ? 36 : 26);
    exit();
    if (p) open(p.key);
  }

  // the glow: our own source and layers, only while the explorer is out
  function addGlow(P) {
    const fc = { type: 'FeatureCollection', features: P.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p.ll },
      properties: { key: p.key, name: p.name, pt: p.point ? 1 : 0 } })) };
    if (!map.getSource(SRC)) map.addSource(SRC, { type: 'geojson', data: fc, promoteId: 'key' });
    map2d.keepSource(SRC);
    const before = ['station-labels'].find((id) => map.getLayer(id));
    const isHot = ['boolean', ['feature-state', 'hot'], false];
    if (!map.getLayer('gv-glow')) {
      map.addLayer({ id: 'gv-glow', type: 'circle', source: SRC, paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, ['case', isHot, 18, 12], 12, ['case', isHot, 32, 22], 16, ['case', isHot, 48, 32]],
        'circle-color': GLOW, 'circle-blur': 0.8, 'circle-opacity': ['case', isHot, 0.9, 0.7],
        'circle-radius-transition': { duration: 150 } } }, before);
      map.addLayer({ id: 'gv-ring', type: 'circle', source: SRC, paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, ['case', isHot, 8, 4.5], 14, ['case', isHot, 11, 7.5]],
        'circle-color': 'rgba(61, 155, 255, 0.28)', 'circle-stroke-color': ['case', ['==', ['get', 'pt'], 1], '#a9d4ff', '#ffffff'],
        'circle-stroke-width': 2 } }, before);
      map.addLayer({ id: 'gv-dot', type: 'circle', source: SRC, paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 1.8, 14, 3], 'circle-color': '#ffffff' } }, before);
    }
    if (!map.getLayer('gv-label')) {
      let font = ['Noto Sans Regular'];
      try { font = map.getLayoutProperty('station-labels', 'text-font') || font; } catch {}
      map.addLayer({ id: 'gv-label', type: 'symbol', source: SRC, minzoom: 11.2,
        layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 12, 'text-offset': [0, 1.35], 'text-anchor': 'top',
          'text-allow-overlap': false, 'text-optional': true },
        paint: { 'text-color': '#0d4f96', 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 1.6 } });
    }
  }
  function removeGlow() {
    for (const id of [...LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SRC)) map.removeSource(SRC);
  }

  // frame the glowing places if none are in view, or the view is too far out to aim at them
  function frame(P) {
    const b = map.getBounds();
    const inView = P.filter((p) => b.contains(p.ll)).length;
    const central = P.filter((p) => Math.abs(p.ll[0] + 0.12) < 0.16 && Math.abs(p.ll[1] - 51.53) < 0.07);
    const crowded = map.getZoom() < 10.6 && central.filter((p) => b.contains(p.ll)).length >= 5;
    if (inView && !crowded) return;
    const xs = central.map((p) => p.ll[0]), ys = central.map((p) => p.ll[1]);
    const phone = innerWidth <= 760, panel = !phone && !$('#app')?.classList.contains('panel-hidden');
    const tl = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tl-h')) || 104;
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], {
      padding: { top: phone ? 120 : 96, bottom: tl + 40, left: phone ? 24 : 48, right: panel ? 380 : phone ? 24 : 72 },
      duration: 800, maxZoom: 13.5,
    });
  }

  hub.on('mode', ({ mode: m }) => { if (m !== 'map') exit(); });
  // another feature picked from Explore: put the explorer away (its hint would sit over that feature's panel)
  hub.on('feature-open', () => exit());

  // ------------------------------------------------------------------ the viewer
  let sheet = null, cur = null;
  const seen = () => new Set(hub.store.get('ghostview-seen', []));

  async function open(key) {
    let P;
    try { P = await load(); } catch { app.toast('Sorry, the ghost films could not be loaded.'); return; }
    const k = P.findIndex((p) => p.key === key);
    if (k < 0) return;
    exit();
    if (!sheet) {
      sheet = hub.sheet({ id: 'ghostview', title: P[k].name, wide: true, onClose: () => { sheet = null; cur = null; } });
      sheet.el.classList.add('gv-sheet');
      sheet.el.querySelector('.hub-sheet-head').insertAdjacentHTML('afterbegin', `<span class="gv-kicker" aria-hidden="true">${FIGURE}</span>`);
      sheet.body.addEventListener('click', onBodyClick);
      sheet.foot.addEventListener('click', onBodyClick);
    }
    show(k);
  }

  function show(k) {
    const p = places[k], s = seen();
    cur = { k, p, filter: 'all', playing: null };
    sheet.setTitle(p.name);
    const counts = {};
    for (const v of p.videos) counts[v.kind] = (counts[v.kind] || 0) + 1;
    const chips = [['all', 'All', p.videos.length], ...KINDS.filter(([id]) => counts[id]).map(([id, n]) => [id, n, counts[id]])];
    const first = p.videos[0];
    sheet.body.innerHTML = `<div class="gv-wrap">
      <div class="gv-main">
        <p class="gv-meta"><span class="gv-years">${esc(p.years)}</span>${p.line ? `<span class="gv-line" style="--c:${esc(p.color)}">${esc(p.line)}</span>` : ''}${p.old ? `<span class="gv-old">${esc(p.old)}</span>` : ''}</p>
        <p class="gv-story">${esc(p.story)}</p>
        <div class="gv-stage">
          <div class="gv-ph">
            <div class="gv-ph-tunnel" aria-hidden="true"></div>
            <div class="gv-ph-txt">
              <b>Pick a film to step inside</b>
              <span>Nothing loads from YouTube until you choose one.</span>
              <button type="button" class="gv-ph-play" data-v="0"><span aria-hidden="true">▶</span> Start with “${esc(first.title.length > 54 ? first.title.slice(0, 52) + '…' : first.title)}”</button>
            </div>
          </div>
        </div>
        <div class="gv-now" hidden></div>
        <div class="gv-tools">
          <a class="gv-btn" href="${streetView(p)}" target="_blank" rel="noopener">Above ground today <small>Street View ↗</small></a>
          <button type="button" class="gv-btn gv-hunt">Pick another on the map</button>
        </div>
        <p class="gv-fine">Videos are hosted on YouTube by their creators.</p>
      </div>
      <div class="gv-side">
        <div class="gv-filters" role="group" aria-label="Show films of">${chips.map(([id, n, c]) =>
          `<button type="button" class="gv-chip" data-f="${id}" aria-pressed="${id === 'all'}">${esc(n)} <small>${c}</small></button>`).join('')}</div>
        <ol class="gv-cards">${p.videos.map((v, j) => `<li class="gv-card${s.has(v.id) ? ' is-seen' : ''}" data-kind="${esc(v.kind)}">
          <button type="button" class="gv-pick" data-v="${j}" aria-pressed="false">
            <span class="gv-kind k-${esc(v.kind)}">${esc(KIND[v.kind] || v.kind)}</span>
            <b class="gv-title">${esc(v.title)}</b>
            <span class="gv-by">${esc(v.channel)}${v.dur ? ` · ${clock(v.dur)}` : ''}${v.start ? ` · from ${clock(v.start)}` : ''}${s.has(v.id) ? ' · <i>watched</i>' : ''}</span>
            <span class="gv-note">${esc(v.note)}</span>
          </button>
          <a class="gv-yt" href="${ytLink(v)}" target="_blank" rel="noopener" title="Watch on YouTube (new tab)" aria-label="Watch “${esc(v.title)}” on YouTube">YouTube ↗</a>
        </li>`).join('')}</ol>
      </div>
    </div>`;
    const n = places.length, prev = places[(k - 1 + n) % n], next = places[(k + 1) % n];
    sheet.foot.hidden = false;
    sheet.foot.innerHTML = `<nav class="gv-nav" aria-label="Ghost Hunter's playlist">
      <button type="button" class="gv-step" data-step="-1" title="Previous: ${esc(prev.name)}"><span aria-hidden="true">‹</span> <span class="gv-step-n">${esc(prev.name)}</span></button>
      <span class="gv-pos">Ghost Hunter’s playlist <b>${k + 1} of ${n}</b></span>
      <button type="button" class="gv-step" data-step="1" title="Next: ${esc(next.name)}"><span class="gv-step-n">${esc(next.name)}</span> <span aria-hidden="true">›</span></button>
    </nav>`;
    sheet.body.scrollTop = 0;
  }

  function onBodyClick(e) {
    if (!cur) return;
    const t = e.target;
    const pick = t.closest('.gv-pick, .gv-ph-play');
    if (pick) return play(+pick.dataset.v);
    const chip = t.closest('.gv-chip');
    if (chip) {
      cur.filter = chip.dataset.f;
      sheet.body.querySelectorAll('.gv-chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
      sheet.body.querySelectorAll('.gv-card').forEach((c) => { c.hidden = cur.filter !== 'all' && c.dataset.kind !== cur.filter; });
      return;
    }
    const step = t.closest('.gv-step');
    if (step) { const n = places.length; return show((cur.k + +step.dataset.step + n) % n); }
    if (t.closest('.gv-hunt')) { sheet?.close(); enter('tap'); }
  }

  function play(j) {
    const v = cur?.p.videos[j];
    if (!v) return;
    cur.playing = j;
    const stage = $('.gv-stage', sheet.body);
    if (v.link) {                                          // link-only: embedding is off for this one
      stage.innerHTML = `<div class="gv-ph"><div class="gv-ph-tunnel" aria-hidden="true"></div><div class="gv-ph-txt"><b>This film only plays on YouTube</b>
        <a class="gv-ph-play" href="${ytLink(v)}" target="_blank" rel="noopener">Watch on YouTube ↗</a></div></div>`;
    } else {
      const f = document.createElement('iframe');
      f.className = 'gv-frame';
      f.src = embedSrc(v);
      f.title = v.title;
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      f.allowFullscreen = true;
      f.referrerPolicy = 'strict-origin-when-cross-origin';
      stage.replaceChildren(f);
    }
    const now = $('.gv-now', sheet.body);
    now.hidden = false;
    now.innerHTML = `<span class="gv-kind k-${esc(v.kind)}">${esc(KIND[v.kind] || v.kind)}</span><span class="gv-now-t"><b>${esc(v.title)}</b>
      <small>by ${esc(v.channel)}</small></span><a class="gv-btn gv-yt-big" href="${ytLink(v)}" target="_blank" rel="noopener">Watch on YouTube ↗</a>`;
    sheet.body.querySelectorAll('.gv-pick').forEach((b) => {
      const on = +b.dataset.v === j;
      b.setAttribute('aria-pressed', String(on));
      b.closest('.gv-card').classList.toggle('is-on', on);
    });
    const s = seen();
    if (!s.has(v.id)) { s.add(v.id); hub.store.set('ghostview-seen', [...s]); }
    hub.emit('ghost-video', { station: cur.p.key, name: cur.p.name, id: v.id, kind: v.kind });
    if (innerWidth <= 760) stage.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // the Map archive puts every sheet away (hidden, not closed): a film must not play on, unseen
  hub.on('mode', ({ mode: m }) => {
    const f = m === 'archive' && sheet && $('.gv-frame', sheet.body);
    if (!f) return;
    const ph = document.createElement('div');
    ph.className = 'gv-ph';
    ph.innerHTML = `<div class="gv-ph-tunnel" aria-hidden="true"></div><div class="gv-ph-txt"><b>Film stopped</b>
      <button type="button" class="gv-ph-play" data-v="${cur.playing}"><span aria-hidden="true">▶</span> Play it again</button></div>`;
    f.replaceWith(ph);
  });

  // ------------------------------------------------------------------ the station card and the launcher
  function cardButton(i, card) {
    const p = byKey.get(net.stations[i]?.id);
    if (!p || card.querySelector('.gv-watch')) return;
    const wrap = document.createElement('p');
    wrap.className = 'search-note gv-acts';
    wrap.innerHTML = `<button type="button" class="gv-watch"><span aria-hidden="true">▶</span> Watch (${p.videos.length})</button>`;
    wrap.firstChild.title = `Films of ${p.name}'s platforms, tunnels and track`;
    wrap.firstChild.addEventListener('click', () => open(p.key));
    card.appendChild(wrap);
  }
  hub.on('station-card', ({ i, card }) => {
    const st = net.stations[i];
    if (!st || !card) return;
    if (Object.values(st.o).flat().some((v) => v[1] === null)) return;      // still open: not a ghost
    if (loading && places.length) return cardButton(i, card);
    load().then(() => { if (!card.hidden && card.textContent.includes(st.n)) cardButton(i, card); }).catch(() => {});
  });

  hub.register({
    id: 'ghostview', group: 'explore', order: 15, title: 'Ghost View',
    blurb: 'Step inside the ghost stations: films of their platforms, tunnels and track',
    icon: FIGURE,
    open: async () => {
      try { await load(); } catch { app.toast('Sorry, the ghost films could not be loaded.'); return; }
      const s = seen();
      const next = places.find((p) => !p.videos.every((v) => s.has(v.id))) || places[0];
      if (next) open(next.key);
      app.toast('Tip: drag the little explorer by the zoom buttons onto any glowing ghost station.', 4200);
    },
  });

  // a handle for tests and other features
  window.__tt && (window.__tt.ghostview = { open, enter, exit, load, get places() { return places; }, get mode() { return mode; } });
}
