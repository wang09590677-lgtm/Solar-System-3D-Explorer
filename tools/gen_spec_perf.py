# -*- coding: utf-8 -*-
"""Generate perf probe spec (frame timing + breakdown)."""
import json, os

R = os.getcwd()
init = r'''
window.__measureFps = (ms = 2500) => new Promise(res => {
  let n = 0, slow = 0, maxDt = 0;
  const t0 = performance.now(); let last = t0;
  const loop = (t) => {
    const dt = t - last; last = t; n++;
    if (dt > 50) slow++;
    if (dt > maxDt) maxDt = dt;
    if (t - t0 < ms) requestAnimationFrame(loop);
    else res({ fps: +(n / ((t - t0) / 1000)).toFixed(1), maxDt: +maxDt.toFixed(1), slow });
  };
  requestAnimationFrame(loop);
});
window.__timeIt = (fn, n = 1) => {
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return +((performance.now() - t0) / n).toFixed(2);
};
window.__res = () => performance.getEntriesByType('resource')
  .filter(e => /models\/.*\.glb/.test(e.name))
  .map(e => ({ n: e.name.split('/').pop(), kb: Math.round((e.transferSize || e.decodedBodySize) / 1024), ms: Math.round(e.duration) }))
  .sort((a, b) => b.ms - a.ms).slice(0, 8);
true;
'''
steps = [
    {'name': 'fps_overview', 'expr': '__measureFps(2500)', 'shot': False},
    {'name': 'breakdown', 'expr': '''({
      upd: __timeIt(() => __app.scene.update(0.016), 6),
      render: __timeIt(() => __app.scene.renderer.render(__app.scene.scene, __app.scene.camera), 4),
      scaleCmp: __timeIt(() => __app._updateScaleCompare(), 10),
      partLbl: __timeIt(() => __app.partLabels.update(performance.now() * 0.001), 10),
      info: __timeIt(() => __app._renderInfo(__app._findData('earth'), 'planet'), 5),
      calls: __app.scene.renderer.info.render.calls,
      tris: __app.scene.renderer.info.render.triangles,
      glb: __res()
    })''', 'shot': False},
    {'name': 'select_earth', 'expr': '''(() => { const t0 = performance.now(); __app.select('earth', 'planet'); return { ms: +(performance.now() - t0).toFixed(1) }; })()''', 'shot': False, 'waitMs': 1200},
    {'name': 'fps_focus_earth', 'expr': '__measureFps(2500)', 'shot': False},
    {'name': 'focus_calls', 'expr': '''({
      upd: __timeIt(() => __app.scene.update(0.016), 6),
      render: __timeIt(() => __app.scene.renderer.render(__app.scene.scene, __app.scene.camera), 4),
      calls: __app.scene.renderer.info.render.calls,
      tris: __app.scene.renderer.info.render.triangles
    })''', 'shot': False},
    {'name': 'select_probe', 'expr': '''(() => { const t0 = performance.now(); __app.select('voyager1', 'spacecraft'); return { ms: +(performance.now() - t0).toFixed(1) }; })()''', 'shot': False, 'waitMs': 1500},
    {'name': 'fps_focus_probe', 'expr': '__measureFps(2500)', 'shot': False},
    {'name': 'probe_calls', 'expr': '''({
      upd: __timeIt(() => __app.scene.update(0.016), 6),
      render: __timeIt(() => __app.scene.renderer.render(__app.scene.scene, __app.scene.camera), 4),
      calls: __app.scene.renderer.info.render.calls,
      tris: __app.scene.renderer.info.render.triangles
    })''', 'shot': False},
    {'name': 'pilot_enter', 'expr': '''(async () => {
      __app.select(null);
      if (!__app.pilot.ready) { __app.pilot._loadModel(); for (let i = 0; i < 300 && !__app.pilot.ready; i++) await new Promise(r => setTimeout(r, 100)); }
      __app.pilot.enter();
      __app.pilot._finishLaunch && setTimeout(() => { try { __app.pilot._finishLaunch(); } catch (e) {} }, 300);
      return { ready: __app.pilot.ready, active: __app.pilot.active };
    })()''', 'shot': False, 'waitMs': 2500},
    {'name': 'pilot_finish', 'expr': '''(() => { if (__app.pilot.phase !== 'orbit') { __app.pilot._hideLaunchCutscene && __app.pilot._hideLaunchCutscene(); __app.pilot._finishLaunch(); } return { phase: __app.pilot.phase }; })()''', 'shot': False, 'waitMs': 800},
    {'name': 'fps_pilot', 'expr': '__measureFps(3000)', 'shot': False},
    {'name': 'pilot_breakdown', 'expr': '''({
      pilotUpd: __timeIt(() => __app.pilot.update(0.016), 10),
      pilotCam: __timeIt(() => __app.pilot.updateCamera(0.016), 10),
      sceneUpd: __timeIt(() => __app.scene.update(0.016), 6),
      render: __timeIt(() => __app.scene.renderer.render(__app.scene.scene, __app.scene.camera), 4),
      calls: __app.scene.renderer.info.render.calls,
      tris: __app.scene.renderer.info.render.triangles
    })''', 'shot': False},
]
spec = {'width': 1440, 'height': 900, 'initWaitMs': 22000, 'gpu': True,
        'initExpr': init, 'steps': steps, 'outDir': R + '/shots/perf1'}
json.dump(spec, open('tools/spec_perf1.json', 'w', encoding='utf-8'), ensure_ascii=False)
print('spec_perf1 written')
