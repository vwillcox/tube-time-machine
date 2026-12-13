"""Blender scene helpers shared by build.py (glTF export) and render.py (Cycles beauty shots)."""
import math
import bpy
from stocklib import MAT_NAMES, build_car


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_materials(mode='export', prefix=''):
    """The four car materials. In 'render' mode glow is a real emitter and paint has a clear coat;
    in 'export' mode everything is a plain Principled BSDF reading the 'Col' attribute (glow is
    turned into KHR_materials_unlit afterwards by optimize.py)."""
    mats = []
    for name in MAT_NAMES:
        m = bpy.data.materials.new(prefix + name)
        m.use_nodes = True
        nt = m.node_tree
        for n in list(nt.nodes):
            nt.nodes.remove(n)
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        attr = nt.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Col'
        if name == 'glow' and mode == 'render':
            # a lit interior behind glass: emission, with the glass's own reflection on top
            em = nt.nodes.new('ShaderNodeEmission')
            em.inputs['Strength'].default_value = 1.6
            nt.links.new(attr.outputs['Color'], em.inputs['Color'])
            gl = nt.nodes.new('ShaderNodeBsdfGlossy')
            gl.inputs['Roughness'].default_value = 0.04
            gl.inputs['Color'].default_value = (1, 1, 1, 1)
            lw = nt.nodes.new('ShaderNodeLayerWeight')
            lw.inputs['Blend'].default_value = 0.18
            mx = nt.nodes.new('ShaderNodeMixShader')
            nt.links.new(lw.outputs['Fresnel'], mx.inputs['Fac'])
            nt.links.new(em.outputs[0], mx.inputs[1])
            nt.links.new(gl.outputs[0], mx.inputs[2])
            nt.links.new(mx.outputs[0], out.inputs['Surface'])
        else:
            b = nt.nodes.new('ShaderNodeBsdfPrincipled')
            nt.links.new(attr.outputs['Color'], b.inputs['Base Color'])
            rough = {'paint': 0.38, 'metal': 0.32, 'glass': 0.14, 'glow': 1.0}[name]
            b.inputs['Roughness'].default_value = rough
            b.inputs['Metallic'].default_value = 0.85 if name == 'metal' else 0.0
            if mode == 'render' and name == 'paint':
                b.inputs['Coat Weight'].default_value = 0.25
                b.inputs['Coat Roughness'].default_value = 0.08
            nt.links.new(b.outputs[0], out.inputs['Surface'])
        mats.append(m)
    return mats


def bm_to_object(B, name, mats, smooth_angle=34):
    bm = B.finish()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if 'Col' in me.color_attributes:
        me.color_attributes.active_color = me.color_attributes['Col']
        me.color_attributes.render_color_index = me.color_attributes.find('Col')
    for m in mats:
        me.materials.append(m)
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(smooth_angle))
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def tri_count(ob):
    me = ob.data
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def build_object(spec, part, lod, mats, name=None):
    B = build_car(spec, part, lod)
    return bm_to_object(B, name or f"{spec['id']}_{part}", mats)
