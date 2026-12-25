# -*- coding: utf-8 -*-
"""Monotonic bilinear border-reflect resampling for polar/un-imaged cap fill.

Source coordinate sy(y) decreases STRICTLY and continuously from seam outward
(no folding back, no jumps -> zero horizontal stripes). Sub-pixel bilinear
interpolation keeps every row continuous. Gentle horizontal drift avoids V-shaped symmetry.
"""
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


def mono_extend(src_band, target_n, stretch_to='auto', drift_per_row=0.45, sharpen=1.15):
    """src_band: (B, W, 3) ordered from nearest-to-seam (index 0) to far (index B-1).
    Returns (target_n, W, 3) rows from seam outward. Row y maps to source coordinate
    sy(y) = (y / (target_n-1)) * (B-1), strictly monotonic; x shifted slowly so reflection
    doesn't form obvious chevrons.
    """
    B, W, _ = src_band.shape
    out = np.zeros((target_n, W, 3), dtype=np.float32)
    base_x = np.arange(W, dtype=np.float32)[None, :]  # (1, W)
    for y in range(target_n):
        t = y / max(1, target_n - 1)
        # ease-out distribution: denser detail near seam, slightly more stretch far pole
        te = 1.0 - (1.0 - t) ** 1.25
        sy = te * (B - 1.001)
        y0 = int(sy)
        fy = sy - y0
        y1 = min(B - 1, y0 + 1)
        # gentle non-linear horizontal drift (smooth sin + linear) avoids vertical banding
        shift = (y * drift_per_row + 120.0 * np.sin(y * 0.004)) % W
        # fractional x shift via linear blend of integer rolls (smooth, periodic)
        s0 = int(shift) % W
        fx = shift - int(shift)
        r_a = np.roll(src_band[y0] * (1 - fy) + src_band[y1] * fy, s0, axis=0)
        r_b = np.roll(src_band[y0] * (1 - fy) + src_band[y1] * fy, (s0 + 1) % W, axis=0)
        out[y] = r_a * (1 - fx) + r_b * fx
    if sharpen != 1.0:
        out = np.clip(out + (out - blur(out, 2.2)) * (sharpen - 1.0), 0, 255)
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
    rowm = src.mean(axis=(1, 2))
    dark_row = (rowm < 65) | ((src.max(axis=2) < 25).mean(axis=1) > 0.35)
    valid_rows = np.where(~dark_row)[0]
    segs = np.split(valid_rows, np.where(np.diff(valid_rows) > 3)[0] + 1)
    seg = max(segs, key=len)
    clean = src[int(seg[0]) + 8:int(seg[-1]) - 8]
    W, H = 4096, 2048
    y0, y1 = int(H * 0.18), int(H * 0.82)
    strip = np.asarray(Image.fromarray(clean.astype(np.uint8)).resize((W, y1 - y0), RES.BICUBIC)).astype(np.float32)
    # top_band: [0] = strip[0] (seam), [B-1] deeper toward equator
    top_band = strip[:320]
    bot_band = strip[strip.shape[0] - 320:][::-1]
    top_ext = mono_extend(top_band, y0, drift_per_row=0.55, sharpen=1.12)
    bot_ext = mono_extend(bot_band, H - y1, drift_per_row=0.55, sharpen=1.12)
    out = np.concatenate([top_ext[::-1], strip, bot_ext], axis=0)
    # blend 24 rows across each seam (symmetric crossfade with neighbouring original content is inherent at row0)
    for sy in (y0, y1):
        a0, a1 = sy - 24, sy + 24
        seg_sm = blur(out[a0:a1], 4.0)
        tt = np.sin(np.linspace(0, np.pi, a1 - a0, dtype=np.float32))[:, None, None] ** 2 * 0.55
        out[a0:a1] = out[a0:a1] * (1 - tt) + seg_sm * tt
    out = seamless_x(out, 140)
    save_jpg(os.path.join(MOONS, 'io.jpg'), out, 94)
    save_jpg(os.path.join(MOONS, 'io_sphere.jpg'), render_globe(out, 1024, boost=1.06), 92)


def fix_pluto():
    src = Image.open(os.path.join(ROOT, 'assets_dl', 'PIA11707_orig.jpg')).convert('RGB')
    W, H = 4096, 2048
    a = np.asarray(src.resize((W, H), RES.LANCZOS)).astype(np.float32)
    # fill all dark pixels per column from nearest non-dark pixel ABOVE (strictly vertical, real terrain colour)
    lum = a.max(axis=2)
    valid = lum > 22
    # last valid row index per column before that row
    # forward pass carrying last valid value per column
    last_val = np.repeat(a[:30].mean(axis=0)[None], 1, axis=0)[0]  # initial polar tint from top 30 rows
    fixed = np.zeros_like(a)
    for y in range(H):
        vrow = valid[y]
        last_val = np.where(vrow[:, None], a[y], last_val)
        fixed[y] = last_val
    # rows above the very first valid are already handled by initial value (rare)
    # find south cap start: first row from which row_dark_frac > 0.75 and never drops below 0.5
    rd = (a.max(axis=2) < 22).mean(axis=1)
    # find boundary per column: last valid row in original a
    edge_y = np.full(W, int(H * 0.7), dtype=np.int32)
    for x in range(W):
        vv = np.where(valid[:, x])[0]
        if len(vv):
            edge_y[x] = int(vv[-1])
    # median-filter edge_y along x (window 51) to remove isolated low protrusions
    ey_pad = np.concatenate([np.full(25, edge_y[0]), edge_y, np.full(25, edge_y[-1])])
    from numpy.lib.stride_tricks import sliding_window_view
    edge_med = np.median(sliding_window_view(ey_pad, 51), axis=1)
    b0 = int(np.percentile(edge_med, 12))  # conservative upper seam so we never include black in donor
    print('pluto b0', b0, 'edge_med range', float(edge_med.min()), float(edge_med.max()))
    src_band = fixed[b0 - 380:b0][::-1]  # strictly non-black donor rows adjacent to seam
    n_need = H - b0
    ext = mono_extend(src_band, n_need, drift_per_row=0.6, sharpen=1.1)
    out = a.copy()
    # use fixed (black-filled) below b0-ov, blend over overlap band
    ov = 60
    t = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 2 * ov, dtype=np.float32)))[:, None, None]
    # source mirror for upper half of crossfade so boundary row b0 matches ext[0]
    ext_up = ext[:ov][::-1]
    ext_part = np.concatenate([ext_up, ext[:ov]], axis=0)
    orig_part = fixed[b0 - ov:b0 + ov]
    # force original part where non-black to stay pure original for seamless join:
    orig_nat = np.where((a[b0 - ov:b0 + ov].max(axis=2, keepdims=True) < 22), ext_part, a[b0 - ov:b0 + ov])
    out[b0 - ov:b0 + ov] = orig_nat * (1 - t) + ext_part * t
    out[b0 + ov:] = ext[ov:]
    # any residual dark pixels above b0-ov: fill from nearest above valid row (already handled by fixed, just use fixed there if dark)
    low = out[:b0 - ov].max(axis=2) < 18
    out[:b0 - ov][low] = fixed[:b0 - ov][low]

    # mild clarity equalisation (no vertical smearing): local unsharp on luminance only
    lum2 = out.mean(axis=2, keepdims=True)
    hf_l = lum2 - blur(np.repeat(lum2, 3, axis=2), 3.0)
    local_contrast = blur(np.abs(hf_l[:, :, 0]), 18.0)
    target_c = np.percentile(local_contrast, 80)
    gain = np.clip(1.0 + (target_c - local_contrast) / max(1.0, target_c) * 1.6, 1.0, 2.4)
    yy_n = np.linspace(0, 1, H, dtype=np.float32)[:, None]
    gain *= 1.0 - 0.15 * (yy_n < 0.08)  # don't over-sharpen top pole
    out = np.clip(out + hf_l * (gain[:, :, None] - 1.0) * 1.4, 0, 255)
    out = seamless_x(out, 100)
    save_jpg(os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg'), out, 95)
    save_jpg(os.path.join(MOONS, 'pluto_sphere.jpg'), render_globe(out, 1024, light_az=-0.45, light_el=0.35, limb=0.12), 92)
    print('pluto dark px final:', int((out.max(axis=2) < 16).sum()))


def fill_grey_mono(name):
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

    # donor span: 1.1x cap height (only mild vertical stretch ~1.25x, natural terrain continuation)
    if south:
        span = min(y_a - 8, int((h - y_a) * 0.85))
        src_band = arr[y_a - span - 10:y_a - 10][::-1]
        n_need = h - y_a
    else:
        span = min(h - y_b - 8, int(y_b * 0.85))
        src_band = arr[y_b + 10:y_b + 10 + span]
        n_need = y_b + 1

    ov = 60
    ext = mono_extend(src_band, n_need + ov, drift_per_row=0.75, sharpen=1.35)
    out = arr.copy()
    t = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 2 * ov, dtype=np.float32)))[:, None, None]
    if south:
        out[y_a:] = ext[ov:ov + n_need]
        ext_part = np.concatenate([ext[ov - ov:ov][::-1], ext[ov:2 * ov]], axis=0)
        ext_part = np.concatenate([ext[ov:2 * ov][::-1][::-1][:ov] if False else np.arange(1), ext_part]) if False else np.concatenate([mono_extend(src_band[:ov], ov), ext[ov:2 * ov]], axis=0)
        dark = (sdx[y_a - ov:y_a + ov, :] < 0.15)[:, :, None]
        orig_clean = np.where(dark, ext_part, arr[y_a - ov:y_a + ov])
        out[y_a - ov:y_a + ov] = orig_clean * (1 - t) + ext_part * t
    else:
        out[:y_b + 1] = ext[ov:ov + (y_b + 1)]
        ext_part = np.concatenate([ext[:ov][::-1], ext[ov:2 * ov]], axis=0)
        dark = (sdx[y_b + 1 - ov:y_b + 1 + ov, :] < 0.15)[:, :, None]
        orig_clean = np.where(dark, ext_part, arr[y_b + 1 - ov:y_b + 1 + ov])
        out[y_b + 1 - ov:y_b + 1 + ov] = orig_clean * (1 - t) + ext_part * t

    sm = blur(out, 2.5)
    ys = np.arange(h, dtype=np.float32)[:, None, None]
    seam_y = y_a if south else (y_b + 1)
    sw = (np.exp(-((ys - seam_y) / 22.0) ** 2) * 0.45)
    out = out * (1 - sw) + sm * sw
    out = seamless_x(out, 80)
    save_jpg(os.path.join(MOONS, '%s.jpg' % name), out, 92)
    return out


if __name__ == '__main__':
    fix_io()
    fix_pluto()
    g = {}
    for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']:
        g[n] = fill_grey_mono(n)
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
    sheet.save(os.path.join(ROOT, 'assets_dl', 'round5_fix5_sheet.jpg'), quality=88)
    print('SHEET OK')
