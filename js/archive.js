// Map archive: blend or swipe between any two historic maps, or let the
// timeline pick them for you.
//
// Each map gets its own layer (created when first needed, removed once it has
// faded out), so changing maps is always a smooth cross-fade. While the full
// scan loads, a blurred thumbnail with a shimmer stands in for it.
//
// t is "how much B": 0 shows only A, 1 shows only B. In swipe mode A is on the
// left and B on the right, with the handle at (1 - t) of the width.

import { EXTERNAL_MAPS } from './about.js';
import { hub } from './hub.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const thumbOf = (m) => `maps/thumbs/${m.id}.jpg`;
const K_MAX = 8;   // deepest zoom
const FIT = 0.96;  // share of the view a fitted map fills

export class Archive {
  constructor(maps, opts = {}) {
    this.maps = (maps || []).filter((m) => m && m.file).sort((a, b) => a.year - b.year);
    // Several maps can share a year. Give each its own slot so the timeline
    // passes through all of them, e.g. three 1908 maps sit at 1908, 1909, 1910.
    this.at = new Map();
    for (const m of this.maps) {
      const same = this.maps.filter((n) => n.year === m.year);
      const next = this.maps.find((n) => n.year > m.year);
      const step = Math.min(1, (next ? next.year - m.year : same.length) / same.length);
      this.at.set(m.id, m.year + same.indexOf(m) * step);
    }
    this.opts = opts;
    this.mode = 'fade';
    this.t = 0;
    this.follow = true;
    this.view = { k: 1, x: 0, y: 0 };
    this.a = this.maps[0] || null;
    this.b = this.maps[1] || this.a;
    this.layers = new Map(); // id -> { el, frame, w, h, timer }
    this._year = null;
    this._pin = null;        // a map picked from the filmstrip or the keyboard
    this._pre = new Set();
  }

  bindUI() {
    const opts = this.maps.map((m) => `<option value="${esc(m.id)}">${m.year} · ${esc(m.title)}</option>`).join('');
    $('#sel-a').innerHTML = opts; $('#sel-b').innerHTML = opts;
    const pick = () => this.compare(this.byId($('#sel-a').value), this.byId($('#sel-b').value));
    $('#sel-a').addEventListener('change', pick);
    $('#sel-b').addEventListener('change', pick);
    $('#opt-arch-follow').addEventListener('change', (e) => this.setFollow(e.target.checked));
    $('#arch-refollow').addEventListener('click', () => this.setFollow(true));
    // Moving the blend keeps following: the next timeline step simply takes over again.
    $('#rng-ab').addEventListener('input', (e) => { this._sliding(); this.t = e.target.value / 100; this.apply(); });
    $$('#arch-mode button, #arch-mode-mini button').forEach((b) => b.addEventListener('click', () => this.setMode(b.dataset.am)));
    $$('.arch-tools button').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.zoom === 'fit') this.fit();
      else this.zoomAt(this.view.k * (b.dataset.zoom === 'in' ? 1.6 : 1 / 1.6), 0, 0, true);
    }));
    const last = this.maps[this.maps.length - 1];
    $('#arch-note').innerHTML = `<button class="arch-note-x" aria-label="Close">✕</button>
      <h3>The archive stops in ${last ? last.year : 'the 1940s'}</h3>
      <p>Harry Beck's 1933 diagram and every Tube map since are still in copyright, so they can't be shown here. You can see them at their owners' sites:</p>
      <ul>${EXTERNAL_MAPS.slice(0, 3).map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title)}</a></li>`).join('')}</ul>`;
    $('#arch-note .arch-note-x').addEventListener('click', () => { this._noteClosed = true; this._noteOpen = false; this.apply(); });
    $('#arch-empty').hidden = this.maps.length > 0;
    this._buildStrip();
    this._interact();
  }

  byId(id) { return this.maps.find((m) => m.id === id); }

  // Called when the archive view opens.
  show(year) {
    if (this.follow) this.followYear(year, true);
    else { this._year = year; this.set(this.a, this.b); }
    this.layout();
    this._hint();
  }

  // Called on every render. Only does work when the year has moved (or when forced).
  followYear(year, force) {
    const moved = year !== this._year;
    this._year = year;
    if (!this.follow || !this.maps.length || (!moved && !force)) { if (moved) this.apply(); return; }
    if (this._pin && this._pin.year !== year) this._pin = null;
    const L = this.maps, at = (m) => this.at.get(m.id);
    let i = 0;
    if (this._pin) i = L.indexOf(this._pin);
    else L.forEach((m, j) => { if (at(m) <= year) i = j; });
    const a = L[i], b = L[i + 1] || a;
    this.t = this._pin || b === a ? 0 : clamp((year - at(a)) / (at(b) - at(a) || 1), 0, 1);
    this.set(a, b);
  }

  setFollow(on) {
    this.follow = on;
    $('#opt-arch-follow').checked = on;
    if (on && this._year != null) this.followYear(this._year, true);
    else this.apply();
  }

  setMode(mode) {
    this.mode = mode === 'swipe' ? 'swipe' : 'fade';
    $$('#arch-mode button, #arch-mode-mini button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.am === this.mode));
    // A swipe parked at either end shows a single map and looks broken, so start it in the middle.
    if (this.mode === 'swipe' && this.b !== this.a && (this.t < 0.04 || this.t > 0.96)) this.t = 0.5;
    this.apply();
  }

  // Pick A and B by hand (the selects, or shift-click in the filmstrip).
  compare(a, b) {
    if (!a) return;
    this.follow = false; this._pin = null;
    $('#opt-arch-follow').checked = false;
    if (a !== this.a || b !== this.b) this.t = 0.5;
    this.set(a, b);
  }

  // Jump to one map: moves the timeline to its year and keeps following.
  goTo(m) {
    if (!m) return;
    this.follow = true; this._pin = m; this._noteOpen = false;
    $('#opt-arch-follow').checked = true;
    this.opts.onYear?.(m.year);
    this.followYear(m.year, true);
  }

  // Step to the next (+1) or previous (-1) map.
  step(dir) {
    const L = this.maps;
    if (!L.length || !this.a) return;
    const between = this.b !== this.a && this.t > 0 && this.t < 1;
    let m;
    if (between) m = dir > 0 ? this.b : this.a;
    else m = L[clamp(L.indexOf(this.t >= 1 ? this.b : this.a) + dir, 0, L.length - 1)];
    // Before the first map "back" has nowhere to go, and after the last one "next" doesn't either.
    if (m === this.a && !between && this._year != null && (dir > 0 ? this._year > m.year : this._year < m.year)) return;
    this.goTo(m);
  }

  set(a, b) {
    if (!a) return;
    b = b || a;
    const pair = a.id + '|' + b.id, changed = pair !== this._pair;
    if (changed) { this._pair = pair; this._snap = true; }
    this.a = a; this.b = b;
    // once per new pair, not on every year the timeline steps through while the pair stays the same
    if (changed) hub.emit('archive-map', { id: a.id, year: a.year, compare: b !== a ? b.id : null });
    $('#sel-a').value = a.id; $('#sel-b').value = b.id;
    this._layer(a);
    if (b !== a) this._layer(b);
    this._preload();
    this.apply();
    this.layout();
  }

  apply() {
    const { a, b } = this;
    const view = $('#arch-view');
    if (!a) return;
    const solo = b === a;
    const t = solo ? 0 : this.t;
    const swipe = this.mode === 'swipe' && !solo;
    $('#rng-ab').value = Math.round(t * 100);
    $('#out-ab').textContent = Math.round(t * 100) + '%';
    view.classList.toggle('swipe', swipe);
    if (this._snap) {
      // A new pair: jump the swipe line instead of sweeping it back across the map.
      view.classList.add('snap');
      requestAnimationFrame(() => requestAnimationFrame(() => view.classList.remove('snap')));
      this._snap = false;
    }

    for (const [id, L] of this.layers) {
      const role = id === a.id ? 'a' : id === b.id ? 'b' : 'old';
      L.el.dataset.role = role;
      if (role === 'old') { L.el.style.opacity = 0; this._retire(id); continue; }
      if (L.timer) { clearTimeout(L.timer); L.timer = 0; }
      // Cross-fade: B fades in on top while A fades out, so edges of
      // differently shaped maps don't linger.
      L.el.style.opacity = swipe ? 1 : role === 'a' ? Math.min(1, 2 * (1 - t)) : t;
      L.el.style.clipPath = role === 'b' && swipe ? `inset(0 0 0 ${(1 - t) * 100}%)` : '';
    }

    const handle = $('#arch-handle');
    handle.hidden = !swipe;
    if (swipe) {
      const W = view.clientWidth, x = (1 - t) * W;
      handle.style.left = (1 - t) * 100 + '%';
      // Keep the knob on screen when the line sits at an edge.
      $('#arch-knob').style.transform = `translateX(${clamp(x, 24, W - 24) - x}px)`;
      $('#arch-htag-a').textContent = a.year;
      $('#arch-htag-b').textContent = b.year;
    }

    // Cards dim only when their map is barely showing.
    this._card($('#arch-cap-a'), a, solo ? '' : 'A', swipe ? 1 : 2 * (1 - t));
    this._card($('#arch-cap-b'), solo ? null : b, 'B', swipe ? 1 : 2 * t);

    // Past the last map there is nothing new to show: say so, and point to where the later maps live.
    const last = this.maps[this.maps.length - 1];
    const after = this.follow && last && this._year > last.year;
    if (!after) this._noteClosed = false;
    $('#arch-note').hidden = !((after && !this._noteClosed) || this._noteOpen);
    $('#arch-refollow').hidden = this.follow;
    this._stripMark(after);
  }

  _card(el, m, tag, w) {
    el.style.setProperty('--w', clamp(w, 0, 1).toFixed(2));
    if (!m) { el.innerHTML = ''; el.dataset.id = ''; return; }
    const key = m.id + tag;
    if (el.dataset.id === key) return;
    el.dataset.id = key;
    el.innerHTML = `${tag ? `<span class="arch-tag">${tag}</span>` : ''}<span class="arch-year">${m.year}</span>
      <span class="arch-meta"><b title="${esc(m.title)}">${esc(m.title)}</b>
      <small title="${esc(m.credit)} · ${esc(m.license)}">${esc(m.credit)} · <i>${esc(m.license)}</i>${m.source ? ` · <a href="${esc(m.source)}" target="_blank" rel="noopener">source</a>` : ''}</small></span>`;
  }

  // Size every layer to fit the view, then apply zoom and pan. Width and height
  // are set directly (not a CSS scale) so zoomed-in scans stay sharp.
  layout() {
    const v = $('#arch-view');
    const W = v.clientWidth, H = v.clientHeight;
    if (!W || !H) return;
    const { k, x, y } = this.view;
    for (const L of this.layers.values()) {
      if (!L.w) continue;
      const s = Math.min(W / L.w, H / L.h) * FIT;
      const w = L.w * s * k, h = L.h * s * k;
      L.frame.style.width = w + 'px';
      L.frame.style.height = h + 'px';
      L.frame.style.transform = `translate(${W / 2 - w / 2 + x}px, ${H / 2 - h / 2 + y}px)`;
    }
    $$('.arch-tools button').forEach((b) => {
      b.disabled = b.dataset.zoom === 'in' ? k >= K_MAX : k <= 1 && !x && !y;
    });
    if (this.mode === 'swipe') this.apply();
  }

  // Zoom to k1 about a point given relative to the view's centre.
  zoomAt(k1, cx = 0, cy = 0, glide = false) {
    const k0 = this.view.k;
    k1 = clamp(k1, 1, K_MAX);
    this.view.x = cx - ((cx - this.view.x) * k1) / k0;
    this.view.y = cy - ((cy - this.view.y) * k1) / k0;
    this.view.k = k1;
    if (k1 === 1) { this.view.x = 0; this.view.y = 0; }
    this._clampPan();
    this._glide(glide);
    this.layout();
  }

  fit() {
    this.view = { k: 1, x: 0, y: 0 };
    this._glide(true);
    this.layout();
  }

  // Don't let a map be dragged out of sight: its centre stays inside the view.
  _clampPan() {
    const v = $('#arch-view'), W = v.clientWidth, H = v.clientHeight;
    let mw = 0, mh = 0;
    for (const m of [this.a, this.b]) {
      const L = m && this.layers.get(m.id);
      if (!L?.w) continue;
      const s = Math.min(W / L.w, H / L.h) * FIT;
      mw = Math.max(mw, L.w * s); mh = Math.max(mh, L.h * s);
    }
    const k = this.view.k;
    const lx = Math.max(mw * k, W) / 2, ly = Math.max(mh * k, H) / 2;
    this.view.x = clamp(this.view.x, -lx, lx);
    this.view.y = clamp(this.view.y, -ly, ly);
  }

  _glide(on) {
    const v = $('#arch-view');
    clearTimeout(this._glideT);
    v.classList.toggle('glide', !!on);
    if (on) this._glideT = setTimeout(() => v.classList.remove('glide'), 320);
  }

  _sliding() {
    const v = $('#arch-view');
    v.classList.add('sliding');
    clearTimeout(this._slideT);
    this._slideT = setTimeout(() => v.classList.remove('sliding'), 200);
  }

  // One layer per map, created on demand.
  _layer(m) {
    let L = this.layers.get(m.id);
    if (L) return L;
    const el = document.createElement('div');
    el.className = 'arch-layer';
    el.dataset.role = 'old';
    el.style.opacity = 0;
    el.innerHTML = `<div class="arch-frame loading"><img class="lo" alt="" draggable="false"><img class="hi" alt="${esc(m.year + ': ' + m.title)}" draggable="false" decoding="async"></div>`;
    const frame = el.firstElementChild;
    const lo = frame.querySelector('.lo'), hi = frame.querySelector('.hi');
    L = { el, frame, w: 0, h: 0, timer: 0 };
    lo.onload = () => { if (!L.w) { L.w = lo.naturalWidth; L.h = lo.naturalHeight; this.layout(); } };
    lo.onerror = () => lo.remove();
    hi.onload = () => {
      const done = () => { L.w = hi.naturalWidth; L.h = hi.naturalHeight; frame.classList.remove('loading'); this.layout(); };
      (hi.decode ? hi.decode() : Promise.resolve()).then(done, done);
    };
    hi.onerror = () => { frame.classList.remove('loading'); frame.classList.add('failed'); if (!L.w) { L.w = 4; L.h = 3; this.layout(); } };
    lo.src = thumbOf(m);
    hi.src = m.file;
    $('#arch-layers').append(el);
    this.layers.set(m.id, L);
    void el.offsetWidth; // so it fades in from 0
    return L;
  }

  // Drop a layer once it has faded out, unless it comes back into use first.
  _retire(id) {
    const L = this.layers.get(id);
    if (!L || L.timer) return;
    L.timer = setTimeout(() => {
      if (L.el.dataset.role !== 'old') return;
      L.el.remove();
      this.layers.delete(id);
    }, 900);
  }

  // Warm the cache with the maps either side, so stepping and playing feel instant.
  _preload() {
    const L = this.maps, i = L.indexOf(this.a), j = L.indexOf(this.b);
    for (const m of [L[j + 1], L[i - 1]]) {
      if (!m || this._pre.has(m.id)) continue;
      this._pre.add(m.id);
      const img = new Image();
      img.decoding = 'async';
      img.src = m.file;
    }
  }

  // ---------------------------------------------------------------- filmstrip
  _buildStrip() {
    const strip = $('#arch-strip');
    const last = this.maps[this.maps.length - 1];
    strip.innerHTML = this.maps.map((m) =>
      `<button class="arch-thumb" data-id="${esc(m.id)}" title="${m.year} · ${esc(m.title)}"><img src="${thumbOf(m)}" alt="" draggable="false" loading="lazy"><span>${m.year}</span><i></i></button>`).join('') +
      (last ? `<button class="arch-thumb arch-thumb-end" data-end title="Why the archive stops in ${last.year}"><span><b>${last.year + 1}–</b>still in copyright</span></button>` : '');
    strip.querySelectorAll('.arch-thumb img').forEach((img) => img.addEventListener('error', () => {
      // No thumbnail yet (a newly added map): fall back to the full scan.
      const m = this.byId(img.closest('.arch-thumb').dataset.id);
      if (m && !img.dataset.fallback) { img.dataset.fallback = 1; img.src = m.file; }
    }));
    strip.addEventListener('click', (e) => {
      const btn = e.target.closest('.arch-thumb');
      if (!btn) return;
      if (btn.dataset.end !== undefined) {
        const open = $('#arch-note').hidden;
        this._noteOpen = open; this._noteClosed = !open;
        this.apply();
        return;
      }
      const m = this.byId(btn.dataset.id);
      if (e.shiftKey && this.a && m !== this.a) this.compare(this.a, m);
      else this.goTo(m);
    });
    // Let a mouse wheel scroll the strip sideways.
    strip.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      strip.scrollLeft += e.deltaY;
    }, { passive: false });
  }

  _stripMark(atEnd) {
    const strip = $('#arch-strip');
    const solo = this.b === this.a;
    const lead = solo || this.t < 0.5 ? this.a : this.b;
    let focus = null;
    strip.querySelectorAll('.arch-thumb').forEach((btn) => {
      const id = btn.dataset.id;
      const isA = !!this.a && id === this.a.id, isB = !solo && !!this.b && id === this.b.id;
      btn.classList.toggle('is-a', isA);
      btn.classList.toggle('is-b', isB);
      const tag = btn.querySelector('i');
      if (tag) tag.textContent = isA && !solo ? 'A' : isB ? 'B' : '';
      const lit = btn.dataset.end !== undefined ? atEnd : id === lead?.id;
      if (lit) btn.setAttribute('aria-current', 'true'); else btn.removeAttribute('aria-current');
      btn.classList.toggle('is-end', btn.dataset.end !== undefined && atEnd);
      if (lit) focus = btn;
    });
    if (focus && focus !== this._stripFocus) {
      this._stripFocus = focus;
      const left = focus.offsetLeft - (strip.clientWidth - focus.offsetWidth) / 2;
      strip.scrollTo({ left, behavior: this._stripSeen ? 'smooth' : 'auto' });
      this._stripSeen = true;
    }
  }

  // A one-off reminder of the gestures, the first time the archive opens.
  _hint() {
    if (this._hinted) return;
    this._hinted = true;
    const h = $('#arch-hint');
    const touch = matchMedia('(pointer: coarse)').matches;
    h.textContent = touch ? 'Pinch to zoom · drag to pan · double-tap to fit' : 'Scroll to zoom · drag to pan · double-click to fit · ← → step through the maps';
    h.hidden = false;
    setTimeout(() => h.classList.add('gone'), 4500);
    setTimeout(() => (h.hidden = true), 5200);
  }

  _interact() {
    const v = $('#arch-view');
    const ui = (e) => e.target.closest('button, a, .arch-note');
    const rel = (x, y, r) => [x - r.left - r.width / 2, y - r.top - r.height / 2];
    const pts = new Map();
    let drag = null, pinch = null;

    v.addEventListener('wheel', (e) => {
      if (ui(e)) return;
      e.preventDefault();
      const r = v.getBoundingClientRect();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      this.zoomAt(this.view.k * Math.exp(-dy * 0.0015), ...rel(e.clientX, e.clientY, r));
    }, { passive: false });

    const nearHandle = (e, r) => this.mode === 'swipe' && this.b !== this.a &&
      Math.abs(e.clientX - (r.left + (1 - this.t) * r.width)) < (e.pointerType === 'touch' ? 30 : 22);
    const slide = (e, r) => { this.t = clamp(1 - (e.clientX - r.left) / r.width, 0, 1); this.apply(); };

    v.addEventListener('pointerdown', (e) => {
      if (ui(e) || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const r = v.getBoundingClientRect();
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      v.setPointerCapture(e.pointerId);
      if (pts.size === 2) {
        // Two fingers: pinch to zoom about the midpoint, and pan with it.
        const [p, q] = [...pts.values()];
        pinch = { d: Math.hypot(p[0] - q[0], p[1] - q[1]) || 1, k: this.view.k, x: this.view.x, y: this.view.y,
          c: rel((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, r), r };
        drag = null;
        v.classList.remove('sliding');
        return;
      }
      const handle = nearHandle(e, r);
      drag = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y, handle, r };
      v.classList.add(handle ? 'sliding' : 'panning');
      if (handle) slide(e, r);
    });

    v.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) {
        if (e.pointerType === 'mouse') v.classList.toggle('near', nearHandle(e, v.getBoundingClientRect()));
        return;
      }
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && pts.size >= 2) {
        const [p, q] = [...pts.values()];
        const k1 = clamp(pinch.k * Math.hypot(p[0] - q[0], p[1] - q[1]) / pinch.d, 1, K_MAX);
        const c = rel((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, pinch.r);
        this.view.k = k1;
        this.view.x = pinch.c[0] - ((pinch.c[0] - pinch.x) * k1) / pinch.k + (c[0] - pinch.c[0]);
        this.view.y = pinch.c[1] - ((pinch.c[1] - pinch.y) * k1) / pinch.k + (c[1] - pinch.c[1]);
        this._clampPan();
        this.layout();
        return;
      }
      if (!drag) return;
      if (drag.handle) return slide(e, drag.r);
      this.view.x = drag.vx + e.clientX - drag.x;
      this.view.y = drag.vy + e.clientY - drag.y;
      this._clampPan();
      this.layout();
    });

    const end = (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (!pts.size) { drag = null; v.classList.remove('sliding', 'panning'); }
    };
    v.addEventListener('pointerup', end);
    v.addEventListener('pointercancel', end);
    v.addEventListener('dblclick', (e) => { if (!ui(e)) this.fit(); });

    // Re-fit whenever the view changes size: window resize, panel shown or hidden.
    if (window.ResizeObserver) new ResizeObserver(() => this.layout()).observe(v);
    else window.addEventListener('resize', () => this.layout());

    // Keys, while the archive is open. ← → step through the maps (Shift+← → still
    // steps a year), + and − zoom, 0 fits. Runs before the app's own arrow keys.
    window.addEventListener('keydown', (e) => {
      if ($('#archive').hidden || e.altKey || e.ctrlKey || e.metaKey) return;
      const tgt = e.target;
      if (tgt !== document.body && !tgt.closest?.('#archive')) return;
      if (tgt.closest?.('input, select, textarea')) return;
      const k = e.key;
      if ((k === 'ArrowRight' || k === 'ArrowLeft') && !e.shiftKey) {
        e.preventDefault(); e.stopPropagation();
        this.step(k === 'ArrowRight' ? 1 : -1);
      } else if (k === '+' || k === '=') this.zoomAt(this.view.k * 1.6, 0, 0, true);
      else if (k === '-' || k === '_') this.zoomAt(this.view.k / 1.6, 0, 0, true);
      else if (k === '0') this.fit();
    }, true);
  }
}
