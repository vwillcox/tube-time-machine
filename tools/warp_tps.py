#!/usr/bin/env python3
"""Rubber-sheet diagrammatic maps onto real geography with a thin-plate spline (TPS).

tools/georef.py fits one smooth global model per map, which works for maps drawn to scale.
Diagram maps (1888 county map, 1908 UNDERGROUND map, Stingemore 1926) bend London too much
for that, so here every control point pulls its patch of the scan onto the real station and
the spline bends everything in between.  The result is a north-up Web Mercator image for
MapLibre's 4-corner image source, transparent outside the warped map.

Control points live in tools/warp_points.json:

    { "<map id>": {
        "image":   "maps/<id>.jpg",
        "outline": [[x, y], ...],           # optional: polygon of the scan to use (pixels)
        "holes":   [[[x, y], ...], ...],    # optional: polygons to leave transparent (legends)
        "smooth":  0.01,                    # TPS regularisation: 0 = stations land exactly,
                                            # bigger = stiffer (fewer folds, larger residuals)
        "adjust":  ["-level", "5%,95%"],    # optional ImageMagick colour tweaks
        "max_side": 2400,                   # optional cap on the output's long side (default 2400, max 4096)
        "points":  [ ["Station name", px, py],                  # lon/lat from data/network.json
                     ["Label", px, py, lon, lat], ... ]          # or an explicit position
      }, ... }

For each map it prints the residual of every control point in ground metres (where that
station's dot on the scan ends up, compared with the real station) and a leave-one-out
residual (where it would end up if the point were dropped: large values flag a mis-click or
a spot where the diagram is locally inconsistent).  It then checks the warp for folds (the
Jacobian determinant must keep its sign over the whole output), writes
maps/overlay/<id>.webp and prints the `overlay` block for data/maps.json.

Usage:  python3 -I tools/warp_tps.py [map ids...] [--fit-only] [--smooth L] [--check DIR]
  --fit-only   only fit, report residuals and fold check; do not write the image
  --smooth L   override the regularisation from the points file
  --check DIR  also write DIR/<id>_check.jpg: the scan with a 0.01 degree lon/lat graticule
               bent through the spline (a fold shows as crossing lines), every station in
               network.json drawn where the warp puts it (green) and the control points (red)

Needs numpy and ImageMagick 7 (`magick`); nothing else.
"""
import json
import math
import os
import subprocess
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
R = 6378137.0
MAX_SIDE = 2400
LEVELS = 6  # mip levels used when the warp shrinks the scan


def merc(lon, lat):
    lon, lat = np.asarray(lon, float), np.asarray(lat, float)
    return R * np.radians(lon), R * np.log(np.tan(np.pi / 4 + np.radians(lat) / 2))


def unmerc(x, y):
    return np.degrees(np.asarray(x) / R), np.degrees(2 * np.arctan(np.exp(np.asarray(y) / R)) - np.pi / 2)


def load_stations():
    net = json.load(open(os.path.join(ROOT, 'data', 'network.json')))
    names = {}
    for s in net['stations']:  # current names win over former ones
        names.setdefault(s['n'].lower(), s['ll'])
    for s in net['stations']:
        for o in s.get('old', []):
            names.setdefault(o[1].lower(), s['ll'])
    return net['stations'], names


class TPS:
    """Regularised thin-plate spline R^2 -> R^2, fitted in normalised coordinates."""

    def __init__(self, src, dst, smooth=0.0):
        self.mu = src.mean(0)
        self.sd = src.std(0).mean() or 1.0
        self.ctr = (src - self.mu) / self.sd
        n = len(src)
        K = self._kernel(self.ctr, self.ctr)
        P = np.hstack([np.ones((n, 1)), self.ctr])
        A = np.zeros((n + 3, n + 3))
        A[:n, :n] = K + smooth * np.eye(n)
        A[:n, n:] = P
        A[n:, :n] = P.T
        b = np.zeros((n + 3, dst.shape[1]))
        b[:n] = dst
        sol = np.linalg.solve(A, b)
        self.w, self.a = sol[:n], sol[n:]

    @staticmethod
    def _kernel(p, q):
        d2 = ((p[:, None, :] - q[None, :, :]) ** 2).sum(-1)
        with np.errstate(divide='ignore', invalid='ignore'):
            k = 0.5 * d2 * np.log(d2)  # r^2 log r
        return np.nan_to_num(k)

    def __call__(self, p):
        p = (np.atleast_2d(np.asarray(p, float)) - self.mu) / self.sd
        out = np.empty((len(p), self.w.shape[1]))
        for i in range(0, len(p), 20000):
            q = p[i:i + 20000]
            out[i:i + 20000] = self._kernel(q, self.ctr) @ self.w + np.hstack([np.ones((len(q), 1)), q]) @ self.a
        return out

    def jacobian(self, p, h=1.0):
        p = np.atleast_2d(p).astype(float)
        jx = (self(p + [h, 0]) - self(p - [h, 0])) / (2 * h)
        jy = (self(p + [0, h]) - self(p - [0, h])) / (2 * h)
        return np.stack([jx, jy], 2)  # [n, 2(uv), 2(xy)]


def to_ground(model, M, d_pix):
    """Pixel offsets at Mercator points M -> ground metres, through the local Jacobian."""
    J = model.jacobian(M)
    d = np.array([np.linalg.solve(J[i], d_pix[i]) for i in range(len(M))])
    lat = unmerc(M[:, 0], M[:, 1])[1]
    return d * np.cos(np.radians(lat))[:, None]


def read_rgb(path, adjust=()):
    w, h = map(int, subprocess.run(['magick', 'identify', '-format', '%w %h', path + '[0]'],
                                   capture_output=True, text=True, check=True).stdout.split())
    raw = subprocess.run(['magick', path + '[0]', '-alpha', 'off', *adjust, '-depth', '8', 'rgb:-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(h, w, 3)


def write_rgba(arr, path, quality=82):
    h, w, _ = arr.shape
    subprocess.run(['magick', '-size', f'{w}x{h}', '-depth', '8', 'rgba:-', '-quality', str(quality),
                    '-define', 'webp:alpha-quality=60', '-define', 'webp:method=6', path],
                   input=np.ascontiguousarray(arr).tobytes(), check=True)


def pyramid(img):
    levels = [img.astype(np.float32)]
    for _ in range(LEVELS - 1):
        a = levels[-1]
        h, w = a.shape[0] // 2 * 2, a.shape[1] // 2 * 2
        if h < 4 or w < 4:
            break
        a = a[:h, :w]
        levels.append((a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]) / 4)
    return levels


def bilinear(img, u, v):
    h, w, _ = img.shape
    u0 = np.clip(np.floor(u).astype(int), 0, w - 2)
    v0 = np.clip(np.floor(v).astype(int), 0, h - 2)
    fu = np.clip(u - u0, 0, 1)[..., None]
    fv = np.clip(v - v0, 0, 1)[..., None]
    a, b = img[v0, u0], img[v0, u0 + 1]
    c, d = img[v0 + 1, u0], img[v0 + 1, u0 + 1]
    return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv


def sample_mip(pyr, u, v, lod):
    """Trilinear sample: blend the two mip levels around lod (0 = full resolution)."""
    lod = np.clip(lod, 0, len(pyr) - 1)
    out = np.zeros(u.shape + (3,), np.float32)
    lo = np.floor(lod).astype(int)
    for L in np.unique(np.concatenate([lo, np.minimum(lo + 1, len(pyr) - 1)])):
        wgt = np.clip(1 - np.abs(lod - L), 0, 1)
        m = wgt > 0
        if not m.any():
            continue
        s = 0.5 ** L  # pixel centres: level-L coordinate = (u + 0.5) * s - 0.5
        out[m] += wgt[m][:, None] * bilinear(pyr[L], (u[m] + 0.5) * s - 0.5, (v[m] + 0.5) * s - 0.5)
    return out


def inside_poly(x, y, poly):
    """Even-odd point-in-polygon test, vectorised over x, y."""
    poly = np.asarray(poly, float)
    res = np.zeros(x.shape, bool)
    for (x1, y1), (x2, y2) in zip(poly, np.roll(poly, -1, 0)):
        cond = (y1 > y) != (y2 > y)
        with np.errstate(divide='ignore', invalid='ignore'):
            xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
        res ^= cond & (x < xi)
    return res


def footprint(u, v, outline, holes):
    m = inside_poly(u, v, outline)
    for hp in holes:
        m &= ~inside_poly(u, v, hp)
    return m


def resample_grid(G, oh, ow, step):
    """Bilinear upsampling of values G given on a grid every `step` output pixels."""
    ys = (np.arange(oh) + 0.5) / step
    xs = (np.arange(ow) + 0.5) / step
    y0 = np.clip(np.floor(ys).astype(int), 0, G.shape[0] - 2)
    x0 = np.clip(np.floor(xs).astype(int), 0, G.shape[1] - 2)
    fy = (ys - y0)[:, None]
    fx = (xs - x0)[None, :]
    return ((G[y0][:, x0] * (1 - fx) + G[y0][:, x0 + 1] * fx) * (1 - fy) +
            (G[y0 + 1][:, x0] * (1 - fx) + G[y0 + 1][:, x0 + 1] * fx) * fy)


def process(mid, cfg, stations, names, fit_only=False, check_dir=None, smooth=None):
    img_path = os.path.join(ROOT, cfg['image'])
    labels, P, LL = [], [], []
    for pt in cfg['points']:
        label, px, py = pt[0], pt[1], pt[2]
        if len(pt) >= 5:
            ll = pt[3:5]
        else:
            ll = names.get(label.lower())
            if ll is None:
                sys.exit(f'{mid}: no station called {label!r} in network.json')
        labels.append(label)
        P.append([px, py])
        LL.append(ll)
    P = np.array(P, float)
    LL = np.array(LL, float)
    M = np.stack(merc(LL[:, 0], LL[:, 1]), 1)
    lam = cfg.get('smooth', 0.0) if smooth is None else smooth

    inv = TPS(M, P, lam)   # Mercator -> scan pixel: used to resample
    fwd = TPS(P, M, lam)   # scan pixel -> Mercator: used for the outline / bounds

    err = np.hypot(*to_ground(inv, M, P - inv(M)).T)
    loo = []
    for i in range(len(P)):
        keep = np.arange(len(P)) != i
        m_i = TPS(M[keep], P[keep], lam)
        loo.append(float(np.hypot(*to_ground(m_i, M[i:i + 1], P[i:i + 1] - m_i(M[i:i + 1]))[0])))
    loo = np.array(loo)
    rms = float(np.sqrt((err ** 2).mean()))
    print(f'\n== {mid}: TPS smooth={lam}, {len(P)} points, RMS {rms:.0f} m, max {err.max():.0f} m '
          f'(leave-one-out RMS {np.sqrt((loo ** 2).mean()):.0f} m)')
    for i in np.argsort(-loo):
        print(f'  {labels[i]:<28} {err[i]:6.0f} m   (left out: {loo[i]:5.0f} m)   px {P[i][0]:.0f},{P[i][1]:.0f}')

    img = read_rgb(img_path, cfg.get('adjust', []))
    h, w, _ = img.shape
    outline = cfg.get('outline', [[0, 0], [w, 0], [w, h], [0, h]])
    holes = cfg.get('holes', [])

    # Bounds: bend the outline through the forward spline, pad, render, then crop to what shows.
    ol = np.asarray(outline, float)
    edge = np.concatenate([a + (b - a) * np.linspace(0, 1, 60)[:, None] for a, b in zip(ol, np.roll(ol, -1, 0))])
    E = fwd(edge)
    W, S = E.min(0)
    Ea, N = E.max(0)
    extent = max(Ea - W, N - S)
    pad = 0.08 * extent
    W, S, Ea, N = W - pad, S - pad, Ea + pad, N + pad
    step = 8

    def grid(px):
        """Scan coordinates of every `step`-th output pixel, and the Jacobian determinant there."""
        ow, oh = int(math.ceil((Ea - W) / px)), int(math.ceil((N - S) / px))
        gh, gw = oh // step + 2, ow // step + 2
        gx, gy = np.meshgrid(W + np.arange(gw) * step * px, N - np.arange(gh) * step * px)
        G = inv(np.stack([gx.ravel(), gy.ravel()], 1)).reshape(gh, gw, 2)
        du_dc = np.gradient(G, axis=1) / step   # d(u,v) per output column
        du_dr = np.gradient(G, axis=0) / step   # d(u,v) per output row
        det = du_dc[..., 0] * du_dr[..., 1] - du_dc[..., 1] * du_dr[..., 0]
        return ow, oh, gh, gw, G, det, footprint(G[..., 0], G[..., 1], outline, holes)

    # Output pixel: about one scan pixel over most (75%) of the footprint, capped at max_side
    # (optional per-map key, default MAX_SIDE; keep it <= 4096, the safe WebGL texture size on phones).
    px = extent * 1.01 / min(cfg.get('max_side', MAX_SIDE), 4096)
    det, gin = grid(px)[5:]
    px = max(px, px / float(np.percentile(np.sqrt(np.abs(det[gin])), 75)))
    ow, oh, gh, gw, G, det, gin = grid(px)
    near = gin.copy()  # the footprint plus a margin of 3 coarse cells
    for _ in range(3):
        near[1:] |= near[:-1].copy(); near[:-1] |= near[1:].copy()
        near[:, 1:] |= near[:, :-1].copy(); near[:, :-1] |= near[:, 1:].copy()
    sgn = np.sign(np.median(det[gin]))
    folded = near & (det * sgn <= 0)
    ratio = det[gin] * sgn
    scale = np.sqrt(np.abs(det[gin]))
    print(f'  folds: {int(folded.sum())} of {int(near.sum())} grid cells in/near the footprint'
          f'{"  <-- FOLDED, raise smooth" if folded.any() else " (none)"}')
    print(f'  local scale (scan px per output px): min {scale.min():.2f}, median {np.median(scale):.2f}, '
          f'max {scale.max():.2f}; smallest/median area ratio {ratio.min() / np.median(ratio):.3f}')

    if check_dir:
        draw_check(mid, img_path, inv, P, stations, outline, LL, check_dir)

    if fit_only:
        return None

    pyr = pyramid(img)
    out = np.zeros((oh, ow, 4), np.uint8)
    for r0 in range(0, oh, 256):
        r1 = min(oh, r0 + 256)
        g0, g1 = r0 // step, min(gh, r1 // step + 2)
        sub = lambda A: resample_grid(A[g0:g1], (g1 - g0) * step, ow, step)[r0 - g0 * step:r1 - g0 * step]
        u, v = sub(G[..., 0]), sub(G[..., 1])
        lod = np.log2(np.maximum(sub(np.abs(det)), 1e-9)) / 2
        inside = footprint(u, v, outline, holes) & (u >= 0) & (v >= 0) & (u <= w - 1) & (v <= h - 1)
        rgb = np.zeros(u.shape + (3,), np.float32)
        rgb[inside] = sample_mip(pyr, u[inside], v[inside], lod[inside])
        blk = out[r0:r1]
        blk[..., :3] = np.clip(rgb + 0.5, 0, 255).astype(np.uint8)
        blk[..., 3] = np.where(inside, 255, 0)

    # Crop to the visible part and recompute the corners.
    ys, xs = np.nonzero(out[..., 3])
    c0, c1, rr0, rr1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    out = out[rr0:rr1, c0:c1]
    W, N = W + c0 * px, N - rr0 * px
    Ea, S = W + (c1 - c0) * px, N - (rr1 - rr0) * px
    lon_w, lat_n = unmerc(W, N)
    lon_e, lat_s = unmerc(Ea, S)
    corners = [[round(float(a), 6), round(float(b), 6)] for a, b in
               [(lon_w, lat_n), (lon_e, lat_n), (lon_e, lat_s), (lon_w, lat_s)]]
    overlay = {'file': f'maps/overlay/{mid}.webp', 'corners': corners, 'rms_m': round(rms), 'warped': True}
    print(f'  output {out.shape[1]}x{out.shape[0]} px, {px * math.cos(math.radians(51.5)):.1f} m/px')
    dest = os.path.join(ROOT, overlay['file'])
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    write_rgba(out, dest)
    print(f'  wrote {os.path.relpath(dest, ROOT)} ({os.path.getsize(dest) // 1024} KB)')
    print('  "overlay": ' + json.dumps(overlay))
    return overlay


def draw_check(mid, img_path, inv, P, stations, outline, LL, check_dir):
    lo0, la0 = LL.min(0) - 0.05
    lo1, la1 = LL.max(0) + 0.05
    draw = ['-fill', 'none', '-stroke', '#3060ff', '-strokewidth', '1']
    t = np.linspace(0, 1, 200)
    for lon in np.arange(math.floor(lo0 * 100) / 100, lo1, 0.01):
        uv = inv(np.stack(merc(np.full_like(t, lon), la0 + (la1 - la0) * t), 1))
        draw += ['-draw', 'polyline ' + ' '.join(f'{a:.1f},{b:.1f}' for a, b in uv)]
    for lat in np.arange(math.floor(la0 * 100) / 100, la1, 0.01):
        uv = inv(np.stack(merc(lo0 + (lo1 - lo0) * t, np.full_like(t, lat)), 1))
        draw += ['-draw', 'polyline ' + ' '.join(f'{a:.1f},{b:.1f}' for a, b in uv)]
    draw += ['-stroke', '#00b000', '-strokewidth', '2']
    for s in stations:
        u, v = inv(np.array(merc(*s['ll'])))[0]
        draw += ['-draw', f'circle {u:.1f},{v:.1f} {u + 5:.1f},{v:.1f}']
    draw += ['-stroke', '#ff0000']
    for (u, v) in P:
        draw += ['-draw', f'circle {u:.1f},{v:.1f} {u + 8:.1f},{v:.1f}']
    draw += ['-stroke', '#ff00ff', '-draw', 'polygon ' + ' '.join(f'{a},{b}' for a, b in outline)]
    os.makedirs(check_dir, exist_ok=True)
    subprocess.run(['magick', img_path, *draw, '-quality', '88', os.path.join(check_dir, f'{mid}_check.jpg')], check=True)


def main():
    args = sys.argv[1:]
    fit_only = '--fit-only' in args
    check_dir = smooth = None
    if '--check' in args:
        check_dir = args[args.index('--check') + 1]
        args = [a for a in args if a != check_dir]
    if '--smooth' in args:
        s = args[args.index('--smooth') + 1]
        smooth = float(s)
        args = [a for a in args if a != s]
    ids = [a for a in args if not a.startswith('--')]
    cfgs = json.load(open(os.path.join(ROOT, 'tools', 'warp_points.json')))
    stations, names = load_stations()
    for mid, cfg in cfgs.items():
        if mid.startswith('_') or (ids and mid not in ids):
            continue
        process(mid, cfg, stations, names, fit_only, check_dir, smooth)


if __name__ == '__main__':
    main()
