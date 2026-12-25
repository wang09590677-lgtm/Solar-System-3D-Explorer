import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import round5_fix5 as r
from PIL import Image, ImageDraw

g = {}
for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']:
    g[n] = r.fill_grey_mono(n)
r.save_jpg(os.path.join(r.MOONS, 'ariel_sphere.jpg'), r.render_globe(g['ariel'], 1024, boost=1.08), 92)
M, T = r.MOONS, r.ROOT
items = [
    ('io.jpg', os.path.join(M, 'io.jpg')), ('io_sphere.jpg', os.path.join(M, 'io_sphere.jpg')),
    ('pluto_nh_4k.jpg', os.path.join(r.ROOT, 'textures', 'pluto_nh_4k.jpg')), ('pluto_sphere.jpg', os.path.join(M, 'pluto_sphere.jpg')),
] + [(n + '.jpg', os.path.join(M, n + '.jpg')) for n in ['ariel', 'titania', 'oberon', 'miranda', 'umbriel', 'triton']]
W, H = 480, 250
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
sheet.save(os.path.join(r.ROOT, 'assets_dl', 'round5_fix5_sheet.jpg'), quality=88)
print('SHEET OK')
