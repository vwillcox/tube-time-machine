"""Build the rolling-stock models and export raw glTF binaries (step 1 of 2).

  blender -b --python tools/stock/build.py -- --out /tmp/raw [--ids 2009,1995]

Writes <id>.glb (LOD0) and <id>-lod1.glb (LOD1), each with two nodes, '<id>_cab' and
'<id>_middle', plus stats.json with triangle counts and the facts index.json needs.
Then run tools/stock/optimize.py to weld, quantise and meshopt-compress them into models/stock/.
"""
import json
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import specs as SP                                              # noqa: E402
from blendutil import reset_scene, make_materials, build_object, tri_count   # noqa: E402


def args():
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = dict(out='.', ids=None)
    for i in range(0, len(a) - 1, 2):
        o[a[i].lstrip('-')] = a[i + 1]
    o['ids'] = o['ids'].split(',') if o['ids'] else None
    return o


def export(path, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for ob in objs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_apply=True,
        export_normals=True, export_texcoords=False, export_attributes=True,
        export_vertex_color='ACTIVE', export_all_vertex_colors=False,
        export_materials='EXPORT', export_yup=True, export_extras=False,
        export_cameras=False, export_lights=False)


def main():
    o = args()
    os.makedirs(o['out'], exist_ok=True)
    stats = {}
    for sid, spec in SP.get(o['ids']).items():
        st = dict(name=spec['name'], years=spec.get('years'), lines=spec.get('lines', []),
                  cars=spec.get('ncars'), builder=spec.get('builder'), family=spec.get('family'),
                  width=spec['W'], height=spec['H'], note=spec.get('note'),
                  length={p: spec['cars'][p]['L'] for p in ('cab', 'middle')},
                  parts=spec.get('parts', {'cab': 'driving car', 'middle': 'intermediate car'}),
                  formation=spec.get('formation'), tris={})
        if spec.get('model'):          # same bodyshell as another stock: share its files
            st['model'] = spec['model']
            stats[sid] = st
            continue
        for lod in (0, 1):
            reset_scene()
            mats = make_materials('export', prefix='' if lod == 0 else 'lod1_')
            if lod == 1:
                mats = [mats[0]]          # one material: colour from the vertices, glow in _GLOW
            objs = []
            for part in ('cab', 'middle'):
                ob = build_object(spec, part, lod, mats, f'{sid}_{part}')
                if lod == 1:
                    for p in ob.data.polygons:
                        p.material_index = 0
                objs.append(ob)
                st['tris'][f'{part}{lod}'] = tri_count(ob)
            fn = f'{sid}.glb' if lod == 0 else f'{sid}-lod1.glb'
            export(os.path.join(o['out'], fn), objs)
        stats[sid] = st
        print('BUILT', sid, st['tris'])
    with open(os.path.join(o['out'], 'stats.json'), 'w') as f:
        json.dump(stats, f, indent=1)


main()
