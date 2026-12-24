# -*- coding: utf-8 -*-
"""Second-pass precision tuning of textures & moon normal maps (Python38 numpy)."""
import io
import os
import sys
import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, os.path.dirname(__file__))
import prep_upgrade_textures as m

TEX = m.TEX


def prep_venus_v2():
    sss = np.asarray(Image.open(os.path.join(TEX, 'venus_clouds_sss_4k.jpg')).convert('RGB'), dtype=np.float32) / 255.0
    lum = 0.299 * sss[:, :, 0] + 0.587 * sss[:, :, 1] + 0.114 * sss[:, :, 2]
    lum_u8 = np.clip(lum * 255, 0, 255).astype(np.uint8)
    lp = Image.fromarray(lum_u8)
    b10 = np.asarray(lp.filter(ImageFilter.GaussianBlur(10)), dtype=np.float32) / 255.0
    b2 = np.asarray(lp.filter(ImageFilter.GaussianBlur(2.0)), dtype=np.float32) / 255.0
    detail = (lum - b10) * 1.7 + (lum - b2) * 1.0

    fb = Image.open(os.path.join(m.ROOT, 'assets_dl', 'fbx_carved', '金星_6436945.png')).convert('L').resize(lp.size, Image.LANCZOS)
    fba = np.asarray(fb, dtype=np.float32) / 255.0
    fbb = np.asarray(fb.filter(ImageFilter.GaussianBlur(5)), dtype=np.float32) / 255.0
    comb = detail + (fba - fbb) * 0.35
    comb = comb - comb.mean()
    comb = comb / comb.std() * 0.070  # 7% albedo std -> visible cloud structure

    # Midtone albedo sRGB mean ~[218, 202, 166] (linear ~0.56) with local contrast amplitude ~±22 RGB
    R = 218.0 + comb / 0.070 * 21.0
    G = R - 15.5
    B = R - 50.0
    H = R.shape[0]
    lat_norm = np.linspace(-1, 1, H)[:, None]
    # Subtle large-scale equatorial bright band & darker polar hood (real Venus cloud structure)
    band = -8.0 * np.cos(lat_norm * 2.6) + 5.0 * (lat_norm ** 2)
    col = np.stack([R + band, G + band, B + band * 0.8], axis=-1)
    col = np.clip(col, 120, 250).astype(np.uint8)
    Image.fromarray(col).save(os.path.join(TEX, 'venus_natural_4k.jpg'), quality=95, subsampling=0)
    nrm = m.height_to_normal_rgb(comb * 12.0, strength=0.6)
    Image.fromarray(nrm).save(os.path.join(TEX, 'venus_clouds_normal_4k.jpg'), quality=92)
    print('Venus v2 mean RGB:', col.reshape(-1, 3).mean(axis=0).round(1), 'std R:', round(float(col[:, :, 0].std()), 1))


def prep_neptune_v2():
    b2 = Image.open(os.path.join(TEX, '2k_neptune.jpg')).convert('RGB').resize((4096, 2048), Image.LANCZOS)
    b = np.asarray(b2, dtype=np.float32)
    # Deep Voyager azure, slightly more luminous than v1
    b[:, :, 0] = b[:, :, 0] * 0.98
    b[:, :, 1] = b[:, :, 1] * 1.10
    b[:, :, 2] = np.minimum(255.0, b[:, :, 2] * 1.12)
    # White cirrus streaks from neptune_4k positive high-pass in R channel (clouds raise R over azure background)
    n4 = np.asarray(Image.open(os.path.join(TEX, 'neptune_4k.jpg')).convert('RGB'), dtype=np.float32)
    r4 = n4[:, :, 0]
    r4b = np.asarray(Image.fromarray(r4.astype(np.uint8)).filter(ImageFilter.GaussianBlur(14)), dtype=np.float32)
    cirrus = np.maximum(0.0, r4 - r4b - 5.0) * 0.85
    b[:, :, 0] += cirrus * 0.95
    b[:, :, 1] += cirrus * 1.05
    b[:, :, 2] += cirrus
    out = Image.fromarray(np.clip(b, 0, 255).astype(np.uint8)).filter(ImageFilter.UnsharpMask(radius=3, percent=55, threshold=2))
    out.save(os.path.join(TEX, 'neptune_voyager_4k.jpg'), quality=95, subsampling=0)
    print('Neptune v2 mean RGB:', np.asarray(out).reshape(-1, 3).mean(axis=0).round(1))


def prep_pluto_v2():
    bak = os.path.join(m.BAK, 'pluto_8k_orig.jpg')
    im = Image.open(bak).convert('RGB')
    im4 = im.resize((4096, 2048), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=1.5, percent=65, threshold=3))
    im4.save(os.path.join(TEX, 'pluto_nh_4k.jpg'), quality=94, subsampling=0)
    # Gentle large-scale landform relief only (blur 5px, weak amplitude) so albedo stains do NOT become trenches
    lg = np.asarray(im4.convert('L').filter(ImageFilter.GaussianBlur(4.5)), dtype=np.float32)
    nrm = m.height_to_normal_rgb(lg, strength=0.42)
    Image.fromarray(nrm).save(os.path.join(TEX, 'pluto_normal_4k.png'))
    print('Pluto v2 gentle normal & moderate sharpen saved')


def prep_moon_normals_v2():
    from PIL import ImageFilter as IF
    for mid, nscale, colfac in [
        ('phobos', 1.0, 0.88),
        ('deimos', 0.85, 0.96),
    ]:
        bak = os.path.join(m.BAK, f'{mid}_before_normal.glb')
        g, bdata = m._glb_read(bak)
        pbr0 = g['materials'][0]['pbrMetallicRoughness']
        tex_i = pbr0['baseColorTexture']['index']
        im_i = g['textures'][tex_i]['source']
        bv = g['bufferViews'][g['images'][im_i]['bufferView']]
        blob = bytes(bdata[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']])
        diff = Image.open(io.BytesIO(blob)).convert('RGB')
        lum_img = diff.convert('L')
        lum = np.asarray(lum_img, dtype=np.float32)
        # Smooth crater/groove relief WITHOUT random noise grain (no stucco/popcorn look)
        hb1 = np.asarray(lum_img.filter(IF.GaussianBlur(2.0)), dtype=np.float32)
        hb2 = np.asarray(lum_img.filter(IF.GaussianBlur(0.7)), dtype=np.float32)
        h = (hb1 - np.asarray(lum_img.filter(IF.GaussianBlur(6.0)), dtype=np.float32)) * 0.55 + (hb2 - hb1) * 0.35
        # Also enhance diffuse local contrast slightly so craters read clearly in albedo too
        lum_mean_blur = np.asarray(lum_img.filter(IF.GaussianBlur(12)), dtype=np.float32)
        diff_arr = np.asarray(diff, dtype=np.float32)
        local = (lum - lum_mean_blur) * 0.22
        diff2 = np.clip(diff_arr + local[:, :, None], 0, 255).astype(np.uint8)
        # Replace embedded diffuse image bytes? Instead use baseColorFactor color gain and keep original tex to avoid big GLB rewrite
        _ = diff2
        nrm_rgb = m.height_to_normal_rgb(h, strength=2.6)
        buf = io.BytesIO()
        Image.fromarray(nrm_rgb).save(buf, format='JPEG', quality=88)
        data = buf.getvalue()
        while len(bdata) % 4 != 0:
            bdata.append(0)
        off = len(bdata)
        bdata.extend(data)
        bvi = len(g['bufferViews'])
        g['bufferViews'].append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data)})
        imi = len(g['images'])
        g['images'].append({'bufferView': bvi, 'mimeType': 'image/jpeg', 'name': f'{mid}_normal_smooth'})
        ti = len(g['textures'])
        g['textures'].append({'source': imi})
        for mat in g['materials']:
            mat['normalTexture'] = {'index': ti, 'scale': nscale}
            mat['pbrMetallicRoughness']['roughnessFactor'] = 0.95
            mat['pbrMetallicRoughness']['metallicFactor'] = 0.0
            mat['pbrMetallicRoughness']['baseColorFactor'] = [colfac, colfac, colfac * 1.02, 1.0]
        m._glb_write(os.path.join(m.ROOT, 'models', 'moons_glb', f'{mid}.glb'), g, bdata)
        print(f'{mid} v2 normal & colorFactor updated, size={os.path.getsize(os.path.join(m.ROOT, "models", "moons_glb", mid + ".glb")) // 1024}KB')


def saturn_polish():
    # Run updated prep_saturn with north contrast boost & south smoother/warmer
    pass


if __name__ == '__main__':
    prep_venus_v2()
    prep_neptune_v2()
    prep_pluto_v2()
    prep_moon_normals_v2()
