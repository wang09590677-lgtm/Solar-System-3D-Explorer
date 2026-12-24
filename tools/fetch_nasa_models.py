#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从 NASA Eyes on the Solar System 官方静态资产库批量下载 glTF（含外部 bin 与贴图），
离线合并打包成单文件 GLB（images 转为 bufferView，buffers 合并为单个 BIN chunk），
并把 KHR_materials_pbrSpecularGlossiness 转成 Three.js r160 支持的 pbrMetallicRoughness。

下载统一走 curl 子进程（本机 Python urllib 走代理会 502）。
"""
import json
import math
import os
import struct
import subprocess
import sys
import urllib.parse

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
EYES_BASE = 'https://eyes.nasa.gov/assets/static/'
CACHE = os.path.join(ROOT, 'assets_dl', 'eyes_cache')
RAW_DIR = os.path.join(ROOT, 'assets_dl', 'eyes_models_raw')

# 探测器 id -> (eyes 相对 gltf 路径, 可选欧拉角旋转修正(度, XYZ 内旋顺序固定简单顺序))
PROBE_MODELS = {
    'voyager1': ('models/sc_voyager/Voyager.gltf', None),
    'voyager2': ('models/sc_voyager/Voyager.gltf', None),
    'cassini': ('models/sc_cassini/Cassini.gltf', None),
    'mars2020': ('models/sc_mars_2020/rover/perseverance.gltf', None),
    'curiosity': ('models/sc_mars_science_laboratory/rover/curiosity_static.gltf', None),
    'opportunity': ('models/sc_mars_exploration_rover/rover/mer_static.gltf', None),
    'insight': ('models/sc_insight/lander/insight.gltf', (0, 90, 0)),
    'newhorizons': ('models/sc_new_horizons/new_horizons.gltf', None),
    'newview2': ('models/sc_new_horizons/new_horizons.gltf', None),
    'pioneer10': ('models/sc_pioneer/pioneer.gltf', None),
    'pioneer11': ('models/sc_pioneer/pioneer.gltf', None),
    'juice': ('models/sc_juice/juice.gltf', None),
    'europa_clipper': ('models/sc_europa_clipper/europa_clipper.gltf', None),
    'psyche': ('models/sc_psyche/psyche.gltf', None),
    'lucy': ('models/sc_lucy/lucy.gltf', None),
    'parker': ('models/sc_parker_solar_probe/PSP.gltf', None),
    'dawn': ('models/sc_dawn/model.gltf', None),
    'juno': ('models/sc_juno/Juno.gltf', None),
    'galileo': ('models/sc_galileo/galileo.gltf', None),
    'mariner2': ('models/sc_mariner_2/mariner2.gltf', None),
    'hayabusa2': ('models/sc_hayabusa_2/hayabusa_2.gltf', None),
    'osirisrex': ('models/sc_osiris_rex_v2/osiris_rex_articulated_panels.gltf', (-90, 90, 0)),
}

# 不规则小卫星：eyes 相对 gltf 路径（NASA 实测形状 + 贴图）
MOON_MODELS = {
    'phobos': 'models/phobos/phobos.gltf',
    'deimos': 'models/deimos/deimos.gltf',
    'proteus': 'models/proteus/proteus.gltf',
    'mimas': 'models/mimas/mimas.gltf',
}


def curl_get(url, out_path, timeout=180):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    if os.path.exists(out_path) and os.path.getsize(out_path) > 0:
        return True
    cmd = [
        'curl', '-sL', '--fail', '--retry', '3', '--retry-delay', '2',
        '--max-time', str(timeout), '-A', 'Mozilla/5.0',
        '-o', out_path, url,
    ]
    r = subprocess.run(cmd, capture_output=True)
    ok = r.returncode == 0 and os.path.exists(out_path) and os.path.getsize(out_path) > 0
    if not ok and os.path.exists(out_path):
        try:
            os.remove(out_path)
        except OSError:
            pass
    return ok


def cache_path_for_url(url):
    p = urllib.parse.unquote(urllib.parse.urlparse(url).path)
    # Windows 文件名不能含 : 等字符
    p = p.replace(':', '_')
    return os.path.join(CACHE, p.lstrip('/'))


def ensure_url(url):
    cp = cache_path_for_url(url)
    if os.path.exists(cp) and os.path.getsize(cp) > 0:
        return cp
    if curl_get(url, cp):
        return cp
    return None


def quat_from_euler_deg(deg):
    x, y, z = [math.radians(v) * 0.5 for v in deg]
    # Three.js Euler 默认 XYZ 顺序：q = qx * qy * qz
    cx, sx = math.cos(x), math.sin(x)
    cy, sy = math.cos(y), math.sin(y)
    cz, sz = math.cos(z), math.sin(z)
    qx = (sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz - sx * sy * cz, cx * cy * cz + sx * sy * sz)
    # 直接用矩阵转四元数更稳
    rx = [[1, 0, 0], [0, cx and math.cos(2 * x), -math.sin(2 * x)], [0, math.sin(2 * x), math.cos(2 * x)]]
    # 标准欧拉 XYZ 合成矩阵
    X, Y, Z = math.radians(deg[0]), math.radians(deg[1]), math.radians(deg[2])
    m = [
        [math.cos(Y) * math.cos(Z), -math.cos(Y) * math.sin(Z), math.sin(Y)],
        [math.cos(X) * math.sin(Z) + math.sin(X) * math.sin(Y) * math.cos(Z),
         math.cos(X) * math.cos(Z) - math.sin(X) * math.sin(Y) * math.sin(Z),
         -math.sin(X) * math.cos(Y)],
        [math.sin(X) * math.sin(Z) - math.cos(X) * math.sin(Y) * math.cos(Z),
         math.sin(X) * math.cos(Z) + math.cos(X) * math.sin(Y) * math.sin(Z),
         math.cos(X) * math.cos(Y)],
    ]
    t = m[0][0] + m[1][1] + m[2][2]
    if t > 0:
        s = math.sqrt(t + 1.0) * 2
        return [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s, 0.25 * s]
    elif m[0][0] > m[1][1] and m[0][0] > m[2][2]:
        s = math.sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2
        return [0.25 * s, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s, (m[2][1] - m[1][2]) / s]
    elif m[1][1] > m[2][2]:
        s = math.sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2
        return [(m[0][1] + m[1][0]) / s, 0.25 * s, (m[1][2] + m[2][1]) / s, (m[0][2] - m[2][0]) / s]
    else:
        s = math.sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2
        return [(m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, 0.25 * s, (m[1][0] - m[0][1]) / s]


def convert_specgloss(g):
    mats = g.get('materials', [])
    changed = False
    for m in mats:
        ext = m.get('extensions') or {}
        sg = ext.pop('KHR_materials_pbrSpecularGlossiness', None)
        if sg is not None:
            changed = True
            mr = m.setdefault('pbrMetallicRoughness', {})
            if 'diffuseFactor' in sg:
                mr['baseColorFactor'] = sg['diffuseFactor']
            if 'diffuseTexture' in sg:
                mr['baseColorTexture'] = sg['diffuseTexture']
            gloss = sg.get('glossinessFactor', 0.4)
            mr['roughnessFactor'] = round(max(0.12, min(1.0, 1.0 - gloss)), 3)
            spec = sg.get('specularFactor', 0.5)
            mr['metallicFactor'] = round(0.15 if spec > 0.4 else 0.05, 3)
            if not ext:
                m.pop('extensions', None)
    if changed:
        for key in ('extensionsUsed', 'extensionsRequired'):
            arr = g.get(key)
            if arr and 'KHR_materials_pbrSpecularGlossiness' in arr:
                arr[:] = [e for e in arr if e != 'KHR_materials_pbrSpecularGlossiness']
                if not arr:
                    g.pop(key, None)
    # 静态展示，不播放动画：去掉 animations 避免默认姿态被绑定器改动或多余数据
    g.pop('animations', None)


def pack_glb(g, rel_dir, out_glb, wrap_euler=None):
    """rel_dir: 主 glTF 所在 URL 目录（用于解析相对 uri）"""
    g = json.loads(json.dumps(g))  # deep copy
    bin_data = bytearray()

    def align4():
        while len(bin_data) % 4 != 0:
            bin_data.append(0)

    old_buffers = g.get('buffers', [])
    buf_base = []
    for b in old_buffers:
        uri = b.get('uri')
        if not uri or uri.startswith('data:'):
            raise RuntimeError('期望外部 buffer uri，实际: %s' % uri)
        abs_url = urllib.parse.urljoin(rel_dir, uri)
        lp = ensure_url(abs_url)
        if not lp:
            raise RuntimeError('下载 buffer 失败: ' + abs_url)
        raw = open(lp, 'rb').read()
        align4()
        buf_base.append(len(bin_data))
        bin_data.extend(raw)

    # 重映射所有 bufferView 到合并后的 buffer 0
    for bv in g.get('bufferViews', []):
        bi = bv.get('buffer', 0)
        bv['byteOffset'] = bv.get('byteOffset', 0) + (buf_base[bi] if bi < len(buf_base) else 0)
        bv['buffer'] = 0

    # 把外部图片写入 BIN chunk
    for im in g.get('images', []):
        uri = im.get('uri')
        if uri:
            abs_url = urllib.parse.urljoin(rel_dir, uri)
            lp = ensure_url(abs_url)
            if not lp:
                raise RuntimeError('下载贴图失败: ' + abs_url)
            raw = open(lp, 'rb').read()
            align4()
            bvi = len(g.setdefault('bufferViews', []))
            g['bufferViews'].append({
                'buffer': 0,
                'byteOffset': len(bin_data),
                'byteLength': len(raw),
            })
            bin_data.extend(raw)
            low = lp.lower()
            mime = 'image/png' if low.endswith('.png') else ('image/webp' if low.endswith('.webp') else 'image/jpeg')
            name = im.get('name')
            im.clear()
            im['bufferView'] = bvi
            im['mimeType'] = mime
            if name:
                im['name'] = name

    align4()
    g['buffers'] = [{'byteLength': len(bin_data)}]

    # 可选：包一层根节点做旋转修正（针对 Eyes 模型坐标系差异）
    if wrap_euler:
        nodes = g.setdefault('nodes', [])
        scenes = g.get('scenes', [])
        for sc in scenes:
            roots = sc.get('nodes', [])
            if roots:
                q = quat_from_euler_deg(wrap_euler)
                nodes.append({'name': 'ModelOrientationFix', 'rotation': q, 'children': roots})
                sc['nodes'] = [len(nodes) - 1]

    convert_specgloss(g)

    # 贴图可能引用了不存在的 sampler 或 texture 索引校验略过（GLTFLoader 容错）
    js = json.dumps(g, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    while len(js) % 4 != 0:
        js += b' '
    while len(bin_data) % 4 != 0:
        bin_data.append(0)
    total = 12 + 8 + len(js) + 8 + len(bin_data)
    os.makedirs(os.path.dirname(out_glb), exist_ok=True)
    with open(out_glb, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A))
        f.write(js)
        f.write(struct.pack('<II', len(bin_data), 0x004E4942))
        f.write(bin_data)

    # 统计三角形数
    tris = 0
    accessors = g.get('accessors', [])
    for mesh in g.get('meshes', []):
        for prim in mesh.get('primitives', []):
            mode = prim.get('mode', 4)
            if mode != 4:
                continue
            if 'indices' in prim:
                acc = accessors[prim['indices']]
                tris += acc.get('count', 0) // 3
            elif 'attributes' in prim and 'POSITION' in prim['attributes']:
                acc = accessors[prim['attributes']['POSITION']]
                tris += acc.get('count', 0) // 3
    return {
        'glb': out_glb,
        'mb': round(os.path.getsize(out_glb) / 1048576, 2),
        'tris': tris,
        'nodes': len(g.get('nodes', [])),
        'meshes': len(g.get('meshes', [])),
        'images': len(g.get('images', [])),
        'extensionsUsed': g.get('extensionsUsed', []),
    }


def main():
    report = {'probes': {}, 'moons': {}, 'errors': []}
    tasks = []
    for pid, (rel, rot) in PROBE_MODELS.items():
        tasks.append(('probes', pid, rel, rot))
    for mid, rel in MOON_MODELS.items():
        tasks.append(('moons', mid, rel, None))

    # 先下载所有 gltf 及其依赖（同一 rel 只抓一次 JSON）
    cache_g = {}
    for kind, mid, rel, rot in tasks:
        out_glb = os.path.join(ROOT, 'models', 'probes' if kind == 'probes' else 'moons_glb', mid + '.glb')
        try:
            abs_url = EYES_BASE + rel
            lp = ensure_url(abs_url)
            if not lp:
                raise RuntimeError('gltf 下载失败 ' + abs_url)
            if rel not in cache_g:
                cache_g[rel] = json.load(open(lp, encoding='utf-8'))
            rel_dir = abs_url.rsplit('/', 1)[0] + '/'
            info = pack_glb(cache_g[rel], rel_dir, out_glb, wrap_euler=rot)
            report[kind][mid] = info
            print('[%s] %s -> %.2fMB tris=%d imgs=%d ext=%s' % (
                kind, mid, info['mb'], info['tris'], info['images'], info['extensionsUsed']), flush=True)
        except Exception as e:
            report['errors'].append({'id': mid, 'error': str(e)})
            print('ERROR %s: %s' % (mid, e), flush=True)

    with open(os.path.join(ROOT, 'assets_dl', 'eyes_models_report.json'), 'w', encoding='utf-8') as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
    print('DONE. errors =', len(report['errors']), flush=True)


if __name__ == '__main__':
    main()
