# -*- coding: utf-8 -*-
"""
把 models/planets/*.glb 的球面网格换成低面数等距圆柱球，保持 UV 约定 / 材质 / 贴图完全不变。

背景：FBX 转来的 7 颗行星本体每个 11.8 万 ~ 34.9 万顶点（23 万 ~ 70 万三角），
      全景下 7 颗合计 170 万三角，是整场景三角数的大头；而行星本体就是一颗球，
      纹理细节全在 4K/8K 贴图上 —— 128×72 的球（1.8 万三角）肉眼无差别。

实测原 GLB 的 UV 约定（对 4 颗行星采样拟合，最大误差 0.003）：
    u = atan2(x, z) / 2π            (mod 1)
    v = 0.5 − asin(y/r) / π         (北极 v=0，南极 v=1)
    y 方向按原包围盒做扁率压缩（土星 0.902 / 天王星 0.971 / 海王星 0.980）

用法：python tools/slim_planet_glbs.py [W H]
"""
import json
import math
import os
import shutil
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_io import read_glb, write_glb  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
PLANET_DIR = os.path.join(ROOT, 'models', 'planets')
BACKUP_DIR = os.path.join(ROOT, 'assets_dl', 'glb_backup', 'planets')
IDS = ['mercury', 'venus', 'earth', 'mars', 'saturn', 'uranus', 'neptune']


def build_sphere(W, H, flatten_y):
    """返回 (pos_bytes, norm_bytes, uv_bytes, idx_bytes, vcount, icount, bbox)。"""
    pos = []
    nrm = []
    uv = []
    for iv in range(H + 1):
        v = iv / H
        lat = (0.5 - v) * math.pi
        cl = math.cos(lat)
        sy = math.sin(lat)
        for iu in range(W + 1):
            u = iu / W
            a = 2.0 * math.pi * u
            x = math.sin(a) * cl
            z = math.cos(a) * cl
            y = sy * flatten_y
            pos.append((x, y, z))
            l = math.sqrt(x * x + y * y + z * z) or 1.0
            nrm.append((x / l, y / l, z / l))
            uv.append((u, v))
    idx = []
    for iv in range(H):
        for iu in range(W):
            a = iv * (W + 1) + iu
            b = a + 1
            c = a + (W + 1)
            d = c + 1
            idx.extend((a, c, b, b, c, d))
    pb = b''.join(struct.pack('<fff', *p) for p in pos)
    nb = b''.join(struct.pack('<fff', *n) for n in nrm)
    ub = b''.join(struct.pack('<ff', *t) for t in uv)
    ib = b''.join(struct.pack('<H', i) for i in idx)
    xs = [p[0] for p in pos]
    ys = [p[1] for p in pos]
    zs = [p[2] for p in pos]
    bbox = ([min(xs), min(ys), min(zs)], [max(xs), max(ys), max(zs)])
    return pb, nb, ub, ib, len(pos), len(idx), bbox


def pad4(b):
    while len(b) % 4:
        b += b'\x00'
    return b


def slim(pid, W, H):
    path = os.path.join(PLANET_DIR, pid + '.glb')
    js, bin_ = read_glb(path)
    pr = js['meshes'][0]['primitives'][0]
    acc = js['accessors']
    pos_acc = acc[pr['attributes']['POSITION']]
    max_y = abs(pos_acc['max'][1])
    min_y = abs(pos_acc['min'][1])
    flatten = max(max_y, min_y)

    # 取出图片数据（原 bufferViews 里非几何的那个 = 图片）
    img_bv_idx = js['images'][0]['bufferView']
    bv = js['bufferViews'][img_bv_idx]
    img_bytes = bytes(bin_[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']])

    pb, nb, ub, ib, vcount, icount, bbox = build_sphere(W, H, flatten)
    assert vcount < 65536, 'index 需要 uint32'

    chunks = [pad4(pb), pad4(nb), pad4(ub), pad4(ib), pad4(img_bytes)]
    views = []
    off = 0
    for i, ch in enumerate(chunks):
        v = {'buffer': 0, 'byteOffset': off, 'byteLength': len(ch)}
        if i < 4:
            v['target'] = 34962 if i < 3 else 34963
        views.append(v)
        off += len(ch)
    new_bin = bytearray(b''.join(chunks))

    new_acc = [
        {'bufferView': 0, 'componentType': 5126, 'count': vcount, 'type': 'VEC3',
         'min': bbox[0], 'max': bbox[1]},
        {'bufferView': 1, 'componentType': 5126, 'count': vcount, 'type': 'VEC3'},
        {'bufferView': 2, 'componentType': 5126, 'count': vcount, 'type': 'VEC2'},
        {'bufferView': 3, 'componentType': 5123, 'count': icount, 'type': 'SCALAR'},
    ]
    js['accessors'] = new_acc
    js['bufferViews'] = views
    js['buffers'] = [{'byteLength': len(new_bin)}]
    pr['attributes'] = {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2}
    pr['indices'] = 3
    js['images'][0]['bufferView'] = 4
    # 去掉可能残留的 extensions 引用
    js.pop('extensionsUsed', None)
    js.pop('extensionsRequired', None)

    os.makedirs(BACKUP_DIR, exist_ok=True)
    bak = os.path.join(BACKUP_DIR, pid + '.glb')
    if not os.path.exists(bak):
        shutil.copy2(path, bak)
    total = write_glb(path, js, new_bin)
    print('%-8s flatten=%.5f verts=%d tris=%d  %d -> %d bytes (%.1f MB -> %.1f MB)' % (
        pid, flatten, vcount, icount // 3, os.path.getsize(bak), total,
        os.path.getsize(bak) / 1e6, total / 1e6))


if __name__ == '__main__':
    W = int(sys.argv[1]) if len(sys.argv) > 1 else 128
    H = int(sys.argv[2]) if len(sys.argv) > 2 else 72
    for pid in IDS:
        slim(pid, W, H)
