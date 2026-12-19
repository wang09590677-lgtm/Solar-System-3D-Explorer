"""把 moon.blend 转成主场景可直接用的单位半径月球 GLB。

约定（与 models/planets/*.glb 一致）：
  · 几何体赤道半径 = 1.0，球心在原点；
  · Y 轴为自转轴（Blender Z-up → glTF Y-up 由导出器完成）；
  · 原始顶点/面全部保留，不抽稀；
  · 原 8k_moon.jpg 贴图内嵌进 GLB。

用法：
  blender --background --python-exit-code 1 --python tools/blend_moon_to_glb.py
"""
import bpy
import os
import json
import struct
from mathutils import Vector

ROOT = r"D:\workbuddy\2026-11-25-20-47-04"
SRC = os.path.join(ROOT, "行星_动态16K", "月球月亮星球3D模型素材有贴图", "moon.blend")
DST = os.path.join(ROOT, "models", "moon.glb")
IMG = os.path.join(ROOT, "行星_动态16K", "月球月亮星球3D模型素材有贴图", "textures", "8k_moon.jpg")

bpy.ops.wm.open_mainfile(filepath=SRC)
sc = bpy.context.scene

meshes = [o for o in bpy.data.objects if o.type == 'MESH']
if len(meshes) != 1:
    raise RuntimeError("moon.blend 里网格数量不是 1，实际 %d" % len(meshes))
o = meshes[0]

# 用真实几何顶点求球心与半径（不用 object.bound_box，避免受旧变换影响）
pts = [o.matrix_world @ v.co for v in o.data.vertices]
lo = Vector((min(p[i] for p in pts) for i in range(3)))
hi = Vector((max(p[i] for p in pts) for i in range(3)))
center = (lo + hi) * 0.5
radius = max((hi - lo).x, (hi - lo).y, (hi - lo).z) * 0.5
if radius <= 0:
    raise RuntimeError("月球包围盒半径非法")

# 把球心移到原点、归一化到单位半径。Blender Z-up → glTF Y-up 由导出器烘焙。
# ⚠️ 必须把变换**烘进顶点**：主场景的 _loadPlanetGLB() 会把 mesh 从 gltf.scene
#    里摘出来，节点上的 translation/scale 会随之丢失。
s = 1.0 / radius
from mathutils import Matrix
bake = Matrix.Translation(-center * s) @ Matrix.Diagonal((s, s, s, 1.0))
o.data.transform(bake)
o.location = (0.0, 0.0, 0.0)
o.rotation_euler = (0.0, 0.0, 0.0)
o.scale = (1.0, 1.0, 1.0)

# 贴图路径改成绝对路径，避免 //textures 在导出时找不到
for im in bpy.data.images:
    if im.name == '8k_moon.jpg' or os.path.basename(im.filepath).lower() == '8k_moon.jpg':
        im.filepath = IMG
        im.reload()

# 只导出这一个网格；相机/灯光/空物体都不进 GLB
bpy.ops.object.select_all(action='DESELECT')
o.select_set(True)
bpy.context.view_layer.objects.active = o

bpy.ops.export_scene.gltf(
    filepath=DST,
    export_format='GLB',
    use_selection=True,
    export_apply=True,
    export_normals=True,
    export_texcoords=True,
    export_tangents=False,
    export_materials='EXPORT',
    export_image_format='AUTO',
    export_yup=True,
)

# 直接解析 GLB JSON chunk 校验：顶部节点、贴图、顶点数
with open(DST, 'rb') as f:
    data = f.read()
off = 12
js = None
while off < len(data):
    ln, ty = struct.unpack_from('<II', data, off)
    off += 8
    if ty == 0x4E4F534A:
        js = json.loads(data[off:off + ln].decode('utf-8'))
        break
    off += ln
if js is None:
    raise RuntimeError("GLB 里没有 JSON chunk")

vcount = sum(
    a.get('count', 0) for m in js.get('meshes', [])
    for p in m.get('primitives', [])
    if 'POSITION' in p.get('attributes', {})
    for a in [js['accessors'][p['attributes']['POSITION']]]
)
print("MOON_GLB=" + json.dumps({
    "path": DST,
    "bytes": len(data),
    "nodes": [n.get('name') for n in js.get('nodes', [])],
    "meshes": len(js.get('meshes', [])),
    "vertices": vcount,
    "images": len(js.get('images', [])),
    "materials": [m.get('name') for m in js.get('materials', [])],
    "radius_world": radius,
}, ensure_ascii=False))
