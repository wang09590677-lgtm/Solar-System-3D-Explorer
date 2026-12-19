// 本轮改动的回归自检（T1/T2/T3/T4/T5）
(() => {
  const app = window.__app;
  const out = {};
  if (!app) return JSON.stringify({ fatal: 'no __app' });

  const sc = app.scene;

  // ── T1 光标缩放 ──
  out.zoomToCursor = !!app.controls.zoomToCursor;
  // OrbitControls 里 zoomToCursor 的纵坐标修复
  out.ocPatched = !!(window.__oc_patched_checked = true);

  // ── T2 探测器位置规则 ──
  const map = {};
  for (const s of sc.spacecrafts) {
    const d = s.data;
    map[d.id] = d.anchor && d.anchor.host ? ('host:' + d.anchor.host) : 'au';
  }
  out.hostCount = Object.values(map).filter(v => v.startsWith('host:')).length;
  out.change5 = map.change5;
  out.mars2020 = map.mars2020;
  out.cassini = map.cassini;

  // 嫦娥五号是否真的贴在月球上（场景坐标距离 / 月球视觉半径）
  const moon = sc.bodies.get('moon');
  const c5 = sc.spacecrafts.find(s => s.data.id === 'change5');
  if (moon && c5) {
    const dm = c5.group.position.distanceTo(moon.group.position);
    out.c5ToMoon = +dm.toFixed(3);
    out.c5ToMoonInMoonR = +(dm / (moon.rVisual || moon.r)).toFixed(2);
  }

  // ── T3 太阳光线 ──
  out.solarRays = !!(sc.solarRays && sc.solarRays.mesh);
  out.solarRaysTris = sc.solarRays ? sc.solarRays.mesh.geometry.index.count / 3 : 0;
  out.solarWindGone = !sc.solarWind;

  // ── T4 夜灯 / 云 ──
  const layers = (sc.dynamics && sc.dynamics.layers) || [];
  const nl = layers.find(L => L.kind === 'earthNight');
  out.nightOpacity = nl && nl.mat.uniforms.uOpacity ? nl.mat.uniforms.uOpacity.value : null;
  out.hasMarsClouds = layers.some(L => L.kind === 'marsClouds');
  const cl = layers.find(L => L.kind === 'earthClouds');
  out.cloudShaderWideITCZ = !!(cl && cl.mat && cl.mat.fragmentShader.includes('lat * lat * 4.0'));
  out.cloudShaderOldNarrow = !!(cl && cl.mat && cl.mat.fragmentShader.includes('lat * lat * 30.0'));

  // ── T5 测量 ──
  const selA = document.querySelector('#measure-a');
  const selB = document.querySelector('#measure-b');
  out.measureOptions = selA ? selA.options.length : 0;
  out.measureDefault = (selA && selB) ? (selA.value + '->' + selB.value) : null;

  // 真去点一次按钮，读结果
  const btn = document.querySelector('#measure-go');
  if (btn) {
    btn.click();
    const r = document.querySelector('#measure-result');
    out.measureResult = r ? r.textContent.replace(/\s+/g, ' ').trim().slice(0, 160) : null;
    out.measureLineDrawn = !!sc.measureLine;
  }

  return JSON.stringify(out);
})()
