#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""勘察第二轮：节点变换 / 贴图尺寸 / 球体极点轴向。"""
import os
import sys
import io
import math
import struct

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fbx_to_glb import parse_fbx, clean_name, props70  # noqa: E402
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRCDIR = os.path.join(ROOT, '行星_动态16K')

NAMES = ['水星', '金星', '地球', '火星', '土星', '天王星', '海王星']


def get_arr(node, name):
    c = node.child(name)
    if c and c.props:
        return c.props[0][1]
    return None


for name in NAMES:
    path = os.path.join(SRCDIR, name + '.fbx')
    nodes, ver = parse_fbx(path)
    print('=' * 76)
    print(name)
    # 贴图尺寸
    for n in nodes:
        if n.name != 'Video':
            continue
        fn = clean_name(n.first('S') or '')
        for c in n.children:
            if c.name != 'Content':
                continue
            for t, v in c.props:
                if t == 'R' and v[:8] == b'\x89PNG\r\n\x1a\n':
                    im = Image.open(io.BytesIO(v))
                    print(f'   tex {fn:32s} {im.size} {im.mode} {len(v)/1048576:.1f}MB')
    # Model 变换
    for n in nodes:
        if n.name != 'Model':
            continue
        nm = clean_name(n.first('S') or '')
        p = props70(n)
        print(f'   model {nm:24s} T={p.get("Lcl Translation")} R={p.get("Lcl Rotation")} S={p.get("Lcl Scaling")}')
    # 最大网格：包围盒 + 极点 uv
    geos = [n for n in nodes if n.name == 'Geometry']
    for g in geos:
        verts = get_arr(g, 'Vertices')
        idxs = get_arr(g, 'PolygonVertexIndex')
        if not verts or not idxs:
            continue
        ntri = sum(1 for v in idxs if v < 0)
        nv = len(verts) // 3
        xs = verts[0::3]
        ys = verts[1::3]
        zs = verts[2::3]
        bb = (max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))
        # uv
        uv = None
        uvidx = None
        for c in g.children:
            if c.name == 'LayerElementUV':
                for cc in c.children:
                    if cc.name == 'Coordinates' and cc.props:
                        uv = cc.props[0][1]
                    elif cc.name == 'UVIndex' and cc.props:
                        uvidx = cc.props[0][1]
        pole = ''
        if uv and len(uv) >= 2:
            nuv = len(uv) // 2
            vs = [uv[i * 2 + 1] for i in range(nuv)]
            imin = min(range(nuv), key=lambda i: vs[i])
            imax = max(range(nuv), key=lambda i: vs[i])
            def vec(i):
                if i * 3 + 2 < len(verts):
                    return (verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2])
                return None
            pole = f' vmin@{vec(imin)} vmax@{vec(imax)}'
        print(f'   geo {clean_name(g.first("S") or "")[:22]:24s} nv={nv:7d} tri={ntri:7d} '
              f'bb=({bb[0]:.4f},{bb[1]:.4f},{bb[2]:.4f}){pole}')
