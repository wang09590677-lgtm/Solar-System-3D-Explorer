import os, io, json, struct
import numpy as np
from PIL import Image, ImageEnhance

R = r'D:\自研游戏\太阳系'

# 1. Soften Earth ocean roughness for natural satellite sun glint
rp = os.path.join(R, 'textures', 'earth_roughness_2k.jpg')
r = np.asarray(Image.open(rp).convert('L'), dtype=np.float32) / 255.0
r2 = np.where(r < 0.6, 0.52, r)
Image.fromarray(np.clip(r2 * 255, 0, 255).astype(np.uint8)).save(rp, quality=94, subsampling=0)
print('earth ocean roughness softened -> 0.52')


def read_glb(path):
    raw = open(path, 'rb').read()
    jlen = int.from_bytes(raw[12:16], 'little')
    g = json.loads(raw[20:20 + jlen])
    bdata = bytearray(raw[20 + jlen + 8:])
    return g, bdata


def write_glb(path, g, bdata):
    while len(bdata) % 4 != 0:
        bdata.append(0)
    jb = json.dumps(g, separators=(',', ':')).encode('utf-8')
    while len(jb) % 4 != 0:
        jb += b' '
    total = 12 + 8 + len(jb) + 8 + len(bdata)
    out = bytearray(b'glTF' + struct.pack('<II', 2, total) + struct.pack('<I', len(jb)) + b'JSON' + jb)
    out += struct.pack('<I', len(bdata)) + b'BIN\x00' + bytes(bdata)
    open(path, 'wb').write(out)


# 2. Restore clean NASA Phobos/Deimos GLBs without fake normal maps; mild contrast + sharpen
for mid, contrast in [('phobos', 1.25), ('deimos', 1.35)]:
    src = os.path.join(R, 'assets_dl', 'tex_backup', f'{mid}_before_normal.glb')
    g, bdata = read_glb(src)
    for m in g.get('materials', []):
        m.pop('normalTexture', None)
        m['pbrMetallicRoughness']['roughnessFactor'] = 0.93
        m['pbrMetallicRoughness']['metallicFactor'] = 0.0
    mat0 = g['materials'][0]['pbrMetallicRoughness']
    ti = mat0['baseColorTexture']['index']
    ii = g['textures'][ti]['source']
    bv = g['bufferViews'][g['images'][ii]['bufferView']]
    off = bv.get('byteOffset', 0)
    blob = bytes(bdata[off:off + bv['byteLength']])
    im = Image.open(io.BytesIO(blob)).convert('RGB')
    im = ImageEnhance.Contrast(im).enhance(contrast)
    im = ImageEnhance.Sharpness(im).enhance(1.35)
    buf = io.BytesIO()
    im.save(buf, format='JPEG', quality=93, subsampling=0)
    nb = buf.getvalue()
    while len(bdata) % 4 != 0:
        bdata.append(0)
    noff = len(bdata)
    bdata.extend(nb)
    g['bufferViews'].append({'buffer': 0, 'byteOffset': noff, 'byteLength': len(nb)})
    g['images'][ii]['bufferView'] = len(g['bufferViews']) - 1
    g['images'][ii]['mimeType'] = 'image/jpeg'
    write_glb(os.path.join(R, 'models', 'moons_glb', f'{mid}.glb'), g, bdata)
    print(mid, 'clean restored size KB:', os.path.getsize(os.path.join(R, 'models', 'moons_glb', f'{mid}.glb')) // 1024)
