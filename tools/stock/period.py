"""Period sub-surface stock for specs.py: the trains the Metropolitan, District, Circle, Hammersmith & City and
East London lines ran between steam and the S Stock.

  A60  A60/A62 Stock (1961-2012)   Metropolitan, East London
  C69  C69/C77 Stock (1970-2014)   Circle, Hammersmith & City, District (Edgware Road-Wimbledon)
  D78  D78 Stock     (1980-2017)   District (and the East London, 1985-87)
  OP   O and P Stock (1937-1981)   Hammersmith & City, Circle, Metropolitan (Uxbridge), District (as CO/CP)

Lengths, widths, heights, doors per side, builders and years are the English Wikipedia articles' figures (each one's
article is named next to it, all checked 2026-11-18). Where an article gives imperial figures the metric value is the
exact conversion. Door spacing, window sizes, bogie positions and the cab fronts are read off photographs (the
articles' own pictures) and are interpretations. Each is shown in its original livery: unpainted aluminium for the
A, C and D Stocks (the A Stock with its red cab dome, the D78 with its red lower front), London Transport train red for
the O and P Stock. No lettering, numbers, roundels or logos.

specs.py calls add(SPECS, subsurface) at import.
"""

LT_RED = '#b5161b'          # London Transport train red (as the 1938 Stock)
ALU = '#b9bec4'             # unpainted aluminium: the paint material, so it stays light in the dim 3D views and
                            # matches LOD1 (the metal material reads dark grey there without an environment map)
ALU_DOOR = '#afb4ba'
ROOF_GREY = '#8e9297'
RUBBER = '#18191c'          # window rubbers and surrounds
DARK = '#1e1f22'
GLASS = '#0c0f14'
LAMP = '#fff4dc'
TAIL = '#5a0f10'
BLIND = '#efe6cc'           # a lit destination blind (left blank: no lettering)


def _front(door, side, lamps, extra=(), door_win=None, panel=None):
    """A three-part cab front, as all four have: the driver's window and a second window either side of a centre door.
    door: (half-width, z0, z1, outline colour, panel colour, panel material); side: (y0, y1, z0, z1) of the right-hand
    window (mirrored); lamps: [(y0, y1, z0, z1, colour, material)] (mirrored)."""
    hw, dz0, dz1, outline, pc, pm = door
    y0, y1, z0, z1 = side
    wz0, wz1 = door_win or (z0, z1)
    out = [
        dict(y0=-hw, y1=hw, z0=dz0, z1=dz1, r=0.03, c=outline, off=0.006),
        # the centre door's panel (several pieces when the paint changes across it)
        *([dict(y0=-hw + 0.02, y1=hw - 0.02, z0=dz0 + 0.02, z1=dz1 - 0.02, r=0.02, c=pc, mat=pm, off=0.010)] if panel is None
          else [dict(y0=-hw + 0.02, y1=hw - 0.02, z0=a, z1=b, r=0.01, c=c, mat=m, off=0.010) for (a, b, c, m) in panel]),
        dict(y0=-hw + 0.10, y1=hw - 0.10, z0=wz0 - 0.03, z1=wz1 + 0.03, r=0.07, c=RUBBER, off=0.013),
        dict(y0=-hw + 0.13, y1=hw - 0.13, z0=wz0, z1=wz1, r=0.05, c=GLASS, mat='glass', off=0.016, lod1=True),
        dict(y0=y0 - 0.04, y1=y1 + 0.04, z0=z0 - 0.04, z1=z1 + 0.04, r=0.11, c=RUBBER, off=0.006, mirror=True, lod1=True),
        dict(y0=y0, y1=y1, z0=z0, z1=z1, r=0.08, c=GLASS, mat='glass', off=0.011, mirror=True, lod1=True),
    ]
    for (a, b, c0, c1, c, m) in lamps:
        out.append(dict(y0=a, y1=b, z0=c0, z1=c1, r=min(b - a, c1 - c0) / 2, c=c, mat=m, off=0.012, mirror=True,
                        lod1=(m == 'glow')))
    out += list(extra)
    return out


def _end_door(z0, z1, wz0, wz1, c='#2a2c30'):
    """The emergency door in a car's inner end (outline and window)."""
    return [dict(y0=-0.32, y1=0.32, z0=z0, z1=z1, c=c, r=0.03, off=0.004),
            dict(y0=-0.20, y1=0.20, z0=wz0, z1=wz1, c='#101317', mat='glass', r=0.05, off=0.008)]


def add(SPECS, subsurface):
    # ------------------------------------------------------------------------------------- A60/A62 Stock
    # "London Underground A60 and A62 Stock" (English Wikipedia, checked 2026-11-18): in service 12 June 1961 -
    # 26 September 2012; car length 53 ft 0.5 in (16.2 m; one figure for both cars), width 9 ft 8 in (2.9 m), height
    # 12 ft 1 in (3.7 m); doors "DM: two double and one single", "T: three double"; four-car units (DM-T-T-DM), run as
    # eight-car trains; built by Cravens, Sheffield; East London line "from 1977 until 22 December 2007"; refurbished in
    # the corporate livery 1994-98 (unpainted before: the model shows the original).
    SPECS['A60'] = subsurface(
        id='A60', name='A60/A62 Stock', W=2.946, H=3.683,          # 9 ft 8 in, 12 ft 1 in
        years=[1961, 2012], lines=['metropolitan', 'eastlondon'], ncars=8, builder='Cravens, Sheffield',
        note='Ran on the Metropolitan for over 50 years, and on the East London line from 1977 to 2007. '
             'Shown in its original unpainted aluminium; refurbished in the corporate livery in 1994–98',
        prof=dict(zb=0.90, zw=1.45, zs=2.86, hwB=1.33, taper=0.03, p=3.0),
        door=dict(double=1.40, single=0.72, cab=0.62, z0=1.02, z1=2.96, win=(1.66, 2.74), cab_z1=2.92,
                  cab_win=(1.80, 2.66), ext=0.0, gap=0.02, win_margin=0.10),
        win=dict(z0=1.70, z1=2.74, max=1.15, min=0.45, pillar=0.24, frame=0.045, recess=0.03, end=0.45),
        cars={
            'cab': dict(L=16.167, layout=[('D', -5.0), ('D', 0.0), ('S', 5.62), ('C', 6.80)]),     # 53 ft 0.5 in
            'middle': dict(L=16.167, layout=[('D', -5.0), ('D', 0.0), ('D', 5.0)]),
        },
        cab=dict(
            len=1.66, rc=0.24, rc_top=0.42, bulge=0.02, front_gap=0.10,
            S=[(0.90, 0.15), (1.5, 0.17), (2.9, 0.15), (3.15, 0.11), (3.40, 0.06), (3.60, 0.02), (3.683, 0.0)],
            bands=[(3.02, 3.683, LT_RED)],                       # the red-painted cab dome
            decals=_front(
                door=(0.36, 1.02, 2.98, '#2a2c30', ALU_DOOR, 'paint'), side=(0.50, 1.20, 1.98, 2.80),
                door_win=(1.98, 2.80),
                lamps=[(0.62, 0.79, 1.20, 1.37, LAMP, 'glow'), (0.84, 1.01, 1.20, 1.37, TAIL, 'paint')],
                extra=[dict(y0=-0.44, y1=0.44, z0=3.12, z1=3.30, r=0.03, c=RUBBER, off=0.008),
                       dict(y0=-0.40, y1=0.40, z0=3.15, z1=3.27, r=0.01, c=BLIND, mat='glow', off=0.012, lod1=True),
                       dict(y0=-0.90, y1=0.90, z0=0.90, z1=1.02, r=0.03, c=DARK, off=0.008)]),
        ),
        livery=dict(body=ALU, roof=ROOF_GREY, roof_z=3.30, door=ALU_DOOR, front=ALU,
                    skirt=ALU, skirt_top=None, front_wrap=None, wframe=RUBBER, gap='#2a2c30', end=ALU, under='#26282b'),
        bogie=dict(wheel=0.84, wb=2.29, inset=2.75),
        gangway=None, end_decals=[],                             # no car-end windows until the refurbishment
    )

    # ------------------------------------------------------------------------------------- C69/C77 Stock
    # "C69 and C77 Stock" (English Wikipedia, London_Underground_C69_and_C77_Stock, checked 2026-11-18): in service
    # 28 September 1970 - 3 June 2014; driving motor 16.03 m, trailer 14.97 m (Design section; the infobox rounds to
    # 16.0 and 14.94), width 2.92 m, height 3.68 m; four pairs of sliding doors a side on every car; three two-car units
    # make a six-car train; built by Metro-Cammell, Washwood Heath, Birmingham; Circle 1970-2014, District
    # (Wimbledon-Edgware Road) 1978-2014, Hammersmith & City 1990-2014 (the Metropolitan's until then, 1970-1990);
    # "unpainted, in bare aluminium" until refurbished in red, white and blue in 1991-94.
    SPECS['C69'] = subsurface(
        id='C69', name='C69/C77 Stock', W=2.92, H=3.68,
        years=[1970, 2014], lines=['circle', 'hammersmith', 'district'], ncars=6,
        builder='Metro-Cammell, Washwood Heath (Birmingham)',
        note='Four pairs of doors a side on every car; ran on the Circle, the Hammersmith & City and the District\'s '
             'Wimbledon–Edgware Road trains. Shown in its original bare aluminium; refurbished in red, white and blue in 1991–94',
        prof=dict(zb=0.88, zw=1.30, zs=2.86, hwB=1.38, taper=0.03, p=3.4),
        door=dict(double=1.38, single=0.70, cab=0.62, z0=1.0, z1=2.96, win=(1.62, 2.72), cab_z1=2.92,
                  cab_win=(1.80, 2.66), ext=0.0, gap=0.02, win_margin=0.10),
        win=dict(z0=1.72, z1=2.72, max=1.05, min=0.45, pillar=0.22, frame=0.045, recess=0.03, end=0.5),
        cars={
            'cab': dict(L=16.03, layout=[('D', -6.05), ('D', -2.35), ('D', 1.35), ('D', 5.05), ('C', 6.95)]),
            'middle': dict(L=14.97, layout=[('D', -5.55), ('D', -1.85), ('D', 1.85), ('D', 5.55)]),
        },
        cab=dict(
            len=1.45, rc=0.20, rc_top=0.40, bulge=0.02, front_gap=0.10,
            S=[(0.88, 0.12), (2.95, 0.12), (3.20, 0.09), (3.45, 0.04), (3.60, 0.01), (3.68, 0.0)],
            decals=_front(
                door=(0.34, 1.0, 2.98, '#2a2c30', ALU_DOOR, 'paint'), side=(0.46, 1.18, 1.90, 2.80),
                door_win=(1.90, 2.80),
                lamps=[(0.86, 1.04, 1.42, 1.60, LAMP, 'glow'), (0.62, 0.76, 1.44, 1.58, TAIL, 'paint')],
                extra=[dict(y0=-0.50, y1=0.50, z0=3.04, z1=3.22, r=0.03, c=RUBBER, off=0.008),
                       dict(y0=-0.46, y1=0.46, z0=3.07, z1=3.19, r=0.01, c=BLIND, mat='glow', off=0.012, lod1=True),
                       dict(y0=-0.55, y1=0.55, z0=3.28, z1=3.42, r=0.02, c='#45484d', off=0.008),   # roof-dome grille
                       dict(y0=-0.90, y1=0.90, z0=0.88, z1=1.0, r=0.03, c=DARK, off=0.008)]),
        ),
        livery=dict(body=ALU, roof=ROOF_GREY, roof_z=3.32, door=ALU_DOOR, front=ALU,
                    skirt=ALU, skirt_top=None, front_wrap=None, wframe=RUBBER, gap='#2a2c30', end=ALU, under='#26282b'),
        bogie=dict(wheel=0.80, wb=2.1, inset=2.55),
        gangway=None, end_decals=_end_door(1.0, 2.90, 1.85, 2.65),
    )

    # ------------------------------------------------------------------------------------------ D78 Stock
    # "D78 Stock" (English Wikipedia, checked 2026-11-18): in service 28 January 1980 - 21 April 2017; DM 18.37 m,
    # UNDM/T 18.12 m, width 2.85 m, height 3.62 m; doors "single leaf, four per side"; six-car trains of two three-car
    # units; built by Metro-Cammell, Washwood Heath; the District except the Wimbledon-Edgware Road trains, and the East
    # London line between April 1985 and May 1987; refurbished in the corporate livery 2005-08 (infobox 2004-2008).
    SPECS['D78'] = subsurface(
        id='D78', name='D78 Stock', W=2.85, H=3.62,
        years=[1980, 2017], lines=['district', 'eastlondon'], ncars=6,
        builder='Metro-Cammell, Washwood Heath (Birmingham)',
        note='Longer cars with four single-leaf doors a side; ran on the District (except the Wimbledon–Edgware Road '
             'trains) and on the East London line in 1985–87. Shown in its original unpainted aluminium; refurbished in 2005–08',
        prof=dict(zb=0.88, zw=1.28, zs=2.84, hwB=1.34, taper=0.03, p=3.3),
        door=dict(double=1.40, single=1.10, cab=0.62, z0=1.0, z1=2.92, win=(1.56, 2.66), cab_z1=2.88,
                  cab_win=(1.78, 2.62), ext=0.0, gap=0.02, win_margin=0.12),
        win=dict(z0=1.74, z1=2.62, max=1.45, min=0.45, pillar=0.25, frame=0.05, recess=0.03, end=0.5),
        cars={
            'cab': dict(L=18.37, layout=[('S', -7.0), ('S', -2.6), ('S', 1.8), ('S', 6.2), ('C', 7.95)]),
            'middle': dict(L=18.12, layout=[('S', -6.6), ('S', -2.2), ('S', 2.2), ('S', 6.6)]),
        },
        cab=dict(
            len=1.60, rc=0.20, rc_top=0.40, bulge=0.02, front_gap=0.10,
            S=[(0.88, 0.14), (1.4, 0.15), (2.9, 0.14), (3.20, 0.09), (3.42, 0.04), (3.56, 0.01), (3.62, 0.0)],
            bands=[(0.0, 1.95, LT_RED)],                         # red below the windows, front and cab sides
            side_bands=[(0.0, 1.95, LT_RED)],
            decals=_front(
                door=(0.33, 1.0, 2.94, '#2a2c30', None, None), side=(0.44, 1.16, 2.0, 2.84), door_win=(2.0, 2.80),
                panel=[(1.02, 1.95, LT_RED, 'paint'), (1.95, 2.92, ALU_DOOR, 'paint')],
                lamps=[(0.56, 0.80, 0.93, 1.07, LAMP, 'glow'), (0.86, 0.98, 0.94, 1.06, TAIL, 'paint')],
                extra=[dict(y0=0.04, y1=0.84, z0=3.04, z1=3.22, r=0.03, c=RUBBER, off=0.008),
                       dict(y0=0.08, y1=0.80, z0=3.07, z1=3.19, r=0.01, c=BLIND, mat='glow', off=0.012, lod1=True),
                       dict(y0=-0.84, y1=-0.62, z0=3.04, z1=3.22, r=0.02, c=RUBBER, off=0.008),
                       dict(y0=-0.50, y1=0.40, z0=3.30, z1=3.44, r=0.02, c='#45484d', off=0.008),   # roof-dome grille
                       dict(y0=-0.90, y1=0.90, z0=0.88, z1=0.98, r=0.03, c=DARK, off=0.014)]),
        ),
        livery=dict(body=ALU, roof=ROOF_GREY, roof_z=3.30, door=ALU_DOOR, front=ALU,
                    skirt=ALU, skirt_top=None, front_wrap=1.25, wframe=RUBBER, gap='#2a2c30', end=ALU, under='#26282b'),
        bogie=dict(wheel=0.80, wb=2.2, inset=2.95),
        gangway=None, end_decals=_end_door(1.0, 2.88, 1.85, 2.62),
    )

    # ------------------------------------------------------------------------------------- O and P Stock
    # "London Underground O and P Stock" (English Wikipedia, checked 2026-11-18): in service 1937-1981; car length
    # 51 ft (15.54 m), width 9 ft 8 3/8 in (2.956 m), height 11 ft 9 1/2 in (3.594 m); each side "two double doors and
    # a single door"; side panels "flared at the bottom" with "no running boards"; built by Gloucester RC&W and
    # Birmingham RC&W; first ran on the Hammersmith & City on 13 September 1937, on the Circle from 1947, converted to
    # CO/CP Stock from March 1955, moved to the District in the 1960s and 70s, last ran in 1981. The red livery: "London
    # Underground R Stock" (checked 2026-11-18): "Initially the R Stock trains were painted red, to match the O, P and
    # Q Stock trains." It is the sub-surface lines' mid-century model and stands in for the earlier electric stock too.
    SPECS['OP'] = subsurface(
        id='OP', name='O and P Stock', W=2.956, H=3.594,         # 9 ft 8 3/8 in, 11 ft 9 1/2 in
        years=[1937, 1981], lines=['hammersmith', 'circle', 'metropolitan', 'district'], ncars=6,
        builder='Gloucester RC&W and Birmingham RC&W',
        note='Built for the Hammersmith & City (from 1937) and the Metropolitan, with body sides flared at the bottom '
             'instead of running boards; on the Circle from 1947; converted to CO/CP Stock from 1955 and last ran, '
             'on the District, in 1981',
        prof=dict(zb=0.86, zw=1.02, zs=2.62, hwB=1.478, taper=0.065, p=2.5),
        door=dict(double=1.30, single=0.66, cab=0.60, z0=0.98, z1=2.80, win=(1.62, 2.52), cab_z1=2.76,
                  cab_win=(1.70, 2.48), ext=0.0, gap=0.02, win_margin=0.10),
        win=dict(z0=1.64, z1=2.52, max=1.15, min=0.45, pillar=0.24, frame=0.04, recess=0.03, end=0.45),
        cars={
            'cab': dict(L=15.54, layout=[('S', -6.60), ('D', -2.75), ('D', 2.05), ('C', 6.40)]),       # 51 ft
            'middle': dict(L=15.54, layout=[('S', -6.60), ('D', -2.50), ('D', 2.50)]),
        },
        cab=dict(
            len=1.75, rc=0.40, rc_top=0.55, bulge=0.04, front_gap=0.10,
            S=[(0.86, 0.20), (2.60, 0.20), (2.95, 0.15), (3.25, 0.08), (3.48, 0.03), (3.594, 0.0)],
            decals=_front(
                door=(0.36, 0.98, 2.84, '#3a0a0c', LT_RED, 'paint'), side=(0.48, 1.08, 1.92, 2.56),
                door_win=(1.92, 2.56),
                lamps=[(0.78, 0.92, 1.30, 1.44, LAMP, 'glow'), (0.98, 1.10, 1.31, 1.43, TAIL, 'paint')],
                extra=[dict(y0=-0.24, y1=0.24, z0=1.62, z1=1.80, r=0.02, c='#e6e1d2', off=0.016),    # destination plate
                       dict(y0=-0.30, y1=0.30, z0=2.92, z1=3.06, r=0.03, c='#2a0c0d', off=0.008),
                       dict(y0=-0.26, y1=0.26, z0=2.945, z1=3.035, r=0.01, c=BLIND, mat='glow', off=0.012, lod1=True),
                       dict(y0=-0.95, y1=0.95, z0=0.86, z1=0.98, r=0.03, c=DARK, off=0.008)]),
        ),
        livery=dict(body=LT_RED, door=LT_RED, front=LT_RED, roof='#6c6c6a', roof_z=2.98, skirt=LT_RED, skirt_top=None,
                    front_wrap=None, wframe='#2b1012', gap='#2a0a0b', dwframe='#2b1012', end=LT_RED, under='#1c1c1c'),
        bogie=dict(wheel=0.91, wb=2.29, inset=2.70, colour='#1d1d1d'),
        gangway=None, end_decals=_end_door(0.98, 2.76, 1.80, 2.50, '#7d0f12'),
    )
