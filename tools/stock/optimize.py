"""Optimise the raw glTF binaries from build.py into models/stock/ and write index.json (step 2 of 2).

  python3 tools/stock/optimize.py RAW_DIR [OUT_DIR]

For each <id>.glb / <id>-lod1.glb: mark the 'glow' material KHR_materials_unlit (lit windows, lamps
and displays), then gltf-transform weld + meshopt (quantised positions 14 bit, normals 8 bit,
colours 8 bit). The web app loads them with GLTFLoader + MeshoptDecoder (js/stock3d.js).
"""
import json
import os
import struct
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))


def read_glb(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, ver, length = struct.unpack_from('<4sII', data, 0)
    assert magic == b'glTF'
    off = 12
    chunks = []
    while off < length:
        clen, ctype = struct.unpack_from('<II', data, off)
        chunks.append((ctype, data[off + 8: off + 8 + clen]))
        off += 8 + clen
    js = json.loads(chunks[0][1].decode('utf-8'))
    binc = chunks[1][1] if len(chunks) > 1 else b''
    return js, binc


def write_glb(path, js, binc):
    jb = json.dumps(js, separators=(',', ':')).encode('utf-8')
    jb += b' ' * ((4 - len(jb) % 4) % 4)
    binc += b'\0' * ((4 - len(binc) % 4) % 4)
    total = 12 + 8 + len(jb) + (8 + len(binc) if binc else 0)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<II', len(jb), 0x4E4F534A) + jb)
        if binc:
            f.write(struct.pack('<II', len(binc), 0x004E4942) + binc)


def patch(js, lod):
    used = set(js.get('extensionsUsed', []))
    for m in js.get('materials', []):
        name = m.get('name', '')
        pbr = m.setdefault('pbrMetallicRoughness', {})
        pbr['baseColorFactor'] = [1, 1, 1, 1]
        if name.endswith('glow'):
            m.setdefault('extensions', {})['KHR_materials_unlit'] = {}
            used.add('KHR_materials_unlit')
        if lod == 1:
            m['name'] = 'stock-lod1'
    if used:
        js['extensionsUsed'] = sorted(used)
    js.setdefault('asset', {})['copyright'] = 'Tube Time Machine: original interpretations, no logos or lettering'
    return js


def run(*a):
    r = subprocess.run(['npx', '-y', '@gltf-transform/cli', *a], capture_output=True, text=True)
    if r.returncode:
        print(r.stdout, r.stderr)
        raise SystemExit(f'gltf-transform {a[0]} failed')


def main():
    raw = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'models', 'stock')
    os.makedirs(out, exist_ok=True)
    stats = json.load(open(os.path.join(raw, 'stats.json')))
    idx_path = os.path.join(out, 'index.json')
    index = json.load(open(idx_path)) if os.path.exists(idx_path) else {}
    index.update({
        'about': 'Rolling-stock models for Tube Time Machine: original interpretations built from published '
                 'dimensions and photographs, with no logos, roundels or lettering. Built by tools/stock/ (Blender).',
        'units': 'metres; +X forward (the cab end of a cab car), +Y up, origin at rail-top level under the car centre',
        'lods': {'0': 'close-up: paint/metal/glass/glow materials (glow is KHR_materials_unlit)',
                 '1': 'many trains: one vertex-coloured material; _GLOW vertex attribute = 1 on lit windows and lamps'},
        'load': 'GLTFLoader + MeshoptDecoder (three/addons/libs/meshopt_decoder.module.js); see js/stock3d.js',
    })
    stocks = index.setdefault('stocks', {})
    aliases = []
    for sid, st in stats.items():
        entry = {k: st[k] for k in ('name', 'years', 'lines', 'cars', 'builder', 'family', 'width', 'height', 'length', 'parts') if st.get(k) is not None}
        if st.get('formation'):
            entry['formation'] = st['formation']
        if st.get('note'):
            entry['note'] = st['note']
        if st.get('model'):
            entry['model'] = st['model']
            aliases.append((sid, entry))
            stocks[sid] = entry
            continue
        entry['nodes'] = {'cab': f'{sid}_cab', 'middle': f'{sid}_middle'}
        safe = sid.replace('/', '-')
        for lod, suffix in ((0, ''), (1, '-lod1')):
            src = os.path.join(raw, f'{safe}{suffix}.glb')
            js, binc = read_glb(src)
            tmp = os.path.join(raw, f'{safe}{suffix}.patched.glb')
            write_glb(tmp, patch(js, lod), binc)
            welded = os.path.join(raw, f'{safe}{suffix}.weld.glb')
            run('weld', tmp, welded)
            dst = os.path.join(out, f'{safe}{suffix}.glb')
            run('meshopt', welded, dst, '--level', 'high', '--quantize-position', '14',
                '--quantize-normal', '8', '--quantize-color', '8', '--quantize-generic', '8')
            entry[f'lod{lod}'] = {'file': f'{safe}{suffix}.glb', 'bytes': os.path.getsize(dst),
                                  'triangles': {'cab': st['tris'][f'cab{lod}'], 'middle': st['tris'][f'middle{lod}']}}
            print(f'{sid} lod{lod}: {os.path.getsize(src) // 1024} KB raw -> {os.path.getsize(dst) // 1024} KB, '
                  f"tris cab {st['tris'][f'cab{lod}']} middle {st['tris'][f'middle{lod}']}")
        stocks[sid] = entry
    for sid, entry in aliases:
        src = stocks.get(entry['model'], {})
        for k in ('nodes', 'lod0', 'lod1'):
            if k in src:
                entry[k] = src[k]
    with open(idx_path, 'w') as f:
        json.dump(index, f, indent=1)
        f.write('\n')


main()
