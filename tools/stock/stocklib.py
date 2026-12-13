"""Procedural rolling-stock builder for Blender (bpy + bmesh): Tube Time Machine's train models.

Every car is built from numbers in specs.py: a cross-section profile swept along the car, cut at
door and window edges, with doors and windows inset, a cab nose shaped by a height field, decals
(windscreens, lamps, displays) projected onto the nose, and bogies, couplers and underframe boxes.

Units are metres. +X is forward (the cab is at +X), +Y is left, +Z is up; the origin is the centre
of the car at rail-top level. glTF export turns Z-up into Y-up, so in three.js +X is still forward.

Colours live in a per-corner colour attribute ('Col', linear), so every car needs only four
materials (LOD0): paint, metal, glass and glow (the lit interior and lamps; exported unlit).
LOD1 uses one material: glow faces get a '_GLOW' vertex attribute of 1 instead.

These are original interpretations built from published dimensions and photographs. They carry
no logos, roundels or lettering.
"""
import math
import bmesh
from mathutils import Vector, Matrix

# --------------------------------------------------------------------------------- colours
def _lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def C(h):
    """'#rrggbb' (sRGB) -> linear RGBA tuple."""
    h = h.lstrip('#')
    return tuple(_lin(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (1.0,)


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(4))


MAT_PAINT, MAT_METAL, MAT_GLASS, MAT_GLOW = 0, 1, 2, 3
MAT_NAMES = ['paint', 'metal', 'glass', 'glow']

# face zones (an int layer); colours for the 'live' zones are worked out at the end from the livery
Z_FIXED, Z_BODY, Z_FLOOR, Z_WIN, Z_WFRAME, Z_DOOR, Z_DWIN, Z_DWFRAME, Z_GAP, Z_CAP = range(10)
GLOW_ZONES = (Z_WIN, Z_DWIN)

GLOW_LO = C('#3a3f4c')     # lit saloon seen through the lower part of a window (seats, people)
GLOW_HI = C('#fff3df')     # ... and the upper part (ceiling lights)


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


# --------------------------------------------------------------------------- interpolation
def pchip(pts, x):
    """Monotone cubic (Fritsch-Carlson) through pts [(x, y)] sorted by x; clamped outside."""
    n = len(pts)
    if x <= pts[0][0]:
        return pts[0][1]
    if x >= pts[-1][0]:
        return pts[-1][1]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]
    m = [0.0] * n
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        m[i] = 0.0 if d[i - 1] * d[i] <= 0 else (d[i - 1] + d[i]) / 2
    for i in range(n - 1):
        if d[i] == 0:
            m[i] = m[i + 1] = 0.0
            continue
        a, b = m[i] / d[i], m[i + 1] / d[i]
        s = a * a + b * b
        if s > 9:
            t = 3 / math.sqrt(s)
            m[i], m[i + 1] = t * a * d[i], t * b * d[i]
    i = max(j for j in range(n - 1) if xs[j] <= x)
    h = xs[i + 1] - xs[i]
    t = (x - xs[i]) / h
    h00 = 2 * t ** 3 - 3 * t ** 2 + 1
    h10 = t ** 3 - 2 * t ** 2 + t
    h01 = -2 * t ** 3 + 3 * t ** 2
    h11 = t ** 3 - t ** 2
    return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]


# -------------------------------------------------------------------------------- profile
class Profile:
    """Half-width of the car body as a function of height.

    zb..zw: the tumble-under (the skirt curving out to full width), zw..zs: the side (with an optional
    inward lean, 'taper'), zs..H: the roof, a superellipse of exponent p (2 ~ the round deep-tube roof,
    3-4 ~ the flatter sub-surface and main-line roofs with a tighter cant rail)."""

    def __init__(self, W, H, zb, zw, zs, hwB, taper=0.0, p=2.2):
        self.hw0, self.H, self.zb, self.zw, self.zs = W / 2, H, zb, zw, zs
        self.hwB, self.taper, self.p = hwB, taper, p

    def hw(self, z):
        if z <= self.zb:
            return self.hwB
        if z < self.zw:
            t = (z - self.zb) / (self.zw - self.zb)
            return self.hwB + (self.hw0 - self.hwB) * math.sin(t * math.pi / 2)
        if z <= self.zs:
            return self.hw0 - self.taper * (z - self.zw) / max(1e-6, self.zs - self.zw)
        if z >= self.H:
            return 0.0
        t = (z - self.zs) / (self.H - self.zs)
        return (self.hw0 - self.taper) * max(0.0, 1 - t ** self.p) ** (1 / self.p)

    def levels(self, feats, lod):
        """Profile heights, bottom to apex: the shape samples plus every feature height (door tops,
        window edges, livery lines...). Returns [(y, z)] for the right-hand side, ending at the apex."""
        cand = []
        if lod == 0:
            for i in range(4):
                cand.append((self.zb + (self.zw - self.zb) * i / 3, False))
            cand.append((self.zs, False))
            if self.zs - self.zw > 0.6:
                cand.append(((self.zs + self.zw) / 2, False))
        else:
            cand.append((self.zb, False))
        nr = 11 if lod == 0 else 3
        for i in range(1, nr):
            th = i / nr * math.pi / 2
            cand.append((self.zs + math.sin(th) ** (2 / self.p) * (self.H - self.zs), False))
        for z in feats:
            if self.zb + 0.005 < z < self.H - 0.01:
                cand.append((z, True))
        cand.sort()
        out = []
        for z, f in cand:
            if out and z - out[-1][0] < (0.012 if f and out[-1][1] else 0.03):
                if f and not out[-1][1]:
                    out[-1] = (z, f)
                elif f and out[-1][1] and abs(z - out[-1][0]) > 0.004:
                    out.append((z, f))
                continue
            out.append((z, f))
        pts = [(self.hw(z), z) for z, _ in out]
        pts.append((0.0, self.H))
        return pts


# ---------------------------------------------------------------------------- nose shape
class Nose:
    """The end of a car as a height field: x = x_end + dir * D(y, z).

    S: [(z, s)] the side silhouette (how far forward of x_end the end reaches at height z);
    rc: plan-view corner radius; bulge: extra forward bow at the centre line."""

    def __init__(self, prof, x_end, direction, S, rc=0.1, bulge=0.0, rc_top=None):
        self.prof, self.x_end, self.dir = prof, x_end, direction
        self.S = sorted(S)
        self.rc0, self.bulge = rc, bulge
        self.rc_top = rc_top

    def s(self, z):
        return pchip(self.S, z)

    def rc(self, z):
        hw = self.prof.hw(z)
        r = self.rc0
        if self.rc_top is not None and z > self.prof.zs:   # tighter corners up in the roof
            t = (z - self.prof.zs) / (self.prof.H - self.prof.zs)
            r = self.rc0 + (self.rc_top - self.rc0) * t
        return max(0.0, min(r, hw * 0.48, self.s(z) + 0.0))

    def x(self, y, z):
        """x of the nose surface at (y, z); |y| is clamped to the half-width there."""
        hw = self.prof.hw(z)
        rc = self.rc(z)
        s = self.s(z)
        ay = min(abs(y), hw)
        core = hw - rc
        if ay <= core or rc <= 1e-6:
            u = ay / core if core > 1e-6 else 0.0
            d = s + self.bulge * (1 - u * u) * (hw / self.prof.hw0)
        else:
            q = (ay - core) / rc
            d = s - rc + rc * math.sqrt(max(0.0, 1 - q * q))
        return self.x_end + self.dir * max(0.004, d)

    def perimeter_x(self, z):
        return self.x(self.prof.hw(z), z)


# ------------------------------------------------------------------------------- builder
class Builder:
    def __init__(self, lod):
        self.lod = lod
        self.bm = bmesh.new()
        self.col = self.bm.loops.layers.float_color.new('Col')
        self.zone = self.bm.faces.layers.int.new('zone')
        self.oid = self.bm.faces.layers.int.new('oid')
        self.glowl = self.bm.verts.layers.float.new('_GLOW') if lod == 1 else None

    # ---- low level
    def _orient(self, f, ref):
        f.normal_update()
        if f.normal.dot(f.calc_center_median() - Vector(ref)) < 0:
            f.normal_flip()

    def paint(self, f, colour, mat=MAT_PAINT, zone=Z_FIXED):
        f.material_index = mat
        f[self.zone] = zone
        for l in f.loops:
            l[self.col] = colour

    def poly(self, pts, colour, mat=MAT_PAINT, ref=None, zone=Z_FIXED):
        vs = [self.bm.verts.new(p) for p in pts]
        f = self.bm.faces.new(vs)
        if ref is not None:
            self._orient(f, ref)
        self.paint(f, colour, mat, zone)
        return f

    def _faces_of(self, verts):
        vs = set(verts)
        return list({f for v in verts for f in v.link_faces if all(x in vs for x in f.verts)})

    def box(self, c, size, colour, mat=MAT_PAINT, rot=None):
        M = Matrix.Translation(Vector(c))
        if rot is not None:
            M = M @ rot
        M = M @ Matrix.Diagonal((size[0], size[1], size[2], 1))
        r = bmesh.ops.create_cube(self.bm, size=1.0, matrix=M)
        for f in self._faces_of(r['verts']):
            self.paint(f, colour, mat)

    def cyl(self, c, axis, r, length, colour, mat=MAT_PAINT, seg=12, r2=None, caps=True):
        """Cylinder (or cone with r2) centred at c, along axis 'x', 'y' or 'z' (or a Matrix)."""
        if isinstance(axis, Matrix):
            R = axis
        else:
            R = {'z': Matrix.Identity(4), 'x': Matrix.Rotation(math.pi / 2, 4, 'Y'),
                 'y': Matrix.Rotation(math.pi / 2, 4, 'X')}[axis]
        M = Matrix.Translation(Vector(c)) @ R
        res = bmesh.ops.create_cone(self.bm, cap_ends=caps, cap_tris=False, segments=seg,
                                    radius1=r, radius2=r if r2 is None else r2, depth=length, matrix=M)
        for f in self._faces_of(res['verts']):
            self.paint(f, colour, mat)

    def sphere(self, c, r, colour, mat=MAT_PAINT, seg=10, scale=(1, 1, 1)):
        M = Matrix.Translation(Vector(c)) @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1))
        res = bmesh.ops.create_uvsphere(self.bm, u_segments=seg, v_segments=max(4, seg // 2), radius=r, matrix=M)
        for f in self._faces_of(res['verts']):
            self.paint(f, colour, mat)

    # ---- body sweep
    def sweep(self, prof_pts, rings_x, zmid, xlim):
        """Sweep the profile through rings. rings_x[i] is a list of x per profile row (len = rows).
        Returns the grid of verts [ring][k] and faces [(i, k, face)]."""
        n = len(prof_pts) - 1
        ring_pts = [(y, z, j) for j, (y, z) in enumerate(prof_pts)]
        ring_pts += [(-prof_pts[j][0], prof_pts[j][1], j) for j in range(n - 1, -1, -1)]
        R = len(ring_pts)
        grid = []
        for xs in rings_x:
            grid.append([self.bm.verts.new((xs[j], y, z)) for (y, z, j) in ring_pts])
        faces = []
        for i in range(len(rings_x) - 1):
            for k in range(R):
                k2 = (k + 1) % R
                vs = (grid[i][k], grid[i + 1][k], grid[i + 1][k2], grid[i][k2])
                f = self.bm.faces.new(vs)
                cx = sum(v.co.x for v in vs) / 4
                ref = (max(xlim[0], min(xlim[1], cx)), 0.0, zmid)
                self._orient(f, ref)
                faces.append((i, k, f))
        return grid, faces, ring_pts

    def cap(self, nose, prof_pts, perim, ucols, ncorner, zmid):
        """The end surface, a grid over the profile rows; perim[j] are the verts of the body's last ring
        on the right side (row j) and perimL[j] on the left. Returns faces."""
        n = len(prof_pts) - 1
        rows = []
        for j, (hw, z) in enumerate(prof_pts):
            rc = nose.rc(z) if j < n else 0.0
            core = max(0.0, hw - rc)
            row = []
            # left perimeter ... centre ... right perimeter
            ph = [math.pi / 2 * (1 - i / ncorner) for i in range(ncorner + 1)]   # 90deg (side) .. 0 (front)
            left = []
            for a in ph:
                y = -(core + rc * math.sin(a))
                left.append((y, z))
            mid = [(u * core, z) for u in ucols if -1 < u < 1]
            right = [(-y, z) for (y, z) in reversed(left)]
            for (y, zz) in left + mid + right:
                row.append((nose.x(y, zz), y, zz))
            rows.append(row)
        ncol = len(rows[0])
        verts = []
        for j, row in enumerate(rows):
            vr = []
            for c, p in enumerate(row):
                if c == 0:
                    vr.append(perim['L'][j])
                elif c == ncol - 1:
                    vr.append(perim['R'][j])
                else:
                    vr.append(self.bm.verts.new(p))
            verts.append(vr)
        ref = (nose.x_end - nose.dir * 2.0, 0.0, zmid)
        faces = []
        for j in range(n):
            for c in range(ncol - 1):
                vs = [verts[j][c], verts[j][c + 1], verts[j + 1][c + 1], verts[j + 1][c]]
                # collapse coincident verts at the apex row
                uniq = []
                for v in vs:
                    if all((v.co - u.co).length > 1e-6 for u in uniq):
                        uniq.append(v)
                if len(uniq) < 3:
                    continue
                try:
                    f = self.bm.faces.new(uniq)
                except ValueError:
                    continue
                self._orient(f, ref)
                f[self.zone] = Z_CAP
                faces.append(f)
        # bottom: close the underside of the nose
        bot = verts[0]
        if len(bot) >= 3:
            try:
                f = self.bm.faces.new(bot)
                f.normal_update()
                if f.normal.z > 0:
                    f.normal_flip()
                f[self.zone] = Z_FLOOR
                faces.append(f)
            except ValueError:
                pass
        return faces

    def decal(self, nose, y0, y1, z0, z1, colour, mat=MAT_PAINT, r=0.0, off=0.006, rings=3, seg=4, glow=False):
        """A rounded rectangle lying on the nose surface, raised by `off` along +x*dir. Built as a regular
        grid (corners pulled onto quarter circles) so smooth normals stay clean and reflections don't crumple."""
        cy, cz = (y0 + y1) / 2, (z0 + z1) / 2
        hy, hz = (y1 - y0) / 2, (z1 - z0) / 2
        r = min(r, hy, hz)
        step = 0.09 if self.lod == 0 else 0.4
        nu = max(2, int(math.ceil(2 * hy / step)))
        nv = max(2, int(math.ceil(2 * hz / step)))
        if r >= min(hy, hz) - 1e-6:           # round lamps: an even grid maps neatly onto a disc
            nu = nv = max(nu, nv, 4 if self.lod == 0 else 2)
        def P(u, v):
            py, pz = u * hy, v * hz
            if r > 1e-6 and abs(py) > hy - r and abs(pz) > hz - r:
                a = (abs(py) - (hy - r)) / r
                b = (abs(pz) - (hz - r)) / r
                a2, b2 = a * math.sqrt(max(0.0, 1 - b * b / 2)), b * math.sqrt(max(0.0, 1 - a * a / 2))
                py = math.copysign(hy - r + a2 * r, py)
                pz = math.copysign(hz - r + b2 * r, pz)
            y, z = cy + py, cz + pz
            lim = nose.prof.hw(z) - 0.5 * nose.rc(z)        # don't wrap far round the corner (it folds)
            if abs(y) > lim:
                y = math.copysign(max(0.0, lim), y)
            return (nose.x(y, z) + nose.dir * off, y, z)
        grid = [[self.bm.verts.new(P(-1 + 2 * i / nu, -1 + 2 * j / nv)) for j in range(nv + 1)] for i in range(nu + 1)]
        ref = (nose.x_end - nose.dir * 3.0, cy * 0.5, cz)
        faces = []
        for i in range(nu):
            for j in range(nv):
                vs = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]
                uniq = []
                for v in vs:
                    if all((v.co - w.co).length > 1e-7 for w in uniq):
                        uniq.append(v)
                if len(uniq) < 3:
                    continue
                f = self.bm.faces.new(uniq)
                self._orient(f, ref)
                self.paint(f, colour, mat)
                faces.append(f)
        if glow and self.glowl is not None:
            for f in faces:
                for v in f.verts:
                    v[self.glowl] = 1.0
        return faces

    def finish(self):
        bm = self.bm
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
        return bm


# -------------------------------------------------------------------------- car openings
class Opening:
    def __init__(self, kind, x0, x1, z0, z1, oid, parent=None, colour=None):
        self.kind, self.x0, self.x1, self.z0, self.z1, self.oid = kind, x0, x1, z0, z1, oid
        self.parent, self.colour = parent, colour

    def has(self, x, z):
        return self.x0 < x < self.x1 and self.z0 < z < self.z1


def plan_openings(spec, part, xr, xf, cab_back, lod=0):
    """Doors, door windows and windows along one side of a car. At LOD1 a door is one opening (its
    window a band across it) and the windows of each bay merge into one lit band."""
    D, Wn = spec['door'], spec['win']
    ops = []
    oid = 0
    doors = []
    for (kind, xc) in spec['cars'][part]['layout']:
        w = D['double'] if kind == 'D' else D['single'] if kind == 'S' else D.get('cab', 0.62)
        doors.append((kind, xc - w / 2, xc + w / 2))
    doors.sort(key=lambda d: d[1])
    leaves = []
    for (kind, a, b) in doors:
        if kind == 'D' and lod == 0:
            m = (a + b) / 2
            leaves += [('leaf', a, m, kind), ('leaf', m, b, kind)]
        else:
            leaves.append(('leaf', a, b, kind))
    z0d, z1d = D['z0'], D['z1']
    wz0, wz1 = D.get('win', (Wn['z0'], Wn['z1']))
    if lod == 1:
        for (_, a, b, kind) in leaves:
            oid += 1
            leaf = Opening('cabdoor' if kind == 'C' else 'door', a, b, z0d, z1d, oid)
            ops.append(leaf)
            if kind != 'C':
                oid += 1
                ops.append(Opening('doorwin', a, b, wz0, wz1, oid, parent=leaf))
        leaves = []
    for (_, a, b, kind) in leaves:
        oid += 1
        leaf = Opening('cabdoor' if kind == 'C' else 'door', a, b, z0d, (D.get('cab_z1', z1d) if kind == 'C' else z1d), oid)
        ops.append(leaf)
        oid += 1
        mo, mi = D.get('win_margin', 0.1), D.get('win_inner', 0.07)
        if kind == 'D':
            # the margin is narrower where the two leaves meet
            is_first = any(abs(a - d[1]) < 1e-6 for d in doors)
            x0w, x1w = (a + mo, b - mi) if is_first else (a + mi, b - mo)
        else:
            x0w, x1w = a + mo, b - mo
        if x1w - x0w > 0.15:
            dz0 = D.get('cab_win', (wz0, wz1))[0] if kind == 'C' else wz0
            dz1 = D.get('cab_win', (wz0, wz1))[1] if kind == 'C' else wz1
            ops.append(Opening('doorwin', x0w, x1w, dz0, dz1, oid, parent=leaf))
    # windows between door openings (not in the cab, nor at the very car ends)
    limit = cab_back if cab_back is not None else xf - Wn.get('end', 0.45)
    edges = [xr + Wn.get('end', 0.45)]
    for (kind, a, b) in doors:
        if kind != 'C' and b < limit:
            edges += [a, b]
    edges.append(limit)
    pil = Wn['pillar']
    for i in range(0, len(edges) - 1, 2):
        a, b = edges[i] + pil, edges[i + 1] - pil
        avail = b - a
        if avail < Wn['min']:
            continue
        n = max(1, round(avail / Wn['max'] + 0.2))
        w = (avail - (n - 1) * pil) / n
        while w > Wn['max'] * 1.15:
            n += 1
            w = (avail - (n - 1) * pil) / n
        if lod == 1:
            n, w = 1, avail
        for k in range(n):
            oid += 1
            x0 = a + k * (w + pil)
            ops.append(Opening('window', x0, x0 + w, Wn['z0'], Wn['z1'], oid))
    # extra openings (e.g. the cab side window) from the spec
    for ex in spec['cars'][part].get('extra', []):
        oid += 1
        ops.append(Opening(ex['kind'], ex['x0'], ex['x1'], ex['z0'], ex['z1'], oid, colour=ex.get('colour')))
    return ops


# ------------------------------------------------------------------------------- the car
def build_car(spec, part, lod):
    """Build one car ('cab' or 'middle') at LOD 0 or 1. Returns the Builder."""
    if 'custom' in spec:
        return spec['custom'](spec, part, lod)
    B = Builder(lod)
    car = spec['cars'][part]
    L = car['L']
    P = spec['prof']
    prof = Profile(spec['W'], spec['H'], P['zb'], P['zw'], P['zs'], P['hwB'], P.get('taper', 0.0), P.get('p', 2.2))
    liv = spec['livery']
    gapE = spec.get('end_gap', 0.25)
    is_cab = part == 'cab' and spec.get('cab')
    cabS = spec['cab']['S'] if is_cab else None
    x_rear = -L / 2 + gapE
    if is_cab:
        smax = max(s for _, s in cabS)
        x_front = L / 2 - spec['cab'].get('front_gap', 0.12) - smax
    else:
        x_front = L / 2 - gapE
    cab_back = (x_front - spec['cab']['len']) if is_cab else None
    ops = plan_openings(spec, part, x_rear, x_front, cab_back, lod)

    # ---- heights the profile must have
    D, Wn = spec['door'], spec['win']
    feats = {D['z0'], D['z1'], Wn['z0'], Wn['z1']}
    feats |= set(D.get('win', ()))
    for o in ops:
        feats |= {o.z0, o.z1}
    for k in ('skirt_top', 'roof_z', 'band0', 'band1', 'stripe0', 'stripe1'):
        if liv.get(k) is not None:
            feats.add(liv[k])
    if is_cab:
        for z in spec['cab'].get('rows', []):
            feats.add(z)
        for z0, z1, _ in spec['cab'].get('bands', []):
            feats |= {z0, z1}
    if lod == 1:
        # fewer rows: keep the essentials
        keep = {D['z1'], Wn['z0'], Wn['z1'], liv.get('skirt_top'), liv.get('roof_z'), liv.get('band0'), liv.get('band1')}
        if is_cab:
            keep |= set(spec['cab'].get('rows1', []))
        feats = {z for z in feats if z in keep and z is not None}
    pts = prof.levels(sorted(feats), lod)
    n = len(pts) - 1

    # ---- stations along x
    st = {x_rear, x_front}
    for o in ops:
        if lod == 1 and o.kind == 'doorwin':
            continue
        st |= {o.x0, o.x1}
    wrap = liv.get('front_wrap')
    if is_cab and wrap:
        st.add(x_front - wrap)
    st = sorted(st)
    merged = []
    for x in st:
        if not merged or x - merged[-1] > 0.008:
            merged.append(x)
    st = merged
    rings = [[x] * (n + 1) for x in st]
    noseF = noseR = None
    zmid = (P['zb'] + spec['H']) / 2
    if is_cab:
        cb = spec['cab']
        noseF = Nose(prof, x_front, 1, cabS, cb.get('rc', 0.2), cb.get('bulge', 0.0), cb.get('rc_top'))
        rings.append([noseF.perimeter_x(z) for (_, z) in pts])
    endS = spec.get('end_S', [(0.0, 0.03), (spec['H'], 0.03)])
    noseR = Nose(prof, x_rear, -1, endS, spec.get('end_rc', 0.05), 0.0)
    rings.insert(0, [noseR.perimeter_x(z) for (_, z) in pts])
    if not is_cab:
        noseF = Nose(prof, x_front, 1, endS, spec.get('end_rc', 0.05), 0.0)
        rings.append([noseF.perimeter_x(z) for (_, z) in pts])
    grid, faces, ring_pts = B.sweep(pts, rings, zmid, (x_rear + 1.0, x_front - 1.0))
    R = len(ring_pts)

    # ---- classify side faces
    by_oid = {o.oid: o for o in ops}
    for (i, k, f) in faces:
        if k == R - 1:
            f[B.zone] = Z_FLOOR
            continue
        cx = (rings[i][0] + rings[i + 1][0]) / 2 if 0 < i < len(rings) - 2 else None
        ja, jb = ring_pts[k][2], ring_pts[(k + 1) % R][2]
        cz = (pts[ja][1] + pts[jb][1]) / 2
        f[B.zone] = Z_BODY
        f[B.oid] = 0
        if cx is None:
            continue
        hit = None
        for o in ops:
            if o.kind == 'doorwin' and o.has(cx, cz):
                hit = o
                break
        if hit is None:
            for o in ops:
                if o.kind in ('door', 'cabdoor', 'window', 'cabwin', 'louvre') and o.has(cx, cz):
                    hit = o
                    break
        if hit is None:
            continue
        f[B.oid] = hit.oid
        f[B.zone] = {'doorwin': Z_DWIN, 'door': Z_DOOR, 'cabdoor': Z_DOOR, 'window': Z_WIN,
                     'cabwin': Z_WIN, 'louvre': Z_BODY}[hit.kind]
        if hit.kind == 'cabwin' and hit.colour:
            f[B.zone] = Z_FIXED
            B.paint(f, C(hit.colour), MAT_GLASS)
        if hit.kind == 'louvre':
            f[B.zone] = Z_FIXED
            B.paint(f, C(liv.get('louvre', '#2b2e33')))
    # ---- end surfaces
    def perim(ring):
        # ring order: right side rows 0..n (n = apex), then the left side rows n-1..0 (k = 2n - j)
        Rr = [grid[ring][j] for j in range(n + 1)]
        Ll = [grid[ring][2 * n - j] for j in range(n)] + [grid[ring][n]]
        return {'R': Rr, 'L': Ll}
    ucolsF = [-0.85, -0.6, -0.35, -0.12, 0.12, 0.35, 0.6, 0.85] if lod == 0 else [-0.55, 0.0, 0.55]
    if is_cab:
        extra = spec['cab'].get('ucols')
        if extra:
            ucolsF = sorted(set(ucolsF) | set(extra) | {-u for u in extra}) if lod == 0 else sorted(set(spec['cab'].get('ucols1', ucolsF)))
    capF = set(B.cap(noseF, pts, perim(len(rings) - 1), ucolsF, 4 if lod == 0 else 1, zmid))
    capR = set(B.cap(noseR, pts, perim(0), [-0.5, 0.0, 0.5] if lod == 0 else [0.0], 2 if lod == 0 else 1, zmid))

    # ---- insets (LOD0): windows recessed, doors outlined, door windows recessed
    if lod == 0:
        groups = {}
        for f in B.bm.faces:
            if f[B.zone] in (Z_WIN, Z_DOOR, Z_DWIN):
                groups.setdefault(f[B.oid], []).append(f)
        # door leaves first (their windows sit inside them)
        for oidv, fs in sorted(groups.items()):
            o = by_oid.get(oidv)
            if o is None or o.kind not in ('door', 'cabdoor'):
                continue
            leaf_faces = fs + [g for ov, gs in groups.items() if by_oid.get(ov) and by_oid[ov].parent is o for g in gs]
            r = bmesh.ops.inset_region(B.bm, faces=leaf_faces, thickness=D.get('gap', 0.014),
                                       depth=D.get('ext', 0.0), use_even_offset=True, use_boundary=True)
            for g in r['faces']:
                g[B.zone] = Z_GAP
        for oidv, fs in sorted(groups.items()):
            o = by_oid.get(oidv)
            if o is None or o.kind not in ('window', 'cabwin', 'doorwin'):
                continue
            if o.kind == 'doorwin':
                th, dp = D.get('win_frame', 0.03), -D.get('win_recess', 0.02)
                z_rim = Z_DWFRAME
            else:
                th, dp = Wn.get('frame', 0.035), -Wn.get('recess', 0.035)
                z_rim = Z_WFRAME
            r = bmesh.ops.inset_region(B.bm, faces=fs, thickness=th, depth=dp, use_even_offset=True, use_boundary=True)
            for g in r['faces']:
                g[B.zone] = z_rim
                g[B.oid] = oidv

    # ---- paint the live zones
    skirt_top = liv.get('skirt_top')
    roof_z = liv.get('roof_z')
    band = (liv.get('band0'), liv.get('band1'))
    stripe = (liv.get('stripe0'), liv.get('stripe1'))
    front_x = (x_front - wrap) if (is_cab and wrap) else None
    for f in B.bm.faces:
        zn = f[B.zone]
        if zn == Z_FIXED:
            continue
        c = f.calc_center_median()
        o = by_oid.get(f[B.oid])
        in_front = front_x is not None and c.x > front_x - 1e-4
        if zn == Z_FLOOR:
            B.paint(f, C(liv.get('floor', '#1c1d20')), MAT_PAINT, Z_FLOOR)
        elif zn in GLOW_ZONES:
            z0 = o.z0 if o else Wn['z0']
            z1 = o.z1 if o else Wn['z1']
            f.material_index = MAT_GLOW
            for l in f.loops:
                t = smoothstep((l.vert.co.z - z0) / max(0.05, z1 - z0) * 2.0 - 0.55)
                l[B.col] = mix(GLOW_LO, GLOW_HI, t)
            if B.glowl is not None:
                for v in f.verts:
                    v[B.glowl] = 1.0
        elif zn == Z_WFRAME:
            B.paint(f, C(liv.get('wframe', '#1a1a1c')), MAT_PAINT, zn)
        elif zn == Z_DWFRAME:
            B.paint(f, C(liv.get('dwframe', liv.get('wframe', '#1a1a1c'))), MAT_PAINT, zn)
        elif zn == Z_GAP:
            B.paint(f, C(liv.get('gap', '#151515')), MAT_PAINT, zn)
        elif zn == Z_DOOR:
            colour = liv['front'] if (o and o.kind == 'cabdoor') else liv['door']
            if liv.get('door_lower') and c.z < liv['door_lower'][0]:
                colour = liv['door_lower'][1]
            B.paint(f, C(colour), MAT_PAINT, zn)
        elif zn == Z_CAP:
            if f in capF and is_cab:
                colour = liv['front']
                for z0, z1, cc in spec['cab'].get('bands', []):
                    if z0 <= c.z <= z1:
                        colour = cc
                B.paint(f, C(colour), MAT_PAINT, zn)
            else:
                B.paint(f, C(liv.get('end', liv['body'])), liv.get('body_mat', MAT_PAINT), zn)
        else:   # body
            colour, mat = liv['body'], liv.get('body_mat', MAT_PAINT)
            if band[0] is not None and band[0] <= c.z <= band[1]:
                colour = liv['band']
            if stripe[0] is not None and stripe[0] <= c.z <= stripe[1]:
                colour = liv['stripe']
            if skirt_top is not None and c.z < skirt_top:
                colour, mat = liv['skirt'], MAT_PAINT
            if roof_z is not None and c.z > roof_z:
                colour, mat = liv['roof'], liv.get('roof_mat', MAT_PAINT)
            if in_front:
                colour, mat = liv['front'], MAT_PAINT
                for z0, z1, cc in spec['cab'].get('side_bands', spec['cab'].get('bands', [])):
                    if z0 <= c.z <= z1:
                        colour = cc
                if roof_z is not None and c.z > roof_z and liv.get('cab_roof'):
                    colour = liv['cab_roof']
            B.paint(f, C(colour), mat, zn)

    # ---- nose decals (windscreens, lamps, displays...)
    if is_cab:
        for d in spec['cab'].get('decals', []):
            if lod == 1 and not d.get('lod1', False):
                continue
            ys = [(d['y0'], d['y1'])]
            if d.get('mirror'):
                ys.append((-d['y1'], -d['y0']))
            mat = {'paint': MAT_PAINT, 'metal': MAT_METAL, 'glass': MAT_GLASS, 'glow': MAT_GLOW}[d.get('mat', 'paint')]
            for (a, b) in ys:
                B.decal(noseF, a, b, d['z0'], d['z1'], C(d['c']), mat, d.get('r', 0.0),
                        d.get('off', 0.006) * (1 if lod == 0 else 2.5), d.get('rings', 3), d.get('seg', 4),
                        glow=(mat == MAT_GLOW))
    # end decals on plain ends (end-door windows etc.)
    for endnose, which in ((noseR, 'rear'), (None if is_cab else noseF, 'front')):
        if endnose is None or lod == 1:
            continue
        for d in spec.get('end_decals', []):
            mat = {'paint': MAT_PAINT, 'metal': MAT_METAL, 'glass': MAT_GLASS, 'glow': MAT_GLOW}[d.get('mat', 'paint')]
            B.decal(endnose, d['y0'], d['y1'], d['z0'], d['z1'], C(d['c']), mat, d.get('r', 0.0), d.get('off', 0.006))

    # ---- running gear and underframe
    running_gear(B, spec, part, L, x_rear, x_front, lod, is_cab, noseF)
    for fn in spec.get('extras', []):
        fn(B, spec, part, lod, dict(L=L, x_rear=x_rear, x_front=x_front, nose=noseF, prof=prof, is_cab=is_cab))
    return B


def running_gear(B, spec, part, L, x_rear, x_front, lod, is_cab, noseF):
    bg = spec['bogie']
    rw = bg['wheel'] / 2
    wb = bg['wb']
    yw = 0.745
    dark = C(bg.get('colour', '#26282b'))
    steel = C('#8d9096')
    under = C(spec['livery'].get('under', '#2d2f33'))
    zb = spec['prof']['zb']
    centres = bg.get('centres') or [-(L / 2 - bg['inset']), L / 2 - bg['inset']]
    if isinstance(centres, dict):
        centres = centres[part]
    for xc in centres:
        if lod == 0:
            for sx in (-wb / 2, wb / 2):
                for sy in (-1, 1):
                    B.cyl((xc + sx, sy * yw, rw), 'y', rw, 0.13, steel, MAT_METAL, seg=16)
                    B.cyl((xc + sx, sy * (yw + 0.075), rw), 'y', rw * 0.62, 0.03, dark, MAT_PAINT, seg=12)
                    B.box((xc + sx, sy * 0.99, rw), (0.34, 0.16, 0.26), dark)          # axle box
                    B.cyl((xc + sx, sy * 0.99, rw + 0.24), 'z', 0.085, 0.22, C('#3a3c40'), MAT_PAINT, seg=8)  # spring
                B.cyl((xc + sx, 0, rw), 'y', 0.07, 1.5, dark, MAT_METAL, seg=8)
            for sy in (-1, 1):
                B.box((xc, sy * 0.99, rw + 0.08), (wb + 0.75, 0.13, 0.24), dark)     # side frame
                B.box((xc, sy * 0.86, rw - 0.02), (0.36, 0.2, 0.3), C('#3b3d42'))  # brake unit
                if bg.get('shoes'):
                    B.box((xc + wb / 2 * 0.0, sy * (yw + 0.47), 0.09), (0.32, 0.12, 0.05), C('#4a4135'))
                    B.box((xc, sy * (yw + 0.33), 0.2), (0.12, 0.3, 0.06), dark)
            B.box((xc, 0, rw + 0.16), (0.55, 1.85, 0.2), dark)                          # bolster
        else:
            for sy in (-1, 1):
                B.box((xc, sy * 0.86, rw + 0.02), (wb + 0.75, 0.32, rw * 2 + 0.05), dark)
            B.box((xc, 0, rw + 0.12), (0.6, 1.4, 0.18), dark)
    # underframe equipment between the bogies
    a = centres[0] + wb / 2 + 0.7
    b = centres[-1] - wb / 2 - 0.7
    if b - a > 1.0:
        top = zb + 0.02
        h = bg.get('equip_h', 0.42)
        if lod == 0:
            n = max(2, int((b - a) / 2.2))
            span = (b - a) / n
            for i in range(n):
                x0 = a + i * span + 0.12
                w = span - 0.24
                hh = h * (0.75 + 0.25 * ((i * 7) % 3) / 2)
                B.box((x0 + w / 2, 0, top - hh / 2), (w, bg.get('equip_w', 2.0), hh), under)
                for r in range(3):
                    B.box((x0 + w * (0.25 + r * 0.25), 0, top - hh - 0.012), (0.05, bg.get('equip_w', 2.0) * 0.9, 0.025), C('#1f2124'))
        else:
            B.box(((a + b) / 2, 0, top - h * 0.45), (b - a, bg.get('equip_w', 2.0), h * 0.9), under)
    # couplers
    cz = spec.get('coupler_z', 0.56)
    ends = [(x_rear, -1, L / 2)]
    ends.append((x_front, 1, L / 2))
    for (xe, dr, half) in ends:
        tip = dr * half
        cab_end = is_cab and dr > 0
        root = xe if not cab_end else xe + dr * max(0.0, (noseF.s(cz) if noseF else 0) - 0.05)
        length = abs(tip - root)
        if length < 0.02:
            continue
        mid = (root + tip) / 2
        if lod == 0:
            B.box((mid, 0, cz), (length, 0.16, 0.13), C('#2a2b2e'))
            if cab_end:
                B.box((tip - dr * 0.11, 0, cz), (0.22, 0.34, 0.3), C('#3a3b3e'))
                B.box((tip - dr * 0.012, 0, cz), (0.024, 0.26, 0.22), steel, MAT_METAL)
            else:
                B.box((tip - dr * 0.05, 0, cz), (0.1, 0.24, 0.2), C('#3a3b3e'))
        else:
            B.box((mid, 0, cz), (length, 0.28 if cab_end else 0.16, 0.2), C('#2a2b2e'))
    # gangway bellows between cars (sub-surface, main line)
    gw = spec.get('gangway')
    if gw:
        for (xe, dr) in ((x_rear, -1), (x_front, 1)):
            if is_cab and dr > 0:
                continue
            ext = L / 2 - abs(xe) + 0.002
            z0 = spec['door']['z0'] - 0.05
            B.box((xe + dr * ext / 2, 0, z0 + gw['h'] / 2), (ext, gw['w'], gw['h']), C('#1b1c1e'))
            if lod == 0:
                for k in range(1, 4):
                    B.box((xe + dr * ext * k / 4, 0, z0 + gw['h'] / 2), (0.025, gw['w'] + 0.06, gw['h'] + 0.06), C('#121314'))
