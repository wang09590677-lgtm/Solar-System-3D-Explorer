#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""只读勘察：统计每个行星 FBX 的网格数 / 顶点数 / 贴图 / 动画。"""
import os
import sys
import struct
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fbx_to_glb import parse_fbx, clean_name, props70  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRCDIR = os.path.join(ROOT, '行星_动态16K')

NAMES = ['水星', '金星', '地球', '火星', '土星', '天王星', '海王星', '木星', '月球', '太阳']

for name in NAMES:
    path = os.path.join(SRCDIR, name + '.fbx')
    if not os.path.exists(path):
        continue
    size_mb = os.path.getsize(path) / 1048576
    nodes, ver = parse_fbx(path)
    geos = [n for n in nodes if n.name == 'Geometry']
    total_tri = 0
    detail = []
    for g in geos:
        idxs = None
        verts = None
        for c in g.children:
            if c.name == 'PolygonVertexIndex' and c.props:
                idxs = c.props[0][1]
            elif c.name == 'Vertices' and c.props:
                verts = c.props[0][1]
        if not idxs:
            continue
        ntri = sum(1 for v in idxs if v < 0)
        nvert = (len(verts) // 3) if verts else 0
        total_tri += ntri
        detail.append((clean_name(g.first('S') or ''), nvert, ntri))
    vids = []
    for n in nodes:
        if n.name == 'Video':
            fn = clean_name(n.first('S') or '')
            if fn:
                vids.append(fn)
    models = [clean_name(n.first('S') or '') for n in nodes if n.name == 'Model']
    print('=' * 70)
    print(f'{name}  {size_mb:.1f}MB  ver={ver}  nodes={len(nodes)}  geo={len(geos)}  tri={total_tri}')
    print('  models:', len(models), models[:12])
    print('  videos:', vids)
    for nm, nv, nt in sorted(detail, key=lambda x: -x[2])[:10]:
        print(f'    - {nm[:40]:42s} verts={nv:8d} tris={nt:8d}')
