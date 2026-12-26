# -*- coding: utf-8 -*-
"""R6 full acceptance: nav, english labels, tiangong detail, probe on-demand loading,
pilot default view + drag keep, planet slimming, performance."""
import json
import os

R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))

HELPER = r"""
window.__wait = (ms) => new Promise(r => setTimeout(r, ms));
window.__until = async (fn, ms = 30000) => { const t0 = performance.now(); while (!fn()) { if (performance.now() - t0 > ms) return false; await __wait(80); } return true; };
window.__rafStat = (ms = 2500) => new Promise(res => { let n = 0, maxDt = 0, slow = 0; const t0 = performance.now(); let last = t0; const loop = (t) => { const dt = t - last; last = t; n++; if (dt > 50) slow++; if (dt > maxDt) maxDt = dt; if (t - t0 < ms) requestAnimationFrame(loop); else res({ fps: +(n / ((t - t0) / 1000)).toFixed(1), maxDt: +maxDt.toFixed(0), slow }); }; requestAnimationFrame(loop); });
window.__countVis = () => {
  const sc = __app.scene; let tris = 0, calls = 0;
  sc.scene.traverseVisible((o) => { if (o.isMesh && o.geometry) { const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; calls++; } });
  const info = sc.renderer.info.render;
  return { trisAll: Math.round(tris), calls: info.calls, tris: info.triangles, glbReady: Object.keys(sc._glbReady || {}) };
};
window.__probePilot = () => {
  const p = __app.pilot;
  if (!p || !p.active) return { active: false };
  const span = p.controls.minDistance / 0.9;            // SHIP_SPAN
  const off = p.camera.position.clone().sub(p.pos);
  const local = off.clone().applyQuaternion(p.rig.quaternion.clone().invert());
  const tail = new __THREE.Vector3(0, 0, -span / 2);
  const mPerU = 13 / span;                              // 模型最长边 13 m
  return {
    active: true, phase: p.phase, userOrbit: !!p._userOrbit,
    camLocalSpan: [+(local.x / span).toFixed(3), +(local.y / span).toFixed(3), +(local.z / span).toFixed(3)],
    distCenterM: +(off.length() * mPerU).toFixed(2),
    distTailM: +(local.distanceTo(tail) * mPerU).toFixed(2),
  };
};
window.__simDrag = () => {
  const p = __app.pilot, c = __app.controls, cam = p.camera;
  c.dispatchEvent({ type: 'start' });
  const off = cam.position.clone().sub(c.target);
  off.applyQuaternion(new __THREE.Quaternion().setFromAxisAngle(new __THREE.Vector3(0, 1, 0), 0.8));
  off.applyQuaternion(new __THREE.Quaternion().setFromAxisAngle(new __THREE.Vector3(1, 0, 0), -0.25));
  cam.position.copy(c.target).add(off);
  cam.lookAt(c.target);
  c.update();
  c.dispatchEvent({ type: 'end' });
  return { userOrbit: !!p._userOrbit };
};
window.__stationPanel = () => {
  const sub = document.querySelector('#nav-sub');
  return {
    navActive: __app._navActive,
    items: Array.from(document.querySelectorAll('.sv-item')).map(e => ({ sv: e.dataset.sv, active: e.classList.contains('active'), txt: e.innerText.replace(/\s+/g, ' ').trim() })),
    bodyHasISS: Array.from(document.querySelectorAll('#body-list .item-row, #probe-list .item-row')).some(r => r.dataset.id === 'iss' || r.dataset.id === 'tiangong'),
  };
};
true;
"""

steps = [
    {"name": "00_boot", "expr": "({ now: Math.round(performance.now()), nav: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd), loadingHidden: document.querySelector('#loading').classList.contains('hidden'), glbReady: Object.keys(__app.scene._glbReady || {}) })", "shot": True},
    {"name": "01_pano_perf", "expr": "(__rafStat(2500).then(s => ({ s, vis: __countVis() })))", "shot": False},
    {"name": "02_nav_station_zh", "expr": "(document.querySelector('.nav-item[data-nav=\"station\"]').click(), __wait(200).then(() => ({ nav: Array.from(document.querySelectorAll('.nav-item')).map(b => b.innerText.replace(/\\s+/g, ' ').trim()), panel: __stationPanel() })))", "shot": True},
    {"name": "03_probe_list", "expr": "(document.querySelector('.nav-item[data-nav=\"probe\"]').click(), __wait(150).then(() => ({ probeCount: document.querySelectorAll('#probe-list .item-row').length, hasStation: Array.from(document.querySelectorAll('#probe-list .item-row')).some(r => r.dataset.id === 'iss' || r.dataset.id === 'tiangong'), bodyCount: document.querySelectorAll('#body-list .item-row').length })))", "shot": True},
    {"name": "04_nav_en", "expr": "(__setLang('en'), __wait(500).then(() => Array.from(document.querySelectorAll('.nav-item')).map(b => b.innerText.replace(/\\s+/g, ' ').trim())))", "shot": True},
    {"name": "05_labels_en", "expr": "(__app.select('earth', 'planet'), __wait(1800).then(() => ({ labels: __app.scene.labelSprites.filter(s => s.visible).slice(0, 6).map(s => s.material.map && s.material.map.image ? 'ok' : '?'), lang: document.querySelector('#lang-btn') ? document.querySelector('#lang-btn').textContent : '' })))", "shot": True},
    {"name": "06_labels_zh", "expr": "(__setLang('zh'), __wait(500).then(() => 'zh'))", "shot": False},

    {"name": "10_tiangong_click", "expr": "(document.querySelector('.nav-item[data-nav=\"station\"]').click(), __wait(150), document.querySelector('.sv-item[data-sv=\"tiangong\"]').click(), 'clicked')", "shot": True, "waitMs": 120},
    {"name": "11_tiangong_loaded", "expr": "(async () => { await __until(() => __app.scene._glbReady && __app.scene._glbReady.tiangong, 30000); await __wait(1500); return { ready: !!(__app.scene._glbReady || {}).tiangong, sel: __app.selected, follow: __app.followId, modalShown: document.querySelector('#task-progress') ? document.querySelector('#task-progress').classList.contains('show') : false }; })()", "shot": True, "timeoutMs": 45000},
    {"name": "12_tiangong_zoom", "expr": "(async () => { const cam = __app.scene.camera, ctl = __app.controls; const d = cam.position.distanceTo(ctl.target); cam.position.lerp(ctl.target, 0.35); __app.scene.focusId = __app.followId; await __wait(900); return { d0: +d.toFixed(2), d1: +cam.position.distanceTo(ctl.target).toFixed(2) }; })()", "shot": True},
    {"name": "13_tiangong_control", "expr": "(async () => { document.querySelector('.nav-item[data-nav=\"station\"]').click(); await __wait(200); const go = document.querySelector('.sv-item[data-sv=\"tiangong\"] .sv-go'); if (go) go.click(); await __wait(2500); const ok = !!__app.stationCtl; const nodes = ['TIANHE_LARGE_CYLINDER','WENTIAN_BODY','MENGTIAN_BODY','SHENZHOU_FORWARD','TIANZHOU_AFT','CMM_END_EFFECTOR','EMM_END_EFFECTOR'].map(n => !!__app.scene.scene.getObjectByName(n)); return { stationCtl: ok, nodes }; })()", "shot": True, "timeoutMs": 30000},
    {"name": "14_station_exit", "expr": "(async () => { __app.exitStationControl(); await __wait(600); return { st: !!__app.stationCtl }; })()", "shot": False},

    {"name": "20_probe_curiosity", "expr": "(__app.select('curiosity', 'spacecraft'), 'clicked')", "shot": True, "waitMs": 150},
    {"name": "21_probe_loaded", "expr": "(async () => { await __until(() => __app.scene._glbReady && __app.scene._glbReady.curiosity, 30000); await __wait(1800); return { ready: Object.keys(__app.scene._glbReady || {}), follow: __app.followId, sel: __app.selected && __app.selected.id }; })()", "shot": True, "timeoutMs": 45000},

    {"name": "30_pilot_click", "expr": "(document.querySelector('.nav-item[data-nav=\"station\"]').click(), __wait(150), document.querySelector('.sv-item[data-sv=\"shenlong\"] .sv-go').click(), 'clicked')", "shot": True, "waitMs": 200},
    {"name": "31_pilot_ready", "expr": "(async () => { await __until(() => __app.pilot.ready, 40000); await __wait(400); __app.pilot._hideLaunchCutscene(); __app.pilot._finishLaunch(); await __wait(2500); return __probePilot(); })()", "shot": True, "timeoutMs": 60000},
    {"name": "32_pilot_drag", "expr": "(async () => { const d = __simDrag(); await __wait(900); return { drag: d, p: __probePilot() }; })()", "shot": True},
    {"name": "33_pilot_drag_keep", "expr": "(async () => { await __wait(1500); return __probePilot(); })()", "shot": True},
    {"name": "34_pilot_reset", "expr": "(async () => { document.querySelector('#pilot-cam-reset').click(); await __wait(1200); return __probePilot(); })()", "shot": True},
    {"name": "35_pilot_perf", "expr": "(__rafStat(2500).then(s => ({ s, p: __probePilot() })))", "shot": False},
    {"name": "36_pilot_exit", "expr": "(async () => { __app.pilot.exit(); await __wait(800); return { active: __app.pilot.active, fps: await __rafStat(1500) }; })()", "shot": False},

    {"name": "40_moon", "expr": "(async () => { __app.select('moon', 'moon'); await __wait(1800); return { follow: __app.followId, lod: (() => { const b = __app.scene.bodies.get('moon'); return b && b.lodHigh ? { high: b.lodHigh.visible, low: b.lodLow.visible } : null; })() }; })()", "shot": True},
    {"name": "41_earth", "expr": "(async () => { __app.select('earth', 'planet'); await __wait(1800); return { follow: __app.followId }; })()", "shot": True},
    {"name": "42_saturn", "expr": "(async () => { __app.select('saturn', 'planet'); await __wait(1800); return { follow: __app.followId }; })()", "shot": True},
    {"name": "43_neptune", "expr": "(async () => { __app.select('neptune', 'planet'); await __wait(1800); return { follow: __app.followId }; })()", "shot": True},
    {"name": "44_pano_after", "expr": "(async () => { __app.select(null); await __wait(200); const c = __app.scene.camera, ctl = __app.controls; c.position.set(0, 900, 2400); ctl.target.set(0, 0, 0); ctl.update(); await __wait(1500); return { fps: await __rafStat(2000), vis: __countVis() }; })()", "shot": True},
]

spec = {
    "width": 1440, "height": 900, "initWaitMs": 9000, "gpu": True,
    "initExpr": HELPER, "steps": steps,
    "outDir": os.path.join(R, "shots", "r6f").replace("\\", "/"),
}
with open(os.path.join(R, 'tools', 'spec_r6f.json'), 'w', encoding='utf-8') as f:
    json.dump(spec, f, ensure_ascii=False)
print("spec_r6f.json written")
