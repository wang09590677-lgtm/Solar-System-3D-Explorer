# -*- coding: utf-8 -*-
"""生成地球云层（启动时现场生成）验收用 cdp_capture spec → tools/spec_earthclouds.json。"""
import json, os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))

INIT = r"""
(async () => {
  const app = window.__app, sc = app.scene;
  app._testPauseLoop = true;
  // 等云图生成完成
  for (let i = 0; i < 200; i++) {
    if (sc._earthCloudGen && sc.bodies.get('earth')) break;
    await new Promise(r => setTimeout(r, 200));
  }
  const st = document.createElement('style');
  st.textContent = '#sidebar,#nav-sub,#info-panel,#topbar,#view-presets{display:none !important;}';
  document.head.appendChild(st);
  sc.focusId = 'earth';
  const earth = sc.bodies.get('earth');
  const cam = sc.camera;
  cam.fov = 45; cam.updateProjectionMatrix();
  const R = earth.rVisual || earth.r;
  const V3 = cam.position.constructor;
  window.__ec = {
    camPos: null, target: null,
    // 从太阳方向绕 Y 轴转 deg 度看向地球（能看到受光面 + 晨昏线）
    view(deg, dist, tiltY) {
      const tp = earth.group.position.clone();
      const sunDir = tp.clone().negate().normalize();
      const up = new V3(0, 1, 0);
      const dir = sunDir.clone().applyAxisAngle(up, deg * Math.PI / 180);
      if (tiltY) dir.addScaledVector(up, tiltY).normalize();
      window.__ec.camPos = tp.clone().addScaledVector(dir, R * dist);
      window.__ec.target = tp.clone();
      return window.__ec.render(0);
    },
    render(T) {
      if (T !== null && T !== undefined) sc._cloudWindTime = T;
      sc.update(0);
      cam.position.copy(window.__ec.camPos);
      app.controls.target.copy(window.__ec.target);
      app.controls.update();
      sc.renderer.render(sc.scene, cam);
      return { T: sc._cloudWindTime };
    },
  };
  for (let i = 0; i < 3; i++) sc.update(0.03);
  return { gen: sc._earthCloudGen || null, earthR: +R.toFixed(3) };
})()
"""

STEPS = [
    {"name": "earthclouds_day", "expr": "window.__ec.view(35, 2.7, 0.12)", "waitMs": 0, "shot": True},
    {"name": "earthclouds_t12", "expr": "window.__ec.render(12)", "waitMs": 0, "shot": True},
    {"name": "earthclouds_t60", "expr": "window.__ec.render(60)", "waitMs": 0, "shot": True},
    {"name": "earthclouds_close", "expr": "window.__ec.view(35, 1.75, 0.05)", "waitMs": 0, "shot": True},
    {"name": "earthclouds_term", "expr": "window.__ec.view(78, 2.7, 0.10)", "waitMs": 0, "shot": True},
    {"name": "earthclouds_night", "expr": "window.__ec.view(150, 2.7, 0.10)", "waitMs": 0, "shot": True},
]

spec = {
    "width": 1280, "height": 800, "initWaitMs": 24000, "gpu": True,
    "outDir": os.path.join(ROOT, "shots", "earthclouds"),
    "initExpr": INIT,
    "steps": STEPS,
}
with open(os.path.join(ROOT, "tools", "spec_earthclouds.json"), "w", encoding="utf-8") as f:
    json.dump(spec, f, ensure_ascii=False)
print("wrote tools/spec_earthclouds.json")
