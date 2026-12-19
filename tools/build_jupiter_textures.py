# -*- coding: utf-8 -*-
"""生成木星贴图（albedo 8K/4K + 微弱法线贴图）。

数据源：NASA/JPL/Space Science Institute —— PIA07782
「Cassini Best Maps of Jupiter Cylindrical Map」
https://images-assets.nasa.gov/image/PIA07782/PIA07782~orig.tif
原生 3601x1801（0.1 度/像素），是 NASA 公开的**唯一**覆盖全球（含两极）的
木星彩色柱面图。8K 版本是 Lanczos 超采样 + 轻度反锐化，不是原生 8K 细节。

用法：
    python tools/build_jupiter_textures.py [源图路径]
产物：
    textures/jupiter/jupiter_albedo_8k.jpg   8192x4096
    textures/jupiter/jupiter_albedo_4k.jpg   4096x2048（显存不足时回退）
    textures/jupiter/jupiter_normal_4k.jpg   4096x2048 切线空间法线（极其微弱）
"""
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

Image.MAX_IMAGE_PIXELS = None

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'assets_src', 'PIA07782.tif')
OUT = os.path.join(ROOT, 'textures', 'jupiter')

# 大红斑（由源图实测拟合，单位：度）
GRS_LON = 130.7
GRS_LAT = -18.8
GRS_SEMI_LON = 9.5
GRS_SEMI_LAT = 4.1


def build_albedo(im):
    """8K / 4K 反照率贴图。"""
    for tag, w, h in (('8k', 8192, 4096), ('4k', 4096, 2048)):
        big = im.resize((w, h), Image.LANCZOS)
        # 超采样后边缘会略微发软；轻度反锐化把云涡边缘拉回锐利
        big = big.filter(ImageFilter.UnsharpMask(radius=2.0, percent=45, threshold=2))
        p = os.path.join(OUT, 'jupiter_albedo_%s.jpg' % tag)
        big.save(p, quality=93, subsampling=0, optimize=True)
        print('albedo', tag, big.size, '%.1f MB' % (os.path.getsize(p) / 1e6))


def build_normal(im):
    """由亮度反推云顶高度，生成极其微弱的切线空间法线贴图。

    可见光下亮云 = 高层氨冰云（云顶更高），暗带 = 更深的云层。
    只保留中尺度起伏（减去大尺度趋势），避免把整条云带当成"山脊"。
    大红斑额外叠加一个平滑的椭圆隆起（云顶比周围高约 8 km）。
    """
    W, H = 4096, 2048
    src = im.resize((W, H), Image.LANCZOS)
    a = np.asarray(src).astype(np.float32) / 255.0
    lum = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]

    def blur(arr, sigma):
        im8 = Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8))
        return np.asarray(im8.filter(ImageFilter.GaussianBlur(sigma))).astype(np.float32) / 255.0

    # 高通：去掉大尺度明暗（那是云带本身，不是起伏）
    hp = lum - blur(lum, 22.0)
    hp = blur(hp, 1.3)                      # 压掉插值噪点
    height = np.clip(hp * 2.2, -0.25, 0.25)

    # 大红斑隆起
    ys, xs = np.mgrid[0:H, 0:W]
    lon = xs / W * 360.0
    lat = 90.0 - ys / H * 180.0
    dx = (lon - GRS_LON) * np.cos(np.radians(GRS_LAT))
    dy = lat - GRS_LAT
    r = np.sqrt((dx / GRS_SEMI_LON) ** 2 + (dy / GRS_SEMI_LAT) ** 2)
    dome = np.clip(1.0 - r, 0.0, 1.0)
    dome = dome * dome * (3.0 - 2.0 * dome)          # smoothstep
    height += dome * 0.22

    # 梯度：u 方向要除以 cos(lat)（经线向两极收拢），两极做钳制避免爆炸
    dhu = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5
    dhv = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5   # 行向下 = 向南
    coslat = np.maximum(np.cos(np.radians(lat)), 0.18)
    sx = dhu / coslat
    sy = -dhv                        # v 轴向上（北），行向下所以取负

    k = 5.0                          # 斜率强度；配合运行时 normalScale 保持"极其微弱"
    nx = -sx * k
    ny = -sy * k
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx /= ln
    ny /= ln
    nz /= ln

    rgb = np.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5], axis=-1)
    out = Image.fromarray(np.clip(rgb * 255.0, 0, 255).astype(np.uint8))
    p = os.path.join(OUT, 'jupiter_normal_4k.jpg')
    out.save(p, quality=94, subsampling=0, optimize=True)
    print('normal', out.size, '%.1f MB' % (os.path.getsize(p) / 1e6))
    print('slope stats: max|nx|=%.3f  mean|nx|=%.4f  max|ny|=%.3f  mean|ny|=%.4f'
          % (np.abs(nx).max(), np.abs(nx).mean(), np.abs(ny).max(), np.abs(ny).mean()))


def main():
    os.makedirs(OUT, exist_ok=True)
    im = Image.open(SRC).convert('RGB')
    print('source', SRC, im.size)
    build_albedo(im)
    build_normal(im)


if __name__ == '__main__':
    main()
