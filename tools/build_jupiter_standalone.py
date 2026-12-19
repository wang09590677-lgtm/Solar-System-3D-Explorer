#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
把 jupiter.html 打包成「双击就能跑」的自包含单文件 jupiter-standalone.html。

为什么需要它：
  Chrome 把 file:// 页面当作 origin 'null'，
    1) ES 模块脚本（<script type="module" src=...>）被 CORS 拦截，模块根本不执行；
    2) 本地图片喂给 WebGL 会抛 SecurityError（cross-origin data）。
  所以直接双击 jupiter.html 只会永远停在「正在载入…」。

做法：
  - three.module.js / OrbitControls.js / jupiter-view.js 全部 base64 内嵌，
    运行时转成 blob: URL 再 dynamic import()（实测 blob 模块在 file:// 下可导入）；
  - 裸模块名 'three' 在 blob 模块里无法解析，改写成读全局命名空间；
  - 贴图 base64 内嵌 → Blob → objectURL（实测 blob 图片不受污染，可进 WebGL）。

用法：python tools/build_jupiter_standalone.py
"""
import base64
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'jupiter-standalone.html'


def b64(rel):
    p = ROOT / rel
    if not p.exists():
        sys.exit('缺少文件: ' + str(p))
    return base64.b64encode(p.read_bytes()).decode('ascii')


def js_str(s):
    """把 base64 字符串安全地写进 <script>。"""
    return "'" + s + "'"


three = b64('vendor/three.module.js')
orbit = b64('vendor/OrbitControls.js')
view = b64('src/jupiter-view.js')
assets = {
    'albedo8k': b64('textures/jupiter/jupiter_albedo_8k.jpg'),
    'albedo4k': b64('textures/jupiter/jupiter_albedo_4k.jpg'),
    'normal': b64('textures/jupiter/jupiter_normal_4k.jpg'),
    'stars': b64('textures/2k_stars_milky_way.jpg'),
}

html = (ROOT / 'jupiter.html').read_text(encoding='utf-8')

# 去掉 importmap 和模块 script（自包含版用内联引导代替）
before = html
html = re.sub(r'<script type="importmap">.*?</script>', '', html, flags=re.S)
html = re.sub(r'<script type="module"[^>]*src="\./src/jupiter-view\.js"[^>]*></script>', '', html, flags=re.S)
if html == before:
    sys.exit('jupiter.html 里没找到 importmap / 模块 script，结构变了？')

BOOT = """
<script>
/* 自包含版引导：把内嵌的 three.js / OrbitControls / 业务代码转成 blob 模块导入，
   贴图转成 blob: URL（file:// 下不污染，可进 WebGL）。 */
(function () {
  globalThis.__JUP_STANDALONE = true;
  var B = {
    three: %(three)s,
    orbit: %(orbit)s,
    view: %(view)s,
    albedo8k: %(albedo8k)s,
    albedo4k: %(albedo4k)s,
    normal: %(normal)s,
    stars: %(stars)s
  };
  function bytes(b64) {
    var bin = atob(b64), n = bin.length, u8 = new Uint8Array(n);
    for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  function text(b64) { return new TextDecoder('utf-8').decode(bytes(b64)); }
  function modUrl(src) { return URL.createObjectURL(new Blob([src], { type: 'text/javascript' })); }
  function imgUrl(b64) { return URL.createObjectURL(new Blob([bytes(b64)], { type: 'image/jpeg' })); }
  function status(t) {
    var el = document.getElementById('loading-status');
    if (el) el.textContent = t;
  }
  function fail(e) {
    var box = document.querySelector('.load-inner');
    if (!box) return;
    box.className = 'load-inner fail';
    box.innerHTML = '<h1>自包含版启动失败</h1><p class="why">' + String(e && e.stack || e) + '</p>';
  }
  try {
    globalThis.__JUP_ASSETS = {
      albedo8k: imgUrl(B.albedo8k),
      albedo4k: imgUrl(B.albedo4k),
      normal: imgUrl(B.normal),
      stars: imgUrl(B.stars)
    };
    B.albedo8k = B.albedo4k = B.normal = B.stars = null;   // 释放 base64 字符串
    status('正在解码内嵌的 three.js…');
    import(modUrl(text(B.three))).then(function (THREE) {
      globalThis.__JUP_THREE = THREE;
      B.three = null;
      // 裸模块名 'three' 在 blob 模块里解析不了 → 改写成读全局命名空间
      var orbitSrc = text(B.orbit).replace(
        /import\\s*\\{([\\s\\S]*?)\\}\\s*from\\s*['"]three['"];?/,
        'const {$1} = globalThis.__JUP_THREE;');
      B.orbit = null;
      return import(modUrl(orbitSrc)).then(function (m) {
        globalThis.__JUP_ORBIT = m;
        var viewSrc = text(B.view)
          .replace(/import\\s*\\*\\s*as\\s*THREE\\s*from\\s*['"]three['"];?/,
                   'const THREE = globalThis.__JUP_THREE;')
          .replace(/import\\s*\\{([\\s\\S]*?)\\}\\s*from\\s*['"]three\\/addons\\/OrbitControls\\.js['"];?/,
                   'const {$1} = globalThis.__JUP_ORBIT;');
        B.view = null;
        status('正在载入 NASA 卡西尼全球图…');
        return import(modUrl(viewSrc));
      });
    }).catch(fail);
  } catch (e) { fail(e); }
})();
</script>
""" % {
    'three': js_str(three),
    'orbit': js_str(orbit),
    'view': js_str(view),
    'albedo8k': js_str(assets['albedo8k']),
    'albedo4k': js_str(assets['albedo4k']),
    'normal': js_str(assets['normal']),
    'stars': js_str(assets['stars']),
}

html = html.replace('</body>', BOOT + '</body>')
OUT.write_text(html, encoding='utf-8')

mb = OUT.stat().st_size / 1024 / 1024
print('已生成 %s（%.1f MB）' % (OUT.name, mb))
print('双击即可运行，无需服务、无需联网。')
