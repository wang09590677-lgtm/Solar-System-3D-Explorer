(async () => {
  const app = window.__app;
  if (!app) return JSON.stringify({ error: 'no window.__app' });
  // 等信息面板与天体就绪
  const t0 = performance.now();
  while ((!app.scene || app.scene.bodies.size < 30) && performance.now() - t0 < 20000) {
    await new Promise(r => setTimeout(r, 200));
  }
  // 预热：先切一次地球让 8K 贴图等上传，再正式测量（区分首次冷切换与热切换）
  const ids = ['earth', 'saturn', 'mars', 'phobos', 'deimos', 'jupiter', 'pluto', 'venus', 'neptune', 'parker'];
  const rows = [];
  let curInfo = 0, curFocus = 0;
  const origInfo = app._renderInfo.bind(app);
  const origFocus = app.focusOn.bind(app);
  app._renderInfo = (...a) => {
    const s = performance.now();
    try { return origInfo(...a); } finally { curInfo = performance.now() - s; }
  };
  app.focusOn = (...a) => {
    const s = performance.now();
    try { return origFocus(...a); } finally { curFocus = performance.now() - s; }
  };

  for (const id of ids) {
    await new Promise(r => setTimeout(r, 500));
    // 帧时间采样
    const gaps = [];
    let lastT = performance.now();
    let sampling = true;
    const loop = () => {
      const now = performance.now();
      gaps.push(now - lastT);
      lastT = now;
      if (sampling) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);

    curInfo = 0; curFocus = 0;
    const s = performance.now();
    app.select(id);
    const syncMs = performance.now() - s;
    await new Promise(r => setTimeout(r, 1100));
    sampling = false;
    // 统计 select 之后前 1.1s 内的帧间隔（排除第 1 帧超长加载噪声单独列出）
    const sorted = gaps.slice(1).slice().sort((a, b) => a - b);
    const p50 = sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : 0;
    const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;
    const maxGap = sorted.length ? sorted[sorted.length - 1] : 0;
    const over80 = sorted.filter(g => g > 80).length;
    const camD = app.scene.camera.position.distanceTo(app.controls.target);
    const b = app.scene.bodies.get(id);
    rows.push({
      id,
      syncMs: Math.round(syncMs),
      infoMs: Math.round(curInfo),
      focusMs: Math.round(curFocus),
      maxFrameGap: Math.round(maxGap),
      p50Frame: Math.round(p50 * 10) / 10,
      framesOver80ms: over80,
      camD: Math.round(camD * 10000) / 10000,
      rVis: b ? Math.round((b.rVisual || b.r) * 100000) / 100000 : null,
    });
  }
  return JSON.stringify(rows);
})()
