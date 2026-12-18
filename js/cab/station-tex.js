// The cab ride's stations: canvas textures (made once per ride through world.tex) and the atlas regions in them.
// Everything is drawn here: no images from the web, no roundels, logos or real brands, no New Johnston lettering.
const SANS = '"Helvetica Neue", Helvetica, Arial, "Liberation Sans", sans-serif';

/** A small seeded random (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** A string's hash (FNV-1a). */
export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function finish(T, c, { repeat = false, srgb = true, aniso = 8 } = {}) {
  const t = new T.CanvasTexture(c);
  if (srgb) t.colorSpace = T.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

/** Glazed wall tiles: 8 × 8 square tiles (the texture covers 1.2 m: 0.15 m tiles) with fine grout lines. */
export function tileTex(T) {
  const N = 512, c = canvas(N, N), g = c.getContext('2d'), r = rng(7), n = 8, p = N / n;
  g.fillStyle = '#a9a395'; g.fillRect(0, 0, N, N);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = (r() - 0.5) * 14, x = i * p, y = j * p;
    const grd = g.createLinearGradient(x, y, x + p, y + p);
    grd.addColorStop(0, `rgb(${246 + v},${241 + v},${226 + v})`);
    grd.addColorStop(1, `rgb(${232 + v},${226 + v},${208 + v})`);
    g.fillStyle = grd; g.fillRect(x + 2, y + 2, p - 3, p - 3);
    if (r() < 0.12) { g.fillStyle = 'rgba(120,110,90,0.10)'; g.fillRect(x + 2, y + 2, p - 3, p - 3); }   // a stained one
  }
  return finish(T, c, { repeat: true });
}

/** Terrazzo / concrete for platform tops: a speckled pale grey (the texture covers 2 m). */
export function floorTex(T) {
  const N = 256, c = canvas(N, N), g = c.getContext('2d'), r = rng(11);
  g.fillStyle = '#c9c4ba'; g.fillRect(0, 0, N, N);
  for (let k = 0; k < 2600; k++) {
    const v = r(), s = 0.6 + r() * 1.6;
    g.fillStyle = v < 0.45 ? 'rgba(90,86,80,0.55)' : v < 0.8 ? 'rgba(240,236,228,0.7)' : 'rgba(150,120,95,0.5)';
    g.fillRect(r() * N, r() * N, s, s);
  }
  for (let k = 0; k < 40; k++) { g.fillStyle = 'rgba(60,58,54,0.06)'; g.beginPath(); g.arc(r() * N, r() * N, 6 + r() * 18, 0, 7); g.fill(); }
  return finish(T, c, { repeat: true });
}

/** Sooty London stock brick (the texture covers 1.8 m × 1.8 m: 8 bricks across, 24 courses). */
export function brickTex(T) {
  const N = 512, c = canvas(N, N), g = c.getContext('2d'), r = rng(23), rows = 24, ch = N / rows, bw = N / 8;
  g.fillStyle = '#4e4943'; g.fillRect(0, 0, N, N);
  for (let j = 0; j < rows; j++) for (let i = -1; i < 9; i++) {
    const x = i * bw + (j % 2 ? bw / 2 : 0), y = j * ch, v = (r() - 0.5) * 16, t = r();
    g.fillStyle = t < 0.08 ? `rgb(${92 + v},${70 + v},${58 + v})` : `rgb(${122 + v},${106 + v},${86 + v})`;
    g.fillRect(x + 1.5, y + 1.5, bw - 3, ch - 3);
  }
  return finish(T, c, { repeat: true });
}

// ------------------------------------------------------------------------------------------ the decal atlas
// 2048 × 1024: eight posters (512 × 256 each, 2:1, framed) on the top two rows; then "MIND THE GAP" (transparent
// background, for alphaTest), a "Way out" sign, a canopy valance (zigzag, transparent below) and a plain white patch.
export const ATLAS = { W: 2048, H: 1024 };
const rect = (x, y, w, h) => [x / ATLAS.W, 1 - (y + h) / ATLAS.H, (x + w) / ATLAS.W, 1 - y / ATLAS.H];
export const A = {
  poster: (i) => rect((i % 4) * 512 + 2, Math.floor(i % 8 / 4) * 256 + 2, 508, 252),
  gap: rect(0, 520, 1024, 120),
  wayout: rect(1032, 520, 500, 120),
  valance: rect(1540, 520, 500, 120),
  white: rect(40, 700, 160, 160),
  bench: rect(260, 700, 160, 160),
};

const HEAD = ['SEE THE COAST', 'LATE OPENING', 'NEW SEASON', 'THE CITY AT NIGHT', 'FRESH IDEAS', 'GO FURTHER', 'SUMMER SOUNDS', 'TAKE A BREAK'];
function poster(g, x, y, w, h, i) {
  const r = rng(100 + i);
  const pal = [['#e94f37', '#f6f7eb', '#393e41'], ['#1b998b', '#fffd82', '#2d3047'], ['#ff9b71', '#e84855', '#1b998b'], ['#3a86ff', '#ffbe0b', '#fb5607'],
    ['#2b2d42', '#ef233c', '#edf2f4'], ['#6a994e', '#f2e8cf', '#bc4749'], ['#22223b', '#c9ada7', '#f2e9e4'], ['#ffcdb2', '#6d6875', '#e5989b']][i % 8];
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = pal[0]; g.fillRect(x, y, w, h);
  const kind = i % 4;
  if (kind === 0) {           // big circles
    for (let k = 0; k < 4; k++) { g.fillStyle = pal[1 + (k % 2)]; g.globalAlpha = 0.85; g.beginPath(); g.arc(x + w * (0.45 + r() * 0.5), y + h * r(), h * (0.2 + r() * 0.45), 0, 7); g.fill(); }
  } else if (kind === 1) {    // diagonal stripes
    g.translate(x + w / 2, y + h / 2); g.rotate(-0.5);
    for (let k = -8; k < 8; k++) { g.fillStyle = pal[1 + (k & 1)]; g.fillRect(k * 46, -w, 22, w * 2); }
    g.setTransform(1, 0, 0, 1, 0, 0);
  } else if (kind === 2) {    // a horizon
    const grd = g.createLinearGradient(0, y, 0, y + h); grd.addColorStop(0, pal[1]); grd.addColorStop(1, pal[0]);
    g.fillStyle = grd; g.fillRect(x, y, w, h);
    g.fillStyle = pal[2]; g.beginPath(); g.moveTo(x, y + h);
    for (let k = 0; k <= 10; k++) g.lineTo(x + (w * k) / 10, y + h * (0.55 + r() * 0.25));
    g.lineTo(x + w, y + h); g.fill();
    g.fillStyle = '#fff6d6'; g.beginPath(); g.arc(x + w * 0.75, y + h * 0.3, h * 0.13, 0, 7); g.fill();
  } else {                    // blocks
    for (let k = 0; k < 7; k++) { g.fillStyle = pal[k % 3]; g.fillRect(x + r() * w, y + r() * h, w * (0.1 + r() * 0.3), h * (0.15 + r() * 0.5)); }
  }
  g.globalAlpha = 1;
  if (kind === 1) { g.fillStyle = pal[0]; g.fillRect(x, y + h * 0.05, w * 0.72, h * 0.36); }
  g.fillStyle = kind === 2 ? '#ffffff' : pal[2];
  g.font = `bold ${Math.round(h * 0.16)}px ${SANS}`; g.textBaseline = 'top';
  g.fillText(HEAD[i % HEAD.length], x + w * 0.06, y + h * 0.1, w * 0.6);
  g.font = `${Math.round(h * 0.07)}px ${SANS}`;
  g.fillText('Every day · all year', x + w * 0.06, y + h * 0.3, w * 0.5);
  g.restore();
  // the frame: a dark aluminium edge
  g.lineWidth = 12; g.strokeStyle = '#2b2b2b'; g.strokeRect(x + 6, y + 6, w - 12, h - 12);
  g.lineWidth = 3; g.strokeStyle = '#8b8b8b'; g.strokeRect(x + 13, y + 13, w - 26, h - 26);
}
export function atlasTex(T) {
  const c = canvas(ATLAS.W, ATLAS.H), g = c.getContext('2d');
  g.clearRect(0, 0, ATLAS.W, ATLAS.H);
  for (let i = 0; i < 8; i++) poster(g, (i % 4) * 512, Math.floor(i / 4) * 256, 512, 256, i);
  // MIND THE GAP: stencilled white letters, worn
  g.fillStyle = '#f4f1e6'; g.font = `bold 96px ${SANS}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('MIND THE GAP', 512, 582, 980);
  g.globalCompositeOperation = 'destination-out';
  const r = rng(5);
  for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(0,0,0,${0.3 + r() * 0.6})`; g.fillRect(r() * 1024, 520 + r() * 120, 2 + r() * 4, 2 + r() * 3); }
  g.globalCompositeOperation = 'source-over';
  // Way out: white on a dark blue panel, with an arrow
  g.fillStyle = '#16326b'; g.fillRect(1032, 520, 500, 120);
  g.fillStyle = '#ffffff'; g.font = `bold 72px ${SANS}`; g.textAlign = 'left';
  g.fillText('Way out', 1060, 582);
  g.beginPath(); g.moveTo(1420, 560); g.lineTo(1500, 580); g.lineTo(1420, 600); g.closePath(); g.fill(); g.fillRect(1380, 574, 50, 12);
  // a valance: painted boards with a zigzag lower edge
  g.fillStyle = '#e9e2cf'; g.beginPath(); g.moveTo(1540, 520); g.lineTo(2040, 520);
  for (let k = 10; k >= 0; k--) { g.lineTo(1540 + k * 50, 610); if (k) g.lineTo(1540 + k * 50 - 25, 640); }
  g.closePath(); g.fill();
  g.fillStyle = '#2f5a3c'; g.fillRect(1540, 520, 500, 14); g.fillRect(1540, 560, 500, 6);
  g.fillStyle = '#ffffff'; g.fillRect(0, 680, 220, 200);
  g.fillStyle = '#6b4a2e'; g.fillRect(240, 680, 200, 200);
  return finish(T, c);
}

/** A station's name board: the name in white on a plain dark blue bar with a thin white rule (no ring, no roundel). */
export function nameTex(T, name) {
  const W = 1024, H = 192, c = canvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#17305f'; g.fillRect(8, 8, W - 16, H - 16);
  g.strokeStyle = '#ffffff'; g.lineWidth = 4; g.strokeRect(22, 22, W - 44, H - 44);
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let px = 112; g.font = `bold ${px}px ${SANS}`;
  while (g.measureText(name).width > W - 110 && px > 40) { px -= 4; g.font = `bold ${px}px ${SANS}`; }
  g.fillText(name, W / 2, H / 2 + 4, W - 100);
  return finish(T, c);
}

// ------------------------------------------------------------------------------------------ what glows
// 1024 × 256: a white patch (fluorescent tubes, lamps: tinted by vertex colour) and the next-train indicator's face,
// amber dot-matrix on black.
export const G = { white: [8 / 1024, 0.1, 56 / 1024, 0.9], board: [96 / 1024, 0, 1, 1] };
export function glowTex(T, lines) {
  const W = 1024, H = 256, c = canvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, H);
  g.fillStyle = '#060403'; g.fillRect(64, 0, W - 64, H);
  // the dots: draw the text small, then one LED per lit pixel
  const cw = 168, chh = 46, s = canvas(cw, chh), sg = s.getContext('2d');
  sg.fillStyle = '#000'; sg.fillRect(0, 0, cw, chh);
  sg.fillStyle = '#fff'; sg.font = `bold 11px ${SANS}`; sg.textBaseline = 'top';
  lines.forEach((ln, i) => {
    const y = 2 + i * 15;
    if (ln.c) { sg.textAlign = 'center'; sg.fillText(ln.c, cw / 2, y); return; }
    sg.textAlign = 'left'; sg.fillText(ln.l, 3, y, cw - 40);
    sg.textAlign = 'right'; sg.fillText(ln.r, cw - 3, y);
  });
  const d = sg.getImageData(0, 0, cw, chh).data, px = (W - 96 - 8) / cw, py = (H - 16) / chh;
  for (let j = 0; j < chh; j++) for (let i = 0; i < cw; i++) {
    const on = d[(j * cw + i) * 4] > 110;
    g.fillStyle = on ? '#ffb21c' : '#1d1208';
    g.beginPath(); g.arc(100 + i * px + px / 2, 8 + j * py + py / 2, Math.min(px, py) * (on ? 0.46 : 0.3), 0, 7); g.fill();
  }
  return finish(T, c, { aniso: 4 });
}
