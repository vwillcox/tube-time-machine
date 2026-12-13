"""Hand-built Victorian trains for stocklib: the Metropolitan Railway's steam trains (1863-1905) and the
City & South London Railway's electric locomotives and 'padded cell' carriages (1890-1924).

The modern cars are swept profiles (stocklib.build_car); these are assembled from boxes, cylinders and
extruded outlines instead. Part 'cab' is the locomotive and 'middle' a carriage (formation 'loco').
Met A class figures are the published ones (5 ft 9 in drivers, 3 ft bogie wheels, standard gauge);
everything else is read off photographs. Original interpretations: no lettering, numbers or crests.
Same axes as stocklib: metres, +X forward, +Z up, origin at rail-top level under the vehicle centre.
"""
import math
from mathutils import Vector, Matrix
from stocklib import Builder, C, mix, smoothstep, MAT_PAINT, MAT_METAL, MAT_GLASS, MAT_GLOW

WARM = (C('#3a2a1c'), C('#ffd08a'))      # gas-lit compartments
ELEC = (C('#3b362c'), C('#fff0cf'))      # early electric light
FIRE = (C('#5a1a05'), C('#ffa040'))      # the firebox door
LAMP = (C('#fff0d0'), C('#fffaf0'))
TAIL = (C('#6a0805'), C('#ff3a24'))
STEEL, BRASS, COPPER = C('#8d9096'), C('#c9a24a'), C('#b8693a')
GLASS = C('#0e1114')


class H(Builder):
    """stocklib.Builder plus the shapes the Victorian trains need."""

    def lit(self, f, z0, z1, tone):
        f.material_index = MAT_GLOW
        for l in f.loops:
            t = smoothstep((l.vert.co.z - z0) / max(0.05, z1 - z0) * 2.0 - 0.55)
            l[self.col] = mix(tone[0], tone[1], t)
        if self.glowl is not None:
            for v in f.verts:
                v[self.glowl] = 1.0

    def side(self, x0, x1, z0, z1, y, colour, mat=MAT_PAINT, glow=None):
        """A rectangle on both sides of the vehicle at |y|, facing out."""
        for s in (-1, 1):
            f = self.poly([(x0, s * y, z0), (x1, s * y, z0), (x1, s * y, z1), (x0, s * y, z1)], colour, mat,
                          ref=((x0 + x1) / 2, 0, (z0 + z1) / 2))
            if glow:
                self.lit(f, z0, z1, glow)

    def end(self, x, y0, y1, z0, z1, d, colour, mat=MAT_PAINT, glow=None):
        """A rectangle across the vehicle at x, facing +x (d=1) or -x (d=-1)."""
        f = self.poly([(x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1)], colour, mat,
                      ref=(x - d, (y0 + y1) / 2, (z0 + z1) / 2))
        if glow:
            self.lit(f, z0, z1, glow)

    def lines(self, x0, x1, z0, z1, y, w, colour):
        """A lining (or moulding) frame: four thin strips on both sides."""
        for a0, a1, b0, b1 in ((x0, x1, z0, z0 + w), (x0, x1, z1 - w, z1), (x0, x0 + w, z0 + w, z1 - w), (x1 - w, x1, z0 + w, z1 - w)):
            self.side(a0, a1, b0, b1, y, colour)

    def extrude(self, pts, vec, colour, mat=MAT_PAINT):
        """A closed prism: the convex planar outline pts (3D) pushed along vec."""
        v = Vector(vec)
        a = [self.bm.verts.new(p) for p in pts]
        b = [self.bm.verts.new(Vector(p) + v) for p in pts]
        c = sum((Vector(p) for p in pts), Vector()) / len(pts) + v / 2
        for i in range(len(pts)):
            j = (i + 1) % len(pts)
            f = self.bm.faces.new((a[i], a[j], b[j], b[i]))
            self._orient(f, c)
            self.paint(f, colour, mat)
        for ring in (a, b):
            f = self.bm.faces.new(ring)
            self._orient(f, c)
            self.paint(f, colour, mat)

    def arch(self, x0, x1, half, z0, rise, colour, n):
        """A shallow arched roof from x0 to x1."""
        pts = [(x0, half * math.cos(math.pi * i / n), z0 + rise * math.sin(math.pi * i / n)) for i in range(n + 1)]
        self.extrude(pts, (x1 - x0, 0, 0), colour)

    def pipe(self, p0, p1, r, colour, mat=MAT_PAINT, seg=8):
        p0, p1 = Vector(p0), Vector(p1)
        d = p1 - p0
        R = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
        self.cyl((p0 + p1) / 2, R, r, d.length, colour, mat, seg=seg)

    def ring(self, c, r0, r1, depth, colour, mat=MAT_PAINT, seg=24):
        """An annulus round the y axis (a wheel tyre)."""
        cx, cy, cz = c
        def circ(r, y):
            return [self.bm.verts.new((cx + r * math.cos(2 * math.pi * i / seg), y, cz + r * math.sin(2 * math.pi * i / seg)))
                    for i in range(seg)]
        oa, ob, ia, ib = circ(r1, cy - depth / 2), circ(r1, cy + depth / 2), circ(r0, cy - depth / 2), circ(r0, cy + depth / 2)
        for i in range(seg):
            j = (i + 1) % seg
            a = 2 * math.pi * (i + 0.5) / seg
            far = (cx + 3 * r1 * math.cos(a), cy, cz + 3 * r1 * math.sin(a))
            for q, ref in (((oa[i], oa[j], ob[j], ob[i]), c), ((ia[i], ia[j], ib[j], ib[i]), far),
                           ((oa[i], oa[j], ia[j], ia[i]), (cx, cy + 1, cz)), ((ob[i], ob[j], ib[j], ib[i]), (cx, cy - 1, cz))):
                f = self.bm.faces.new(q)
                self._orient(f, ref)
                self.paint(f, colour, mat)

    def wheel(self, x, y, r, centre, spokes=12, web=None, depth=0.13):
        """A wheel on the rail at (x, y): steel tyre, then spokes (or a disc) and a boss."""
        s = 1 if y > 0 else -1
        if self.lod == 1:
            self.cyl((x, y, r), 'y', r, depth, STEEL, MAT_METAL, seg=8)
            return
        self.ring((x, y, r), r * 0.86, r, depth, STEEL, MAT_METAL)
        if spokes:
            self.cyl((x, y - s * depth * 0.3, r), 'y', r * 0.87, 0.02, C('#121110'), seg=16)
            rr = (r * 0.86 + 0.1) / 2
            for k in range(spokes):
                a = 2 * math.pi * k / spokes
                self.box((x + rr * math.cos(a), y, r + rr * math.sin(a)), (r * 0.86 - 0.1, 0.05, 0.045), centre,
                         rot=Matrix.Rotation(-a, 4, 'Y'))
        else:
            self.cyl((x, y, r), 'y', r * 0.87, depth * 0.7, web, seg=16)
        self.cyl((x, y, r), 'y', 0.11, depth + 0.05, centre, seg=10)

    def lamp(self, x, y, z, d, tone, size=0.22):
        self.box((x - d * size * 0.45, y, z), (size * 0.9, size, size * 1.15), C('#1b1a19'))
        self.end(x + d * 0.002, y - size * 0.32, y + size * 0.32, z - size * 0.32, z + size * 0.32, d, tone[1], MAT_GLOW, glow=tone)

    def buffers(self, xe, z, colour, pair=True):
        """Buffers at the end face xe (sign = which end): shanks and steel heads, 0.36 m long."""
        d = 1 if xe > 0 else -1
        hi = self.lod == 0
        for y in ((-0.86, 0.86) if pair else (0.0,)):
            self.cyl((xe + d * 0.14, y, z), 'x', 0.09, 0.28, colour, seg=10 if hi else 5)
            self.cyl((xe + d * 0.33, y, z), 'x', 0.18 if pair else 0.2, 0.06, STEEL, MAT_METAL, seg=14 if hi else 6)


# ------------------------------------------------------------------------- Metropolitan Railway, 1864
def met_loco(B):
    """A Beyer Peacock 4-4-0 condensing tank (the Met's A class): olive green lined black and yellow,
    copper-capped chimney, brass dome, a spectacle plate but no cab roof, and condensing pipes from
    the smokebox back into the side tanks for running in the tunnels."""
    hi = B.lod == 0
    g, blk, red, fr = C('#56632e'), C('#181716'), C('#a8321f'), C('#55241a')
    yel = C('#d4ae3c')
    zr = 1.15
    B.box((0, 0, 0.78), (8.5, 1.22, 0.62), fr)                                   # frames
    B.box((0, 0, zr - 0.03), (8.5, 2.54, 0.06), blk)                             # running plate
    B.box((0, 0, 1.03), (8.5, 2.5, 0.12), g)                                     # valance
    for e in (-1, 1):
        B.box((e * 4.32, 0, 0.98), (0.16, 2.54, 0.38), red)                      # buffer beams
        B.buffers(e * 4.40, 1.0, blk)
        if hi:
            B.box((e * 4.49, 0, 1.0), (0.18, 0.08, 0.14), blk)                   # coupling hook
    # wheels: two coupled axles (5 ft 9 in) and a leading bogie (3 ft)
    for x in (-2.95, -0.25):
        for sy in (-1, 1):
            B.wheel(x, sy * 0.75, 0.876, g, spokes=14)
        if hi:
            B.cyl((x, 0, 0.876), 'y', 0.08, 1.4, blk, seg=8)
    for x in (2.3, 3.45):
        for sy in (-1, 1):
            B.wheel(x, sy * 0.75, 0.457, g, spokes=10)
    B.box((2.875, 0, 0.62), (1.7, 1.1, 0.2), blk)                                # bogie frame
    for sy in (-1, 1):
        # outside cylinders, slide bars, connecting and coupling rods
        B.cyl((2.85, sy * 1.06, 0.85), 'x', 0.27, 1.05, g, seg=14 if hi else 8)
        if hi:
            for xc in (2.33, 3.37):
                B.cyl((xc, sy * 1.06, 0.85), 'x', 0.24, 0.05, STEEL, MAT_METAL, seg=14)
            B.box((1.8, sy * 1.06, 0.85), (1.0, 0.06, 0.1), STEEL, MAT_METAL)
            B.pipe((1.35, sy * 0.99, 0.85), (-0.25, sy * 0.99, 1.13), 0.045, STEEL, MAT_METAL, seg=6)
            B.box((-1.6, sy * 0.9, 1.13), (2.9, 0.05, 0.1), STEEL, MAT_METAL)
            for x in (-2.95, -0.25):
                B.cyl((x, sy * 0.9, 1.13), 'y', 0.06, 0.09, STEEL, MAT_METAL, seg=8)
        # side tanks over the coupled wheels, lined out
        B.box((-0.5, sy * 0.98, 1.73), (3.0, 0.52, 1.1), g)
        B.box((-0.5, sy * 0.98, 2.295), (3.04, 0.56, 0.03), blk)
        # cab side sheets and the step
        B.box((-2.65, sy * 1.22, 1.55), (1.2, 0.04, 0.75), g)
        B.box((-2.6, sy * 1.18, 0.82), (0.36, 0.14, 0.04), blk)
        # condensing pipe: smokebox to tank top
        B.pipe((2.45, sy * 0.42, 2.5), (0.8, sy * 0.95, 2.28), 0.08, blk, seg=8 if hi else 6)
    if hi:
        B.lines(-1.93, 0.93, 1.25, 2.22, 1.242, 0.05, blk)
        B.lines(-1.86, 0.86, 1.32, 2.15, 1.243, 0.016, yel)
        B.lines(-4.2, -3.3, 1.25, 2.16, 1.222, 0.04, blk)
        B.lines(-4.15, -3.35, 1.3, 2.11, 1.223, 0.014, yel)
    # boiler, bands, smokebox and its door
    seg = 24 if hi else 10
    B.cyl((0.1, 0, 2.12), 'x', 0.62, 4.3, g, seg=seg)
    if hi:
        for xb in (-1.25, 0.0, 1.25):
            B.cyl((xb, 0, 2.12), 'x', 0.632, 0.05, blk, seg=seg)
        for sy in (-1, 1):
            B.pipe((-2.0, sy * 0.66, 2.35), (2.2, sy * 0.66, 2.35), 0.016, BRASS, MAT_METAL, seg=4)   # handrails
    B.cyl((2.65, 0, 2.08), 'x', 0.68, 0.8, blk, seg=seg)
    B.box((2.65, 0, 1.55), (0.8, 1.0, 0.8), blk)                                 # saddle
    B.cyl((3.08, 0, 2.08), 'x', 0.56, 0.06, C('#222120'), seg=seg)
    if hi:
        B.box((3.125, 0, 2.08), (0.04, 0.2, 0.05), STEEL, MAT_METAL)
        for z in (1.86, 2.3):
            B.box((3.115, 0, z), (0.03, 0.9, 0.05), C('#2b2a28'))               # door straps
    # chimney with its copper cap, brass dome and safety valves
    B.cyl((2.7, 0, 3.1), 'z', 0.19, 0.9, blk, seg=16 if hi else 8)
    B.cyl((2.7, 0, 3.63), 'z', 0.2, 0.16, COPPER, MAT_METAL, seg=16 if hi else 8, r2=0.27)
    if hi:
        B.cyl((2.7, 0, 3.73), 'z', 0.27, 0.04, COPPER, MAT_METAL, seg=16)
    B.cyl((-0.3, 0, 2.83), 'z', 0.27, 0.3, BRASS, MAT_METAL, seg=16 if hi else 8)
    B.sphere((-0.3, 0, 2.98), 0.27, BRASS, MAT_METAL, seg=16 if hi else 8, scale=(1, 1, 0.55))
    B.cyl((-1.6, 0, 2.86), 'z', 0.11, 0.32, BRASS, MAT_METAL, seg=12 if hi else 6)
    # spectacle plate (no roof) with round windows; the glow of the fire behind it
    sp = [(-2.08, -1.22, 1.18), (-2.08, 1.22, 1.18), (-2.08, 1.22, 2.9), (-2.08, 0.8, 3.08), (-2.08, 0.0, 3.16),
          (-2.08, -0.8, 3.08), (-2.08, -1.22, 2.9)]
    B.extrude(sp, (0.05, 0, 0), g)
    for sy in (-1, 1):
        if hi:
            B.cyl((-2.055, sy * 0.55, 2.72), 'x', 0.2, 0.062, BRASS, MAT_METAL, seg=14)
        B.cyl((-2.055, sy * 0.55, 2.72), 'x', 0.17, 0.07, GLASS, MAT_GLASS, seg=14 if hi else 6)
    B.end(-2.085, -0.22, 0.22, 1.42, 1.74, -1, FIRE[1], MAT_GLOW, glow=FIRE)
    if hi:
        B.cyl((-1.98, 0.25, 3.2), 'z', 0.035, 0.22, BRASS, MAT_METAL, seg=8)       # whistle
    # bunker and coal
    B.box((-3.75, 0, 1.7), (1.0, 2.44, 1.05), g)
    B.box((-3.75, 0, 2.27), (0.9, 2.2, 0.1), C('#141312'))
    # lamps: one on the smokebox, two on the buffer beam; a red tail lamp on the bunker
    B.lamp(3.24, 0, 2.95, 1, LAMP)
    for sy in (-1, 1):
        B.lamp(4.56, sy * 0.45, 1.33, 1, LAMP, 0.2)
    B.lamp(-4.25 - 0.18, 0.6, 2.0, -1, TAIL, 0.2)


def met_coach(B):
    """A gas-lit, varnished teak eight-wheeler: six compartments, a door to each with a droplight
    and quarter lights either side, a shallow arched roof with pot lamps, and long footboards."""
    hi = B.lod == 0
    teak, mould, roof, blk = C('#6e4122'), C('#4a2914'), C('#8f8b80'), C('#1c1a18')
    W2, zb, zc, zr, Lb = 1.30, 0.98, 2.80, 3.18, 5.75
    B.box((0, 0, (zb + zc) / 2), (2 * Lb, 2 * W2, zc - zb), teak)
    B.arch(-Lb - 0.05, Lb + 0.05, W2 + 0.05, zc - 0.02, zr - zc, roof, 10 if hi else 4)
    y = W2 + 0.006
    if hi:
        B.side(-Lb, Lb, 1.76, 1.82, y, mould)                                     # waist rail
        B.side(-Lb, Lb, 2.56, 2.62, y, mould)                                     # eaves rail
        B.side(-Lb, Lb, 1.0, 1.06, y, mould)
    for k in range(6):
        xc = -4.75 + 1.9 * k
        if hi:
            B.side(xc - 0.24, xc + 0.24, 1.86, 2.48, y + 0.002, WARM[1], glow=WARM)     # droplight
            for q in (-1, 1):
                B.side(xc + q * 0.42 - 0.13, xc + q * 0.42 + 0.13, 1.9, 2.46, y + 0.002, WARM[1], glow=WARM)
                B.side(xc + q * 0.335 - 0.008, xc + q * 0.335 + 0.008, 1.02, 2.6, y + 0.003, blk)   # door gaps
                B.lines(xc + q * 0.66 - 0.24, xc + q * 0.66 + 0.24, 1.1, 1.72, y, 0.025, mould)
            B.lines(xc - 0.28, xc + 0.28, 1.1, 1.72, y, 0.025, mould)
            B.side(xc - 0.95, xc - 0.94, 1.0, 2.62, y + 0.003, mould)              # partitions
            for sy in (-1, 1):
                B.box((xc + 0.27, sy * (W2 + 0.03), 1.72), (0.08, 0.04, 0.03), BRASS, MAT_METAL)
            B.cyl((xc, 0, zr + 0.06), 'z', 0.13, 0.16, C('#2a2a28'), seg=10)       # pot lamps
            B.cyl((xc, 0, zr + 0.19), 'z', 0.07, 0.1, C('#2a2a28'), seg=8, r2=0.1)
        else:
            B.side(xc - 0.58, xc + 0.58, 1.88, 2.46, y, WARM[1], glow=WARM)
    # underframe: solebars, headstocks, buffers, footboards
    B.box((0, 0, 0.88), (2 * Lb + 0.1, 2.5, 0.2), blk)
    for e in (-1, 1):
        B.box((e * 5.8, 0, 0.94), (0.14, 2.5, 0.3), blk)
        B.buffers(e * 5.87, 1.0, blk)
    for sy in (-1, 1):
        B.box((0, sy * 1.33, 0.72), (11.0, 0.26, 0.05), C('#3b2616'))
        B.box((0, sy * 1.27, 0.42), (11.0, 0.22, 0.05), C('#3b2616'))
    # four axles in a rigid frame, wooden (Mansell) wheel centres
    for x in (-4.3, -1.45, 1.45, 4.3):
        for sy in (-1, 1):
            B.wheel(x, sy * 0.75, 0.48, C('#2e2118'), spokes=0, web=C('#3d2a1c'))
            B.box((x, sy * 1.0, 0.48), (0.24, 0.16, 0.26), blk)                  # axle box
            if hi:
                B.box((x, sy * 1.0, 0.72), (1.1, 0.1, 0.07), blk)                 # spring
                B.box((x, sy * 1.0, 0.62), (0.5, 0.05, 0.3), blk)                 # W-iron
    if hi:
        B.lamp(-Lb - 0.18, 0.7, 2.5, -1, TAIL, 0.2)


# --------------------------------------------------------------------- City & South London, 1890
def csl_loco(B):
    """One of the little Mather & Platt electric locomotives: a box body on four small wheels with
    sloping ends, windows in the slopes, a centre door each side and central buffer-couplers."""
    hi = B.lod == 0
    body, blk, red, rf = C('#c08d2c'), C('#191817'), C('#9e2c1d'), C('#3a3936')
    L2, zb, zm, zt = 2.1, 0.72, 1.55, 2.32
    B.box((0, 0, (zb + zm) / 2), (2 * L2, 2.0, zm - zb), body)
    B.extrude([(-L2, -1.0, zm), (L2, -1.0, zm), (1.62, -1.0, zt), (-1.62, -1.0, zt)], (0, 2.0, 0), body)
    B.box((0, 0, zt + 0.02), (3.32, 2.06, 0.04), rf)
    # windows in the sloping ends
    n = Vector((zt - zm, 0, L2 - 1.62)).normalized()
    for e in (-1, 1):
        def P(t, y, off):
            return (e * (L2 + t * (1.62 - L2)) + e * n.x * off, y, zm + t * (zt - zm) + n.z * off)
        for s in (-1, 1):
            y0, y1 = sorted((s * 0.12, s * 0.8))
            panes = [(0.2, 0.8, y0, y1, 0.008, GLASS, MAT_GLASS)]
            if hi:
                panes.insert(0, (0.12, 0.88, y0 - 0.04, y1 + 0.04, 0.004, blk, MAT_PAINT))
            for t0, t1, a, b, off, c, m in panes:
                B.poly([P(t0, a, off), P(t0, b, off), P(t1, b, off), P(t1, a, off)], c, m, ref=(0, (a + b) / 2, zm))
        B.lamp(e * (L2 + 0.2), 0, 1.22, e, LAMP if e > 0 else TAIL, 0.22)
        # buffer beam and central buffer-coupler
        B.box((e * 2.16, 0, 0.62), (0.12, 2.0, 0.3), red)
        B.buffers(e * 2.22, 0.62, blk, pair=False)
    y = 1.006
    B.side(-0.22, 0.22, 1.66, 2.05, y + 0.002, GLASS, MAT_GLASS)                  # door window
    for e in (-1, 1):
        B.side(e * 1.15 - 0.24, e * 1.15 + 0.24, 1.7, 2.04, y + 0.002, GLASS, MAT_GLASS)
    if hi:
        for e in (-1, 1):
            B.side(e * 0.32 - 0.008, e * 0.32 + 0.008, 0.78, 2.2, y + 0.003, blk)  # door gaps
            B.lines(e * 1.21 - 0.75, e * 1.21 + 0.75, 0.8, 1.48, y, 0.035, blk)
            B.lines(e * 1.15 - 0.3, e * 1.15 + 0.3, 1.64, 2.1, y, 0.03, blk)
            for sy in (-1, 1):
                B.pipe((e * 0.42, sy * 1.03, 0.9), (e * 0.42, sy * 1.03, 1.9), 0.015, BRASS, MAT_METAL, seg=4)
        B.side(-0.28, 0.28, 0.82, 1.5, y, blk)
        B.side(-0.25, 0.25, 0.85, 1.47, y + 0.001, body)
    # underframe and four small wheels
    B.box((0, 0, 0.64), (4.3, 2.0, 0.16), blk)
    B.box((0, 0, 0.42), (3.0, 1.2, 0.3), blk)
    for x in (-0.92, 0.92):
        for sy in (-1, 1):
            B.wheel(x, sy * 0.75, 0.343, blk, spokes=10)
            B.box((x, sy * 0.92, 0.343), (0.24, 0.16, 0.26), blk)


def csl_coach(B):
    """A 'padded cell': a short bogie carriage with only narrow slits of windows high up, open
    platforms with lattice gates at each end, and an arched roof carried out over the platforms."""
    hi = B.lod == 0
    teak, mould, roof, blk = C('#5a3620'), C('#3d2312'), C('#7d7a72'), C('#191817')
    Lb, Lp, W2, zb, zc, zr = 4.25, 5.0, 1.0, 0.68, 2.18, 2.46
    B.box((0, 0, (zb + zc) / 2), (2 * Lb, 2 * W2, zc - zb), teak)
    B.arch(-Lp - 0.04, Lp + 0.04, W2 + 0.06, zc - 0.02, zr - zc, roof, 8 if hi else 4)
    y = W2 + 0.006
    for k in range(6):                                                            # the slit windows
        xc = -3.4 + 1.36 * k
        B.side(xc - 0.26, xc + 0.26, 1.9, 2.06, y + 0.002, ELEC[1], glow=ELEC)
    if hi:
        B.side(-Lb, Lb, 1.66, 1.71, y, mould)
        B.side(-Lb, Lb, 2.1, 2.14, y, mould)
        B.side(-Lb, Lb, 1.84, 1.86, y, mould)
        for k in range(6):
            xc = -3.4 + 1.36 * k
            B.lines(xc - 0.6, xc + 0.6, 0.76, 1.6, y, 0.025, mould)
        for i in range(3):
            B.cyl((-2.5 + 2.5 * i, 0, zr + 0.04), 'z', 0.08, 0.12, C('#2a2a28'), seg=8)   # roof vents
    for e in (-1, 1):
        # end door with a small window onto the platform
        B.end(e * (Lb + 0.004), -0.36, 0.36, 0.72, 2.02, e, mould)
        B.end(e * (Lb + 0.008), -0.2, 0.2, 1.62, 1.94, e, ELEC[1], MAT_GLOW, glow=ELEC)
        # platform, posts, gates and end rails
        xm = e * (Lb + Lp) / 2
        B.box((xm, 0, 0.66), (Lp - Lb, 2.0, 0.06), C('#2a211a'))
        for sy in (-1, 1):
            B.box((e * (Lp - 0.03), sy * 0.97, 1.55), (0.05, 0.05, 1.8), blk)
            B.box((xm, sy * 0.97, 1.6), (Lp - Lb, 0.04, 0.04), blk)               # gate top rail
            B.box((e * (Lp - 0.03), sy * 0.7, 1.6), (0.04, 0.56, 0.04), blk)      # end rail
            if hi:
                B.box((xm, sy * 0.97, 0.75), (Lp - Lb, 0.04, 0.04), blk)
                for t in (-1, 1):                                                 # lattice
                    ang = math.atan2(Lp - Lb, 0.85) * t
                    B.box((xm, sy * 0.97, 1.175), (0.04, 0.03, math.hypot(Lp - Lb, 0.85)), blk,
                          rot=Matrix.Rotation(ang, 4, 'Y'))
                B.box((e * (Lp - 0.03), sy * 0.7, 1.1), (0.04, 0.03, 1.0), blk)
    # underframe, central buffer-couplers, two bogies
    B.box((0, 0, 0.6), (2 * Lp, 2.0, 0.14), blk)
    for e in (-1, 1):
        B.buffers(e * Lp, 0.62, blk, pair=False)
        xc = e * 3.4
        for x in (xc - 0.7, xc + 0.7):
            for sy in (-1, 1):
                B.wheel(x, sy * 0.75, 0.34, blk, spokes=10)
        for sy in (-1, 1):
            B.box((xc, sy * 0.9, 0.36), (2.0, 0.06, 0.22), blk)
        B.box((xc, 0, 0.5), (0.4, 1.8, 0.12), blk)


BUILDERS = {'met1863': (met_loco, met_coach), 'csl1890': (csl_loco, csl_coach)}


def build(spec, part, lod):
    B = H(lod)
    BUILDERS[spec['id']][0 if part == 'cab' else 1](B)
    return B
