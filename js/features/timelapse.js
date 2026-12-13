// Make a time-lapse: a short video of the Underground growing, year by year, over the view on the map, to save and
// share. Everything on it comes from the app's data: the map, the year, its stations and km (hub.app.net, as the
// timeline counts them), the timeline's headline for the year (net.events) and the credits (as postcard.js builds them).
//
// How a video is made. Behind a screen, the 2D map is drawn at the video's size (800 × 450 CSS px at 1.6×, so 1280 ×
// 720, and its labels still read on a phone), framed to hold the whole view the user had. Each year is set with the
// app's own setYear; once the map has drawn it ('idle', in the task that drew it: the map keeps no drawing buffer) the
// picture is copied and kept as a JPEG. The recording plays those pictures back at a steady 30 fps on a 2D canvas,
// with the year, the counts, the headline and the credits drawn over them, into a MediaRecorder on the canvas's
// captureStream. The two run side by side: the recording starts once the pictures are far enough ahead to stay
// ahead, and if a year is still being drawn when it's due (or the page is hidden), the recorder pauses until it's
// in, so the pace of the video never wavers. Afterwards the year, view, mode, play, the old-map setting and the
// layers kept out of the video are put back as they were.
//
// Nothing runs while the sheet is closed. While it's open: one keydown listener. While recording: the pictures, the
// recorder and a visibility and a resize listener, all released when it ends; the video's URL when the sheet closes.
//
// Emits 'timelapse-made' { from, to, seconds, format, via, type } when a video is saved or shared
// (format: 'landscape' or 'portrait'; via: 'save' or 'share'; type: 'mp4' or 'webm').

const ID = 'timelapse';
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/>'
  + '<path d="M2.5 8.6h19M2.5 15.4h19M6.5 5v3.6M10.8 5v3.6M15.1 5v3.6M19.2 5v3.6M6.5 15.4V19M10.8 15.4V19M15.1 15.4V19M19.2 15.4V19" stroke="currentColor" stroke-width="1.1" fill="none"/>'
  + '<path d="M10.4 10.3v3.4l3-1.7z" fill="currentColor"/></svg>';

const SHAPES = { landscape: { w: 1280, h: 720, name: 'Landscape' }, portrait: { w: 720, h: 1280, name: 'Portrait' } };
const LENGTHS = [10, 20, 30];
const FPS = 30;
const RATIO = 1.6;          // the map's pixel ratio while it draws a video
const MIMES = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.4d0028', 'video/mp4;codecs=avc1.42e01f', 'video/mp4;codecs=avc1', 'video/mp4',
  'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
// kept out of the video: live trains, a found station's ring, a slice, a ghost's highlight (and the proposals: source 'future')
const HIDE = /^(live-|search-|slice-|ghost-junction-hl$)/;
const RIGHT = 'Tube Time Machine · not affiliated with TfL';

const DISPLAY = '"Fraunces", Georgia, "Times New Roman", serif';
const SANS = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
// the app's own colours (css/app.css), for the light and the dark base maps
const THEMES = {
  light: { panel: 'rgba(255, 252, 245, 0.93)', ink: '#1b1d22', ink2: '#4a4e57', ink3: '#7b808a', rule: 'rgba(27, 29, 34, 0.14)', accent: '#c8102e' },
  dark: { panel: 'rgba(26, 28, 34, 0.93)', ink: '#eef0f4', ink2: '#b9bec8', ink3: '#8a909b', rule: 'rgba(255, 255, 255, 0.16)', accent: '#ff4d5e' },
};

let hub = null;
let S = null;          // the open sheet; null when closed
let fontsP = null;
const CANCEL = { cancelled: true };

const $ = (s, r = document) => r.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (n) => Math.round(n).toLocaleString('en-GB');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const blank = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

// ============================================================================ setup
export default function setup(h) {
  hub = h;
  hub.css('css/features/timelapse.css');
  hub.register({ id: ID, group: 'you', order: 32, title: 'Make a time-lapse', icon: ICON,
    blurb: 'A short video of the network growing over your view, to save and share', open: () => open() });
  const api = {
    open: () => open(),
    close: () => S?.sheet.close(),
    /** Change the choices: { from, to, secs, shape: 'landscape'|'portrait', old: bool }. */
    set: (o) => { if (S && !S.run) { Object.assign(S.opts, o); tidy(); drawSetup(); } return S ? { ...S.opts } : null; },
    /** Make a video with the choices on show; resolves once it's done or cancelled. */
    record: () => record(),
    cancel: () => cancel(),
    state: () => state(),
    mime: () => pickMime(),
    /** The video's bytes, from byte `at`, `n` of them, as base64 (for tests: the same file Save writes). */
    chunk: async (at = 0, n = 1 << 20) => {
      const b = S?.result?.blob;
      if (!b) return null;
      const buf = new Uint8Array(await b.slice(at, at + n).arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return btoa(s);
    },
    save: () => save(),
  };
  if (window.__tt) window.__tt.timelapse = api;
}

function state() {
  if (!S) return { open: false, supported: supported() };
  const r = S.run, res = S.result;
  return {
    open: true, supported: supported(), phase: r ? 'run' : res ? 'done' : 'setup', opts: { ...S.opts },
    run: r ? { step: r.step, captured: r.frames?.length || 0, frames: r.N || 0, t: r.t || 0, stalls: r.stalls || 0, recording: !!r.rec, avgMs: Math.round(r.avg || 0), skipped: r.skipped || 0, drawMs: +(r.drawMs || 0).toFixed(1) } : null,
    result: res ? { size: res.blob.size, type: res.type, ext: res.ext, secs: res.o.secs, ms: res.ms, w: res.w, h: res.h, share: !$('.tl-share', S.sheet.foot).hidden } : null,
    message: $('.tl-msg', S.sheet.body)?.textContent || '',
  };
}

// ============================================================================ what this browser can do
function pickMime() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  return MIMES.find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || '';
}
const supported = () => typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined'
  && typeof HTMLCanvasElement.prototype.captureStream === 'function' && !!pickMime();
/** The old maps can follow the year (the panel's "Match the timeline year"), and there are some. */
const oldMaps = () => !!$('#opt-overlay-follow') && ($('#sel-overlay')?.options.length || 0) > 1;

// ============================================================================ the sheet
async function open() {
  const a = hub.app;
  if (a.state.mode === 'archive') await a.setMode('map');   // sheets aren't shown over the archive
  S?.sheet.close();
  // before the sheet's own: Esc cancels a recording (and leaves the sheet up), and nothing else hears keys meanwhile
  const onKey = (e) => keys(e);
  addEventListener('keydown', onKey, true);
  const sheet = hub.sheet({ id: ID, title: 'Make a time-lapse', onClose: closed });
  const p = hub.store.get('timelapse', {});
  S = {
    sheet, onKey, run: null, result: null,
    opts: {
      from: a.YEAR_MIN, to: a.YEAR_MAX, secs: LENGTHS.includes(p.secs) ? p.secs : 20,
      shape: innerHeight > innerWidth ? 'portrait' : 'landscape',
      old: oldMaps() && !!$('#opt-overlay-follow').checked,
    },
  };
  const ok = supported();
  sheet.body.innerHTML = `
    <div class="tl-setup">
      <p class="tl-lede">A video of the Underground growing, year by year, over the map as you have it now. Move or zoom the map first to choose the area.</p>
      <div class="tl-field"><span class="tl-lab" id="tl-l-years">Years</span>
        <div class="tl-years" role="group" aria-labelledby="tl-l-years">
          <input type="number" class="tl-in tl-from" inputmode="numeric" step="1" min="${a.YEAR_MIN}" max="${a.YEAR_MAX - 1}" aria-label="From year">
          <span aria-hidden="true">to</span>
          <input type="number" class="tl-in tl-to" inputmode="numeric" step="1" min="${a.YEAR_MIN + 1}" max="${a.YEAR_MAX}" aria-label="To year">
          <button type="button" class="tl-link tl-all">All years</button>
        </div></div>
      <div class="tl-field"><span class="tl-lab" id="tl-l-len">Length</span>
        <div class="tl-seg" role="group" aria-labelledby="tl-l-len">${LENGTHS.map((s) => `<button type="button" class="tl-opt" data-secs="${s}" aria-pressed="false" aria-label="${s} seconds">${s} s</button>`).join('')}</div></div>
      <div class="tl-field"><span class="tl-lab" id="tl-l-shape">Shape</span>
        <div class="tl-seg" role="group" aria-labelledby="tl-l-shape">${Object.entries(SHAPES).map(([k, v]) => `<button type="button" class="tl-opt" data-shape="${k}" aria-pressed="false" aria-label="${v.name}, ${v.w} by ${v.h}">`
          + `<i class="tl-shape is-${k}" aria-hidden="true"></i>${v.name}</button>`).join('')}</div></div>
      <label class="tgl tl-old"${oldMaps() ? '' : ' hidden'}><span class="tgl-txt">Old maps<small>Lay the old map for each year over it, where there is one</small></span><input type="checkbox" role="switch" class="tl-oldin" aria-label="Old maps"></label>
      <p class="tl-note"></p>
    </div>
    <div class="tl-run" hidden>
      <progress class="tl-bar" max="1" value="0" aria-label="Making the video"></progress>
      <p class="tl-step" aria-live="polite"></p>
      <p class="tl-small">The map is busy making your video: it comes back just as it was. Esc or Cancel stops it.</p>
    </div>
    <div class="tl-done" hidden>
      <video class="tl-video" controls playsinline muted loop preload="metadata" aria-label="Your time-lapse"></video>
      <p class="tl-meta"></p>
    </div>
    <p class="tl-msg" role="status"></p>`;
  sheet.foot.hidden = false;
  sheet.foot.innerHTML = `<div class="tl-acts">
      <button type="button" class="tl-btn tl-primary tl-rec"><span class="tl-dot" aria-hidden="true"></span>Record</button>
      <button type="button" class="tl-btn tl-cancel" hidden>Cancel</button>
      <button type="button" class="tl-btn tl-primary tl-save" hidden>Save video</button>
      <button type="button" class="tl-btn tl-share" hidden>Share</button>
      <button type="button" class="tl-btn tl-again" hidden>Make another</button>
    </div>`;
  sheet.el.addEventListener('click', onClick);
  sheet.body.addEventListener('change', onChange);
  if (!ok) {
    $('.tl-rec', sheet.foot).hidden = true;
    $('.tl-setup', sheet.body).hidden = true;
    message('Sorry, this browser can\'t record video from a web page. A recent Chrome, Edge, Firefox or Safari can.');
    return;
  }
  drawSetup();
}

function closed() {
  const s = S;
  if (!s) return;
  removeEventListener('keydown', s.onKey, true);
  if (s.run) cancel(s.run);
  dropResult(s);
  S = null;
}

function onClick(e) {
  const b = e.target.closest('button');
  if (!b || !S) return;
  if (b.dataset.secs) { S.opts.secs = +b.dataset.secs; hub.store.set('timelapse', { secs: S.opts.secs }); drawSetup(); }
  else if (b.dataset.shape) { S.opts.shape = b.dataset.shape; drawSetup(); }
  else if (b.classList.contains('tl-all')) { S.opts.from = hub.app.YEAR_MIN; S.opts.to = hub.app.YEAR_MAX; drawSetup(); }
  else if (b.classList.contains('tl-rec')) record();
  else if (b.classList.contains('tl-cancel')) cancel();
  else if (b.classList.contains('tl-save')) save();
  else if (b.classList.contains('tl-share')) share();
  else if (b.classList.contains('tl-again')) { dropResult(S); phase('setup'); drawSetup(); $('.tl-rec', S.sheet.foot).focus(); }
}

function onChange(e) {
  if (!S || S.run) return;
  const t = e.target;
  if (t.classList.contains('tl-from')) { S.opts.from = Math.round(+t.value || S.opts.from); if (S.opts.from >= S.opts.to) S.opts.to = S.opts.from + 1; }
  else if (t.classList.contains('tl-to')) { S.opts.to = Math.round(+t.value || S.opts.to); if (S.opts.to <= S.opts.from) S.opts.from = S.opts.to - 1; }
  else if (t.classList.contains('tl-oldin')) S.opts.old = t.checked;
  tidy();
  drawSetup();
}

/** Keep the choices in range: from < to, inside the app's years, a length and a shape we have. */
function tidy() {
  const a = hub.app, o = S.opts;
  o.from = clamp(Math.round(+o.from || a.YEAR_MIN), a.YEAR_MIN, a.YEAR_MAX - 1);
  o.to = clamp(Math.round(+o.to || a.YEAR_MAX), o.from + 1, a.YEAR_MAX);
  if (!LENGTHS.includes(+o.secs)) o.secs = 20;
  o.secs = +o.secs;
  if (!SHAPES[o.shape]) o.shape = 'landscape';
  o.old = !!o.old && oldMaps();
}

function drawSetup() {
  if (!S) return;
  const o = S.opts, b = S.sheet.body;
  const from = $('.tl-from', b), to = $('.tl-to', b);
  if (document.activeElement !== from || +from.value !== o.from) from.value = o.from;
  if (document.activeElement !== to || +to.value !== o.to) to.value = o.to;
  b.querySelectorAll('[data-secs]').forEach((x) => x.setAttribute('aria-pressed', +x.dataset.secs === o.secs));
  b.querySelectorAll('[data-shape]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.shape === o.shape));
  $('.tl-oldin', b).checked = o.old;
  const n = o.to - o.from + 1, sh = SHAPES[o.shape];
  const in3d = hub.app.state.mode === 'depth' ? ' It records the 2D map, then brings the 3D view back.' : '';
  $('.tl-note', b).textContent = `${fmt(n)} years in ${o.secs} seconds, ${sh.w} × ${sh.h}. It's made as it plays, so it takes about as long as the video, and a few seconds more to draw the map.${in3d}`;
}

function phase(p) {
  if (!S) return;
  const b = S.sheet.body, f = S.sheet.foot;
  const ok = supported();
  $('.tl-setup', b).hidden = p !== 'setup' || !ok;
  $('.tl-run', b).hidden = p !== 'run';
  $('.tl-done', b).hidden = p !== 'done';
  $('.tl-rec', f).hidden = p !== 'setup' || !ok;
  $('.tl-cancel', f).hidden = p !== 'run';
  for (const c of ['.tl-save', '.tl-again']) $(c, f).hidden = p !== 'done';
  $('.tl-share', f).hidden = p !== 'done' || !S.result?.canShare;
  if (p !== 'done') message('');
}

function message(t) { if (S) $('.tl-msg', S.sheet.body).textContent = t; }

function progress(run) {
  if (S?.run !== run) return;
  const b = S.sheet.body, N = run.N || 1;
  $('.tl-bar', b).value = run.step === 'map' ? 0 : 0.5 * ((run.frames?.length || 0) / N) + 0.5 * Math.min(1, (run.t || 0) / run.o.secs);
  let t;
  if (run.step === 'map') t = 'Getting the map ready…';
  else if (!run.rec) t = `Drawing the years… ${run.frames.at(-1)?.y ?? ''}`;
  else t = `Recording… ${Math.min(run.o.secs, Math.floor(run.t))} of ${run.o.secs} seconds`;
  const el = $('.tl-step', b);
  if (el.textContent !== t) el.textContent = t;
}

function keys(e) {
  const run = S?.run;
  if (!run) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancel(run); return; }
  // the timeline's keys (space plays, arrows step the years) and the map's would spoil the recording
  const mine = e.target.closest?.('.hub-sheet') === S.sheet.el;
  if (mine && (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ')) return;
  e.stopImmediatePropagation();
  if (e.key !== 'Tab') e.preventDefault();
}

// ============================================================================ recording
async function record() {
  if (!S || S.run || !supported()) return false;
  tidy();
  dropResult(S);
  const run = { o: { ...S.opts }, step: 'map', frames: [], N: 0, t: 0, stalls: 0, cancelled: false, mime: pickMime(), offs: [], t0: performance.now() };
  run.stop = new Promise((_, rej) => { run.reject = rej; });
  run.stop.catch(() => {});
  S.run = run;
  const sheetEl = S.sheet.el;
  sheetEl.dataset.busy = 'recording';   // the passport holds its pop-ups until this goes (js/features/passport.js busy())
  phase('run');
  progress(run);
  $('.tl-cancel', S.sheet.foot).focus();
  let result = null;
  try {
    await Promise.race([fonts(), run.stop]);
    await Promise.race([prepare(run), run.stop]);
    result = await Promise.race([make(run), run.stop]);
    result.ms = Math.round(performance.now() - run.t0);
  } catch (e) {
    if (e !== CANCEL) {
      console.error('[timelapse]', e);
      if (S?.run === run) hub.app.toast('Sorry, the video could not be made.', 4000);
    }
  } finally {
    run.cancelled = true;
    delete document.documentElement.dataset.ttSweep;
    try { await restore(run); } catch (e) { console.error('[timelapse] restore:', e); }
    release(run);
    delete sheetEl.dataset.busy;
    if (S?.run === run) {
      S.run = null;
      if (result) showResult(result);
      else { phase('setup'); drawSetup(); $('.tl-rec', S.sheet.foot)?.focus(); }
    }
  }
  return !!result;
}

function cancel(run = S?.run) {
  if (!run || run.cancelled) return;
  run.cancelled = true;
  run.reject(CANCEL);
  run.poke?.();
}

/** The app as it was, then the map at the video's size and framing, out of sight behind a screen. */
async function prepare(run) {
  const a = hub.app, m = a.map2d.map, el = m.getContainer();
  const play = $('#btn-play');
  run.saved = {
    year: a.state.year, mode: a.state.mode, playing: !!play?.classList.contains('playing'),
    follow: $('#opt-overlay-follow')?.checked, sel: $('#sel-overlay')?.value ?? '',
  };
  a.stopPlay();
  if (a.state.mode !== 'map') { await a.setMode('map'); await nextFrames(2); }
  if (run.cancelled) throw CANCEL;
  shield(run, true);
  const s = run.saved, { w, h } = SHAPES[run.o.shape];
  s.view = { center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() };
  s.css = el.style.cssText; s.minZoom = m.getMinZoom(); s.ratio = m.getPixelRatio();
  const W0 = el.clientWidth || innerWidth, H0 = el.clientHeight || innerHeight;
  const cw = w / RATIO, ch = h / RATIO;
  el.style.cssText = `position:absolute;left:0;top:0;right:auto;bottom:auto;width:${cw}px;height:${ch}px;z-index:0`;
  m.setPixelRatio(RATIO);
  m.resize();
  m.setMinZoom(0);
  // the whole of the view the user had, in the video's shape
  m.jumpTo({ center: s.view.center, zoom: s.view.zoom + Math.log2(Math.min(cw / W0, ch / H0)), bearing: s.view.bearing, pitch: s.view.pitch });
  s.vis = [];
  for (const l of m.getStyle().layers) {
    if (!HIDE.test(l.id) && l.source !== 'future') continue;
    s.vis.push([l.id, m.getLayoutProperty(l.id, 'visibility')]);
    m.setLayoutProperty(l.id, 'visibility', 'none');
  }
  setOld(run.o.old);
  run.prepared = true;
}

/** Old maps on (each year's, as the panel's "Match the timeline year" does) or off (none at all). */
function setOld(on) {
  const f = $('#opt-overlay-follow'), sel = $('#sel-overlay');
  if (!f || !sel) return;
  if (on) { f.checked = true; f.dispatchEvent(new Event('change')); }
  else if (f.checked || sel.value) { sel.value = ''; sel.dispatchEvent(new Event('change')); }
}

async function restore(run) {
  const s = run.saved;
  if (!s) return;
  run.saved = null;
  const a = hub.app, m = a.map2d.map, el = m.getContainer();
  try {
    if (s.vis) for (const [id, v] of s.vis) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', v || 'visible');
    if (s.css !== undefined) {
      el.style.cssText = s.css;
      m.setPixelRatio(s.ratio === devicePixelRatio ? null : s.ratio);
      m.resize();
      m.setMinZoom(s.minZoom);
      m.jumpTo(s.view);
    }
    a.setYear(s.year);
    // the old-map setting, as it was (after the year, so following picks that year's map)
    const f = $('#opt-overlay-follow'), sel = $('#sel-overlay');
    if (f && sel && run.prepared) {
      if (s.follow) { f.checked = true; f.dispatchEvent(new Event('change')); }
      else if (f.checked || sel.value !== s.sel) { sel.value = s.sel; sel.dispatchEvent(new Event('change')); }
    }
    if (s.mode !== a.state.mode) await a.setMode(s.mode);
    if (s.playing && !$('#btn-play')?.classList.contains('playing')) $('#btn-play')?.click();
  } finally {
    shield(run, false);
  }
}

/** A screen over the app while the map is busy (the map is off at the video's size behind it), showing the video
 *  as it's made; everything but the sheet is inert meanwhile. */
function shield(run, on) {
  const app = $('#app');
  if (on) {
    if (run.shield || !S) return;
    const sh = run.shield = document.createElement('div');
    sh.className = 'tl-shield';
    sh.setAttribute('aria-hidden', 'true');
    sh.innerHTML = '<div class="tl-screen"><div class="tl-wait"><span></span></div></div>';
    S.sheet.el.before(sh);
    run.inert = [...app.children].filter((c) => c !== S.sheet.el && c !== sh && !c.inert);
    run.inert.forEach((c) => { c.inert = true; });
    const fit = () => {
      if (!S) return;
      const r = S.sheet.el.getBoundingClientRect(), phone = innerWidth <= 760;
      sh.style.setProperty('--tl-pl', phone ? '12px' : `${Math.round(r.right + 20)}px`);
      sh.style.setProperty('--tl-pb', phone ? `${Math.round(innerHeight - r.top + 12)}px` : '20px');
    };
    fit();
    requestAnimationFrame(fit);
    addEventListener('resize', fit);
    run.offs.push(() => removeEventListener('resize', fit));
  } else {
    run.shield?.remove();
    run.shield = null;
    run.inert?.forEach((c) => { c.inert = false; });
    run.inert = null;
  }
}

/** Draw the years and record them. Resolves with the video. */
async function make(run) {
  const a = hub.app, m = a.map2d.map, net = a.net, o = run.o;
  const { w: W, h: H } = SHAPES[o.shape];
  const years = [];
  for (let y = o.from; y <= o.to; y++) years.push(y);
  const N = run.N = years.length;
  // the pace: a moment on the first year, then a steady step a year, then a longer look at the last
  const L = o.secs, H0 = Math.min(0.8, L * 0.05), H1 = Math.min(2, L * 0.1);
  const slot = (L - H0 - H1) / Math.max(1, N - 1);
  const at = (i) => (i <= 0 ? 0 : H0 + i * slot);
  const fade = Math.min(0.15, slot * 0.7);
  const indexAt = (t) => (t < H0 + slot ? 0 : Math.min(N - 1, Math.floor((t - H0) / slot)));

  const work = run.work = blank(W, H), out = run.out = blank(W, H);
  const wx = work.getContext('2d', { alpha: false }), x = out.getContext('2d', { alpha: false });
  run.look = look(o, W, H, years, net);
  run.shield?.querySelector('.tl-screen').replaceChildren(out);
  out.className = 'tl-live';

  // ---- the pictures, one a year (in their own loop: the recording starts once they're far enough ahead)
  const frames = run.frames;
  let wake = null, capErr = null;
  const poke = run.poke = () => { const w = wake; wake = null; w?.(); };
  const groups = a.state.groups;
  (async () => {
    let first = true;
    for (const y of years) {
      if (document.hidden) await shown();   // a hidden page draws no frames: wait to be seen again
      if (run.cancelled) return;
      const t0 = performance.now();
      // recording the years isn't visiting them: the passport skips them while <html data-tt-sweep> is set
      document.documentElement.dataset.ttSweep = '';   // (cleared in record(), before the view is put back)
      a.setYear(y);
      await rendered(y);
      if (run.cancelled) return;
      await mapShot(m, (src) => wx.drawImage(src, 0, 0, W, H), first ? 15000 : 4000, first);
      if (run.cancelled) return;
      const f = { y, ns: net.countStations(y, groups), km: net.lengthKm(y, groups), ev: net.eventFor(y), credits: credits() };
      if (!run.rec) { x.drawImage(work, 0, 0); hud(x, run, f); }   // a look at it while the recording waits
      f.blob = await new Promise((r) => work.toBlob(r, 'image/jpeg', 0.9));
      if (!f.blob) throw new Error('a picture of the map could not be kept');
      if (run.cancelled) return;
      frames.push(f);
      if (first) run.step = 'years';
      // how long a year takes to draw (the first one loads the map, so it doesn't count)
      if (!first) { const ms = performance.now() - t0; run.avg = run.avg ? run.avg * 0.85 + ms * 0.15 : ms; run.slowest = Math.max(run.slowest || 0, ms); }
      first = false;
      progress(run);
      poke();
    }
  })().catch((e) => { capErr = e; poke(); });

  // ---- wait until the pictures will stay ahead of the recording; all of them, if drawing a year takes most of the
  // time a year is on screen (a slow device: drawing and recording at once would cost the video frames)
  const ahead = () => {
    const c = frames.length;
    if (c === N) return true;
    if (c < 6 || run.avg > slot * 800) return false;
    const per = (run.avg || 1000) / 1000 * 1.4;
    return at(c) >= per + 0.3 && at(N - 1) >= (N - c) * per + 0.6;
  };
  while (!ahead()) {
    if (capErr) throw capErr;
    if (run.cancelled) throw CANCEL;
    await new Promise((r) => { wake = r; });
  }

  // ---- the recording
  const bmps = run.bmps = new Map(), ahead2 = clamp(Math.ceil(0.25 / slot), 3, 8);
  const bitmap = (k) => {
    if (k < 0 || k >= frames.length) return null;
    let e = bmps.get(k);
    if (!e) {
      e = { bmp: null };
      e.p = createImageBitmap(frames[k].blob).then((b) => { if (run.cancelled || bmps.get(k) !== e) b.close(); else e.bmp = b; }).catch((err) => { capErr = err; });
      bmps.set(k, e);
    }
    return e.bmp;
  };
  await (bitmap(0), bmps.get(0).p);
  if (capErr) throw capErr;
  if (run.cancelled) throw CANCEL;

  // frames are handed over one by one as they're drawn (where the browser can), so none is dropped or doubled
  let stream = out.captureStream(0), track = stream.getVideoTracks()[0];
  if (typeof track?.requestFrame !== 'function') { track?.stop(); stream = out.captureStream(FPS); track = null; }
  run.stream = stream;
  const rec = run.rec = new MediaRecorder(stream, { mimeType: run.mime, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const stopped = new Promise((r) => { rec.onstop = r; });
  compose(x, run, frames, bmps, 0, 1);
  rec.start(1000);
  track?.requestFrame();

  const result = await new Promise((resolve, reject) => {
    const why = new Set();   // reasons the recorder is paused: 'wait' (a year not in yet), 'hidden' (the page isn't shown)
    let t0 = performance.now(), held = 0, heldAt = 0, lastFi = -1, ended = 0;
    const pause = (r) => { if (!why.size) { heldAt = performance.now(); try { rec.pause(); } catch {} } why.add(r); };
    const resume = (r) => {
      if (!why.delete(r) || why.size) return;
      held += performance.now() - heldAt;
      try { rec.resume(); } catch {}
    };
    const vis = () => (document.hidden ? pause('hidden') : (resume('hidden'), (run.raf ||= requestAnimationFrame(tick))));
    document.addEventListener('visibilitychange', vis);
    run.offs.push(() => document.removeEventListener('visibilitychange', vis));
    const tick = (now) => {
      run.raf = 0;
      if (run.cancelled) return reject(CANCEL);
      if (capErr) return reject(capErr);
      if (why.has('hidden')) return;
      const t = why.size ? (heldAt - t0 - held) / 1000 : (now - t0 - held) / 1000;
      const k = indexAt(Math.min(t, L)), alpha = k > 0 ? clamp((t - at(k)) / fade, 0, 1) : 1;
      // what this moment needs: its year's picture, and the last year's while they cross-fade
      const need = alpha < 1 ? [k - 1, k] : [k];
      const ready = need.every((i) => i < frames.length && bitmap(i));
      for (let i = k + 1; i <= k + ahead2; i++) bitmap(i);   // decode the next quarter second's or so ahead
      for (const [i, e] of bmps) if (i < k - 1) { e.bmp?.close(); bmps.delete(i); }
      if (!ready) {
        if (!why.has('wait')) { pause('wait'); run.stalls++; }
        run.raf = requestAnimationFrame(tick);
        return;
      }
      if (why.has('wait')) { resume('wait'); run.raf = requestAnimationFrame(tick); return; }   // carry on from here next frame
      run.t = t;
      const fi = Math.floor(t * FPS);
      if (fi !== lastFi) {
        const c0 = performance.now();
        if (lastFi >= 0 && fi > lastFi + 1) run.skipped = (run.skipped || 0) + fi - lastFi - 1;
        lastFi = fi;
        compose(x, run, frames, bmps, k, alpha);
        track?.requestFrame();
        run.drawMs = Math.max(run.drawMs || 0, performance.now() - c0);
      }
      if (fi % 6 === 0) progress(run);
      if (t >= L) {
        // the last picture has been on for a frame or two: that's the end
        if (!ended) ended = now;
        else if (now - ended > 120) {
          run.t = L; progress(run);
          try { rec.requestData(); } catch {}
          try { rec.stop(); } catch {}
          return stopped.then(() => resolve(true));
        }
      }
      run.raf = requestAnimationFrame(tick);
    };
    t0 = performance.now();
    run.raf = requestAnimationFrame(tick);
  });
  if (!result || run.cancelled) throw CANCEL;
  const type = (run.mime || rec.mimeType || 'video/webm').split(';')[0];
  const blob = new Blob(chunks, { type });
  if (!blob.size) throw new Error('the recording came out empty');
  return { blob, type, ext: type.includes('mp4') ? 'mp4' : 'webm', o, w: W, h: H, ms: 0 };
}

const shown = () => new Promise((r) => {
  const f = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', f); r(); } };
  document.addEventListener('visibilitychange', f);
});
const nextFrames = (n = 1) => new Promise((r) => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

/** Resolves once the app has drawn year y (main.js's render, in its animation frame), or after a while regardless. */
function rendered(y) {
  return new Promise((resolve) => {
    let t = 0;
    const off = hub.on('render', ({ state }) => { if (state?.year === y) { off(); clearTimeout(t); resolve(); } });
    t = setTimeout(() => { off(); resolve(); }, 4000);
  });
}

/** Copy the map's picture with draw(canvas) in the task that drew it, in the first frame it draws with everything
 *  for the year in (data, tiles and old map loaded; with settle, also its labels placed and faded in: its 'idle').
 *  Not waiting for new labels to finish fading in (300 ms) makes drawing the years many times quicker: they fade in
 *  over the next few years' pictures instead. If the map never gets there, the next frame drawn after maxMs. */
function mapShot(m, draw, maxMs, settle = false) {
  return new Promise((resolve, reject) => {
    let done = false, t1 = 0, t2 = 0;
    const take = () => {
      if (done) return;
      done = true; clearTimeout(t1); clearTimeout(t2);
      m.off('idle', take); m.off('render', loaded); m.off('render', take);
      try { draw(m.getCanvas()); resolve(); } catch (e) { reject(e); }
    };
    const loaded = () => { if (m.loaded()) take(); };
    m.once('idle', take);
    if (!settle) m.on('render', loaded);
    t1 = setTimeout(() => { m.on('render', loaded); m.triggerRepaint(); }, maxMs * 0.4);
    t2 = setTimeout(() => { m.off('render', loaded); m.once('render', take); m.triggerRepaint(); }, maxMs);
    m.triggerRepaint();
  });
}

function release(run) {
  cancelAnimationFrame(run.raf || 0);
  run.offs.forEach((f) => { try { f(); } catch {} });
  run.offs = [];
  try { if (run.rec && run.rec.state !== 'inactive') run.rec.stop(); } catch {}
  run.stream?.getTracks().forEach((t) => t.stop());
  run.rec = null; run.stream = null;
  run.frames = [];
  run.bmps?.forEach((e) => e.bmp?.close());
  run.bmps?.clear();
  for (const c of [run.work, run.out]) if (c) { c.remove(); c.width = c.height = 1; }
  run.work = run.out = null;
  shield(run, false);
}

// ============================================================================ the picture
function fonts() {
  if (!document.fonts?.load) return Promise.resolve();
  // the faces the app already loads (Fraunces and Inter)
  fontsP ||= Promise.race([Promise.all(['800 120px Fraunces', '600 24px Inter', '500 14px Inter', '700 24px Inter'].map((f) => document.fonts.load(f).catch(() => {}))), sleep(2500)]);
  return fontsP;
}

/** The layout and colours for a run: the panel with the year, the caption over the bottom, the credits strip. */
function look(o, W, H, years, net) {
  const portrait = H > W, th = THEMES[hub.app.map2d.baseStyle === 'dark' ? 'dark' : 'light'];
  const pad = portrait ? 32 : 28;
  const L = {
    th, portrait, W, H, pad,
    yearFont: `800 ${portrait ? 132 : 112}px ${DISPLAY}`, statFont: `600 ${portrait ? 27 : 24}px ${SANS}`,
    capFont: `500 ${portrait ? 25 : 22}px ${SANS}`, capBold: `700 ${portrait ? 25 : 22}px ${SANS}`, capLh: portrait ? 34 : 30,
    capW: portrait ? W - 2 * pad : Math.min(880, W - 2 * pad), capLines: portrait ? 4 : 2,
    footLines: portrait ? 3 : 2, footLh: 18, from: years[0], to: years.at(-1),
    ticks: net.events.map((e) => e[0]).filter((y) => y >= years[0] && y <= years.at(-1)),
    cache: new Map(),
  };
  L.footH = L.footLines * L.footLh + 16;
  const m = blank(1, 1).getContext('2d');
  m.font = L.yearFont; if ('letterSpacing' in m) m.letterSpacing = '-2px';
  const yw = Math.max(...['1888', '2000', String(L.to)].map((s) => m.measureText(s).width));
  m.font = L.statFont; if ('letterSpacing' in m) m.letterSpacing = '0px';
  const sw = m.measureText('888 stations · ~888 km').width;
  L.panelW = Math.ceil(Math.max(yw, sw) + 2 * 26);
  return L;
}

/** One frame of the video: year k's picture (cross-fading from the year before) and what's drawn over it. */
function compose(x, run, frames, bmps, k, alpha) {
  const L = run.look, cur = bmps.get(k)?.bmp, prev = alpha < 1 ? bmps.get(k - 1)?.bmp : null;
  x.globalAlpha = 1;
  if (prev) { x.drawImage(prev, 0, 0, L.W, L.H); x.globalAlpha = alpha; }
  if (cur) x.drawImage(cur, 0, 0, L.W, L.H);
  x.globalAlpha = 1;
  hud(x, run, frames[k]);
}

function hud(x, run, f) {
  const L = run.look, th = L.th, p = L.pad;
  x.save();
  x.textBaseline = 'alphabetic';
  if ('letterSpacing' in x) x.letterSpacing = '0px';
  // ---- the panel: the year, its stations and km, and where it is between the first year and the last
  const pw = L.panelW, ph = L.portrait ? 246 : 216;
  rrect(x, p, p, pw, ph, 18);
  x.fillStyle = th.panel; x.fill();
  x.lineWidth = 1; x.strokeStyle = th.rule; x.stroke();
  const ix = p + 26;
  x.fillStyle = th.ink; x.font = L.yearFont; x.textAlign = 'left';
  if ('letterSpacing' in x) x.letterSpacing = '-2px';
  const yb = p + (L.portrait ? 132 : 112);
  x.fillText(String(f.y), ix - 3, yb);
  if ('letterSpacing' in x) x.letterSpacing = '0px';
  x.font = L.statFont; x.fillStyle = th.ink2;
  const st = `${fmt(f.ns)} ${f.ns === 1 ? 'station' : 'stations'} · ~${fmt(Math.round(f.km / 5) * 5)} km`;
  x.fillText(st, ix, yb + (L.portrait ? 46 : 42), pw - 52);
  // the timeline: a track from the first year to the last, the headlines' years as ticks
  const bw = pw - 52, by = p + ph - 30, span = Math.max(1, L.to - L.from);
  x.fillStyle = th.rule; rrect(x, ix, by, bw, 6, 3); x.fill();
  x.fillStyle = th.ink3;
  for (const ty of L.ticks) x.fillRect(Math.round(ix + ((ty - L.from) / span) * bw), by - 4, 1.5, 4);
  const fx = ((f.y - L.from) / span) * bw;
  x.fillStyle = th.accent; rrect(x, ix, by, Math.max(6, fx), 6, 3); x.fill();
  x.beginPath(); x.arc(ix + fx, by + 3, 7, 0, Math.PI * 2); x.fill();
  x.font = `600 13px ${SANS}`; x.fillStyle = th.ink3;
  x.textAlign = 'left'; x.fillText(String(L.from), ix, by + 24);
  x.textAlign = 'right'; x.fillText(String(L.to), ix + bw, by + 24);
  // ---- the headline: the latest of the timeline's notes up to this year, with its own year
  if (f.ev) caption(x, L, f);
  // ---- the credits, on every frame
  foot(x, L, f.credits);
  x.restore();
}

function caption(x, L, f) {
  const [ey, text] = f.ev, key = `c|${ey}`;
  let c = L.cache.get(key);
  if (!c) {
    const pre = String(ey);
    x.font = L.capBold;
    const preW = x.measureText(pre + '  ').width;
    x.font = L.capFont;
    const inner = L.capW - 36;
    const lines = wrap(x, text, inner, preW);
    if (lines.length > L.capLines) {
      lines.length = L.capLines;
      let last = lines[L.capLines - 1];
      while (last && x.measureText(last + '…').width > inner) last = last.replace(/\s*\S+$/, '');
      lines[L.capLines - 1] = last + '…';
    }
    const wMax = Math.max(...lines.map((s, i) => x.measureText(s).width + (i ? 0 : preW)));
    c = { pre, preW, lines, w: Math.min(L.capW, Math.ceil(wMax + 36)), h: lines.length * L.capLh + 22 };
    L.cache.set(key, c);
  }
  const p = L.pad, bx = p, by = L.H - L.footH - 16 - c.h;
  x.globalAlpha = ey === f.y ? 1 : 0.86;
  rrect(x, bx, by, c.w, c.h, 14);
  x.fillStyle = 'rgba(16, 18, 22, 0.82)'; x.fill();
  x.textAlign = 'left';
  const base = by + 11 + L.capLh * 0.72;
  x.font = L.capBold; x.fillStyle = '#ff6b78';
  x.fillText(c.pre, bx + 18, base);
  x.font = L.capFont; x.fillStyle = '#ffffff';
  c.lines.forEach((s, i) => x.fillText(s, bx + 18 + (i ? 0 : c.preW), base + i * L.capLh));
  x.globalAlpha = 1;
}

/** The credits strip: the base map's, the lines', the old map's (when one is on show) and ours. */
function foot(x, L, credits) {
  const key = `f|${credits}`;
  let c = L.cache.get(key);
  if (!c) {
    const avail = L.W - 32;
    for (let fs = 14; fs >= 9; fs--) {
      x.font = `500 ${fs}px ${SANS}`;
      const lines = wrap(x, credits, avail);
      const rw = x.measureText(RIGHT).width, lw = x.measureText(lines.at(-1) || '').width;
      const same = lw + 28 + rw <= avail;
      c = { fs, lines, same };
      if (lines.length + (same ? 0 : 1) <= L.footLines) break;
    }
    L.cache.set(key, c);
  }
  const y0 = L.H - L.footH, th = L.th;
  x.fillStyle = th.panel; x.fillRect(0, y0, L.W, L.footH);
  x.fillStyle = th.ink2; x.font = `500 ${c.fs}px ${SANS}`; x.textBaseline = 'middle';
  const n = c.lines.length + (c.same ? 0 : 1), lh = Math.min(L.footLh, c.fs + 5);
  let y = y0 + L.footH / 2 - ((n - 1) * lh) / 2;
  x.textAlign = 'left';
  c.lines.forEach((s, i) => { x.fillText(s, 16, y + i * lh, L.W - 32); });
  x.textAlign = 'right';
  x.fillText(RIGHT, L.W - 16, c.same ? y + (c.lines.length - 1) * lh : y + c.lines.length * lh);
  x.textBaseline = 'alphabetic';
}

/** The credits, as postcard.js builds them. */
function credits() {
  const a = hub.app, parts = [];
  // the base map's own credits, as its attribution control shows them
  const attr = ($('.maplibregl-ctrl-attrib-inner', a.map2d.map.getContainer())?.textContent || '').replace(/\s+/g, ' ').replace(/\s*\|\s*/g, ' ').trim();
  if (attr) parts.push(`Map: ${attr}`);
  // the lines and stations drawn on it
  const lines = (a.net.attribution || []).find((s) => /^Track and station geometry/i.test(s));
  if (lines) parts.push('Lines: ' + lines.replace(/^Track and station geometry:\s*/i, '').replace(/,\s*derived from.*$/i, ''));
  // an old map laid over it, if one is on show
  const ov = a.map2d.overlay;
  if (ov && a.map2d.overlayOpacity > 0) parts.push(`Old map: ${ov.title} (${ov.year}), ${ov.credit}${ov.license ? `, ${ov.license}` : ''}`);
  return parts.join(' · ');
}

function rrect(x, X, Y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  x.beginPath();
  x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r);
  x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath();
}

/** Words into lines no wider than maxW (the first one `indent` narrower). */
function wrap(x, s, maxW, indent = 0) {
  const words = String(s).split(/\s+/).filter(Boolean), lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (line && x.measureText(t).width > maxW - (lines.length ? 0 : indent)) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

// ============================================================================ the video
function showResult(r) {
  if (!S) return;
  r.url = URL.createObjectURL(r.blob);
  const name = `tube-time-machine-${r.o.from}-${r.o.to}-${r.o.shape}.${r.ext}`;
  r.name = name;
  r.file = new File([r.blob], name, { type: r.type });
  try { r.canShare = !!navigator.canShare?.({ files: [r.file] }); } catch { r.canShare = false; }
  S.result = r;
  const v = $('.tl-video', S.sheet.body);
  v.classList.toggle('is-portrait', r.h > r.w);
  v.src = r.url;
  if (!still()) v.play?.().catch(() => {});
  $('.tl-meta', S.sheet.body).textContent = `${r.o.from} to ${r.o.to} · ${r.o.secs} seconds · ${r.w} × ${r.h} · ${r.ext.toUpperCase()}, ${(r.blob.size / 1048576).toFixed(1)} MB`;
  phase('done');
  $('.tl-save', S.sheet.foot).focus();
}

function dropResult(s) {
  const r = s?.result;
  if (!r) return;
  s.result = null;
  const v = s.sheet && $('.tl-video', s.sheet.body);
  if (v) { v.pause?.(); v.removeAttribute('src'); v.load?.(); }
  if (r.url) URL.revokeObjectURL(r.url);
}

function made(via) {
  const r = S.result;
  hub.emit('timelapse-made', { from: r.o.from, to: r.o.to, seconds: r.o.secs, format: r.o.shape, via, type: r.ext });
}

function save() {
  const r = S?.result;
  if (!r) return false;
  const a = document.createElement('a');
  a.href = r.url; a.download = r.name;
  document.body.appendChild(a); a.click(); a.remove();
  made('save');
  hub.app.toast('Video saved to your downloads.', 2600);
  return true;
}

async function share() {
  const r = S?.result;
  if (!r) return;
  if (!r.canShare) { hub.app.toast('Sharing videos isn\'t available here: try Save video.'); return; }
  try {
    await navigator.share({ files: [r.file], title: `The Underground growing, ${r.o.from} to ${r.o.to}` });
    if (S?.result === r) made('share');
  } catch (e) {
    if (e?.name !== 'AbortError') hub.app.toast('Sorry, the video could not be shared.');
  }
}
