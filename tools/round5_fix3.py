# -*- coding: utf-8 -*-
"""Round-5 pass 3: replace artefact-prone patch blending with true-pixel row folding.

Method (`fold_extend`): for each target row y below/above a seam, take a real row from the
adjacent textured band at folded index s(y) (triangle wave within the band), rolling it
horizontally by a smoothly varying offset that changes slowly with y (plus constant offset
per fold segment, cross-faded across segment boundaries). Every output pixel is a genuine
photo pixel, seams are cross-faded, and horizontal (u) periodicity is preserved.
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
    sq = a.ndim == 3 and a.shape[2] == 1
    src = a[:, :, 0] if sq else a
    im = Image.fromarray(np.clip(src, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(1.0, r)))
    out = np.asarray(im).astype(np.float32)
    return out[:, :, None] if sq else out


def seamless_x(arr, b=100):
    out = arr.copy()
    w = arr.shape[1]
    b = min(b, w // 8)
    t = np.linspace(0, 1, b, dtype=np.float32)[None, :, None]
    seam = arr[:, -b:] * (1 - t) + arr[:, :b] * t
    out[:, -b:] = seam
    return out


def fold_extend(src_band, target_n, seed=0, polar_col=None, polar_mix_last=0.35):
    """src_band: (B, W, 3) real textured rows adjacent to seam (row 0 = nearest to seam).
    Returns (target_n, W, 3) rows from seam (row 0) outward into the un-imaged region.
    Uses triangle-wave row folding with per-segment horizontal phase shifts and smooth
    cross-fade between consecutive folds -> zero seams, zero streaks, zero squares.
    """
    B, W, _ = src_band.shape
    L = max(24, int(B * 0.62))  # segment length in output rows before folding back
    # Precompute a set of horizontally rolled variants of the band (integer roll per segment)
    rng = np.random.default_rng(seed)
    # Each segment k uses src rows via triangle wave; crossfade window 24 rows between segments
    seg_len = L
    n_seg = int(np.ceil(target_n / seg_len)) + 2
    # Pre-generate segment maps for k and k+1 on demand with fixed offset per segment
    shifts = [int(s) for s in rng.integers(40, max(41, W - 40), size=n_seg)]
    out = np.zeros((target_n, W, 3), dtype=np.float32)
    xf = min(28, seg_len // 3)
    for y in range(target_n):
        k = int(y // seg_len)
        local = y - k * seg_len  # 0..seg_len-1
        # triangle wave within [2, B-2] so we never hit very edge rows
        span = max(8, B - 6)
        ph = local % (2 * span)
        tri = ph if ph < span else (2 * span - ph)
        sy = 2 + int(tri)
        sy = min(B - 1, max(0, sy))
        # smooth slow drift within segment (max +/-60 px) + segment shift
        drift = int(40.0 * np.sin(y * 0.011 + k * 1.7))
        sh = (shifts[k] + drift) % W
        row = np.roll(src_band[sy], sh, axis=0)
        # cross-fade with next segment during last xf rows of segment
        if local >= seg_len - xf and local < seg_len:
            t = (local - (seg_len - xf)) / float(xf)
            t = t * t * (3 - 2 * t)
            # next segment's local coordinate
            nl = local - seg_len
            ph2 = nl % (2 * span)
            tri2 = ph2 if ph2 < span else (2 * span - ph2)
            sy2 = min(B - 1, max(0, 2 + int(tri2)))
            drift2 = int(40.0 * np.sin(y * 0.011 + (k + 1) * 1.7))
            sh2 = (shifts[k + 1] + drift2) % W
            row2 = np.roll(src_band[sy2], sh2, axis=0)
            row = row * (1 - t) + row2 * t
        out[y] = row
    # remove tiny seam artefacts at segment boundaries with a gentle horizontal-aware blur only on deviation
    sm = blur(out, 1.1)
    out = out * 0.72 + sm * 0.28
    if polar_col is not None and polar_mix_last > 0:
        # converge gently to polar_col only in the outermost fraction (last 22% of extension)
        yy = np.arange(target_n, dtype=np.float32)[:, None, None]
        t = np.clip((yy - target_n * 0.78) / (target_n * 0.22), 0, 1)
        ts = t * t * (3 - 2 * t)
        mix = ts * polar_mix_last
        out = out * (1 - mix) + np.asarray(polar_col, dtype=np.float32)[None, None, :] * mix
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


# 1. IO clean polar extension
def fix_io():
    src = Image.open(os.path.join(NASA2, 'io_pia00585.jpg')).convert('RGB')
    W, H = 4096, 2048
    # source covers lat ~ -58..+58 -> v in [0.178, 0.822]
    v0, v1 = 0.178, 0.822
    y0, y1 = int(H * v0), int(H * v1)
    strip = np.asarray(src.resize((W, y1 - y0), RES.BICUBIC)).astype(np.float32)
    # top band: first 220 rows of strip (order nearest to seam first: from y=160 up to y=0)
    top_band = strip[220:0:-1]
    bot_band = strip[strip.shape[0] - 220:strip.shape[0] - 220][::-1] if False else strip[strip.shape[0] - 220:][::-1]
    top_col = top_band[:30].mean(axis=(0, 1))
    bot_col = bot_band[:30].mean(axis=(0, 1))
    top_ext = fold_extend(top_band, y0, seed=11, polar_col=top_col, polar_mix_last=0.55)  # row 0 nearest seam
    bot_ext = fold_extend(bot_band, H - y1, seed=23, polar_col=bot_col, polar_mix_last=0.55)
    # top_ext[0] is nearest seam -> place reversed at top of image [0..y0)
    out = np.zeros((H, W, 3), dtype=np.float32)
    out[:y0] = top_ext[::-1]
    out[y0:y1] = strip
    out[y1:] = bot_ext
    # blend seam rows lightly
    out[y0 - 18:y0 + 18] = blur(out[y0 - 18:y0 + 18], 3.5) * 0.4 + out[y0 - 18:y0 + 18] * 0.6
    out = seamless_x(out, 140)
    save_jpg(os.path.join(MOONS, 'io.jpg'), out, 94)
    save_jpg(os.path.join(MOONS, 'io_sphere.jpg'), render_globe(out, 1024, boost=1.06), 92)


# 2. EUROPA strong natural reddish-brown lineae from native-res bands (no squash)
def fix_europa():
    im = Image.open(os.path.join(NASA2, 'europa_pia16827.jpg')).convert('RGB')
    a = np.asarray(im).astype(np.float32)
    h, w, _ = a.shape
    mid = a[int(h * 0.5)]
    xs = np.where(mid.max(axis=1) > 40)[0]
    x0, x1 = int(xs[0]), int(xs[-1])
    ix0 = x0 + int((x1 - x0) * 0.18)
    ix1 = x1 - int((x1 - x0) * 0.18)
    sub = a[int(h * 0.08):int(h * 0.92), ix0:ix1]  # (4850, ~2750)
    B, BW, _ = sub.shape
    # Build 4096x2048 from 4 horizontal strips of native height ~1150 (covering H=2048 with overlap)
    # Use fold-style band stacking horizontally (along u) to avoid vertical anisotropy:
    # Instead place 3 vertical tiles side by side with overlap: tile (1365 x 2048) -> take 2048-high crops from sub
    W, H = 4096, 2048
    # pick three crops from sub of size (2048 x 1300) at different y offsets
    crops = [sub[100:2148, 20:1320], sub[1200:3248, 1100:2400], sub[2650:4698, 300:1600], sub[1700:3748, 800:2100]]
    out = np.zeros((H, W, 3), dtype=np.float32)
    wsum = np.zeros((1, W, 1), dtype=np.float32)
    tw = 1400
    step = W // 4  # 1024
    ov = tw - step  # 376 overlap
    # crossfade weights sum exactly to 1 when stride is constant!
    positions = [i * step for i in range(5)]  # 0, 1024, 2048, 3072, 4096(last wrap)
    # For periodic horizontal concatenation with overlap, build segments of length step with ramp at seam
    # Simpler exact-sum method: construct strips of length step with crossfade zone at right end
    strips = []
    for i in range(4):
        c = crops[i % len(crops)]
        strips.append(np.asarray(Image.fromarray(c.astype(np.uint8)).resize((step, H), RES.LANCZOS)).astype(np.float32))
    # crossfade seam of width 220 between strip i and strip (i+1)%4: weight sum = 1 everywhere!
    cw = 220
    final = np.zeros((H, W, 3), dtype=np.float32)
    t = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, cw, dtype=np.float32)))[None, :, None]
    for i in range(4):
        s_cur = strips[i]
        s_next = strips[(i + 1) % 4]
        x0s = i * step
        # place body [0 .. step-cw] of strip i directly
        final[:, x0s:x0s + (step - cw)] = s_cur[:, :step - cw]
        # place blend zone: s_cur tail blended with s_next head
        blend = s_cur[:, step - cw:] * (1 - t) + s_next[:, :cw] * t
        final[:, x0s + (step - cw):x0s + step] = blend
    # colour grade: pull out reddish-brown lineae chroma and contrast
    r, g, b = final[..., 0], final[..., 1], final[..., 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    # chroma redness in Galileo lineae: R-G difference
    rg = r - g
    rg_lo, rg_hi = np.percentile(rg, 10), np.percentile(rg, 96)
    red_score = np.clip((rg - rg_lo) / max(1.0, rg_hi - rg_lo), 0, 1)  # 0 in pale ice, 1 in lineae
    lum_n = (lum - np.percentile(lum, 2)) / max(1.0, (np.percentile(lum, 98) - np.percentile(lum, 2)))
    lum_n = np.clip(lum_n, 0, 1)
    # base icy albedo 205 -> reddish lineae 132 (sRGB), brownish-red chroma
    ice = np.array([210.0, 201.0, 188.0])
    line = np.array([136.0, 88.0, 68.0])
    mix = np.clip(0.62 * red_score + 0.38 * (1 - lum_n), 0, 1) ** 1.15
    col = ice[None, None, :] * (1 - mix[:, :, None]) + line[None, None, :] * mix[:, :, None]
    # fine crisp detail from original RGB deviation
    detail = (lum - blur(lum, 3.0)) * 0.55
    col = np.clip(col + detail[:, :, None], 0, 255)
    col = seamless_x(col, 120)
    save_jpg(os.path.join(MOONS, 'europa.jpg'), col, 94)
    save_jpg(os.path.join(MOONS, 'europa_sphere.jpg'), render_globe(col, 1024, boost=0.99), 92)


# 3. PLUTO south cap fold extension + detail equalisation
def fix_pluto():
    src = Image.open(os.path.join(ROOT, 'assets_dl', 'PIA11707_orig.jpg')).convert('RGB')
    W, H = 4096, 2048
    a = np.asarray(src.resize((W, H), RES.LANCZOS)).astype(np.float32)
    # first fully-black row
    rowm = a.mean(axis=(1, 2))
    black_rows = np.where(rowm < 12)[0]
    b0 = int(black_rows[0]) if len(black_rows) else int(H * 0.72)
    print('pluto b0', b0)
    # donor band from above b0 (exclude rows that contain any near-black pixels, or fill those locally first)
    band_start = max(0, b0 - 360)
    band = a[band_start:b0].copy()
    # clean black pixels inside band by folding upward non-black neighbours
    for r in range(band.shape[0]):
        m = band[r].max(axis=1) < 16
        if m.any():
            # fill from row above via horizontal shift (simple and clean)
            band[r, m] = np.roll(band[r], 60, axis=0)[m]
    # order band with nearest-to-seam row first: row b0-1 is seam -> reverse
    src_band = band[::-1]  # shape (360, W, 3)
    n_need = H - b0
    ext = fold_extend(src_band, n_need + 40, seed=55, polar_col=src_band[:40].mean(axis=(0, 1)), polar_mix_last=0.35)
    # blend last 40 rows of original (b0-40..b0) with start of ext for perfect continuity
    out = a.copy()
    # place ext starting at b0 (row 0 of ext corresponds to fold of seam)
    out[b0:] = ext[40:40 + n_need]
    # crossfade overlap [b0-40 .. b0+40]
    ov = 40
    t = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 2 * ov, dtype=np.float32)))[:, None, None]
    orig_part = a[b0 - ov:b0 + ov].copy()
    # for black pixels inside orig_part, substitute ext corresponding rows
    ext_part = ext[ov - ov + 40 - ov:40 + ov]
    # rebuild ext_part aligned rows [b0-ov .. b0+ov): first ov rows from mirrored ext, next ov rows from ext[:ov]
    ext_mirror = ext[:ov][::-1]
    ext_part = np.concatenate([ext_mirror, ext[:ov]], axis=0)
    orig_clean = orig_part.copy()
    darkm = orig_clean.max(axis=2, keepdims=True) < 16
    orig_clean = np.where(darkm, ext_part, orig_clean)
    blended = orig_clean * (1 - t) + ext_part * t
    out[b0 - ov:b0 + ov] = blended
    # also clean any remaining stray near-black pixels above b0-ov via neighbour horizontal shift
    for y in range(max(0, b0 - 320), b0 - ov):
        m = out[y].max(axis=1) < 14
        if m.any():
            out[y, m] = np.roll(out[y], 90, axis=0)[m]

    # detail equalisation using fold/mosaic of real high-pass from sharp regions
    hf = a - blur(a, 5.0)
    sharp_band = a[int(H * 0.30):int(H * 0.62), int(W * 0.16):int(W * 0.36)]
    hp_src = sharp_band - blur(sharp_band, 7.0)
    # generate full-size detail field by fold_extend on a 0-mean signed hp mapped to 0..255 then back
    hp_vis = np.clip(hp_src + 128.0, 0, 255)
    hp_vis_w = np.asarray(Image.fromarray(hp_vis.astype(np.uint8)).resize((W, int(H * 0.5)), RES.BICUBIC)).astype(np.float32)
    det_img = fold_extend(hp_vis_w, H, seed=99, polar_mix_last=0.0)
    det_hp = det_img - 128.0
    local_hf = blur(np.abs(a - blur(a, 6.0)).mean(axis=2), 16.0)
    ref_s = np.percentile(local_hf, 88)
    deficit = np.clip((ref_s * 0.8 - local_hf) / (ref_s * 0.8), 0, 1)
    yy_norm = np.linspace(0, 1, H, dtype=np.float32)[:, None]
    lat_damp = (np.sin(yy_norm * np.pi) ** 0.25)
    out2 = np.clip(out + det_hp * (deficit * 1.55 * lat_damp)[:, :, None], 0, 255)
    out2 = seamless_x(out2, 100)
    save_jpg(os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg'), out2, 95)
    save_jpg(os.path.join(MOONS, 'pluto_sphere.jpg'), render_globe(out2, 1024, light_az=-0.45, light_el=0.35, limb=0.12), 92)
    print('pluto dark px left:', int((out2.max(axis=2) < 16).sum()))


# 4. Grey-hemisphere moons via fold_extend (true crater pixels, smooth tone)
def fill_grey_fold(name):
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

    band_len = min(220, max(40, y_a - 8)) if south else min(220, max(40, h - y_b - 8))
    if south:
        raw_band = arr[max(0, y_a - band_len - 12):y_a - 12]  # rows up to seam
        src_band = raw_band[::-1]  # nearest seam first
        n_need = h - y_a
    else:
        raw_band = arr[y_b + 12:min(h, y_b + 12 + band_len)]
        src_band = raw_band
        n_need = y_b + 1

    ext = fold_extend(src_band, n_need + 60, seed=hash(name) % 7777 + 13, polar_mix_last=0.0)
    out = arr.copy()
    if south:
        # place ext starting at y_a, crossfade zone [y_a-30, y_a+30]
        out[y_a:] = ext[60:60 + n_need]
        ov = 30
        t = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 2 * ov, dtype=np.float32)))[:, None, None]
        orig_clean = arr[y_a - ov:y_a + ov].copy()
        ext_part = np.concatenate([ext[60 - ov:60][::-1], ext[60:60 + ov]], axis=0)
        dark = (sdx[y_a - ov:y_a + ov, :] < 0.15)[:, :, None]
        orig_clean = np.where(dark, ext_part, orig_clean)
        out[y_a - ov:y_a + ov] = orig_clean * (1 - t) + ext_part * t
    else:
        out[:y_b + 1] = ext[60 + n_need - (y_b + 1):60 + n_need]
        ov = 30
        t = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 2 * ov, dtype=np.float32)))[:, None, None]
        orig_clean = arr[y_b + 1 - ov:y_b + 1 + ov].copy()
        ext_part = np.concatenate([ext[60 + n_need - ov:60 + n_need], ext[60 + n_need:60 + n_need + ov][::-1]], axis=0)
        dark = (sdx[y_b + 1 - ov:y_b + 1 + ov, :] < 0.15)[:, :, None]
        orig_clean = np.where(dark, ext_part, orig_clean)
        out[y_b + 1 - ov:y_b + 1 + ov] = orig_clean * (1 - t) + ext_part * t

    # slight seam smoothing right at boundary
    sm = blur(out, 2.0)
    ys = np.arange(h, dtype=np.float32)[:, None, None]
    seam_y = y_a if south else (y_b + 1)
    sw = (np.exp(-((ys - seam_y) / 14.0) ** 2) * 0.45)
    out = out * (1 - sw) + sm * sw
    out = seamless_x(out, 80)
    save_jpg(os.path.join(MOONS, '%s.jpg' % name), out, 92)
    sub_stat = out[y_a:y_b] if y_b > y_a + 10 else out
    ref_m = src_band.mean(axis=(0, 1))
    print('%s rows %d..%d mean %s vs source %s' % (name, y_a, y_b, sub_stat.mean(axis=(0, 1)).round(1), ref_m.round(1)))
    return out


if __name__ == '__main__':
    fix_io()
    fix_europa()
    fix_pluto()
    g = {}
    for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']:
        g[n] = fill_grey_fold(n)
    save_jpg(os.path.join(MOONS, 'ariel_sphere.jpg'), render_globe(g['ariel'], 1024, boost=1.08), 92)

    items = [
        ('io.jpg', os.path.join(MOONS, 'io.jpg')), ('io_sphere.jpg', os.path.join(MOONS, 'io_sphere.jpg')),
        ('europa.jpg', os.path.join(MOONS, 'europa.jpg')), ('europa_sphere.jpg', os.path.join(MOONS, 'europa_sphere.jpg')),
        ('pluto_nh_4k.jpg', os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg')), ('pluto_sphere.jpg', os.path.join(MOONS, 'pluto_sphere.jpg')),
    ] + [(n + '.jpg', os.path.join(MOONS, n + '.jpg')) for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']]
    W, H = 480, 250
    cols = 3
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
    sheet.save(os.path.join(ROOT, 'assets_dl', 'round5_fix3_sheet.jpg'), quality=88)
    print('SHEET OK')
