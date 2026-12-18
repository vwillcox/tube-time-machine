// Canvas textures for the cab ride's land (js/cab/land.js): grass and earth, house fronts, brickwork, trees and
// fences. All drawn here; nothing comes from the web. Most are pale, so the geometry's vertex colours tint them.

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
/** A small seeded random (mulberry32). */
export function rng(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function tex(T, c, { repeat = true, srgb = true } = {}) {
  const t = new T.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
  if (srgb) t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
/** Seamless value noise on a `n`×`n` lattice, sampled at (x, y) in lattice units. */
function lattice(n, r) {
  const v = new Float32Array(n * n);
  for (let i = 0; i < v.length; i++) v[i] = r();
  return (x, y) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = v[((y0 % n + n) % n) * n + ((x0 % n + n) % n)], b = v[((y0 % n + n) % n) * n + (((x0 + 1) % n + n) % n)];
    const c = v[(((y0 + 1) % n + n) % n) * n + ((x0 % n + n) % n)], d = v[(((y0 + 1) % n + n) % n) * n + (((x0 + 1) % n + n) % n)];
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };
}

/** Grass and earth: a pale, mostly grey speckle and mottle (the vertex colours give the hue). Covers 6 m. */
export function groundTex(T) {
  const N = 256, c = canvas(N, N), g = c.getContext('2d'), r = rng(7);
  const n1 = lattice(8, r), n2 = lattice(32, r), n3 = lattice(64, r);
  const img = g.createImageData(N, N), d = img.data;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const m = 0.55 * n1(x / 32, y / 32) + 0.3 * n2(x / 8, y / 8) + 0.15 * n3(x / 4, y / 4);
    const sp = r();
    let v = 0.72 + 0.26 * m + (sp > 0.93 ? 0.1 : sp < 0.06 ? -0.12 : 0);
    v = Math.max(0.45, Math.min(1, v));
    const i = (y * N + x) * 4, warm = (n1(x / 32 + 3, y / 32 + 5) - 0.5) * 0.08;
    d[i] = 255 * Math.min(1, v + warm); d[i + 1] = 255 * v; d[i + 2] = 255 * Math.max(0, v - warm * 1.5); d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // grass blades: short light and dark strokes
  for (let k = 0; k < 2600; k++) {
    const x = r() * N, y = r() * N, l = 2 + r() * 4, a = -Math.PI / 2 + (r() - 0.5) * 0.9, v = r() < 0.5 ? 255 : 150;
    g.strokeStyle = `rgba(${v},${v},${v},${0.18 + r() * 0.2})`; g.lineWidth = 1;
    for (const ox of [0, -N, N]) for (const oy of [0, -N, N]) {
      g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l); g.stroke();
    }
  }
  return tex(T, c);
}

/** House fronts: two bays by two floors (7 m by 6 m) of pale wall with sash windows. */
export function facadeTex(T) {
  const W = 256, H = 256, c = canvas(W, H), g = c.getContext('2d'), r = rng(11);
  const px = W / 7, py = H / 6;
  g.fillStyle = '#eceae6'; g.fillRect(0, 0, W, H);
  for (let k = 0; k < 3000; k++) { const v = 200 + r() * 55; g.fillStyle = `rgba(${v},${v},${v},0.25)`; g.fillRect(r() * W, r() * H, 3, 1.5); }
  for (let f = 0; f < 2; f++) for (let b = 0; b < 2; b++) {
    const cx = (1.75 + 3.5 * b) * px, y0 = H - (f * 3 + 2.45) * py, y1 = H - (f * 3 + 0.9) * py, hw = 0.62 * px;
    g.fillStyle = '#f7f7f4'; g.fillRect(cx - hw - 3, y0 - 3, hw * 2 + 6, y1 - y0 + 7);        // frame and sill
    const gr = g.createLinearGradient(0, y0, 0, y1);
    gr.addColorStop(0, '#5b6b7b'); gr.addColorStop(0.45, '#2f3a46'); gr.addColorStop(1, '#3d4854');
    g.fillStyle = gr; g.fillRect(cx - hw, y0, hw * 2, y1 - y0);
    g.fillStyle = '#e8e8e4'; g.fillRect(cx - hw, (y0 + y1) / 2 - 1.5, hw * 2, 3); g.fillRect(cx - 1, y0, 2, y1 - y0);
    g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(cx - hw + 2, y0 + 2, hw * 0.6, (y1 - y0) * 0.4);
  }
  return tex(T, c);
}

/** Brickwork in stretcher bond: 1.8 m wide, 1.2 m high, pale (tinted per wall). */
export function brickTex(T) {
  const W = 256, H = 256, c = canvas(W, H), g = c.getContext('2d'), r = rng(23);
  const bw = W / 8, bh = H / 16;
  g.fillStyle = '#d4d0c8'; g.fillRect(0, 0, W, H);
  for (let row = 0; row < 16; row++) {
    const off = row % 2 ? bw / 2 : 0;
    for (let i = -1; i < 9; i++) {
      const v = 170 + r() * 70, w = (r() - 0.5) * 18;
      g.fillStyle = `rgb(${v + w},${v},${v - w})`;
      g.fillRect(i * bw + off + 1.5, row * bh + 1.5, bw - 3, bh - 3);
    }
  }
  for (let k = 0; k < 1500; k++) { const v = r() < 0.5 ? 255 : 90; g.fillStyle = `rgba(${v},${v},${v},0.08)`; g.fillRect(r() * W, r() * H, 2, 2); }
  return tex(T, c);
}

/** Four trees side by side (each 128×256): a broadleaf, a conifer, a shrub, a tall narrow one. On clear ground. */
export function treeTex(T) {
  const W = 512, H = 256, c = canvas(W, H), g = c.getContext('2d'), r = rng(5);
  // a crown: clumps of leaves round a few centres, lit from above and the left, darker inside and underneath
  const blob = (cx, cy, rx, ry, n, size, hue = 85, lit = 0) => {
    const cl = [];
    for (let k = 0; k < 9; k++) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.62; cl.push([cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d]); }
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < n; k++) {
      const c = cl[k % cl.length], a = r() * Math.PI * 2, d = Math.sqrt(r());
      const x = c[0] + Math.cos(a) * rx * 0.45 * d, y = c[1] + Math.sin(a) * ry * 0.4 * d, s = size * (0.35 + r() * 0.5) * (pass ? 0.7 : 1);
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1) continue;
      const up = (cy + ry - y) / (2 * ry), left = (cx + rx - x) / (2 * rx);    // 0 bottom/right … 1 top/left
      const l = (pass ? 20 : 11) + up * 14 + left * 6 + lit + r() * 9, h = hue + r() * 22;
      g.fillStyle = `hsl(${h},${26 + r() * 16}%,${l}%)`;
      g.beginPath(); g.ellipse(x, y, s, s * (0.7 + r() * 0.3), r() * 3, 0, Math.PI * 2); g.fill();
    }
  };
  const trunk = (cx, y0, y1, w, col) => { g.fillStyle = col; g.beginPath(); g.moveTo(cx - w, y1); g.lineTo(cx - w * 0.4, y0); g.lineTo(cx + w * 0.4, y0); g.lineTo(cx + w, y1); g.fill(); };
  // 0: broadleaf
  trunk(64, 140, 256, 4.5, '#4f4334');
  g.strokeStyle = '#4f4334'; g.lineWidth = 2;
  for (const [x, y] of [[40, 110], [88, 104], [60, 80], [76, 128]]) { g.beginPath(); g.moveTo(64, 175); g.lineTo(x, y); g.stroke(); }
  blob(64, 106, 56, 90, 520, 9);
  // 1: conifer
  trunk(192, 200, 256, 5, '#3e3024');
  for (let k = 0; k < 9; k++) {
    const y = 230 - k * 24, hw = 52 - k * 5.2;
    g.fillStyle = `hsl(${120 + r() * 20},${30 + r() * 10}%,${16 + r() * 8}%)`;
    g.beginPath(); g.moveTo(192 - hw, y); g.lineTo(192, y - 46); g.lineTo(192 + hw, y); g.fill();
  }
  // 2: shrub (low and wide)
  blob(320, 192, 60, 60, 460, 8, 80);
  // 3: tall and narrow (a poplar or a birch)
  trunk(448, 120, 256, 3, '#9a958a');
  blob(448, 110, 32, 104, 420, 7, 78, 5);
  return tex(T, c, { repeat: false });
}

/** Fences, 2 m wide: steel palisade on top (rows 0–63), concrete posts and wire below (rows 64–127). */
export function fenceTex(T) {
  const W = 128, H = 128, c = canvas(W, H), g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  // palisade: pales every 0.15 m with pointed tops, two rails
  const n = 13, pw = W / n;
  g.fillStyle = '#7d8480';
  for (let i = 0; i < n; i++) {
    const x = i * pw + pw * 0.25, w = pw * 0.5;
    g.beginPath(); g.moveTo(x, 62); g.lineTo(x, 8); g.lineTo(x + w * 0.25, 2); g.lineTo(x + w * 0.5, 7); g.lineTo(x + w * 0.75, 2); g.lineTo(x + w, 8); g.lineTo(x + w, 62); g.fill();
  }
  g.fillStyle = '#6c726f'; g.fillRect(0, 14, W, 3); g.fillRect(0, 50, W, 3);
  // post and wire: a post at each end of the 2 m, four wires
  g.fillStyle = '#b9b6ad'; g.fillRect(0, 70, 5, 58); g.fillRect(W - 5, 70, 5, 58);
  g.fillStyle = '#55585a';
  for (const y of [74, 88, 102, 116]) g.fillRect(0, y, W, 1.5);
  const t = tex(T, c);
  t.wrapT = T.ClampToEdgeWrapping;
  return t;
}
