# -*- coding: utf-8 -*-
"""Compute normalized node bbox centers (p) and half-extents for probe GLBs."""
import json, os, struct, sys

R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))


def read_glb_json(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, ver, total = struct.unpack('<III', data[:12])
    off = 12
    while off < total:
        clen, ctype = struct.unpack('<II', data[off:off + 8])
        chunk = data[off + 8:off + 8 + clen]
        if ctype == 0x4E4F534A:
            return json.loads(chunk.decode('utf-8'))
        off += 8 + clen
    return None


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
    t = n.get('translation', [0, 0, 0])
    q = n.get('rotation', [0, 0, 0, 1])
    s = n.get('scale', [1, 1, 1])
    x, y, z, w = q
    xx, yy, zz = x * x, y * y, z * z
    xy, xz, yz = x * y, x * z, y * z
    wx, wy, wz = w * x, w * y, w * z
    sx, sy, sz = s
    return [
        (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
        2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
        2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
        t[0], t[1], t[2], 1,
    ]


def xform_point(m, p):
    x, y, z = p
    return (
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
    )


def node_boxes(path):
    g = read_glb_json(path)
    nodes = g.get('nodes', [])
    meshes = g.get('meshes', [])
    accs = g.get('accessors', [])
    parents = {}
    for i, n in enumerate(nodes):
        for c in n.get('children', []):
            parents[c] = i
    # scene roots
    scene_idx = g.get('scene', 0)
    roots = g.get('scenes', [{}])[scene_idx].get('nodes', [])
    result = {}

    def walk(idx, pm):
        n = nodes[idx]
        m = mat_mul(pm, node_local_mat(n))
        if 'mesh' in n:
            bb_min = [1e30] * 3
            bb_max = [-1e30] * 3
            found = False
            for prim in meshes[n['mesh']].get('primitives', []):
                ai = prim.get('attributes', {}).get('POSITION')
                if ai is None:
                    continue
                a = accs[ai]
                if 'min' not in a or 'max' not in a:
                    continue
                found = True
                lo, hi = a['min'], a['max']
                for cx in (lo[0], hi[0]):
                    for cy in (lo[1], hi[1]):
                        for cz in (lo[2], hi[2]):
                            p = xform_point(m, (cx, cy, cz))
                            for k in range(3):
                                bb_min[k] = min(bb_min[k], p[k])
                                bb_max[k] = max(bb_max[k], p[k])
            if found:
                key = n.get('name', 'node%d' % idx)
                if key in result:
                    o = result[key]
                    o['min'] = [min(o['min'][k], bb_min[k]) for k in range(3)]
                    o['max'] = [max(o['max'][k], bb_max[k]) for k in range(3)]
                else:
                    result[key] = {'min': bb_min, 'max': bb_max, 'count': 1}
        for c in n.get('children', []):
            walk(c, m)

    for r in roots:
        walk(r, mat_ident())
    # merge entries that were continued above
    all_min = [min(v['min'][k] for v in result.values()) for k in range(3)]
    all_max = [max(v['max'][k] for v in result.values()) for k in range(3)]
    center = [(all_min[k] + all_max[k]) * 0.5 for k in range(3)]
    span = max(all_max[k] - all_min[k] for k in range(3)) or 1
    out = []
    for name, v in result.items():
        lo, hi = v['min'], v['max']
        c = [(lo[k] + hi[k]) * 0.5 for k in range(3)]
        p = [round((c[k] - center[k]) / span, 3) for k in range(3)]
        sz = [round((hi[k] - lo[k]) / span, 3) for k in range(3)]
        out.append((name, p, sz))
    return out, [round((all_max[k] - all_min[k]) / span, 3) for k in range(3)]


if __name__ == '__main__':
    names = sys.argv[1:]
    for nm in names:
        path = os.path.join(R, 'models', 'probes', nm + '.glb')
        if not os.path.exists(path):
            continue
        rows, bs = node_boxes(path)
        print('=== %s bboxSpan=%s nodes=%d ===' % (nm, bs, len(rows)))
        for name, p, sz in sorted(rows, key=lambda r: -max(r[2])):
            print('  %-32s p=%-24s size=%s' % (name[:32], p, sz))
