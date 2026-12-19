// 最终回归：夜灯/云层自转同步 + 核心交互不回归
(async () => {
  const out = {};
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  const app = window.__app;
  const sc = app.scene;
  const cam = sc.camera;

  // 1) 动态层推进（跳过无 mat 的层，如 jupiterBands）
  const withMat = sc.dynamics.layers.filter(l => l.mat && l.mat.uniforms);
  const t0 = withMat.map(l => l.mat.uniforms.uTime.value);
  await sleep(3000);
  const t1 = withMat.map(l => l.mat.uniforms.uTime.value);
  out.dynCount = withMat.length;
  out.dynAllAdvanced = t1.every((v, i) => v > t0[i]);
  out.dynDelta = +(t1[0] - t0[0]).toFixed(3);

  // 2) 夜灯/云层 与地球本体 自转角一致（核心修复点）
  const earth = sc.bodies.get('earth');
  const nightL = sc.dynamics.layers.find(l => l.kind === 'earthNight');
  const cloudL = sc.dynamics.layers.find(l => l.kind === 'earthClouds');
  out.nightHasMesh = !!(nightL && nightL.mesh);
  out.cloudHasMesh = !!(cloudL && cloudL.mesh);
  const bodyRot = earth.mesh.rotation.y;
  out.rots = {
    body: +bodyRot.toFixed(6),
    night: +(nightL.mesh.rotation.y).toFixed(6),
    cloud: +(cloudL.mesh.rotation.y).toFixed(6)
  };
  out.rotSync = Math.abs(nightL.mesh.rotation.y - bodyRot) < 1e-12 &&
                 Math.abs(cloudL.mesh.rotation.y - bodyRot) < 1e-12;
  out.nightScale = +nightL.mesh.scale.x.toFixed(3);
  out.earthRVisual = +earth.rVisual.toFixed(3);

  // 3) 夜灯着色器使用几何体 uv（关键修复点）
  const vtx = nightL.mat.vertexShader, frg = nightL.mat.fragmentShader;
  out.shaderUsesGeoUv = /vUvGeo\s*=\s*uv\s*;/.test(vtx) && /vUvGeo/.test(frg);
  out.shaderNoAtan2 = !/atan2/.test(frg);
  out.shaderHasWorldDir = /vWorldDir/.test(vtx) && /vWorldDir/.test(frg);

  // 4) 遥望地球（先把相机拉到远处，否则 lookAtEarth 会因 dist < r*1.15 直接 return）
  const rv = earth.rVisual || earth.r;
  const d = cam.position.clone().sub(app.controls.target).normalize();
  cam.position.copy(app.controls.target).add(d.multiplyScalar(rv * 12));
  await sleep(500);
  app.lookAtEarth();
  await sleep(2000);
  const fwd = cam.position.clone().sub(app.controls.target).normalize();
  const tgt = app.controls.target.clone().sub(cam.position).normalize();
  out.gazeDot = +fwd.dot(tgt).toFixed(3);
  out.gazeState = app.earthGaze === true;   // earthGaze 是布尔字段，不是对象
  out.gazeDist = +cam.position.distanceTo(app.controls.target).toFixed(2);

  // 5) 比例模式：看真实比例标记是否出现
  const before = sc.trueScaleMarkers ? sc.trueScaleMarkers.children.length : 0;
  const btn = document.querySelector('#scale-true') ||
              [...document.querySelectorAll('button')].find(b => /真实比例/.test(b.textContent));
  out.scaleBtnFound = !!btn;
  if (btn) {
    btn.click();
    await sleep(2000);
    const after = sc.trueScaleMarkers ? sc.trueScaleMarkers.children.length : 0;
    out.scale = { before, after, changed: before !== after, mode: sc.mode };
  }

  // 6) 探测器旅程（直接调 startTour —— 按钮在探测器面板里，需先选中探测器才渲染）
  const firstSc = sc.spacecrafts && sc.spacecrafts.length ? sc.spacecrafts[0].data.id : null;
  out.firstSpacecraft = firstSc;
  if (firstSc) {
    app.startTour(firstSc);
    await sleep(2500);
    out.tourActive = !!(app.tour && app.tour.active);
    out.tourId = app.tour && app.tour.id ? app.tour.id : null;
    out.routeId = sc.routeId || null;
    // 滚轮缩放（监听挂在 renderer.domElement，不是 window）
    const before2 = app.tour && app.tour.travel ? app.tour.travel : null;
    sc.renderer.domElement.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
    await sleep(1200);
    const after2 = app.tour && app.tour.travel ? app.tour.travel : null;
    out.tourTravel = { before: before2, after: after2, changed: before2 !== after2 };
    // 结束旅程
    if (app.tour) app._endTour(false);
    await sleep(600);
    out.tourEnded = !app.tour;
  }

  // 7) 轨道线（行星轨道应全是实线）
  let orbitTotal = 0, dashed = 0;
  sc.scene.traverse(o => {
    if (o.isLine) {
      orbitTotal++;
      if (o.material && o.material.isLineDashedMaterial) dashed++;
    }
  });
  out.orbitLines = orbitTotal;
  out.dashedLines = dashed;

  console.log('REGRESS_JSON:' + JSON.stringify(out));
  return out;
})();
