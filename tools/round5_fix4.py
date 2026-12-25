# -*- coding: utf-8 -*-
import os
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOONS = os.path.join(ROOT, 'textures', 'moons')
NASA2 = os.path.join(ROOT, 'assets_dl', 'nasa2')
BAK = os.path.join(ROOT, 'assets_dl', 'tex_backup2')
RES = Image.Resampling if hasattr(Image, 'Resampling') else Image


def save_jpg(path, arr, q=94):
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    Image.fromarray(arr).save(path, quality=q, subsampling=0)
    print('WROTE', os.path.relpath(path, ROOT), arr.shape)


def blur(a, r):
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(1.0, r)))
    return np.asarray(im).astype(np.float32)


def seamless_x(arr, b=100):
    out = arr.copy()
    w = arr.shape[1]
    b = min(b, w // 8)
    t = np.linspace(0, 1, b, dtype=np.float32)[None, :, None]
    out[:, -b:] = arr[:, -b:] * (1 - t) + arr[:, :b] * t
    return out


def fill_black_top_down(a, thresh=18):
    """Every pixel darker than thresh takes the nearest valid pixel above (same column),
    guaranteeing black regions are replaced by real adjacent terrain colours (never black)."""
    out = a.copy()
    for y in range(out.shape[0]):
        bad = out[y].max(axis=1) < thresh
        if bad.any() and y > 0:
            out[y, bad] = out[y - 1, bad]
    # safety for any row 0 blacks
    out[0][out[0].max(axis=1) < thresh] = 150
    return out


def fold_extend(src_band, target_n, seed=0, drift_amp=70.0, hf_gain=1.5):
    """src_band[0] is nearest to seam. Returns target_n rows from seam outward."""
    B, W, _ = src_band.shape
    seg_len = max(28, int(B * 0.58))
    n_seg = int(np.ceil(target_n / seg_len)) + 2
    rng = np.random.default_rng(seed)
    shifts = [int(s) for s in rng.integers(60, max(61, W - 60), size=n_seg + 1)]
    # high-frequency detail layer of source (sharpened craters)
    hp = src_band - blur(src_band, 5.0)
    src_sharp = src_band + hp * (hf_gain - 1.0)
    out = np.zeros((target_n, W, 3), dtype=np.float32)
    xf = min(32, seg_len // 3)
    span = max(10, B - 8)
    for y in range(target_n):
        k = int(y // seg_len)
        local = y - k * seg_len
        ph = local % (2 * span)
        tri = ph if ph < span else (2 * span - ph)
        sy = min(B - 1, max(0, 4 + int(tri)))
        sh = (shifts[k] + int(drift_amp * np.sin(y * 0.013 + k * 2.1))) % W
        row = np.roll(src_sharp[sy], sh, axis=0)
        if seg_len - xf <= local < seg_len:
            t = (local - (seg_len - xf)) / float(xf)
            t = t * t * (3 - 2 * t)
            nl = local - seg_len
            ph2 = nl % (2 * span)
            tri2 = ph2 if ph2 < span else (2 * span - ph2)
            sy2 = min(B - 1, max(0, 4 + int(tri2)))
            sh2 = (shifts[k + 1] + int(drift_amp * np.sin(y * 0.013 + (k + 1) * 2.1))) % W
            row2 = np.roll(src_sharp[sy2], sh2, axis=0)
            row = row * (1 - t) + row2 * t
        out[y] = row
    return out


def render_globe(map_arr, size=1024, light_az=-0.62, light_el=0.42, limb=0.18, bg=(8, 10, 18), boost=1.0):
    lin = np.linspace(-1, 1, size, dtype=np.float32)
    X, Y = np.meshgrid(lin, -lin)
    R2 = X * X + Y * Y
    Z = np.sqrt(np.clip(1 - R2, 0, 1))
    u = (np.arctan2(X, Z) / (2 * np.pi) + 0.5) % 1.0
    v = np.arccos(np.clip(Y, -1, 1)) / np.pi
    h, w, _ = map_arr.shape
    uu = np.clip((u * (w - 1)).astype(np.int32), 0, w - 1)
    vv = np.clip((v * (h - 1)).astype(np.int32), 0, h - 1)
    col = map_arr[vv, uu].astype(np.float32) * boost
    lx, ly = np.sin(light_az) * np.cos(light_el), np.sin(light_el)
    lz = np.cos(light_az) * np.cos(light_el)
    nl = np.clip(X * lx + Y * ly + Z * lz, -1, 1)
    diff = np.clip((nl + 0.08) / 1.08, 0, 1) ** 0.85
    ld = (1 - limb * (1 - Z))
    lit = col * (0.035 + 0.965 * diff)[:, :, None] * ld[:, :, None]
    out = np.zeros((size, size, 3), dtype=np.float32) + np.array(bg, dtype=np.float32)[None, None, :]
    alpha = np.clip((1.0 - np.sqrt(R2)) * size * 0.5, 0, 1)[:, :, None]
    return np.clip(out * (1 - alpha) + lit * alpha, 0, 255)


def fix_io():
    src = np.asarray(Image.open(os.path.join(NASA2, 'io_pia00585.jpg')).convert('RGB')).astype(np.float32)
    # detect rows that belong to dark frame border (mean luminance < 60 or very dark pixels share > 0.4)
    rowm = src.mean(axis=(1, 2))
    dark_row = (rowm < 65) | ((src.max(axis=2) < 25).mean(axis=1) > 0.35)
    valid_rows = np.where(~dark_row)[0]
    # take largest contiguous block of valid rows
    segs = np.split(valid_rows, np.where(np.diff(valid_rows) > 3)[0] + 1)
    seg = max(segs, key=len)
    r_top, r_bot = int(seg[0]) + 6, int(seg[-1]) - 6
    print('io clean source rows', r_top, r_bot, 'of', src.shape[0])
    clean = src[r_top:r_bot + 1]
    W, H = 4096, 2048
    y0, y1 = int(H * 0.185), int(H * 0.815)
    strip = np.asarray(Image.fromarray(clean.astype(np.uint8)).resize((W, y1 - y0), RES.BICUBIC)).astype(np.float32)
    # top_band: src_band[0] == strip[0] (seam row); go downward (higher index) away from seam
    top_band = strip[:min(240, strip.shape[0] // 2)]
    bot_band = strip[-min(240, strip.shape[0] // 2):][::-1]
    top_ext = fold_extend(top_band, y0, seed=11, hf_gain=1.3)
    bot_ext = fold_extend(bot_band, H - y1, seed=23, hf_gain=1.3)
    out = np.zeros((H, W, 3), dtype=np.float32)
    out[:y0] = top_ext[::-1]
    out[y0:y1] = strip
    out[y1:] = bot_ext
    # gentle blend at seams (10 rows)
    out[y0 - 10:y0 + 10] = blur(out[y0 - 10:y0 + 10], 2.5)
    out[y1 - 10:y1 + 10] = blur(out[y1 - 10:y1 + 10], 2.5)
    out = seamless_x(out, 140)
    save_jpg(os.path.join(MOONS, 'io.jpg'), out, 94)
    save_jpg(os.path.join(MOONS, 'io_sphere.jpg'), render_globe(out, 1024, boost=1.06), 92)
    print('io dark rows check:', int((out.mean(axis=(1, 2)) < 70).sum()))


def fix_pluto():
    src = Image.open(os.path.join(ROOT, 'assets_dl', 'PIA11707_orig.jpg')).convert('RGB')
    W, H = 4096, 2048
    a = np.asarray(src.resize((W, H), RES.LANCZOS)).astype(np.float32)
    # 1) eliminate all black pixels first via top-down fill so no black row enters donors
    a_clean = fill_black_top_down(a, thresh=20)
    # bottom-most valid row (after top-down fill, everything is non-black, find last row with lum>30 before fill? already all nonblack)
    # b0 = first row where >95% pixels are dark in ORIGINAL a
    row_dark_frac = (a.max(axis=2) < 20).mean(axis=1)
    b0_cand = np.where(row_dark_frac > 0.90)[0]
    b0 = int(b0_cand[0]) if len(b0_cand) else int(H * 0.72)
    # b0 is where south cap begins; use band just above b0 from a_clean
    band_lo = max(0, b0 - 340)
    src_band = a_clean[band_lo:b0][::-1]  # [0] is row b0-1 adjacent to cap
    n_need = H - b0
    ext = fold_extend(src_band, n_need + 80, seed=55, drift_amp=85.0, hf_gain=1.35)
    out = a_clean.copy()
    # crossfade over [b0-50, b0+50)
    ov = 50
    t = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 2 * ov, dtype=np.float32)))[:, None, None]
    ext_part = np.concatenate([ext[80 - ov:80][::-1], ext[80:80 + ov]], axis=0)
    out[b0 - ov:b0 + ov] = out[b0 - ov:b0 + ov] * (1 - t) + ext_part * t
    out[b0 + ov:] = ext[80 + ov:80 + n_need]
    # safety: any residual dark pixels -> column above
    out = fill_black_top_down(out, thresh=14)

    # gentle sharpness equalisation (only mild, no halo)
    hf_local = blur(np.abs(out - blur(out, 6.0)).mean(axis=2), 16.0)
    ref_s = np.percentile(hf_local, 88)
    deficit = np.clip((ref_s * 0.85 - hf_local) / (ref_s * 0.85), 0, 1)
    # unsharp mask for blurry areas (uses existing real features rather than foreign texture)
    sharp = out + (out - blur(out, 3.0)) * 1.4
    out2 = out * (1 - deficit[:, :, None] * 0.8) + sharp * (deficit[:, :, None] * 0.8)
    # plus subtle real crater micro-detail in very smooth regions
    hp_src = a_clean[int(H * 0.32):int(H * 0.62), int(W * 0.16):int(W * 0.36)]
    hp_d = hp_src - blur(hp_src, 6.0)
    hp_dw = np.asarray(Image.fromarray(np.clip(hp_d * 2 + 128, 0, 255).astype(np.uint8)).resize((W, 1024), RES.BICUBIC)).astype(np.float32)
    det = (hp_dw - 128) / 2.0
    # tile vertically 2x
    det_full = np.vstack([det, det[::-1]])
    yy_norm = np.linspace(0, 1, H, dtype=np.float32)[:, None]
    out3 = np.clip(out2 + det_full * (deficit * 0.85 * (np.sin(yy_norm * np.pi) ** 0.3))[:, :, None], 0, 255)
    out3 = seamless_x(out3, 100)
    save_jpg(os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg'), out3, 95)
    save_jpg(os.path.join(MOONS, 'pluto_sphere.jpg'), render_globe(out3, 1024, light_az=-0.45, light_el=0.35, limb=0.12), 92)
    print('pluto dark px final:', int((out3.max(axis=2) < 16).sum()))


def fill_grey_sharp(name):
    bak_p = os.path.join(BAK, 'textures_moons_%s.jpg' % name)
    arr = np.asarray(Image.open(bak_p if os.path.exists(bak_p) else os.path.join(MOONS, '%s.jpg' % name)).convert('RGB')).astype(np.float32)
    h, w, _ = arr.shape
    dx = np.abs(np.diff(arr, axis=1)).mean(axis=2)
    dx = np.concatenate([dx, dx[:, -1:]], axis=1)
    sdx = blur(dx, 4.0)
    row_frac = (sdx < 0.12).mean(axis=1)
    cap_rows = np.where(row_frac > 0.85)[0]
    segs = np.split(cap_rows, np.where(np.diff(cap_rows) > 8)[0] + 1)
    seg = max(segs, key=len)
    y_a, y_b = int(seg[0]), int(seg[-1])
    south = y_b > h * 0.5

    band_len = min(260, max(40, y_a - 8)) if south else min(260, max(40, h - y_b - 8))
    if south:
        src_band = arr[max(0, y_a - band_len - 10):y_a - 10][::-1]
        n_need = h - y_a
    else:
        src_band = arr[y_b + 10:min(h, y_b + 10 + band_len)]
        n_need = y_b + 1

    ext = fold_extend(src_band, n_need + 120, seed=hash(name) % 7777 + 13, drift_amp=90.0, hf_gain=2.0)
    out = arr.copy()
    ov = 50
    t = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 2 * ov, dtype=np.float32)))[:, None, None]
    if south:
        out[y_a:] = ext[60:60 + n_need]
        ext_part = np.concatenate([ext[60 - ov:60][::-1], ext[60:60 + ov]], axis=0)
        dark = (sdx[y_a - ov:y_a + ov, :] < 0.15)[:, :, None]
        orig_clean = np.where(dark, ext_part, arr[y_a - ov:y_a + ov])
        out[y_a - ov:y_a + ov] = orig_clean * (1 - t) + ext_part * t
    else:
        out[:y_b + 1] = ext[60 + n_need - (y_b + 1):60 + n_need]
        ext_part = np.concatenate([ext[60 + n_need - ov:60 + n_need], ext[60 + n_need:60 + n_need + ov][::-1]], axis=0)
        dark = (sdx[y_b + 1 - ov:y_b + 1 + ov, :] < 0.15)[:, :, None]
        orig_clean = np.where(dark, ext_part, arr[y_b + 1 - ov:y_b + 1 + ov])
        out[y_b + 1 - ov:y_b + 1 + ov] = orig_clean * (1 - t) + ext_part * t

    sm = blur(out, 2.5)
    ys = np.arange(h, dtype=np.float32)[:, None, None]
    seam_y = y_a if south else (y_b + 1)
    sw = (np.exp(-((ys - seam_y) / 20.0) ** 2) * 0.5)
    out = out * (1 - sw) + sm * sw
    out = seamless_x(out, 80)
    save_jpg(os.path.join(MOONS, '%s.jpg' % name), out, 92)
    print('%s ok mean filled %.1f' % (name, out[y_a:y_b].mean()))
    return out


if __name__ == '__main__':
    fix_io()
    fix_pluto()
    g = {}
    for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']:
        g[n] = fill_grey_sharp(n)
    save_jpg(os.path.join(MOONS, 'ariel_sphere.jpg'), render_globe(g['ariel'], 1024, boost=1.08), 92)
    items = [
        ('io.jpg', os.path.join(MOONS, 'io.jpg')), ('io_sphere.jpg', os.path.join(MOONS, 'io_sphere.jpg')),
        ('pluto_nh_4k.jpg', os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg')), ('pluto_sphere.jpg', os.path.join(MOONS, 'pluto_sphere.jpg')),
    ] + [(n + '.jpg', os.path.join(MOONS, n + '.jpg')) for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']]
    W, H = 480, 250
    cols = 2
    rows = (len(items) + cols - 1) // cols
    sheet = Image.new('RGB', (W * cols, (H + 24) * rows), (28, 28, 32))
    dr = ImageDraw.Draw(sheet)
    for i, (label, path) in enumerate(items):
        im = Image.open(path).convert('RGB')
        im.thumbnail((W - 8, H - 8))
        x = (i % cols) * W
        y = (i // cols) * (H + 24)
        sheet.paste(im, (x + 4, y + 22))
        dr.text((x + 6, y + 4), label, fill=(255, 230, 90))
    sheet.save(os.path.join(ROOT, 'assets_dl', 'round5_fix4_sheet.jpg'), quality=88)
    print('SHEET OK')
