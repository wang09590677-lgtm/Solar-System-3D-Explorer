# -*- coding: utf-8 -*-
"""
根据用户提供的《火星云1k.jpg》参考图生成火星云层专用遮罩贴图（云壳 SphereGeometry UV 约定）。

坐标映射（已由 5 座火山位置与 3D UV 标记双重实测确认）：
  参考图 (u_ref = x/W, row_ref/H) 对应火星 GLB 本体 UV：
      u_glb = (0.5 - u_ref) mod 1,   v_glb = row_ref / H
  THREE.SphereGeometry 云壳 UV：u_sph = u_glb + 0.25, v_sph = 1 - v_glb。
  输出贴图按「标准图片行 0 为北极 + TextureLoader 默认 flipY=true + RepeatWrapping」保存：
  输出列 col_shell 对应 u_sph = col_shell / W → u_ref = (0.75 - u_sph) mod 1；
  输出行 row_out = row_ref（因为 flipY=true 时 uv.y=v_sph 采样行 (1-v_sph)*H = v_glb*H = row_ref）。
  因此云壳 shader 里直接 texture2D(uCloudMap, vUv) 即可与地表火山严丝合缝对齐。
"""
import os
import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC = os.path.join(ROOT, '火星云1k.jpg')
OUT_SHELL = os.path.join(ROOT, 'textures', 'mars_cloud_shell_2k.png')

W, H = 2048, 1024
src = Image.open(SRC).convert('L').resize((W, H), Image.LANCZOS)
ref = np.array(src, np.float32)

def blur(arr, r):
    return np.array(Image.fromarray(np.clip(arr, 0, 255).astype('uint8')).filter(ImageFilter.GaussianBlur(r)), np.float32)

sm_small = blur(ref, 1.8)
sm_mid   = blur(ref, 7.0)
sm_bg    = blur(ref, 26.0)

# 1) 火山亮云与厚云团核：软饱和压低过实核心 + 强羽化，避免实心圆饼
core = np.clip((sm_small - 78.0) / 155.0, 0, 1)
core = core / (1.0 + 0.85 * core)          # 峰值从 1.0 柔化到 ~0.54
core = blur(core * 255.0, 7.5) / 255.0
# 横向（顺风）拉丝的拖尾层：横向宽模糊、纵向窄模糊，把圆核拉出羽毛状云尾
arr_core = Image.fromarray(np.clip(core * 255.0, 0, 255).astype('uint8'))
trail = np.array(arr_core.filter(ImageFilter.BoxBlur(26)).filter(ImageFilter.GaussianBlur(4.0)), np.float32) / 255.0
# 2) 局部突起云团（比周围地形亮出的柔和云雾团）
rel = np.clip((sm_mid - sm_bg - 9.0) / 46.0, 0, 1) * np.clip((sm_mid - 24.0) / 36.0, 0, 1)
# 3) 极薄云纱底层（云团外围极淡的扩散云气）
veil = np.clip((sm_bg - 15.0) / 42.0, 0, 1) * np.clip((sm_mid - 16.0) / 30.0, 0, 1) * 0.24

# 多尺度云絮噪声（经度方向做环形连续，避免接缝）
rng = np.random.default_rng(20261226)
fbm = np.zeros((H, W), np.float32)
for gw, amp in [(32, 0.38), (64, 0.28), (128, 0.20), (256, 0.14)]:
    gh = max(4, int(gw * H / W))
    g = rng.uniform(0, 1, (gh, gw)).astype(np.float32)
    # 横向首尾相接平铺后放大再取回，保证左右边缘无缝
    g_pad = np.concatenate([g, g], axis=1)
    big = np.array(Image.fromarray((g_pad * 255).astype('uint8')).resize((W * 2, H), Image.BICUBIC), np.float32) / 255.0
    fbm += amp * big[:, :W]
fbm = np.clip((fbm - 0.5) * 1.9 + 0.5, 0.0, 1.0)

# 噪声打散云团边缘与内部浓淡：云絮感（核心处保留 45% 以上，边缘自然碎裂成絮）
wisp_mod = np.clip(0.16 + 1.38 * fbm, 0.0, 1.35)
cloud = np.maximum(core * wisp_mod, trail * wisp_mod * 0.85)
cloud = np.maximum(cloud, rel * 0.85 * wisp_mod) + veil * (0.45 + 0.75 * fbm)

# 极冠冰盖实心带压掉（冰盖本身在地表，云只留极冠南缘薄雾）
alat = np.abs(90.0 - (np.arange(H) + 0.5) / H * 180.0)
polar_fade = np.clip((86.0 - alat) / 13.0, 0.0, 1.0)[:, None]
cloud *= polar_fade

# 清除微弱底噪，再整体轻微羽化（去掉硬像素边）
cloud = np.clip((cloud - 0.045) / 0.955, 0, 1)
cloud = blur(cloud * 255.0, 1.2) / 255.0

xs_shell = np.arange(W)
u_ref_for_col = (0.75 - xs_shell / W) % 1.0
src_col = np.round(u_ref_for_col * W).astype(int) % W
shell_mask = cloud[:, src_col]

print('shell mask mean:', round(float(shell_mask.mean()), 4),
      'frac>0.05:', round(float((shell_mask > 0.05).mean()), 3),
      'frac>0.15:', round(float((shell_mask > 0.15).mean()), 3),
      'frac>0.30:', round(float((shell_mask > 0.30).mean()), 3),
      'max:', round(float(shell_mask.max()), 3))

Image.fromarray(np.clip(shell_mask * 255, 0, 255).astype('uint8')).convert('RGB').save(OUT_SHELL, optimize=True)

# 预览：叠到火星地表贴图上（模拟 0.58 不透明度与冷暖色）
glb_img = Image.open(os.path.join(ROOT, 'shots', 'tex', 'mars_glb_base.png')).convert('RGB').resize((W, H), Image.LANCZOS)
base = np.array(glb_img, np.float32)
u_glb_cols = xs_shell / W
shell_cols_for_glb = np.round(((u_glb_cols + 0.25) % 1.0) * W).astype(int) % W
mask_on_glb = shell_mask[:, shell_cols_for_glb]
a = (np.clip(mask_on_glb * 1.35, 0, 1) * 0.62)[:, :, None]
col = np.array([240, 246, 255], np.float32)
comp = base * (1 - a) + col * a
out = Image.new('RGB', (W, H * 2))
out.paste(Image.fromarray(base.astype('uint8')), (0, 0))
out.paste(Image.fromarray(comp.astype('uint8')), (0, H))
out.resize((1408, 1408)).save(os.path.join(ROOT, 'shots', 'tex', 'mars_newcloud_sim.png'))
print('saved', OUT_SHELL, os.path.getsize(OUT_SHELL), 'bytes')
