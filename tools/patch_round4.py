import os, io, json, struct
import numpy as np
from PIL import Image, ImageEnhance

R = r'D:\自研游戏\太阳系'
TEX = os.path.join(R, 'textures')


def rep(rel, pairs):
    p = os.path.join(R, rel)
    s = open(p, encoding='utf-8').read()
    for i, (o, n) in enumerate(pairs):
        c = s.count(o)
        assert c == 1, f'{rel} #{i} count={c}: {o[:110]!r}'
        s = s.replace(o, n, 1)
    open(p, 'w', encoding='utf-8').write(s)
    print(rel, 'patched', len(pairs))


# 1. Fix ALL negative-base pow() in GLSL shaders (undefined behavior -> NaN on ANGLE/D3D11)
rep('src/dynamics.js', [
    ("""        float dry = exp(-pow((abs(lat) - 0.49), 2.0) * 16.0) * -0.16;""",
     """        float _dryD = abs(lat) - 0.49;
        float dry = exp(-_dryD * _dryD * 16.0) * -0.16;"""),
    ("""        float storm = exp(-pow((abs(lat) - 0.91), 2.0) * 7.0) * 0.20;""",
     """        float _stD = abs(lat) - 0.91;
        float storm = exp(-_stD * _stD * 7.0) * 0.20;"""),
    ("""        _scat = exp( -pow( (_nl - 0.04) * 5.5, 2.0 ) ) * uScatter * 0.55;""",
     """        float _td = (_nl - 0.04) * 5.5;
        _scat = exp( -_td * _td ) * uScatter * 0.55;"""),
    ("""        float sunset = exp(-pow((ndl - 0.05) * 6.5, 2.0));""",
     """        float _sd = (ndl - 0.05) * 6.5;
        float sunset = exp(-_sd * _sd);"""),
    ("""        float polarVeil = exp(-pow((abs(p.y) - 0.90) * 12.0, 2.0)) * (0.35 + 0.65 * wisp) * 0.55;
        // 中纬山脊/盆地背风侧拉丝云带（塔尔西斯、埃律西昂晨云）
        float ridgeBand = exp(-pow((abs(p.y) - 0.33) * 10.0, 2.0)) * smoothstep(0.0, 0.14, streak) * 0.38;""",
     """        float _pv = (abs(p.y) - 0.90) * 12.0;
        float polarVeil = exp(-_pv * _pv) * (0.35 + 0.65 * wisp) * 0.55;
        // 中纬山脊/盆地背风侧拉丝云带（塔尔西斯、埃律西昂晨云）
        float _rb = (abs(p.y) - 0.33) * 10.0;
        float ridgeBand = exp(-_rb * _rb) * smoothstep(0.0, 0.14, streak) * 0.38;"""),
])

rep('src/scene.js', [
    ("""          float lassell = exp(-pow((r - 2.24) / 0.085, 2.0)) * 0.14;""",
     """          float _lr = (r - 2.24) / 0.085;
          float lassell = exp(-_lr * _lr) * 0.14;"""),
    ("""          float arcMask = exp(-pow(a1 / 0.22, 2.0)) * (0.65 + 0.35 * sin(ang * 95.0));""",
     """          float _ar = a1 / 0.22;
          float arcMask = exp(-_ar * _ar) * (0.65 + 0.35 * sin(ang * 95.0));"""),
    # 2. Venus: silky laminar cloud texture, NO plaster normal relief
    ("""          const vn = await loadDirectTexture('textures/venus_clouds_normal_4k.jpg', {
            srgb: false, anisotropy: maxAniso, repeat: [1, -1], offset: [0.25, 1],
          });
          if (vn) {
            mat.normalMap = vn;
            mat.normalScale = new THREE.Vector2(0.42, 0.42);
            mat.roughness = 0.96;
            mat.needsUpdate = true;
          }""",
     """          // 金星云顶为高速层流硫酸云（柔滑人字纹），不做粗糙浮雕法线，保持照片级丝滑质感
          mat.normalMap = null;
          mat.roughness = 0.96;
          mat.metalness = 0.0;
          mat.envMapIntensity = 0.2;
          mat.needsUpdate = true;"""),
    # 3. Earth specular glint softer still
    ("""          this._earthGate = applyNightSideGate(mat, 0.004, sunDirU, 0.45);""",
     """          this._earthGate = applyNightSideGate(mat, 0.004, sunDirU, 0.28);"""),
])


# 4. Process silky SSS Venus cloud map into natural creamy albedo (remove tiny bottom line artifact)
sss = Image.open(os.path.join(TEX, 'venus_clouds_sss_4k.jpg')).convert('RGB')
arr = np.asarray(sss, dtype=np.float32) / 255.0
H, W = arr.shape[:2]
# Locate & repair short horizontal dark seam line in bottom 12%
g = arr.mean(axis=2)
repaired = 0
for y in range(int(H * 0.88), H - 4):
    row_min = g[y]
    # short dark dashes: pixels significantly darker than vertical neighbors
    for x in range(W - 60):
        seg = row_min[x:x + 40]
        nbr = 0.5 * (g[y - 4][x:x + 40] + g[y + 4][x:x + 40])
        bad = seg < (nbr - 0.09)
        if 8 <= int(bad.sum()) <= 45 and bad.any():
            idxs = np.nonzero(bad)[0] + x
            for xx in idxs:
                arr[y, xx] = 0.5 * (arr[y - 4, xx] + arr[y + 4, xx])
            repaired += len(idxs)
lum = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
# Contrast & tone map to natural creamy ivory (sRGB mean ~[212, 200, 174])
l_mu = float(lum.mean())
l_std = float(lum.std())
norm = (lum - l_mu) / max(l_std, 1e-4)
Rch = np.clip(212.0 + norm * 13.5, 130, 248)
Gch = np.clip(200.0 + norm * 12.8, 125, 242)
Bch = np.clip(174.0 + norm * 11.2, 105, 228)
out = np.stack([Rch, Gch, Bch], axis=-1).astype(np.uint8)
Image.fromarray(out).save(os.path.join(TEX, 'venus_natural_4k.jpg'), quality=95, subsampling=0)
print(f'Venus silky texture saved (repaired seam pixels: {repaired})')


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


def replace_basecolor(g, bdata, pil_im):
    mat0 = g['materials'][0]['pbrMetallicRoughness']
    ti = mat0['baseColorTexture']['index']
    ii = g['textures'][ti]['source']
    buf = io.BytesIO()
    pil_im.save(buf, format='JPEG', quality=94, subsampling=0)
    nb = buf.getvalue()
    while len(bdata) % 4 != 0:
        bdata.append(0)
    noff = len(bdata)
    bdata.extend(nb)
    g['bufferViews'].append({'buffer': 0, 'byteOffset': noff, 'byteLength': len(nb)})
    g['images'][ii]['bufferView'] = len(g['bufferViews']) - 1
    g['images'][ii]['mimeType'] = 'image/jpeg'


# 5. Realistic albedo factors for Phobos / Deimos / Proteus and sharper Proteus diffuse & normal
for mid, bf in [('phobos', [0.56, 0.54, 0.52, 1.0]), ('deimos', [0.60, 0.58, 0.56, 1.0])]:
    p = os.path.join(R, 'models', 'moons_glb', f'{mid}.glb')
    g, bdata = read_glb(p)
    for m in g['materials']:
        m['pbrMetallicRoughness']['baseColorFactor'] = bf
    write_glb(p, g, bdata)
    print(mid, 'baseColorFactor set to', bf)

# Proteus: re-read clean backup, attach official normal (scale 1.85), sharpen diffuse, darken albedo
psrc = os.path.join(R, 'assets_dl', 'tex_backup', 'proteus_before_normal.glb')
if os.path.exists(psrc):
    g, bdata = read_glb(psrc)
else:
    g, bdata = read_glb(os.path.join(R, 'models', 'moons_glb', 'proteus.glb'))
# keep existing normalTexture (already verified slot 0 -> texture 0 -> image 0)
for m in g['materials']:
    if 'normalTexture' not in m:
        # find normal image index by name
        nii = next((i for i, im in enumerate(g['images']) if 'normal' in (im.get('name') or '').lower()), None)
        if nii is not None:
            nti = next((i for i, t in enumerate(g['textures']) if t.get('source') == nii), None)
            if nti is None:
                g['textures'].append({'source': nii})
                nti = len(g['textures']) - 1
            m['normalTexture'] = {'index': nti, 'scale': 1.85}
    else:
        m['normalTexture']['scale'] = 1.85
    m['pbrMetallicRoughness']['baseColorFactor'] = [0.52, 0.50, 0.48, 1.0]
    m['pbrMetallicRoughness']['roughnessFactor'] = 0.95
    m['pbrMetallicRoughness']['metallicFactor'] = 0.0
    ti = m['pbrMetallicRoughness']['baseColorTexture']['index']
    ii = g['textures'][ti]['source']
    bv = g['bufferViews'][g['images'][ii]['bufferView']]
    off = bv.get('byteOffset', 0)
    blob = bytes(bdata[off:off + bv['byteLength']])
    im = Image.open(io.BytesIO(blob)).convert('RGB')
    im = ImageEnhance.Contrast(im).enhance(1.4)
    im = ImageEnhance.Sharpness(im).enhance(1.6)
    replace_basecolor(g, bdata, im)
write_glb(os.path.join(R, 'models', 'moons_glb', 'proteus.glb'), g, bdata)
print('proteus enhanced')
