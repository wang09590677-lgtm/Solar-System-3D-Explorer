import os, re
from PIL import Image, ImageDraw, ImageStat, ImageFile
ImageFile.LOAD_TRUNCATED_IMAGES = True

# 1. FBX strings for venus
b = open('行星_动态16K/金星.fbx', 'rb').read()
strs = re.findall(rb'[ -~]{4,120}', b)
hits = [s.decode('latin1') for s in strs if re.search(rb'png|jpg|jpeg|fbm|tif|tga|Texture|Video|Filename|RelPath', s, re.I)]
print('venus fbx hits:', hits[:40], 'total', len(hits))
# check FBX materials properties for venus (parse binary node names roughly)
mnames = [s.decode('latin1') for s in re.findall(rb'[ -~]{4,60}', b) if b'Material' in s or b'Phong' in s or b'Diffuse' in s]
print('venus fbx mat strings:', mnames[:20])

# 2. texture survey sheets (split into 2 sheets of 9 for legibility)
groups = [
    [
        'textures/saturn_cassini_4k.jpg', 'textures/8k_saturn.jpg', 'assets_dl/hires/saturn.jpg',
        'textures/venus_clouds_sss_4k.jpg', 'textures/venus_clouds_4k.jpg', 'assets_dl/hires/venus.jpg',
        'assets_dl/sss/4k_venus_atmosphere.jpg', 'textures/2k_saturn.jpg', 'textures/saturn_bands_4k.jpg',
    ],
    [
        'textures/pluto_8k.jpg', 'assets_dl/hires/pluto_new.jpg', 'textures/moons/pluto.jpg',
        'textures/neptune_4k.jpg', 'textures/2k_neptune.jpg', 'assets_dl/2k_neptune.jpg',
        'textures/earth_night_4k.jpg', 'textures/8k_earth_nightmap.jpg', 'textures/earth_clouds_4k.jpg',
    ],
]
for gi, cands in enumerate(groups):
    W, H, cols = 640, 360, 3
    rows = (len(cands) + cols - 1) // cols
    sh = Image.new('RGB', (cols * W, rows * (H + 24)), (18, 18, 18))
    dr = ImageDraw.Draw(sh)
    for i, p in enumerate(cands):
        if not os.path.exists(p):
            print('missing', p)
            continue
        im = Image.open(p).convert('RGB')
        sz = im.size
        st = ImageStat.Stat(im)
        print(p.ljust(40), sz, 'mean=', [round(x, 1) for x in st.mean])
        im.thumbnail((W, H))
        x, y = (i % cols) * W, (i // cols) * (H + 24)
        sh.paste(im, (x, y + 24))
        dr.text((x + 6, y + 5), f'{p} {sz}', fill=(255, 220, 90))
    sh.save(f'assets_dl/tex_survey_{gi+1}.jpg', quality=90)
print('survey saved')
