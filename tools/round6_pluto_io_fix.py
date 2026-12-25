# -*- coding: utf-8 -*-
"""Round 6 texture fixes.

1) Pluto: rebuild south cap from NASA PIA11707 original with a wide smooth
   latitudinal blend that preserves real longitude colour (dark Cthulhu on the
   left, pale highlands on the right) instead of a hard polygon seam, fill every
   unimaged black/grey wedge, and fade the normal map to flat where the albedo
   is synthesized.
2) Io: remove the black graticule (thin dark neutral lines) and black annotation
   polygon artefacts from the Galileo mosaic via morphological black-hat +
   multi-scale diffusion inpainting, then re-render the intro sphere image.
"""
import os
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOONS = os.path.join(ROOT, 'textures', 'moons')
BAK = os.path.join(ROOT, 'assets_dl', 'tex_backup2')
RES = Image.Resampling if hasattr(Image, 'Resampling') else Image


def blur(a, r):
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(0.5, r)))
    return np.asarray(im).astype(np.float32)


def boxcol(a, r):
    """Horizontal box filter via cumsum (periodic wrap)."""
    pad = np.concatenate([a[:, -r:], a, a[:, :r]], axis=1)
    csum = np.concatenate([np.zeros((a.shape[0], 1), np.float32), np.cumsum(pad, axis=1)], axis=1)
    return ((csum[:, 2 * r:2 * r + a.shape[1]] - csum[:, :a.shape[1]]) / (2 * r)).astype(np.float32)


def save_jpg(path, arr, q=93):
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    Image.fromarray(arr).save(path, quality=q, subsampling=0)
    print('WROTE', os.path.relpath(path, ROOT), arr.shape)


def wrap_blend(out, b=100):
    t = np.linspace(0, 1, b, dtype=np.float32)[None, :, None]
    out[:, -b:] = out[:, -b:] * (1 - t) + out[:, :b] * t
    return out


def synth_2d(src_zone, out_h, out_w, seed=0, tile_frac=0.06):
    """Overlap-add 2D crater patches sampled from a real terrain zone."""
    rng = np.random.default_rng(seed)
    sh, sw, _ = src_zone.shape
    pw = max(64, min(sw - 4, int(out_w * tile_frac)))
    ph = max(48, min(sh, int(pw * (sh / max(1, sw)) * 1.6)))
    ph = min(ph, sh)
    spad = np.pad(src_zone, ((0, ph), (pw, pw), (0, 0)), mode='reflect')
    srcs = [spad, spad[:, ::-1], spad[::-1, :], spad[::-1, ::-1]]
    wy = np.hanning(ph).astype(np.float32)[:, None]
    wx = np.hanning(pw).astype(np.float32)[None, :]
    win = (0.18 + 0.82 * (wy * wx))[:, :, None]
    acc = np.zeros((out_h, out_w, 3), dtype=np.float32)
    wsum = np.zeros((out_h, out_w, 1), dtype=np.float32)
    step_x = max(16, int(pw * 0.48))
    step_y = max(16, int(ph * 0.48))
    for gy in range(0, out_h, step_y):
        for gx in range(0, out_w, step_x):
            oy = int(gy + rng.uniform(-step_y * 0.28, step_y * 0.28))
            ox = int(gx + rng.uniform(-step_x * 0.28, step_x * 0.28))
            oy_c = max(0, min(out_h - ph, oy)) if out_h >= ph else 0
            x_idx = (np.arange(pw) + ox) % out_w
            s = srcs[int(rng.integers(0, 4))]
            sy0 = int(rng.integers(0, sh))
            sx0 = int(rng.integers(pw, pw + max(1, sw - pw)))
            patch = s[sy0:sy0 + ph, sx0:sx0 + pw]
            ya, yb = max(0, oy_c), min(out_h, oy_c + ph)
            if yb <= ya:
                continue
            sa, sb = ya - oy_c, yb - oy_c
            acc[ya:yb, x_idx] += patch[sa:sb] * win[sa:sb]
            wsum[ya:yb, x_idx] += win[sa:sb]
    return np.clip(acc / np.maximum(wsum, 1e-4), 0, 255)


def render_globe(map_arr, size=1024, light_az=-0.55, light_el=0.35, limb=0.16, bg=(8, 10, 18), boost=1.0):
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


def fix_pluto():
    orig = Image.open(os.path.join(ROOT, 'assets_dl', 'PIA11707_orig.jpg')).convert('RGB')
    W, H = 4096, 2048
    a = np.asarray(orig.resize((W, H), RES.LANCZOS)).astype(np.float32)

    # 1) Smooth southern boundary of the unimaged black region.
    dark = (a.max(axis=2) < 22).astype(np.float32)
    darkbl = blur(dark * 255.0, 140.0) / 255.0       # wide soft coverage of unimaged black region
    y_grid = np.arange(H, dtype=np.float32)[:, None]
    # For each column, find 50% crossing of the blurred dark mask in lower half.
    y0 = np.full(W, H * 0.655, dtype=np.float32)
    for x in range(W):
        col = darkbl[int(H * 0.45):, x]
        idx = np.where(col > 0.45)[0]
        if len(idx):
            y0[x] = int(H * 0.45) + float(idx[0])
    y0 = boxcol(y0[None, :], 65)[0]                   # horizontal smoothing, periodic
    y0 = boxcol(boxcol(y0[None, :], 24)[0][None, :], 12)[0]

    # 2) Synthesize southern terrain from real pale northern cratered plains.
    donor = a[int(H * 0.10):int(H * 0.25)]
    synth = synth_2d(donor, H, W, seed=31415, tile_frac=0.065)
    s_low = blur(synth, 45.0)
    s_hp = synth - s_low
    s_mid = (s_low - blur(s_low, 130.0)) * 0.35

    # 3) Per-column real colour just above the boundary (dark Cthulhu / pale east).
    #    Sample a band 110..30 px above y0, then smooth heavily in longitude so
    #    no crater-scale colour banding is copied into the south.
    ref = np.zeros((W, 3), dtype=np.float32)
    for x in range(W):
        ya = max(0, int(y0[x]) - 270)
        yb = max(ya + 1, int(y0[x]) - 110)
        ref[x] = a[ya:yb, x].mean(axis=0)
    ref = boxcol(ref.T, 90).T
    ref = np.stack([boxcol(ref.T[c:c + 1, :], 28)[0] for c in range(3)], axis=1)
    # Mix local longitude colour with pale nitrogen-ice tan so the south plains
    # stay bright & icy while preserving Cthulhu-vs-highlands hue variation.
    t_pole = np.clip((y_grid - y0[None, :]) / max(1.0, H - np.median(y0)), 0, 1)
    pale = np.array([198.0, 180.0, 164.0], dtype=np.float32)[None, None, :]
    local = 0.45 * ref[None, :, :] + 0.55 * pale
    base_col = local * (1.0 - 0.04 * t_pole[:, :, None])
    synth_col = base_col + s_hp * 1.65 + s_mid

    # 4) Wide smoothstep alpha (+ strong dark coverage): NO hard alpha jump on dark pixels.
    band = 250.0
    alpha = np.clip((y_grid - (y0[None, :] - band)) / (2 * band), 0, 1)
    alpha = alpha * alpha * (3 - 2 * alpha)
    alpha = np.maximum(alpha, np.clip((darkbl - 0.06) / 0.80, 0, 1))
    alpha = np.maximum(alpha, np.clip((y_grid - (y0[None, :] + 60)) / 80.0, 0, 1))
    # Erase any residual near-black original boundary pixel smoothly by its own luminance
    alpha = np.maximum(alpha, np.clip((62.0 - a.max(axis=2)) / 34.0, 0, 1))
    alpha = np.clip(alpha, 0, 1)[:, :, None]
    out = a * (1 - alpha) + synth_col * alpha
    out = wrap_blend(np.clip(out, 0, 255))
    save_jpg(os.path.join(ROOT, 'textures', 'pluto_nh_4k.jpg'), out, 95)
    save_jpg(os.path.join(MOONS, 'pluto_sphere.jpg'), render_globe(out, 1024, light_az=-0.45, light_el=0.35, limb=0.12), 92)

    # 5) Fade normal map to flat where albedo is synthesized (avoid mismatched bump wedge).
    npath = os.path.join(ROOT, 'textures', 'pluto_normal_4k.png')
    nbak = os.path.join(BAK, 'pluto_normal_4k_orig.png')
    if not os.path.exists(nbak):
        Image.open(npath).save(nbak)
    n = np.asarray(Image.open(nbak).convert('RGB')).astype(np.float32)
    flat = np.array([128.0, 128.0, 255.0], dtype=np.float32)[None, None, :]
    na = np.clip((y_grid - (y0[None, :] - 60)) / 240.0, 0, 1)
    na = na * na * (3 - 2 * na)
    na = np.maximum(na, np.clip((darkbl - 0.25) * 1.6, 0, 1))[:, :, None]
    nout = wrap_blend(np.clip(n * (1 - na) + flat * na, 0, 255), 60)
    Image.fromarray(nout.astype(np.uint8)).save(npath)
    print('WROTE textures/pluto_normal_4k.png (flat south fade)')
    print('pluto boundary y0 median', round(float(np.median(y0)), 1),
          'dark pixels left', int((out.max(axis=2) < 16).sum()))


def diffuse_inpaint(arr, mask, radii=(2, 4, 8, 16, 32, 64), iters=10):
    """Pure numpy/PIL multi-scale normalized-convolution inpainting."""
    known3 = (1.0 - mask.astype(np.float32))[:, :, None]
    known2 = known3[:, :, 0]
    val = arr * known3
    for r in radii:
        kr = known2
        vr = val
        for _ in range(iters):
            kn = blur(kr * 255.0, r) / 255.0
            vn = blur(vr, r)
            filled = vn / np.maximum(kn[:, :, None], 1e-4)
            # keep original known pixels exact; fill masked from diffusion
            vr = arr * known3 + (1.0 - known3) * filled
            kr = np.maximum(known2, 1.0 - np.exp(-kn * 6.0))
        val = vr
    return np.clip(arr * known3 + (1.0 - known3) * val, 0, 255)


def fix_io():
    path = os.path.join(MOONS, 'io.jpg')
    bak = os.path.join(BAK, 'io_orig_grid.jpg')
    if not os.path.exists(bak):
        Image.open(path).save(bak)
    a = np.asarray(Image.open(bak).convert('RGB')).astype(np.float32)
    H, W, _ = a.shape
    mx = a.max(axis=2)
    lum = a.mean(axis=2)

    def shift(img, dy, dx):
        return np.roll(np.roll(img, dy, axis=0), dx, axis=1)

    # Oriented black-hat: graticule lines are ~2px dark lines that multiply the
    # underlying orange surface (so they keep high saturation); detect them by
    # thinness + directional coherence instead of by colour.
    def oriented_resp(slope, k=4.5, L=9):
        nrm = np.sqrt(1 + slope * slope)
        nx, ny = k / nrm, -slope * k / nrm
        r = np.clip((shift(lum, -int(round(ny)), -int(round(nx)))
                     + shift(lum, int(round(ny)), int(round(nx)))) * 0.5 - lum, 0, 255)
        acc = np.zeros_like(r)
        for t in range(-L, L + 1):
            acc += shift(r, t, int(round(t * slope)))
        return acc / (2 * L + 1)

    # Horizontal parallels
    k = 5
    hr = np.clip((shift(lum, -k, 0) + shift(lum, k, 0)) * 0.5 - lum, 0, 255)
    acc = np.zeros_like(hr)
    for t in range(-12, 13, 2):
        acc += shift(hr, 0, t)
    resp = acc / 13.0
    for s in (-2.2, -1.5, -1.0, -0.65, -0.35, 0.0, 0.35, 0.65, 1.0, 1.5, 2.2):
        resp = np.maximum(resp, oriented_resp(s))

    gridmask = (resp > 18) & (lum < 205)
    # Pure-black annotation polygons / bars
    blobmask = (mx < 55) & (lum < 48)
    mask = (gridmask | blobmask).astype(np.float32)

    # Dilate mask by 2px so anti-aliased grid fringes are included
    m8 = Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))
    mask = (np.asarray(m8).astype(np.float32) / 255.0)
    print('io mask pixels', int((mask > 0.5).sum()), 'of', H * W)

    out = diffuse_inpaint(a, mask, radii=(1.5, 3, 6, 12, 22), iters=8)
    save_jpg(path, out, 93)
    save_jpg(os.path.join(MOONS, 'io_sphere.jpg'), render_globe(out, 1024, boost=1.06), 92)

    # side-by-side proof sheet
    sheet = Image.new('RGB', (1024, 512), (20, 20, 24))
    for i, (lab, arr) in enumerate([('BEFORE', a), ('AFTER', out)]):
        im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).resize((500, 250), RES.LANCZOS)
        sheet.paste(im, (i * 512 + 6, 34))
        ImageDraw.Draw(sheet).text((i * 512 + 8, 8), lab, fill=(255, 220, 90))
    sheet.save(os.path.join(ROOT, 'assets_dl', 'round6_io_fix.jpg'), quality=90)


def polish_triton():
    """Raise crater detail / contrast in Triton's synthesized south hemisphere."""
    path = os.path.join(MOONS, 'triton.jpg')
    bak = os.path.join(BAK, 'triton_orig_voyager2.jpg')
    if not os.path.exists(bak):
        Image.open(path).save(bak)
    a = np.asarray(Image.open(bak).convert('RGB')).astype(np.float32)
    H, W, _ = a.shape
    donor = a[int(H * 0.14):int(H * 0.44)]
    synth = synth_2d(donor, H, W, seed=271828, tile_frac=0.055)
    s_low = blur(synth, 36.0)
    s_hp = synth - s_low
    s_mid = (s_low - blur(s_low, 110.0)) * 0.45
    ref = a[int(H * 0.20):int(H * 0.44)]
    ref_mean = ref.mean(axis=(0, 1))
    # Contrast-match high-frequency crater detail to the real northern terrain
    ref_hp = ref - blur(ref, 36.0)
    gain = float(np.clip(ref_hp.std() / max(1.0, s_hp.std()), 0.7, 1.8))
    synth_col = ref_mean[None, None, :] + s_hp * gain + s_mid
    ys = np.arange(H, dtype=np.float32)[:, None]
    alpha = np.clip((ys - H * 0.51) / (H * 0.24), 0, 1)
    alpha = alpha * alpha * (3 - 2 * alpha)
    out = a * (1 - alpha[:, :, None]) + synth_col * alpha[:, :, None]
    out = wrap_blend(np.clip(out, 0, 255), 90)
    save_jpg(path, out, 93)
    print('triton south gain', round(gain, 2))


if __name__ == '__main__':
    fix_pluto()
    fix_io()
    polish_triton()
