"""Procedural PBR GLB toolkit (numpy + PIL only):
- Generates tileable PBR textures (baseColor + normal maps) for spacecraft materials
- Geometry primitives merged per material into a compact GLB (few draw calls)
- Coordinate convention: X right, Y up, Z front (toward viewer); units ~ meters
"""
import io
import json
import math
import os
import struct
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

# ----------------------------------------------------------------------------
# Texture generation
# ----------------------------------------------------------------------------
_TEX_CACHE = {}


def _fft_noise(n, beta=2.2, seed=0, stretch=1.0):
    rng = np.random.RandomState(seed)
    w = rng.randn(n, n).astype(np.float32)
    fy = np.fft.fftfreq(n)[:, None].astype(np.float32)
    fx = np.fft.rfftfreq(n)[None, :].astype(np.float32) * stretch
    r = np.sqrt(fx * fx + fy * fy)
    r[0, 0] = 1.0 / n
    H = np.power(r, -beta * 0.5)
    H[0, 0] = 0
    out = np.fft.irfft2(np.fft.rfft2(w) * H, s=(n, n)).astype(np.float32)
    out -= out.mean()
    out /= out.std() + 1e-6
    return out


def height_to_normal(h, strength=2.0):
    """h: float32 HxW in [0,1]; periodic Sobel gradient -> RGB uint8 normal map (OpenGL +Y)."""
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5
    nx = -dx * strength
    ny = dy * strength
    nz = np.ones_like(h)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([(nx / l * 0.5 + 0.5), (ny / l * 0.5 + 0.5), (nz / l * 0.5 + 0.5)], axis=-1)
    return (np.clip(rgb, 0, 1) * 255).astype(np.uint8)


def _to_jpeg(arr, quality=88):
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format='JPEG', quality=quality, subsampling=0)
    return buf.getvalue()


def _to_png(arr):
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format='PNG')
    return buf.getvalue()


def _gen_pv_cells(n=1024):
    """8x8 photovoltaic cell tile: deep blue-black GaAs/Si cells, silver busbars & fingers."""
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    cells = 8
    cw = n / cells
    gx = (xx % cw) / cw
    gy = (yy % cw) / cw
    # gap between cells (dark)
    gap = 0.055
    in_cell = (gx > gap) & (gx < 1 - gap) & (gy > gap) & (gy < 1 - gap)
    # cell base deep blue with slight diagonal sheen & per-cell tint variation
    cell_ix = (xx // cw).astype(np.int32)
    cell_iy = (yy // cw).astype(np.int32)
    rng = np.random.RandomState(7)
    tint = rng.rand(cells, cells).astype(np.float32)[cell_iy, cell_ix]
    sheen = 0.5 + 0.5 * np.sin((xx + yy) / n * 2 * np.pi * 1.0)
    r = 0.045 + 0.035 * tint + 0.03 * sheen
    g = 0.075 + 0.055 * tint + 0.05 * sheen
    b = 0.20 + 0.14 * tint + 0.12 * sheen
    # fine silver fingers along y (thin vertical lines)
    finger = ((xx % (cw / 16.0)) < 1.0) & in_cell
    # busbars: 2 thick horizontal silver bars per cell
    bus = in_cell & (((gy > 0.30) & (gy < 0.335)) | ((gy > 0.67) & (gy < 0.705)))
    silver = finger | bus
    r = np.where(in_cell, r, 0.022)
    g = np.where(in_cell, g, 0.024)
    b = np.where(in_cell, b, 0.032)
    r = np.where(silver, 0.52, r)
    g = np.where(silver, 0.56, g)
    b = np.where(silver, 0.64, b)
    # cell edge bevel highlight
    edge = in_cell & ((gx < gap + 0.018) | (gx > 1 - gap - 0.018) | (gy < gap + 0.018) | (gy > 1 - gap - 0.018))
    r = np.where(edge, r + 0.08, r)
    g = np.where(edge, g + 0.09, g)
    b = np.where(edge, b + 0.10, b)
    rgb = (np.clip(np.stack([r, g, b], axis=-1), 0, 1) * 255).astype(np.uint8)
    return rgb, _to_jpeg(rgb, 90)


def _gen_pv_back(n=512):
    """Solar panel backside: amber Kapton with dark grid ribs."""
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    nz = _fft_noise(n, beta=2.4, seed=3)
    grid = ((xx * 8) % 1 < 0.06) | ((yy * 8) % 1 < 0.06)
    base = np.array([0.62, 0.36, 0.08], dtype=np.float32)
    rgb = base[None, None, :] * (0.82 + 0.12 * nz[:, :, None])
    rgb = np.where(grid[:, :, None], rgb * 0.35, rgb)
    rgb = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    return rgb, _to_jpeg(rgb, 88)


def _gen_mli(kind='gold', n=1024):
    """Crinkled multi-layer insulation foil (gold / silver) with normal map."""
    h = (_fft_noise(n, beta=1.5, seed=11) * 0.55 + _fft_noise(n, beta=2.3, seed=19) * 0.75
         + _fft_noise(n, beta=1.2, seed=27) * 0.22)
    # crinkle ridges: sharpened abs -> folds
    h = np.tanh(h * 0.8) + 0.25 * np.abs(_fft_noise(n, beta=1.9, seed=31))
    h = (h - h.min()) / (h.max() - h.min() + 1e-6)
    nrm = height_to_normal(h, strength=5.5)
    shade = 0.72 + 0.46 * h
    # broad subtle warm/cool gradient
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    grad = 0.92 + 0.12 * np.sin(xx * 2 * np.pi + yy * np.pi)
    if kind == 'gold':
        base = np.array([0.92, 0.62, 0.16], dtype=np.float32)
        rgb = base[None, None, :] * (shade * grad)[:, :, None]
        rgb[:, :, 2] *= 0.85
    elif kind == 'copper':
        base = np.array([0.82, 0.46, 0.20], dtype=np.float32)
        rgb = base[None, None, :] * (shade * grad)[:, :, None]
    else:  # silver
        base = np.array([0.78, 0.80, 0.83], dtype=np.float32)
        rgb = base[None, None, :] * (shade * grad)[:, :, None]
    rgb = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    return rgb, _to_jpeg(rgb, 90), nrm, _to_jpeg(nrm, 90)


def _gen_white_mli(n=1024):
    """Off-white thermal blanket with quilted stitching & soft creases."""
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    h = _fft_noise(n, beta=2.2, seed=41) * 0.45 + _fft_noise(n, beta=1.8, seed=43) * 0.25
    # quilt stitch grid
    st = np.exp(-((((xx * 6) % 1) - 0.5) * 18) ** 2) + np.exp(-((((yy * 6) % 1) - 0.5) * 18) ** 2)
    h = h - 0.5 * np.clip(st, 0, 1)
    h = (h - h.min()) / (h.max() - h.min() + 1e-6)
    nrm = height_to_normal(h, strength=2.6)
    shade = 0.86 + 0.16 * h
    base = np.array([0.88, 0.88, 0.86], dtype=np.float32)
    rgb = base[None, None, :] * shade[:, :, None]
    # faint stitch shadow lines
    rgb = rgb * (1.0 - 0.10 * np.clip(st, 0, 1))[:, :, None]
    rgb = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    return rgb, _to_jpeg(rgb, 90), nrm, _to_jpeg(nrm, 88)


def _gen_bus_metal(n=1024):
    """Brushed aluminum / painted spacecraft bus panel with seams, rivets & access hatches."""
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    h = np.zeros((n, n), dtype=np.float32)
    # subtle brushed streaks
    streak = _fft_noise(n, beta=1.6, seed=51, stretch=0.08) * 0.08
    # panel seams grid
    seams = np.zeros((n, n), dtype=np.float32)
    for g in (0.25, 0.5, 0.75):
        seams += np.exp(-((xx / n - g) * n / 2.2) ** 2)
        seams += np.exp(-((yy / n - g) * n / 2.2) ** 2)
    seams = np.clip(seams, 0, 1)
    # rivets along seams
    riv = np.zeros((n, n), dtype=np.float32)
    rng = np.random.RandomState(53)
    for _ in range(160):
        cx, cy = rng.rand() * n, rng.rand() * n
        d2 = (xx - cx) ** 2 + (yy - cy) ** 2
        riv += np.exp(-d2 / 9.0)
    riv = np.clip(riv, 0, 1)
    h = 0.5 + streak - 0.35 * seams + 0.25 * riv
    nrm = height_to_normal(h, strength=3.2)
    base = np.array([0.62, 0.64, 0.66], dtype=np.float32)
    shade = 0.90 + 0.12 * _fft_noise(n, beta=2.6, seed=57) + streak
    rgb = base[None, None, :] * shade[:, :, None]
    rgb *= (1.0 - 0.42 * seams)[:, :, None]
    rgb *= (1.0 + 0.18 * riv)[:, :, None]
    rgb = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    return rgb, _to_jpeg(rgb, 90), nrm, _to_jpeg(nrm, 88)


def _gen_radiator(n=1024):
    """Black thermal radiator louver array (parallel metallic slats) — iconic BepiColombo MPO."""
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    slats = 10.0
    f = (yy * slats) % 1.0
    blade = np.clip(1.0 - np.abs(f - 0.5) * 2.4, 0, 1) ** 0.6
    edge = np.exp(-((f - 0.08) * 22) ** 2)
    frame = ((xx < 0.035) | (xx > 0.965) | (yy < 0.02) | (yy > 0.98)).astype(np.float32)
    h = 0.35 + 0.55 * blade - 0.25 * edge
    nrm = height_to_normal(h, strength=4.0)
    base = np.array([0.10, 0.105, 0.115], dtype=np.float32)
    rgb = base[None, None, :] * (0.55 + 1.25 * blade)[:, :, None]
    rgb += np.array([0.16, 0.17, 0.19], dtype=np.float32)[None, None, :] * edge[:, :, None]
    rgb = rgb * (1 - frame[:, :, None]) + np.array([0.55, 0.57, 0.60])[None, None, :] * frame[:, :, None]
    rgb = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    return rgb, _to_jpeg(rgb, 90), nrm, _to_jpeg(nrm, 88)


def _gen_dish(n=1024):
    """White parabolic dish front: radial gore seams + subtle composite weave."""
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    cx = xx - 0.5
    cy = yy - 0.5
    rr = np.sqrt(cx * cx + cy * cy)
    ang = np.arctan2(cy, cx)
    gores = np.exp(-((((ang / (2 * np.pi) * 16) % 1.0) - 0.5) * 16) ** 2)
    ring = np.exp(-((rr * 4.0 % 1.0 - 0.5) * 14) ** 2) * (rr > 0.12)
    h = 0.5 + 0.06 * _fft_noise(n, beta=2.4, seed=61) - 0.35 * gores - 0.18 * ring
    nrm = height_to_normal(h, strength=2.2)
    base = np.array([0.86, 0.86, 0.84], dtype=np.float32)
    shade = 0.95 + 0.05 * _fft_noise(n, beta=2.6, seed=63)
    rgb = base[None, None, :] * shade[:, :, None] * (1 - 0.16 * gores)[:, :, None] * (1 - 0.10 * ring)[:, :, None]
    rgb = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    return rgb, _to_jpeg(rgb, 90), nrm, _to_jpeg(nrm, 88)


def _gen_heatshield(n=1024):
    """Ablative heatshield: dark charred copper-brown composite with concentric seam rings & flecks."""
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    cx, cy = xx - 0.5, yy - 0.5
    rr = np.sqrt(cx * cx + cy * cy)
    ang = np.arctan2(cy, cx)
    seam = np.exp(-(((rr * 6.0) % 1.0 - 0.5) * 16) ** 2) + np.exp(-((((ang / (2 * np.pi) * 12) % 1.0) - 0.5) * 18) ** 2) * 0.6
    nz = _fft_noise(n, beta=1.8, seed=71)
    h = 0.5 + 0.10 * nz - 0.25 * np.clip(seam, 0, 1)
    nrm = height_to_normal(h, strength=2.6)
    base = np.array([0.36, 0.21, 0.13], dtype=np.float32)
    rgb = base[None, None, :] * (0.86 + 0.22 * _fft_noise(n, beta=2.4, seed=73))[:, :, None]
    rgb *= (1 - 0.35 * np.clip(seam, 0, 1))[:, :, None]
    fleck = np.clip(_fft_noise(n, beta=1.4, seed=75), 0, None) * 0.12
    rgb += fleck[:, :, None] * np.array([0.5, 0.42, 0.34])[None, None, :]
    rgb = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    return rgb, _to_jpeg(rgb, 90), nrm, _to_jpeg(nrm, 88)


def _gen_regolith(kind='lunar', n=1024):
    """Lunar grey or Martian rust regolith with craters & pebbles for museum base discs."""
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    nz = _fft_noise(n, beta=2.5, seed=81)
    nz2 = _fft_noise(n, beta=1.7, seed=83)
    h = 0.5 + 0.16 * nz + 0.05 * nz2
    rng = np.random.RandomState(85)
    craters = np.zeros((n, n), dtype=np.float32)
    for _ in range(46):
        cx, cy = rng.rand() * n, rng.rand() * n
        rad = rng.uniform(10, 48)
        d = np.sqrt((xx * n - cx) ** 2 + (yy * n - cy) ** 2) / rad
        rim = np.exp(-((d - 1.0) * 3.2) ** 2)
        bowl = np.clip(1 - d * d, 0, 1)
        craters += rim * 0.55 - bowl * 0.65
    h = np.clip(h + craters * 0.22, 0, 1)
    nrm = height_to_normal(h, strength=4.2)
    shade = 0.72 + 0.38 * h
    if kind == 'lunar':
        base = np.array([0.44, 0.43, 0.41], dtype=np.float32)
    else:
        base = np.array([0.56, 0.31, 0.18], dtype=np.float32)
    rgb = base[None, None, :] * shade[:, :, None]
    peb = (rng.rand(n, n) > 0.994).astype(np.float32)
    rgb = rgb + peb[:, :, None] * (0.25 if kind == 'lunar' else 0.12)
    rgb = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    return rgb, _to_jpeg(rgb, 90), nrm, _to_jpeg(nrm, 88)


def _gen_flag_cn(n=256):
    """Chinese national flag texture (red with 5 yellow stars)."""
    img = Image.new('RGB', (n, n), (222, 41, 16))
    d = ImageDraw.Draw(img)
    def star(cx, cy, r, rot=-math.pi / 2):
        pts = []
        for i in range(10):
            rr = r if i % 2 == 0 else r * 0.382
            a = rot + i * math.pi / 5
            pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
        d.polygon(pts, fill=(255, 222, 0))
    s = n / 30.0
    star(5 * s, 5 * s, 3 * s)
    for (x, y) in [(10, 2), (12, 4), (12, 7), (10, 9)]:
        star(x * s, y * s, 1.0 * s, rot=math.atan2(5 * s - y * s, 5 * s - x * s))
    arr = np.asarray(img, dtype=np.uint8)
    return arr, _to_jpeg(arr, 92)


def _gen_label(n=512):
    """Dark grey technical label plate with panel ticks & serial marks (abstract)."""
    img = Image.new('RGB', (n, n), (34, 38, 44))
    d = ImageDraw.Draw(img)
    d.rectangle([10, 10, n - 10, n - 10], outline=(190, 195, 200), width=4)
    for i in range(6):
        d.rectangle([40, 50 + i * 62, 40 + (n - 120) * (0.45 + 0.12 * ((i * 37) % 5)), 50 + i * 62 + 22], fill=(170, 175, 180))
    d.rectangle([n - 150, n - 150, n - 40, n - 40], fill=(200, 50, 40))
    arr = np.asarray(img, dtype=np.uint8)
    return arr, _to_jpeg(arr, 90)


def get_textures():
    """Return dict: name -> {'base': bytes, 'mime': str, 'normal': bytes|None}"""
    if _TEX_CACHE:
        return _TEX_CACHE
    pv, pv_jpg = _gen_pv_cells(1024)
    pvb, pvb_jpg = _gen_pv_back(512)
    gold, gold_jpg, gold_n, gold_njpg = _gen_mli('gold', 1024)
    copper, copper_jpg, copper_n, copper_njpg = _gen_mli('copper', 1024)
    silver, silver_jpg, silver_n, silver_njpg = _gen_mli('silver', 1024)
    white, white_jpg, white_n, white_njpg = _gen_white_mli(1024)
    bus, bus_jpg, bus_n, bus_njpg = _gen_bus_metal(1024)
    rad, rad_jpg, rad_n, rad_njpg = _gen_radiator(1024)
    dish, dish_jpg, dish_n, dish_njpg = _gen_dish(1024)
    hs, hs_jpg, hs_n, hs_njpg = _gen_heatshield(1024)
    lreg, lreg_jpg, lreg_n, lreg_njpg = _gen_regolith('lunar', 1024)
    mreg, mreg_jpg, mreg_n, mreg_njpg = _gen_regolith('mars', 1024)
    flag, flag_jpg = _gen_flag_cn(256)
    label, label_jpg = _gen_label(512)

    T = {
        'pv': {'base': pv_jpg, 'mime': 'image/jpeg', 'normal': None},
        'pv_back': {'base': pvb_jpg, 'mime': 'image/jpeg', 'normal': None},
        'gold': {'base': gold_jpg, 'mime': 'image/jpeg', 'normal': gold_njpg},
        'copper': {'base': copper_jpg, 'mime': 'image/jpeg', 'normal': copper_njpg},
        'silver': {'base': silver_jpg, 'mime': 'image/jpeg', 'normal': silver_njpg},
        'white': {'base': white_jpg, 'mime': 'image/jpeg', 'normal': white_njpg},
        'bus': {'base': bus_jpg, 'mime': 'image/jpeg', 'normal': bus_njpg},
        'radiator': {'base': rad_jpg, 'mime': 'image/jpeg', 'normal': rad_njpg},
        'dish': {'base': dish_jpg, 'mime': 'image/jpeg', 'normal': dish_njpg},
        'heatshield': {'base': hs_jpg, 'mime': 'image/jpeg', 'normal': hs_njpg},
        'lunar': {'base': lreg_jpg, 'mime': 'image/jpeg', 'normal': lreg_njpg},
        'mars': {'base': mreg_jpg, 'mime': 'image/jpeg', 'normal': mreg_njpg},
        'flag': {'base': flag_jpg, 'mime': 'image/jpeg', 'normal': None},
        'label': {'base': label_jpg, 'mime': 'image/jpeg', 'normal': None},
    }
    _TEX_CACHE.update(T)
    return _TEX_CACHE


# Material table: name -> (texture key or None, baseColorFactor, metallic, roughness, doubleSided, normalScale, emissive)
MATERIALS = {
    'pv':        ('pv', [1, 1, 1, 1], 0.25, 0.24, False, 1.0),
    'pv_back':   ('pv_back', [1, 1, 1, 1], 0.30, 0.45, False, 1.0),
    'gold':      ('gold', [1, 1, 1, 1], 0.86, 0.36, False, 1.15),
    'copper':    ('copper', [1, 1, 1, 1], 0.82, 0.38, False, 1.1),
    'silver':    ('silver', [1, 1, 1, 1], 0.82, 0.40, False, 1.1),
    'white':     ('white', [1, 1, 1, 1], 0.05, 0.62, False, 0.9),
    'bus':       ('bus', [1, 1, 1, 1], 0.62, 0.44, False, 0.9),
    'radiator':  ('radiator', [1, 1, 1, 1], 0.55, 0.38, False, 1.0),
    'dish':      ('dish', [1, 1, 1, 1], 0.12, 0.52, True, 0.8),
    'dish_back': ('silver', [0.82, 0.80, 0.76, 1], 0.65, 0.45, False, 1.0),
    'heatshield':('heatshield', [1, 1, 1, 1], 0.18, 0.62, False, 1.0),
    'lunar':     ('lunar', [1, 1, 1, 1], 0.0, 0.92, False, 1.0),
    'mars':      ('mars', [1, 1, 1, 1], 0.0, 0.94, False, 1.0),
    'flag':      ('flag', [1, 1, 1, 1], 0.0, 0.55, False, 1.0),
    'label':     ('label', [1, 1, 1, 1], 0.3, 0.5, False, 1.0),
    # untextured PBR metals / composites
    'dark':      (None, [0.075, 0.08, 0.09, 1], 0.55, 0.42, False, 1.0),
    'carbon':    (None, [0.04, 0.042, 0.046, 1], 0.25, 0.48, False, 1.0),
    'titanium':  (None, [0.56, 0.57, 0.60, 1], 0.86, 0.34, False, 1.0),
    'steel':     (None, [0.72, 0.73, 0.75, 1], 0.92, 0.26, False, 1.0),
    'goldmetal': (None, [0.95, 0.68, 0.22, 1], 0.94, 0.26, False, 1.0),
    'gold_dark': (None, [0.52, 0.36, 0.12, 1], 0.85, 0.38, False, 1.0),
    'copper_br': (None, [0.72, 0.38, 0.22, 1], 0.9, 0.30, False, 1.0),
    'nozzle':    (None, [0.20, 0.18, 0.17, 1], 0.88, 0.36, True, 1.0),
    'black_mli': (None, [0.03, 0.03, 0.035, 1], 0.35, 0.5, False, 1.0),
    'regolith_rim': (None, [0.09, 0.09, 0.10, 1], 0.65, 0.38, False, 1.0),
    'lens':      (None, [0.02, 0.035, 0.06, 1], 0.95, 0.08, False, 1.0),
    'gold_lens': (None, [0.85, 0.62, 0.18, 1], 0.95, 0.12, False, 1.0),
    'tile_black':(None, [0.025, 0.025, 0.03, 1], 0.1, 0.85, False, 1.0),
    'louver_sl': (None, [0.10, 0.11, 0.13, 1], 0.6, 0.36, False, 1.0),
    'louver_frame': (None, [0.62, 0.64, 0.67, 1], 0.7, 0.38, False, 1.0),
}


# ----------------------------------------------------------------------------
# Geometry helpers
# ----------------------------------------------------------------------------
def T(x=0, y=0, z=0):
    m = np.eye(4, dtype=np.float64)
    m[:3, 3] = (x, y, z)
    return m


def RX(a):
    c, s = math.cos(a), math.sin(a)
    m = np.eye(4, dtype=np.float64)
    m[1, 1] = c; m[1, 2] = -s; m[2, 1] = s; m[2, 2] = c
    return m


def RY(a):
    c, s = math.cos(a), math.sin(a)
    m = np.eye(4, dtype=np.float64)
    m[0, 0] = c; m[0, 2] = s; m[2, 0] = -s; m[2, 2] = c
    return m


def RZ(a):
    c, s = math.cos(a), math.sin(a)
    m = np.eye(4, dtype=np.float64)
    m[0, 0] = c; m[0, 1] = -s; m[1, 0] = s; m[1, 1] = c
    return m


def S(sx, sy=None, sz=None):
    if sy is None:
        sy = sz = sx
    m = np.eye(4, dtype=np.float64)
    m[0, 0] = sx; m[1, 1] = sy; m[2, 2] = sz
    return m


def mat4(pos=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    """Compose T * Rz * Ry * Rx * S (rot in degrees)."""
    rx, ry, rz = [math.radians(v) for v in rot]
    return T(*pos) @ RZ(rz) @ RY(ry) @ RX(rx) @ S(*scale)


def _norm(v):
    n = np.linalg.norm(v)
    return v / n if n > 1e-12 else v


def _look_rot_y(direction):
    """Rotation matrix (4x4) taking +Y to given direction."""
    d = _norm(np.array(direction, dtype=np.float64))
    y = np.array([0.0, 1.0, 0.0])
    if np.dot(y, d) > 0.9999:
        return np.eye(4)
    if np.dot(y, d) < -0.9999:
        return RX(math.pi)
    axis = np.cross(y, d)
    axis = _norm(axis)
    ang = math.acos(float(np.clip(np.dot(y, d), -1, 1)))
    x, yv, z = axis
    c, s = math.cos(ang), math.sin(ang)
    C = 1 - c
    m = np.eye(4)
    m[:3, :3] = [
        [c + x * x * C, x * yv * C - z * s, x * z * C + yv * s],
        [yv * x * C + z * s, c + yv * yv * C, yv * z * C - x * s],
        [z * x * C - yv * s, z * yv * C + x * s, c + z * z * C],
    ]
    return m


class Mesh:
    """Accumulates geometry per material into merged buffers."""

    def __init__(self):
        self.buckets = {}  # mat -> dict(pos=[], nrm=[], uv=[], idx=[], count=0)

    def _b(self, mat):
        if mat not in self.buckets:
            self.buckets[mat] = {'pos': [], 'nrm': [], 'uv': [], 'idx': [], 'count': 0}
        return self.buckets[mat]

    def add_raw(self, mat, pos, nrm, uv, idx, M=None):
        pos = np.asarray(pos, dtype=np.float32)
        nrm = np.asarray(nrm, dtype=np.float32)
        uv = np.asarray(uv, dtype=np.float32)
        idx = np.asarray(idx, dtype=np.int64).reshape(-1)
        if M is not None:
            R = M[:3, :3].astype(np.float64)
            pos = (pos @ R.T + M[:3, 3]).astype(np.float32)
            # normal transform: inverse transpose (handles non-uniform scale); if singular fallback R
            try:
                Nm = np.linalg.inv(R).T
            except np.linalg.LinAlgError:
                Nm = R
            nrm = (nrm @ Nm.T)
            ln = np.linalg.norm(nrm, axis=1, keepdims=True)
            nrm = np.where(ln > 1e-9, nrm / np.maximum(ln, 1e-9), nrm).astype(np.float32)
        b = self._b(mat)
        off = b['count']
        b['pos'].append(pos)
        b['nrm'].append(nrm)
        b['uv'].append(uv)
        b['idx'].append(idx + off)
        b['count'] += len(pos)

    # ---- primitives ----
    def box(self, mat, size, pos=(0, 0, 0), rot=(0, 0, 0), uv_scale=1.0, face_mats=None, M=None):
        """Axis-aligned box; face_mats optional dict: +x,-x,+y,-y,+z,-z -> material override."""
        sx, sy, sz = size[0] / 2.0, size[1] / 2.0, size[2] / 2.0
        Mt = mat4(pos, rot) if M is None else M
        # (normal, 4 corners CCW from outside, u/v basis)
        faces = {
            '+x': ((1, 0, 0), [(sx, -sy, sz), (sx, -sy, -sz), (sx, sy, -sz), (sx, sy, sz)]),
            '-x': ((-1, 0, 0), [(-sx, -sy, -sz), (-sx, -sy, sz), (-sx, sy, sz), (-sx, sy, -sz)]),
            '+y': ((0, 1, 0), [(-sx, sy, sz), (sx, sy, sz), (sx, sy, -sz), (-sx, sy, -sz)]),
            '-y': ((0, -1, 0), [(-sx, -sy, -sz), (sx, -sy, -sz), (sx, -sy, sz), (-sx, -sy, sz)]),
            '+z': ((0, 0, 1), [(-sx, -sy, sz), (sx, -sy, sz), (sx, sy, sz), (-sx, sy, sz)]),
            '-z': ((0, 0, -1), [(sx, -sy, -sz), (-sx, -sy, -sz), (-sx, sy, -sz), (sx, sy, -sz)]),
        }
        dims = {'+x': (size[2], size[1]), '-x': (size[2], size[1]), '+y': (size[0], size[2]),
                '-y': (size[0], size[2]), '+z': (size[0], size[1]), '-z': (size[0], size[1])}
        for key, (n, c) in faces.items():
            mname = (face_mats or {}).get(key, mat)
            if mname is None:
                continue
            w, h = dims[key]
            us = max(0.05, w * uv_scale)
            vs = max(0.05, h * uv_scale)
            pos4 = np.array(c, dtype=np.float32)
            nrm4 = np.tile(np.array(n, dtype=np.float32), (4, 1))
            uv4 = np.array([[0, 0], [us, 0], [us, vs], [0, vs]], dtype=np.float32)
            idx = [0, 1, 2, 0, 2, 3]
            self.add_raw(mname, pos4, nrm4, uv4, idx, Mt)

    def cylinder(self, mat, r1, r2, h, pos=(0, 0, 0), rot=(0, 0, 0), seg=28, caps=True,
                 cap_mat=None, uv_u=1.0, uv_v=1.0, M=None):
        """Frustum along local +Y from y=-h/2 (radius r1) to y=+h/2 (radius r2)."""
        Mt = mat4(pos, rot) if M is None else M
        ang = np.linspace(0, 2 * math.pi, seg + 1, dtype=np.float32)
        sx, cz = np.sin(ang), np.cos(ang)
        slope = (r1 - r2) / max(h, 1e-6)
        # side vertices: bottom ring + top ring (shared for smooth normals)
        pos_s = []
        nrm_s = []
        uv_s = []
        for j in range(seg + 1):
            nxy = _norm(np.array([sx[j], slope, cz[j]], dtype=np.float32))
            pos_s.append([r1 * sx[j], -h / 2, r1 * cz[j]])
            nrm_s.append(nxy)
            uv_s.append([ang[j] / (2 * math.pi) * uv_u, 0])
        for j in range(seg + 1):
            nxy = _norm(np.array([sx[j], slope, cz[j]], dtype=np.float32))
            pos_s.append([r2 * sx[j], h / 2, r2 * cz[j]])
            nrm_s.append(nxy)
            uv_s.append([ang[j] / (2 * math.pi) * uv_u, uv_v])
        idx_s = []
        n1 = seg + 1
        for j in range(seg):
            a, b, c, d = j, j + 1, n1 + j, n1 + j + 1
            idx_s += [a, c, d, a, d, b]
        self.add_raw(mat, pos_s, nrm_s, uv_s, idx_s, Mt)
        if caps:
            cm = cap_mat or mat
            for yy, rr, ny, flip in ((h / 2, r2, 1.0, False), (-h / 2, r1, -1.0, True)):
                if rr <= 1e-6:
                    continue
                p = [[0, yy, 0]]
                n = [[0, ny, 0]]
                uv = [[0.5, 0.5]]
                for j in range(seg + 1):
                    p.append([rr * sx[j], yy, rr * cz[j]])
                    n.append([0, ny, 0])
                    uv.append([0.5 + 0.5 * sx[j] * rr, 0.5 + 0.5 * cz[j] * rr])
                idx_c = []
                for j in range(seg):
                    if flip:
                        idx_c += [0, j + 2, j + 1]
                    else:
                        idx_c += [0, j + 1, j + 2]
                self.add_raw(cm, p, n, uv, idx_c, Mt)

    def tube(self, mat, p1, p2, r, seg=10, caps=True, r2=None):
        """Cylinder strut from p1 to p2 (world coords)."""
        p1 = np.array(p1, dtype=np.float64)
        p2 = np.array(p2, dtype=np.float64)
        d = p2 - p1
        L = np.linalg.norm(d)
        if L < 1e-6:
            return
        M = T(*((p1 + p2) / 2)) @ _look_rot_y(d)
        self.cylinder(mat, r, r2 if r2 is not None else r, L, M=M, seg=seg, caps=caps)

    def sphere(self, mat, r, pos=(0, 0, 0), scale=(1, 1, 1), rot=(0, 0, 0), seg=28, rings=18, lat0=-math.pi / 2, lat1=math.pi / 2, M=None):
        Mt = mat4(pos, rot, scale) if M is None else M
        lon = np.linspace(0, 2 * math.pi, seg + 1, dtype=np.float32)
        lat = np.linspace(lat0, lat1, rings + 1, dtype=np.float32)
        pos_a, nrm_a, uv_a = [], [], []
        for i, la in enumerate(lat):
            cl, sl = math.cos(la), math.sin(la)
            for j, lo in enumerate(lon):
                nx, ny, nz = cl * math.sin(lo), sl, cl * math.cos(lo)
                pos_a.append([r * nx, r * ny, r * nz])
                nrm_a.append([nx, ny, nz])
                uv_a.append([j / seg, i / rings])
        idx = []
        w = seg + 1
        for i in range(rings):
            for j in range(seg):
                a = i * w + j
                b = a + 1
                c = a + w
                d = c + 1
                idx += [a, b, d, a, d, c]
        self.add_raw(mat, pos_a, nrm_a, uv_a, idx, Mt)

    def torus(self, mat, R, r, pos=(0, 0, 0), rot=(0, 0, 0), seg=36, seg_r=10, scale=(1, 1, 1), arc=2 * math.pi, M=None):
        """Torus in local XZ plane (axis +Y)."""
        Mt = mat4(pos, rot, scale) if M is None else M
        pos_a, nrm_a, uv_a = [], [], []
        full = abs(arc - 2 * math.pi) < 1e-6
        nu = seg + (0 if full else 1)
        for i in range(nu):
            u = i / seg * arc
            cu, su = math.cos(u), math.sin(u)
            for j in range(seg_r + 1):
                v = j / seg_r * 2 * math.pi
                cv, sv = math.cos(v), math.sin(v)
                nx, ny, nz = cv * cu, sv, cv * su
                pos_a.append([(R + r * cv) * cu, r * sv, (R + r * cv) * su])
                nrm_a.append([nx, ny, nz])
                uv_a.append([i / seg * 4, j / seg_r])
        idx = []
        w = seg_r + 1
        for i in range(nu - 1 if not full else seg):
            for j in range(seg_r):
                a = i * w + j
                b = a + w
                c = a + 1
                d = b + 1
                idx += [a, b, d, a, d, c]
        self.add_raw(mat, pos_a, nrm_a, uv_a, idx, Mt)

    def disc(self, mat, r_in, r_out, pos=(0, 0, 0), rot=(0, 0, 0), seg=36, thickness=0.0, mat_side=None, M=None):
        """Flat annulus/disc in local XZ plane facing +Y; optional thickness."""
        Mt = mat4(pos, rot) if M is None else M
        if thickness <= 0:
            pos_a, nrm_a, uv_a, idx = [], [], [], []
            for j in range(seg + 1):
                a = j / seg * 2 * math.pi
                s, c = math.sin(a), math.cos(a)
                pos_a.append([r_in * s, 0, r_in * c]); nrm_a.append([0, 1, 0]); uv_a.append([0.5 + 0.5 * s * r_in, 0.5 + 0.5 * c * r_in])
                pos_a.append([r_out * s, 0, r_out * c]); nrm_a.append([0, 1, 0]); uv_a.append([0.5 + 0.5 * s * r_out, 0.5 + 0.5 * c * r_out])
            for j in range(seg):
                a0, b0, a1, b1 = j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 3
                idx += [a0, b0, b1, a0, b1, a1]
            self.add_raw(mat, pos_a, nrm_a, uv_a, idx, Mt)
        else:
            self.cylinder(mat, r_out, r_out, thickness, pos=(pos[0], pos[1], pos[2]), rot=rot, seg=seg, caps=True, cap_mat=mat)

    def dish(self, radius, depth, pos=(0, 0, 0), rot=(0, 0, 0), seg=40, rings=12,
             front_mat='dish', back_mat='dish_back', thickness=0.03, uv_scale=0.5, M=None):
        """Parabolic dish opening toward local +Y (concave up), vertex at y=0."""
        Mt = mat4(pos, rot) if M is None else M
        # front (concave, +Y normal)
        pos_a, nrm_a, uv_a = [], [], []
        for i in range(rings + 1):
            rr = radius * i / rings
            for j in range(seg + 1):
                a = j / seg * 2 * math.pi
                s, c = math.sin(a), math.cos(a)
                x, y, z = rr * s, depth * (rr / radius) ** 2, rr * c
                pos_a.append([x, y, z])
                slope = 2 * depth * rr / (radius * radius)
                nrm_a.append(_norm(np.array([-slope * s, 1.0, -slope * c], dtype=np.float32)))
                uv_a.append([0.5 + 0.5 * s * rr / radius * 2 * uv_scale * 2, 0.5 + 0.5 * c * rr / radius * 2 * uv_scale * 2])
        idx = []
        w = seg + 1
        for i in range(rings):
            for j in range(seg):
                a = i * w + j
                b = a + 1
                c = a + w
                d = c + 1
                idx += [a, c, d, a, d, b]
        self.add_raw(front_mat, pos_a, nrm_a, uv_a, idx, Mt)
        # back (convex, offset down along -Y in local space)
        pos_b, nrm_b, uv_b = [], [], []
        for i in range(rings + 1):
            rr = radius * i / rings
            for j in range(seg + 1):
                a = j / seg * 2 * math.pi
                s, c = math.sin(a), math.cos(a)
                x, y, z = rr * s, depth * (rr / radius) ** 2 - thickness, rr * c
                pos_b.append([x, y, z])
                slope = 2 * depth * rr / (radius * radius)
                nrm_b.append(_norm(np.array([slope * s, -1.0, slope * c], dtype=np.float32)))
                uv_b.append([j / seg * 4, i / rings * 2])
        idx_b = []
        for i in range(rings):
            for j in range(seg):
                a = i * w + j
                b = a + 1
                c = a + w
                d = c + 1
                idx_b += [a, d, c, a, b, d]
        self.add_raw(back_mat, pos_b, nrm_b, uv_b, idx_b, Mt)

    def lathe(self, mat, profile, pos=(0, 0, 0), rot=(0, 0, 0), seg=32, smooth=True, uv_scale=1.0, scale=(1, 1, 1), M=None):
        """Revolve a 2D profile [(radius, y), ...] around local Y axis. Profile ordered bottom->top or top->bottom for outward normals."""
        Mt = mat4(pos, rot, scale) if M is None else M
        prof = np.asarray(profile, dtype=np.float32)
        n = len(prof)
        pos_a, uv_a = [], []
        for i in range(n):
            r, y = prof[i]
            for j in range(seg + 1):
                a = j / seg * 2 * math.pi
                pos_a.append([r * math.sin(a), y, r * math.cos(a)])
                uv_a.append([j / seg * uv_scale, i / (n - 1)])
        pos_a = np.asarray(pos_a, dtype=np.float32)
        idx = []
        w = seg + 1
        for i in range(n - 1):
            for j in range(seg):
                a = i * w + j
                b = a + 1
                c = a + w
                d = c + 1
                # winding chosen so outward normals when profile goes bottom->top with r increasing outward
                idx += [a, b, d, a, d, c]
        # compute smooth normals from triangles
        nrm = np.zeros_like(pos_a)
        tri = np.asarray(idx).reshape(-1, 3)
        p0, p1, p2 = pos_a[tri[:, 0]], pos_a[tri[:, 1]], pos_a[tri[:, 2]]
        fn = np.cross(p1 - p0, p2 - p0)
        for k in range(3):
            np.add.at(nrm, tri[:, k], fn)
        ln = np.linalg.norm(nrm, axis=1, keepdims=True)
        nrm = np.where(ln > 1e-9, nrm / np.maximum(ln, 1e-9), nrm)
        self.add_raw(mat, pos_a, nrm, uv_a, idx, Mt)

    def panel(self, w, h, thickness, pos=(0, 0, 0), rot=(0, 0, 0), cols=6, rows=10,
              cell_mat='pv', back_mat='pv_back', frame_mat='dark', frame_w=0.05, uv_rep=(1.0, 1.0), M=None):
        """Solar panel in local XZ plane (w along X, h along Z), thickness along Y, cells on +Y and -Y."""
        Mt = mat4(pos, rot) if M is None else M
        cw = w / cols
        ch = h / rows
        # cell grid on top (+Y) and bottom (-Y)
        for sign, mname in ((1, cell_mat), (-1, back_mat)):
            pos_a, nrm_a, uv_a, idx = [], [], [], []
            for ix in range(cols + 1):
                for iz in range(rows + 1):
                    x = -w / 2 + ix * cw
                    z = -h / 2 + iz * ch
                    pos_a.append([x, sign * thickness / 2, z])
                    nrm_a.append([0, sign, 0])
                    # PV texture has 8x8 cells per tile: map each cell to 1/8 tile
                    uv_a.append([ix * uv_rep[0] / 8.0 * (8.0 / 8.0), iz * uv_rep[1] / 8.0])
            stride = rows + 1
            for ix in range(cols):
                for iz in range(rows):
                    a = ix * stride + iz
                    b = a + 1
                    c = a + stride
                    d = c + 1
                    if sign > 0:
                        idx += [a, b, d, a, d, c]
                    else:
                        idx += [a, d, b, a, c, d]
            self.add_raw(mname, pos_a, nrm_a, uv_a, idx, Mt)
        # frame edge strips (4 thin boxes)
        fw = frame_w
        self.box(frame_mat, (w + 0.02, thickness + 0.02, fw), M=Mt @ T(0, 0, h / 2))
        self.box(frame_mat, (w + 0.02, thickness + 0.02, fw), M=Mt @ T(0, 0, -h / 2))
        self.box(frame_mat, (fw, thickness + 0.02, h), M=Mt @ T(w / 2, 0, 0))
        self.box(frame_mat, (fw, thickness + 0.02, h), M=Mt @ T(-w / 2, 0, 0))

    def flag(self, pos=(0, 0, 0), rot=(0, 0, 0), size=(0.42, 0.28), mat='flag', M=None):
        """Flag quad facing local +Z."""
        w, h = size
        Mt = mat4(pos, rot) if M is None else M
        p = [[-w / 2, -h / 2, 0], [w / 2, -h / 2, 0], [w / 2, h / 2, 0], [-w / 2, h / 2, 0]]
        n = [[0, 0, 1]] * 4
        uv = [[0, 1], [1, 1], [1, 0], [0, 0]]
        self.add_raw(mat, p, n, uv, [0, 1, 2, 0, 2, 3], Mt)

    # ---- export ----
    def write_glb(self, path, name='model'):
        tex = get_textures()
        # decide which materials are used
        used = [m for m in self.buckets if m in MATERIALS and self.buckets[m]['count'] > 0]
        used.sort()
        mat_index = {m: i for i, m in enumerate(used)}
        # textures/images/samplers
        gl_images, gl_textures, gl_samplers = [], [], []
        tex_map = {}  # key -> texture index
        bin_data = bytearray()

        def add_image_bytes(data, mime):
            nonlocal bin_data
            while len(bin_data) % 4:
                bin_data.append(0)
            off = len(bin_data)
            bin_data.extend(data)
            bv = len(gl_buffer_views)
            gl_buffer_views.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data)})
            gl_images.append({'bufferView': bv, 'mimeType': mime})
            return len(gl_images) - 1

        gl_buffer_views = []
        gl_accessors = []
        gl_materials = []
        gl_meshes = []

        def tex_index(key, kind='base'):
            nonlocal gl_samplers
            tk = key + '|' + kind
            if tk in tex_map:
                return tex_map[tk]
            info = tex[key]
            data = info['base'] if kind == 'base' else info['normal']
            if data is None:
                return None
            imi = add_image_bytes(data, info['mime'])
            gl_textures.append({'source': imi, 'sampler': 0})
            tex_map[tk] = len(gl_textures) - 1
            return tex_map[tk]

        gl_samplers.append({'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497})

        for m in used:
            tkey, bcf, metal, rough, dbl, nscale = MATERIALS[m]
            mat = {'name': m, 'pbrMetallicRoughness': {'baseColorFactor': bcf, 'metallicFactor': metal, 'roughnessFactor': rough}}
            if dbl:
                mat['doubleSided'] = True
            if tkey:
                ti = tex_index(tkey, 'base')
                if ti is not None:
                    mat['pbrMetallicRoughness']['baseColorTexture'] = {'index': ti}
                ni = tex_index(tkey, 'normal')
                if ni is not None:
                    mat['normalTexture'] = {'index': ni, 'scale': nscale}
            gl_materials.append(mat)

        primitives = []
        for m in used:
            b = self.buckets[m]
            pos = np.concatenate(b['pos'], axis=0).astype(np.float32)
            nrm = np.concatenate(b['nrm'], axis=0).astype(np.float32)
            uv = np.concatenate(b['uv'], axis=0).astype(np.float32)
            idx = np.concatenate(b['idx'], axis=0).astype(np.uint32)

            def add_acc(arr, ctype, atype, target=None, minmax=False):
                nonlocal bin_data
                while len(bin_data) % 4:
                    bin_data.append(0)
                off = len(bin_data)
                raw = arr.tobytes()
                bin_data.extend(raw)
                bv = {'buffer': 0, 'byteOffset': off, 'byteLength': len(raw)}
                if target is not None:
                    bv['target'] = target
                bvi = len(gl_buffer_views)
                gl_buffer_views.append(bv)
                acc = {'bufferView': bvi, 'componentType': ctype, 'count': int(arr.shape[0]), 'type': atype}
                if minmax:
                    acc['min'] = [float(v) for v in arr.min(axis=0)]
                    acc['max'] = [float(v) for v in arr.max(axis=0)]
                gl_accessors.append(acc)
                return len(gl_accessors) - 1

            a_pos = add_acc(pos, 5126, 'VEC3', 34962, True)
            a_nrm = add_acc(nrm, 5126, 'VEC3', 34962)
            a_uv = add_acc(uv, 5126, 'VEC2', 34962)
            a_idx = add_acc(idx, 5125, 'SCALAR', 34963)
            primitives.append({
                'attributes': {'POSITION': a_pos, 'NORMAL': a_nrm, 'TEXCOORD_0': a_uv},
                'indices': a_idx,
                'material': mat_index[m],
                'mode': 4,
            })

        gl_meshes.append({'name': name, 'primitives': primitives})
        while len(bin_data) % 4:
            bin_data.append(0)
        g = {
            'asset': {'version': '2.0', 'generator': 'pbr_glb.py (procedural PBR)'},
            'scene': 0,
            'scenes': [{'nodes': [0]}],
            'nodes': [{'name': name, 'mesh': 0}],
            'meshes': gl_meshes,
            'materials': gl_materials,
            'accessors': gl_accessors,
            'bufferViews': gl_buffer_views,
            'buffers': [{'byteLength': len(bin_data)}],
        }
        if gl_textures:
            g['textures'] = gl_textures
            g['images'] = gl_images
            g['samplers'] = gl_samplers
        jb = json.dumps(g, separators=(',', ':')).encode('utf-8')
        while len(jb) % 4:
            jb += b' '
        total = 12 + 8 + len(jb) + 8 + len(bin_data)
        out = bytearray(b'glTF' + struct.pack('<II', 2, total) + struct.pack('<I', len(jb)) + b'JSON' + jb)
        out += struct.pack('<I', len(bin_data)) + b'BIN\x00' + bytes(bin_data)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, 'wb').write(out)
        tris = sum(len(b['idx']) for b in self.buckets.values()) * 1
        tri_count = sum(int(np.concatenate(b['idx']).size // 3) for b in self.buckets.values() if b['count'])
        return {'path': path, 'kb': len(out) // 1024, 'tris': tri_count, 'materials': len(used)}


# ----------------------------------------------------------------------------
# Shared spacecraft sub-assemblies
# ----------------------------------------------------------------------------
def add_solar_wing(mesh, root_pos, direction=1, n_panels=4, panel_w=1.1, panel_h=1.5, gap=0.05,
                   rot=(0, 0, 0), tilt=0.0, thickness=0.045, cols=5, rows=8, yoke=0.45, hinge_mat='goldmetal'):
    """Extend a multi-panel solar wing from root_pos along ±X (direction=+1/-1).
    Panels lie in XZ plane (cells facing +Y/-Y). Returns tip position."""
    Mroot = mat4(root_pos, rot)
    # local direction along X
    x0 = direction * yoke
    # yoke struts
    mesh.tube(hinge_mat, root_pos, (Mroot @ np.array([x0, 0, 0, 1]))[:3], 0.035, seg=8)
    # also second diagonal yoke strut
    mesh.tube(hinge_mat, root_pos, (Mroot @ np.array([x0, 0.0, panel_h * 0.28, 1]))[:3], 0.025, seg=8)
    cur = x0
    for i in range(n_panels):
        cx = cur + direction * panel_w / 2
        M = Mroot @ T(cx, 0, 0) @ RX(math.radians(tilt if i == 0 else 0))
        mesh.panel(panel_w, panel_h, thickness, M=M, cols=cols, rows=rows)
        cur += direction * (panel_w + gap)
        # hinge cylinders at panel joint
        if i < n_panels - 1:
            hx = cur - direction * gap / 2
            for hz in (-panel_h * 0.32, panel_h * 0.32):
                mesh.cylinder(hinge_mat, 0.045, 0.045, 0.16, pos=(hx, 0, hz), rot=(0, 0, 90), seg=10, M=Mroot)
    tip = (Mroot @ np.array([cur, 0, 0, 1]))[:3]
    return tip


def add_dish_assembly(mesh, radius, depth, pos, rot=(0, 0, 0), feed_len=None, struts=4,
                      dish_mat='dish', back_mat='dish_back', horn_mat='goldmetal', strut_mat='titanium'):
    """Parabolic high-gain antenna opening toward local +Y with feed horn and support struts."""
    M = mat4(pos, rot)
    mesh.dish(radius, depth, M=M, front_mat=dish_mat, back_mat=back_mat)
    # rim torus (strengthens edge highlight)
    mesh.torus('titanium', radius, 0.035, M=M @ T(0, depth, 0), seg=40, seg_r=6)
    fl = feed_len if feed_len is not None else radius * 0.62
    # feed horn
    mesh.cylinder(horn_mat, 0.09, 0.14, 0.28, M=M @ T(0, depth + fl, 0), seg=14)
    mesh.cylinder('dark', 0.05, 0.09, 0.18, M=M @ T(0, depth + fl - 0.2, 0), seg=12)
    # feed tripod/quadrupod
    for k in range(struts):
        a = k * 2 * math.pi / struts + math.pi / 4
        p_rim = [radius * 0.94 * math.cos(a), depth * 0.9, radius * 0.94 * math.sin(a)]
        mesh.tube(strut_mat, (M @ np.array(p_rim + [1]))[:3], (M @ np.array([0.05 * math.cos(a), depth + fl - 0.06, 0.05 * math.sin(a), 1]))[:3], 0.018, seg=6)
    # back support ring & mounting hub
    mesh.cylinder('titanium', 0.16, 0.16, 0.14, M=M @ T(0, -0.06, 0), seg=14)
    return M


def add_thruster_cluster(mesh, pos, rot=(0, 0, 0), count=4, ring_r=0.55, bell_r=0.16, bell_h=0.42, mat='nozzle', center=True):
    """Cluster of bell nozzles facing local -Y."""
    M = mat4(pos, rot)
    pts = []
    if count == 1:
        pts = [(0, 0)]
    else:
        for k in range(count):
            a = k * 2 * math.pi / count + math.pi / 4
            pts.append((ring_r * math.cos(a), ring_r * math.sin(a)))
    for (x, z) in pts:
        # bell: flared nozzle from narrow throat (top) to wide exit (bottom)
        prof = [(bell_r * 0.38, 0.0), (bell_r * 0.55, -bell_h * 0.35), (bell_r * 0.82, -bell_h * 0.75), (bell_r, -bell_h)]
        mesh.lathe(mat, prof[::-1], M=M @ T(x, 0, z), seg=18, uv_scale=1.0)
        # inner dark throat
        mesh.cylinder('dark', bell_r * 0.42, bell_r * 0.36, 0.05, M=M @ T(x, -bell_h * 0.15, z), seg=14)
    if center:
        mesh.cylinder('titanium', ring_r * 0.62, ring_r * 0.62, 0.16, M=M @ T(0, 0.05, 0), seg=18)
    return M


def add_rcs_pod(mesh, pos, rot=(0, 0, 0), scale=1.0):
    """Small RCS thruster pod (4 tiny nozzles on a compact block)."""
    M = mat4(pos, rot, (scale, scale, scale))
    mesh.box('titanium', (0.24, 0.2, 0.24), M=M)
    for (dx, dz, ry) in ((0.16, 0, 90), (-0.16, 0, -90), (0, 0.16, 0), (0, -0.16, 180)):
        mesh.cylinder('nozzle', 0.035, 0.075, 0.11, M=M @ T(dx, 0, dz) @ RZ(-90 if dx > 0 else (90 if dx < 0 else 0)) @ (RX(90) if dz != 0 else np.eye(4)), seg=10)


def add_mli_box(mesh, size, pos=(0, 0, 0), rot=(0, 0, 0), foil='gold', trim='titanium', trim_w=0.06, uv_scale=1.0):
    """Box wrapped in crinkled MLI foil with metallic edge trim."""
    M = mat4(pos, rot)
    mesh.box(foil, size, M=M, uv_scale=uv_scale)
    sx, sy, sz = size
    # thin corner/edge rails for panelized structure
    for sx_ in (-1, 1):
        for sz_ in (-1, 1):
            mesh.box(trim, (trim_w, sy + 0.02, trim_w), M=M @ T(sx_ * sx / 2, 0, sz_ * sz / 2))
    return M
