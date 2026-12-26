# -*- coding: utf-8 -*-
"""Dump GLB node hierarchy with world bbox (raw units), materials, tri counts."""
import json, struct, sys, os

def read_glb(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, ver, total = struct.unpack('<III', data[:12])
    off = 12
    js = None; bin_ = None
    while off < total:
        clen, ctype = struct.unpack('<II', data[off:off + 8])
        chunk = data[off + 8:off + 8 + clen]
        if ctype == 0x4E4F534A:
            js = json.loads(chunk.decode('utf-8'))
        elif ctype == 0x004E4942:
            bin_ = chunk
        off += 8 + clen
    return js, bin_

def mat_mul(a, b):
    out = [0.0] * 16
    for r in range(4):
        for c in range(4):
            out[c * 4 + r] = sum(a[k * 4 + r] * b[c * 4 + k] for k in range(4))
    return out

def mat_ident():
    return [1 if i == j else 0 for i in range(4) for j in range(4)]

def node_local_mat(n):
    if 'matrix' in n:
        return n['matrix']
    t = n.get('translation', [0, 0, 0]); q = n.get('rotation', [0, 0, 0, 1]); s = n.get('scale', [1, 1, 1])
    x, y, z, w = q
    xx, yy, zz = x * x, y * y, z * z
    xy, xz, yz = x * y, x * z, y * z
    wx, wy, wz = w * x, w * y, w * z
    sx, sy, sz = s
    return [(1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
            2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
            2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
            t[0], t[1], t[2], 1]

def xp(m, p):
    x, y, z = p
    return (m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14])

if __name__ == '__main__':
    path = sys.argv[1]
    g, bin_ = read_glb(path)
    nodes = g['nodes']; meshes = g['meshes']; accs = g['accessors']
    mats = g.get('materials', [])
    roots = g['scenes'][g.get('scene', 0)]['nodes']
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get('children', []):
            parent[c] = i
    rows = []
    def walk(i, pm, depth):
        n = nodes[i]
        m = mat_mul(pm, node_local_mat(n))
        bbmin = [1e30] * 3; bbmax = [-1e30] * 3
        tri = 0; mnames = []
        if 'mesh' in n:
            for prim in meshes[n['mesh']]['primitives']:
                a = accs[prim['attributes']['POSITION']]
                lo, hi = a['min'], a['max']
                for cx in (lo[0], hi[0]):
                    for cy in (lo[1], hi[1]):
                        for cz in (lo[2], hi[2]):
                            p = xp(m, (cx, cy, cz))
                            for k in range(3):
                                bbmin[k] = min(bbmin[k], p[k]); bbmax[k] = max(bbmax[k], p[k])
                if 'indices' in prim:
                    tri += accs[prim['indices']]['count'] // 3
                if 'material' in prim:
                    mnames.append(mats[prim['material']].get('name', '?'))
        rows.append((depth, n.get('name', str(i)), i, parent.get(i, -1), m, bbmin, bbmax, tri, sorted(set(mnames))))
        for c in n.get('children', []):
            walk(c, m, depth + 1)
    for r in roots:
        walk(r, mat_ident(), 0)
    for depth, name, i, par, m, lo, hi, tri, mn in rows:
        if tri == 0 and not nodes[i].get('children'):
            continue
        valid = hi[0] > -1e29
        c = [(lo[k] + hi[k]) / 2 for k in range(3)] if valid else [0, 0, 0]
        sz = [hi[k] - lo[k] for k in range(3)] if valid else [0, 0, 0]
        print('%-22s n%-3d p%-3d c=(%7.2f,%7.2f,%7.2f) sz=(%6.2f,%6.2f,%6.2f) tri=%6d %s' % (
            name[:22], i, par, c[0], c[1], c[2], sz[0], sz[1], sz[2], tri, ','.join(mn)))
    if len(sys.argv) > 2 and sys.argv[2] == 'tex':
        print('--- images ---')
        from PIL import Image
        import io
        bvs = g['bufferViews']
        for k, im in enumerate(g.get('images', [])):
            bv = bvs[im['bufferView']]
            raw = bin_[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']]
            try:
                img = Image.open(io.BytesIO(raw))
                print('  img %2d %-22s %s %dx%d %dKB' % (k, im.get('name', ''), img.format, img.width, img.height, len(raw) // 1024))
            except Exception as e:
                print('  img', k, im.get('name'), 'ERR', e)
