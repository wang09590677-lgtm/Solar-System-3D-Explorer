# -*- coding: utf-8 -*-
"""2D crater-texture synthesis for un-imaged hemispheres & Pluto south cap.

No row-stretching, no folding: genuine 2D patches sampled from real terrain with
mirror flips, placed on a jittered grid with non-zero floor cosine windows, then
colour/luminance mapped via smooth low-frequency fields so brightness matches the
adjacent real terrain seamlessly.
"""
import os
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOONS = os.path.join(ROOT, 'textures', 'moons')
BAK = os.path.join(ROOT, 'assets_dl', 'tex_backup2')
RES = Image.Resampling if hasattr(Image, 'Resampling') else Image


def blur(a, r):
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(1.0, r)))
    return np.asarray(im).astype(np.float32)


def save_jpg(path, arr, q=92):
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    Image.fromarray(arr).save(path, quality=q, subsampling=0)
    print('WROTE', os.path.relpath(path, ROOT), arr.shape)


def synth_2d(src_zone, out_h, out_w, seed=0, tile_frac=0.055):
    """Create (out_h, out_w, 3) texture by overlap-add of 2D patches from src_zone."""
    rng = np.random.default_rng(seed)
    sh, sw, _ = src_zone.shape
    pw = max(64, min(sw - 4, int(out_w * tile_frac)))
    ph = max(48, min(sh, int(pw * (sh / max(1, sw)) * 1.6)))
    ph = min(ph, sh)
    # pad source so slice never goes out of bounds (reflect pad)
    spad = np.pad(src_zone, ((0, ph), (pw, pw), (0, 0)), mode='reflect')
    # pre-build flipped variants of source padded array to preserve 2D structure
    srcs = [spad, spad[:, ::-1], spad[::-1, :], spad[::-1, ::-1]]
    # window with non-zero floor (0.18) so overlap weight sum is ALWAYS > 0.18 everywhere
    wy = np.hanning(ph).astype(np.float32)[:, None]
    wx = np.hanning(pw).astype(np.float32)[None, :]
    win = (0.18 + 0.82 * (wy * wx))[:, :, None]

    acc = np.zeros((out_h, out_w, 3), dtype=np.float32)
    wsum = np.zeros((out_h, out_w, 1), dtype=np.float32)
    step_x = max(16, int(pw * 0.48))
    step_y = max(16, int(ph * 0.48))
    ys = list(range(0, out_h, step_y))
    xs = list(range(0, out_w, step_x))
    for gy in ys:
        for gx in xs:
            oy = int(gy + rng.uniform(-step_y * 0.28, step_y * 0.28))
            ox = int(gx + rng.uniform(-step_x * 0.28, step_x * 0.28))
            # clamp to canvas-safe positions
            oy_c = max(0, min(out_h - ph, oy)) if out_h >= ph else 0
            # horizontal wrap handled by modulo index array (exact length pw)
            x_idx = (np.arange(pw) + ox) % out_w
            s = srcs[int(rng.integers(0, 4))]
            # source slice offset inside padded source
            sy0 = int(rng.integers(0, sh))
            sx0 = int(rng.integers(pw, pw + max(1, sw - pw)))
            patch = s[sy0:sy0 + ph, sx0:sx0 + pw]
            ya = max(0, oy_c)
            yb = min(out_h, oy_c + ph)
            if yb <= ya:
                continue
            sa, sb = ya - oy_c, yb - oy_c
            acc[ya:yb, x_idx] += patch[sa:sb] * win[sa:sb]
            wsum[ya:yb, x_idx] += win[sa:sb]
    out = acc / np.maximum(wsum, 1e-4)
    return np.clip(out, 0, 255)


def render_globe(map_arr, size=1024, light_az=-0.62, light_el=0.42, limb=0.16, bg=(8, 10, 18), boost=1.0):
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


def fill_cap_synth(name):
    bak_p = os.path.join(BAK, 'textures_moons_%s.jpg' % name)
    arr = np.asarray(Image.open(bak_p).convert('RGB')).astype(np.float32)
    h, w, _ = arr.shape
    dx = np.abs(np.diff(arr, axis=1)).mean(axis=2)
    dx = np.concatenate([dx, dx[:, -1:]], axis=1)
    sdx = blur(dx, 4.0)
    cap_rows = np.where((sdx < 0.12).mean(axis=1) > 0.85)[0]
    segs = np.split(cap_rows, np.where(np.diff(cap_rows) > 8)[0] + 1)
    seg = max(segs, key=len)
    y_a, y_b = int(seg[0]), int(seg[-1])
    south = y_b > h * 0.5

    # donor: clean textured zone adjacent to cap (2D real craters)
    zone_h = int(h * 0.30)
    if south:
        src_zone = arr[max(0, y_a - zone_h - 12):max(0, y_a - 12)]
    else:
        src_zone = arr[min(h - 1, y_b + 12):min(h, y_b + 12 + zone_h)]
    synth = synth_2d(src_zone, h, w, seed=hash(name) % 9999 + 3, tile_frac=0.065)

    # colour matching: match mean and std of textured boundary rows, keep smooth spatial variation from synth
    ref_rows = arr[max(0, y_a - 110):max(0, y_a - 12)] if south else arr[min(h - 1, y_b + 12):min(h, y_b + 110)]
    ref_mean = ref_rows.mean(axis=(0, 1))
    ref_std = ref_rows.std(axis=(0, 1))
    # low-freq brightness variation in synth normalized to match ref contrast (avoid giant dark/bright blobs)
    synth_low = blur(synth, 45.0)
    synth_hp = synth - synth_low  # high-frequency crater detail (zero-mean locally)
    # low-freq variation scaled down to 0.35x so synthesized area looks naturally homogeneous but not flat
    synth_clean = synth_hp * 1.25 + synth_low * 0.0  # placeholder replaced below
    # rebuild low-freq from synth_low with its contrast compressed around ref_mean
    low_var = (synth_low - blur(synth_low, 120.0)) * 0.55
    synth_clean = ref_mean[None, None, :] + low_var + synth_hp * 1.35

    # blend alpha: smoothstep from 0 to 1 across [y_a - 90, y_a + 90]
    out = arr.copy()
    ya0 = max(0, y_a - 90)
    ya1 = min(h, y_a + 90) if south else min(h, y_b + 90)
    yb0 = max(0, y_b - 90) if not south else y_a - 90
    # simple mask: for south, alpha ramps from y_a-90 to y_a+90, stays 1 to bottom
    if south:
        ys = np.arange(h, dtype=np.float32)
        t = np.clip((ys - (y_a - 90)) / 180.0, 0, 1)
        t = t * t * (3 - 2 * t)
        # never blend into strong real texture above boundary
        real_w = np.clip((sdx - 0.15) / 0.35, 0, 1)
        alpha = (t[:, None] * (1.0 - real_w))[:, :, None]
        out = arr * (1 - alpha) + synth_clean * alpha
    else:
        ys = np.arange(h, dtype=np.float32)
        t = np.clip(((y_b + 90) - ys) / 180.0, 0, 1)
        t = t * t * (3 - 2 * t)
        real_w = np.clip((sdx - 0.15) / 0.35, 0, 1)
        alpha = (t[:, None] * (1.0 - real_w))[:, :, None]
        out = arr * (1 - alpha) + synth_clean * alpha
    # horizontal periodic wrap
    b = 90
    tt = np.linspace(0, 1, b, dtype=np.float32)[None, :, None]
    out[:, -b:] = out[:, -b:] * (1 - tt) + out[:, :b] * tt
    save_jpg(os.path.join(MOONS, '%s.jpg' % name), out, 92)
    print('%s filled mean %s vs ref %s' % (name, out[y_a:y_b].mean(axis=(0, 1)).round(1) if y_b > y_a else out.mean(axis=(0,1)).round(1), ref_mean.round(1)))
    return out


def pluto_synth():
    src = Image.open(os.path.join(ROOT, 'assets_dl', 'PIA11707_orig.jpg')).convert('RGB')
    W, H = 4096, 2048
    a = np.asarray(src.resize((W, H), RES.LANCZOS)).astype(np.float32)
    # south cap donor: pale icy plains from northern mid-latitudes (y 0.12..0.26 H) where real nitrogen ice texture is pale & cratered
    donor = a[int(H * 0.12):int(H * 0.26)]
    # clean any dark spots inside donor by brightening (northern band has almost none)
    synth = synth_2d(donor, H, W, seed=314, tile_frac=0.07)
    # target south colour: pale nitrogen-ice tan (198, 178, 160)
    s_low = blur(synth, 50.0)
    s_hp = synth - s_low
    ys = np.arange(H, dtype=np.float32)[:, None]
    # colour ramp from 55°S (b0 ~ y=0.62H) to pole: slightly cooler tan near Cthulhu south rim, pale nitrogen ice at pole
    b0 = int(H * 0.655)
    t = np.clip((ys - b0) / (H - b0), 0, 1)
    tan = np.array([196.0, 176.0, 158.0])[None, None, :]
    pale = np.array([204.0, 186.0, 168.0])[None, None, :]
    base_col = tan * (1 - t[:, :, None]) + pale * t[:, :, None]
    synth_col = base_col + s_hp * 1.15 + (s_low - blur(s_low, 140.0)) * 0.25
    # alpha ramps across [b0 - 70, b0 + 110] only where original is dark or south of boundary
    orig_dark = (a.max(axis=2) < 25).astype(np.float32)
    # local boundary per column: find where dark cap starts along each column between y 0.55H and 0.78H
    darkm = a[:, :, 0] < 25
    col_start = np.full(W, b0, dtype=np.float32)
    for x in range(W):
        ds = np.where(darkm[int(H * 0.52):int(H * 0.82), x])[0]
        if len(ds):
            col_start[x] = int(H * 0.52) + float(ds[0])
    # smooth col_start with box filter (radius 30) via cumsum
    pad = np.concatenate([np.full(30, col_start[0]), col_start, np.full(30, col_start[-1])])
    csum = np.concatenate([[0], np.cumsum(pad)])
    col_sm = ((csum[60:] - csum[:-60]) / 60.0)[:W]
    y_grid = np.arange(H, dtype=np.float32)[:, None]
    alpha = np.clip((y_grid - (col_sm[None, :] - 40)) / 160.0, 0, 1)
    alpha = alpha * alpha * (3 - 2 * alpha)
    alpha = np.maximum(alpha, np.clip((26.0 - a.max(axis=2)) / 8.0, 0, 1))
    out = a * (1 - alpha[:, :, None]) + synth_col * alpha[:, :, None]
    out = np.clip(out, 0, 255)
    b = 100
    tt = np.linspace(0, 1, b, dtype=np.float32)[None, :, None]
    out[:, -b:] = out[:, -b:] * (1 - tt) + out[:, :b] * tt
    save_jpg(os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg'), out, 95)
    save_jpg(os.path.join(MOONS, 'pluto_sphere.jpg'), render_globe(out, 1024, light_az=-0.45, light_el=0.35, limb=0.12), 92)
    print('pluto dark left', int((out.max(axis=2) < 16).sum()))


if __name__ == '__main__':
    pluto_synth()
    g = {}
    for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']:
        g[n] = fill_cap_synth(n)
    save_jpg(os.path.join(MOONS, 'ariel_sphere.jpg'), render_globe(g['ariel'], 1024, boost=1.08), 92)
    M = MOONS
    items = [
        ('pluto_nh_4k.jpg', os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg')), ('pluto_sphere.jpg', os.path.join(M, 'pluto_sphere.jpg')),
    ] + [(n + '.jpg', os.path.join(M, n + '.jpg')) for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']]
    W, H = 520, 270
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
    sheet.save(os.path.join(ROOT, 'assets_dl', 'round5_synth_sheet.jpg'), quality=88)
    print('SYNTH SHEET OK')
