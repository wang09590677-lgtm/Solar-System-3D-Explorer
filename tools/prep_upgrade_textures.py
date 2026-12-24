# -*- coding: utf-8 -*-
"""
行星外观与小卫星贴图精修脚本（纯本地，可复现）：
1. 土星：8k_saturn 增强对比为底 + NASA Cassini PIA21611 北极六边形真彩色极射投影
   + PIA11214 南极马赛克去倾斜亮度比色极区合成 -> textures/saturn_cassini_4k.jpg
2. 金星：venus_clouds_sss_4k 人字云纹 + FBX 灰云细节 -> 自然奶白色云顶图 + 轻微法线
   -> textures/venus_natural_4k.jpg / textures/venus_clouds_normal_4k.jpg
3. 海王星：2k_neptune 深群青底色 + neptune_4k 高频云丝细节 -> textures/neptune_voyager_4k.jpg
4. 冥王星：pluto_8k 局部锐化 + 生成地形法线 -> textures/pluto_8k.jpg / pluto_normal_4k.png
5. 地球：海面粗糙度提升到 0.34~0.40（柔和大片日耀光，消除刺眼小亮点）-> earth_roughness_2k.jpg
6. 卫星 GLB：给 mimas/proteus 挂上 GLB 里已内嵌但未引用的 normalTexture；
   给 phobos/deimos 从内嵌漫反射图生成多尺度切线空间法线并内嵌进 GLB；
   proteus 反照率压暗到真实灰度（0.62 倍）。
"""
import io
import json
import os
import shutil
import struct
import numpy as np
from PIL import Image, ImageFilter, ImageEnhance

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
TEX = os.path.join(ROOT, 'textures')
POL = os.path.join(ROOT, 'assets_dl', 'saturn_polar')
BAK = os.path.join(ROOT, 'assets_dl', 'tex_backup')
os.makedirs(BAK, exist_ok=True)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def sample_bilinear(arr, xs, ys, wrap_x=False):
    h, w = arr.shape[:2]
    x0 = np.floor(xs).astype(np.int32)
    y0 = np.floor(ys).astype(np.int32)
    fx = (xs - x0)[:, :, None] if arr.ndim == 3 else (xs - x0)
    fy = (ys - y0)[:, :, None] if arr.ndim == 3 else (ys - y0)
    if wrap_x:
        x0 %= w
        x1 = (x0 + 1) % w
    else:
        x0 = np.clip(x0, 0, w - 1)
        x1 = np.clip(x0 + 1, 0, w - 1)
    y0 = np.clip(y0, 0, h - 1)
    y1 = np.clip(y0 + 1, 0, h - 1)
    p00 = arr[y0, x0]
    p10 = arr[y0, x1]
    p01 = arr[y1, x0]
    p11 = arr[y1, x1]
    return (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy


def height_to_normal_rgb(height, strength=2.0):
    # horizontal periodic wrap, vertical clamp
    h_l = np.roll(height, 1, axis=1)
    h_r = np.roll(height, -1, axis=1)
    h_u = np.vstack([height[:1, :], height[:-1, :]])
    h_d = np.vstack([height[1:, :], height[-1:, :]])
    dx = (h_r - h_l) * strength
    dy = (h_d - h_u) * strength
    nx = -dx
    ny = dy   # image y grows down -> tangent-space green up (OpenGL +Y convention for flipY=false textures)
    nz = np.ones_like(height)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([(nx / norm) * 0.5 + 0.5, (ny / norm) * 0.5 + 0.5, (nz / norm) * 0.5 + 0.5], axis=-1)
    return (np.clip(rgb, 0, 1) * 255).astype(np.uint8)


def prep_saturn():
    src = Image.open(os.path.join(TEX, '8k_saturn.jpg')).convert('RGB')
    bak = os.path.join(BAK, 'saturn_cassini_4k_old.jpg')
    if not os.path.exists(bak):
        shutil.copy2(os.path.join(TEX, 'saturn_cassini_4k.jpg'), bak)

    # Base band map: mild local contrast & detail crispness
    base_pil = src.filter(ImageFilter.UnsharpMask(radius=4, percent=65, threshold=3))
    base_pil = ImageEnhance.Contrast(base_pil).enhance(1.06)
    W, H = base_pil.size
    out = np.asarray(base_pil, dtype=np.float32)

    # ---------------- North pole: PIA21611 right natural-color square ----------------
    nsrc = np.asarray(Image.open(os.path.join(POL, 'PIA21611_nat_right.png')).convert('RGB'), dtype=np.float32)
    # Tone down the cyan-blue polar vortex eye toward realistic muted slate-blue
    r, g, b = nsrc[:, :, 0], nsrc[:, :, 1], nsrc[:, :, 2]
    blue_excess = np.maximum(0.0, b - r)
    nsrc[:, :, 0] = r + blue_excess * 0.55
    nsrc[:, :, 1] = g - blue_excess * 0.08
    nsrc[:, :, 2] = b - blue_excess * 0.35
    # Also slightly warm/desaturate overall greenish cast
    mean_rgb = nsrc.reshape(-1, 3).mean(axis=0)
    lum_n = nsrc.mean(axis=2, keepdims=True)
    nsrc = lum_n * 0.35 + nsrc * 0.65

    cx, cy, px_per_deg = 511.4, 512.1, 31.5
    # Target rows covering north colatitude < 23 deg
    max_row = int(16.8 / 180.0 * H) + 2
    rows = np.arange(0, max_row)
    cols = np.arange(0, W)
    CC, RR = np.meshgrid(cols, rows)
    colat = (RR + 0.5) / H * 180.0  # deg from north pole
    theta = (CC + 0.5) / W * 2.0 * np.pi + 0.6  # azimuth phase alignment
    # r_src proportional to colatitude (azimuthal equidistant); outer ring from image up to r=620px
    r_src = np.minimum(colat * px_per_deg, 490.0)
    xs = cx + r_src * np.cos(theta)
    ys = cy + r_src * np.sin(theta)
    patch_n = sample_bilinear(nsrc, xs, ys, wrap_x=False)

    # Color match outer ring of patch (colat 15..18 deg) to base texture at same colat
    band_sel = (colat >= 13.8) & (colat <= 15.2)
    base_n_region = out[0:max_row, :]
    pmean = patch_n[band_sel].reshape(-1, 3).mean(axis=0)
    bmean = base_n_region[band_sel].reshape(-1, 3).mean(axis=0)
    gain_n = bmean / np.maximum(pmean, 1.0)
    gain_n = np.clip(gain_n, 0.75, 1.35)
    patch_n = patch_n * gain_n
    # Boost real hexagon contrast moderately so polar jet stream stands out on globe
    n_local_mean = patch_n[band_sel].reshape(-1, 3).mean(axis=0)
    patch_n = n_local_mean + (patch_n - n_local_mean) * 1.38

    wn = (1.0 - smoothstep(14.0, 15.5, colat))[:, :, None]
    # Also fade near exact pole tiny center pixel seam? pole center is a point in source (r~0) so fine.
    out[0:max_row, :] = base_n_region * (1 - wn) + patch_n * wn

    # ---------------- South pole: PIA11214 bottom oblique monochrome mosaic ----------------
    simg = Image.open(os.path.join(POL, 'PIA11214_orig.jpg')).convert('L')
    sarr = np.asarray(simg.filter(ImageFilter.GaussianBlur(3.2)), dtype=np.float32)[690:1456, :]  # soften speckle
    # Subsample for fast ellipse fit
    ss = sarr[::2, ::2]  # scale 0.5

    def ellipse_score(cx0, cy0, rx0, ratio, ang_deg):
        yy, xx = np.mgrid[0:ss.shape[0], 0:ss.shape[1]].astype(np.float32)
        dx, dy = xx - cx0 * 0.5, yy - cy0 * 0.5
        a = np.deg2rad(ang_deg)
        u = (dx * np.cos(a) + dy * np.sin(a)) / (rx0 * 0.5)
        v = (-dx * np.sin(a) + dy * np.cos(a)) / (rx0 * ratio * 0.5)
        re = np.sqrt(u * u + v * v)
        # radial bins 0.08..1.15, compute sharpness of mean radial profile
        bins = np.linspace(0.05, 1.25, 81)
        idx = np.digitize(re, bins) - 1
        valid = (idx >= 0) & (idx < len(bins) - 1) & (re < 1.18)
        if valid.sum() < 1000:
            return -1.0
        sums = np.bincount(idx[valid], weights=ss[valid], minlength=len(bins))
        cnts = np.bincount(idx[valid], minlength=len(bins))
        prof = sums / np.maximum(cnts, 1)
        # Weight inner-mid rings (0.15..1.05) where concentric ring contrast lives
        d2 = np.diff(prof[4:55])
        return -float(np.mean(d2 * d2))  # maximize sharp radial steps

    # Visually verified ellipse overlay on outer polar ring AND inner cyclone eye center
    # (ellipse center coincides with innermost polar vortex center -> geometrically consistent)
    rx_b, ratio_b, ang_b = 532.0, 176.0 / 532.0, 6.5
    cx_b, cy_b = 708.0, 400.0
    print(f'South ellipse params: center=({cx_b},{cy_b}) rx={rx_b:.1f} ratio={ratio_b:.3f} ang={ang_b:.1f}')

    # Precompute full-res source elliptical radius map
    syy, sxx = np.mgrid[0:sarr.shape[0], 0:sarr.shape[1]].astype(np.float32)
    dx = sxx - cx_b
    dy = syy - cy_b
    a = np.deg2rad(ang_b)
    uu = (dx * np.cos(a) + dy * np.sin(a)) / rx_b
    vv = (-dx * np.sin(a) + dy * np.cos(a)) / (rx_b * ratio_b)
    re_map = np.sqrt(uu * uu + vv * vv)

    # Azimuthal mean & ratio (illumination-corrected albedo contrast)
    rbins = np.linspace(0, 1.35, 136)
    ridx = np.clip(np.digitize(re_map.ravel(), rbins) - 1, 0, len(rbins) - 2)
    sums = np.bincount(ridx, weights=sarr.ravel(), minlength=len(rbins))
    cnts = np.bincount(ridx, minlength=len(rbins))
    rmean = sums / np.maximum(cnts, 1)
    # smooth rmean slightly
    k = np.array([0.25, 0.5, 0.25])
    rmean_s = np.convolve(np.pad(rmean, (1, 1), mode='edge'), k, mode='valid')
    rel_map = sarr / np.maximum(rmean_s[ridx].reshape(sarr.shape), 1.0)
    rel_map_2d = np.clip(rel_map, 0.86, 1.15).astype(np.float32)
    # enlarge relative map slightly for finer sampling? Use PIL bicubic upscale to 2048x1024 equivalent? Direct bilinear is fine.

    # Map south colatitude: outer prominent ring (re=1.0) corresponds to colatitude ~21.5 deg
    # Convert relative map into polar lookup indexed by colatitude angle bins to sample quickly in vectorized form
    # Better: for each target (colat, theta), elliptical radius re = colat / 21.5, then source x,y from ellipse eq.
    s_row0 = H - int(23.0 / 180.0 * H) - 2
    rows_s = np.arange(s_row0, H)
    CCs, RRs = np.meshgrid(cols, rows_s)
    lat_s = 90.0 - (RRs + 0.5) / H * 180.0  # negative near south pole
    colat_s = 90.0 + lat_s  # deg from south pole
    theta_s = (CCs + 0.5) / W * 2.0 * np.pi + 2.2
    re_t = colat_s / 21.5
    # source coords on unit ellipse
    u_t = re_t * np.cos(theta_s)
    v_t = re_t * np.sin(theta_s)
    xs_s = cx_b + (u_t * np.cos(a) - v_t * np.sin(a)) * rx_b
    ys_s = cy_b + (u_t * np.sin(a) + v_t * np.cos(a)) * (rx_b * ratio_b)
    rel_patch = sample_bilinear(rel_map_2d, xs_s, ys_s, wrap_x=False)
    base_s_region = out[s_row0:, :]
    # Colorize real luminance structure with base Saturn natural cream palette
    patch_s = base_s_region * (rel_patch[:, :, None] * np.array([1.07, 1.01, 0.90], dtype=np.float32))
    ws = (1.0 - smoothstep(14.5, 20.5, colat_s))[:, :, None] * 0.62
    out[s_row0:, :] = base_s_region * (1 - ws) + patch_s * ws

    final = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
    final.save(os.path.join(TEX, 'saturn_cassini_4k.jpg'), quality=95, subsampling=0)
    # Save preview strips (top pole downsampled polar disk) for inspection
    # Build a synthetic polar view from north polar region to inspect hexagon shape!
    # Use azimuthal grid directly from source sampling to verify: output patch already used polar->xy
    prev = final.resize((2048, 1024))
    prev.save(os.path.join(ROOT, 'assets_dl', 'saturn_new_tex_preview.jpg'), quality=92)
    print('Saturn texture updated ->', final.size)


def prep_venus():
    sss = np.asarray(Image.open(os.path.join(TEX, 'venus_clouds_sss_4k.jpg')).convert('RGB'), dtype=np.float32) / 255.0
    # Luminance of SSS clouds
    lum = 0.299 * sss[:, :, 0] + 0.587 * sss[:, :, 1] + 0.114 * sss[:, :, 2]
    lum_pil = Image.fromarray(np.clip(lum * 255, 0, 255).astype(np.uint8))
    blur = np.asarray(lum_pil.filter(ImageFilter.GaussianBlur(10)), dtype=np.float32) / 255.0
    blur_fine = np.asarray(lum_pil.filter(ImageFilter.GaussianBlur(2.2)), dtype=np.float32) / 255.0
    # Local contrast boost (unsharp on large + fine scale) so chevron filaments crisp up
    detail = (lum - blur) * 1.55 + (lum - blur_fine) * 0.85

    # Blend subtle fine mottling from reference FBX grey cloud texture
    fb = Image.open(os.path.join(ROOT, 'assets_dl', 'fbx_carved', '金星_6436945.png')).convert('L').resize(lum_pil.size, Image.LANCZOS)
    fba = np.asarray(fb, dtype=np.float32) / 255.0
    fbb = np.asarray(fb.filter(ImageFilter.GaussianBlur(6)), dtype=np.float32) / 255.0
    f_detail = (fba - fbb) * 1.1

    comb = detail + f_detail * 0.30
    # Normalize comb std to target ~0.042 (subtle photographic Venus cloud contrast ~4%)
    comb = comb - comb.mean()
    std_c = comb.std()
    if std_c > 1e-5:
        comb = comb / std_c * 0.040
    t = np.clip(0.5 + comb, 0.30, 0.72)
    # Natural visible-light Venus palette: pale ivory / warm cream (NOT caramel orange)
    # RGB around (238, 225, 194) at t=0.5
    col = np.zeros((sss.shape[0], sss.shape[1], 3), dtype=np.float32)
    col[:, :, 0] = 194.0 + 88.0 * t   # ~238 at t=0.5
    col[:, :, 1] = 180.0 + 90.0 * t   # ~225 at t=0.5
    col[:, :, 2] = 146.0 + 96.0 * t   # ~194 at t=0.5
    # slight latitude brightness banding typical of Venus cloud deck
    H = sss.shape[0]
    lat_norm = np.linspace(-1, 1, H)[:, None]
    band = 1.0 + 0.018 * np.cos(lat_norm * 9.0)
    col *= band[:, :, None]
    out = np.clip(col, 0, 255).astype(np.uint8)
    Image.fromarray(out).save(os.path.join(TEX, 'venus_natural_4k.jpg'), quality=95, subsampling=0)
    # Very subtle normal map from luminance relief (tangent-space)
    nrm = height_to_normal_rgb(comb * 14.0, strength=0.55)
    Image.fromarray(nrm).save(os.path.join(TEX, 'venus_clouds_normal_4k.jpg'), quality=92)
    print('Venus natural cloud texture mean RGB:', out.reshape(-1, 3).mean(axis=0).round(1))


def prep_neptune():
    b2 = Image.open(os.path.join(TEX, '2k_neptune.jpg')).convert('RGB').resize((4096, 2048), Image.LANCZOS)
    b = np.asarray(b2, dtype=np.float32)
    # Slightly deepen blue and enrich Voyager azure
    b[:, :, 0] *= 0.86
    b[:, :, 1] *= 0.95
    b[:, :, 2] = np.minimum(255.0, b[:, :, 2] * 1.12)
    # High-frequency cloud streaks from neptune_4k (blur 5 px removes its big dark spot & large bands)
    n4 = Image.open(os.path.join(TEX, 'neptune_4k.jpg')).convert('L')
    n4a = np.asarray(n4, dtype=np.float32)
    n4b = np.asarray(n4.filter(ImageFilter.GaussianBlur(5)), dtype=np.float32)
    hp = (n4a - n4b)
    # add fine streaks mostly in bright areas (clouds), subtle in dark areas
    detail = hp * 0.20
    b[:, :, 0] += detail * 0.85
    b[:, :, 1] += detail * 0.95
    b[:, :, 2] += detail
    # Gentle overall crispness
    out = Image.fromarray(np.clip(b, 0, 255).astype(np.uint8))
    out = out.filter(ImageFilter.UnsharpMask(radius=3, percent=50, threshold=2))
    out.save(os.path.join(TEX, 'neptune_voyager_4k.jpg'), quality=95, subsampling=0)
    print('Neptune voyager 4k saved, mean RGB:', np.asarray(out).reshape(-1, 3).mean(axis=0).round(1))


def prep_pluto():
    p = os.path.join(TEX, 'pluto_8k.jpg')
    bak = os.path.join(BAK, 'pluto_8k_orig.jpg')
    if not os.path.exists(bak):
        shutil.copy2(p, bak)
    im = Image.open(bak).convert('RGB')
    # Crisp terrain detail
    im4 = im.filter(ImageFilter.UnsharpMask(radius=1.6, percent=110, threshold=2)).resize((4096, 2048), Image.LANCZOS)
    im4 = ImageEnhance.Sharpness(im4).enhance(1.35)
    im4.save(os.path.join(TEX, 'pluto_nh_4k.jpg'), quality=94, subsampling=0)
    h = np.asarray(im4.convert('L'), dtype=np.float32) / 255.0
    # two-scale normal map
    from PIL import ImageFilter as IF
    hb = np.asarray(Image.fromarray((h * 255).astype(np.uint8)).filter(IF.GaussianBlur(1.5)), dtype=np.float32) / 255.0
    nrm = height_to_normal_rgb(hb * 255.0, strength=2.8)
    Image.fromarray(nrm).save(os.path.join(TEX, 'pluto_normal_4k.png'))
    print('Pluto crisp 8k + normal 4k saved')


def prep_earth_roughness():
    rp = os.path.join(TEX, 'earth_roughness_2k.jpg')
    bak = os.path.join(BAK, 'earth_roughness_2k_orig.jpg')
    if not os.path.exists(bak):
        shutil.copy2(rp, bak)
    r = np.asarray(Image.open(bak).convert('L'), dtype=np.float32) / 255.0
    print('Earth roughness orig percentiles 5/25/50/75/95:', np.percentile(r, [5, 25, 50, 75, 95]).round(3))
    # Remap so smooth ocean (~0.16-0.3) -> 0.34~0.40 broad sheen; rough land (~0.9) -> 0.94
    r_new = 0.33 + 0.61 * smoothstep(0.12, 0.90, r) + np.minimum(r, 0.2) * 0.2
    r_new = np.clip(r_new, 0.33, 0.95)
    Image.fromarray((r_new * 255).astype(np.uint8)).save(rp, quality=95)
    print('Earth roughness new percentiles:', np.percentile(r_new, [5, 25, 50, 75, 95]).round(3))


def _glb_read(path):
    raw = open(path, 'rb').read()
    jlen = struct.unpack_from('<I', raw, 12)[0]
    g = json.loads(raw[20:20 + jlen])
    boff = 20 + jlen + 8
    bin_len = struct.unpack_from('<I', raw, 20 + jlen)[0]
    bdata = bytearray(raw[boff:boff + bin_len])
    return g, bdata


def _glb_write(path, g, bdata):
    while len(bdata) % 4 != 0:
        bdata.append(0)
    g['buffers'][0]['byteLength'] = len(bdata)
    js = json.dumps(g, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    while len(js) % 4 != 0:
        js += b' '
    total = 12 + 8 + len(js) + 8 + len(bdata)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A))
        f.write(js)
        f.write(struct.pack('<II', len(bdata), 0x004E4942))
        f.write(bdata)


def _append_png_to_glb(g, bdata, png_bytes, name):
    while len(bdata) % 4 != 0:
        bdata.append(0)
    off = len(bdata)
    bdata.extend(png_bytes)
    bvi = len(g.setdefault('bufferViews', []))
    g['bufferViews'].append({'buffer': 0, 'byteOffset': off, 'byteLength': len(png_bytes)})
    imi = len(g.setdefault('images', []))
    g['images'].append({'bufferView': bvi, 'mimeType': 'image/png', 'name': name})
    ti = len(g.setdefault('textures', []))
    g['textures'].append({'source': imi, 'sampler': 0 if g.get('samplers') else None})
    if not g.get('samplers'):
        g['samplers'] = [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}]
        g['textures'][-1]['sampler'] = 0
    return ti


def prep_moon_glbs():
    import numpy as np
    from PIL import ImageFilter

    # 1) Mimas & Proteus: link existing normal images already in GLB
    for mid, norm_img_idx, nscale, color_gain in [
        ('mimas', 0, 1.15, 1.0),
        ('proteus', 0, 1.25, 0.62),
    ]:
        p = os.path.join(ROOT, 'models', 'moons_glb', f'{mid}.glb')
        g, bdata = _glb_read(p)
        # find texture index whose source == norm_img_idx
        tex_idx = next(i for i, t in enumerate(g['textures']) if t.get('source') == norm_img_idx)
        for m in g['materials']:
            m['normalTexture'] = {'index': tex_idx, 'scale': nscale}
            pbr = m.setdefault('pbrMetallicRoughness', {})
            pbr['roughnessFactor'] = 0.95
            pbr['metallicFactor'] = 0.0
            if color_gain != 1.0:
                old = pbr.get('baseColorFactor', [1, 1, 1, 1])
                pbr['baseColorFactor'] = [old[0] * color_gain, old[1] * color_gain, old[2] * color_gain, old[3] if len(old) > 3 else 1.0]
        _glb_write(p, g, bdata)
        print(f'{mid}: linked normalTexture index {tex_idx}, normalScale={nscale}, gain={color_gain}')

    # 2) Phobos & Deimos: generate multi-scale normal map from embedded diffuse
    for mid, nscale, seed in [('phobos', 1.55, 11), ('deimos', 1.15, 23)]:
        p = os.path.join(ROOT, 'models', 'moons_glb', f'{mid}.glb')
        bak = os.path.join(BAK, f'{mid}_before_normal.glb')
        if not os.path.exists(bak):
            shutil.copy2(p, bak)
        g, bdata = _glb_read(bak)
        pbr0 = g['materials'][0]['pbrMetallicRoughness']
        tex_i = pbr0['baseColorTexture']['index']
        im_i = g['textures'][tex_i]['source']
        bv = g['bufferViews'][g['images'][im_i]['bufferView']]
        blob = bytes(bdata[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']])
        diff = Image.open(io.BytesIO(blob)).convert('RGB')
        lum = np.asarray(diff.convert('L'), dtype=np.float32)
        # Multi-scale relief: broad crater shapes + medium relief + fine regolith grain
        h_broad = np.asarray(Image.fromarray(lum.astype(np.uint8)).filter(ImageFilter.GaussianBlur(2.2)), dtype=np.float32)
        h_med = np.asarray(Image.fromarray(lum.astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8)), dtype=np.float32)
        rng = np.random.RandomState(seed)
        noise = rng.randn(*lum.shape).astype(np.float32)
        # small blur on noise for rock-grain bumps (periodic via roll blending)
        noise_img = Image.fromarray(np.clip(noise * 32 + 128, 0, 255).astype(np.uint8))
        noise_s = (np.asarray(noise_img.filter(ImageFilter.GaussianBlur(0.7)), dtype=np.float32) - 128.0) / 32.0
        h = (lum - h_broad) * 0.65 + (lum - h_med) * 0.35 + h_broad * 0.12 + noise_s * 3.2
        nrm_rgb = height_to_normal_rgb(h, strength=3.2)
        buf = io.BytesIO()
        Image.fromarray(nrm_rgb).save(buf, format='PNG', optimize=True)
        ti = _append_png_to_glb(g, bdata, buf.getvalue(), f'{mid}_normal_gen')
        for m in g['materials']:
            m['normalTexture'] = {'index': ti, 'scale': nscale}
            m['pbrMetallicRoughness']['roughnessFactor'] = 0.95
            m['pbrMetallicRoughness']['metallicFactor'] = 0.0
        _glb_write(p, g, bdata)
        print(f'{mid}: generated & embedded normal map ({diff.size}), normalScale={nscale}, new size={os.path.getsize(p)//1024}KB')


if __name__ == '__main__':
    prep_saturn()
    prep_venus()
    prep_neptune()
    prep_pluto()
    prep_earth_roughness()
    prep_moon_glbs()
    print('ALL TEXTURE & MOON GLB PREP DONE')
