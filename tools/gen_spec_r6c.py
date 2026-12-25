# -*- coding: utf-8 -*-
"""Final regression spec r6c: reuse r6b helpers, add close lander framing."""
import json
import os

R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
base = json.load(open(os.path.join(R, 'tools', 'spec_r6b.json'), encoding='utf-8'))

EXTRA = r"""
// Close-up lander helper: frame the model at ~1.4 spans so footpads/wheels can be inspected
window.__poseLanderClose = (id, elevDeg = 24, azDeg = 25) => {
  const res = window.__poseLander(id, elevDeg, azDeg, 1.35);
  const app = window.__app, sc = app.scene;
  const s = sc.spacecrafts.find(x => x.data.id === id);
  app.controls.target.copy(s.group.position);
  app.controls.update();
  app._clampLandedCamera();
  window.__step(6, 0.03);
  return res;
};
window.__camClampCheck = (id, mul = 0.4) => {
  const app = window.__app, sc = app.scene;
  const s = sc.spacecrafts.find(x => x.data.id === id);
  const hb = sc.bodies.get(s.data.landedAt.host);
  const hc = new sc.camera.position.constructor(); hb.mesh.getWorldPosition(hc);
  const R = hb.rVisual || hb.r;
  sc.camera.position.copy(hc).addScaledVector(s.surfaceNormalWorld, R * mul);
  app._clampLandedCamera();
  sc.renderer.render(sc.scene, sc.camera);
  return { id, hostR: +R.toFixed(3), camOverR: +(sc.camera.position.distanceTo(hc) / R).toFixed(4) };
};
window.__overview = () => {
  window.__closeDetail();
  window.__showUI(true);
  window.__app.partLabels.disable();
  window.__app.select(null);
  window.__app.focusBody && window.__app.focusBody('sun');
  window.__step(12, 0.03);
  return { ok: true };
};
true;
"""

steps = [
    {"name": "pluto_final", "expr": "__poseMoon('pluto', -38, 3.1, 20)"},
    {"name": "triton_final", "expr": "__poseMoon('triton', -38, 3.4, 20)"},
    {"name": "enceladus_final", "expr": "__poseMoon('enceladus', -26, 4.4, 25)"},
    {"name": "label_voyager1_final", "expr": "(__focusReal('voyager1'), __testParts('voyager1', 0))"},
    {"name": "label_cassini_final", "expr": "(__focusReal('cassini'), __testParts('cassini', 1))"},
    {"name": "label_change4_final", "expr": "(__focusReal('change4'), __testParts('change4', 6))"},
    {"name": "label_iss_final", "expr": "(__focusReal('iss'), __testParts('iss', 0))"},
    {"name": "label_parker_final", "expr": "(__focusReal('parker'), __testParts('parker', 0))"},
    {"name": "close_apollo11", "expr": "__poseLanderClose('apollo11', 26, 25)"},
    {"name": "close_change4", "expr": "__poseLanderClose('change4', 26, 25)"},
    {"name": "close_curiosity", "expr": "__poseLanderClose('curiosity', 26, 25)"},
    {"name": "close_mars2020", "expr": "__poseLanderClose('mars2020', 26, 25)"},
    {"name": "close_change5", "expr": "__poseLanderClose('change5', 26, 25)"},
    {"name": "close_tianwen1", "expr": "__poseLanderClose('tianwen1', 26, 25)"},
    {"name": "clamp_check_apollo11", "expr": "__camClampCheck('apollo11', 0.4)", "shot": False},
    {"name": "clamp_check_curiosity", "expr": "__camClampCheck('curiosity', 0.4)", "shot": False},
    {"name": "overview_final", "expr": "__overview()"},
]

spec = {
    "width": 1440, "height": 900, "initWaitMs": 26000, "gpu": True,
    "initExpr": base["initExpr"] + "\n" + EXTRA,
    "steps": steps,
    "outDir": os.path.join(R, "shots", "r6c").replace("\\", "/"),
}
with open(os.path.join(R, 'tools', 'spec_r6c.json'), 'w', encoding='utf-8') as f:
    json.dump(spec, f, ensure_ascii=False)
print("spec_r6c.json written with", len(steps), "steps")
