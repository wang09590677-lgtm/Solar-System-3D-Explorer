# -*- coding: utf-8 -*-
import json, os

R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))

HELPER = r"""
window.__app._testPauseLoop = true;
window.__app.controls.enableDamping = false;
window.__app.scene.timeScale = 0;   // freeze simulation clock for reproducible positions

window.__step = (n = 8, dt = 0.04) => {
  const app = window.__app, sc = app.scene;
  const V3 = app.scene.camera.position.constructor;
  for (let k = 0; k < n; k++) {
    sc.update(dt);
    if (app.flyTo) {
      const f = app.flyTo;
      f.t = Math.min(1, f.t + dt / f.duration);
      const s = f.t * f.t * (3 - 2 * f.t);
      const toTarget = f.fixedTarget ? f.fixedTarget
        : (f.targetId ? (app._targetOf(f.targetId)?.group.position || new V3()) : new V3());
      const toCam = f.toCam ? f.toCam : toTarget.clone().add(f.offset);
      app.controls.target.lerpVectors(f.fromTarget, toTarget, s);
      sc.camera.position.lerpVectors(f.fromCam, toCam, s);
      if (f.t >= 1) app.flyTo = null;
    } else if (app.followId) {
      const b = app._targetOf(app.followId);
      if (b) {
        const delta = b.group.position.clone().sub(app.controls.target);
        app.controls.target.add(delta);
        sc.camera.position.add(delta);
      }
    }
    app.controls.update();
    app._clampLandedCamera();
    for (const s of sc.spacecrafts) {
      if (s.landedSurface && s.body) s.body.rotation.set(0, 0, 0);
    }
    app.partLabels.update(performance.now() * 0.001 + k * dt);
    sc.scene.updateMatrixWorld(true);
  }
  sc.renderer.render(sc.scene, sc.camera);
};

window.__showUI = (on = true) => {
  for (const sel of ['#sidebar', '#topbar', '#bottom-bar', '#view-presets']) {
    document.querySelectorAll(sel).forEach(el => el.style.setProperty('display', on ? '' : 'none', 'important'));
  }
};

window.__poseMoon = (id, elevDeg = 30, distMul = 3.2, azDeg = 40) => {
  window.__showUI(false);
  const app = window.__app, sc = app.scene;
  app.select(null);
  sc.focusId = id;
  sc.timeScale = 0;
  const b = sc.bodies.get(id);
  if (!b) return { err: id };
  for (let i = 0; i < 4; i++) sc.update(0.02);
  sc.scene.updateMatrixWorld(true);
  // use scene's own focus world radius helper if moon
  const R = b.rVisual || b.r;
  const az = azDeg * Math.PI / 180, el = elevDeg * Math.PI / 180;
  const dir = new sc.camera.position.constructor(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  app.followId = id;
  app.controls.target.copy(b.group.position);
  sc.camera.position.copy(b.group.position).addScaledVector(dir, R * distMul);
  app.controls.update();
  window.__step(8, 0.03);
  return { id, rVis: +R.toFixed(3), d: +sc.camera.position.distanceTo(b.group.position).toFixed(3) };
};

window.__poseLanderContext = (probeId, distMulHost = 3.0) => {
  window.__showUI(false);
  const app = window.__app, sc = app.scene;
  app.select(null);
  const s = sc.spacecrafts.find(x => x.data.id === probeId);
  const hb = sc.bodies.get(s.data.landedAt.host);
  sc.timeScale = 0;
  sc.focusId = probeId;
  app.followId = probeId;
  for (let i = 0; i < 4; i++) sc.update(0.02);
  sc.scene.updateMatrixWorld(true);
  // Place camera looking down on the landed model, far enough to see host curvature
  const n = s.surfaceNormalWorld.clone().normalize();
  const hostC = hb.group.position.clone();
  const tan1 = new sc.camera.position.constructor().crossVectors(n, new sc.camera.position.constructor(0, 1, 0));
  if (tan1.lengthSq() < 1e-6) tan1.set(1, 0, 0);
  tan1.normalize();
  const R = hb.rVisual || hb.r;
  const surf = s.group.position.clone();
  const d = R * distMulHost;
  const camPos = surf.clone().addScaledVector(n, d * 0.55).addScaledVector(tan1, d * 0.65);
  // keep camera outside host
  const vc = camPos.clone().sub(hostC);
  if (vc.length() < R * 1.06) camPos.copy(hostC).addScaledVector(vc.normalize(), R * 1.06);
  sc.camera.position.copy(camPos);
  app.controls.target.copy(surf);
  app.controls.update();
  window.__step(8, 0.03);
  return {
    id: probeId,
    hostDistOverR: +(s.group.position.distanceTo(hostC) / R).toFixed(4),
    modelScale: +s.group.scale.x.toFixed(5),
    hasModel: s.hasModel,
    minY: s.modelLocalMinY,
  };
};

window.__focusReal = async (id, kind = 'spacecraft') => {
  window.__showUI(true);
  const app = window.__app, sc = app.scene;
  sc.timeScale = 0;
  app.select(id, kind);
  for (let i = 0; i < 40 && sc.spacecrafts.some(s => s.data.id === id && !s.hasModel); i++) {
    await new Promise(r => setTimeout(r, 100));
  }
  window.__step(40, 0.04);
  const s = sc.spacecrafts.find(x => x.data.id === id);
  return {
    id, hasModel: s ? s.hasModel : null,
    landed: s ? !!s.landedSurface : null,
    spanWorld: s ? +(s.modelSpan * s.group.scale.x).toFixed(4) : null,
    partsBlock: !!document.getElementById('btn-toggle-parts'),
    partsCount: document.querySelectorAll('.part-item').length,
  };
};

window.__testParts = (id, hoverIdx = -1) => {
  const app = window.__app, sc = app.scene;
  app.partLabels.enable(id);
  window.__step(4, 0.03);
  if (hoverIdx >= 0 && app.partLabels._localPts && app.partLabels._localPts[hoverIdx]) {
    const s = sc.spacecrafts.find(x => x.data.id === id);
    const lp = app.partLabels._localPts[hoverIdx].local;
    const wp = s.body.localToWorld(lp.clone());
    const pr = wp.clone().project(sc.camera);
    const W = window.innerWidth, H = window.innerHeight;
    app.partLabels.pointer.x = (pr.x * 0.5 + 0.5) * W;
    app.partLabels.pointer.y = (-pr.y * 0.5 + 0.5) * H;
    app.partLabels.pointer.inside = true;
    app.partLabels.update(performance.now() * 0.001);
  }
  sc.renderer.render(sc.scene, sc.camera);
  return {
    enabled: app.partLabels.enabled,
    chips: Array.from(document.querySelectorAll('.part-chip')).filter(c => c.style.display !== 'none').length,
    tooltipShown: document.getElementById('part-tooltip').style.display === 'block',
    hoverIdx: app.partLabels.hoverIndex,
  };
};
true;
"""

steps = [
    {"name": "enceladus_plumes", "expr": "__poseMoon('enceladus', -26, 4.4, 25)", "waitMs": 100},
    {"name": "europa_surface", "expr": "__poseMoon('europa', 14, 3.4, 30)", "waitMs": 100},
    {"name": "rhea_surface", "expr": "__poseMoon('rhea', 14, 3.4, 30)", "waitMs": 100},
    {"name": "io_surface", "expr": "__poseMoon('io', 14, 3.4, 30)", "waitMs": 100},
    {"name": "ganymede_surface", "expr": "__poseMoon('ganymede', 14, 3.4, 30)", "waitMs": 100},
    {"name": "titan_surface", "expr": "__poseMoon('titan', 14, 3.4, 30)", "waitMs": 100},
    {"name": "pluto_surface", "expr": "__poseMoon('pluto', -40, 3.0, 20)", "waitMs": 100},
    {"name": "ariel_south", "expr": "__poseMoon('ariel', -38, 3.4, 20)", "waitMs": 100},
    {"name": "titania_south", "expr": "__poseMoon('titania', -38, 3.4, 20)", "waitMs": 100},
    {"name": "oberon_south", "expr": "__poseMoon('oberon', -38, 3.4, 20)", "waitMs": 100},
    {"name": "miranda_south", "expr": "__poseMoon('miranda', -38, 3.4, 20)", "waitMs": 100},
    {"name": "triton_south", "expr": "__poseMoon('triton', -38, 3.4, 20)", "waitMs": 100},
    {"name": "change4_focus_ui", "expr": "__focusReal('change4')", "waitMs": 100},
    {"name": "change4_lander_context", "expr": "__poseLanderContext('change4', 1.4)", "waitMs": 100},
    {"name": "change4_labels", "expr": "(__showUI(true), __testParts('change4', -1))", "waitMs": 100},
    {"name": "change4_labels_hover", "expr": "__testParts('change4', 6)", "waitMs": 100},
    {"name": "apollo11_context", "expr": "(__app.partLabels.disable(), __poseLanderContext('apollo11', 1.1))", "waitMs": 100},
    {"name": "apollo11_on_moon_wide", "expr": "__poseLanderContext('apollo11', 22)", "waitMs": 100},
    {"name": "change4_on_moon_wide", "expr": "__poseLanderContext('change4', 22)", "waitMs": 100},
    {"name": "curiosity_context", "expr": "__poseLanderContext('curiosity', 1.4)", "waitMs": 100},
    {"name": "mars2020_context", "expr": "__poseLanderContext('mars2020', 1.4)", "waitMs": 100},
    {"name": "tianwen1_context", "expr": "__poseLanderContext('tianwen1', 1.4)", "waitMs": 100},
    {"name": "change5_context", "expr": "__poseLanderContext('change5', 1.4)", "waitMs": 100},
    {"name": "chandrayaan_context", "expr": "__poseLanderContext('chandrayaan', 1.4)", "waitMs": 100},
    {"name": "voyager1_labels", "expr": "(__focusReal('voyager1'), __testParts('voyager1', 0))", "waitMs": 150},
    {"name": "cassini_labels", "expr": "(__focusReal('cassini'), __testParts('cassini', 1))", "waitMs": 150},
    {"name": "osirisrex_labels", "expr": "(__focusReal('osirisrex'), __testParts('osirisrex', 0))", "waitMs": 150},
    {"name": "curiosity_labels", "expr": "(__focusReal('curiosity'), __testParts('curiosity', 0))", "waitMs": 150},
    {"name": "hayabusa2_labels", "expr": "(__focusReal('hayabusa2'), __testParts('hayabusa2', 0))", "waitMs": 150},
]

spec = {
    "width": 1440, "height": 900, "initWaitMs": 26000, "gpu": True,
    "initExpr": HELPER, "steps": steps,
    "outDir": os.path.join(R, "shots", "r6a").replace("\\", "/"),
}
with open(os.path.join(R, "tools", "spec_r6a.json"), "w", encoding="utf-8") as f:
    json.dump(spec, f, ensure_ascii=False)
print("spec_r6a.json written with", len(steps), "steps")
