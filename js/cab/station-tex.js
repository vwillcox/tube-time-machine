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

// ------------------------------------------------------------------------------------------ the Elizabeth line
// Its tunnel stations: pale grey glass-fibre-reinforced concrete (GFRC) cladding, pale stone floors, sprayed concrete
// on the track side, and the platform screens' luminous band.

/** GFRC cladding panels: pale warm grey, matt, with a little mica; shallow flutes running round the vault and the
 *  panels' joints (u round the profile: 1.2 m; v along the ride: 1.5 m, one panel). */
export function gfrcTex(T) {
  const W = 256, H = 512, c = canvas(W, H), g = c.getContext('2d'), r = rng(31);
  g.fillStyle = '#d9d6cf'; g.fillRect(0, 0, W, H);
  // the flutes: ten across the panel (canvas y is along the ride), each lit on one side
  const n = 10, p = H / n;
  for (let k = 0; k < n; k++) {
    const grd = g.createLinearGradient(0, k * p, 0, (k + 1) * p);
    grd.addColorStop(0, 'rgba(255,255,255,0.06)'); grd.addColorStop(0.45, 'rgba(255,255,255,0.0)');
    grd.addColorStop(0.8, 'rgba(70,66,60,0.04)'); grd.addColorStop(1, 'rgba(70,66,60,0.08)');
    g.fillStyle = grd; g.fillRect(0, k * p, W, p);
  }
  for (let k = 0; k < 1800; k++) {
    const v = r();
    g.fillStyle = v < 0.5 ? 'rgba(255,255,255,0.35)' : v < 0.85 ? 'rgba(120,114,104,0.18)' : 'rgba(200,190,160,0.4)';
    g.fillRect(r() * W, r() * H, 1 + r(), 1 + r());
  }
  // the joints: dark shadow gaps at the panel's edges
  g.fillStyle = 'rgba(60,58,54,0.32)'; g.fillRect(0, 0, W, 2); g.fillRect(0, 0, 2, H);
  g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, 2, W, 2); g.fillRect(2, 0, 2, H);
  return finish(T, c, { repeat: true });
}

/** The platforms' floor: large pale grey stone tiles, 0.6 m square (the texture covers 2.4 m: 4 × 4). */
export function lizFloorTex(T) {
  const N = 256, c = canvas(N, N), g = c.getContext('2d'), r = rng(37), n = 4, p = N / n;
  g.fillStyle = '#8e8b85'; g.fillRect(0, 0, N, N);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = (r() - 0.5) * 10;
    g.fillStyle = `rgb(${206 + v},${204 + v},${199 + v})`; g.fillRect(i * p + 1, j * p + 1, p - 2, p - 2);
  }
  for (let k = 0; k < 2400; k++) {
    const v = r();
    g.fillStyle = v < 0.5 ? 'rgba(110,106,100,0.35)' : 'rgba(250,250,246,0.5)';
    g.fillRect(r() * N, r() * N, 1 + r(), 1 + r());
  }
  return finish(T, c, { repeat: true });
}

/** Sprayed concrete on the track side: a mottled grey with faint ring joints (the texture covers 3 m). */
export function concTex(T) {
  const N = 256, c = canvas(N, N), g = c.getContext('2d'), r = rng(41);
  g.fillStyle = '#9a9790'; g.fillRect(0, 0, N, N);
  for (let k = 0; k < 90; k++) {
    g.fillStyle = r() < 0.5 ? 'rgba(60,58,54,0.07)' : 'rgba(230,226,218,0.07)';
    g.beginPath(); g.arc(r() * N, r() * N, 8 + r() * 30, 0, 7); g.fill();
  }
  for (let k = 0; k < 2000; k++) { g.fillStyle = r() < 0.6 ? 'rgba(50,48,44,0.25)' : 'rgba(220,216,208,0.3)'; g.fillRect(r() * N, r() * N, 1.5, 1.5); }
  g.fillStyle = 'rgba(40,38,35,0.35)'; g.fillRect(0, 0, N, 2);
  for (let k = 0; k < 6; k++) { g.fillStyle = 'rgba(60,40,20,0.10)'; g.fillRect(r() * N, 0, 2 + r() * 5, N * (0.3 + r() * 0.7)); }   // damp streaks
  return finish(T, c, { repeat: true });
}

/** The platform screens' luminous band: diffuse panels in 1.5 m modules (u: up the band, 1.05 m; v: along, one
 *  module), brightest in the middle, with dark joints between them and a thin frame top and bottom. */
export function bandTex(T) {
  const W = 128, H = 256, c = canvas(W, H), g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, W, 0);
  grd.addColorStop(0, '#c9c4bb'); grd.addColorStop(0.3, '#fbf8f2'); grd.addColorStop(0.7, '#fffdf8'); grd.addColorStop(1, '#d4cfc6');
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  g.fillStyle = '#2a2c30'; g.fillRect(0, 0, W, 3); g.fillRect(0, 0, 5, H); g.fillRect(W - 5, 0, 5, H);
  return finish(T, c, { repeat: true, aniso: 4 });
}

/** The platform screens' next-train display: white on a black LCD, the minutes in amber, the time below. */
export function pisTex(T, lines) {
  const W = 1024, H = 256, c = canvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#1b1d21'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#040506'; g.fillRect(14, 14, W - 28, H - 28);
  g.textBaseline = 'middle';
  lines.forEach((ln, i) => {
    const y = 58 + i * 70;
    if (ln.c) { g.fillStyle = '#d8d8d8'; g.textAlign = 'center'; g.font = `bold 46px ${SANS}`; g.fillText(ln.c, W / 2, y); return; }
    g.font = `bold ${i ? 48 : 58}px ${SANS}`;
    g.fillStyle = '#ffffff'; g.textAlign = 'left'; g.fillText(ln.l, 40, y, W - 300);
    g.fillStyle = '#ffb21c'; g.textAlign = 'right'; g.fillText(ln.r, W - 40, y);
  });
  return finish(T, c, { aniso: 4 });
}

/** An Elizabeth line platform's name panel: the name in white on plain dark grey, a thin violet rule under it (no
 *  ring, no roundel, no line lettering). */
export function lizNameTex(T, name) {
  const W = 1024, H = 192, c = canvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#2d3036'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#6950a1'; g.fillRect(0, H - 22, W, 10);
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let px = 100; g.font = `bold ${px}px ${SANS}`;
  while (g.measureText(name).width > W - 120 && px > 40) { px -= 4; g.font = `bold ${px}px ${SANS}`; }
  g.fillText(name, W / 2, H / 2 - 6, W - 100);
  return finish(T, c);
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
  // the Elizabeth line's platform screens: a door sticker (open arrows) and door numbers 1–12
  sticker: rect(470, 690, 180, 180),
  digit: (n) => rect(((n - 1) % 12) * 84 + 4, 900, 76, 76),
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
  // a platform screen door's sticker: a white plate with two dark arrows pointing apart (the doors open)
  g.fillStyle = '#f2f2ef'; g.fillRect(470, 690, 180, 180);
  g.fillStyle = '#2c2f35';
  for (const m of [-1, 1]) { g.beginPath(); g.moveTo(560 + m * 10, 740); g.lineTo(560 + m * 70, 780); g.lineTo(560 + m * 10, 820); g.closePath(); g.fill(); }
  g.fillRect(556, 735, 8, 90);
  // door numbers: white on a dark grey square
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `bold 52px ${SANS}`;
  for (let n = 1; n <= 12; n++) {
    const x = (n - 1) * 84 + 4;
    g.fillStyle = '#26292e'; g.fillRect(x, 900, 76, 76);
    g.fillStyle = '#ffffff'; g.fillText(String(n), x + 38, 940, 68);
  }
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

/** A ghost station's name, as the old stations had theirs: set in the wall tiles (dark letters on cream, in a tiled
 *  frame), grimy with decades of soot. 1024 × 256, for a panel 4 m by 1 m. */
export function ghostNameTex(T, name) {
  const W = 1024, H = 256, c = canvas(W, H), g = c.getContext('2d'), r = rng(hash(name) ^ 0x6057);
  const t = 32;
  g.fillStyle = '#6b6457'; g.fillRect(0, 0, W, H);
  for (let x = 0; x < W; x += t) for (let y = 0; y < H; y += t) {
    const edge = x < t * 1 || x >= W - t || y < t || y >= H - t, v = (r() - 0.5) * 18;
    g.fillStyle = edge ? `rgb(${92 + v},${44 + v / 2},${36 + v / 2})` : `rgb(${226 + v},${216 + v},${190 + v})`;
    g.fillRect(x + 1.5, y + 1.5, t - 3, t - 3);
  }
  const txt = String(name).toUpperCase();
  let px = 132; g.font = `bold ${px}px ${SANS}`;
  while (g.measureText(txt).width > W - 120 && px > 44) { px -= 4; g.font = `bold ${px}px ${SANS}`; }
  g.fillStyle = '#3a1d17'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(txt, W / 2, H / 2 + 6, W - 110);
  // the grout shows through the letters too (they're tiles), then soot, streaks and the odd lost tile
  g.strokeStyle = 'rgba(70,62,52,0.55)'; g.lineWidth = 2;
  for (let x = t; x < W; x += t) { g.beginPath(); g.moveTo(x, t); g.lineTo(x, H - t); g.stroke(); }
  for (let y = t * 2; y < H - t; y += t) { g.beginPath(); g.moveTo(t, y); g.lineTo(W - t, y); g.stroke(); }
  const soot = g.createLinearGradient(0, 0, 0, H);
  soot.addColorStop(0, 'rgba(25,20,16,0.55)'); soot.addColorStop(0.45, 'rgba(25,20,16,0.2)'); soot.addColorStop(1, 'rgba(25,20,16,0.35)');
  g.fillStyle = soot; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(30,24,18,${0.08 + r() * 0.16})`; g.fillRect(r() * W, r() * H * 0.4, 4 + r() * 14, 30 + r() * 150); }
  for (let i = 0; i < 5; i++) { const x = Math.floor(r() * W / t) * t, y = Math.floor(r() * H / t) * t; g.fillStyle = '#4b4339'; g.fillRect(x + 1, y + 1, t - 2, t - 2); }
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
