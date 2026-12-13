"""Cycles beauty shots and a to-scale lineup of the rolling-stock models.

  blender -b --python tools/stock/render.py -- --out DIR [--ids 2009,1995] [--mode beauty|views|thumb|lineup]
          [--samples 48] [--res 1280x720] [--lod 0]

beauty: a three-quarter view of a short train in a simple platform tunnel, one image per stock.
views:  four quick views per stock (front, three-quarter, side, rear three-quarter) for checking shapes.
lineup: every cab car side by side to scale (orthographic), with label positions in lineup.json.
Keeps the GPU load modest (low samples + denoising) because the machine is shared.
"""
import json
import math
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import specs as SP                       # noqa: E402
from blendutil import reset_scene, make_materials, build_object   # noqa: E402


def args():
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = dict(out='.', ids=None, mode='beauty', samples=48, res='1280x720', lod=0, cars=3)
    i = 0
    while i < len(a):
        k = a[i].lstrip('-')
        o[k] = a[i + 1]
        i += 2
    o['ids'] = o['ids'].split(',') if o['ids'] else None
    o['samples'] = int(o['samples'])
    o['lod'] = int(o['lod'])
    o['cars'] = int(o['cars'])
    o['w'], o['h'] = (int(v) for v in o['res'].split('x'))
    return o


def setup_cycles(samples, w, h):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for dev in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = dev
            prefs.get_devices()
            if any(d.type == dev for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == dev
                sc.cycles.device = 'GPU'
                break
        except Exception:
            continue
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 6
    sc.cycles.glossy_bounces = 3
    sc.cycles.transparent_max_bounces = 2
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 90
    # Standard keeps the liveries' reds and blues true (AgX desaturates them towards salmon)
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.view_settings.exposure = -0.35


def mat(name, colour, rough=0.6, emit=None, strength=1.0, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = colour
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = emit
        b.inputs['Emission Strength'].default_value = strength
    return m


def add_box(name, c, size, m):
    bpy.ops.mesh.primitive_cube_add(size=1, location=c)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    o.data.materials.append(m)
    return o


def backdrop(H, length, side=1, kind='tunnel'):
    """A platform tunnel: platform on the +Y side, track bed, rails, a tiled vault and strip lights."""
    lin = lambda h: tuple(((int(h[i:i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 for i in (1, 3, 5)) + (1,)
    brick = kind == 'brick'          # the Met's cut-and-cover: sooty brick, gas light, no conductor rails
    tile = mat('tile', lin('#6e4532' if brick else '#a99f8a'), 0.75 if brick else 0.3)
    dark = mat('vault', lin('#2a221d' if brick else '#3a3836'), 0.8)
    ballast = mat('ballast', lin('#2a2725'), 0.95)
    plat = mat('platform', lin('#5d5a55'), 0.85)
    edge = mat('edge', lin('#cfc8b8' if brick else '#f2c200'), 0.6)
    steel = mat('rail', lin('#9a9a9a'), 0.3, metal=1.0)
    lamp = mat('lamp', (1, 1, 1, 1), 0.5, emit=(1.0, 0.78, 0.5, 1) if brick else (1.0, 0.96, 0.9, 1), strength=2.5)
    R = max(3.3, H * 1.12 + 0.6)
    yc = 1.6 * side
    x0, x1 = -length, 30
    # track bed and rails
    add_box('bed', ((x0 + x1) / 2, 0, -0.12), (x1 - x0, 4.0, 0.24), ballast)
    for y in (-0.7175 - 0.035, 0.7175 + 0.035):
        add_box('rail', ((x0 + x1) / 2, y, -0.06), (x1 - x0, 0.07, 0.12), steel)
    if not brick:
        add_box('rail3', ((x0 + x1) / 2, 0.0, -0.02), (x1 - x0, 0.08, 0.06), steel)
        add_box('rail4', ((x0 + x1) / 2, -1.12, -0.02), (x1 - x0, 0.08, 0.06), steel)
    # platform
    ph = 0.68 if H < 3.2 or brick else 0.95
    add_box('platform', ((x0 + x1) / 2, side * (1.48 + 2.5), ph / 2 - 0.2), (x1 - x0, 5.0, ph + 0.4), plat)
    add_box('edge', ((x0 + x1) / 2, side * 1.62, ph + 0.003), (x1 - x0, 0.28, 0.01), edge)
    # vault: a half cylinder seen from inside, tiles low, dark high
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=R + 1.2, depth=x1 - x0, location=((x0 + x1) / 2, yc, 0.4),
                                        rotation=(0, math.pi / 2, 0), end_fill_type='NOTHING')
    v = bpy.context.active_object
    v.data.materials.append(tile)
    bpy.ops.object.shade_smooth()
    v.data.materials.append(dark)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.flip_normals()
    bpy.ops.object.mode_set(mode='OBJECT')
    for p in v.data.polygons:
        p.material_index = 1 if p.center.z > 2.8 + (H - 2.9) else 0
    # strip lights along the vault
    if brick:                                          # gas lamps along the platform wall, not strip lights
        for i, x in enumerate(range(int(x0) + 4, int(x1), 9)):
            add_box('gas', (x, side * 3.9, 3.0), (0.16, 0.16, 0.22), lamp)
            L = bpy.data.lights.new(f'gas{i}', 'POINT')
            L.energy, L.color, L.shadow_soft_size = 260, (1.0, 0.72, 0.42), 0.15
            ob = bpy.data.objects.new(f'gas{i}', L)
            ob.location = (x, side * 3.7, 3.0)
            bpy.context.scene.collection.objects.link(ob)
    for y in (() if brick else (side * 2.6, -side * 0.6)):
        add_box('lamp', ((x0 + x1) / 2, y + yc - 1.6 * side, R + 0.1 + (0.2 if y * side > 0 else 0.5)), (x1 - x0, 0.12, 0.05), lamp)
    # end wall far away (dark)
    add_box('farwall', (x0 - 0.5, yc, 2), (0.2, 14, 8), dark)
    return ph


def world(strength=0.35):
    w = bpy.data.worlds.new('w')
    bpy.context.scene.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.05, 0.055, 0.065, 1)
    bg.inputs['Strength'].default_value = strength


def area(name, loc, target, size, power, colour=(1, 0.97, 0.92)):
    d = bpy.data.lights.new(name, 'AREA')
    d.size = size
    d.energy = power
    d.color = colour
    o = bpy.data.objects.new(name, d)
    o.location = loc
    bpy.context.scene.collection.objects.link(o)
    direction = Vector(target) - Vector(loc)
    o.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    return o


def camera(loc, target, lens=32, ortho=None):
    c = bpy.data.cameras.new('cam')
    c.lens = lens
    c.clip_end = 500
    if ortho:
        c.type = 'ORTHO'
        c.ortho_scale = ortho
    o = bpy.data.objects.new('cam', c)
    o.location = loc
    bpy.context.scene.collection.objects.link(o)
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.camera = o
    return o


def place_train(spec, mats, lod, ncars):
    """Cab car leading (+x), middles behind. Returns the x of the cab front."""
    cab = build_object(spec, 'cab', lod, mats, f"{spec['id']}_cab")
    Lc = spec['cars']['cab']['L']
    Lm = spec['cars']['middle']['L']
    cab.location.x = 0
    x = -Lc / 2
    for i in range(ncars - 1):
        o = build_object(spec, 'middle', lod, mats, f"{spec['id']}_mid{i}")
        o.location.x = x - Lm / 2
        x -= Lm
    return Lc / 2


def beauty(o, sid, spec):
    reset_scene()
    setup_cycles(o['samples'], o['w'], o['h'])
    mats = make_materials('render')
    front = place_train(spec, mats, o['lod'], o['cars'])
    H = spec['H']
    world(0.25)
    ph = backdrop(H, 60, kind=spec.get('backdrop', 'tunnel'))
    s = H / 2.9
    cam = camera((front + 6.2 * s, 3.4 * s + 0.4, ph + 1.05 * s), (front - 6.0, -0.35, H * 0.5), lens=30)
    area('key', (front + 4.5, 2.2, H + 1.6), (front, 0, H * 0.45), 3.0, 450 * s * s)
    area('fill', (front + 8, -2.5, 1.4), (front, 0, 1.2), 4.0, 180 * s * s, (0.85, 0.9, 1.0))
    area('rim', (front - 8, 2.5, H + 1.2), (front - 3, 0, H * 0.5), 4.0, 260 * s * s)
    bpy.context.scene.render.filepath = os.path.join(o['out'], f'{sid}-beauty.jpg')
    bpy.ops.render.render(write_still=True)


def views(o, sid, spec):
    reset_scene()
    setup_cycles(max(8, o['samples']), o['w'], o['h'])
    mats = make_materials('render')
    front = place_train(spec, mats, o['lod'], 2)
    H = spec['H']
    world(1.0)
    area('key', (front + 6, 6, H + 5), (front - 4, 0, 1), 8.0, 2500)
    area('fill', (front + 6, -6, H + 3), (front - 4, 0, 1), 8.0, 1200)
    add_box('ground', (0, 0, -0.05), (120, 40, 0.1), mat('g', (0.3, 0.3, 0.3, 1), 0.9))
    shots = {
        'front': ((front + 9, 0, 1.5), (front, 0, 1.45), 50),
        'q34': ((front + 7, 5.5, 2.2), (front - 4, 0, 1.3), 35),
        'side': ((0, 22, 1.6), (0, 0, 1.4), 35),
        'rear34': ((front - 30, -7, 2.4), (front - 22, 0, 1.4), 35),
    }
    for k, (loc, tgt, lens) in shots.items():
        camera(loc, tgt, lens)
        bpy.context.scene.render.filepath = os.path.join(o['out'], f'{sid}-{k}.jpg')
        bpy.ops.render.render(write_still=True)


def thumb(o, sid, spec):
    """A small three-quarter picture for the gallery picker: transparent background, soft shadow, webp."""
    reset_scene()
    setup_cycles(o['samples'], o['w'], o['h'])
    sc = bpy.context.scene
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = 'WEBP'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.image_settings.quality = 82
    mats = make_materials('render')
    front = place_train(spec, mats, o['lod'], 2)
    H = spec['H']
    s = H / 2.9
    world(1.0)
    area('key', (front + 6, 6, H + 5), (front - 4, 0, 1), 8.0, 2500)
    area('fill', (front + 6, -6, H + 3), (front - 4, 0, 1), 8.0, 1200)
    add_box('ground', (0, 0, -0.05), (120, 40, 0.1), mat('g', (0.3, 0.3, 0.3, 1), 0.9))
    bpy.data.objects['ground'].is_shadow_catcher = True
    camera((front + 5.4 * s, 4.3 * s, 1.75 * s), (front - 2.6 * s, 0, 1.2 * s), 35)
    sc.render.filepath = os.path.join(o['out'], f'{sid}.webp')
    bpy.ops.render.render(write_still=True)


def lineup(o, sl):
    """Cab cars side by side, fronts level, viewed from a front three-quarter angle with an
    orthographic camera so everything is to scale."""
    reset_scene()
    setup_cycles(o['samples'], o['w'], o['h'])
    mats = make_materials('render')
    world(0.9)
    gap = 4.2
    objs = []
    y = 0
    for sid, spec in sl:
        ob = build_object(spec, 'cab', o['lod'], mats, f'{sid}_cab')
        Lc = spec['cars']['cab']['L']
        ob.location = (-Lc / 2, y, 0)
        objs.append((sid, spec, ob, y))
        y -= gap
    n = len(objs)
    yc = -(n - 1) * gap / 2
    add_box('ground', (-8, yc, -0.05), (60, n * gap + 40, 0.1), mat('g', (0.18, 0.18, 0.19, 1), 0.85))
    for sid, spec, ob, yy in objs:
        add_box('sleeper', (-8, yy, 0.0), (40, 2.6, 0.02), mat('b', (0.08, 0.075, 0.07, 1), 0.95))
    yaw = math.radians(28)
    d = 60
    tgt = Vector((-2.5, yc, 1.6))
    loc = tgt + Vector((math.cos(yaw) * d, math.sin(yaw) * d, d * 0.12))
    width = n * gap * math.cos(yaw) + 10
    cam = camera(tuple(loc), tuple(tgt), ortho=width)
    area('key', (20, yc + 30, 25), (0, yc, 0), 30, 30000)
    area('fill', (25, yc - 30, 12), (0, yc, 0), 30, 12000, (0.85, 0.9, 1))
    sc = bpy.context.scene
    sc.render.filepath = os.path.join(o['out'], 'lineup-raw.jpg')
    bpy.ops.render.render(write_still=True)
    from bpy_extras.object_utils import world_to_camera_view
    labels = []
    for sid, spec, ob, yy in objs:
        p = world_to_camera_view(sc, cam, Vector((0.0, yy, 0.0)))
        top = world_to_camera_view(sc, cam, Vector((0.0, yy, spec['H'])))
        labels.append(dict(id=sid, name=spec['name'], x=p.x * o['w'], y=(1 - p.y) * o['h'], top=(1 - top.y) * o['h'],
                           H=spec['H'], W=spec['W']))
    with open(os.path.join(o['out'], 'lineup.json'), 'w') as f:
        json.dump(labels, f, indent=1)


def main():
    o = args()
    os.makedirs(o['out'], exist_ok=True)
    sl = SP.get(o['ids'])
    if o['mode'] == 'lineup':
        lineup(o, list(sl.items()))
        return
    for sid, spec in sl.items():
        if spec.get('model'):          # shares another stock's bodyshell (and picture)
            continue
        {'beauty': beauty, 'views': views, 'thumb': thumb}[o['mode']](o, sid, spec)


main()
