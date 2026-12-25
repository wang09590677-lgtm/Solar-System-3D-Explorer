# -*- coding: utf-8 -*-
import re
import io
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def patch_entry(text, entry_id, updates):
    # find "  <id>: {" at line start inside object literal
    pat = re.compile(r"(\n  " + re.escape(entry_id) + r": \{)(.*?)(?=\n  [a-zA-Z0-9_]+: \{|\n\};)", re.S)
    m = pat.search(text)
    if not m:
        raise RuntimeError('entry not found: ' + entry_id)
    head, body = m.group(1), m.group(2)
    for k, v in updates.items():
        kre = re.compile(r"(\b" + k + r"\s*:\s*)(?:'[^']*'|true|false)")
        if not kre.search(body):
            # insert after head
            body = body + ("\n    %s: %s," % (k, v if isinstance(v, bool) else "'%s'" % v))
        else:
            val = ('true' if v else 'false') if isinstance(v, bool) else ("'%s'" % v)
            body = kre.sub(lambda mm: mm.group(1) + val, body, count=1)
    return text[:m.start()] + head + body + text[m.end():]


mp = os.path.join(ROOT, 'src', 'info', 'moons.js')
s = io.open(mp, encoding='utf-8').read()

updates = {
    'phobos': {'photo': 'textures/moons/phobos_photo.jpg', 'isBody': False,
               'credit': '实拍影像：ESA / DLR / FU Berlin · 火星快车 HRSC（PIA10367，不规则外形实拍）'},
    'deimos': {'photo': 'textures/moons/deimos_photo.jpg', 'isBody': False,
               'credit': '实拍影像：NASA / JPL · 海盗 2 号轨道器（PIA11826）'},
    'amalthea': {'photo': 'textures/moons/amalthea_photo.jpg', 'isBody': False,
                 'credit': '实拍影像：NASA / JPL · 伽利略号（PIA01073，木卫五真实不规则外形）'},
    'titania': {'photo': 'textures/moons/titania_photo.jpg', 'isBody': False,
                'credit': '实拍影像：NASA / JPL · 旅行者 2 号（PIA01979）'},
    'oberon': {'photo': 'textures/moons/oberon_photo.jpg', 'isBody': False,
               'credit': '实拍影像：NASA / JPL · 旅行者 2 号（PIA00034）'},
    'ariel': {'photo': 'textures/moons/ariel_sphere.jpg', 'isBody': False,
              'credit': '表面合成预览：NASA / JPL · 旅行者 2 号拼接贴图球面渲染（与主场景贴图一致）'},
    'io': {'photo': 'textures/moons/io_sphere.jpg', 'isBody': False,
           'credit': '表面合成预览：NASA / JPL · 伽利略号全球彩色拼接（PIA00585）'},
    'europa': {'photo': 'textures/moons/europa_sphere.jpg', 'isBody': False,
               'credit': '表面合成预览：NASA / JPL · 伽利略号彩色线状地形拼接'},
    'ganymede': {'photo': 'textures/moons/ganymede_sphere.jpg', 'isBody': False,
                 'credit': '表面合成预览：NASA / JPL · 伽利略号与旅行者全球拼接'},
    'titan': {'photo': 'textures/moons/titan_sphere.jpg', 'isBody': False,
              'credit': '表面合成预览：NASA / JPL-Caltech / ASI · 卡西尼号 VIMS 红外全球图 + 大气暖色调'},
    'rhea': {'photo': 'textures/moons/rhea_sphere.jpg', 'isBody': False,
             'credit': '表面合成预览：NASA / JPL-Caltech / SSI · 卡西尼号'},
    'enceladus': {'photo': 'textures/moons/enceladus_sphere.jpg', 'isBody': False,
                  'credit': '表面合成预览：NASA / JPL-Caltech / SSI · 卡西尼号（可见南极虎斑条纹）'},
    'miranda': {'photo': 'textures/moons/miranda.png', 'isBody': False,
                'credit': '影像：NASA / JPL · 旅行者 2 号'},
    'umbriel': {'photo': 'textures/moons/umbriel.jpg', 'isBody': False},
}
# For miranda/umbriel, keep original photo (they exist and work); don't override miranda's existing photo if already fine
for k, upd in updates.items():
    if k in ('miranda', 'umbriel'):
        continue
    s = patch_entry(s, k, upd)
io.open(mp, 'w', encoding='utf-8', newline='\n').write(s)
print('moons.js updated')

pp = os.path.join(ROOT, 'src', 'info', 'planets.js')
p = io.open(pp, encoding='utf-8').read()
p = patch_entry(p, 'pluto', {'photo': 'textures/moons/pluto_sphere.jpg', 'isBody': False,
                             'credit': '表面合成预览：NASA / JHUAPL / SwRI · 新视野号全球彩色拼接（与主场景贴图一致）'})
io.open(pp, 'w', encoding='utf-8', newline='\n').write(p)
print('planets.js pluto updated')
