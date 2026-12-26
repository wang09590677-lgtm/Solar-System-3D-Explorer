# -*- coding: utf-8 -*-
"""
中国空间站（models/tiangong.glb）精修：高清贴图 + 结构细节几何

保持原有全部节点名 / 层级 / 变换 / 材质名不变（station-control.js 的舱室、太阳翼、机械臂逻辑依赖它们），
只在其上：
  1. 重新生成高细节 PBR 贴图（保留 2048²、WebP）：
     - HULL：舱体蒙皮分格 + 铆钉 + 面板明暗差 + 热控补丁 + 污渍流痕 + 对应法线
     - FITTING / ARRAY_FRAME / TRUSS：金属质感 + 网格/孔洞结构 + 法线
     - ARRAY（太阳翼正面）：深蓝晶硅电池片 + 银白色主栅线 + 细副栅 + 单片色差 + 高光粗糙度
     - ARRAY_BACK（太阳翼背面）：琥珀色聚酰亚胺背板 + 电路栅线
     - RADIATOR：白色辐射散热片 + 密集热管条纹
  2. 追加细节几何（按世界坐标构造后转换到父节点局部坐标，随父节点一起收放/转动）：
     - 太阳翼：翼面边框、横向分隔肋、端部铰接框、根部张紧杆
     - 舱体：EVA 舱外扶手（U 型，按实际表面半径贴合）、外置载荷包（金色 MLI）、线缆/管路
     - 高增益天线：抛物面碟 + 馈源 + 三脚架 + 边框；节点舱鞭状天线
     - 姿控推进器组（RCS）：喷管簇
     - 翼根部桁架：交叉斜撑

运行：用带 numpy + Pillow(webp) 的 Python（见 README 或本机 envs/default）
  python tools/upgrade_tiangong.py
"""
import io
import math
import os
import shutil
import struct
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_io import read_glb, write_glb  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
GLB = os.path.join(ROOT, 'models', 'tiangong.glb')
BACKUP = os.path.join(ROOT, 'assets_dl', 'glb_backup', 'tiangong_prew2.glb')
TEX_OUT = os.path.join(ROOT, 'shots', 'tg_new_tex')  # 预览用

rng = np.random.default_rng(20261226)


# ───────────────────────── 贴图工具 ─────────────────────────

def to_normal(height, strength=3.0):
    h_l = np.roll(height, 1, axis=1)
    h_r = np.roll(height, -1, axis=1)
    h_u = np.vstack([height[:1, :], height[:-1, :]])
    h_d = np.vstack([height[1:, :], height[-1:, :]])
    dx = (h_r - h_l) * strength
    dy = (h_d - h_u) * strength
    nx, ny = -dx, dy
    nz = np.ones_like(height)
    n = np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([nx / n * 0.5 + 0.5, ny / n * 0.5 + 0.5, nz / n * 0.5 + 0.5], axis=-1)
    return (np.clip(rgb, 0, 1) * 255).astype(np.uint8)


def smooth_noise(size, scale, seed):
    r = np.random.default_rng(seed)
    small = r.normal(0, 1, (scale, scale)).astype(np.float32)
    im = Image.fromarray(small, mode='F').resize((size, size), Image.BICUBIC)
    a = np.array(im, dtype=np.float32)
    m = np.abs(a).max() or 1.0
    return a / m


def pil_to_webp_bytes(arr_or_im, quality=92, lossless=False):
    if isinstance(arr_or_im, np.ndarray):
        im = Image.fromarray(arr_or_im.astype(np.uint8))
    else:
        im = arr_or_im
    buf = io.BytesIO()
    im.save(buf, format='WEBP', quality=quality, method=6, lossless=lossless)
    return buf.getvalue()


def make_hull_textures(S=2048):
    """舱体蒙皮：分格线 + 铆钉 + 面板色差 + 热控补丁 + 细微流痕。"""
    cell = S // 8  # 8x8 大分格
    base = np.zeros((S, S, 3), np.float32)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    # 大面板色块：每格一个轻微亮度偏移
    off = rng.normal(0, 4.5, (8, 8)).astype(np.float32)
    off = np.repeat(np.repeat(off, cell, axis=0), cell, axis=1)
    warm = rng.normal(0, 2.0, (8, 8)).astype(np.float32)
    warm = np.repeat(np.repeat(warm, cell, axis=0), cell, axis=1)
    n1 = smooth_noise(S, 32, 1) * 3.0
    n2 = smooth_noise(S, 128, 2) * 2.2
    n3 = smooth_noise(S, 512, 3) * 1.2
    for c in range(3):
        base[..., c] = 226 + off + (warm if c == 0 else (-warm * 0.4 if c == 2 else 0)) + n1 + n2 + n3

    height = np.zeros((S, S), np.float32)
    height += n2 * 0.08 + smooth_noise(S, 700, 4) * 0.05

    # 小分格细线（每大格 2x2 细分）
    sub = S // 16
    for k in range(0, S, sub):
        base[k:k + 1, :, :] = base[k:k + 1, :, :] * 0.86
        base[:, k:k + 1, :] = base[:, k:k + 1, :] * 0.86
        height[k, :] -= 0.45
        height[:, k] -= 0.45

    # 热控补丁 / 检修口（矩形灰蓝块、深灰块、米色块）+ 铆钉点
    im = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8))
    dr = ImageDraw.Draw(im)
    rivets = []
    for k in range(0, S, cell):
        for x in range(0, S, 20):
            rivets.append((x, k + 6))
            rivets.append((k + 6, x))

    def rect_patch(x0, y0, w, h, col, outline=(150, 153, 158)):
        dr.rectangle([x0, y0, x0 + w, y0 + h], fill=col, outline=outline, width=2)
        # 四角螺丝
        for sx in (x0 + 8, x0 + w - 8):
            for sy in (y0 + 8, y0 + h - 8):
                dr.ellipse([sx - 2, sy - 2, sx + 2, sy + 2], fill=(110, 112, 118))

    patches = [
        (60, 90, 700, 230, (142, 150, 162)), (980, 80, 260, 120, (120, 126, 134)),
        (1230, 1150, 680, 210, (145, 153, 165)), (300, 1300, 210, 190, (170, 165, 150)),
        (760, 760, 120, 120, (95, 100, 108)), (150, 300, 90, 90, (110, 115, 122)),
        (1700, 420, 220, 95, (125, 131, 140)), (650, 1700, 480, 120, (150, 156, 166)),
        (1100, 520, 160, 300, (160, 164, 170)), (80, 1720, 300, 160, (128, 134, 142)),
        (1850, 1500, 140, 240, (112, 118, 128)), (420, 600, 180, 130, (195, 197, 200)),
        (1350, 300, 150, 150, (185, 187, 190)), (240, 980, 90, 60, (205, 160, 70)),
        (1560, 1980 - 120, 220, 80, (200, 160, 80)),
    ]
    for p in patches:
        rect_patch(*p)
    # 圆形舱口/窗盖
    for (cx, cy, r) in [(500, 420, 46), (1050, 900, 38), (1600, 700, 52), (380, 1680, 34), (1900, 1000, 42)]:
        dr.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(48, 52, 58), outline=(130, 134, 140), width=4)
        dr.ellipse([cx - r + 8, cy - r + 8, cx + r - 8, cy + r - 8], fill=(70, 76, 86), outline=(170, 174, 180), width=2)
    arr = np.array(im, np.float32)

    # 主分格缝（画在补丁之上，模拟接缝贯通）+ 铆钉高光/暗点
    for k in range(0, S, cell):
        arr[k:k + 2, :, :] *= 0.72
        arr[:, k:k + 2, :] *= 0.72
        arr[k + 2:k + 3, :, :] = np.minimum(255, arr[k + 2:k + 3, :, :] * 1.05)
        height[k:k + 2, :] = -1.6
        height[:, k:k + 2] = -1.6
    for (rx, ry) in rivets:
        y0, y1 = max(0, ry - 2), min(S, ry + 3)
        x0, x1 = max(0, rx - 2), min(S, rx + 3)
        arr[y0:y1, x0:x1] = arr[y0:y1, x0:x1] * 0.78 + 28
        height[y0:y1, x0:x1] = 0.9
    # 竖向细微流痕（污渍）
    streak = np.zeros((S, S), np.float32)
    for _ in range(40):
        sx = int(rng.integers(0, S))
        sy = int(rng.integers(0, S // 2))
        w = int(rng.integers(3, 12))
        l = int(rng.integers(80, 400))
        prof = np.linspace(0, 1, l)[:, None]
        streak[sy:min(S, sy + l), max(0, sx - w):min(S, sx + w)] -= prof * 5
    arr = np.clip(arr + streak[..., None], 0, 255)

    nrm = to_normal(height, strength=2.2)
    # MR：G 粗糙度（白漆阳极氧化 0.5~0.68），B 金属度（0.08）
    mr_h = 150 + smooth_noise(S, 64, 7) * 22 + smooth_noise(S, 200, 8) * 12
    mr = np.zeros((S, S, 3), np.uint8)
    mr[..., 0] = 0
    mr[..., 1] = np.clip(mr_h, 110, 210).astype(np.uint8)
    mr[..., 2] = 22
    return arr.astype(np.uint8), nrm, mr[..., :3]


def make_solar_textures(S=2048):
    """太阳翼正面：深蓝电池片 + 银白主栅 + 细副栅 + 单片色差；背面：琥珀聚酰亚胺。"""
    n_cells = 12
    cs = S // n_cells
    r = np.random.default_rng(9)
    shade = r.uniform(-10, 10, (n_cells + 1, n_cells + 1))
    shade = np.repeat(np.repeat(shade, cs, axis=0), cs, axis=1)[:S, :S]
    grad = smooth_noise(S, 64, 10) * 6
    front = np.zeros((S, S, 3), np.float32)
    front[..., 0] = 22 + shade * 0.7 + grad
    front[..., 1] = 46 + shade * 1.0 + grad
    front[..., 2] = 116 + shade * 2.2 + grad
    height = smooth_noise(S, 256, 11) * 0.06
    # 细副栅（每片 8 条竖线）
    sub = cs // 8
    for x in range(0, S, sub):
        front[:, x:x + 1] = front[:, x:x + 1] * 0.55 + np.array([60, 78, 130]) * 0.45
        height[:, x] -= 0.08
    # 主栅线（电池片间隙，银白色）
    for k in range(0, S, cs):
        front[k:k + 4, :, :] = np.array([176, 184, 196])
        front[:, k:k + 4, :] = np.array([176, 184, 196])
        height[k:k + 4, :] = 0.6
        height[:, k:k + 4] = 0.6
    front = np.clip(front, 0, 255).astype(np.uint8)
    front_n = to_normal(height, strength=2.6)
    # MR：金属度 ~0.32、粗糙度 0.26（晶硅玻璃盖板反光）
    mr = np.zeros((S, S, 3), np.uint8)
    mr[..., 1] = 68
    mr[..., 2] = 82

    # 背面：琥珀色 Kapton + 栅线
    back = np.zeros((S, S, 3), np.float32)
    bn = smooth_noise(S, 128, 12) * 10
    back[..., 0] = 156 + bn
    back[..., 1] = 104 + bn
    back[..., 2] = 40 + bn * 0.5
    for k in range(0, S, cs):
        back[k:k + 2, :] = np.array([110, 78, 36])
        back[:, k:k + 2] = np.array([110, 78, 36])
    for x in range(0, S, sub):
        back[:, x:x + 1] = back[:, x:x + 1] * 0.82
    back = np.clip(back, 0, 255).astype(np.uint8)
    return front, front_n, mr, back


def make_metal_grid(S=2048, base=(150, 154, 160), line=(96, 100, 108), step=128, hole=False):
    arr = np.zeros((S, S, 3), np.float32)
    n = smooth_noise(S, 96, 21) * 9
    for c in range(3):
        arr[..., c] = base[c] + n
    h = np.zeros((S, S), np.float32)
    for k in range(0, S, step):
        arr[k:k + 4, :] = line
        arr[:, k:k + 4] = line
        h[k:k + 4, :] = -1.2
        h[:, k:k + 4] = -1.2
        if hole:
            for j in range(0, S, step):
                # 格栅中的暗孔（模拟桁架/机架开孔）
                x0, y0 = j + step // 4, k + step // 4
                s = step // 8
                arr[y0 - s:y0 + s, x0 - s:x0 + s] = np.array(line) * 0.55
    return np.clip(arr, 0, 255).astype(np.uint8), to_normal(h, 2.0)


def make_radiator_textures(S=2048):
    arr = np.zeros((S, S, 3), np.float32)
    n = smooth_noise(S, 128, 31) * 4
    for c in range(3):
        arr[..., c] = 232 + n
    h = np.zeros((S, S), np.float32)
    # 热管条纹（竖向密纹）
    for x in range(0, S, 20):
        arr[:, x:x + 3] = np.array([196, 200, 206])
        h[:, x:x + 3] = -0.9
    # 横向分段缝
    for y in range(0, S, 512):
        arr[y:y + 5, :] = np.array([130, 134, 140])
        h[y:y + 5, :] = -1.8
    # 边缘铝框
    arr[0:24, :] = np.array([168, 172, 178])
    arr[-24:, :] = np.array([168, 172, 178])
    arr[:, 0:24] = np.array([168, 172, 178])
    arr[:, -24:] = np.array([168, 172, 178])
    return np.clip(arr, 0, 255).astype(np.uint8), to_normal(h, 2.4)


# ───────────────────────── 几何工具（纯 numpy） ─────────────────────────

def normalize(v):
    v = np.asarray(v, np.float64)
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.where(n < 1e-12, 1, n)


def basis_from_axis(axis):
    w = normalize(axis)
    up = np.array([0, 1.0, 0]) if abs(w[1]) < 0.9 else np.array([1.0, 0, 0])
    u = normalize(np.cross(up, w))
    v = np.cross(w, u)
    return u, v, w


def cyl_geo(p0, p1, r0, r1=None, seg=12, cap=True):
    """圆台（r0 起点半径、r1 终点半径）。返回 (tris Nx3x3, norms Nx3x3) 平面法线三角面。"""
    r1 = r0 if r1 is None else r1
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    u, v, w = basis_from_axis(p1 - p0)
    L = np.linalg.norm(p1 - p0)
    slope = (r0 - r1) / max(L, 1e-6)
    tris, norms = [], []
    for i in range(seg):
        a0, a1 = 2 * math.pi * i / seg, 2 * math.pi * (i + 1) / seg
        d0, d1 = u * math.cos(a0) + v * math.sin(a0), u * math.cos(a1) + v * math.sin(a1)
        b0, b1 = p0 + d0 * r0, p0 + d1 * r0
        t0, t1 = p1 + d0 * r1, p1 + d1 * r1
        n0 = normalize(d0 + w * slope)
        n1 = normalize(d1 + w * slope)
        tris.append(np.array([b0, b1, t1])); norms.append(np.array([n0, n0, n1]))
        tris.append(np.array([b0, t1, t0])); norms.append(np.array([n0, n1, n1]))
        if cap:
            if r0 > 1e-6:
                c0 = p0
                tris.append(np.array([c0, b1, b0])); norms.append(np.tile(-w, (3, 1)))
            if r1 > 1e-6:
                c1 = p1
                tris.append(np.array([c1, t0, t1])); norms.append(np.tile(w, (3, 1)))
    return np.array(tris), np.array(norms)


def box_geo(center, size):
    c = np.asarray(center, float)
    hx, hy, hz = np.asarray(size, float) / 2.0
    P = np.array([[x, y, z] for x in (-hx, hx) for y in (-hy, hy) for z in (-hz, hz)]) + c
    # 索引：bit0=x(+), bit1=y(+), bit2=z(+)
    faces = [
        (1, 5, 7, 3, (1, 0, 0)), (0, 2, 6, 4, (-1, 0, 0)),
        (2, 3, 7, 6, (0, 1, 0)), (0, 4, 5, 1, (0, -1, 0)),
        (4, 6, 7, 5, (0, 0, 1)), (0, 1, 3, 2, (0, 0, -1)),
    ]
    # 注意索引映射：P 的下标 = x*4 + y*2 + z（x∈{0,1}）
    def idx(ix, iy, iz):
        return ix * 4 + iy * 2 + iz
    faces = [
        (idx(1, 0, 0), idx(1, 0, 1), idx(1, 1, 1), idx(1, 1, 0), (1, 0, 0)),
        (idx(0, 0, 0), idx(0, 1, 0), idx(0, 1, 1), idx(0, 0, 1), (-1, 0, 0)),
        (idx(0, 1, 0), idx(1, 1, 0), idx(1, 1, 1), idx(0, 1, 1), (0, 1, 0)),
        (idx(0, 0, 0), idx(0, 0, 1), idx(1, 0, 1), idx(1, 0, 0), (0, -1, 0)),
        (idx(0, 0, 1), idx(0, 1, 1), idx(1, 1, 1), idx(1, 0, 1), (0, 0, 1)),
        (idx(0, 0, 0), idx(1, 0, 0), idx(1, 1, 0), idx(0, 1, 0), (0, 0, -1)),
    ]
    tris, norms = [], []
    for i0, i1, i2, i3, n in faces:
        nn = np.tile(np.array(n, float), (3, 1))
        tris.append(np.array([P[i0], P[i1], P[i2]])); norms.append(nn)
        tris.append(np.array([P[i0], P[i2], P[i3]])); norms.append(nn)
    return np.array(tris), np.array(norms)


def box_uv_and_pack(tris, norms):
    """按面法线主方向做平面投影，返回 (positions, normals, uvs) float32 数组（非索引三角流）。"""
    t = tris.reshape(-1, 3)
    n = norms.reshape(-1, 3)
    uv = np.zeros((len(t), 2), np.float32)
    # 以三角形面法线决定投影平面（每个三角形整体一致）
    f_n = norms.mean(axis=1)
    for i in range(len(tris)):
        ax = int(np.argmax(np.abs(f_n[i])))
        if ax == 0:
            u, v = tris[i][:, 2], tris[i][:, 1]
        elif ax == 1:
            u, v = tris[i][:, 0], tris[i][:, 2]
        else:
            u, v = tris[i][:, 0], tris[i][:, 1]
        s = 0.42
        uv[i * 3 + 0] = [u[0] * s, v[0] * s]
        uv[i * 3 + 1] = [u[1] * s, v[1] * s]
        uv[i * 3 + 2] = [u[2] * s, v[2] * s]
    return (t.astype(np.float32), n.astype(np.float32), uv)


class Adder:
    """收集每个父节点下、按材质分组的新几何（世界坐标，写入时转换到父局部）。"""
    def __init__(self):
        self.batches = {}  # (parent_name, mat_name) -> list of (tris, norms)

    def add(self, parent_name, mat_name, tris, norms):
        self.batches.setdefault((parent_name, mat_name), []).append((tris, norms))

    def cyl(self, parent, mat, p0, p1, r0, r1=None, seg=10, cap=True):
        t, n = cyl_geo(p0, p1, r0, r1, seg, cap)
        self.add(parent, mat, t, n)

    def box(self, parent, mat, center, size):
        t, n = box_geo(center, size)
        self.add(parent, mat, t, n)

    def handrail(self, parent, pos, along, out, length=0.6, stand=0.22, r=0.028):
        pos = np.asarray(pos, float)
        along = normalize(along)
        out = normalize(out)
        a = pos - along * length / 2
        b = pos + along * length / 2
        self.cyl(parent, 'FITTING', a, a + out * stand, r, seg=6)
        self.cyl(parent, 'FITTING', b, b + out * stand, r, seg=6)
        self.cyl(parent, 'FITTING', a + out * stand, b + out * stand, r, seg=6)


# ───────────────────────── GLB 矩阵 / accessor 工具 ─────────────────────────

def quat_mat(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0],
        [0, 0, 0, 1],
    ], float)


def local_matrix(n):
    if 'matrix' in n:
        return np.array(n['matrix'], float).reshape(4, 4).T
    m = quat_mat(n.get('rotation', [0, 0, 0, 1]))
    s = np.asarray(n.get('scale', [1, 1, 1]), float)
    m[:3, :3] = m[:3, :3] @ np.diag(s)
    m[:3, 3] = n.get('translation', [0, 0, 0])
    return m


def read_positions(js, bin_, acc_idx):
    acc = js['accessors'][acc_idx]
    bv = js['bufferViews'][acc['bufferView']]
    off = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    stride = bv.get('byteStride', 12)
    out = np.zeros((acc['count'], 3), np.float32)
    for i in range(acc['count']):
        out[i] = struct.unpack_from('<fff', bin_, off + i * stride)
    return out


# ───────────────────────── 主流程 ─────────────────────────

def main():
    js, bin_ = read_glb(GLB)
    os.makedirs(os.path.dirname(BACKUP), exist_ok=True)
    if not os.path.exists(BACKUP):
        shutil.copy2(GLB, BACKUP)

    nodes = js['nodes']
    node_idx = {n.get('name'): i for i, n in enumerate(nodes)}
    mat_idx = {m.get('name'): i for i, m in enumerate(js['materials'])}

    # 世界矩阵 & 父节点映射
    parent_map = {}
    for i, n in enumerate(nodes):
        for c in n.get('children', []):
            parent_map[c] = i

    world_cache = {}

    def world_mat(i):
        if i in world_cache:
            return world_cache[i]
        m = local_matrix(nodes[i])
        if i in parent_map:
            m = world_mat(parent_map[i]) @ m
        world_cache[i] = m
        return m

    for i in range(len(nodes)):
        world_mat(i)

    # 提取某节点「自身网格」的世界坐标顶点（用于按实际表面放置扶手）
    def surface_points(name):
        i = node_idx[name]
        n = nodes[i]
        if 'mesh' not in n:
            return np.zeros((0, 3))
        m = world_mat(i)
        pts = []
        for pr in js['meshes'][n['mesh']]['primitives']:
            p = read_positions(js, bin_, pr['attributes']['POSITION'])
            ph = np.hstack([p, np.ones((len(p), 1))])
            pw = (ph @ m.T)[:, :3]
            pts.append(pw)
        return np.vstack(pts) if pts else np.zeros((0, 3))

    adder = Adder()

    # ── 1. 太阳翼：边框 + 横肋 + 端框（ARRAY_FRAME）──
    wing_defs = []
    for i, n in enumerate(nodes):
        nm = n.get('name', '')
        if 'ARRAY' not in nm or nm.endswith('_DRIVE'):
            continue
        if 'mesh' not in n:
            continue
        # 只处理翼面本身（含 ARRAY 材质）
        mats = [pr.get('material') for pr in js['meshes'][n['mesh']]['primitives']]
        if mat_idx['ARRAY'] not in mats:
            continue
        # 世界包围盒
        m = world_mat(i)
        pts = surface_points(nm)
        lo, hi = pts.min(axis=0), pts.max(axis=0)
        wing_defs.append((nm, (lo + hi) / 2, hi - lo))

    for nm, c, sz in wing_defs:
        # 沿长轴（尺寸最大的水平轴：X 或 Z）方向
        long_axis = 0 if sz[0] > sz[2] else 2
        L = sz[long_axis]
        W = sz[2 - long_axis] if long_axis == 0 else sz[0]
        thick = max(0.06, min(0.2, sz[1] * 0.6))
        def pos(w_off, l_off):
            p = np.array(c, float)
            if long_axis == 2:
                p[0] += w_off; p[2] += l_off
            else:
                p[2] += w_off; p[0] += l_off
            return p
        def dims(w, l, h):
            return (w, h, l) if long_axis == 2 else (l, h, w)
        # 两根长边梁
        for s in (-1, 1):
            adder.box(nm, 'ARRAY_FRAME', pos(s * (W / 2 - 0.06), 0), dims(0.12, L, thick))
        # 两端框
        for s in (-1, 1):
            adder.box(nm, 'ARRAY_FRAME', pos(0, s * (L / 2 - 0.1)), dims(W, 0.2, thick))
        # 横向分隔肋：每 ~1.8m 一根（翼面分块结构）
        n_rib = int(max(4, round(L / 1.85)))
        for k in range(1, n_rib):
            off = -L / 2 + L * k / n_rib
            adder.box(nm, 'ARRAY_FRAME', pos(0, off), dims(W - 0.1, 0.06, thick * 0.85))
        # 中间铰链块（把翼分成前后两片的折叠铰）
        adder.box(nm, 'ARRAY_FRAME', pos(0, 0), dims(W, 0.14, thick * 1.2))
        # 根部与端部的张紧杆（沿翼宽方向斜拉）
        for s in (-1, 1):
            p_a = pos(-W / 2 + 0.06, s * (L / 2 - 0.3))
            p_b = pos(W / 2 - 0.06, s * (L / 2 - 0.3))
            adder.cyl(nm, 'ARRAY_FRAME', p_a, p_b, 0.045, seg=6)

    # 翼根部（DRIVE 与 TRUSS）之间的斜撑，让翼根看起来有承力结构
    for drive in ('WENTIAN_ARRAY_AFT_DRIVE', 'WENTIAN_ARRAY_FWD_DRIVE',
                  'MENGTIAN_ARRAY_AFT_DRIVE', 'MENGTIAN_ARRAY_FWD_DRIVE'):
        i = node_idx[drive]
        c = world_mat(i)[:3, 3]
        truss = 'WENTIAN_TRUSS' if 'WENTIAN' in drive else 'MENGTIAN_TRUSS'
        for dy in (-0.35, 0.35):
            for dz in (-0.35, 0.35):
                adder.cyl(drive, 'TRUSS', (c[0], c[1] + dy * 0.4, c[2] + dz * 0.3),
                          (c[0], c[1] + dy * 2.4, c[2] + dz * 5.5), 0.045, seg=6)

    # ── 2. 舱体 EVA 扶手 + 线缆管路 + 外置载荷 ──
    def handrails_along_z(parent, z_list, angles_deg, center_y, R_guess):
        sp = surface_points(parent)
        if not len(sp):
            return
        for z in z_list:
            for ang in angles_deg:
                a = math.radians(ang)
                d = np.array([math.sin(a), math.cos(a), 0.0])
                out = d.copy()
                # 找同方向附近、同 z 附近的表面点
                rel = sp - np.array([0, center_y, z])
                ang_v = np.arctan2(rel[:, 0], rel[:, 1])
                da = np.abs(np.angle(np.exp(1j * (ang_v - a))))
                sel = (da < math.radians(10)) & (np.abs(rel[:, 2]) < 0.6)
                if sel.sum() < 3:
                    r = R_guess
                else:
                    r = float(np.percentile(np.linalg.norm(sp[sel][:, :2] - np.array([0, center_y]), axis=1), 85))
                p = np.array([d[0] * r, center_y + d[1] * r, z])
                adder.handrail(parent, p, (0, 0, 1), out, length=0.62)

    def handrails_along_x(parent, x_list, angles_deg, center_y, R_guess):
        sp = surface_points(parent)
        if not len(sp):
            return
        for x in x_list:
            for ang in angles_deg:
                a = math.radians(ang)
                d = np.array([math.sin(a), math.cos(a)])  # (y?,z?) —— 用 x 横截面 (z,y)
                dz, dy = math.sin(a), math.cos(a)
                rel = sp - np.array([x, center_y, 0])
                ang_v = np.arctan2(rel[:, 2], rel[:, 1])
                da = np.abs(np.angle(np.exp(1j * (ang_v - a))))
                sel = (da < math.radians(12)) & (np.abs(rel[:, 0]) < 0.7)
                if sel.sum() < 3:
                    r = R_guess
                else:
                    r = float(np.percentile(np.hypot(sp[sel][:, 2], sp[sel][:, 1] - center_y), 85))
                p = np.array([x, center_y + dy * r, dz * r])
                adder.handrail(parent, p, (1, 0, 0), (0, dy, dz), length=0.62)

    handrails_along_z('TIANHE_LARGE_CYLINDER', [-11.2, -10.1, -9.0, -7.9, -6.8, -5.7], [-50, 50, -118, 118], 4.08, 2.1)
    handrails_along_z('TIANHE_SMALL_CYLINDER', [-4.2, -3.1, -2.0], [-52, 52, -120, 120], 3.81, 2.05)
    handrails_along_z('TIANZHOU_AFT', [-24.2, -23.0, -21.8, -20.6, -19.4], [-50, 50], 3.98, 1.7)
    handrails_along_x('WENTIAN_BODY', [-11.4, -10.2, -9.0, -7.8, -6.6, -5.4, -4.2, -3.0], [-46, 46, -122, 122], 3.76, 2.1)
    handrails_along_x('MENGTIAN_BODY', [3.6, 4.8, 6.0, 7.2, 8.4, 9.6, 10.8], [-46, 46, -122, 122], 3.76, 2.1)

    # 线缆 / 管路（沿舱体贴面纵向细管，FITTING 金属）
    for parent, zs, R_guess in [('TIANHE_LARGE_CYLINDER', (-11.9, -5.0), 2.12), ('TIANHE_RESOURCE', (-14.9, -11.6), 2.05)]:
        cyc = 4.08 if parent == 'TIANHE_LARGE_CYLINDER' else 3.81
        sp = surface_points(parent)
        for ang in (-18, 18, 160):
            a = math.radians(ang)
            rel = sp - np.array([0, cyc, 0])
            ang_v = np.arctan2(rel[:, 0], rel[:, 1])
            da = np.abs(np.angle(np.exp(1j * (ang_v - a))))
            sel = da < math.radians(8)
            r = float(np.percentile(np.hypot(sp[sel][:, 0], sp[sel][:, 1] - cyc), 85)) if sel.sum() > 3 else R_guess
            p0 = (math.sin(a) * (r + 0.05), cyc + math.cos(a) * (r + 0.05), zs[0])
            p1 = (math.sin(a) * (r + 0.05), cyc + math.cos(a) * (r + 0.05), zs[1])
            adder.cyl(parent, 'FITTING', p0, p1, 0.045, seg=6)

    # 金色 MLI 外置载荷包（挂在舱体下侧 / 侧面，避开顶部机械臂区域）
    for parent, xs in [('WENTIAN_BODY', [-10.6, -8.2, -5.8, -3.4]), ('MENGTIAN_BODY', [4.4, 6.8, 9.2, 11.2])]:
        sp = surface_points(parent)
        for x in xs:
            for ang in (152, -152):
                a = math.radians(ang)
                dz, dy = math.sin(a), math.cos(a)
                rel = sp - np.array([x, 3.76, 0])
                ang_v = np.arctan2(rel[:, 2], rel[:, 1])
                da = np.abs(np.angle(np.exp(1j * (ang_v - a))))
                sel = (da < math.radians(10)) & (np.abs(rel[:, 0]) < 0.6)
                r = float(np.percentile(np.hypot(sp[sel][:, 2], sp[sel][:, 1] - 3.76), 80)) if sel.sum() > 3 else 2.1
                rr = r + 0.22
                adder.box(parent, 'MLI', (x, 3.76 + dy * rr, dz * rr), (0.95, 0.45, 0.6))
            # 银白涂层的小型散热/电源盒（交错角度，避免重叠）
            adder.box(parent, 'HULL', (x, 3.76 + 2.32, 0.0), (0.7, 0.22, 0.5)) if abs(x) < 4.5 else None

    # ── 3. 高增益天线碟（TIANHE_HGA）+ 鞭状天线 ──
    hga = node_idx['TIANHE_HGA']
    hc = world_mat(hga)[:3, 3]  # (0, 6.48, -12.4)
    center = np.array([hc[0], hc[1] + 0.55, hc[2]])
    R = 0.78
    # 抛物面壳（多圈圆台拼接）
    rings = 6
    prev = center.copy()
    prev_r = 0.05
    for k in range(1, rings + 1):
        t = k / rings
        rr = R * t
        hh = center + np.array([0, 0.42 * t * t, 0])
        t_, n_ = cyl_geo(prev, hh, prev_r, rr, seg=28, cap=False)
        adder.add('TIANHE_HGA', 'HULL', t_, n_)
        prev, prev_r = hh, rr
    # 边缘环（圆管近似）
    for i in range(24):
        a0, a1 = 2 * math.pi * i / 24, 2 * math.pi * (i + 1) / 24
        top_r = np.array([math.sin(a0) * R, center[1] + 0.42, center[2] + math.cos(a0) * R])
        top_r2 = np.array([math.sin(a1) * R, center[1] + 0.42, center[2] + math.cos(a1) * R])
        adder.cyl('TIANHE_HGA', 'FITTING', top_r, top_r2, 0.035, seg=6)
    # 馈源喇叭 + 三脚支架
    feed = center + np.array([0, 1.25, 0])
    adder.cyl('TIANHE_HGA', 'FITTING', center, feed, 0.04, seg=8)
    adder.cyl('TIANHE_HGA', 'DOCK', feed, feed + np.array([0, 0.22, 0]), 0.09, 0.05, seg=12)
    for a in (0, 120, 240):
        ar = math.radians(a)
        rim = center + np.array([math.sin(ar) * R * 0.92, 0.38, math.cos(ar) * R * 0.92])
        adder.cyl('TIANHE_HGA', 'FITTING', rim, feed, 0.018, seg=6)

    # 节点舱鞭状天线（细杆 + 根部绝缘套）
    for ang, length in [(-60, 2.6), (60, 2.6), (135, 2.2), (-135, 2.2)]:
        a = math.radians(ang)
        base = np.array([math.sin(a) * 2.05, 3.81 + math.cos(a) * 2.05, 1.55])
        out = np.array([math.sin(a), math.cos(a), 0.0])
        adder.cyl('TIANHE_NODE', 'FITTING', base, base + out * 0.35, 0.06, seg=8)
        adder.cyl('TIANHE_NODE', 'HULL', base + out * 0.35, base + out * length, 0.028, 0.012, seg=6)

    # ── 4. 姿控 RCS 喷管簇（资源舱后段四角）──
    for sx in (-1, 1):
        for sy in (-1, 1):
            base = np.array([sx * 1.72, 3.81 + sy * 1.72, -14.55])
            adder.box('TIANHE_RESOURCE', 'FITTING', base, (0.36, 0.36, 0.5))
            for dz in (-0.14, 0.14):
                d = np.array([sx * 0.8, sy * 0.6, 0.0])
                d /= np.linalg.norm(d)
                p0 = base + d * 0.16 + np.array([0, 0, dz])
                adder.cyl('TIANHE_RESOURCE', 'DOCK', p0, p0 + d * 0.3, 0.05, 0.11, seg=10)

    # ── 5. 翼端桁架交叉斜撑（WENTIAN_TRUSS / MENGTIAN_TRUSS）──
    for truss in ('WENTIAN_TRUSS', 'MENGTIAN_TRUSS'):
        i = node_idx[truss]
        c = world_mat(i)[:3, 3]
        for dz0, dz1 in [(-1.2, 1.2), (1.2, -1.2)]:
            adder.cyl(truss, 'TRUSS', (c[0] - 0.6, c[1] - 0.5, c[2] + dz0 * 2), (c[0] + 0.6, c[1] + 0.5, c[2] + dz1 * 2), 0.05, seg=6)
            adder.cyl(truss, 'TRUSS', (c[0] - 0.6, c[1] + 0.5, c[2] + dz0 * 2), (c[0] + 0.6, c[1] - 0.5, c[2] + dz1 * 2), 0.05, seg=6)

    # ── 贴图升级：定位材质对应的图片索引 ──
    images = js['images']

    def tex_source(mat_name, kind):
        m = js['materials'][mat_idx[mat_name]]
        if kind == 'base':
            t = m.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        elif kind == 'mr':
            t = m.get('pbrMetallicRoughness', {}).get('metallicRoughnessTexture')
        elif kind == 'normal':
            t = m.get('normalTexture')
        if not t:
            return None
        tex_i = t['index']
        tx = js['textures'][tex_i]
        src = tx.get('source')
        if src is None:
            src = tx.get('extensions', {}).get('EXT_texture_webp', {}).get('source')
        return src

    new_img_bytes = {}  # image index -> (bytes, mime)

    def set_img(idx, arr, quality=92):
        if idx is None:
            return
        new_img_bytes[idx] = (pil_to_webp_bytes(arr, quality=quality), 'image/webp')

    hull_d, hull_n, hull_mr = make_hull_textures(2048)
    set_img(tex_source('HULL', 'base'), hull_d, 90)
    set_img(tex_source('HULL', 'normal'), hull_n, 90)
    set_img(tex_source('HULL', 'mr'), hull_mr, 90)

    f_d, f_n = make_metal_grid(2048, (164, 168, 174), (108, 112, 120), 128, True)
    set_img(tex_source('FITTING', 'base'), f_d, 88)
    set_img(tex_source('FITTING', 'normal'), f_n, 88)

    af_d, af_n = make_metal_grid(2048, (178, 182, 188), (118, 122, 130), 256, True)
    set_img(tex_source('ARRAY_FRAME', 'base'), af_d, 88)
    set_img(tex_source('ARRAY_FRAME', 'normal'), af_n, 88)
    t_d, t_n = make_metal_grid(2048, (166, 170, 176), (100, 105, 112), 128, True)
    set_img(tex_source('TRUSS', 'base'), t_d, 88)
    set_img(tex_source('TRUSS', 'normal'), t_n, 88)

    s_d, s_n, s_mr, sb_d = make_solar_textures(2048)
    set_img(tex_source('ARRAY', 'base'), s_d, 90)
    set_img(tex_source('ARRAY', 'normal'), s_n, 88)
    set_img(tex_source('ARRAY', 'mr'), s_mr, 88)
    set_img(tex_source('ARRAY_BACK', 'base'), sb_d, 90)

    r_d, r_n = make_radiator_textures(2048)
    set_img(tex_source('RADIATOR', 'base'), r_d, 90)
    set_img(tex_source('RADIATOR', 'normal'), r_n, 88)

    # 保存贴图预览（便于核对）
    os.makedirs(TEX_OUT, exist_ok=True)
    Image.fromarray(hull_d).resize((768, 768)).save(os.path.join(TEX_OUT, 'hull_d.png'))
    Image.fromarray(s_d).resize((768, 768)).save(os.path.join(TEX_OUT, 'solar_d.png'))

    # ── 组装新的 GLB 二进制：顺序 = 几何 bufferView → 图片 → 新几何 ──
    old_bvs = js['bufferViews']
    acc_used = sorted(set(acc['bufferView'] for acc in js['accessors'] if 'bufferView' in acc))

    new_bin = bytearray()
    final_bvs = []
    tmp_map = {}

    for old_i in acc_used:
        bv = dict(old_bvs[old_i])
        bv['buffer'] = 0
        off = bv.get('byteOffset', 0)
        chunk = bytes(bin_[off:off + bv['byteLength']])
        while len(new_bin) % 4:
            new_bin.append(0)
        bv['byteOffset'] = len(new_bin)
        new_bin.extend(chunk)
        tmp_map[old_i] = len(final_bvs)
        final_bvs.append(bv)

    # 图片 bufferView：一律新建（含未替换的原图）
    for i, im in enumerate(images):
        if i in new_img_bytes:
            data, mime = new_img_bytes[i]
            im['mimeType'] = mime
        else:
            bv = old_bvs[im['bufferView']]
            data = bytes(bin_[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']])
        while len(new_bin) % 4:
            new_bin.append(0)
        im['bufferView'] = len(final_bvs)
        final_bvs.append({'buffer': 0, 'byteOffset': len(new_bin), 'byteLength': len(data)})
        new_bin.extend(data)

    for acc in js['accessors']:
        if 'bufferView' in acc:
            acc['bufferView'] = tmp_map[acc['bufferView']]

    # 新几何节点：按 (父名, 材质) 合成 primitive，父节点下挂一个新 node
    by_parent = {}
    for (pname, mname), lst in adder.batches.items():
        by_parent.setdefault(pname, []).append((mname, lst))

    added_nodes = 0
    added_tris = 0
    for pname, items in by_parent.items():
        pi = node_idx[pname]
        M = world_mat(pi)
        inv = np.linalg.inv(M)
        rot_inv_t = np.linalg.inv(M[:3, :3]).T
        prims = []
        for mname, lst in items:
            tris = np.vstack([t for t, _ in lst])
            norms = np.vstack([n for _, n in lst])
            tris_l = (tris.reshape(-1, 3) @ inv[:3, :3].T + inv[:3, 3]).reshape(-1, 3, 3)
            norms_l = norms.reshape(-1, 3) @ rot_inv_t
            norms_l /= np.linalg.norm(norms_l, axis=1, keepdims=True)
            norms_l = norms_l.reshape(-1, 3, 3)
            P, N, UV = box_uv_and_pack(tris_l, norms_l)
            n_verts = len(P)
            p_b = P.astype('<f4').tobytes()
            n_b = N.astype('<f4').tobytes()
            u_b = UV.astype('<f4').tobytes()
            bvp = append_to(final_bvs, new_bin, p_b, 34962)
            bvn = append_to(final_bvs, new_bin, n_b, 34962)
            bvu = append_to(final_bvs, new_bin, u_b, 34962)
            accs = []
            accs.append(add_acc(js, {'bufferView': bvp, 'componentType': 5126, 'count': n_verts, 'type': 'VEC3',
                                     'min': [float(v) for v in P.min(axis=0)], 'max': [float(v) for v in P.max(axis=0)]}))
            accs.append(add_acc(js, {'bufferView': bvn, 'componentType': 5126, 'count': n_verts, 'type': 'VEC3'}))
            accs.append(add_acc(js, {'bufferView': bvu, 'componentType': 5126, 'count': n_verts, 'type': 'VEC2'}))
            prims.append({'attributes': {'POSITION': accs[0], 'NORMAL': accs[1], 'TEXCOORD_0': accs[2]},
                          'material': mat_idx[mname], 'mode': 4})
            added_tris += n_verts // 3

        mesh_i = len(js['meshes'])
        js['meshes'].append({'name': 'TG_DETAIL_' + pname, 'primitives': prims})
        new_node = {'name': 'TG_DETAIL_' + pname, 'mesh': mesh_i}
        nodes.append(new_node)
        ni = len(nodes) - 1
        nodes[pi].setdefault('children', []).append(ni)
        added_nodes += 1

    js['bufferViews'] = final_bvs
    js['buffers'] = [{'byteLength': len(new_bin)}]
    total = write_glb(GLB, js, new_bin)
    print('tiangong upgraded: added %d detail nodes / %d tris; total size %.2f MB' % (added_nodes, added_tris, total / 1048576))


def append_to(bvs, b, data, target):
    while len(b) % 4:
        b.append(0)
    bvs.append({'buffer': 0, 'byteOffset': len(b), 'byteLength': len(data), 'target': target})
    b.extend(data)
    return len(bvs) - 1


def add_acc(js, obj):
    js['accessors'].append(obj)
    return len(js['accessors']) - 1


if __name__ == '__main__':
    main()
