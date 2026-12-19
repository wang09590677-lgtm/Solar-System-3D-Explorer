#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把「行星_动态16K/*.fbx」里的**星体本体**转成 Web 可用的 GLB。

为什么不在浏览器里直接跑 FBXLoader：
  · 7 个文件合计 178MB，JS 侧解析要几十秒 + 几百 MB 临时内存；
  · 这些 FBX 的几何是 double 精度 + 4K/8K 未压缩 PNG，全是浪费。

只取「看得见的那一个球」：
  水星 Mercury / 金星 Venus surface / 地球 Earth / 火星 Mars
  土星 Saturn / 天王星 Uranus / 海王星 Neptune
（Clouds、Venus atmosphere、Rings 都不取 —— 云和大气由现有动态层负责，
  环由 src/saturn-ring.js 的卡西尼剖面负责，比 FBX 里的环贴图好得多。）

输出：models/planets/<id>.glb  —— 几何 + 内嵌 JPEG，一个文件自包含。

三个必须自动判定的量（不能硬编码，FBX 的约定太乱）：
  ① 极点轴向：有的网格几何体本身是 Y-up，有的靠节点 -90°X 旋转转成 Y-up。
     统一按「UV 的 v 与哪个坐标轴相关性最强」反推极点方向，再转到 +Y。
  ② v 方向：glTF 的 uv 原点在**左上**（flipY=false），而 FBX/Blender 的 v 从下往上。
     所以北半球必须落在 v≈0。判定后必要时做 v' = 1-v。
  ③ 赤道半径：按变换后的 maxX 归一化到 1.0 —— 这样上层只要 mesh.scale=r 即可，
     而且土星/天王星/海王星的**扁率**（节点 Z 缩放 0.902/0.971/0.98）被保留下来。
"""
import io
import json
import math
import os
import struct
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fbx_to_glb import parse_fbx, clean_name, props70, trs_matrix, triangulate, pad4  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRCDIR = os.path.join(ROOT, '行星_动态16K')
OUTDIR = os.path.join(ROOT, 'models', 'planets')

# id, FBX 文件名, 取哪个 Model 当本体, 用哪张贴图, 贴图最长边上限
PLANETS = [
    ('mercury', '水星',   'Mercury',        '水星_surf.png',        4096),
    ('venus',   '金星',   'Venus surface',  '金星_surf.png',        4096),
    ('earth',   '地球',   'Earth',          'earth_color_day.png',  8192),
    ('mars',    '火星',   'Mars',           '火星_surf.png',        4096),
    ('saturn',  '土星',   'Saturn',         '土星_surf.png',        4096),
    ('uranus',  '天王星', 'Uranus',         '天王星_surf.png',      4096),
    ('neptune', '海王星', 'Neptune',        '海王星_surf.png',      4096),
]


def get_arr(node, name):
    c = node.child(name)
    if c and c.props and c.props[0][0] == 'a':
        return c.props[0][1]
    return None


def get_str(node, name):
    c = node.child(name)
    if c and c.props and c.props[0][0] == 'S':
        return clean_name(c.props[0][1])
    return None


# ─────────────────────── 贴图 ───────────────────────

def grab_texture(nodes, fname, max_edge):
    for n in nodes:
        if n.name != 'Video':
            continue
        if clean_name(n.first('S') or '') != fname:
            continue
        for c in n.children:
            if c.name != 'Content':
                continue
            for t, v in c.props:
                if t == 'R' and v[:4] == b'\x89PNG':
                    im = Image.open(io.BytesIO(v)).convert('RGB')
                    if max(im.size) > max_edge:
                        h = max_edge // 2
                        im = im.resize((max_edge, h), Image.LANCZOS)
                    buf = io.BytesIO()
                    im.save(buf, 'JPEG', quality=90, optimize=True, subsampling=1)
                    print(f'   tex {fname} {im.size} -> {len(buf.getvalue())/1048576:.2f}MB')
                    return buf.getvalue()
    raise RuntimeError('texture not found: ' + fname)


# ─────────────────────── 几何 ───────────────────────

def mat3_mul(a, b):
    return [a[0]*b[0]+a[1]*b[3]+a[2]*b[6], a[0]*b[1]+a[1]*b[4]+a[2]*b[7], a[0]*b[2]+a[1]*b[5]+a[2]*b[8],
            a[3]*b[0]+a[4]*b[3]+a[5]*b[6], a[3]*b[1]+a[4]*b[4]+a[5]*b[7], a[3]*b[2]+a[4]*b[5]+a[5]*b[8],
            a[6]*b[0]+a[7]*b[3]+a[8]*b[6], a[6]*b[1]+a[7]*b[4]+a[8]*b[7], a[6]*b[2]+a[7]*b[5]+a[8]*b[8]]


def mat3_apply(m, v):
    x, y, z = v
    return (m[0]*x+m[1]*y+m[2]*z, m[3]*x+m[4]*y+m[5]*z, m[6]*x+m[7]*y+m[8]*z)


def mat3_from_4x4(m):
    # trs_matrix 是行主序 [m00 m01 m02 0, m10 ... , 0 0 0 1]，最后一列是平移
    return [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]


def mat3_inv_transpose(m):
    a, b, c, d, e, f, g, h, i = m
    det = a*(e*i-f*h) - b*(d*i-f*g) + c*(d*h-e*g)
    if abs(det) < 1e-12:
        return [1, 0, 0, 0, 1, 0, 0, 0, 1]
    inv = [(e*i-f*h)/det, (c*h-b*i)/det, (b*f-c*e)/det,
           (f*g-d*i)/det, (a*i-c*g)/det, (c*d-a*f)/det,
           (d*h-e*g)/det, (b*g-a*h)/det, (a*e-b*d)/det]
    # inv 已是 M⁻¹（行主序）；再转置 → 列主序写回行主序
    return [inv[0], inv[3], inv[6], inv[1], inv[4], inv[7], inv[2], inv[5], inv[8]]


def axis_rotation(src, dst):
    """构造把单位向量 src 转到 dst 的最小旋转矩阵（3x3 行主序）。"""
    ax = (src[1]*dst[2]-src[2]*dst[1], src[2]*dst[0]-src[0]*dst[2], src[0]*dst[1]-src[1]*dst[0])
    s = math.sqrt(sum(v*v for v in ax))
    c = sum(src[i]*dst[i] for i in range(3))
    if s < 1e-9:
        if c > 0:
            return [1, 0, 0, 0, 1, 0, 0, 0, 1]
        # 反向：绕任一垂直轴转 180°
        p = (1, 0, 0) if abs(src[0]) < 0.9 else (0, 1, 0)
        ax = (src[1]*p[2]-src[2]*p[1], src[2]*p[0]-src[0]*p[2], src[0]*p[1]-src[1]*p[0])
        s = math.sqrt(sum(v*v for v in ax))
        ax = (ax[0]/s, ax[1]/s, ax[2]/s)
        return [2*ax[0]*ax[0]-1, 2*ax[0]*ax[1], 2*ax[0]*ax[2],
                2*ax[0]*ax[1], 2*ax[1]*ax[1]-1, 2*ax[1]*ax[2],
                2*ax[0]*ax[2], 2*ax[1]*ax[2], 2*ax[2]*ax[2]-1]
    ax = (ax[0]/s, ax[1]/s, ax[2]/s)
    K = [0, -ax[2], ax[1], ax[2], 0, -ax[0], -ax[1], ax[0], 0]
    K2 = mat3_mul(K, K)
    f = 1 - c
    return [K2[i]*f + K[i]*s + (1 if i in (0, 4, 8) else 0) for i in range(9)]


def build_planet(pid, fname, model_name, tex_name, max_edge):
    path = os.path.join(SRCDIR, fname + '.fbx')
    print(f'== {pid}  ({os.path.getsize(path)/1048576:.1f}MB)')
    nodes, ver = parse_fbx(path)

    byid = {}
    for n in nodes:
        if n.props and n.props[0][0] == 'L':
            byid.setdefault(n.props[0][1], n)

    # 连接表：Model ← Geometry
    parent_of, geo_of = {}, {}
    for n in nodes:
        if n.name != 'C':
            continue
        vals = [v for t, v in n.props]
        if len(vals) < 3 or vals[0] != 'OO':
            continue
        child, par = vals[1], vals[2]
        parent_of[child] = par
        cn, pn = byid.get(child), byid.get(par)
        if not cn or not pn:
            continue
        if cn.name == 'Geometry' and pn.name == 'Model':
            geo_of[par] = child

    target_mid = None
    for mid, n in byid.items():
        if n.name == 'Model' and clean_name(n.first('S') or '') == model_name:
            target_mid = mid
            break
    if target_mid is None:
        raise RuntimeError(f'Model 未找到: {model_name}')
    gid = geo_of.get(target_mid)
    geo = byid.get(gid)
    print(f'   model={model_name} geo={clean_name(geo.first("S") or "")}')

    verts = get_arr(geo, 'Vertices')
    pvi = get_arr(geo, 'PolygonVertexIndex')
    if not verts or not pvi:
        raise RuntimeError('no geometry')

    # ── 法线 ──
    norms = norm_idx = None
    norm_map = 'ByVertice'
    for c in geo.children:
        if c.name != 'LayerElementNormal':
            continue
        norms = get_arr(c, 'Normals')
        norm_idx = get_arr(c, 'NormalsIndex')
        norm_map = get_str(c, 'MappingInformationType') or 'ByVertice'
    # ── UV ──
    uv = uv_idx = None
    uv_map = 'ByPolygonVertex'
    for c in geo.children:
        if c.name != 'LayerElementUV':
            continue
        uv = get_arr(c, 'UV') or get_arr(c, 'Coordinates')
        uv_idx = get_arr(c, 'UVIndex')
        uv_map = get_str(c, 'MappingInformationType') or 'ByPolygonVertex'
    if not uv:
        raise RuntimeError('no uv')

    # 多边形 → 三角形（保留原始密度，不抽稀）
    #
    # ⚠️ 不能直接用 fbx_to_glb.triangulate()：它只返回顶点号，
    #    而 UV 是 ByPolygonVertex 的，必须保留「这个角落在原始 PolygonVertexIndex
    #    里的位置」才能查到 UVIndex。四边形三角化后 corner 数从 4 变 6，
    #    下标一旦错位，整张贴图就会斜着糊掉。
    tris = []          # [(顶点号, 原始corner下标), ...] 每 3 个一个三角形
    poly = []
    for ci, v in enumerate(pvi):
        if v < 0:
            poly.append((~v, ci))
            for i in range(1, len(poly) - 1):
                tris.extend((poly[0], poly[i], poly[i + 1]))
            poly = []
        else:
            poly.append((v, ci))
    if len(poly) >= 3:
        for i in range(1, len(poly) - 1):
            tris.extend((poly[0], poly[i], poly[i + 1]))
    print(f'   verts={len(verts)//3} corners={len(pvi)} tris={len(tris)//3}')

    # ── 节点变换（含扁率缩放）──
    vals = props70(byid[target_mid])
    m4 = trs_matrix(vals.get('Lcl Translation', [0, 0, 0]),
                    vals.get('Lcl Rotation', [0, 0, 0]),
                    vals.get('Lcl Scaling', [1, 1, 1]))
    M = mat3_from_4x4(m4)
    print(f'   node R={vals.get("Lcl Rotation")} S={vals.get("Lcl Scaling")}')

    def xf(v):
        return mat3_apply(M, v)

    # ── ① 极点轴向：用「顶点平均 v」与各轴的相关系数反推 ──
    acc_v = [0.0] * (len(verts) // 3)
    acc_n = [0] * (len(verts) // 3)
    for vid, corner in tris:
        if vid >= len(acc_v):
            continue
        j = uv_idx[corner] if (uv_idx and corner < len(uv_idx)) else corner
        if j * 2 + 1 < len(uv):
            acc_v[vid] += uv[j * 2 + 1]
            acc_n[vid] += 1
    pts = []
    for i, cnt in enumerate(acc_n):
        if cnt:
            pts.append((verts[i*3], verts[i*3+1], verts[i*3+2], acc_v[i] / cnt))
    mean_v = sum(p[3] for p in pts) / len(pts)
    var_v = sum((p[3]-mean_v)**2 for p in pts) / len(pts)
    corr = []
    for k in range(3):
        xs = [p[k] for p in pts]
        mx = sum(xs) / len(xs)
        cov = sum((xs[i]-mx)*(pts[i][3]-mean_v) for i in range(len(pts))) / len(pts)
        vx = sum((x-mx)**2 for x in xs) / len(xs)
        corr.append(cov / math.sqrt(vx * var_v) if vx > 0 and var_v > 0 else 0.0)
    print(f'   corr(v, x/y/z) = {corr[0]:+.3f} {corr[1]:+.3f} {corr[2]:+.3f}')

    # 极点轴 = |corr| 最大的那根，符号取 corr 的正负（v 增大的方向）
    k = max(range(3), key=lambda i: abs(corr[i]))
    pole_local = [0.0, 0.0, 0.0]
    pole_local[k] = 1.0 if corr[k] > 0 else -1.0
    # 换到节点变换后的世界方向
    pole_world = xf(pole_local)
    n = math.sqrt(sum(c*c for c in pole_world)) or 1.0
    pole_world = [c/n for c in pole_world]
    print(f'   pole_local={pole_local} -> world=({pole_world[0]:+.2f},{pole_world[1]:+.2f},{pole_world[2]:+.2f})')

    # ⚠️ 符号别搞反：Blender/FBX 的 v 是「从下往上」，v=1 在图片**顶部** = 北极。
    #    所以 corr(v, axis) 为正表示 v 沿 +axis 增大 ⇒ **北极在 +axis 一侧**。
    #    （第一版写成 -pole_world，结果整颗星南北颠倒。）
    R = axis_rotation(tuple(pole_world), (0.0, 1.0, 0.0))
    M2 = mat3_mul(R, M)
    NM = mat3_inv_transpose(M2)

    # ── 变换顶点 / 法线 ──
    P = [0.0] * len(verts)
    for i in range(0, len(verts), 3):
        x, y, z = mat3_apply(M2, (verts[i], verts[i+1], verts[i+2]))
        P[i], P[i+1], P[i+2] = x, y, z
    if norms:
        N = [0.0] * len(norms)
        for i in range(0, len(norms), 3):
            x, y, z = mat3_apply(NM, (norms[i], norms[i+1], norms[i+2]))
            L = math.sqrt(x*x+y*y+z*z) or 1.0
            N[i], N[i+1], N[i+2] = x/L, y/L, z/L
    else:
        N = None

    # ── ③ 归一化到赤道半径 1.0（保留扁率）──
    rmax = max(math.sqrt(P[i]*P[i] + P[i+2]*P[i+2]) for i in range(0, len(P), 3))
    ymax = max(abs(P[i+1]) for i in range(0, len(P), 3))
    inv = 1.0 / rmax
    for i in range(len(P)):
        P[i] *= inv
    print(f'   eq_radius={rmax:.6f}  polar/eq={ymax/rmax:.4f}  scale->1.0')

    # ── 顶点去重（vid, uvIdx, normIdx）──
    keys = {}
    out_pos, out_nrm, out_uv, out_idx = [], [], [], []
    for vid, corner in tris:
        if vid >= len(acc_v):
            continue
        uj = uv_idx[corner] if (uv_idx and corner < len(uv_idx)) else corner
        if norm_idx and norms:
            if norm_map == 'ByVertice':
                nj = norm_idx[vid] if vid < len(norm_idx) else vid
            else:
                nj = norm_idx[corner] if corner < len(norm_idx) else corner
        else:
            nj = vid
        key = (vid, uj, nj)
        got = keys.get(key)
        if got is None:
            got = len(out_pos)
            keys[key] = got
            out_pos.append((P[vid*3], P[vid*3+1], P[vid*3+2]))
            if N is not None:
                out_nrm.append((N[nj*3], N[nj*3+1], N[nj*3+2]))
            else:
                out_nrm.append((0.0, 1.0, 0.0))
            u = uv[uj*2] if uj*2+1 < len(uv) else 0.0
            v = uv[uj*2+1] if uj*2+1 < len(uv) else 0.0
            # ② glTF 的 v 原点在左上：北半球必须 v≈0
            out_uv.append((u, 1.0 - v))
        out_idx.append(got)

    nv = len(out_pos)
    nt = len(out_idx) // 3
    print(f'   packed: verts={nv} tris={nt} (展开率 {nv/ (len(P)//3):.3f})')

    # ── 贴图 ──
    jpg = grab_texture(nodes, tex_name, max_edge)
    return build_glb(pid, out_pos, out_nrm, out_uv, out_idx, jpg)


def build_glb(pid, pos, nrm, uv, idx, jpg):
    bin_buf = bytearray()
    views, accessors = [], []

    def add(data, ctype, count, typ, target=None):
        while len(bin_buf) % 4:
            bin_buf.append(0)
        off = len(bin_buf)
        bin_buf.extend(data)
        v = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target:
            v['target'] = target
        views.append(v)
        accessors.append({'bufferView': len(views)-1, 'componentType': ctype,
                          'count': count, 'type': typ})
        return len(accessors)-1

    a_pos = add(b''.join(struct.pack('<3f', *p) for p in pos), 5126, len(pos), 'VEC3', 34962)
    a_nrm = add(b''.join(struct.pack('<3f', *p) for p in nrm), 5126, len(nrm), 'VEC3', 34962)
    a_uv = add(b''.join(struct.pack('<2f', *p) for p in uv), 5126, len(uv), 'VEC2', 34962)
    a_idx = add(b''.join(struct.pack('<I', i) for i in idx), 5125, len(idx), 'SCALAR', 34963)
    # POSITION 必须带 min/max：glTF 规范要求，且 GLTFLoader 缺了它会
    # 逐顶点重算包围盒（控制台刷 "Missing min/max properties" 警告）。
    accessors[a_pos]['min'] = [min(p[i] for p in pos) for i in range(3)]
    accessors[a_pos]['max'] = [max(p[i] for p in pos) for i in range(3)]
    a_img = add(jpg, 0, 0, 'SCALAR')
    # accessor 不能指向图片 bufferView —— 删掉刚加的图片 accessor，只留 view
    accessors.pop()
    img_view = len(views) - 1
    views[img_view].pop('target', None)

    doc = {
        'asset': {'version': '2.0', 'generator': 'fbx_planets_to_glb.py'},
        'scene': 0,
        'scenes': [{'nodes': [0]}],
        'nodes': [{'name': pid, 'mesh': 0}],
        'meshes': [{'name': pid, 'primitives': [{
            'attributes': {'POSITION': a_pos, 'NORMAL': a_nrm, 'TEXCOORD_0': a_uv},
            'indices': a_idx, 'material': 0}]}],
        'materials': [{
            'name': pid + '_surf',
            'pbrMetallicRoughness': {
                'baseColorTexture': {'index': 0},
                'metallicFactor': 0.0,
                'roughnessFactor': 1.0,
            },
            'doubleSided': False,
        }],
        'textures': [{'source': 0, 'sampler': 0}],
        'images': [{'bufferView': img_view, 'mimeType': 'image/jpeg'}],
        'samplers': [{'magFilter': 9729, 'minFilter': 9987,
                      'wrapS': 10497, 'wrapT': 10497}],
        'buffers': [{'byteLength': len(bin_buf)}],
        'bufferViews': views,
        'accessors': accessors,
    }
    js = pad4(json.dumps(doc, ensure_ascii=False, separators=(',', ':')).encode('utf-8'), b' ')
    b = pad4(bytes(bin_buf))
    total = 12 + 8 + len(js) + 8 + len(b)
    os.makedirs(OUTDIR, exist_ok=True)
    out = os.path.join(OUTDIR, pid + '.glb')
    with open(out, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(js), b'JSON'))
        f.write(js)
        f.write(struct.pack('<I4s', len(b), b'BIN\0'))
        f.write(b)
    print(f'   -> {out}  {total/1048576:.2f}MB\n')


def main():
    only = sys.argv[1] if len(sys.argv) > 1 else None
    for cfg in PLANETS:
        if only and cfg[0] != only:
            continue
        build_planet(*cfg)


if __name__ == '__main__':
    main()
