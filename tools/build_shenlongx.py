"""把 tools/shenlongx_template_dev.html 重建为项目根目录的 神龙X_调试版.html。

模板用占位符（__THREE__/__ORBIT__/__GLTF__/__MODEL_B64__/__EARTH_*__），
三个库 + GLB base64 + 地球贴图都从已有成品里提取，避免每次手改 34MB 单文件。
"""
import base64
import re
from pathlib import Path

ROOT = Path(r"D:\workbuddy\2026-11-25-20-47-04")
SRC = ROOT / "航天飞行器/神龙X_导入包_20261211/01_core/神龙X_照片写实版.html"
TPL = ROOT / "tools/shenlongx_template_dev.html"
OUT = ROOT / "神龙X_调试版.html"


def script_blocks(s):
    blocks, pos = [], 0
    while True:
        a = s.find("<script>", pos)
        if a < 0:
            break
        b = s.find("</script>", a)
        blocks.append(s[a + 8:b])
        pos = b + 9
    return blocks


def esc(text):
    return text.replace("</script", "<\\/script")


src = SRC.read_text(encoding="utf-8")
bl = script_blocks(src)
assert len(bl) == 4, f"expected 4 script blocks, got {len(bl)}"
three, orbit, gltf, main = bl

# 从主逻辑里提取 base64 资产
m_model = re.search(r"const MODEL_B64='([^']+)'", main)
assert m_model, "MODEL_B64 not found"
model_b64 = m_model.group(1)

m_earth = re.search(r"const EARTH=\{day:'([^']+)',night:'([^']+)',clouds:'([^']+)'\}", main)
assert m_earth, "EARTH block not found"
earth_day, earth_night, earth_clouds = m_earth.groups()

html = TPL.read_text(encoding="utf-8")
repl = {
    "__THREE__": esc(three),
    "__ORBIT__": esc(orbit),
    "__GLTF__": esc(gltf),
    "__MODEL_B64__": model_b64,
    "__EARTH_DAY__": earth_day,
    "__EARTH_NIGHT__": earth_night,
    "__EARTH_CLOUDS__": earth_clouds,
}
for k, v in repl.items():
    assert k in html, f"placeholder {k} missing"
    html = html.replace(k, v)
# 注意：three.js 自身有 window.__THREE__ 多实例检测，不能全串搜索 __THREE__。
# 占位符唯一性的保证来自上面 `assert k in html` + 顺序 replace；这里只校验关键资产。
for k in ("__MODEL_B64__", "__EARTH_DAY__", "__EARTH_NIGHT__", "__EARTH_CLOUDS__"):
    assert k not in html, f"placeholder {k} not fully replaced"

OUT.write_text(html, encoding="utf-8")
print(f"built {OUT} ({OUT.stat().st_size} bytes)")
