#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把「行星_动态16K/太阳.fbx」转成 Web 可用的轻量 glTF(GLB) + 贴图。

FBX 文件本身 86MB：几何是 double 精度、贴图是未压缩 PNG、还有 2178 条动画曲线。
浏览器直连 FBXLoader 要解析 86MB 且占几百 MB 显存，不划算。
这里只取「看得见的部分」——网格、贴图、静态变换，输出:
    models/sun/sun.glb
    models/sun/tex/*.jpg

FBX 二进制要点（踩过的坑）：
  · 节点 offset 字段是**节点结束位置**（不是起始），version 7400 用 32 位。
  · 数组属性 'a' 的 data 结构是
        type(1) + count(4) + encoding(4) + compressedLength(4) + payload
    encoding=1 时 payload 是 zlib 流，解压后 count × 元素宽度。
  · Geometry 里 PolygonVertexIndex 的负数表示多边形最后一个顶点（取反 -1）。
  · Video 节点的贴图数据在它的 Content 子节点（属性 'R'）。
"""
import struct
import zlib
import json
import os
import io
import math
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, '行星_动态16K', '太阳.fbx')
OUT = os.path.join(ROOT, 'models', 'sun')
TEXDIR = os.path.join(OUT, 'tex')
os.makedirs(TEXDIR, exist_ok=True)


# ───────────────────────── FBX 解析 ─────────────────────────

class Node:
    __slots__ = ('name', 'props', 'start', 'end', 'parent', 'children')

    def __init__(self, name, props, start, end):
        self.name = name
        self.props = props
        self.start = start
        self.end = end
        self.parent = None
        self.children = []

    def first(self, t):
        for ty, v in self.props:
            if ty == t:
                return v
        return None

    def child(self, name):
        for c in self.children:
            if c.name == name:
                return c
        return None

    def children_named(self, name):
        return [c for c in self.children if c.name == name]


def read_array(blob):
    if not blob or len(blob) < 13:
        return []
    t = chr(blob[0])
    cnt = struct.unpack_from('<I', blob, 1)[0]
    enc = struct.unpack_from('<I', blob, 5)[0]
    payload = blob[13:]
    if enc == 1:
        try:
            payload = zlib.decompress(payload)
        except zlib.error:
            return []
    fmt = {'f': ('f', 4), 'd': ('d', 8), 'i': ('i', 4), 'l': ('q', 8), 'b': ('b', 1)}
    if t not in fmt:
        return []
    code, width = fmt[t]
    if len(payload) < cnt * width:
        cnt = len(payload) // width
    return struct.unpack('<' + code * cnt, payload[:cnt * width])


def parse_fbx(path):
    f = open(path, 'rb')
    magic = f.read(23)
    if not magic.startswith(b'Kaydara FBX Binary'):
        raise RuntimeError('not binary FBX')
    ver = struct.unpack('<I', f.read(4))[0]
    wide = ver >= 7500
    osz, ofmt = (8, '<Q') if wide else (4, '<I')

    nodes = []
    stack = []

    def read_node(depth=0):
        start = f.tell()
        if depth > 24:
            return None
        raw = f.read(osz)
        if len(raw) < osz:
            return None
        off = struct.unpack(ofmt, raw)[0]
        if off == 0 or off <= start + 4 or off > size:
            return None
        nprops = struct.unpack('<I', f.read(4))[0]
        plen = struct.unpack('<I', f.read(4))[0]
        nlen = f.read(1)[0]
        name = f.read(nlen).decode('utf-8', 'replace')
        # 动画曲线有 2900+ 节点、几千个压缩数组，和视觉几何无关。
        # 只按 off 跳过整棵子树，能省掉绝大部分解析时间。
        if name.startswith('Animation'):
            f.seek(off)
            return Node(name, [], start, off)
        props = []
        for _ in range(nprops):
            t = f.read(1)
            if t == b'Y':
                props.append(('Y', struct.unpack('<h', f.read(2))[0]))
            elif t == b'I':
                props.append(('I', struct.unpack('<i', f.read(4))[0]))
            elif t == b'L':
                props.append(('L', struct.unpack('<q', f.read(8))[0]))
            elif t == b'F':
                props.append(('F', struct.unpack('<f', f.read(4))[0]))
            elif t == b'D':
                props.append(('D', struct.unpack('<d', f.read(8))[0]))
            elif t == b'S':
                n = struct.unpack('<I', f.read(4))[0]
                props.append(('S', f.read(n).decode('utf-8', 'replace')))
            elif t == b'R':
                n = struct.unpack('<I', f.read(4))[0]
                props.append(('R', f.read(n)))
            elif t in (b'd', b'f', b'i', b'l'):
                # ⭐ FBX 7400 的数组属性用**小写元素类型码**直接开头：
                #   'd'|'f'|'i'|'l' + count(4) + encoding(4) + payloadLen(4) + payload
                #   大写 D/F/I/L 才是标量。早先按字符 'a' 匹配，
                #   结果 Vertices / PolygonVertexIndex 全被当成未知类型 break 掉。
                head = f.read(12)
                cnt = struct.unpack_from('<I', head, 0)[0]
                enc = struct.unpack_from('<I', head, 4)[0]
                cl = struct.unpack_from('<I', head, 8)[0]
                if cl == 0:
                    cl = cnt * {'f': 4, 'd': 8, 'i': 4, 'l': 8}.get(t.decode(), 1)
                blob = t + head + f.read(cl)
                props.append(('a', read_array(blob)))
            else:
                break
        node = Node(name, props, start, off)
        # ⭐ 子节点紧跟在属性之后、off 之前 —— 必须递归读进去，
        #   直接 seek(off) 只会拿到 11 个顶层节点，几何/贴图全丢。
        while f.tell() < off:
            child = read_node(depth + 1)
            if child is None:
                break
            child.parent = node
            node.children.append(child)
            nodes.append(child)
        f.seek(off)
        return node

    size = os.path.getsize(path)
    while f.tell() < size:
        n = read_node()
        if n is None:
            break
        nodes.append(n)
    f.close()
    return nodes, ver


def clean_name(s):
    return s.split('\x00')[0].strip() if s else ''


# ───────────────────────── 贴图 ─────────────────────────

def extract_textures(nodes):
    vids = {}
    for n in nodes:
        if n.name != 'Video':
            continue
        fname = clean_name(n.first('S') or '')
        if not fname.lower().endswith('.png'):
            continue
        for c in n.children:
            if c.name != 'Content':
                continue
            for t, v in c.props:
                if t == 'R' and v[:8] == b'\x89PNG\r\n\x1a\n':
                    vids[fname] = v
                    break
    out = {}
    for name, data in vids.items():
        im = Image.open(io.BytesIO(data)).convert('RGBA')
        stem = os.path.splitext(name)[0]
        # 大图缩到 2048 宽，JPEG 质量 88 —— 4K RGBA 的 15MB PNG 变成 ~400KB
        if im.width > 2048:
            im = im.resize((2048, 1024), Image.LANCZOS)
        base = os.path.join(TEXDIR, stem)
        # 有 alpha 的用 PNG（日珥/日冕），不透明的用 JPEG
        alpha = im.getchannel('A')
        has_alpha = alpha.getextrema()[0] < 250
        if has_alpha:
            path = base + '.png'
            im.save(path, optimize=True)
        else:
            path = base + '.jpg'
            im.convert('RGB').save(path, quality=88, optimize=True)
        out[name] = os.path.relpath(path, OUT).replace('\\', '/')
        print('  tex', name, im.size, '->', os.path.basename(path))
    return out


# ───────────────────────── 几何 ─────────────────────────

def triangulate(idx):
    """FBX 多边形索引 → 三角形索引列表。"""
    out = []
    poly = []
    for v in idx:
        if v < 0:
            poly.append(~v)
            for i in range(1, len(poly) - 1):
                out.extend((poly[0], poly[i], poly[i + 1]))
            poly = []
        else:
            poly.append(v)
    if len(poly) >= 3:
        for i in range(1, len(poly) - 1):
            out.extend((poly[0], poly[i], poly[i + 1]))
    return out


def parse_geometry(n):
    verts = None
    idxs = None
    uv = None
    uv_idx = None
    uv_map = 'ByPolygonVertex'
    norms = None
    norm_idx = None
    norm_map = 'ByPolygonVertex'
    for c in n.children:
        if c.name == 'Vertices' and c.props:
            verts = c.props[0][1]
        elif c.name == 'PolygonVertexIndex' and c.props:
            idxs = c.props[0][1]
        elif c.name == 'LayerElementUV':
            for cc in c.children:
                if cc.name == 'Coordinates' and cc.props:
                    uv = cc.props[0][1]
                elif cc.name == 'UVIndex' and cc.props:
                    uv_idx = cc.props[0][1]
                elif cc.name == 'MappingInformationType' and cc.props:
                    uv_map = clean_name(cc.first('S') or uv_map)
        elif c.name == 'LayerElementNormal':
            for cc in c.children:
                if cc.name == 'Normals' and cc.props:
                    norms = cc.props[0][1]
                elif cc.name == 'NormalsIndex' and cc.props:
                    norm_idx = cc.props[0][1]
                elif cc.name == 'MappingInformationType' and cc.props:
                    norm_map = clean_name(cc.first('S') or norm_map)
    if not verts or not idxs:
        return None
    tris = triangulate(idxs)
    if not tris:
        return None

    # 展开三角形：每个 corner 独立顶点，UV/法线映射就不会打架。
    pos, nrm, tex = [], [], []

    def lookup(arr, indices, mapping, corner, vid):
        if not arr:
            return None
        if mapping == 'ByVertexIndex':
            j = indices[vid] if indices and vid < len(indices) else vid
        elif mapping == 'ByPolygonVertex':
            j = indices[corner] if indices and corner < len(indices) else corner
        else:  # ByPolygon / AllSame
            j = indices[corner // 3] if indices and corner // 3 < len(indices) else 0
        if arr and j * 2 < len(arr):
            return (arr[j * 2], arr[j * 2 + 1])
        return None

    for corner, vid in enumerate(tris):
        base = vid * 3
        if base + 2 >= len(verts):
            continue
        pos.extend((verts[base], verts[base + 1], verts[base + 2]))
        nv = None
        if norms:
            if norm_map == 'ByVertexIndex':
                j = norm_idx[vid] if norm_idx and vid < len(norm_idx) else vid
            else:
                j = norm_idx[corner] if norm_idx and corner < len(norm_idx) else corner
            if j * 3 + 2 < len(norms):
                nv = (norms[j * 3], norms[j * 3 + 1], norms[j * 3 + 2])
        nrm.extend(nv or (0.0, 0.0, 1.0))
        t = lookup(uv, uv_idx, uv_map, corner, vid)
        tex.extend(t or (0.0, 0.0))
    if len(pos) // 3 > 50000:
        # 太阳主球原网格有 60 万三角形（展开后 180 万顶点 / 58MB），
        # Web 上完全没必要 —— 用 128×64 的 UV 球替换，贴图照旧贴上去，
        # 视觉上几乎无差别，体积降到 1.5MB。
        pos, nrm, tex = [], [], []
        lat, lon = 64, 128
        for iy in range(lat):
            for ix in range(lon):
                v0, v1 = iy / lat, (iy + 1) / lat
                u0, u1 = ix / lon, (ix + 1) / lon
                for u, v in ((u0, v0), (u0, v1), (u1, v1), (u0, v0), (u1, v1), (u1, v0)):
                    th, ph = v * math.pi, u * 2 * math.pi
                    sx, sy, sz = math.sin(th) * math.cos(ph), math.cos(th), math.sin(th) * math.sin(ph)
                    pos.extend((sx, sy, sz))
                    nrm.extend((sx, sy, sz))
                    tex.extend((u, 1.0 - v))
    return {'name': clean_name(n.first('S') or ''), 'pos': pos, 'nrm': nrm, 'uv': tex,
            'count': len(pos) // 3}


# ───────────────────────── 模型层级 ─────────────────────────

def props70(node):
    """读取 Properties70 里的 P 节点 → {name: [values]}"""
    d = {}
    p = node.child('Properties70')
    if not p:
        return d
    for c in p.children_named('P'):
        if not c.props:
            continue
        vals = [v for t, v in c.props]
        if len(vals) >= 5:
            d[clean_name(vals[0])] = vals[4:]
    return d


def trs_matrix(t, r, s):
    """FBX 的 Lcl Translation / Rotation(deg) / Scaling → 4x4 行主序矩阵。"""
    def num(v, i, default=0.0):
        try:
            return float(v[i])
        except Exception:
            return default
    tx, ty, tz = (num(t, i) for i in range(3))
    rx, ry, rz = (num(r, i) for i in range(3))
    sx, sy, sz = (num(s, i, 1.0) for i in range(3))
    rx, ry, rz = (math.radians(x) for x in (rx, ry, rz))
    cx, cy, cz = math.cos(rx), math.cos(ry), math.cos(rz)
    sxr, syr, szr = math.sin(rx), math.sin(ry), math.sin(rz)
    # Rz * Ry * Rx（FBX 默认 XYZ 欧拉序）
    # ⚠️ 用 syr（sin(ry)）而不是 sy（scale.y）——
    #    写错会把缩放混进旋转矩阵，100 被平方成 10000，
    #    模型飞到两万单位外，画面全黑。
    m00 = cz * cy
    m01 = cz * syr * sxr - szr * cx
    m02 = cz * syr * cx + szr * sxr
    m10 = szr * cy
    m11 = szr * syr * sxr + cz * cx
    m12 = szr * syr * cx - cz * sxr
    m20 = -syr
    m21 = cy * sxr
    m22 = cy * cx
    return [m00 * sx, m01 * sy, m02 * sz, 0.0,
            m10 * sx, m11 * sy, m12 * sz, 0.0,
            m20 * sx, m21 * sy, m22 * sz, 0.0,
            tx, ty, tz, 1.0]


# ───────────────────────── GLB 写出 ─────────────────────────

def pad4(b, ch=b'\0'):
    return b + ch * ((4 - len(b) % 4) % 4)


def build_glb(meshes, nodes, materials, textures, roots):
    bin_buf = bytearray()
    views = []
    accessors = []
    gltf_meshes = []
    gltf_nodes = []

    def add_accessor(data, comp_type, count, typ, target=None):
        while len(bin_buf) % 4:
            bin_buf.append(0)
        off = len(bin_buf)
        bin_buf.extend(data)
        vi = len(views)
        view = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target is not None:
            view['target'] = target
        views.append(view)
        ai = len(accessors)
        acc = {'bufferView': vi, 'componentType': comp_type, 'count': count, 'type': typ}
        accessors.append(acc)
        return ai

    for m in meshes:
        if m['count'] == 0:
            continue
        n = m['count']
        p = b''.join(struct.pack('<3f', *m['pos'][i:i + 3]) for i in range(0, len(m['pos']), 3))
        nn = b''.join(struct.pack('<3f', *m['nrm'][i:i + 3]) for i in range(0, len(m['nrm']), 3))
        uv = b''.join(struct.pack('<2f', *m['uv'][i:i + 2]) for i in range(0, len(m['uv']), 2))
        ix = b''.join(struct.pack('<I', i) for i in range(n))
        a_pos = add_accessor(p, 5126, n, 'VEC3', 34962)
        a_nrm = add_accessor(nn, 5126, n, 'VEC3', 34962)
        a_uv = add_accessor(uv, 5126, n, 'VEC2', 34962)
        a_ix = add_accessor(ix, 5125, n, 'SCALAR', 34963)
        prims = [{'attributes': {'POSITION': a_pos, 'NORMAL': a_nrm, 'TEXCOORD_0': a_uv},
                  'indices': a_ix, 'material': m.get('material', 0)}]
        gltf_meshes.append({'name': m['name'], 'primitives': prims})

    for nd in nodes:
        g = {'name': nd['name']}
        if nd.get('mesh') is not None:
            g['mesh'] = nd['mesh']
        if nd.get('children'):
            g['children'] = nd['children']
        if nd.get('matrix'):
            g['matrix'] = nd['matrix']
        gltf_nodes.append(g)

    images = [{'uri': p} for p in textures]
    samplers = [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}]
    doc = {
        'asset': {'version': '2.0', 'generator': 'fbx_to_glb.py'},
        'scene': 0,
        'scenes': [{'nodes': roots}],
        'nodes': gltf_nodes,
        'meshes': gltf_meshes,
        'materials': materials,
        'textures': [{'source': i, 'sampler': 0} for i in range(len(images))],
        'images': images,
        'samplers': samplers,
        'buffers': [{'byteLength': len(bin_buf)}],
        'bufferViews': views,
        'accessors': accessors,
    }
    js = json.dumps(doc, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    js = pad4(js, b' ')
    b = pad4(bytes(bin_buf))
    total = 12 + 8 + len(js) + 8 + len(b)
    hdr = struct.pack('<4sII', b'glTF', 2, total)
    with open(os.path.join(OUT, 'sun.glb'), 'wb') as f:
        f.write(hdr)
        f.write(struct.pack('<I4s', len(js), b'JSON'))
        f.write(js)
        f.write(struct.pack('<I4s', len(b), b'BIN\0'))
        f.write(b)
    print('GLB', total // 1024, 'KB,', len(meshes), 'meshes,', len(nodes), 'nodes')


def main():
    print('parsing', SRC)
    nodes, ver = parse_fbx(SRC)
    print('FBX version', ver, 'nodes', len(nodes))
    byid = {}
    for n in nodes:
        if n.props and n.props[0][0] == 'L':
            byid.setdefault(n.props[0][1], n)
    print('  textures:')
    texmap = extract_textures(nodes)

    # 材质 → 贴图
    materials = []
    mat_tex = {}
    for n in nodes:
        if n.name != 'Material':
            continue
        name = clean_name(n.first('S') or '')
        tname = ''
        for c in n.children:
            if c.name != 'Texture':
                continue
            for cc in c.children:
                if cc.name == 'FileName':
                    tname = clean_name(cc.first('S') or '')
        uri = None
        for k, v in texmap.items():
            if k.lower() in tname.lower() or os.path.splitext(k)[0].lower() in tname.lower():
                uri = v
                break
        idx = len(materials)
        mat = {
            'name': name,
            'pbrMetallicRoughness': {
                'metallicFactor': 0.0,
                'roughnessFactor': 1.0,
            },
            'emissiveFactor': [1, 1, 1],
            'doubleSided': True,
        }
        if uri:
            mat['pbrMetallicRoughness']['baseColorTexture'] = {'index': 0}
            mat['emissiveTexture'] = {'index': 0}
            # 太阳的所有层都是发光叠加，统一用 BLEND
            mat['alphaMode'] = 'BLEND'
            mat_tex[idx] = uri
        materials.append(mat)
    print('  materials', len(materials))

    # 连接表： child_id -> parent_id
    parent_of = {}
    geo_of = {}
    mat_of = {}
    for n in nodes:
        if n.name != 'C':
            continue
        p = n.props
        vals = [v for t, v in p]
        if len(vals) < 3 or vals[0] != 'OO':
            continue
        child, par = vals[1], vals[2]
        parent_of[child] = par
        cn, pn = byid.get(child), byid.get(par)
        if not cn or not pn:
            continue
        # FBX 连接方向是「子 → 父」：C,"OO",GeometryID,ModelID
        if cn.name == 'Geometry' and pn.name == 'Model':
            geo_of[par] = child
        elif cn.name == 'Material' and pn.name == 'Model':
            mat_of[par] = child

    # 先建 mesh 列表
    meshes = []
    mesh_by_geo = {}
    for n in nodes:
        if n.name != 'Geometry':
            continue
        m = parse_geometry(n)
        if not m:
            continue
        mesh_by_geo[n.props[0][1]] = len(meshes)
        meshes.append(m)
    print('  meshes', len(meshes))
    for m in sorted(meshes, key=lambda x: -x['count'])[:8]:
        print('   ', m['name'][:30], m['count'])

    # 节点：只保留有网格的 Model 及其祖先链
    needed_ids = set()
    for mid, gid in geo_of.items():
        if gid in mesh_by_geo:
            cur = mid
            while cur is not None and cur not in needed_ids:
                needed_ids.add(cur)
                cur = parent_of.get(cur)

    gnodes = []
    id_to_gnode = {}
    for mid in sorted(needed_ids, key=lambda x: (byid[x].start if x in byid else 0)):
        n = byid.get(mid)
        if not n or n.name != 'Model':
            continue
        vals = props70(n)
        mat = trs_matrix(vals.get('Lcl Translation', [0, 0, 0]),
                         vals.get('Lcl Rotation', [0, 0, 0]),
                         vals.get('Lcl Scaling', [1, 1, 1]))
        gidx = len(gnodes)
        node = {'name': clean_name(n.first('S') or ''), 'matrix': mat, '_root': mid not in parent_of}
        gid = geo_of.get(mid)
        if gid in mesh_by_geo:
            node['mesh'] = mesh_by_geo[gid]
            # 用材质（简化：按名字关键词映射到纹理）
            # ⭐ 按 **Model 名字** 映射贴图，不依赖 Material 名（中文材质名带
            #    \x00\x01 后缀，匹配容易落空 → 全部退回默认白材质）。
            gname = clean_name(n.first('S') or '')
            want = None
            if gname in ('Sun', 'Esfera.001'):
                want = 'sun_granulation_base.png'
            elif gname.startswith('Convection_0'):
                want = 'sun_convection_0.png'
            elif gname.startswith('Convection_1'):
                want = 'sun_convection_1.png'
            elif gname.startswith('Prom'):
                want = 'sun_prominence.png'
            elif gname.startswith('Spicule') or gname.startswith('Cone'):
                want = 'sun_spicule.png'
            elif 'corona' in gname.lower() or 'Rays' in gname:
                want = 'sun_corona.png'
            node['tex'] = texmap.get(want) or texmap.get('sun_granulation_base.png')
        gnodes.append(node)
        id_to_gnode[mid] = gidx

    # 贴图去重 → 材质（每个贴图一个材质）
    tex_list = []
    tex_index = {}   # 贴图路径 → textures 数组索引（从 0 开始）
    mat_index = {}   # 贴图路径 → materials 数组索引（前面已有 6 个 FBX 材质）
    for nd in gnodes:
        t = nd.pop('tex', None)
        if t and t not in tex_index:
            tex_index[t] = len(tex_list)
            mat_index[t] = len(materials)
            tex_list.append(t)
            materials.append({
                'name': os.path.basename(t),
                'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 1,
                                          'baseColorTexture': {'index': tex_index[t]}},
                'emissiveTexture': {'index': tex_index[t]},
                'emissiveFactor': [1, 1, 1],
                'alphaMode': 'BLEND', 'doubleSided': True,
            })
        nd['_mat'] = mat_index.get(t, 0)

    # 父子关系
    for mid, gidx in id_to_gnode.items():
        par = parent_of.get(mid)
        while par is not None and par not in id_to_gnode:
            par = parent_of.get(par)
        if par in id_to_gnode:
            gnodes[id_to_gnode[par]].setdefault('children', []).append(gidx)
        else:
            gnodes[gidx]['_root'] = True

    # 每个 mesh 只有一个 primitive，材质按使用它的第一个节点指定
    for nd in gnodes:
        mi = nd.get('mesh')
        if mi is not None:
            meshes[mi]['material'] = nd.get('_mat', 0)
    for nd in gnodes:
        nd.pop('_mat', None)
        nd.pop('_root', None)

    # 场景根：所有没有父节点的 Model（FBX 里几百个 Model 是平铺的）
    roots = [i for i, n in enumerate(gnodes)
             if not any(i in other.get('children', []) for other in gnodes)]
    if not roots:
        roots = list(range(len(gnodes)))
    doc_scene_nodes = roots
    for n in gnodes:
        n.pop('_root', None)
    build_glb(meshes, gnodes, materials, tex_list, doc_scene_nodes)


if __name__ == '__main__':
    main()
