from PIL import Image, ImageDraw
import os
R = r'D:\自研游戏\太阳系'
names = ['v_earth_day', 'v_mars', 'v_venus', 'v_neptune_rings2',
         'v_phobos_wheel', 'v_deimos_wheel', 'v_proteus', 'v_saturn_north2']
sh = Image.new('RGB', (2400, 3120), (12, 12, 14))
dr = ImageDraw.Draw(sh)
for i, n in enumerate(names):
    im = Image.open(os.path.join(R, 'shots', 'verify4', f'{n}.png')).convert('RGB')
    im.thumbnail((1190, 740))
    x, y = (i % 2) * 1200, (i // 2) * 780
    sh.paste(im, (x, y + 28))
    dr.text((x + 12, y + 7), n, fill=(255, 220, 90))
sh.crop((0, 0, 2400, 1560)).save(os.path.join(R, 'assets_dl', 'v4_sheet_a.jpg'), quality=90)
sh.crop((0, 1560, 2400, 3120)).save(os.path.join(R, 'assets_dl', 'v4_sheet_b.jpg'), quality=90)
print('v4 sheets saved')
