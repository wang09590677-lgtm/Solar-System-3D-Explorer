# -*- coding: utf-8 -*-
"""Round 6b verification spec: texture/plume fixes, landing-site UV ground
truth, detail pages, and radial part-label callouts."""
import json
import os

R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))

HELPER = r"""
window.__app._testPauseLoop = true;
window.__app.controls.enableDamping = false;
window.__app.scene.timeScale = 0;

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
  for (const sel of ['#sidebar', '#nav-sub', '#topbar', '#bottom-bar', '#view-presets']) {
    document.querySelectorAll(sel).forEach(el => el.style.setProperty('display', on ? '' : 'none', 'important'));
  }
};

window.__closeDetail = () => {
  const b = document.getElementById('detail-close');
  if (b) b.click();
  document.getElementById('detail-page').hidden = true;
};

window.__poseMoon = (id, elevDeg = 30, distMul = 3.2, azDeg = 40) => {
  window.__showUI(false);
  const app = window.__app, sc = app.scene;
  app.select(null);
  app.partLabels.disable();
  sc.focusId = id;
  sc.timeScale = 0;
  const b = sc.bodies.get(id);
  if (!b) return { err: id };
  for (let i = 0; i < 4; i++) sc.update(0.02);
  sc.scene.updateMatrixWorld(true);
  const R = b.rVisual || b.r;
  const az = azDeg * Math.PI / 180, el = elevDeg * Math.PI / 180;
  const dir = new sc.camera.position.constructor(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  app.followId = id;
  app.controls.target.copy(b.group.position);
  sc.camera.position.copy(b.group.position).addScaledVector(dir, R * distMul);
  app.controls.update();
  window.__step(8, 0.03);
  return { id, rVis: +R.toFixed(3) };
};

window.__landingUV = (id) => {
  const app = window.__app, sc = app.scene;
  const s = sc.spacecrafts.find(x => x.data.id === id);
  if (!s || !s.data.landedAt) return { err: id + ' not landed' };
  const hb = sc.bodies.get(s.data.landedAt.host);
  const mesh = hb.mesh;
  mesh.updateWorldMatrix(true, false);
  const center = new sc.camera.position.constructor();
  mesh.getWorldPosition(center);
  const n = s.surfaceNormalWorld.clone().normalize();
  const R = hb.rVisual || hb.r;
  const ray = app.partLabels._ray;
  ray.set(center.clone().addScaledVector(n, R * 6), n.clone().negate());
  const hits = ray.intersectObject(mesh, false);
  if (!hits.length || !hits[0].uv) return { err: 'no uv hit', id };
  const uv = hits[0].uv;
  let rgb = null, lum = null;
  const img = mesh.material && mesh.material.map && mesh.material.map.image;
  if (img && img.width) {
    const cv = document.createElement('canvas');
    cv.width = 48; cv.height = 48;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, Math.max(0, uv.x * img.width - 14), Math.max(0, (1 - uv.y) * img.height - 14),
      28, 28, 0, 0, 48, 48);
    const d = ctx.getImageData(0, 0, 48, 48).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const np = d.length / 4;
    rgb = [r / np, g / np, b / np].map(x => Math.round(x));
    lum = Math.round((rgb[0] + rgb[1] + rgb[2]) / 3);
  }
  return { id, host: s.data.landedAt.host, lat: s.data.landedAt.lat, lon: s.data.landedAt.lon,
    u: +uv.x.toFixed(4), v: +uv.y.toFixed(4), rgb, lum };
};

window.__poseLander = (id, elevDeg = 28, azDeg = 30, distMul = 3.4) => {
  window.__showUI(false);
  const app = window.__app, sc = app.scene;
  app.partLabels.disable();
  const s = sc.spacecrafts.find(x => x.data.id === id);
  if (!s) return { err: id };
  sc.timeScale = 0;
  sc.focusId = id;
  app.followId = id;
  for (let i = 0; i < 4; i++) sc.update(0.02);
  sc.scene.updateMatrixWorld(true);
  const hb = sc.bodies.get(s.data.landedAt.host);
  const R = hb.rVisual || hb.r;
  const n = s.surfaceNormalWorld.clone().normalize();
  const surf = s.group.position.clone();
  const up = new sc.camera.position.constructor(0, 1, 0);
  const t1 = new sc.camera.position.constructor().crossVectors(n, up);
  if (t1.lengthSq() < 1e-6) t1.set(1, 0, 0);
  t1.normalize();
  const t2 = new sc.camera.position.constructor().crossVectors(n, t1).normalize();
  const az = azDeg * Math.PI / 180, el = elevDeg * Math.PI / 180;
  const side = t1.clone().multiplyScalar(Math.cos(az)).addScaledVector(t2, Math.sin(az));
  const dist = Math.max((s.modelSpan || 3) * (s.group.scale.x || 1) * distMul, R * 0.05);
  const camPos = surf.clone().addScaledVector(n, Math.sin(el) * dist).addScaledVector(side, Math.cos(el) * dist);
  const hc = new sc.camera.position.constructor(); hb.mesh.getWorldPosition(hc);
  if (camPos.distanceTo(hc) < R * 1.03) {
    camPos.sub(hc).normalize().multiplyScalar(R * 1.03).add(hc);
  }
  sc.camera.position.copy(camPos);
  app.controls.target.copy(surf);
  app.controls.update();
  window.__step(8, 0.03);
  return { id, dist: +dist.toFixed(4), hostR: +R.toFixed(3),
    dOverR: +(s.group.position.distanceTo(hc) / R).toFixed(4),
    camOverR: +(sc.camera.position.distanceTo(hc) / R).toFixed(4) };
};

window.__poseLanderWide = (id, mul = 1.6) => {
  window.__showUI(false);
  const app = window.__app, sc = app.scene;
  app.partLabels.disable();
  const s = sc.spacecrafts.find(x => x.data.id === id);
  const hb = sc.bodies.get(s.data.landedAt.host);
  sc.timeScale = 0;
  sc.focusId = id;
  app.followId = id;
  for (let i = 0; i < 4; i++) sc.update(0.02);
  sc.scene.updateMatrixWorld(true);
  const n = s.surfaceNormalWorld.clone().normalize();
  const R = hb.rVisual || hb.r;
  const surf = s.group.position.clone();
  const hc = new sc.camera.position.constructor(); hb.mesh.getWorldPosition(hc);
  const tan = new sc.camera.position.constructor().crossVectors(n, new sc.camera.position.constructor(0, 1, 0));
  if (tan.lengthSq() < 1e-6) tan.set(1, 0, 0);
  tan.normalize();
  const d = R * mul;
  const camPos = surf.clone().addScaledVector(n, d * 0.62).addScaledVector(tan, d * 0.42);
  sc.camera.position.copy(camPos);
  app.controls.target.copy(surf);
  app.controls.update();
  window.__step(8, 0.03);
  return { id, camOverR: +(camPos.distanceTo(hc) / R).toFixed(3) };
};

window.__focusReal = async (id, kind = 'spacecraft') => {
  window.__showUI(true);
  const app = window.__app, sc = app.scene;
  sc.timeScale = 0;
  app.partLabels.disable();
  app.select(id, kind);
  for (let i = 0; i < 40 && sc.spacecrafts.some(s => s.data.id === id && !s.hasModel); i++) {
    await new Promise(r => setTimeout(r, 100));
  }
  window.__step(40, 0.04);
  const s = sc.spacecrafts.find(x => x.data.id === id);
  return { id, hasModel: s ? s.hasModel : null,
    partsBlock: !!document.getElementById('btn-toggle-parts'),
    partsCount: document.querySelectorAll('.part-item').length };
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
  return { enabled: app.partLabels.enabled, id,
    chips: Array.from(document.querySelectorAll('.part-chip')).filter(c => c.style.display !== 'none').length,
    tooltipShown: document.getElementById('part-tooltip').style.display === 'block',
    hoverIdx: app.partLabels.hoverIndex };
};

window.__detailShot = (id) => {
  window.__closeDetail();
  window.__showUI(true);
  window.__openDetail(id);
  return { detail: id, hidden: document.getElementById('detail-page').hidden,
    title: document.getElementById('detail-title') ? document.getElementById('detail-title').textContent : null };
};
true;
"""

steps = [
    # Textures & plume fixes
    {"name": "pluto_surface2", "expr": "__poseMoon('pluto', -40, 3.0, 20)"},
    {"name": "io_surface2", "expr": "__poseMoon('io', 14, 3.4, 30)"},
    {"name": "europa_surface2", "expr": "__poseMoon('europa', 14, 3.4, 30)"},
    {"name": "rhea_surface2", "expr": "__poseMoon('rhea', 14, 3.4, 30)"},
    {"name": "enceladus_plumes2", "expr": "__poseMoon('enceladus', -26, 4.4, 25)"},
    {"name": "triton_south2", "expr": "__poseMoon('triton', -38, 3.4, 20)"},
    # Landing site empirical UV (shot:false)
]
for pid in ['apollo11', 'change4', 'change5', 'curiosity', 'mars2020', 'tianwen1',
            'chandrayaan', 'opportunity', 'insight']:
    steps.append({"name": "uv_" + pid, "expr": "__landingUV('" + pid + "')", "shot": False})

steps += [
    # Landing wide site checks + close-ups
    {"name": "apollo11_wide2", "expr": "__poseLanderWide('apollo11', 1.5)"},
    {"name": "change4_wide2", "expr": "__poseLanderWide('change4', 1.5)"},
    {"name": "change5_wide2", "expr": "__poseLanderWide('change5', 1.5)"},
    {"name": "curiosity_wide2", "expr": "__poseLanderWide('curiosity', 1.5)"},
    {"name": "mars2020_wide2", "expr": "__poseLanderWide('mars2020', 1.5)"},
    {"name": "tianwen1_wide2", "expr": "__poseLanderWide('tianwen1', 1.5)"},
    {"name": "apollo11_close", "expr": "__poseLander('apollo11', 30, 25)"},
    {"name": "change4_close", "expr": "__poseLander('change4', 30, 25)"},
    {"name": "curiosity_close", "expr": "__poseLander('curiosity', 30, 25)"},
    {"name": "mars2020_close", "expr": "__poseLander('mars2020', 30, 25)"},
    {"name": "tianwen1_close", "expr": "__poseLander('tianwen1', 30, 25)"},
    {"name": "change5_close", "expr": "__poseLander('change5', 30, 25)"},
    {"name": "chandrayaan_close", "expr": "__poseLander('chandrayaan', 30, 25)"},
    # Radial part labels
    {"name": "label_voyager1", "expr": "(__focusReal('voyager1'), __testParts('voyager1', 0))"},
    {"name": "label_cassini", "expr": "(__focusReal('cassini'), __testParts('cassini', 1))"},
    {"name": "label_osirisrex", "expr": "(__focusReal('osirisrex'), __testParts('osirisrex', 0))"},
    {"name": "label_curiosity", "expr": "(__focusReal('curiosity'), __testParts('curiosity', 0))"},
    {"name": "label_hayabusa2", "expr": "(__focusReal('hayabusa2'), __testParts('hayabusa2', 0))"},
    {"name": "label_change4", "expr": "(__focusReal('change4'), __testParts('change4', 6))"},
    {"name": "label_apollo11", "expr": "(__focusReal('apollo11'), __testParts('apollo11', 0))"},
    {"name": "label_parker", "expr": "(__focusReal('parker'), __testParts('parker', 0))"},
    {"name": "label_juice", "expr": "(__focusReal('juice'), __testParts('juice', 0))"},
    {"name": "label_iss", "expr": "(__focusReal('iss'), __testParts('iss', 0))"},
    {"name": "label_tiangong", "expr": "(__focusReal('tiangong'), __testParts('tiangong', 0))"},
    # Detail pages
    {"name": "detail_phobos", "expr": "__detailShot('phobos')"},
    {"name": "detail_deimos", "expr": "__detailShot('deimos')"},
    {"name": "detail_amalthea", "expr": "__detailShot('amalthea')"},
    {"name": "detail_ariel", "expr": "__detailShot('ariel')"},
    {"name": "detail_titania", "expr": "__detailShot('titania')"},
    {"name": "detail_oberon", "expr": "__detailShot('oberon')"},
    {"name": "detail_io", "expr": "__detailShot('io')"},
    {"name": "detail_europa", "expr": "__detailShot('europa')"},
    {"name": "detail_ganymede", "expr": "__detailShot('ganymede')"},
    {"name": "detail_titan", "expr": "__detailShot('titan')"},
    {"name": "detail_pluto", "expr": "__detailShot('pluto')"},
    {"name": "detail_enceladus", "expr": "__detailShot('enceladus')"},
    {"name": "detail_rhea", "expr": "__detailShot('rhea')"},
    {"name": "detail_change4", "expr": "__detailShot('change4')"},
]

spec = {
    "width": 1440, "height": 900, "initWaitMs": 26000, "gpu": True,
    "initExpr": HELPER, "steps": steps,
    "outDir": os.path.join(R, "shots", "r6b").replace("\\", "/"),
}
with open(os.path.join(R, "tools", "spec_r6b.json"), "w", encoding="utf-8") as f:
    json.dump(spec, f, ensure_ascii=False)
print("spec_r6b.json written with", len(steps), "steps")
