#!/usr/bin/env python3
"""Georeference historic maps so they can be laid over the live map.

Reads control points from tools/georef_points.json:

    { "<map id>": {
        "image": "maps/<id>.jpg",
        "model": "affine" | "poly2",          # pixel = f(Web Mercator x, y)
        "clip":  [x0, y0, x1, y1],            # optional: only use this part of the image
        "adjust": ["-level", "20%,90%"],       # optional: ImageMagick colour tweaks before warping
        "points": [ ["Station name", px, py],                 # position from data/network.json
                    ["Label", px, py, lon, lat], ... ]         # or an explicit position
      }, ... }

For each map it fits Web Mercator metres -> image pixels by least squares, prints the
residual of every control point in ground metres (plus a leave-one-out residual, which
is what shows up a mis-click), then warps the image into a north-up rectangle aligned
with Web Mercator (transparent outside the old map) and writes maps/overlay/<id>.webp.
The `overlay` block to paste into data/maps.json is printed at the end.

Usage:  python3 tools/georef.py [map ids...] [--fit-only] [--model affine|poly2] [--check DIR]
  --fit-only   only fit and report residuals, do not write the warped image
  --model M    try another model than the one in the points file
  --check DIR  also write DIR/<id>_check.jpg: the original image with every station
               from network.json drawn where the fit puts it (green) and the control
               points (red), for finding more points or spotting mistakes.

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


class Model:
    """Least-squares map from normalised (x, y) to (u, v); affine or 2nd-order polynomial."""

    def __init__(self, kind, src, dst):
        self.kind = kind
        self.mu = src.mean(0)
        self.sd = src.std(0).mean() or 1.0
        A = self._design(src)
        self.coef, *_ = np.linalg.lstsq(A, dst, rcond=None)

    def _design(self, p):
        x, y = ((p - self.mu) / self.sd).T
        cols = [np.ones_like(x), x, y]
        if self.kind == 'poly2':
            cols += [x * x, x * y, y * y]
        return np.stack(cols, 1)

    def __call__(self, p):
        return self._design(np.atleast_2d(p)) @ self.coef

    def jacobian(self, p, h=1.0):
        p = np.atleast_2d(p).astype(float)
        jx = (self(p + [h, 0]) - self(p - [h, 0])) / (2 * h)
        jy = (self(p + [0, h]) - self(p - [0, h])) / (2 * h)
        return np.stack([jx, jy], 2)  # [n, 2(uv), 2(xy)]


def ground_residuals(model, M, P):
    """Residuals of control points, converted from pixels to ground metres."""
    d_pix = P - model(M)
    J = model.jacobian(M)
    d_merc = np.array([np.linalg.solve(J[i], d_pix[i]) for i in range(len(M))])
    lat = unmerc(M[:, 0], M[:, 1])[1]
    return d_merc * np.cos(np.radians(lat))[:, None]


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


def bilinear(img, u, v):
    h, w, _ = img.shape
    u0 = np.clip(np.floor(u).astype(int), 0, w - 2)
    v0 = np.clip(np.floor(v).astype(int), 0, h - 2)
    fu = np.clip(u - u0, 0, 1)[..., None]
    fv = np.clip(v - v0, 0, 1)[..., None]
    a = img[v0, u0].astype(np.float32)
    b = img[v0, u0 + 1].astype(np.float32)
    c = img[v0 + 1, u0].astype(np.float32)
    d = img[v0 + 1, u0 + 1].astype(np.float32)
    return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv


def process(mid, cfg, stations, names, fit_only=False, check_dir=None):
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
    kind = cfg.get('model', 'affine')
    fwd = Model(kind, M, P)

    res = ground_residuals(fwd, M, P)
    err = np.hypot(*res.T)
    loo = []
    for i in range(len(P)):
        keep = np.arange(len(P)) != i
        m_i = Model(kind, M[keep], P[keep])
        loo.append(float(np.hypot(*ground_residuals(m_i, M[i:i + 1], P[i:i + 1])[0])))
    rms = float(np.sqrt((err ** 2).mean()))
    loo_rms = float(np.sqrt((np.array(loo) ** 2).mean()))
    print(f'\n== {mid}: {kind}, {len(P)} points, RMS {rms:.0f} m (leave-one-out RMS {loo_rms:.0f} m)')
    for i in np.argsort(-err):
        print(f'  {labels[i]:<28} {err[i]:6.0f} m   (left out: {loo[i]:5.0f} m)   px {P[i][0]:.0f},{P[i][1]:.0f}')

    img = read_rgb(img_path, cfg.get('adjust', []))
    h, w, _ = img.shape
    x0, y0, x1, y1 = cfg.get('clip', [0, 0, w, h])

    if check_dir:
        draw = []
        for s in stations:
            u, v = fwd(np.array(merc(*s['ll'])))[0]
            if x0 <= u < x1 and y0 <= v < y1:
                draw += ['-fill', 'none', '-stroke', '#00c000', '-draw', f'circle {u:.1f},{v:.1f} {u + 6:.1f},{v:.1f}']
        for (u, v) in P:
            draw += ['-fill', 'none', '-stroke', '#ff0000', '-draw', f'circle {u:.1f},{v:.1f} {u + 9:.1f},{v:.1f}']
        os.makedirs(check_dir, exist_ok=True)
        subprocess.run(['magick', img_path, '-strokewidth', '2'] + draw + ['-quality', '85',
                        os.path.join(check_dir, f'{mid}_check.jpg')], check=True)

    # Bounds of the (clipped) image in Web Mercator: map its outline back with the inverse fit.
    inv = Model(kind, P, M)
    t = np.linspace(0, 1, 50)
    edge = np.concatenate([np.stack([x0 + (x1 - x0) * t, np.full_like(t, y0)], 1),
                           np.stack([np.full_like(t, x1), y0 + (y1 - y0) * t], 1),
                           np.stack([x0 + (x1 - x0) * t, np.full_like(t, y1)], 1),
                           np.stack([np.full_like(t, x0), y0 + (y1 - y0) * t], 1)])
    E = inv(edge)
    W, S = E.min(0)
    Ea, N = E.max(0)
    # Output pixel size ~ source pixel size, capped at MAX_SIDE on the long side.
    J = fwd.jacobian(M.mean(0, keepdims=True))[0]
    src_px = 1 / math.sqrt(abs(np.linalg.det(J)))
    px = max(src_px, max(Ea - W, N - S) / MAX_SIDE)
    ow, oh = int(math.ceil((Ea - W) / px)), int(math.ceil((N - S) / px))
    Ea, S = W + ow * px, N - oh * px
    lon_w, lat_n = unmerc(W, N)
    lon_e, lat_s = unmerc(Ea, S)
    corners = [[round(float(a), 6), round(float(b), 6)] for a, b in
               [(lon_w, lat_n), (lon_e, lat_n), (lon_e, lat_s), (lon_w, lat_s)]]
    overlay = {'file': f'maps/overlay/{mid}.webp', 'corners': corners, 'rms_m': round(rms)}
    print(f'  output {ow}x{oh} px, {px * math.cos(math.radians(51.5)):.1f} m/px')
    print('  "overlay": ' + json.dumps(overlay))
    if fit_only:
        return overlay

    out = np.zeros((oh, ow, 4), np.uint8)
    xs = W + (np.arange(ow) + 0.5) * px
    for r0 in range(0, oh, 256):
        ys = N - (np.arange(r0, min(oh, r0 + 256)) + 0.5) * px
        gx, gy = np.meshgrid(xs, ys)
        uv = fwd(np.stack([gx.ravel(), gy.ravel()], 1))
        u, v = uv[:, 0].reshape(gx.shape), uv[:, 1].reshape(gx.shape)
        inside = (u >= x0) & (u <= x1 - 1) & (v >= y0) & (v <= y1 - 1)
        rgb = bilinear(img, u, v)
        blk = out[r0:r0 + gx.shape[0]]
        blk[..., :3] = np.clip(rgb + 0.5, 0, 255).astype(np.uint8)
        blk[..., 3] = np.where(inside, 255, 0)
        blk[~inside, :3] = 0
    dest = os.path.join(ROOT, overlay['file'])
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    write_rgba(out, dest)
    print(f'  wrote {os.path.relpath(dest, ROOT)} ({os.path.getsize(dest) // 1024} KB)')
    return overlay


def main():
    args = sys.argv[1:]
    fit_only = '--fit-only' in args
    check_dir = model = None
    if '--check' in args:
        check_dir = args[args.index('--check') + 1]
        args = [a for a in args if a != check_dir]
    if '--model' in args:
        model = args[args.index('--model') + 1]
        args = [a for a in args if a != model]
    ids = [a for a in args if not a.startswith('--')]
    cfgs = json.load(open(os.path.join(ROOT, 'tools', 'georef_points.json')))
    stations, names = load_stations()
    for mid, cfg in cfgs.items():
        if mid.startswith('_') or (ids and mid not in ids):
            continue
        if cfg.get('_superseded') and mid not in ids:  # warped by another tool now; only redo it when asked by name
            print(f'{mid}: skipped ({cfg["_superseded"]})')
            continue
        if model:
            cfg = dict(cfg, model=model)
        process(mid, cfg, stations, names, fit_only, check_dir)


if __name__ == '__main__':
    main()
