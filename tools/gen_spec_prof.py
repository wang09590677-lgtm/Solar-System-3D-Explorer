# -*- coding: utf-8 -*-
"""Profile per-subsystem JS cost in panorama and pilot mode."""
import json
import os

R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))

HELPER = r"""
window.__profInit = () => {
  const app = window.__app;
  const acc = {};
  const wrap = (obj, name, label) => {
    if (!obj || typeof obj[name] !== 'function') return;
    const orig = obj[name];
    acc[label] = { ms: 0, n: 0, max: 0 };
    obj[name] = function(...a) {
      const t0 = performance.now();
      const r = orig.apply(this, a);
      const dt = performance.now() - t0;
      const e = acc[label]; e.ms += dt; e.n++; if (dt > e.max) e.max = dt;
      return r;
    };
  };
  wrap(app.scene, 'update', 'scene.update');
  wrap(app.scene, 'applyScreenSizeCompensation', 'ssc');
  wrap(app.scene.renderer, 'render', 'render');
  wrap(app.pilot, 'update', 'pilot.update');
  wrap(app.pilot, 'updateCamera', 'pilot.cam');
  wrap(app.pilot, '_updateShipLights', 'shipLights');
  wrap(app.pilot, '_updateHud', 'pilot.hud');
  wrap(app.pilot, '_updateEnergy', 'pilot.energy');
  wrap(app.controls, 'update', 'controls');
  wrap(app, '_updateScaleCompare', 'scaleCompare');
  wrap(app.partLabels, 'update', 'partLabels');
  wrap(app.stationCtl, 'update', 'station.update');
  wrap(app.scene, '_updateSmallBodyFillLight', 'fillLight');
  window.__profAcc = acc;
  return Object.keys(acc).join(',');
};
window.__profReset = () => { for (const k in window.__profAcc) { const e = window.__profAcc[k]; e.ms=0;e.n=0;e.max=0; } return 'reset'; };
window.__profDump = () => { const out = {}; for (const k in window.__profAcc) { const e = window.__profAcc[k]; if (e.n) out[k] = { avg: +(e.ms/e.n).toFixed(2), n: e.n, max: +e.max.toFixed(1), total: +e.ms.toFixed(0) }; } return out; };
window.__rafStat = (ms=3000) => new Promise(res => { let n=0, maxDt=0, slow=0; const t0=performance.now(); let last=t0; const loop=(t)=>{ const dt=t-last; last=t; n++; if(dt>50) slow++; if(dt>maxDt) maxDt=dt; if(t-t0<ms) requestAnimationFrame(loop); else res({fps:+(n/((t-t0)/1000)).toFixed(1), maxDt:+maxDt.toFixed(0), slow}); }; requestAnimationFrame(loop); });
window.__countVis = () => {
  const sc = __app.scene; let probesVis = 0, probes = 0, tris = 0, calls = 0;
  for (const s of sc.spacecrafts) { probes++; if (s.body && s.body.visible) { probesVis++; s.body.traverseVisible(o => { if (o.isMesh && o.geometry) { const g=o.geometry; tris += (g.index?g.index.count:g.attributes.position.count)/3; calls++; } }); } }
  return { probes, probesVis, tris: Math.round(tris), calls, glbReady: Object.keys(sc._glbReady || {}).length };
};
true;
"""

steps = [
    {"name": "prof_init", "expr": "__profInit()", "shot": False},
    {"name": "pano_vis", "expr": "__countVis()", "shot": False},
    {"name": "pano", "expr": "(__profReset(), __rafStat(3000).then(s => ({ s, prof: __profDump(), vis: __countVis() })))", "shot": False},
    {"name": "pilot_enter", "expr": "(async () => { __profReset(); __app.pilot.enter(); for (let i = 0; i < 400 && !__app.pilot.ready; i++) await new Promise(r => setTimeout(r, 100)); await new Promise(r => setTimeout(r, 300)); __app.pilot._hideLaunchCutscene(); __app.pilot._finishLaunch(); return __app.pilot.phase; })()", "shot": False, "waitMs": 1200, "timeoutMs": 60000},
    {"name": "pilot", "expr": "(__profReset(), __rafStat(3000).then(s => ({ s, prof: __profDump(), vis: __countVis(), phase: __app.pilot.phase, ready: __app.pilot.ready })))", "shot": True},
    {"name": "pilot_dump", "expr": "({ calls: __app.scene.renderer.info.render.calls, tris: __app.scene.renderer.info.render.triangles, geoms: __app.scene.renderer.info.memory.geometries, tex: __app.scene.renderer.info.memory.textures, programs: __app.scene.renderer.info.programs ? __app.scene.renderer.info.programs.length : -1 })", "shot": False},
]

spec = {
    "width": 1440, "height": 900, "initWaitMs": 12000, "gpu": True,
    "initExpr": HELPER, "steps": steps,
    "outDir": os.path.join(R, "shots", "prof").replace("\\", "/"),
}
with open(os.path.join(R, 'tools', 'spec_prof.json'), 'w', encoding='utf-8') as f:
    json.dump(spec, f, ensure_ascii=False)
print("spec_prof.json written")
