# -*- coding: utf-8 -*-
"""Final touch: strictly aligned crossfade (ext_full index-aligned -> C0/C1 continuous),
plus Pluto south polar nitrogen-ice colour gradient toward natural pale tan."""
import os
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import round5_fix5 as r

MOONS, BAK = r.MOONS, r.BAK


def fill_aligned(name):
    bak_p = os.path.join(BAK, 'textures_moons_%s.jpg' % name)
    arr = np.asarray(Image.open(bak_p).convert('RGB')).astype(np.float32)
    h, w, _ = arr.shape
    dx = np.abs(np.diff(arr, axis=1)).mean(axis=2)
    dx = np.concatenate([dx, dx[:, -1:]], axis=1)
    sdx = r.blur(dx, 4.0)
    cap_rows = np.where((sdx < 0.12).mean(axis=1) > 0.85)[0]
    segs = np.split(cap_rows, np.where(np.diff(cap_rows) > 8)[0] + 1)
    seg = max(segs, key=len)
    y_a, y_b = int(seg[0]), int(seg[-1])
    south = y_b > h * 0.5
    ov = 90

    if south:
        span = min(y_a - 8, int((h - y_a) * 0.85))
        src_band = arr[y_a - span - 8:y_a - 8][::-1]  # [0] = seam row y_a-8
        # build sequence covering [y_a - ov .. h): first ov rows fade in from real arr, then ext
        n_total = h - (y_a - ov)
        # source band from slightly above y_a-ov so sequence is continuous from y_a-ov
        seq_band = arr[y_a - ov - 10:y_a - ov][::-1]  # row 0 = (y_a - ov - 1) just above fade start
        # we generate seq such that seq[k] corresponds to canvas row (y_a - ov + k)
        seq = r.mono_extend(seq_band, n_total, drift_per_row=0.7, sharpen=1.3)
        yy = np.arange(n_total, dtype=np.float32)[:, None, None]
        w_orig = np.clip(1.0 - yy / float(ov), 0.0, 1.0)
        w_orig = w_orig * w_orig * (3 - 2 * w_orig)
        blended = arr[y_a - ov:h] * w_orig + seq * (1 - w_orig)
        out = arr.copy()
        out[y_a - ov:h] = blended
    else:
        yb1 = y_b + 1
        seq_band = arr[yb1:yb1 + 10]
        n_total = yb1 + ov
        seq = r.mono_extend(seq_band, n_total + ov, drift_per_row=0.7, sharpen=1.3)
        # seq[k] corresponds to row (y_b + 1 + k); for canvas rows [0 .. yb1+ov) map from end backwards via mirror of seq
        # simpler north symmetric: build on flipped array conceptually -> seq_down covers rows [0..yb1+ov) ending at yb1+ov-1
        seq_end = r.mono_extend(arr[yb1 + ov:yb1 + ov + 10][::-1], n_total, drift_per_row=0.7, sharpen=1.3)
        # seq_end[0] is nearest to yb1+ov; reverse it so last row of out[:yb1+ov] matches seq_end[0]
        seq_rev = seq_end[::-1]
        yy = np.arange(n_total, dtype=np.float32)[:, None, None]
        w_orig = np.clip(1.0 - (yyb := (n_total - 1 - yy)) / float(ov), 0.0, 1.0)
        w_orig = w_orig * w_orig * (3 - 2 * w_orig)
        out = arr.copy()
        out[:yb1 + ov] = arr[:yb1 + ov] * w_orig + seq_rev * (1 - w_orig)

    sm = r.blur(out, 3.0)
    ys = np.arange(h, dtype=np.float32)[:, None, None]
    sw = (np.exp(-((ys - (y_a if south else y_b + 1)) / 18.0) ** 2) * 0.35)
    out = r.seamless_x(out * (1 - sw) + sm * sw, 80)
    r.save_jpg(os.path.join(MOONS, '%s.jpg' % name), out, 92)
    return out


def pluto_south_pale():
    # start from PIA11707 clean original again via fix5's approach but with pale nitrogen ice south tint
    src = Image.open(os.path.join(r.ROOT, 'assets_dl', 'PIA11707_orig.jpg')).convert('RGB')
    W, H = 4096, 2048
    a = np.asarray(src.resize((W, H), r.RES.LANCZOS)).astype(np.float32)
    lum = a.max(axis=2)
    valid = lum > 22
    last_val = a[:30].mean(axis=0)
    fixed = np.zeros_like(a)
    for y in range(H):
        last_val = np.where(valid[y][:, None], a[y], last_val)
        fixed[y] = last_val
    b0 = 1330
    ov = 90
    # sequence starts at row (b0 - ov) just above seam -> seam is at index ov
    seq_band = fixed[b0 - ov - 1:b0 - ov - 30:-1]  # row 0 = b0-ov-1, going upward away from south (wrong dir -> reverse)
    seq_band = fixed[b0 - ov - 1:b0 - ov - 360:-1]  # index 0 near fade start, going north (away from south cap) - need opposite!
    # correct: near fade start (north) -> going south toward cap = increasing y in fixed
    seq_band = fixed[b0 - ov:b0 - ov + 360]  # [0] is row b0-ov (north end of fade), going south toward cap
    seq = r.mono_extend(seq_band, (H - (b0 - ov)), drift_per_row=0.55, sharpen=1.12)
    # blend pale nitrogen-ice south polar colour as we go deeper south (real Pluto south polar region is pale tan/grey)
    n_rows = H - (b0 - ov)
    yy = np.arange(n_rows, dtype=np.float32)[:, None, None]
    t_pol = np.clip((yy - ov * 0.5) / (n_rows * 0.85), 0, 1)
    t_pol = t_pol * t_pol * (3 - 2 * t_pol)
    pale_col = np.array([198.0, 178.0, 158.0])[None, None, :]
    # keep texture detail while shifting base colour toward pale_col
    seq_lum = seq.mean(axis=2, keepdims=True)
    detail = seq - r.blur(seq, 8.0)
    target_base = seq.mean(axis=1, keepdims=True) * (1 - t_pol * 0.85) + pale_col * (t_pol * 0.85)
    seq_pale = target_base + detail * 0.9
    w_orig = np.clip(1.0 - yy / float(ov), 0.0, 1.0)
    w_orig = w_orig * w_orig * (3 - 2 * w_orig)
    out = fixed.copy()
    out[b0 - ov:] = fixed[b0 - ov:] * w_orig + seq_pale * (1 - w_orig)
    # above b0-ov keep original where valid else fixed
    above = a[:b0 - ov]
    m = above.max(axis=2, keepdims=True) < 22
    out[:b0 - ov] = np.where(m, fixed[:b0 - ov], above)
    # clarity equalisation
    lum2 = out.mean(axis=2, keepdims=True)
    hf_l = lum2 - r.blur(np.repeat(lum2, 3, axis=2), 3.0)
    lc = r.blur(np.abs(hf_l[:, :, 0]), 18.0)
    target_c = np.percentile(lc, 80)
    gain = np.clip(1.0 + (target_c - lc) / max(1.0, target_c) * 1.5, 1.0, 2.3)
    out = np.clip(out + hf_l * (gain[:, :, None] - 1.0) * 1.3, 0, 255)
    out = r.seamless_x(out, 100)
    r.save_jpg(os.path.join(r.ROOT, 'textures', 'pluto_nh_4k.jpg'), out, 95)
    r.save_jpg(os.path.join(MOONS, 'pluto_sphere.jpg'), r.render_globe(out, 1024, light_az=-0.45, light_el=0.35, limb=0.12), 92)


if __name__ == '__main__':
    pluto_south_pale()
    g = {}
    for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']:
        g[n] = fill_aligned(n)
    r.save_jpg(os.path.join(MOONS, 'ariel_sphere.jpg'), r.render_globe(g['ariel'], 1024, boost=1.08), 92)
    M = MOONS
    items = [
        ('io.jpg', os.path.join(M, 'io.jpg')),
        ('pluto_nh_4k.jpg', os.path.join(r.ROOT, 'textures', 'pluto_nh_4k.jpg')), ('pluto_sphere.jpg', os.path.join(M, 'pluto_sphere.jpg')),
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
    sheet.save(os.path.join(r.ROOT, 'assets_dl', 'round5_final_sheet.jpg'), quality=88)
    print('FINAL SHEET OK')
