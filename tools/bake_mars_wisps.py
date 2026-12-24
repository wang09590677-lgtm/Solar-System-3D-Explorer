"""Bake 4K Martian water-ice cirrus alpha map:
low-pass anisotropic spectral turbulence + level-set contour filaments (smooth ribbons).
"""
import os
import numpy as np
from PIL import Image, ImageFilter

R = r'D:\自研游戏\太阳系'
TEX = os.path.join(R, 'textures')


def smooth_spectral(H, W, stretch_x=6.0, cutoff_cyc=80.0, beta=2.4, seed=0):
    """2D spectral field band-limited below cutoff_cyc cycles across the full width."""
    rng = np.random.RandomState(seed)
    white = rng.randn(H, W).astype(np.float32)
    fy = np.fft.fftfreq(H)[:, None].astype(np.float32)
    fx = np.fft.rfftfreq(W)[None, :].astype(np.float32)
    fx_c = fx * stretch_x
    fy_c = fy * 0.5
    r_norm = np.sqrt(fx_c * fx_c + fy_c * fy_c)
    lp = np.exp(-np.power(r_norm / cutoff_cyc, 4.0))
    Hf = np.power(np.maximum(r_norm, 1e-4), -beta * 0.5) * lp
    Hf[0, 0] = 0.0
    out = np.fft.irfft2(np.fft.rfft2(white) * Hf, s=(H, W)).astype(np.float32)
    out -= out.mean()
    out /= out.std() + 1e-6
    return out


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def main():
    W, H = 4096, 2048
    h2, w2 = H // 2, W // 2  # 1024 x 2048 working grid

    t1 = smooth_spectral(h2, w2, stretch_x=7.0, cutoff_cyc=110.0, beta=2.6, seed=11)
    t2 = smooth_spectral(h2, w2, stretch_x=9.0, cutoff_cyc=180.0, beta=2.5, seed=23)
    t3 = smooth_spectral(h2, w2, stretch_x=6.0, cutoff_cyc=70.0, beta=2.5, seed=41)

    u1 = t1 + 0.42 * t2
    u2 = t2 + 0.38 * t3 + 0.20 * t1

    f1 = np.power(np.clip(0.5 + 0.5 * np.cos(u1 * 4.6), 0.0, 1.0), 10.0)
    f2 = np.power(np.clip(0.5 + 0.5 * np.cos(u2 * 6.4 + 1.9), 0.0, 1.0), 11.0)
    filaments = np.clip(f1 * 0.68 + f2 * 0.44, 0.0, 1.0)

    env_n = smooth_spectral(h2, w2, stretch_x=1.2, cutoff_cyc=24.0, beta=2.6, seed=101)
    envelope = smoothstep(0.05, 0.85, env_n)

    lat2 = np.linspace(90.0, -90.0, h2, dtype=np.float32)[:, None]
    lon2 = np.linspace(-np.pi, np.pi, w2, endpoint=False, dtype=np.float32)[None, :]
    tharsis = np.exp(-np.square((lat2 - 12.0) / 10.0))
    vm = np.exp(-np.square((lat2 + 14.0) / 5.5))
    midlat = np.exp(-np.square((np.abs(lat2) - 40.0) / 13.0))

    wave_n = np.sin(lon2 * 6.0 + 0.6) * 2.2 + np.sin(lon2 * 11.0 + 2.1) * 1.4 + np.sin(lon2 * 19.0) * 0.8
    north_hood = np.exp(-np.square((lat2 - (74.0 + wave_n)) / 6.0)) * (0.35 + 0.65 * filaments)
    south_hood = np.exp(-np.square((lat2 - (-79.0 - wave_n * 0.8)) / 5.5)) * (0.32 + 0.68 * filaments)

    alpha2 = np.clip(
        filaments * envelope * (0.40 + 0.55 * tharsis + 0.40 * vm + 0.30 * midlat) * 1.05
        + (tharsis * 0.22 + vm * 0.20) * smoothstep(0.2, 0.9, filaments) * envelope
        + north_hood * 0.34 + south_hood * 0.32,
        0.0, 0.62,
    )

    img = Image.fromarray((alpha2 * 255).astype(np.uint8)).resize((W, H), Image.BILINEAR).filter(ImageFilter.GaussianBlur(1.1))
    a = np.asarray(img, dtype=np.float32) / 255.0
    img.save(os.path.join(TEX, 'mars_wisps_4k.jpg'), quality=95, subsampling=0)
    print('Saved mars_wisps_4k.jpg; alpha pct 25/50/75/90/95/99:',
          [round(float(np.percentile(a, p)), 3) for p in (25, 50, 75, 90, 95, 99)])

    img.resize((1600, 800), Image.BILINEAR).save(os.path.join(R, 'assets_dl', 'debug_alpha_direct.png'))

    day = Image.open(os.path.join(TEX, '8k_mars.jpg')).convert('RGB')
    d_small = np.asarray(day.resize((1600, 800), Image.BILINEAR), dtype=np.float32) / 255.0
    a_small = np.asarray(img.resize((1600, 800), Image.BILINEAR), dtype=np.float32) / 255.0
    lin_d = np.power(d_small, 2.2)
    ice_lin = np.power(np.array([0.93, 0.97, 1.0]), 2.2)
    comp = ice_lin[None, None, :] * a_small[:, :, None] + lin_d * (1.0 - a_small[:, :, None])
    comp_s = np.power(np.clip(comp, 0, 1), 1 / 2.2)
    Image.fromarray((comp_s * 255).astype(np.uint8)).save(os.path.join(R, 'assets_dl', 'mars_wisps_sim_v2.jpg'), quality=92)
    print('Saved sim preview v3')


if __name__ == '__main__':
    main()
