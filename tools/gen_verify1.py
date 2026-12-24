import json
import os

ROOT = r'D:\自研游戏\太阳系'

HELPER = r"""
window.__hideUI = () => {
  for (const sel of ['#sidebar', '#nav-sub', '#nav-root', '#info-panel', '#detail-page', '#view-presets', '#topbar', '#bottom-bar']) {
    document.querySelectorAll(sel).forEach(el => el.style.setProperty('display', 'none', 'important'));
  }
};
window.__worldRadius = (obj) => {
  obj.updateMatrixWorld(true);
  const bb = { minX: 1e9, minY: 1e9, minZ: 1e9, maxX: -1e9, maxY: -1e9, maxZ: -1e9 };
  const p = obj.position.clone();
  obj.traverse(o => {
    if (!o.isMesh || !o.visible || !o.geometry || o.material?.transparent) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
      const v = p.set(x, y, z).clone().applyMatrix4(o.matrixWorld);
      bb.minX = Math.min(bb.minX, v.x); bb.minY = Math.min(bb.minY, v.y); bb.minZ = Math.min(bb.minZ, v.z);
      bb.maxX = Math.max(bb.maxX, v.x); bb.maxY = Math.max(bb.maxY, v.y); bb.maxZ = Math.max(bb.maxZ, v.z);
    }
  });
  const sx = bb.maxX - bb.minX, sy = bb.maxY - bb.minY, sz = bb.maxZ - bb.minZ;
  return Math.max(sx, sy, sz) * 0.5;
};
window.__pose = (id, opts = {}) => {
  window.__hideUI();
  const app = window.__app;
  const sc = app.scene;
  app._testPauseLoop = true;
  app.flyTo = null;
  app.followId = null;
  let entry = sc.bodies.get(id) || sc.spacecrafts.find(s => s.data.id === id);
  if (!entry) return { error: 'not found ' + id };
  const isSc = !sc.bodies.get(id);
  sc.focusId = id;
  app.controls.enableDamping = false;
  sc.update(0.016);
  sc.scene.updateMatrixWorld(true);

  const tp = entry.group.position.clone();
  const cam = sc.camera;
  cam.fov = opts.fov || 50;
  cam.updateProjectionMatrix();

  const R = opts.R || (isSc ? window.__worldRadius(entry.body || entry.group) : window.__worldRadius(entry.mesh));
  const sunDir = tp.clone().multiplyScalar(-1).normalize();
  const upW = new cam.position.constructor(0, 1, 0);
  let side = new cam.position.constructor().crossVectors(sunDir, upW);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const up2 = new cam.position.constructor().crossVectors(side, sunDir).normalize();
  const phase = (opts.phaseDeg !== undefined ? opts.phaseDeg : 30) * Math.PI / 180;
  const elev = (opts.elevDeg || 0) * Math.PI / 180;
  const dir = sunDir.clone().multiplyScalar(Math.cos(phase)).addScaledVector(side, Math.sin(phase));
  dir.multiplyScalar(Math.cos(elev)).addScaledVector(up2, Math.sin(elev)).normalize();

  const distMul = opts.distMul || 2.6;
  const dist = R * distMul;
  for (let i = 0; i < 3; i++) {
    sc.update(0.033);
    cam.position.copy(tp).addScaledVector(dir, dist);
    app.controls.target.copy(tp);
    app.controls.update();
  }
  sc.scene.updateMatrixWorld(true);
  sc.renderer.render(sc.scene, cam);
  const info = { id, R: +R.toFixed(5), dist: +dist.toFixed(5), rVisual: entry.rVisual, meshScale: entry.mesh ? +entry.mesh.scale.x.toFixed(5) : null };
  if (id === 'phobos' || id === 'deimos' || id === 'amalthea' || id === 'mimas' || id === 'proteus') {
    info.fillLight = sc._fillLight ? +sc._fillLight.intensity.toFixed(2) : null;
  }
  return info;
};
window.__moonZoomTest = (id) => {
  window.__hideUI();
  const app = window.__app, sc = app.scene;
  app._testPauseLoop = true;
  // Use real focusOn
  app.focusOn(id);
  app.flyTo = null;
  sc.focusId = id;
  sc.update(0.016);
  const b = sc.bodies.get(id);
  const cam = sc.camera;
  cam.fov = 50; cam.updateProjectionMatrix();
  app.controls.enableDamping = false;
  // Position camera along initial focus direction at focus distance (rVisual*4.6)
  const tp = b.group.position.clone();
  const initDir = cam.position.clone().sub(tp);
  if (initDir.lengthSq() < 1e-12) initDir.set(1, 0.3, 1);
  initDir.normalize();
  const putCam = (d) => {
    for (let i = 0; i < 3; i++) {
      sc.update(0.033);
      cam.position.copy(b.group.position).addScaledVector(initDir, d);
      app.controls.target.copy(b.group.position);
      app.controls.update();
    }
    sc.scene.updateMatrixWorld(true);
  };
  const initR = b.rVisual;
  const initD = initR * 4.6;
  putCam(initD);
  sc.renderer.render(sc.scene, cam);
  const beforePx = (initR / initD) / Math.tan(25 * Math.PI / 180) * 900;
  // Simulate 15 wheel-up ticks on the real canvas element
  const dom = sc.renderer.domElement;
  const domRect = dom.getBoundingClientRect();
  for (let k = 0; k < 15; k++) {
    dom.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: domRect.width / 2, clientY: domRect.height / 2, bubbles: true, cancelable: true }));
  }
  for (let i = 0; i < 4; i++) {
    sc.update(0.033);
    app.controls.target.copy(b.group.position);
    app.controls.update();
  }
  const camDAfter = cam.position.distanceTo(b.group.position);
  sc.renderer.render(sc.scene, cam);
  return { id, initR: +initR.toFixed(5), initD: +initD.toFixed(5), camDAfterWheel: +camDAfter.toFixed(5), rVisualAfter: +b.rVisual.toFixed(5), minDistRatio: +(camDAfter / b.rVisual).toFixed(3), screenHeightFractionAfter: +((b.rVisual / camDAfter) / Math.tan(25 * Math.PI / 180)).toFixed(3) };
};
"true";
"""


def step(name, expr, wait=80):
    return {"name": name, "expr": expr, "waitMs": wait, "shot": True, "timeoutMs": 60000}


steps = [
    step("v_earth_day", f"window.__pose('earth', {{phaseDeg: 20, elevDeg: 12, distMul: 2.6}})"),
    step("v_earth_night", f"window.__pose('earth', {{phaseDeg: 150, elevDeg: 8, distMul: 2.5}})"),
    step("v_earth_term", f"window.__pose('earth', {{phaseDeg: 108, elevDeg: 10, distMul: 2.5}})"),
    step("v_saturn_full", f"window.__pose('saturn', {{phaseDeg: 32, elevDeg: 18, distMul: 5.0}})"),
    step("v_saturn_north", f"window.__pose('saturn', {{phaseDeg: 28, elevDeg: 72, distMul: 2.5}})"),
    step("v_saturn_south", f"window.__pose('saturn', {{phaseDeg: 28, elevDeg: -68, distMul: 2.5}})"),
    step("v_mars", f"window.__pose('mars', {{phaseDeg: 24, elevDeg: 14, distMul: 2.5}})"),
    step("v_venus", f"window.__pose('venus', {{phaseDeg: 28, elevDeg: 10, distMul: 2.5}})"),
    step("v_neptune", f"window.__pose('neptune', {{phaseDeg: 40, elevDeg: 26, distMul: 4.6}})"),
    step("v_pluto", f"window.__pose('pluto', {{phaseDeg: 30, elevDeg: 12, distMul: 2.4}})"),
    step("v_phobos_init", f"window.__pose('phobos', {{phaseDeg: 38, elevDeg: 12, distMul: 2.6}})"),
    step("v_phobos_wheel", "window.__moonZoomTest('phobos')"),
    step("v_deimos_wheel", "window.__moonZoomTest('deimos')"),
    step("v_amalthea_wheel", "window.__moonZoomTest('amalthea')"),
    step("v_mimas", f"window.__pose('mimas', {{phaseDeg: 40, elevDeg: 15, distMul: 2.6}})"),
    step("v_proteus", f"window.__pose('proteus', {{phaseDeg: 40, elevDeg: 15, distMul: 2.6}})"),
]

# Fix initial focus camera direction in moonZoomTest: put camera on sun-lit side first then zoom
spec = {
    "width": 1440, "height": 900, "initWaitMs": 20000, "gpu": True,
    "initExpr": HELPER + "\n;(() => { const a = window.__app; if (a) { a._testPauseLoop = true; if (a.controls) a.controls.enableDamping = false; } return !!a; })()",
    "steps": steps,
    "outDir": ROOT + "/shots/verify1",
}
open(os.path.join(ROOT, 'tools/spec_verify1.json'), 'w', encoding='utf-8').write(json.dumps(spec, ensure_ascii=False, indent=1))
print('spec_verify1 written', len(steps), 'steps')
