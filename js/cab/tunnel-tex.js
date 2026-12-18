// Procedural canvas textures for the cab ride's tunnels (js/cab/tunnel.js): cast-iron and concrete tube linings,
// sooty brick, the concrete bed and portal faces. No images from anywhere: all drawn here.
import { canvasTex, rng, speckle } from './track-kit.js';

/** Cast-iron segments: u is the way round the tube (0 at the bed on the right, 1 at the bed on the left), v runs
 *  along it over `rings` rings. `joints`: the longitudinal joints' u. Panels darken towards their flanges, bolts line
 *  the joints, the lower walls are grimy and rust runs down them. */
export function ironTex(T, joints, rings = 8) {
  return canvasTex(T, 512, 512, (x, W, H) => {
    const r = rng(41), ph = H / rings;
    x.fillStyle = '#3a3530'; x.fillRect(0, 0, W, H);
    const js = [0, ...joints, 1].map((u) => u * W);
    for (let i = 0; i < rings; i++) for (let j = 0; j < js.length - 1; j++) {
      const x0 = js[j], x1 = js[j + 1], y0 = i * ph, t = (r() - 0.5) * 18;
      x.fillStyle = `rgb(${44 + t},${40 + t},${36 + t})`; x.fillRect(x0, y0, x1 - x0, ph);
      // darker towards the flanges round the pocket
      for (let k = 0; k < 4; k++) {
        x.strokeStyle = `rgba(10,8,6,${0.22 - k * 0.05})`; x.lineWidth = 3;
        x.strokeRect(x0 + 1.5 + k * 3, y0 + 1.5 + k * 3, x1 - x0 - 3 - k * 6, ph - 3 - k * 6);
      }
    }
    speckle(x, W, H, 5000, 2, (r) => r() < 0.5 ? `rgba(120,110,95,${0.08 + r() * 0.1})` : `rgba(15,12,10,${0.1 + r() * 0.15})`, r);
    // bolts: along the ring flanges, and two a ring along each joint
    const bolt = (bx, by) => {
      x.fillStyle = 'rgba(8,6,5,0.7)'; x.beginPath(); x.arc(bx + 0.8, by + 0.8, 2.2, 0, 7); x.fill();
      x.fillStyle = '#6e665c'; x.beginPath(); x.arc(bx, by, 1.8, 0, 7); x.fill();
    };
    for (let i = 0; i <= rings; i++) for (let bx = 5; bx < W; bx += 11) { bolt(bx, i * ph + 5); bolt(bx, i * ph - 5); }
    for (let i = 0; i < rings; i++) for (const jx of js.slice(1, -1)) for (const f of [0.33, 0.67]) { bolt(jx - 5, i * ph + ph * f); bolt(jx + 5, i * ph + ph * f); }
    // grime on the lower walls (both ends of u), and rust running down
    for (const [a, b] of [[0, 0.3], [1, 0.7]]) {
      const g = x.createLinearGradient(a * W, 0, b * W, 0);
      g.addColorStop(0, 'rgba(22,16,10,0.6)'); g.addColorStop(1, 'rgba(22,16,10,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
    }
    for (let k = 0; k < 40; k++) {
      const left = r() < 0.5, u0 = 0.12 + r() * 0.3, len = 0.05 + r() * 0.2, y = r() * H, w = 2 + r() * 6;
      const xa = (left ? 1 - u0 : u0) * W, xb = (left ? 1 - u0 + len : u0 - len) * W;
      const g = x.createLinearGradient(xa, 0, xb, 0);
      g.addColorStop(0, 'rgba(110,62,28,0.35)'); g.addColorStop(1, 'rgba(110,62,28,0)');
      x.fillStyle = g; x.fillRect(Math.min(xa, xb), y, Math.abs(xb - xa), w);
    }
  });
}

/** Smooth precast concrete segments: two rings along v, six segments a ring, the joints staggered. */
export function concreteTex(T) {
  return canvasTex(T, 512, 512, (x, W, H) => {
    const r = rng(23);
    x.fillStyle = '#8c8a85'; x.fillRect(0, 0, W, H);
    for (let k = 0; k < 120; k++) {
      const g = x.createRadialGradient(0, 0, 0, 0, 0, 1), px = r() * W, py = r() * H, s = 10 + r() * 60, d = r() < 0.5;
      g.addColorStop(0, d ? 'rgba(60,58,54,0.12)' : 'rgba(190,188,180,0.12)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.save(); x.translate(px, py); x.scale(s, s); x.fillStyle = g; x.fillRect(-1, -1, 2, 2); x.restore();
    }
    speckle(x, W, H, 3000, 1.5, (r) => `rgba(${r() < 0.5 ? 40 : 170},${r() < 0.5 ? 38 : 168},${r() < 0.5 ? 35 : 160},0.12)`, r);
    x.fillStyle = 'rgba(30,28,26,0.8)';
    for (const y of [0, H / 2]) {
      x.fillRect(0, y, W, 2);
      for (let k = 0; k < 6; k++) {
        const jx = ((k + (y ? 0.5 : 0)) / 6) * W + 20;
        x.fillRect(jx % W, y, 2, H / 2);
        // grout and bolt pockets
        for (const f of [0.25, 0.75]) { x.fillStyle = 'rgba(40,38,35,0.55)'; x.fillRect((jx + W / 12) % W - 4, y + (H / 2) * f - 3, 8, 6); }
        x.fillStyle = 'rgba(30,28,26,0.8)';
      }
    }
    for (const [a, b] of [[0, 0.25], [1, 0.75]]) {
      const g = x.createLinearGradient(a * W, 0, b * W, 0);
      g.addColorStop(0, 'rgba(30,25,20,0.5)'); g.addColorStop(1, 'rgba(30,25,20,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
    }
  });
}

/** Brick (English bond-ish stretchers), sooty: u is up the wall (canvas x), v along the line (canvas y). 512 px =
 *  1.8 m both ways. */
export function brickTex(T, { soot = 0.5, seed = 5 } = {}) {
  return canvasTex(T, 512, 512, (x, W, H) => {
    const r = rng(seed), cw = W / 24, bl = H / 8;
    x.fillStyle = '#2a2624'; x.fillRect(0, 0, W, H);
    for (let c = 0; c < 24; c++) {
      const off = c % 2 ? bl / 2 : 0;
      for (let b = -1; b < 8; b++) {
        const t = r(), k = 1 - soot * (0.75 + r() * 0.25);
        const R = (t < 0.15 ? 95 : t < 0.8 ? 120 : 140) * k + (r() - 0.5) * 20, G = (t < 0.15 ? 70 : 72) * k + (r() - 0.5) * 12, B = (t < 0.15 ? 60 : 55) * k + (r() - 0.5) * 10;
        x.fillStyle = `rgb(${R | 0},${G | 0},${B | 0})`;
        x.fillRect(c * cw + 1.2, b * bl + off + 1.5, cw - 2.4, bl - 3);
      }
    }
    speckle(x, W, H, 4000, 1.5, (r) => `rgba(${r() < 0.6 ? '10,8,6' : '150,130,110'},${0.1 + r() * 0.15})`, r);
  });
}

/** Board-marked concrete for portal faces and the tunnel bed: u, v in metres / 4. */
export function faceTex(T, { tone = 128, seed = 9 } = {}) {
  return canvasTex(T, 256, 256, (x, W, H) => {
    const r = rng(seed);
    x.fillStyle = `rgb(${tone},${tone - 3},${tone - 8})`; x.fillRect(0, 0, W, H);
    for (let k = 0; k < 24; k++) { x.fillStyle = `rgba(${r() < 0.5 ? '40,38,34' : '200,196,186'},0.05)`; x.fillRect(0, (k * H) / 24, W, H / 24); }
    speckle(x, W, H, 2500, 1.5, (r) => `rgba(${r() < 0.5 ? '30,28,25' : '190,186,178'},${0.1 + r() * 0.15})`, r);
    x.fillStyle = 'rgba(25,22,20,0.6)'; x.fillRect(0, 0, 2, H); x.fillRect(0, 0, W, 1);   // panel joints every 4 m
    for (let k = 0; k < 14; k++) {
      const px = r() * W, g = x.createLinearGradient(0, H, 0, H * (0.3 + r() * 0.5));
      g.addColorStop(0, 'rgba(20,18,15,0.35)'); g.addColorStop(1, 'rgba(20,18,15,0)');
      x.fillStyle = g; x.fillRect(px, 0, 3 + r() * 10, H);
    }
  });
}
