"""Warm up Saturn's north polar cap so the Cassini hexagon matches the surrounding golden bands."""
from PIL import Image
import numpy as np

p = r'D:\自研游戏\太阳系\textures\saturn_cassini_4k.jpg'
im = Image.open(p).convert('RGB')
a = np.asarray(im).astype(np.float32)
h, w, _ = a.shape
y_end = int(h * 0.145)
polar = a[:y_end].mean(axis=(0, 1))
band = a[y_end:int(h * 0.20)].mean(axis=(0, 1))
gain = band / polar
gain = np.clip(gain, 0.90, 1.35)
print('polar', polar.round(1), 'band', band.round(1), 'gain', gain.round(3))
ys = np.arange(y_end, dtype=np.float32) / y_end
wt = (1.0 - ys) ** 0.6  # full correction at pole, fading out at the seam
for c in range(3):
    a[:y_end, :, c] *= (1.0 + (gain[c] - 1.0) * wt)[:, None]
a = np.clip(a, 0, 255).astype(np.uint8)
Image.fromarray(a).save(p, quality=95, subsampling=0)
print('saved', p)
