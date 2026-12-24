import json

HELPER = r"""
window.__pose = (id, opts = {}) => {
  const app = window.__app;
  const sc = app.scene;
  const THREE = sc.camera.position.constructor;
  if (opts.cleanUI !== false) {
    if (!document.getElementById('__cleanStyle')) {
      const st = document.createElement('style');
      st.id = '__cleanStyle';
      st.textContent = '#sidebar,#info-panel,#view-presets,#topbar,#bottom-bar,.bottom-bar{display:none!important}';
      document.head.appendChild(st);
    }
  } else {
    const st = document.getElementById('__cleanStyle');
    if (st) st.remove();
  }
  let entry = sc.bodies.get(id) || null;
  let isSc = false;
  if (!entry) {
    entry = sc.spacecrafts.find(s => s.data.id === id) || null;
    isSc = !!entry;
  }
  if (!entry) return { error: 'not found ' + id };
  app.flyTo = null;
  app.followId = null;
  app.tour && app._endTour && app._endTour(false);
  sc.focusId = id;
  app.controls.enableDamping = false;

  // settle scales with one update
  sc.update(0.016);
  const tp = entry.group.position.clone();
  const cam = sc.camera;
  cam.fov = opts.fov || 50;
  cam.updateProjectionMatrix();

  let R = 1;
  if (isSc) {
    
  }
  if (!isSc && entry.mesh && entry.mesh.geometry) {
    entry.mesh.geometry.computeBoundingSphere();
    R = entry.mesh.geometry.boundingSphere.radius * entry.mesh.scale.x;
  } else {
    const sEntry = isSc ? entry : null;
    const modelObj = sEntry && sEntry.body ? sEntry.body : entry.group;
    // compute span via bounding box manually
    let minX=1e9,minY=1e9,minZ=1e9,maxX=-1e9,maxY=-1e9,maxZ=-1e9;
    modelObj.updateMatrixWorld(true);
    modelObj.traverse(o => {
      if (!o.isMesh || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const b = o.geometry.boundingBox;
      for (const x of [b.min.x,b.max.x]) for (const y of [b.min.y,b.max.y]) for (const z of [b.min.z,b.max.z]) {
        const v = { x, y, z };
        const p = o.localToWorld(new cam.position.constructor(x, y, z));
        minX=Math.min(minX,p.x); minY=Math.min(minY,p.y); minZ=Math.min(minZ,p.z);
        maxX=Math.max(maxX,p.x); maxY=Math.max(maxY,p.y); maxZ=Math.max(maxZ,p.z);
      }
    });
    const sx=maxX-minX, sy=maxY-minY, sz=maxZ-minZ;
    R = Math.max(sx, sy, sz) * 0.5 || 1;
  }

  const sunDir = tp.clone().multiplyScalar(-1).normalize();
  const upW = new cam.position.constructor(0, 1, 0);
  let side = new cam.position.constructor().crossVectors(sunDir, upW);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const up2 = new cam.position.constructor().crossVectors(side, sunDir).normalize();
  const phase = (opts.phaseDeg !== undefined ? opts.phaseDeg : 30) * Math.PI / 180;
  const elev = (opts.elevDeg || 0) * Math.PI / 180;
  // dir in plane of sunDir & side by phase, then lifted by elev toward up2
  const dir = sunDir.clone().multiplyScalar(Math.cos(phase)).addScaledVector(side, Math.sin(phase));
  dir.multiplyScalar(Math.cos(elev)).addScaledVector(up2, Math.sin(elev)).normalize();
  const distMul = opts.distMul || 2.6;
  const dist = R * distMul;
  cam.position.copy(tp).addScaledVector(dir, dist);
  app.controls.target.copy(tp);
  app.controls.update();

  for (let i = 0; i < 3; i++) {
    sc.update(0.033);
    cam.position.copy(tp).addScaledVector(dir, dist);
    app.controls.target.copy(tp);
    app.controls.update();
  }
  sc.scene.updateMatrixWorld(true);
  sc.renderer.render(sc.scene, cam);
  const gl = sc.renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const info_gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';

  const info = { gpu: info_gpu, id, isSc, R: +R.toFixed(4), dist: +dist.toFixed(4), camD: +cam.position.distanceTo(entry.group.position).toFixed(4) };
  if (id === 'neptune') {
    const nb = sc.bodies.get('neptune');
    info.groupScale = nb.group.scale.x;
    info.meshScale = nb.mesh.scale.x;
    info.rVisual = nb.rVisual;
    info.rings = [];
    nb.group.traverse(o => {
      if (o.isMesh && o.geometry && o.geometry.type === 'RingGeometry') {
        info.rings.push({ visible: o.visible, scale: +o.scale.x.toFixed(3), renderOrder: o.renderOrder, uOpacity: o.material.uniforms && o.material.uniforms.uOpacity ? o.material.uniforms.uOpacity.value : null, blending: o.material.blending, transparent: o.material.transparent });
      }
    });
  }
  info.fillLight = sc._fillLight ? +sc._fillLight.intensity.toFixed(3) : null;
  info.focusId = sc.focusId;
  return info;
};
"true";
"""

def step(name, id, opts, wait=200):
    expr = f"window.__pose({json.dumps(id)}, {json.dumps(opts)})"
    return {"name": name, "expr": expr, "waitMs": wait, "shot": True, "timeoutMs": 90000}

steps = [
    step("d_earth_day", "earth", {"phaseDeg": 20, "elevDeg": 12, "distMul": 2.7}),
    step("d_earth_night", "earth", {"phaseDeg": 152, "elevDeg": 10, "distMul": 2.7}),
    step("d_saturn_full", "saturn", {"phaseDeg": 32, "elevDeg": 20, "distMul": 5.2}),
    step("d_saturn_north", "saturn", {"phaseDeg": 28, "elevDeg": 68, "distMul": 2.6}),
    step("d_mars", "mars", {"phaseDeg": 25, "elevDeg": 12, "distMul": 2.6}),
    step("d_venus", "venus", {"phaseDeg": 30, "elevDeg": 10, "distMul": 2.6}),
    step("d_neptune", "neptune", {"phaseDeg": 40, "elevDeg": 28, "distMul": 4.4}),
    step("d_pluto", "pluto", {"phaseDeg": 30, "elevDeg": 12, "distMul": 2.5}),
    step("d_phobos", "phobos", {"phaseDeg": 40, "elevDeg": 10, "distMul": 4.2}),
    step("d_deimos", "deimos", {"phaseDeg": 40, "elevDeg": 10, "distMul": 4.2}),
]

spec = {
    "width": 1440, "height": 900, "initWaitMs": 20000,
     "initExpr": HELPER + "\n;(() => { const a = window.__app; if (a && a.controls) a.controls.enableDamping = false; if (a) a._testPauseLoop = true; return !!a; })()",
    "steps": steps,
    "outDir": "D:/自研游戏/太阳系/shots/diag3",
    "gpu": True,
}
open("tools/spec_diag2.json", "w", encoding="utf-8").write(json.dumps(spec, ensure_ascii=False, indent=1))
open("tools/diag_helper.js", "w", encoding="utf-8").write(HELPER)
print("spec written", len(steps), "steps")
