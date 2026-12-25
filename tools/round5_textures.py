# -*- coding: utf-8 -*-
"""Round-5 texture rebuild for moons & Pluto.

Fixes:
- io.jpg (was black with white dots) -> Galileo PIA00585 global color mosaic, poles extrapolated.
- titan.jpg (was black strip) -> Cassini VIMS PIA19658 global mosaic + warm haze colour mapping.
- europa.jpg (was washed-out white -> overexposed) -> Galileo PIA16827 real lineae texture,
  rebuilt seamless 2:1 map with controlled brightness and reddish-brown lineae.
- ganymede.jpg -> contrast/tone match to natural grey-brown Galileo albedo.
- rhea.jpg (was washed-out white -> overexposed) -> Cassini rhea.png crater detail, lower albedo.
- enceladus.jpg -> keep icy brightness but bring out south-polar tiger stripes.
- ariel/titania/oberon/miranda/umbriel/triton .jpg -> fill the flat grey un-imaged hemisphere
  with real crater/groove texture matched to local albedo, feathered seamlessly.
- pluto_nh_4k.jpg -> PIA11707 (5926x2963 colour) base + fill south black cap + high-frequency
  detail equalisation from crisp regions into blurry longitudes/latitudes.
- Renders lit globe previews (<id>_sphere.jpg) from the FINAL textures so the info page
  matches the in-scene model 1:1; plus crops real NASA photos for irregular moons.
"""
import os
import shutil
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOONS = os.path.join(ROOT, 'textures', 'moons')
TEX = os.path.join(ROOT, 'textures')
NASA2 = os.path.join(ROOT, 'assets_dl', 'nasa2')
BAK = os.path.join(ROOT, 'assets_dl', 'tex_backup2')
os.makedirs(BAK, exist_ok=True)


def backup(path):
    if os.path.exists(path):
        rel = os.path.relpath(path, ROOT).replace('\\', '_').replace('/', '_')
        dst = os.path.join(BAK, rel)
        if not os.path.exists(dst):
            shutil.copy2(path, dst)


def box_blur(a, r):
    """Fast separable box blur on float32 HxWxC via cumsum (3 passes ~ Gaussian)."""
    k = 2 * r + 1
    out = a
    for _ in range(2):
        pad = np.pad(out, ((r, r), (0, 0), (0, 0)) if out.ndim == 3 else ((r, r), (0, 0)), mode='edge')
        cs = np.cumsum(pad, axis=0, dtype=np.float64)
        cs = np.vstack([np.zeros_like(cs[:1]), cs]) if False else cs
        # compute window sum with explicit padded cumsum
        p2 = np.concatenate([np.zeros_like(pad[:1]), pad], axis=0)
        c2 = np.cumsum(p2, axis=0)
        out = ((c2[k:] - c2[:-k]) / k).astype(np.float32)
        if out.shape[0] != a.shape[0]:
            # trim to original length
            pass
        pad2 = np.pad(out, ((0, 0), (r, r), (0, 0)) if out.ndim == 3 else ((0, 0), (r, r)), mode='edge')
        q2 = np.concatenate([np.zeros_like(pad2[:, :1]), pad2], axis=1)
        c3 = np.cumsum(q2, axis=1)
        out = ((c3[:, k:] - c3[:, :-k]) / k).astype(np.float32)
        # ensure exact shape via simple resize fallback if off by one
        if out.shape[0] != a.shape[0] or out.shape[1] != a.shape[1]:
            im = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
            out = np.asarray(im.resize((a.shape[1], a.shape[0]), Image.BILINEAR)).astype(np.float32)
    return out


def pil_blur(a, r):
    squeeze = False
    if a.ndim == 3 and a.shape[2] == 1:
        a = a[:, :, 0]
        squeeze = True
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    im = im.filter(ImageFilter.GaussianBlur(radius=max(1.0, r)))
    out = np.asarray(im).astype(np.float32)
    return out[:, :, None] if squeeze else out


def save_jpg(path, arr, q=93):
    im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    im.save(path, quality=q, subsampling=0)
    print('WROTE', os.path.relpath(path, ROOT), im.size)


def make_seamless_x(arr, blend_px=96):
    """Cross-fade left/right edges so u=0 and u=1 join invisibly."""
    out = arr.copy()
    w = arr.shape[1]
    b = min(blend_px, w // 8)
    t = np.linspace(0, 1, b, dtype=np.float32)[None, :, None]
    left = arr[:, :b]
    right = arr[:, -b:]
    # blend seam: result[:, 0] comes from right edge, result[:, -1] from right->left transition
    seam = right * (1 - t) + left * t
    out[:, -b:] = seam
    return out


def render_globe(map_arr, size=1024, light_az=-0.62, light_el=0.42, limb=0.18, bg=(8, 10, 18), boost=1.0):
    """Orthographic lit globe render from equirectangular map (row0 = north)."""
    lin = np.linspace(-1, 1, size, dtype=np.float32)
    X, Y = np.meshgrid(lin, -lin)  # Y up on screen
    R2 = X * X + Y * Y
    Z = np.sqrt(np.clip(1 - R2, 0, 1))
    mask = R2 <= 1.0
    # camera looks along -Z at (0,0,1); map u=0.5 faces viewer
    u = (np.arctan2(X, Z) / (2 * np.pi) + 0.5) % 1.0
    v = np.arccos(np.clip(Y, -1, 1)) / np.pi  # 0 at top (north)
    h, w, _ = map_arr.shape
    uu = np.clip((u * (w - 1)).astype(np.int32), 0, w - 1)
    vv = np.clip((v * (h - 1)).astype(np.int32), 0, h - 1)
    col = map_arr[vv, uu].astype(np.float32) * boost
    # sun direction
    lx = np.sin(light_az) * np.cos(light_el)
    ly = np.sin(light_el)
    lz = np.cos(light_az) * np.cos(light_el)
    nl = np.clip(X * lx + Y * ly + Z * lz, -1, 1)
    # soft terminator + limb darkening
    diff = np.clip((nl + 0.08) / 1.08, 0, 1) ** 0.85
    ld = (1 - limb * (1 - Z))
    lit = col * (0.035 + 0.965 * diff)[:, :, None] * ld[:, :, None]
    # subtle atmosphere rim glow? keep clean, no fake rim
    out = np.zeros((size, size, 3), dtype=np.float32) + np.array(bg, dtype=np.float32)[None, None, :]
    # anti-alias edge: alpha from distance
    alpha = np.clip((1.0 - np.sqrt(R2)) * size * 0.5, 0, 1)[:, :, None]
    out = out * (1 - alpha) + lit * alpha
    return np.clip(out, 0, 255)


def tone_match(src, target_mean):
    mean = src.mean(axis=(0, 1), keepdims=True)
    return np.clip(src * (np.array(target_mean, dtype=np.float32)[None, None, :] / np.maximum(mean, 1e-3)), 0, 255)


# ───────────────────────── 1. IO ─────────────────────────
def build_io():
    src = np.asarray(Image.open(os.path.join(NASA2, 'io_pia00585.jpg')).convert('RGB')).astype(np.float32)
    sh, sw, _ = src.shape  # 727x2104 covers ~+-55 deg lat
    H, W = 1024, 2048
    # map rows 0..H: poles 0..~150 and ~874..H extrapolated by stretched nearest rows + local noise from body
    im = Image.fromarray(src.astype(np.uint8))
    body = np.asarray(im.resize((W, H), Image.BILINEAR)).astype(np.float32)
    # Better: resample full source into middle 74% rows, extrapolate top/bottom 13% with band-blended rows
    out = np.zeros_like(body)
    y_top_end = int(H * 0.13)
    y_bot_start = int(H * 0.87)
    # source occupies lat +-56 deg: stretch source to full height then blend poles from source mean bands
    full = np.asarray(im.resize((W, H), Image.BICUBIC)).astype(np.float32)
    # source strip stretched into [y_top_end, y_bot_start] would lose lat linearity; instead place source linearly
    # io_pia00585 covers roughly lat -58..+58 -> normalized v in [ (90-58)/180=0.178, (90+58)/180=0.822 ]
    v0, v1 = 0.178, 0.822
    y0, y1 = int(H * v0), int(H * v1)
    strip = np.asarray(im.resize((W, y1 - y0), Image.BICUBIC)).astype(np.float32)
    # polar extrapolation: sample low-lat-free rows near boundary with large horizontal offset & vertical flip smoothing
    top_src = strip[:40][::-1]
    bot_src = strip[-40:][::-1]
    for y in range(0, y0):
        t = (y0 - y) / max(1, y0)  # 0 at seam, 1 at pole
        ref_y = min(strip.shape[0] - 1, int(t * 55))
        base = np.roll(strip[ref_y], int(t * 420), axis=0)
        smooth = pil_blur(strip[max(0, ref_y - 8):min(strip.shape[0], ref_y + 9)].mean(axis=0)[None], 6)[0]
        row = base * (1 - 0.5 * t) + smooth[None] * (0.5 * t)
        # converge to polar mean colour at exact pole
        pol = strip[:20].mean(axis=(0, 1))[None] * (1 - t) + strip.mean(axis=(0, 1))[None] * t
        mix = np.clip((t - 0.6) / 0.4, 0, 1)
        row = row * (1 - mix) + pol * mix
        out[y] = row
    out[y0:y1] = strip
    for y in range(y1, H):
        t = (y - y1) / max(1, (H - 1 - y1))
        ref_y = strip.shape[0] - 1 - min(strip.shape[0] - 1, int(t * 55))
        base = np.roll(strip[ref_y], int(t * 420), axis=0)
        smooth = pil_blur(strip[max(0, ref_y - 8):min(strip.shape[0], ref_y + 9)].mean(axis=0)[None], 6)[0]
        row = base * (1 - 0.5 * t) + smooth[None] * (0.5 * t)
        pol = strip[-20:].mean(axis=(0, 1))[None] * (1 - t) + strip.mean(axis=(0, 1))[None] * t
        mix = np.clip((t - 0.6) / 0.4, 0, 1)
        row = row * (1 - mix) + pol * mix
        out[y] = row
    # light unsharp to restore crispness
    blur = pil_blur(out, 2.0)
    out = np.clip(out + (out - blur) * 0.45, 0, 255)
    out = make_seamless_x(out, 120)
    # final 4096x2048
    hi = np.asarray(Image.fromarray(out.astype(np.uint8)).resize((4096, 2048), Image.LANCZOS)).astype(np.float32)
    backup(os.path.join(MOONS, 'io.jpg'))
    save_jpg(os.path.join(MOONS, 'io.jpg'), hi, 94)
    save_jpg(os.path.join(MOONS, 'io_sphere.jpg'), render_globe(hi, 1024, light_az=-0.55, light_el=0.35, boost=1.08), 92)
    return hi


# ───────────────────────── 2. TITAN ─────────────────────────
def build_titan():
    im = Image.open(os.path.join(NASA2, 'titan_pia19658.jpg')).convert('RGB')
    a = np.asarray(im).astype(np.float32)
    # find interior map bounds: rows between y=220..2245, cols x=205..4180 (measure exact black separator lines)
    rowm = a.mean(axis=(1, 2))
    # interior rows: rows > 60 brightness
    bright_rows = np.where(rowm > 55)[0]
    # find largest contiguous block of bright rows
    splits = np.where(np.diff(bright_rows) > 5)[0]
    segs = np.split(bright_rows, splits + 1)
    seg = max(segs, key=len)
    r0, r1 = int(seg[0]), int(seg[-1])
    sub = a[r0:r1 + 1]
    colm = sub.mean(axis=(0, 2))
    bright_cols = np.where(colm > 45)[0]
    splits = np.where(np.diff(bright_cols) > 5)[0]
    segs = np.split(bright_cols, splits + 1)
    cseg = max(segs, key=len)
    c0, c1 = int(cseg[0]), int(cseg[-1])
    print('titan crop box', c0, r0, c1, r1, 'ratio', (c1 - c0) / max(1, (r1 - r0)))
    crop = a[r0:r1 + 1, c0:c1 + 1]
    ch, cw, _ = crop.shape
    # resize to 2:1 (4096x2048)
    m = np.asarray(Image.fromarray(crop.astype(np.uint8)).resize((4096, 2048), Image.BICUBIC)).astype(np.float32)
    lum = (0.299 * m[..., 0] + 0.587 * m[..., 1] + 0.114 * m[..., 2]) / 255.0
    # normalize lum percentiles 2..98 to 0..1
    lo, hi = np.percentile(lum, 2), np.percentile(lum, 98)
    ln = np.clip((lum - lo) / max(1e-4, hi - lo), 0, 1)
    # compress contrast (thick atmosphere) -> warm orange/tan palette
    ln = 0.32 + 0.56 * (ln ** 0.85)
    dark = np.array([146.0, 96.0, 40.0])
    light = np.array([236.0, 182.0, 96.0])
    col = dark[None, None, :] * (1 - ln[:, :, None]) + light[None, None, :] * ln[:, :, None]
    # north slightly brighter haze, south slight polar hood
    yy = np.linspace(0, 1, col.shape[0], dtype=np.float32)[:, None, None]
    col *= (0.95 + 0.08 * np.sin(yy * np.pi))
    col = make_seamless_x(col, 140)
    backup(os.path.join(MOONS, 'titan.jpg'))
    save_jpg(os.path.join(MOONS, 'titan.jpg'), col, 92)
    save_jpg(os.path.join(MOONS, 'titan_sphere.jpg'), render_globe(col, 1024, light_az=-0.55, light_el=0.32, limb=0.08, boost=1.05), 92)
    return col


# ───────────────────────── 3. EUROPA ─────────────────────────
def build_europa():
    im = Image.open(os.path.join(NASA2, 'europa_pia16827.jpg')).convert('RGB')
    a = np.asarray(im).astype(np.float32)
    h, w, _ = a.shape
    # crop interior region free of black corners (ellipse inscribed central rectangle)
    # find non-black bounds at middle height
    mid = a[int(h * 0.5)]
    xs = np.where(mid.max(axis=1) > 40)[0]
    x0, x1 = int(xs[0]), int(xs[-1])
    # safe interior rectangle (avoid limb curvature)
    ix0 = x0 + int((x1 - x0) * 0.16)
    ix1 = x1 - int((x1 - x0) * 0.16)
    iy0 = int(h * 0.10)
    iy1 = int(h * 0.90)
    tile_src = a[iy0:iy1, ix0:ix1]
    print('europa tile src', tile_src.shape)
    # Build 4096x2048 by stacking 4 horizontally-offset strips with cosine crossfade (periodic in x)
    W, H = 4096, 2048
    tw, th = 1900, H
    ts = np.asarray(Image.fromarray(tile_src.astype(np.uint8)).resize((tw, th), Image.LANCZOS)).astype(np.float32)
    acc = np.zeros((H, W, 3), dtype=np.float32)
    wacc = np.zeros((1, W, 1), dtype=np.float32)
    # window: 1 in interior, smooth ramp at left/right edges (length 450)
    ramp = 450
    wx = np.ones((1, tw, 1), dtype=np.float32)
    ramp_v = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, ramp))).astype(np.float32)[None, :, None]
    wx[:, :ramp, :] = ramp_v
    wx[:, tw - ramp:, :] = ramp_v[:, ::-1, :]
    for k, ox in enumerate([0, 1050, 2150, 3200]):
        # roll tile slightly vertically per strip for variety (wrap safe)
        tile = np.roll(ts, (k * 510) % H, axis=0)
        xs = (np.arange(tw) + ox) % W
        # place via temporary full-width slice then add (handles wrap cleanly in two slices)
        if ox + tw <= W:
            acc[:, ox:ox + tw, :] += tile * wx
            wacc[:, ox:ox + tw, :] += wx
        else:
            first = W - ox
            acc[:, ox:, :] += tile[:, :first, :] * wx[:, :first, :]
            wacc[:, ox:, :] += wx[:, :first, :]
            acc[:, :tw - first, :] += tile[:, first:, :] * wx[:, first:, :]
            wacc[:, :tw - first, :] += wx[:, first:, :]
    out = acc / np.maximum(wacc, 1e-4)
    # color grade: natural Galileo ivory with reddish-brown lineae (lift luminance softly, tame red excess)
    r, g, b = out[..., 0], out[..., 1], out[..., 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    # make reddish lineae: where R-G positive keep warm brown, neutral areas become ivory grey
    redness = np.clip((r - g) / 45.0, -1, 1)
    ivory = np.array([206.0, 194.0, 178.0])
    brown = np.array([146.0, 102.0, 76.0])
    mix = np.clip((redness + 0.25) / 1.25, 0, 1) ** 0.85
    base = ivory[None, None, :] * (1 - mix[:, :, None]) + brown[None, None, :] * mix[:, :, None]
    detail = (lum - pil_blur(lum, 9.0)) * 1.15
    col = base + detail[:, :, None]
    # overall gentle albedo lift so it never clips white (mean ~176)
    col = tone_match(col, (178, 166, 152))
    col = make_seamless_x(col, 140)
    backup(os.path.join(MOONS, 'europa.jpg'))
    save_jpg(os.path.join(MOONS, 'europa.jpg'), col, 94)
    save_jpg(os.path.join(MOONS, 'europa_sphere.jpg'), render_globe(col, 1024, light_az=-0.55, light_el=0.35, boost=0.98), 92)
    return col


# ───────────────────────── 4. GANYMEDE ─────────────────────────
def build_ganymede():
    p = os.path.join(MOONS, 'ganymede.jpg')
    backup(p)
    bak_g = os.path.join(BAK, 'textures_moons_ganymede.jpg')
    a = np.asarray(Image.open(bak_g if os.path.exists(bak_g) else p).convert('RGB')).astype(np.float32)
    lum = a.mean(axis=2, keepdims=True)
    lo, hi = np.percentile(lum, 2), np.percentile(lum, 98)
    ln = np.clip((lum - lo) / (hi - lo), 0, 1)
    # target: darker ancient terrain ~78, brighter grooved terrain ~185, mean ~138
    newlum = 74.0 + ln ** 1.05 * 118.0
    # warm grey-brown tint
    ratio = newlum / np.maximum(lum, 1e-3)
    col = a * ratio
    col *= np.array([1.045, 1.0, 0.935])[None, None, :]
    # gentle sharpening
    col = np.clip(col + (col - pil_blur(col, 1.5)) * 0.35, 0, 255)
    save_jpg(p, col, 93)
    save_jpg(os.path.join(MOONS, 'ganymede_sphere.jpg'), render_globe(col, 1024, light_az=-0.55, light_el=0.35, boost=1.04), 92)
    return col


# ───────────────────────── 5. RHEA & ENCELADUS ─────────────────────────
def build_rhea_enceladus():
    p = os.path.join(MOONS, 'rhea.jpg')
    backup(p)
    r = Image.open(os.path.join(MOONS, 'rhea.png')).convert('RGB').resize((2048, 1024), Image.LANCZOS)
    a = np.asarray(r).astype(np.float32)
    # boost crater detail, tame albedo (mean ~148 instead of washed out 215)
    lum = a.mean(axis=2)
    lo, hi = np.percentile(lum, 1), np.percentile(lum, 99)
    ln = np.clip((lum - lo) / (hi - lo), 0, 1)
    nl = 96.0 + ln ** 0.9 * 96.0
    col = np.repeat(nl[:, :, None], 3, axis=2) * np.array([1.015, 1.0, 0.975])[None, None, :]
    col = np.clip(col + (col - pil_blur(col, 1.4)) * 0.4, 0, 255)
    save_jpg(p, col, 93)

    pe = os.path.join(MOONS, 'enceladus.jpg')
    backup(pe)
    e = np.asarray(Image.open(pe).convert('RGB')).astype(np.float32)
    # Enceladus geometric albedo ~1.38 -> displayed sRGB shouldn't clip flat; bring mean to ~200 and boost contrast
    el = e.mean(axis=2, keepdims=True)
    elo, ehi = np.percentile(el, 1), np.percentile(el, 99.5)
    enl = np.clip((el - elo) / max(1.0, ehi - elo), 0, 1)
    enl = 176.0 + enl * 72.0  # range 176..248, stripes clearly visible
    ratio = enl / np.maximum(el, 1.0)
    ec = np.clip(e * ratio * np.array([0.99, 1.0, 1.02])[None, None, :], 0, 255)
    save_jpg(pe, ec, 93)
    # Enceladus intro globe preview also unified
    save_jpg(os.path.join(MOONS, 'enceladus_sphere.jpg'), render_globe(ec, 1024, light_az=-0.6, light_el=0.3, boost=1.0), 92)
    return ec


# ───────────────────────── 6. Grey-hemisphere moons ─────────────────────────
def local_std(gray, r=6):
    m = pil_blur(gray, r)
    m2 = pil_blur(gray * gray, r)
    return np.sqrt(np.maximum(0.0, m2 - m * m))


def fill_grey_hemisphere(name, donor_extra=None):
    p = os.path.join(MOONS, '%s.jpg' % name)
    backup(p)
    bak_p = os.path.join(BAK, 'textures_moons_%s.jpg' % name)
    arr = np.asarray(Image.open(bak_p if os.path.exists(bak_p) else p).convert('RGB')).astype(np.float32)
    h, w, _ = arr.shape
    # real texture has horizontal neighbour differences ~0.9..2.0; flat fill has ~0.0..0.035
    dx = np.abs(np.diff(arr, axis=1)).mean(axis=2)
    # pad dx back to width w
    dx = np.concatenate([dx, dx[:, -1:]], axis=1)
    smooth_dx = pil_blur(dx, 4.0)
    flat = smooth_dx < 0.12
    # find rows where >85% is flat -> main un-imaged cap
    row_frac = flat.mean(axis=1)
    cap_rows = np.where(row_frac > 0.85)[0]
    if len(cap_rows) == 0:
        print(name, 'no flat cap found, skip')
        return None
    # contiguous main segment
    segs = np.split(cap_rows, np.where(np.diff(cap_rows) > 8)[0] + 1)
    seg = max(segs, key=len)
    y_a, y_b = int(seg[0]), int(seg[-1])
    ls = smooth_dx
    print('%s cap rows %d..%d of %d (flat mean %s)' % (name, y_a, y_b, h, arr[int((y_a + y_b) / 2)].mean(axis=0).round(1)))

    # Donor texture: real cratered terrain from this moon's textured half + rhea crater detail
    if y_b > h * 0.5:  # south cap (bottom)
        textured = arr[:max(32, y_a - 24)]
    else:              # north cap (top)
        textured = arr[min(h - 32, y_b + 24):]
    th = textured.shape[0]
    # tile donor randomly with flips/shifts & mirror blending into full HxW canvas
    rng = np.random.default_rng(abs(hash(name)) % 100000 + 7)
    canvas = np.zeros_like(arr)
    wsum = np.zeros((h, w, 1), dtype=np.float32)
    # target region expanded beyond cap into textured zone so overlap blends naturally
    if y_b > h * 0.5:
        ty0, ty1 = max(0, y_a - int(0.06 * h)), h
    else:
        ty0, ty1 = 0, min(h, y_b + int(0.06 * h))
    # patch size scaled to moon texture size
    pw, ph = int(w * 0.16), int(th * 0.55)
    ph = max(48, min(ph, th - 4))
    pw = max(64, min(pw, w // 2))
    # precompute windows
    yy = np.arange(ph, dtype=np.float32)[:, None]
    xx = np.arange(pw, dtype=np.float32)[None, :]
    win = (np.minimum(1, np.minimum(xx, pw - 1 - xx) / (pw * 0.28)) *
           np.minimum(1, np.minimum(yy, ph - 1 - yy) / (ph * 0.28)))[:, :, None]
    y = ty0
    while y < ty1:
        x = -pw // 2
        while x < w:
            ox = int(x + rng.uniform(-pw * 0.3, pw * 0.3))
            oy = int(y + rng.uniform(-ph * 0.2, ph * 0.2))
            oy = max(0, min(th - ph, oy))
            sx = int(rng.integers(0, max(1, w - pw)))
            patch = textured[oy:oy + ph, sx:sx + pw].copy()
            if patch.shape[0] != ph or patch.shape[1] != pw:
                x += pw // 2
                continue
            if rng.random() < 0.5:
                patch = patch[:, ::-1]
            if rng.random() < 0.3:
                patch = np.roll(patch, int(w * 0.5), axis=1)
            for dy in range(ph):
                cy = y + dy
                if cy < ty0 or cy >= ty1:
                    continue
                xs = (np.arange(pw) + ox) % w
                canvas[cy, xs] += patch[dy] * win[dy]
                wsum[cy, xs] += win[dy]
            x += int(pw * 0.55)
        y += int(ph * 0.5)
    # also add fine-scale crater speckle from rhea for small-scale sharpness
    rhea = np.asarray(Image.open(os.path.join(MOONS, 'rhea.png')).convert('RGB').resize((w, h), Image.LANCZOS)).astype(np.float32)
    rhea_hp = rhea - pil_blur(rhea, 3.0)
    tex = canvas / np.maximum(wsum, 1e-4) + rhea_hp * 0.55

    # match local albedo & colour to boundary rows of the original map (avoid flat constant!)
    # sample smooth row-mean colour from textured side near boundary
    boundary_y = y_a if y_b > h * 0.5 else y_b
    ref_lo = max(0, boundary_y - 60)
    ref_hi = min(h, boundary_y + 60)
    base_col = arr[ref_lo:ref_hi].mean(axis=(0, 1))  # constant fill colour
    # gradient colour from neighbouring textured rows (slight polar darkening / brightening)
    tref = textured[int(th * 0.75) if y_b > h * 0.5 else int(th * 0.2)].mean(axis=0)
    # build per-row target mean smoothly varying from neighbour tone to slightly adjusted polar tone
    polar_tint = np.array([0.98, 0.985, 1.0]) if y_b > h * 0.5 else np.array([0.98, 0.98, 0.99])
    polar_col = base_col * 0.96 * polar_tint
    for yy_i in range(h):
        if y_b > h * 0.5:
            t = np.clip((yy_i - y_a) / max(1, (y_b - y_a)), 0, 1)
            t = t * t * (3 - 2 * t)
        else:
            t = np.clip((y_b - yy_i) / max(1, (y_b - y_a)), 0, 1)
            t = t * t * (3 - 2 * t)
        mcol = tref * (1 - 0.35 * t) + polar_col * (0.35 + 0.65 * t)
        cur = tex[yy_i].mean(axis=0, keepdims=True)
        tex[yy_i] = tex[yy_i] - cur + mcol[None]
    # blend only inside cap with feathered alpha derived from distance into cap
    alpha = np.zeros((h, w, 1), dtype=np.float32)
    feather = max(30, int(h * 0.045))
    if y_b > h * 0.5:
        ys = np.arange(h, dtype=np.float32)[:, None, None]
        a_row = np.clip((ys - (y_a - feather)) / (2 * feather), 0, 1)
    else:
        ys = np.arange(h, dtype=np.float32)[:, None, None]
        a_row = np.clip(((y_b + feather) - ys) / (2 * feather), 0, 1)
    # where original is real texture (dx high), keep original even inside alpha zone
    real_tex = np.clip((ls - 0.14) / 0.35, 0, 1)[:, :, None]
    alpha = a_row * (1.0 - real_tex)
    out = arr * (1 - alpha) + tex * alpha
    # blend original boundary noise floor in seam
    out = make_seamless_x(out, 80)
    save_jpg(p, out, 92)
    return out


# ───────────────────────── 7. PLUTO ─────────────────────────
def build_pluto():
    src = Image.open(os.path.join(ROOT, 'assets_dl', 'PIA11707_orig.jpg')).convert('RGB')
    W, H = 4096, 2048
    a = np.asarray(src.resize((W, H), Image.LANCZOS)).astype(np.float32)
    # detect bottom black cap rows (mean < 12)
    rowm = a.mean(axis=(1, 2))
    black_rows = np.where(rowm < 10)[0]
    if len(black_rows):
        b0 = int(black_rows[0])
        # fill from smooth continuation of rows above b0 + soft noise from mid-latitude ice plains
        rng = np.random.default_rng(11)
        plains_tex = a[int(H * 0.18):int(H * 0.28)].copy()  # northern icy plains texture
        ph = plains_tex.shape[0]
        fill = np.zeros_like(a)
        # latitude colour from last 30 valid rows averaged per column (then smoothed horizontally)
        edge_band = a[max(0, b0 - 40):b0].mean(axis=0)  # (W,3)
        # large smooth variation along longitude
        edge_sm = pil_blur(edge_band[None], 18)[0]
        for y in range(b0, H):
            t = (y - b0) / max(1, H - b0)
            ref = plains_tex[int((t * (ph - 1)) * 0.7)][None].astype(np.float32) if False else np.roll(plains_tex[int(t * (ph - 1))], int(t * 900), axis=0)
            # combine edge colour with texture detail deviation from plains mean
            dev = ref - ref.mean(axis=0, keepdims=True)
            # polar latitude darkening slight
            polar_base = edge_sm[None] * (1 - 0.06 * t)
            row = polar_base + dev * 0.55
            # blend first 25 rows smoothly from original last row
            if t < 0.03:
                k = t / 0.03
                orig_row = a[b0 - 1]
                row = orig_row[None] * (1 - k) + row * k
            fill[y] = row
        # blend seam band [b0-30, b0) softly into textured extension
        alpha = np.zeros((H, 1), dtype=np.float32)
        alpha[b0:] = 1.0
        alpha[max(0, b0 - 40):b0] = np.linspace(0, 1, min(40, b0))[:, None]
        # where original row is black even above b0 (tongues of black cap reaching higher!), detect black pixels directly
        black_px = (a.max(axis=2) < 14).astype(np.float32)
        black_soft = pil_blur(black_px, 3.0)[:, :, None]
        alpha = np.maximum(alpha[:, :, None], black_soft)
        tex_full = np.zeros_like(a)
        for y in range(H):
            ref = plains_tex[y % ph]
            shift = int(y * 7.3) % W
            ref = np.roll(ref, shift, axis=0)
            tcol = edge_sm[None]
            row = tcol + (ref - ref.mean(axis=0, keepdims=True)) * 0.5
            tex_full[y] = row
        a = a * (1 - alpha) + tex_full * alpha
        rem = a.max(axis=2) < 12
        if rem.any():
            srcm = black_px > 0.5
            med = np.median(tex_full[srcm], axis=0) if srcm.any() else np.array([160, 140, 125])
            a[rem] = med

    # high-frequency detail equalisation: boost blurry areas using real cratered terrain detail patches
    lum = a.mean(axis=2)
    hf = a - pil_blur(a, 10.0)  # real high-frequency layer
    local_hf = pil_blur(np.abs(hf).mean(axis=2), 18.0)
    # sharpness reference from crisp band
    hi_ref = np.percentile(local_hf[local_hf > 2.0], 75)
    deficit = np.clip((hi_ref * 0.72 - local_hf) / (hi_ref * 0.72), 0, 1)
    # suppress extreme poles slightly (avoid noisy pole rings), still add detail
    print('pluto deficit fraction >0.2:', float((deficit > 0.2).mean()))

    # donor real high-frequency detail from crisp encounter regions (Cthulhu & mountains east of heart)
    donors = []
    for (x0, x1) in [(int(W * 0.14), int(W * 0.34)), (int(W * 0.46), int(W * 0.62)), (int(W * 0.72), int(W * 0.86))]:
        d = a[int(H * 0.30):int(H * 0.62), x0:x1]
        dhp = d - pil_blur(d, 8.0)
        donors.append(dhp)
    # tile donor high-freq into a full-size detail field with random offsets & flips
    rng = np.random.default_rng(42)
    det_field = np.zeros_like(a)
    wsum = np.zeros((H, W, 1), dtype=np.float32)
    pw, ph = 420, 260
    fixed_donors = []
    for d in donors:
        hh, ww = d.shape[:2]
        ys = np.linspace(0, hh - 1, ph).astype(np.int32)
        xs = np.linspace(0, ww - 1, pw).astype(np.int32)
        fixed_donors.append(d[ys[:, None], xs[None, :]])
    donors = fixed_donors
    yy = np.arange(ph, dtype=np.float32)[:, None]
    xx = np.arange(pw, dtype=np.float32)[None, :]
    win = (np.minimum(1, np.minimum(xx, pw - 1 - xx) / 110.0) * np.minimum(1, np.minimum(yy, ph - 1 - yy) / 70.0))[:, :, None]
    for ty in range(0, H, int(ph * 0.6)):
        for tx in range(-pw // 2, W, int(pw * 0.62)):
            d = donors[int(rng.integers(0, len(donors)))].copy()
            if rng.random() < 0.5:
                d = d[::-1]
            xs = (np.arange(pw) + tx) % W
            y0 = max(0, ty)
            y1 = min(H, ty + ph)
            if y1 > y0:
                sy0, sy1 = y0 - ty, y1 - ty
                det_field[y0:y1, xs] += d[sy0:sy1] * win[sy0:sy1]
                wsum[y0:y1, xs] += win[sy0:sy1]
    det_field /= np.maximum(wsum, 1e-4)
    # match detail amplitude to local luminance contrast
    out = a + det_field * (deficit[:, :, None] * 1.9) + hf * 0.35
    # also gentle micro-grain so surface never looks plastic-smooth at close zoom
    micro = rng.normal(0, 1.0, (H, W, 1)).astype(np.float32)
    out += micro * (0.8 + 2.4 * deficit[:, :, None])
    out = np.clip(out, 0, 255)
    out = make_seamless_x(out, 100)
    backup(os.path.join(TEX, 'pluto_nh_4k.jpg'))
    save_jpg(os.path.join(TEX, 'pluto_nh_4k.jpg'), out, 95)
    save_jpg(os.path.join(MOONS, 'pluto_sphere.jpg'), render_globe(out, 1024, light_az=-0.45, light_el=0.35, limb=0.15, boost=1.0), 92)
    return out


# ───────────────────────── 8. Real photo crops for info pages ─────────────────────────
def trim_black(img, thresh=16, pad=8):
    a = np.asarray(img.convert('RGB')).astype(np.int32)
    m = a.max(axis=2) > thresh
    rows = np.where(m.any(axis=1))[0]
    cols = np.where(m.any(axis=0))[0]
    if len(rows) == 0 or len(cols) == 0:
        return img
    y0, y1 = max(0, int(rows[0]) - pad), min(img.height, int(rows[-1]) + pad)
    x0, x1 = max(0, int(cols[0]) - pad), min(img.width, int(cols[-1]) + pad)
    return img.crop((x0, y0, x1, y1))


def build_photos():
    # Phobos: PIA01333 685x1080 Stickney close-up (vertical), trim dark background border slightly
    p = trim_black(Image.open(os.path.join(NASA2, 'phobos_real.jpg')), 12, 6)
    p.save(os.path.join(MOONS, 'phobos_photo.jpg'), quality=93)
    # Deimos: PIA11826 has two views side by side; crop left one cleanly
    im = Image.open(os.path.join(NASA2, 'deimos_real.jpg'))
    w, h = im.size
    d = trim_black(im.crop((0, 0, int(w * 0.47), h)), 16, 6)
    d.save(os.path.join(MOONS, 'deimos_photo.jpg'), quality=93)
    # Amalthea: PIA07248 left colour irregular moon
    im = Image.open(os.path.join(NASA2, 'amalthea_real.jpg'))
    w, h = im.size
    # leftmost colour moon occupies x 0..~0.34 (exclude white border lines)
    am = im.crop((int(w * 0.01), int(h * 0.04), int(w * 0.33), int(h * 0.93))).convert('RGB')
    # Amalthea background is white (Voyager/Galileo print background?) - check and make space-dark background if white
    aa = np.asarray(am).astype(np.float32)
    print('amalthea crop corner pixel', aa[5, 5])
    am.save(os.path.join(MOONS, 'amalthea_photo.jpg'), quality=93)
    # Titania: PIA01979 full-disk (has black rectangle bars on left/right)
    im = Image.open(os.path.join(NASA2, 'titania_real.jpg'))
    w, h = im.size
    # crop central clean column band that covers full moon without black sidebar bars
    t = im.crop((int(w * 0.34), 0, int(w * 0.97), h)).convert('RGB')
    t.save(os.path.join(MOONS, 'titania_photo.jpg'), quality=93)
    # Oberon: PIA00034
    im = trim_black(Image.open(os.path.join(NASA2, 'oberon_real.jpg')), 18, 8)
    im.save(os.path.join(MOONS, 'oberon_photo.jpg'), quality=93)


if __name__ == '__main__':
    build_io()
    build_titan()
    build_europa()
    build_ganymede()
    build_rhea_enceladus()
    results = {}
    for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']:
        r = fill_grey_hemisphere(n)
        if r is not None:
            results[n] = r
    ariel_tex = results['ariel'] if 'ariel' in results else np.asarray(Image.open(os.path.join(MOONS, 'ariel.jpg')).convert('RGB')).astype(np.float32)
    save_jpg(os.path.join(MOONS, 'ariel_sphere.jpg'), render_globe(ariel_tex, 1024, boost=1.1), 92)
    build_pluto()
    build_photos()
    # build verification sheet
    thumbs = [
        ('io.jpg', os.path.join(MOONS, 'io.jpg')), ('io_sphere.jpg', os.path.join(MOONS, 'io_sphere.jpg')),
        ('europa.jpg', os.path.join(MOONS, 'europa.jpg')), ('europa_sphere.jpg', os.path.join(MOONS, 'europa_sphere.jpg')),
        ('ganymede.jpg', os.path.join(MOONS, 'ganymede.jpg')), ('ganymede_sphere.jpg', os.path.join(MOONS, 'ganymede_sphere.jpg')),
        ('titan.jpg', os.path.join(MOONS, 'titan.jpg')), ('titan_sphere.jpg', os.path.join(MOONS, 'titan_sphere.jpg')),
        ('rhea.jpg', os.path.join(MOONS, 'rhea.jpg')), ('enceladus.jpg', os.path.join(MOONS, 'enceladus.jpg')),
        ('pluto_nh_4k.jpg', os.path.join(TEX, 'pluto_nh_4k.jpg')), ('pluto_sphere.jpg', os.path.join(MOONS, 'pluto_sphere.jpg')),
    ] + [(n + '.jpg', os.path.join(MOONS, n + '.jpg')) for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']] \
      + [(n, os.path.join(MOONS, n + '.jpg')) for n in ['phobos_photo', 'deimos_photo', 'amalthea_photo', 'titania_photo', 'oberon_photo']]
    W, H = 480, 260
    cols = 4
    rows = (len(thumbs) + cols - 1) // cols
    sheet = Image.new('RGB', (W * cols, (H + 24) * rows), (28, 28, 32))
    dr = ImageDraw.Draw(sheet)
    for i, (label, path) in enumerate(thumbs):
        im = Image.open(path).convert('RGB')
        im.thumbnail((W - 8, H - 8))
        x = (i % cols) * W
        y = (i // cols) * (H + 24)
        sheet.paste(im, (x + 4, y + 22))
        dr.text((x + 6, y + 4), label, fill=(255, 230, 90))
    sheet.save(os.path.join(ROOT, 'assets_dl', 'round5_tex_sheet.jpg'), quality=88)
    print('DONE')
