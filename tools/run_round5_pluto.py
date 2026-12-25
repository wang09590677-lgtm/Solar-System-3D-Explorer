# -*- coding: utf-8 -*-
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import round5_textures as r
from PIL import Image, ImageDraw

r.build_pluto()
r.build_photos()
M, T = r.MOONS, r.TEX
thumbs = [
    ('io.jpg', os.path.join(M, 'io.jpg')), ('io_sphere.jpg', os.path.join(M, 'io_sphere.jpg')),
    ('europa.jpg', os.path.join(M, 'europa.jpg')), ('europa_sphere.jpg', os.path.join(M, 'europa_sphere.jpg')),
    ('ganymede.jpg', os.path.join(M, 'ganymede.jpg')), ('ganymede_sphere.jpg', os.path.join(M, 'ganymede_sphere.jpg')),
    ('titan.jpg', os.path.join(M, 'titan.jpg')), ('titan_sphere.jpg', os.path.join(M, 'titan_sphere.jpg')),
    ('rhea.jpg', os.path.join(M, 'rhea.jpg')), ('enceladus.jpg', os.path.join(M, 'enceladus.jpg')),
    ('pluto_nh_4k.jpg', os.path.join(T, 'pluto_nh_4k.jpg')), ('pluto_sphere.jpg', os.path.join(M, 'pluto_sphere.jpg')),
] + [(n + '.jpg', os.path.join(M, n + '.jpg')) for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']] \
  + [(n, os.path.join(M, n + '.jpg')) for n in ['phobos_photo', 'deimos_photo', 'amalthea_photo', 'titania_photo', 'oberon_photo']]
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
out = os.path.join(r.ROOT, 'assets_dl', 'round5_tex_sheet.jpg')
sheet.save(out, quality=88)
print('sheet ok', out, sheet.size)
