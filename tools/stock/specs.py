"""Per-stock numbers for the car generator (stocklib.py).

Dimensions are the published ones (Wikipedia infoboxes, TfL rolling stock data sheets) where they
exist; door positions, window heights and nose shapes are read off photographs and are
interpretations. Colours are sRGB hex. Every model is an original interpretation: no logos,
roundels or lettering.

Layout codes: 'D' double door, 'S' single door, 'C' driver's cab side door; x is the door centre
in metres from the car centre (+x towards the cab).
"""
import copy

RED = '#dc241f'          # London Underground red (doors, cab fronts)
BLUE = '#1c3f94'         # corporate blue skirt
WHITE = '#f3f3f1'
ROOF = '#8b8f94'


def deep(**kw):
    """Shared defaults for deep-level tube stock."""
    s = dict(
        family='deep', W=2.63, H=2.875,
        prof=dict(zb=0.50, zw=1.00, zs=1.60, hwB=1.19, taper=0.012, p=2.15),
        door=dict(double=1.62, single=0.82, cab=0.6, z0=0.64, z1=2.40, win=(1.40, 2.28), cab_z1=2.30,
                  cab_win=(1.45, 2.15), ext=0.0, gap=0.013, win_margin=0.11, win_inner=0.075),
        win=dict(z0=1.40, z1=2.28, max=1.75, min=0.45, pillar=0.24, frame=0.035, recess=0.03, end=0.42),
        bogie=dict(wheel=0.72, wb=1.95, inset=2.85, shoes=True, equip_h=0.40, equip_w=2.0),
        coupler_z=0.55, end_gap=0.22,
        end_decals=[dict(y0=-0.27, y1=0.27, z0=0.70, z1=2.36, c='#2a2c30', r=0.04, off=0.004),
                    dict(y0=-0.2, y1=0.2, z0=1.42, z1=2.26, c='#101317', mat='glass', r=0.05, off=0.008)],
    )
    for k, v in kw.items():
        if isinstance(v, dict) and isinstance(s.get(k), dict):
            s[k] = {**s[k], **v}
        else:
            s[k] = v
    return s


SPECS = {}

# ------------------------------------------------------------------------------------------ 2009
SPECS['2009'] = deep(
    id='2009', name='2009 Stock', W=2.68, H=2.883,
    years=[2009, None], lines=['victoria'], ncars=8, builder='Bombardier, Derby',
    prof=dict(zb=0.48, zw=1.0, zs=1.62, hwB=1.21, taper=0.01, p=2.15),
    door=dict(double=1.66, single=0.83, ext=0.012),
    cars={
        'cab': dict(L=16.585, layout=[('S', -7.30), ('D', -3.35), ('D', 1.85), ('C', 6.70)]),
        'middle': dict(L=16.8825, layout=[('S', -7.43), ('D', -2.81), ('D', 2.81), ('S', 7.43)]),
    },
    cab=dict(
        len=1.95, rc=0.24, bulge=0.015, front_gap=0.10,
        S=[(0.48, 0.34), (1.0, 0.35), (1.6, 0.345), (2.1, 0.32), (2.4, 0.26), (2.6, 0.17), (2.76, 0.08), (2.883, 0.0)],
        decals=[
            dict(y0=0.37, y1=1.13, z0=0.92, z1=2.42, r=0.17, c='#2b2f35', mirror=True, lod1=True, off=0.006),
            dict(y0=0.44, y1=1.07, z0=1.50, z1=2.34, r=0.12, c='#0c0f14', mat='glass', mirror=True, lod1=True, off=0.011),
            dict(y0=0.84, y1=1.04, z0=1.07, z1=1.27, r=0.1, c='#ffffff', mat='glow', mirror=True, lod1=True, off=0.014, seg=5),
            dict(y0=0.60, y1=0.70, z0=1.12, z1=1.22, r=0.05, c='#5a0f10', mirror=True, off=0.014),
            dict(y0=-0.36, y1=0.36, z0=0.70, z1=2.47, r=0.03, c='#18191b', off=0.006),
            dict(y0=-0.343, y1=0.343, z0=0.716, z1=2.455, r=0.03, c=RED, off=0.010),
            dict(y0=-0.24, y1=0.24, z0=1.42, z1=2.33, r=0.05, c='#0c0f14', mat='glass', lod1=True, off=0.014),
            dict(y0=-0.12, y1=0.12, z0=1.12, z1=1.24, r=0.01, c='#ff8a1c', mat='glow', off=0.014),
            dict(y0=-0.37, y1=0.37, z0=2.50, z1=2.70, r=0.03, c='#101010', off=0.008),
            dict(y0=-0.31, y1=0.31, z0=2.54, z1=2.66, r=0.01, c='#ff8f1f', mat='glow', lod1=True, off=0.012),
            dict(y0=-0.62, y1=0.62, z0=0.50, z1=0.66, r=0.03, c='#1e1f22', off=0.008),
        ],
    ),
    livery=dict(body=WHITE, skirt=BLUE, skirt_top=0.80, roof=ROOF, roof_z=2.64, door=RED, front=RED,
                front_wrap=1.95, cab_roof=RED, wframe='#1d1e20', gap='#161616'),
    bogie=dict(wheel=0.74, wb=2.05, inset=2.95),
)


def get(ids=None):
    if not ids:
        return dict(SPECS)
    return {i: SPECS[i] for i in ids}

# ------------------------------------------------------------------------------------ 1995 / 1996
_9596_cab = dict(
    len=2.0, rc=0.26, bulge=0.06, front_gap=0.10,
    S=[(0.50, 0.36), (1.0, 0.38), (1.35, 0.36), (2.0, 0.22), (2.45, 0.11), (2.7, 0.04), (2.875, 0.0)],
    decals=[
        dict(y0=-0.37, y1=0.37, z0=0.70, z1=2.46, r=0.04, c='#202124', off=0.006),
        dict(y0=-0.35, y1=0.35, z0=0.72, z1=2.44, r=0.04, c='#3d4045', off=0.010, lod1=True),
        dict(y0=-0.23, y1=0.23, z0=1.45, z1=2.30, r=0.05, c='#0c0f14', mat='glass', off=0.014, lod1=True),
        dict(y0=0.47, y1=1.13, z0=1.45, z1=2.32, r=0.16, c='#151719', off=0.008, mirror=True),
        dict(y0=0.50, y1=1.10, z0=1.48, z1=2.29, r=0.14, c='#0c0f14', mat='glass', off=0.012, mirror=True, lod1=True),
        dict(y0=0.44, y1=0.88, z0=1.00, z1=1.25, r=0.06, c='#151618', off=0.008, mirror=True),
        dict(y0=0.48, y1=0.64, z0=1.04, z1=1.21, r=0.05, c='#ffffff', mat='glow', off=0.012, mirror=True, lod1=True),
        dict(y0=0.69, y1=0.84, z0=1.05, z1=1.20, r=0.04, c='#5a0f10', off=0.012, mirror=True),
        dict(y0=-0.40, y1=0.40, z0=2.50, z1=2.67, r=0.03, c='#101010', off=0.008),
        dict(y0=-0.34, y1=0.34, z0=2.535, z1=2.635, r=0.01, c='#ff9a1f', mat='glow', off=0.012, lod1=True),
        dict(y0=-0.70, y1=0.70, z0=0.50, z1=0.66, r=0.03, c='#1e1f22', off=0.008),
    ],
)
SPECS['1995'] = deep(
    id='1995', name='1995 Stock', W=2.63, H=2.875,
    years=[1998, None], lines=['northern'], ncars=6, builder='GEC Alsthom-Metro-Cammell, Birmingham',
    door=dict(ext=0.0),
    cars={
        'cab': dict(L=18.196, layout=[('S', -8.15), ('D', -3.55), ('D', 2.35), ('C', 7.55)]),
        'middle': dict(L=18.02, layout=[('S', -7.95), ('D', -3.0), ('D', 3.0), ('S', 7.95)]),
    },
    cab=_9596_cab,
    livery=dict(body=WHITE, skirt=BLUE, skirt_top=0.80, roof=ROOF, roof_z=2.64, door=RED, front=RED,
                front_wrap=2.0, cab_roof=RED, wframe='#1d1e20'),
    bogie=dict(wheel=0.70, wb=1.95, inset=3.0),
)
SPECS['1996'] = copy.deepcopy(SPECS['1995'])
SPECS['1996'].update(id='1996', name='1996 Stock', years=[1997, None], lines=['jubilee'], ncars=7,
                     builder='GEC Alsthom-Metro-Cammell, Birmingham and Barcelona',
                     note='Same bodyshell as the 1995 Stock; red rather than orange displays')
for d in SPECS['1996']['cab']['decals']:
    if d['c'] == '#ff9a1f':
        d['c'] = '#ff3b2a'
    if d['c'] == '#ffffff':             # lamps sit a little further out on the 1996s
        d['y0'], d['y1'] = 0.62, 0.78
    if d['c'] == '#5a0f10':
        d['y0'], d['y1'] = 0.46, 0.60

# ------------------------------------------------------------------------------------------ 1938
SPECS['1938'] = deep(
    id='1938', name='1938 Stock', W=2.597, H=2.883,
    years=[1938, 1988], lines=['northern', 'bakerloo', 'piccadilly'], ncars=7, builder='Metro-Cammell and Birmingham RC&W',
    note='Painted London Transport train red with a grey roof; the Isle of Wight kept some running until 2021',
    prof=dict(zb=0.52, zw=1.0, zs=1.55, hwB=1.17, taper=0.01, p=2.1),
    door=dict(double=1.40, single=0.70, z0=0.66, z1=2.30, win=(1.45, 2.18), win_margin=0.12, ext=0.0),
    win=dict(z0=1.45, z1=2.18, max=1.45, pillar=0.30, frame=0.04, recess=0.03),
    cars={
        'cab': dict(L=15.94, layout=[('S', -7.0), ('D', -3.1), ('D', 1.6), ('C', 5.85)]),
        'middle': dict(L=15.61, layout=[('S', -6.85), ('D', -2.5), ('D', 2.5), ('S', 6.85)]),
    },
    cab=dict(
        len=1.7, rc=0.55, bulge=0.20, front_gap=0.10, rc_top=0.35,
        S=[(0.52, 0.30), (2.2, 0.30), (2.5, 0.22), (2.72, 0.10), (2.883, 0.0)],
        decals=[
            dict(y0=-0.33, y1=0.33, z0=0.72, z1=2.36, r=0.03, c='#3a0a0c', off=0.006),
            dict(y0=-0.31, y1=0.31, z0=0.74, z1=2.34, r=0.03, c='#b5161b', off=0.010),
            dict(y0=-0.21, y1=0.21, z0=1.50, z1=2.24, r=0.06, c='#0d1013', mat='glass', off=0.014, lod1=True),
            dict(y0=0.37, y1=1.01, z0=1.47, z1=2.27, r=0.11, c='#2b1012', off=0.009, mirror=True),
            dict(y0=0.40, y1=0.98, z0=1.50, z1=2.24, r=0.09, c='#0d1013', mat='glass', off=0.012, mirror=True, lod1=True),
            dict(y0=0.47, y1=0.65, z0=0.97, z1=1.15, r=0.09, c='#c8c8c8', mat='metal', off=0.009, mirror=True),
            dict(y0=0.50, y1=0.62, z0=1.00, z1=1.12, r=0.06, c='#fff6dc', mat='glow', off=0.012, mirror=True, lod1=True),
            dict(y0=0.70, y1=0.80, z0=1.01, z1=1.11, r=0.05, c='#5e0a0a', off=0.012, mirror=True),
            dict(y0=-0.40, y1=0.40, z0=0.60, z1=0.69, r=0.02, c='#1c1c1c', off=0.010),
            dict(y0=-0.97, y1=-0.57, z0=1.19, z1=1.40, r=0.02, c='#141414', off=0.008),
            dict(y0=-0.93, y1=-0.61, z0=1.22, z1=1.37, r=0.01, c='#f2ead2', mat='glow', off=0.012),
            dict(y0=-0.25, y1=0.25, z0=2.58, z1=2.72, r=0.07, c='#2a0c0d', off=0.008),
            dict(y0=-0.21, y1=0.21, z0=2.605, z1=2.695, r=0.03, c='#f2ead2', mat='glow', off=0.012, lod1=True),
            dict(y0=0.355, y1=0.375, z0=1.25, z1=2.10, r=0.0, c='#c8c8c8', mat='metal', off=0.02, mirror=True),
            dict(y0=-0.75, y1=0.75, z0=0.52, z1=0.66, r=0.03, c='#1c1c1c', off=0.008),
        ],
    ),
    livery=dict(body='#b5161b', door='#b5161b', front='#b5161b', roof='#6c6c6a', roof_z=2.56, skirt='#b5161b',
                skirt_top=None, front_wrap=None, wframe='#2b1012', gap='#2a0a0b', dwframe='#2b1012', under='#1c1c1c'),
    bogie=dict(wheel=0.78, wb=1.9, inset=2.6, colour='#1d1d1d'),
    end_decals=[dict(y0=-0.27, y1=0.27, z0=0.72, z1=2.30, c='#7d0f12', r=0.03, off=0.004),
                dict(y0=-0.19, y1=0.19, z0=1.48, z1=2.20, c='#101317', mat='glass', r=0.05, off=0.008)],
)

# --------------------------------------------------------------------------------------- S Stock
def subsurface(**kw):
    s = deep(family='subsurface', W=2.92, H=3.68,
             prof=dict(zb=0.86, zw=1.30, zs=2.80, hwB=1.36, taper=0.035, p=3.3),
             door=dict(double=1.60, single=0.8, cab=0.62, z0=1.0, z1=2.98, win=(1.78, 2.80), cab_z1=2.9,
                       cab_win=(1.8, 2.7), ext=0.012, win_margin=0.10),
             win=dict(z0=1.78, z1=2.80, max=1.5, min=0.45, pillar=0.22, frame=0.04, recess=0.03, end=0.5),
             bogie=dict(wheel=0.82, wb=2.2, inset=3.2, shoes=True, equip_h=0.45, equip_w=2.2),
             coupler_z=0.78, end_gap=0.20, gangway=dict(w=1.55, h=2.15), end_decals=[])
    for k, v in kw.items():
        if isinstance(v, dict) and isinstance(s.get(k), dict):
            s[k] = {**s[k], **v}
        else:
            s[k] = v
    return s


SPECS['S7'] = subsurface(
    id='S7', name='S7 Stock', years=[2012, None], lines=['district', 'circle', 'hammersmith'], ncars=7,
    builder='Bombardier, Derby', note='Walk-through trains; the S8 version (8 cars) runs on the Metropolitan',
    cars={
        'cab': dict(L=18.139, layout=[('D', -6.1), ('D', -0.9), ('D', 4.3), ('C', 7.75)]),
        'middle': dict(L=16.234, layout=[('D', -5.25), ('D', 0.0), ('D', 5.25)]),
    },
    cab=dict(
        len=2.2, rc=0.30, bulge=0.05, front_gap=0.10,
        S=[(0.86, 0.30), (1.4, 0.34), (2.0, 0.33), (3.0, 0.19), (3.4, 0.08), (3.68, 0.0)],
        decals=[
            dict(y0=0.44, y1=1.32, z0=1.20, z1=3.22, r=0.16, c='#1b1d20', off=0.006, mirror=True, lod1=True),
            dict(y0=0.50, y1=1.26, z0=1.86, z1=3.14, r=0.12, c='#0c0f14', mat='glass', off=0.011, mirror=True, lod1=True),
            dict(y0=0.95, y1=1.22, z0=1.30, z1=1.50, r=0.05, c='#ffffff', mat='glow', off=0.014, mirror=True, lod1=True),
            dict(y0=0.62, y1=0.80, z0=1.33, z1=1.47, r=0.04, c='#5a0f10', off=0.014, mirror=True),
            dict(y0=-0.40, y1=0.40, z0=1.02, z1=3.18, r=0.04, c='#18191b', off=0.006),
            dict(y0=-0.38, y1=0.38, z0=1.04, z1=3.16, r=0.04, c=RED, off=0.010),
            dict(y0=-0.26, y1=0.26, z0=1.96, z1=3.02, r=0.06, c='#0c0f14', mat='glass', off=0.014, lod1=True),
            dict(y0=-0.42, y1=0.42, z0=3.24, z1=3.42, r=0.03, c='#101010', off=0.008),
            dict(y0=-0.36, y1=0.36, z0=3.27, z1=3.39, r=0.01, c='#ff9a1f', mat='glow', off=0.012, lod1=True),
            dict(y0=-0.85, y1=0.85, z0=0.86, z1=1.02, r=0.03, c='#1e1f22', off=0.008),
        ],
    ),
    livery=dict(body=WHITE, skirt=BLUE, skirt_top=1.24, roof=ROOF, roof_z=3.38, door=RED, front=RED,
                front_wrap=2.2, cab_roof=RED, wframe='#1d1e20'),
)
SPECS['S8'] = copy.deepcopy(SPECS['S7'])
SPECS['S8'].update(id='S8', model='S7', name='S8 Stock', years=[2010, None], lines=['metropolitan'], ncars=8,
                   note='The first air-conditioned Underground trains (2010); same bodyshell as the S7')

# ------------------------------------------------------------------------------------------ 1992
SPECS['1992'] = deep(
    id='1992', name='1992 Stock', W=2.62, H=2.87,
    years=[1993, None], lines=['central', 'waterloo'], ncars=8, builder='BREL (ABB), Derby',
    note='Externally hung doors; 4-car trains on the Waterloo & City',
    door=dict(double=1.66, single=0.83, ext=0.014),
    win=dict(frame=0.05),
    cars={
        'cab': dict(L=16.25, layout=[('S', -7.15), ('D', -3.2), ('D', 1.6), ('C', 6.25)]),
        'middle': dict(L=15.97, layout=[('S', -7.05), ('D', -2.7), ('D', 2.7), ('S', 7.05)]),
    },
    cab=dict(
        len=1.6, rc=0.22, bulge=0.05, front_gap=0.10,
        S=[(0.5, 0.26), (1.2, 0.28), (2.2, 0.22), (2.6, 0.11), (2.87, 0.0)],
        decals=[
            dict(y0=0.42, y1=1.10, z0=1.22, z1=2.42, r=0.13, c='#151619', off=0.006, mirror=True),
            dict(y0=0.47, y1=1.05, z0=1.28, z1=2.37, r=0.10, c='#0c0f14', mat='glass', off=0.011, mirror=True, lod1=True),
            dict(y0=-0.37, y1=0.37, z0=0.68, z1=2.47, r=0.03, c='#202124', off=0.006),
            dict(y0=-0.35, y1=0.35, z0=0.70, z1=2.45, r=0.03, c='#5d6166', off=0.010, lod1=True),
            dict(y0=-0.24, y1=0.24, z0=1.35, z1=2.32, r=0.05, c='#0c0f14', mat='glass', off=0.014, lod1=True),
            dict(y0=0.82, y1=0.96, z0=0.98, z1=1.12, r=0.07, c='#ffffff', mat='glow', off=0.012, mirror=True, lod1=True),
            dict(y0=0.58, y1=0.70, z0=0.99, z1=1.11, r=0.06, c='#5a0f10', off=0.012, mirror=True),
            dict(y0=0.56, y1=0.98, z0=2.12, z1=2.28, r=0.01, c='#ff9a1f', mat='glow', off=0.016),
            dict(y0=-0.70, y1=0.70, z0=0.50, z1=0.64, r=0.03, c='#1e1f22', off=0.008),
        ],
    ),
    livery=dict(body=WHITE, skirt=BLUE, skirt_top=0.80, roof=ROOF, roof_z=2.62, door=RED, front=RED,
                front_wrap=1.6, cab_roof=RED, wframe='#151618'),
    bogie=dict(wheel=0.79, wb=2.0, inset=2.8),
)


def _flat_front(win_top, dest):
    """1972/1973: flat fronts with three windows across (driver, centre door, second man)."""
    z0, z1 = win_top
    return [
        dict(y0=-1.16, y1=1.16, z0=z0 - 0.05, z1=z1 + 0.05, r=0.06, c='#16171a', off=0.006),
        dict(y0=0.42, y1=1.10, z0=z0, z1=z1, r=0.05, c='#0c0f14', mat='glass', off=0.011, mirror=True, lod1=True),
        dict(y0=-0.34, y1=0.34, z0=0.68, z1=z1 + 0.10, r=0.02, c='#1d1e20', off=0.008),
        dict(y0=-0.32, y1=0.32, z0=0.70, z1=z1 + 0.08, r=0.02, c=RED, off=0.011),
        dict(y0=-0.21, y1=0.21, z0=z0, z1=z1, r=0.04, c='#0c0f14', mat='glass', off=0.015, lod1=True),
        dict(y0=dest[0], y1=dest[1], z0=z1 + 0.13, z1=z1 + 0.29, r=0.02, c='#111111', off=0.008),
        dict(y0=dest[0] + 0.04, y1=dest[1] - 0.04, z0=z1 + 0.16, z1=z1 + 0.26, r=0.01, c='#ffb02e', mat='glow', off=0.012, lod1=True),
        dict(y0=0.62, y1=0.78, z0=1.06, z1=1.22, r=0.08, c='#fff4dc', mat='glow', off=0.012, mirror=True, lod1=True),
        dict(y0=0.86, y1=0.96, z0=1.09, z1=1.19, r=0.05, c='#5a0f10', off=0.012, mirror=True),
        dict(y0=-0.70, y1=0.70, z0=0.50, z1=0.64, r=0.03, c='#1e1f22', off=0.008),
    ]


SPECS['1973'] = deep(
    id='1973', name='1973 Stock', W=2.629, H=2.888,
    years=[1975, None], lines=['piccadilly'], ncars=6, builder='Metro-Cammell, Birmingham',
    note='Longer cars with extra luggage space, built for the 1977 Heathrow extension',
    door=dict(double=1.50, single=0.75),
    cars={
        'cab': dict(L=17.473, layout=[('S', -7.75), ('D', -3.3), ('D', 2.2), ('C', 7.2)]),
        'middle': dict(L=17.676, layout=[('S', -7.95), ('D', -3.0), ('D', 3.0), ('S', 7.95)]),
    },
    cab=dict(len=1.5, rc=0.16, bulge=0.02, front_gap=0.10, rc_top=0.10,
             S=[(0.5, 0.10), (2.55, 0.10), (2.72, 0.07), (2.83, 0.03), (2.888, 0.0)],
             decals=_flat_front((1.46, 2.22), (-0.30, 0.30))),
    livery=dict(body='#e9ebee', skirt=BLUE, skirt_top=0.80, roof='#9ea2a7', roof_z=2.62, door=RED, front=RED,
                front_wrap=1.5, cab_roof=RED, wframe='#18191b'),
    bogie=dict(wheel=0.79, wb=1.9, inset=2.9),
)
SPECS['1972'] = deep(
    id='1972', name='1972 Stock', W=2.641, H=2.875,
    years=[1972, None], lines=['bakerloo'], ncars=7, builder='Metro-Cammell, Birmingham',
    note='The oldest trains in regular passenger service in Britain; silver aluminium bodies',
    door=dict(double=1.42, single=0.71),
    cars={
        'cab': dict(L=16.091, layout=[('S', -6.95), ('D', -3.0), ('D', 1.95), ('C', 6.0)]),
        'middle': dict(L=15.977, layout=[('S', -7.1), ('D', -2.7), ('D', 2.7), ('S', 7.1)]),
    },
    cab=dict(len=1.5, rc=0.16, bulge=0.02, front_gap=0.10, rc_top=0.10,
             S=[(0.5, 0.10), (2.54, 0.10), (2.71, 0.07), (2.82, 0.03), (2.875, 0.0)],
             decals=_flat_front((1.42, 2.24), (-0.45, 0.45))),
    livery=dict(body='#d3d7dc', body_mat=1, skirt=BLUE, skirt_top=0.78, roof='#a3a7ac', roof_z=2.62, door=RED,
                front=RED, front_wrap=1.5, cab_roof=RED, wframe='#18191b'),
    bogie=dict(wheel=0.79, wb=1.9, inset=2.8),
)


# ------------------------------------------------------------------------------- main line, DLR
def mainline(**kw):
    s = subsurface(family='mainline', W=2.78, H=3.77,
                   prof=dict(zb=0.98, zw=1.35, zs=2.45, hwB=1.30, taper=0.10, p=2.5),
                   door=dict(double=1.50, z0=1.15, z1=3.10, win=(1.85, 2.85), ext=0.0, cab_z1=3.0, cab_win=(1.9, 2.8)),
                   win=dict(z0=1.80, z1=2.85, max=1.6, pillar=0.24, frame=0.045, recess=0.025, end=0.6),
                   bogie=dict(wheel=0.84, wb=2.2, inset=3.4, shoes=False, equip_h=0.55, equip_w=2.3),
                   coupler_z=1.0, gangway=dict(w=1.6, h=2.15))
    for k, v in kw.items():
        if isinstance(v, dict) and isinstance(s.get(k), dict):
            s[k] = {**s[k], **v}
        else:
            s[k] = v
    return s


AVENTRA_S = [(0.98, 0.95), (1.4, 1.0), (1.9, 0.95), (2.6, 0.62), (3.2, 0.28), (3.55, 0.08), (3.77, 0.0)]


def _aventra_decals(lamp_box='#17181b'):
    return [
        dict(y0=-1.06, y1=1.06, z0=1.86, z1=3.08, r=0.26, c='#141518', off=0.008, lod1=True),
        dict(y0=-0.98, y1=0.98, z0=1.95, z1=3.00, r=0.20, c='#0b0d11', mat='glass', off=0.013, lod1=True),
        dict(y0=0.50, y1=0.98, z0=1.48, z1=1.76, r=0.10, c=lamp_box, off=0.010, mirror=True),
        dict(y0=0.56, y1=0.68, z0=1.56, z1=1.68, r=0.06, c='#ffffff', mat='glow', off=0.015, mirror=True, lod1=True),
        dict(y0=0.75, y1=0.90, z0=1.55, z1=1.70, r=0.075, c='#e8f0ff', mat='glow', off=0.015, mirror=True),
        dict(y0=-0.46, y1=0.46, z0=2.70, z1=2.84, r=0.01, c='#ff9a1f', mat='glow', off=0.018),
    ]


SPECS['345'] = mainline(
    id='345', name='Class 345 Aventra', W=2.772, H=3.76,
    years=[2017, None], lines=['elizabeth'], ncars=9, builder='Bombardier (now Alstom), Derby',
    note='Nine walk-through cars, over 200 m long; up to 1,500 people per train',
    door=dict(double=1.45),
    cars={
        'cab': dict(L=23.615, layout=[('D', -8.6), ('D', -1.9), ('D', 4.8), ('C', 9.25)]),
        'middle': dict(L=22.5, layout=[('D', -7.0), ('D', 0.0), ('D', 7.0)]),
    },
    cab=dict(len=2.6, rc=0.45, bulge=0.12, front_gap=0.12, S=AVENTRA_S, decals=_aventra_decals(),
             bands=[(0.0, 1.42, '#1b1c1f')], side_bands=[(0.0, 1.30, '#1b1c1f')]),
    livery=dict(body='#f4f4f4', skirt='#2a2c30', skirt_top=1.18, band='#2b2e34', band0=1.70, band1=2.95,
                roof='#c9ccd0', roof_z=3.42, door='#f4f4f4', door_lower=(1.80, '#6950a1'), front='#f4f4f4',
                front_wrap=2.6, wframe='#1b1c1f'),
)
SPECS['710'] = mainline(
    id='710', name='Class 710 Aventra', W=2.78, H=3.78,
    years=[2019, None], lines=['weaver', 'liberty', 'suffragette', 'lioness'], ncars=4,
    builder='Bombardier (now Alstom), Derby', note='Four- and five-car walk-through trains on the Overground',
    cars={
        'cab': dict(L=21.0, layout=[('D', -5.6), ('D', 3.0), ('C', 7.6)]),
        'middle': dict(L=20.4, layout=[('D', -5.1), ('D', 5.1)]),
    },
    cab=dict(len=2.4, rc=0.45, bulge=0.12, front_gap=0.12, S=[(z, s * 0.85) for z, s in AVENTRA_S],
             decals=_aventra_decals('#1d1e22'), bands=[(0.0, 1.52, '#1c3f94'), (1.52, 3.78, '#ee7c0e')],
             side_bands=[(0.0, 1.30, '#1c3f94'), (1.30, 3.78, '#ee7c0e')]),
    livery=dict(body='#f4f4f4', skirt='#1c3f94', skirt_top=1.30, band='#2b2e34', band0=1.70, band1=2.95,
                roof='#c9ccd0', roof_z=3.42, door='#ee7c0e', front='#ee7c0e', front_wrap=2.4, wframe='#1b1c1f'),
)
SPECS['378'] = mainline(
    id='378', name='Class 378 Capitalstar', W=2.80, H=3.78,
    years=[2009, None], lines=['mildmay', 'windrush'], ncars=5, builder='Bombardier (now Alstom), Derby',
    note='Electrostars with longitudinal seats; dual voltage on the Mildmay line',
    prof=dict(taper=0.12, p=2.3),
    door=dict(double=1.60),
    cars={
        'cab': dict(L=20.46, layout=[('D', -4.9), ('D', 4.1), ('C', 7.95)]),
        'middle': dict(L=20.14, layout=[('D', -5.0), ('D', 5.0)]),
    },
    cab=dict(len=2.1, rc=0.32, bulge=0.06, front_gap=0.12,
             S=[(0.98, 0.42), (1.6, 0.48), (2.2, 0.46), (3.0, 0.25), (3.5, 0.08), (3.78, 0.0)],
             bands=[(0.0, 1.28, '#1c3f94'), (1.28, 2.05, '#f5c400')],
             side_bands=[(0.0, 1.28, '#1c3f94'), (1.28, 3.78, '#f4f4f4')],
             decals=[
                 dict(y0=-1.16, y1=1.16, z0=2.0, z1=3.36, r=0.16, c='#ee7c0e', off=0.006),
                 dict(y0=-1.10, y1=1.10, z0=2.05, z1=3.30, r=0.13, c='#121316', off=0.010, lod1=True),
                 dict(y0=-1.03, y1=-0.05, z0=2.12, z1=3.20, r=0.09, c='#0b0d11', mat='glass', off=0.014, mirror=True, lod1=True),
                 dict(y0=0.80, y1=1.12, z0=1.52, z1=1.74, r=0.08, c='#1b1c1f', off=0.010, mirror=True),
                 dict(y0=0.86, y1=0.98, z0=1.57, z1=1.69, r=0.06, c='#ffffff', mat='glow', off=0.015, mirror=True, lod1=True),
                 dict(y0=-0.42, y1=0.42, z0=3.02, z1=3.14, r=0.01, c='#ff9a1f', mat='glow', off=0.018),
             ]),
    livery=dict(body='#f4f4f4', skirt='#1c3f94', skirt_top=1.28, roof='#c9ccd0', roof_z=3.42, door='#ee7c0e',
                front='#f5c400', front_wrap=0.7, wframe='#121316', band='#2b2e34', band0=1.74, band1=2.92),
)
SPECS['B07'] = subsurface(
    id='B07', name='DLR B07 Stock', family='light', W=2.65, H=3.47,
    years=[2008, None], lines=['dlr'], ncars=6, builder='Bombardier, Bautzen (Germany)', formation='units',
    note='Driverless two-section articulated units, run in twos and threes; the B90/B92/B2K look much the same',
    parts={'cab': 'unit half (articulated section)', 'middle': 'unit half'},
    prof=dict(zb=0.82, zw=1.15, zs=2.65, hwB=1.24, taper=0.05, p=3.0),
    door=dict(double=1.50, z0=0.98, z1=2.90, win=(1.45, 2.75), ext=0.0),
    win=dict(z0=1.55, z1=2.80, max=1.5, end=0.4),
    cars={
        'cab': dict(L=14.4, layout=[('D', -3.6), ('D', 2.2)]),
        'middle': dict(L=14.4, layout=[('D', -3.6), ('D', 2.2)]),
    },
    cab=dict(len=0.9, rc=0.25, bulge=0.06, front_gap=0.10,
             S=[(0.82, 0.24), (1.6, 0.28), (2.6, 0.22), (3.2, 0.08), (3.47, 0.0)],
             bands=[(0.0, 3.47, '#18191c')], side_bands=[(0.0, 3.47, '#18191c')],
             decals=[
                 dict(y0=-1.08, y1=1.08, z0=1.70, z1=3.06, r=0.14, c='#0b0d11', mat='glass', off=0.010, lod1=True),
                 dict(y0=-0.36, y1=0.36, z0=0.95, z1=3.08, r=0.03, c='#2a2c30', off=0.014),
                 dict(y0=0.82, y1=1.10, z0=1.22, z1=1.42, r=0.08, c='#ffffff', mat='glow', off=0.014, mirror=True, lod1=True),
                 dict(y0=-0.50, y1=0.50, z0=3.10, z1=3.24, r=0.01, c='#ff9a1f', mat='glow', off=0.014),
             ]),
    livery=dict(body='#e1251b', skirt='#2a2c30', skirt_top=1.0, stripe='#1c3f94', stripe0=1.05, stripe1=1.38,
                roof='#d2d4d6', roof_z=3.18, door='#e1251b', front='#18191c', front_wrap=0.9, wframe='#141518'),
    bogie=dict(wheel=0.74, wb=1.9, inset=2.2, shoes=True, equip_h=0.4, equip_w=2.0),
    coupler_z=0.75, gangway=None,
)


# --------------------------------------------------------------------- Victorian trains (historic.py)
def _historic(spec, part, lod):
    import historic
    return historic.build(spec, part, lod)


SPECS['met1863'] = dict(
    id='met1863', name='Metropolitan steam train', family='steam', W=2.6, H=3.77,
    years=[1863, 1905], lines=['metropolitan', 'district', 'circle', 'hammersmith'], ncars=5, formation='loco',
    builder='Beyer, Peacock & Co., Manchester (locomotives)',
    note='Condensing 4-4-0 tank engines (the A class, from 1864) hauling gas-lit wooden carriages; '
         'electric trains took over the inner London lines in 1905',
    parts={'cab': 'A class 4-4-0 tank locomotive', 'middle': 'eight-wheeled carriage'},
    cars={'cab': dict(L=9.52), 'middle': dict(L=12.46)}, custom=_historic, backdrop='brick',
)
SPECS['csl1890'] = dict(
    id='csl1890', name='City & South London train', family='electric', W=2.06, H=2.5,
    years=[1890, 1924], lines=['csl'], ncars=4, formation='loco',
    builder='Mather & Platt (first locomotives)',
    note="The world's first deep-level electric railway; with only slits for windows, "
         'its carriages were nicknamed padded cells',
    parts={'cab': 'electric locomotive', 'middle': '"padded cell" carriage'},
    cars={'cab': dict(L=5.16), 'middle': dict(L=10.72)}, custom=_historic, backdrop='brick',
)

# ------------------------------------------------------- period sub-surface stock: A60, C69, D78, O and P (period.py)
import period                                                    # noqa: E402
period.add(SPECS, subsurface)
