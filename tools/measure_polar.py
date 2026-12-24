import os
import numpy as np
from PIL import Image, ImageDraw

ROOT = r'D:\自研游戏\太阳系'
pol_dir = os.path.join(ROOT, 'assets_dl', 'saturn_polar')

im_path = os.path.join(pol_dir, 'PIA21611_nat_right.png')
if not os.path.exists(im_path):
    im0 = Image.open(os.path.join(pol_dir, 'PIA21611_orig.jpg')).crop((1024, 0, 2048, 1024))
    im0.save(im_path)

im = np.asarray(Image.open(im_path).convert('RGB'), dtype=np.float32)
sub = im[380:650, 370:650]
score = (sub[:, :, 2] - sub[:, :, 0])
mask = score > np.percentile(score, 97)
ys, xs = np.nonzero(mask)
cx, cy = float(xs.mean() + 370), float(ys.mean() + 380)
r_eye = float(np.sqrt(len(xs) / np.pi))
print(f'eye center=({cx:.1f}, {cy:.1f}) eye r_px={r_eye:.1f}')

H, W = im.shape[:2]
yy, xx = np.mgrid[0:H, 0:W]
rr = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
lum = im.mean(axis=2)
for r0 in range(0, 620, 20):
    sel = (rr >= r0) & (rr < r0 + 20)
    print(f'r={r0:3d} lum={lum[sel].mean():.1f} std={lum[sel].std():.2f}')

s = Image.open(os.path.join(pol_dir, 'PIA11214_orig.jpg')).convert('L')
bot = s.crop((0, 690, 1754, 1456)).convert('RGB')
d = ImageDraw.Draw(bot)
for x in range(0, bot.width, 100):
    d.line([(x, 0), (x, 26)], fill=(255, 0, 0), width=3)
    d.text((x + 2, 28), str(x), fill=(255, 0, 0))
for y in range(0, bot.height, 100):
    d.line([(0, y), (36, y)], fill=(255, 0, 0), width=3)
    d.text((40, y + 2), str(y), fill=(255, 0, 0))
bot.save(os.path.join(pol_dir, 'PIA11214_bot_grid.jpg'), quality=90)
print('saved grid')
