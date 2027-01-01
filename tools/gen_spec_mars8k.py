# -*- coding: utf-8 -*-
"""生成 8K 火星云验收用 cdp_capture spec（shots/mars8k/）。"""
import json, os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))

INIT = r"""
(async () => {
  const app = window.__app, sc = app.scene;
  app._testPauseLoop = true;
  // 截图时隐藏 UI 叠层（只留 3D 画面）
  const st = document.createElement('style');
  st.textContent = '#sidebar,#nav-sub,#info-panel,#topbar,#view-presets,#probe-labels,.probe-label,.body-label,canvas.label-layer{display:none !important;}';
  document.head.appendChild(st);
  // 等 8K 云图加载并挂上云壳
  let L = null;
  for (let i = 0; i < 240; i++) {
    L = (sc.dynamics.layers || []).find(x => x.kind === 'marsClouds');
    if (L && L.mat && L.mat.uniforms.uCloudMap.value && L.mat.uniforms.uCloudMap.value.image) break;
    await new Promise(r => setTimeout(r, 250));
  }
  if (!L) return { err: 'no marsClouds layer' };
  const texImg = L.mat.uniforms.uCloudMap.value.image;
  sc.focusId = 'mars';
  const m = sc.bodies.get('mars');
  const cam = sc.camera;
  cam.fov = 45; cam.updateProjectionMatrix();

  // 云壳局部方向：SphereGeometry uv=(u, v) → 单位方向
  const shellDir = (u, v) => {
    const theta = (1 - v) * Math.PI, phi = u * Math.PI * 2;
    const x = -Math.cos(phi) * Math.sin(theta), y = Math.cos(theta), z = Math.sin(phi) * Math.sin(theta);
    const d = new cam.position.constructor(x, y, z);
    d.applyQuaternion(m.mesh.getWorldQuaternion(new (Object.getPrototypeOf(m.group.quaternion).constructor)()));
    return d.normalize();
  };
  // 地图 UV（标准火星图，+u 东）→ 云壳 UV：u_sph = 0.75 - u_map, v_sph = v_map
  const mapDir = (um, vm) => shellDir(0.75 - um, vm);

  window.__mars8k = {
    setT(T) {
      sc._cloudWindTime = T;
      sc.update(0);
      // 重放相机（update 可能被 focus 逻辑改动）
      cam.position.copy(window.__mars8k.camPos);
      app.controls.target.copy(window.__mars8k.target);
      app.controls.update();
      sc.renderer.render(sc.scene, cam);
      return T;
    },
    lookAt(dir, dist, blendSun) {
      const tp = m.group.position.clone();
      const sunDir = tp.clone().negate().normalize();
      let d = dir.clone().normalize();
      if (blendSun) d = d.multiplyScalar(1 - blendSun).addScaledVector(sunDir, blendSun).normalize();
      window.__mars8k.camPos = tp.clone().addScaledVector(d, dist);
      window.__mars8k.target = tp.clone();
      cam.position.copy(window.__mars8k.camPos);
      app.controls.target.copy(tp);
      app.controls.update();
      sc.renderer.render(sc.scene, cam);
      return { cam: window.__mars8k.camPos.toArray().map(v => +v.toFixed(2)) };
    },
  };

  // 先跑几帧让场景稳定
  for (let i = 0; i < 3; i++) { sc.update(0.05); }
  return {
    tex: { w: texImg.width, h: texImg.height },
    opacity: L.mat.uniforms.uOpacity.value,
    gain: L.mat.uniforms.uGain.value,
    marsPos: m.group.position.toArray().map(v => +v.toFixed(2)),
  };
})()
"""

STEPS = [
    # 全球圆盘：面向塔尔西斯（地图 u=0.206,v=0.487），偏向太阳 0.45 保证受光
    {"name": "mars8k_disk_t0", "expr": "(()=>{ const M=window.__mars8k; M.lookAt(M.dirTharsis, 6.6, 0.08); return M.setT(0); })()", "waitMs": 0, "shot": True},
    {"name": "mars8k_disk_t12", "expr": "window.__mars8k.setT(12)", "waitMs": 0, "shot": True},
    {"name": "mars8k_disk_t90", "expr": "window.__mars8k.setT(90)", "waitMs": 0, "shot": True},
    # 塔尔西斯近景（看火山地形云是否压在火山上空）
    {"name": "mars8k_tharsis_t0", "expr": "(()=>{ const M=window.__mars8k; M.lookAt(M.dirTharsis, 3.4, 0.05); return M.setT(0); })()", "waitMs": 0, "shot": True},
    {"name": "mars8k_tharsis_t15", "expr": "window.__mars8k.setT(15)", "waitMs": 0, "shot": True},
    {"name": "mars8k_tharsis_t45", "expr": "window.__mars8k.setT(45)", "waitMs": 0, "shot": True},
    # 侧光看临边（云在 limb 处应更明显）
    {"name": "mars8k_limb", "expr": "(()=>{ const M=window.__mars8k; M.lookAt(M.dirLimb, 5.2, 0.0); return M.setT(30); })()", "waitMs": 0, "shot": True},
    # 背面（夜侧）确认不发白
    {"name": "mars8k_night", "expr": "(()=>{ const M=window.__mars8k; M.lookAt(M.dirNight, 6.6, 0.0); return M.setT(30); })()", "waitMs": 0, "shot": True},
    # 南极冠云罩（地图 v=0.92）、北极（v=0.10）、经度接缝（地图 u=0 → 云壳 u=0.75）
    {"name": "mars8k_south", "expr": "(()=>{ const M=window.__mars8k; M.lookAt(M.mapDir(0.5,0.93), 6.0, 0.40); return M.setT(20); })()", "waitMs": 0, "shot": True},
    {"name": "mars8k_north", "expr": "(()=>{ const M=window.__mars8k; M.lookAt(M.mapDir(0.5,0.08), 6.0, 0.40); return M.setT(20); })()", "waitMs": 0, "shot": True},
    {"name": "mars8k_seam", "expr": "(()=>{ const M=window.__mars8k; M.lookAt(M.mapDir(0.0,0.50), 6.0, 0.40); return M.setT(20); })()", "waitMs": 0, "shot": True},
    # 长时间运行后（300s）检查锚定云与环流是否稳定、无拉伸/撕裂
    {"name": "mars8k_disk_t300", "expr": "(()=>{ const M=window.__mars8k; M.lookAt(M.dirTharsis, 6.6, 0.08); return M.setT(300); })()", "waitMs": 0, "shot": True},
    {"name": "mars8k_tharsis_t300", "expr": "(()=>{ const M=window.__mars8k; M.lookAt(M.dirTharsis, 3.4, 0.05); return M.setT(300); })()", "waitMs": 0, "shot": True},
]

# 补充 init 里的方向定义（在 __mars8k 定义之后、return 之前插入）
INIT2 = INIT.replace(
    "  // 先跑几帧让场景稳定",
    r"""  // 方向：塔尔西斯（地图 0.206, 0.487）；临边（赤道一侧 90° 偏侧）；夜侧（-sunDir 偏一点）
  window.__mars8k.dirTharsis = mapDir(0.206, 0.487);
  window.__mars8k.mapDir = mapDir;
  {
    const tp0 = m.group.position.clone();
    const sun0 = tp0.clone().negate().normalize();
    const up = new cam.position.constructor(0, 1, 0);
    const side = new cam.position.constructor().crossVectors(sun0, up).normalize();
    window.__mars8k.dirLimb = side.clone().addScaledVector(sun0, 0.12).addScaledVector(up, 0.25).normalize();
    window.__mars8k.dirNight = sun0.clone().negate().addScaledVector(side, 0.35).addScaledVector(up, 0.15).normalize();
  }
  // 先跑几帧让场景稳定"""
)

spec = {
    "width": 1280, "height": 800, "initWaitMs": 22000, "gpu": True,
    "outDir": os.path.join(ROOT, "shots", "mars8k"),
    "initExpr": INIT2,
    "steps": STEPS,
}
with open(os.path.join(ROOT, "tools", "spec_mars8k.json"), "w", encoding="utf-8") as f:
    json.dump(spec, f, ensure_ascii=False)
print("wrote tools/spec_mars8k.json")

NAT_INIT = r"""
(async () => {
  const app = window.__app, sc = app.scene;
  let L = null;
  for (let i = 0; i < 240; i++) {
    L = (sc.dynamics.layers || []).find(x => x.kind === 'marsClouds');
    if (L && L.mat && L.mat.uniforms.uCloudMap.value && L.mat.uniforms.uCloudMap.value.image) break;
    await new Promise(r => setTimeout(r, 250));
  }
  const st = document.createElement('style');
  st.textContent = '#sidebar,#nav-sub,#info-panel,#topbar,#view-presets{display:none !important;}';
  document.head.appendChild(st);
  app.select('mars');
  return { layer: !!L, texW: L ? L.mat.uniforms.uCloudMap.value.image.width : 0 };
})()
"""
FPS = r"""
(async () => {
  const t0 = performance.now(); let n = 0;
  await new Promise(res => { function f() { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(); } requestAnimationFrame(f); });
  return { fps: +(n / ((performance.now() - t0) / 1000)).toFixed(1) };
})()
"""
nat = {
    "width": 1280, "height": 800, "initWaitMs": 22000, "gpu": True,
    "outDir": os.path.join(ROOT, "shots", "mars8k"),
    "initExpr": NAT_INIT,
    "steps": [
        {"name": "mars8k_natural_focus", "waitMs": 4500, "shot": True},
        {"name": "mars8k_fps", "expr": FPS, "waitMs": 0, "shot": False},
    ],
}
with open(os.path.join(ROOT, "tools", "spec_mars8k_natural.json"), "w", encoding="utf-8") as f:
    json.dump(nat, f, ensure_ascii=False)
print("wrote tools/spec_mars8k_natural.json")
