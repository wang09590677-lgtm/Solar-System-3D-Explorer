# -*- coding: utf-8 -*-
"""Verify focused spacecraft stops spinning & part callouts stay put."""
import json
import os

R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))

HELPER = r"""
window.__probePose = (id) => {
  const app = window.__app, sc = app.scene;
  const s = sc.spacecrafts.find(x => x.data.id === id);
  const wp = app.partLabels._localPts && app.partLabels._localPts[0]
    ? s.body.localToWorld(app.partLabels._localPts[0].local.clone()) : null;
  const pr = wp ? wp.clone().project(sc.camera) : null;
  return {
    id, followId: app.followId, selected: app.selected ? app.selected.id : null,
    ry: +s.body.rotation.y.toFixed(5), rx: +s.body.rotation.x.toFixed(5),
    chip0: pr ? [+(pr.x * 0.5 + 0.5).toFixed(4), +(-pr.y * 0.5 + 0.5).toFixed(4)] : null,
  };
};
window.__wait = (ms) => new Promise(r => setTimeout(r, ms));
window.__focusForSpin = async (id) => {
  const app = window.__app;
  app.select(id, 'spacecraft');
  await window.__wait(600);
  app.partLabels.enable(id);
  await window.__wait(200);
  return 'selected ' + id;
};
true;
"""

steps = [
    {"name": "spin_a_before", "expr": "__probePose('voyager1')", "shot": False},
    {"name": "spin_a_focus", "expr": "__focusForSpin('voyager1')", "shot": False},
    {"name": "spin_a_t0", "expr": "__probePose('voyager1')", "shot": True},
    {"name": "spin_a_t1", "expr": "(__wait(2200), __probePose('voyager1'))", "shot": True},
    {"name": "spin_a_t2", "expr": "(__wait(2200), __probePose('voyager1'))", "shot": False},
    {"name": "spin_release", "expr": "(__app.select(null), __wait(2200), __probePose('voyager1'))", "shot": False},
    {"name": "spin_refocus", "expr": "(__focusForSpin('voyager1'), __wait(1500), __probePose('voyager1'))", "shot": True},
]

spec = {
    "width": 1440, "height": 900, "initWaitMs": 26000, "gpu": True,
    "initExpr": HELPER, "steps": steps,
    "outDir": os.path.join(R, "shots", "r6e").replace("\\", "/"),
}
with open(os.path.join(R, 'tools', 'spec_r6e.json'), 'w', encoding='utf-8') as f:
    json.dump(spec, f, ensure_ascii=False)
print("spec_r6e.json written")
