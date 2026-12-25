# -*- coding: utf-8 -*-
"""Round-5 second pass: fix artefacts found in round5_tex_sheet.jpg."""
import os
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOONS = os.path.join(ROOT, 'textures', 'moons')
NASA2 = os.path.join(ROOT, 'assets_dl', 'nasa2')
BAK = os.path.join(ROOT, 'assets_dl', 'tex_backup2')
RES = Image.Resampling if hasattr(Image, 'Resampling') else Image


def save_jpg(path, arr, q=93):
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    Image.fromarray(arr).save(path, quality=q, subsampling=0)
    print('WROTE', os.path.relpath(path, ROOT), arr.shape)


def blur(a, r):
    sq = a.ndim == 3 and a.shape[2] == 1
    src = a[:, :, 0] if sq else a
    im = Image.fromarray(np.clip(src, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(1.0, r)))
    out = np.asarray(im).astype(np.float32)
    return out[:, :, None] if sq else out


def seamless_x(arr, b=120):
    out = arr.copy()
    w = arr.shape[1]
    b = min(b, w // 8)
    t = np.linspace(0, 1, b, dtype=np.float32)[None, :, None]
    seam = arr[:, -b:] * (1 - t) + arr[:, :b] * t
    out[:, -b:] = seam
    # also blend seam into left edge slightly so derivative is continuous
    t2 = np.linspace(0, 1, b, dtype=np.float32)[None, :, None] ** 2
    out[:, :b] = arr[:, :b] * (1 - 0.35 * (1 - t2)) + seam[:, :1] * (0.35 * (1 - t2))
    return out


def mosaic_from_source(tile_src, W, H, pw, ph, overlap=0.42, seed=7, gain=1.0):
    """Seamless patchwork from a source patch using 8 dihedral transforms + feathered windows.
    Preserves native texture scale (no heavy anisotropic stretch) and varies orientation naturally.
    """
    rng = np.random.default_rng(seed)
    ts = np.asarray(Image.fromarray(np.clip(tile_src * gain, 0, 255).astype(np.uint8)).resize((pw, ph), RES.LANCZOS)).astype(np.float32)
    base = ts
    variants = [base, base[:, ::-1], base[::-1], base[::-1, ::-1]]
    # add transposed variants resized to (pw, ph) with mild aspect change for direction variety
    t_var = np.transpose(base, (1, 0, 2))
    t_var = np.asarray(Image.fromarray(np.clip(t_var, 0, 255).astype(np.uint8)).resize((pw, ph), RES.LANCZOS)).astype(np.float32)
    variants += [t_var, t_var[:, ::-1]]

    out = np.zeros((H, W, 3), dtype=np.float32)
    wsum = np.zeros((H, W, 1), dtype=np.float32)
    step_x = int(pw * (1 - overlap))
    step_y = int(ph * (1 - overlap))
    yy = np.arange(ph, dtype=np.float32)[:, None]
    xx = np.arange(pw, dtype=np.float32)[None, :]
    wx = np.minimum(1.0, np.minimum(xx, pw - 1 - xx) / (pw * overlap * 1.3))
    wy = np.minimum(1.0, np.minimum(yy, ph - 1 - yy) / (ph * overlap * 1.3))
    win = (wx * wy)[:, :, None]

    ny = H // step_y + 2
    nx = W // step_x + 2
    for j in range(ny):
        for i in range(nx):
            y0 = j * step_y - step_y // 2 + int(rng.uniform(-step_y * 0.15, step_y * 0.15))
            x0 = i * step_x - step_x // 2 + int(rng.uniform(-step_x * 0.15, step_x * 0.15))
            y0 = max(0, min(H - ph, y0)) if H > ph else 0
            v = variants[int(rng.integers(0, len(variants)))]
            # wrap horizontally in modular space via full-size temp column indexing
            xs = (np.arange(pw) + x0) % W
            ya = max(0, y0)
            yb = min(H, y0 + ph)
            sy_a, sy_b = ya - y0, yb - y0
            out[ya:yb, xs] += v[sy_a:sy_b] * win[sy_a:sy_b]
            wsum[ya:yb, xs] += win[sy_a:sy_b]
    return out / np.maximum(wsum, 1e-4)


# render_globe imported logic (clean copy)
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


# ─────────── 1. IO poles without horizontal streaks ───────────
def fix_io():
    src = Image.open(os.path.join(NASA2, 'io_pia00585.jpg')).convert('RGB')
    sw, sh = src.size
    H, W = 1024, 2048
    out = np.zeros((H, W, 3), dtype=np.float32)
    v0, v1 = 0.16, 0.84
    y0, y1 = int(H * v0), int(H * v1)
    strip = np.asarray(src.resize((W, y1 - y0), RES.BICUBIC)).astype(np.float32)
    out[y0:y1] = strip
    # extrapolate poles by replicating edge bands with 2D texture patches (small blocks, isotropic -> no streaks)
    top_band = strip[:120]  # 120 x W real textured band near north boundary
    bot_band = strip[-120:]
    patch_h = 48
    patch_w = 64
    # build top region [0..y0) by placing rotated/flipped patches from top_band
    for (region_y0, region_y1, band, dir_sign) in [(0, y0, top_band, -1), (y1, H, bot_band, 1)]:
        reg_h = region_y1 - region_y0
        acc = np.zeros((reg_h, W, 3), dtype=np.float32)
        wacc = np.zeros((reg_h, W, 1), dtype=np.float32)
        yy = np.arange(patch_h, dtype=np.float32)[:, None]
        xx = np.arange(patch_w, dtype=np.float32)[None, :]
        win = (np.minimum(1, np.minimum(xx, patch_w - 1 - xx) / 22.0) * np.minimum(1, np.minimum(yy, patch_h - 1 - yy) / 18.0))[:, :, None]
        rng = np.random.default_rng(101 if dir_sign < 0 else 202)
        for py in range(-patch_h // 2, reg_h, int(patch_h * 0.45)):
            for px in range(-patch_w // 2, W, int(patch_w * 0.45)):
                sy = int(rng.integers(0, band.shape[0] - patch_h))
                sx = int(rng.integers(0, W - patch_w))
                v = band[sy:sy + patch_h, sx:sx + patch_w].copy()
                if rng.random() < 0.5:
                    v = v[:, ::-1]
                xs = (np.arange(patch_w) + px) % W
                ya, yb = max(0, py), min(reg_h, py + patch_h)
                if yb > ya:
                    sa, sb = ya - py, yb - py
                    acc[ya:yb, xs] += v[sa:sb] * win[sa:sb]
                    wacc[ya:yb, xs] += win[sa:sb]
        acc /= np.maximum(wacc, 1e-4)
        # blend bottom of top-cap (near seam) from strip's first rows to avoid duplicate seam
        for ry in range(reg_h):
            # distance from boundary (in pixels)
            dist_to_seam = (region_y1 - 1 - (region_y0 + ry)) if dir_sign < 0 else (region_y0 + ry - region_y1)
            t = np.clip(dist_to_seam / max(1, reg_h), 0, 1)  # 0 at seam, 1 at pole
            # polar base colour from source extreme row mean
            di = int(max(0.0, min(float(band.shape[0] - 1), float(dist_to_seam) * 1.5)))
            src_ref_row = band[di]
            # keep natural variance from acc, anchored around local reference colour
            ref_col = src_ref_row.mean(axis=0, keepdims=True)
            local_mean = acc[ry].mean(axis=0, keepdims=True)
            row_col = acc[ry] - local_mean + ref_col
            # converge to overall polar colour very close to pole (top 18%)
            pole_col = band[:24].mean(axis=(0, 1))[None] if dir_sign < 0 else band[-24:].mean(axis=(0, 1))[None]
            mix = np.clip((t - 0.78) / 0.22, 0, 1)
            out[region_y0 + ry] = row_col * (1 - mix) + pole_col[None] * mix
    blur_full = blur(out, 2.2)
    out = np.clip(out + (out - blur_full) * 0.42, 0, 255)
    out = seamless_x(out, 140)
    hi = np.asarray(Image.fromarray(out.astype(np.uint8)).resize((4096, 2048), RES.LANCZOS)).astype(np.float32)
    save_jpg(os.path.join(MOONS, 'io.jpg'), hi, 94)
    save_jpg(os.path.join(MOONS, 'io_sphere.jpg'), render_globe(hi, 1024, boost=1.06), 92)


# ─────────── 2. EUROPA with crisp reddish lineae ───────────
def fix_europa():
    im = Image.open(os.path.join(NASA2, 'europa_pia16827.jpg')).convert('RGB')
    a = np.asarray(im).astype(np.float32)
    h, w, _ = a.shape
    # source interior (verified earlier: width 2830 at middle, height 4651) - use two square sub-tiles at native resolution
    mid = a[int(h * 0.5)]
    xs = np.where(mid.max(axis=1) > 40)[0]
    x0, x1 = int(xs[0]), int(xs[-1])
    ix0 = x0 + int((x1 - x0) * 0.17)
    ix1 = x1 - int((x1 - x0) * 0.17)
    sub = a[int(h * 0.09):int(h * 0.91), ix0:ix1]  # (4651, ~2770)
    # take 3 horizontal bands of native height ~1400 so lineae stay bold & sharp
    sh = sub.shape[0]
    b1 = sub[0:1450]
    b2 = sub[sh // 2 - 725:sh // 2 + 725]
    b3 = sub[sh - 1450:sh]
    # assemble a native-resolution library strip: concatenate bands vertically (4200 tall x 2770 wide)
    lib = np.vstack([b1, b2, b3])
    # build 4096x2048 from native-scale tiles: tile height ph=1360 -> 2 rows cover 2048 with overlap, tile width pw=1800
    out = mosaic_from_source(lib, 4096, 2048, pw=1700, ph=1360, overlap=0.40, seed=33, gain=1.16)
    # original lineae have rich reddish-brown contrast; just gentle contrast S-curve and brightness normalisation
    lum = out.mean(axis=2, keepdims=True)
    lo, hi = np.percentile(lum, 1), np.percentile(lum, 99)
    ln = np.clip((lum - lo) / (hi - lo), 0, 1)
    # target range: dark reddish lineae down to ~105, bright ice plains up to ~206
    new_l = 104.0 + ln ** 0.95 * 102.0
    ratio = new_l / np.maximum(lum, 1.0)
    # warm slightly less orange if gain made it too red: blend channel ratios toward neutral 18%
    out2 = out * ratio
    mean_c = out2.mean(axis=(0, 1), keepdims=True)
    target_c = np.array([176.0, 163.0, 149.0])[None, None, :]
    out2 = out2 * (target_c / mean_c) * 0.85 + out2 * 0.15
    out2 = np.clip(out2, 0, 255)
    out2 = seamless_x(out2, 140)
    save_jpg(os.path.join(MOONS, 'europa.jpg'), out2, 94)
    save_jpg(os.path.join(MOONS, 'europa_sphere.jpg'), render_globe(out2, 1024, boost=1.0), 92)


# ─────────── 3. PLUTO south cap clean fill + uniform sharpness ───────────
def fix_pluto():
    src = Image.open(os.path.join(ROOT, 'assets_dl', 'PIA11707_orig.jpg')).convert('RGB')
    W, H = 4096, 2048
    a = np.asarray(src.resize((W, H), RES.LANCZOS)).astype(np.float32)
    lum = a.max(axis=2)
    # per-column topmost invalid pixel (first non-black when scanning from bottom)
    valid = lum > 16
    edge_y = np.full(W, H - 1, dtype=np.int32)
    for x in range(W):
        col_valid = np.where(valid[:, x])[0]
        if len(col_valid):
            edge_y[x] = int(col_valid[-1])
    # smooth edge_y along x to avoid jagged column offsets
    ker = np.ones(61, dtype=np.float32) / 61.0
    pad_y = np.concatenate([np.full(30, edge_y[0], dtype=np.float32), edge_y.astype(np.float32), np.full(30, edge_y[-1], dtype=np.float32)])
    edge_ys = np.convolve(pad_y, ker, mode='valid')
    # base colour per column from valid rows [edge_y - 45 .. edge_y - 5]
    base_col = np.zeros((W, 3), dtype=np.float32)
    for x in range(W):
        ey = int(edge_ys[x])
        lo = max(0, ey - 45)
        hi = max(lo + 1, ey - 5)
        base_col[x] = a[lo:hi, x].mean(axis=0)
    bc_pad = np.vstack([np.repeat(base_col[:1], 20, axis=0), base_col, np.repeat(base_col[-1:], 20, axis=0)])
    bc_sm = np.zeros_like(base_col)
    for c in range(3):
        bc_sm[:, c] = np.convolve(bc_pad[:, c], np.ones(41, dtype=np.float32) / 41.0, mode='valid')
    base_col = bc_sm

    # texture donor: real cratered/icy high-frequency residual from sharp mid-latitudes
    donor_band = a[int(H * 0.28):int(H * 0.58)]
    donor_hp = donor_band - blur(donor_band, 7.0)
    # tile donor_hp seamlessly for full image high-frequency detail field
    dh, dw = donor_hp.shape[:2]
    det = np.zeros_like(a)
    # simple periodic tiling with modular shift per row band avoids seam
    for yy_i in range(H):
        sy = yy_i % dh
        det[yy_i] = np.roll(donor_hp[sy], (yy_i * 13) % dw, axis=0)
    # smooth det slightly to hide periodicity, mix with mosaic for non-periodic look
    mosaic_det = mosaic_from_source(donor_hp * 0.5 + 128.0, W, H, pw=480, ph=300, overlap=0.5, seed=77) - 128.0
    hp_field = mosaic_det * 1.2

    # Build clean fill for every pixel where original is dark (or below column edge)
    ys = np.arange(H, dtype=np.float32)[:, None]
    dist_below = ys - edge_ys[None, :]  # >0 below valid terrain boundary
    alpha_cap = np.clip((dist_below + 18.0) / 40.0, 0, 1)  # smooth transition straddling boundary
    dark_mask = np.clip((16.0 - lum) / 8.0, 0, 1)
    alpha = np.maximum(alpha_cap, dark_mask)

    # fill colour: base_col per column, gently converging to mean south polar colour toward bottom
    polar_mean = base_col.mean(axis=0, keepdims=True)
    t_pol = np.clip((ys - edge_ys[None, :]) / np.maximum(1.0, (H - 1 - edge_ys[None, :])), 0, 1)
    base_img = base_col[None, :, :] * (1 - 0.18 * t_pol[:, :, None]) + polar_mean[None, :, :] * (0.18 * t_pol[:, :, None])
    fill_img = base_img + hp_field * (0.85 * np.clip(dist_below / 60.0 + 0.5, 0, 1)[:, :, None])
    # smooth transition of high-freq across boundary
    fill_img = blur(fill_img, 0.8) * 0 + fill_img  # keep sharp
    a = a * (1 - alpha[:, :, None]) + fill_img * alpha[:, :, None]
    # blur seam line once slightly to eliminate horizontal banding
    band_blur = blur(a, 6.0)
    seam_w = (np.exp(-((dist_below) / 22.0) ** 2) * 0.65)[:, :, None]
    a = a * (1 - seam_w) + band_blur * seam_w

    # high-frequency detail equalisation across whole globe (fixes blurry half/longitudes)
    hf_local = blur(np.abs(a - blur(a, 6.0)).mean(axis=2), 16.0)
    ref_sharp = np.percentile(hf_local, 88)
    deficit = np.clip((ref_sharp * 0.85 - hf_local) / (ref_sharp * 0.85), 0, 1)
    # reduce deficit slightly near exact north pole row to avoid pole noise ring
    yy_norm = np.linspace(0, 1, H, dtype=np.float32)[:, None]
    lat_damp = np.sin(yy_norm * np.pi) ** 0.35
    out = a + hp_field * (deficit * 1.65 * lat_damp)[:, :, None]
    out = np.clip(out, 0, 255)
    out = seamless_x(out, 100)
    save_jpg(os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg'), out, 95)
    save_jpg(os.path.join(MOONS, 'pluto_sphere.jpg'), render_globe(out, 1024, light_az=-0.45, light_el=0.35, limb=0.12), 92)
    print('pluto remaining dark px <16:', int((out.max(axis=2) < 16).sum()))


# ─────────── 4. Grey-hemisphere moons clean mosaic fill ───────────
def fill_grey_clean(name):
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

    # textured donor zone (real terrain adjacent to cap)
    if south:
        src_zone = arr[max(0, y_a - int(h * 0.34)):max(0, y_a - 16)]
    else:
        src_zone = arr[min(h - 1, y_b + 16):min(h, y_b + 16 + int(h * 0.34))]
    if src_zone.shape[0] < 32:
        src_zone = arr[max(0, y_a - 160):y_a] if south else arr[y_b:y_b + 160]
    # choose donor patch size with real texture detail (~1/12 of width)
    pw = max(128, int(w / 11))
    ph = min(src_zone.shape[0], int(src_zone.shape[0] * 0.85))
    # mosaic across the cap + overlap into textured side for natural blending
    ext = int(h * 0.07)
    cap_top = max(0, (y_a - ext)) if south else 0
    cap_bot = min(h, (y_b + ext)) if south else min(h, y_b + ext)
    # create full-canvas mosaic at native scale, then blend with alpha
    mosa = mosaic_from_source(src_zone, w, cap_bot - cap_top if cap_bot - cap_top >= ph else ph, pw=pw, ph=ph, overlap=0.45, seed=hash(name) % 99991)
    if mosa.shape[0] != (cap_bot - cap_top):
        mosa = mosa[:cap_bot - cap_top]

    # Target colour field: per-row mean brightness interpolated from textured neighbour rows down to slightly adjusted polar brightness
    ref_rows = arr[max(0, y_a - 90):max(1, y_a - 5)] if south else arr[min(h - 1, y_b + 5):min(h, y_b + 90)]
    near_col = ref_rows.mean(axis=(0, 1))
    far_zone = src_zone[:max(8, int(src_zone.shape[0] * 0.25))]
    far_col = far_zone.mean(axis=(0, 1))
    # target brightness modulation: keep local crater contrast from mosaic!
    m_lum = mosa.mean(axis=2)
    # low-freq variation from donor itself so there are bright/dark terrain patches, not flat grey
    m_low = blur(m_lum, 28.0)
    m_hf = m_lum - m_low  # pure crater/terrain detail

    out = arr.copy()
    hh = cap_bot - cap_top
    for r in range(hh):
        yy = cap_top + r
        if south:
            t = np.clip((yy - y_a) / max(1, y_b - y_a), 0, 1)
        else:
            t = np.clip((y_b - yy) / max(1, y_b - y_a), 0, 1)
        # smoothstep interpolation of base brightness from near_col toward far_col (slightly polar adjusted)
        ts = t * t * (3 - 2 * t)
        target_base = near_col * (1 - ts) + (far_col * 0.96) * ts
        # reconstruct row from mosaic's own low-freq patches + full strength detail
        row_detail = mosa[r] - m_low[r][:, None] * 0 + (mosa[r] - m_lum.mean(axis=0)[None] if False else 0)
        # better: full mosaic colour normalised so row mean == target_base and contrast std matches donor
        cur_row = mosa[r]
        cur_mean = cur_row.mean(axis=0, keepdims=True)
        donor_std = src_zone.std(axis=(0, 1))[None, :] * 0.85
        cur_std = cur_row.std(axis=0, keepdims=True) + 1e-3
        out_row = target_base[None] + (cur_row - cur_mean) * np.clip(donor_std / cur_std, 0.6, 2.0)
        # write into temp full-width row via xs mapping (mosaic width = w)
        if r < hh:
            out[yy] = out_row

    # blend with feathered alpha, never touch strong real texture
    ys = np.arange(h, dtype=np.float32)[:, None, None]
    feather = max(36, int(h * 0.045))
    if south:
        a_row = np.clip((ys - (y_a - feather)) / (2 * feather), 0, 1)
    else:
        a_row = np.clip(((y_b + feather) - ys) / (2 * feather), 0, 1)
    real_tex = np.clip((sdx - 0.14) / 0.35, 0, 1)[:, :, None]
    alpha = a_row * (1.0 - real_tex)
    full_tex = arr.copy()
    full_tex[cap_top:cap_bot] = out[cap_top:cap_bot]
    res = arr * (1 - alpha) + full_tex * alpha
    res = seamless_x(res, 80)
    save_jpg(os.path.join(MOONS, '%s.jpg' % name), res, 92)
    cap_mask_rows = range(min(y_a + 60, h - 1), max(y_b - 20, y_a + 61))
    sub_stat = res[int(y_a):int(y_b)] if y_b > y_a + 10 else res
    print('%s filled rows %d..%d mean RGB %s (adjacent textured mean %s)' % (
        name, y_a, y_b, sub_stat.mean(axis=(0, 1)).round(1), near_col.round(1)))
    return res


# ─────────── 5. Info photos (clean crops, dark space background) ───────────
def bbox_dark_bg(im, bg_val=25, margin_frac=0.06):
    a = np.asarray(im.convert('RGB')).astype(np.int32)
    m = a.max(axis=2) > bg_val
    rows = np.where(m.any(axis=1))[0]
    cols = np.where(m.any(axis=0))[0]
    y0, y1 = int(rows[0]), int(rows[-1])
    x0, x1 = int(cols[0]), int(cols[-1])
    pad_y = int((y1 - y0) * margin_frac)
    pad_x = int((x1 - x0) * margin_frac)
    return (max(0, x0 - pad_x), max(0, y0 - pad_y), min(im.width, x1 + pad_x), min(im.height, y1 + pad_y))


def fix_photos():
    # Phobos: phobos_10367 (3963x3360 black bg, full irregular shape with Stickney)
    im = Image.open(os.path.join(NASA2, 'phobos_10367.jpg')).convert('RGB')
    # boost slight contrast/saturation of MEX colour
    b = np.asarray(im).astype(np.float32)
    b = np.clip((b - b.mean()) * 1.12 + b.mean() * 1.05, 0, 255).astype(np.uint8)
    im2 = Image.fromarray(b)
    im2 = im2.crop(bbox_dark_bg(im2, 20, 0.06))
    im2.thumbnail((1200, 1200), RES.LANCZOS)
    im2.save(os.path.join(MOONS, 'phobos_photo.jpg'), quality=93)
    print('phobos_photo', im2.size)

    # Amalthea: amalthea_01073 (black bg, brighten slightly)
    am = Image.open(os.path.join(NASA2, 'amalthea_01073.jpg')).convert('RGB')
    aa = np.asarray(am).astype(np.float32)
    m = aa.max(axis=2) > 14
    mean_l = aa[m].mean()
    aa = np.clip(aa * (118.0 / max(1.0, mean_l)), 0, 255)
    # desaturate slight green cast to neutral grey-brown
    am2 = Image.fromarray(aa.astype(np.uint8)).crop(bbox_dark_bg(Image.fromarray(aa.astype(np.uint8)), 16, 0.08))
    am2.save(os.path.join(MOONS, 'amalthea_photo.jpg'), quality=93)
    print('amalthea_photo', am2.size, 'corner', am2.getpixel((2, 2)))

    # Titania: PIA01979 (706x568) find bright disk bbox on black background (ignore left grey bar by max column sum)
    t = Image.open(os.path.join(NASA2, 'titania_real.jpg')).convert('RGB')
    ta = np.asarray(t).astype(np.float32)
    # disk columns are bright in many rows (gray bars occupy only a thin strip at extreme x; find largest round blob)
    m = ta.mean(axis=2) > 45
    # find disk centre via column sums peak
    colsum = m.sum(axis=0)
    cx = int(np.argmax(colsum))
    rows_at_cx = np.where(m[:, cx])[0]
    cy = int((rows_at_cx[0] + rows_at_cx[-1]) / 2)
    r = int((rows_at_cx[-1] - rows_at_cx[0]) * 0.62)
    crop = t.crop((max(0, cx - r), max(0, cy - r), min(t.width, cx + r), min(t.height, cy + r)))
    crop.save(os.path.join(MOONS, 'titania_photo.jpg'), quality=93)
    print('titania_photo', crop.size, 'centre', cx, cy, 'r', r)


if __name__ == '__main__':
    fix_io()
    fix_europa()
    fix_pluto()
    globes = {}
    for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']:
        globes[n] = fill_grey_clean(n)
    save_jpg(os.path.join(MOONS, 'ariel_sphere.jpg'), render_globe(globes['ariel'], 1024, boost=1.08), 92)
    fix_photos()

    # preview sheet
    items = [
        ('io.jpg', os.path.join(MOONS, 'io.jpg')), ('io_sphere.jpg', os.path.join(MOONS, 'io_sphere.jpg')),
        ('europa.jpg', os.path.join(MOONS, 'europa.jpg')), ('europa_sphere.jpg', os.path.join(MOONS, 'europa_sphere.jpg')),
        ('pluto_nh_4k.jpg', os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg')), ('pluto_sphere.jpg', os.path.join(MOONS, 'pluto_sphere.jpg')),
    ] + [(n + '.jpg', os.path.join(MOONS, n + '.jpg')) for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']] \
      + [('ariel_sphere', os.path.join(MOONS, 'ariel_sphere.jpg'))] \
      + [(n, os.path.join(MOONS, n + '.jpg')) for n in ['phobos_photo', 'deimos_photo', 'amalthea_photo', 'titania_photo', 'oberon_photo']]
    W, H = 480, 260
    cols = 4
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
    sheet.save(os.path.join(ROOT, 'assets_dl', 'round5_fix2_sheet.jpg'), quality=88)
    print('SHEET OK')
