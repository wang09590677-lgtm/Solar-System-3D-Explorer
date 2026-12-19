// 把相机钉在某个天体旁边（绕开"飞行"动画在低帧率下几乎不前进的问题）
// 用法：SETUP_FILE=tools/pin.js   URL 里带 ?pin=earth&f=3.2&oy=0.35
(() => {
  const q = new URLSearchParams(location.search);
  const id = q.get('pin') || 'earth';
  const f = parseFloat(q.get('f') || '3.0');
  const oy = parseFloat(q.get('oy') || '0.3');
  const spin = parseFloat(q.get('spin') || '0');
  const night = q.get('night') === '1';
  let nightDone = false;
  const tick = () => {
    const app = window.__app;
    if (!app || !app.scene || !app.controls) return requestAnimationFrame(tick);
    const S = app.scene;
    const b = S.bodies.get(id);
    if (!b) return requestAnimationFrame(tick);
    const R = b.rVisual || b.r;
    const p = b.group.position;
    if (night && !nightDone) {
      nightDone = true;
      S.setEarthNightLights(true);
      // 补光是「跟随相机」的，会把夜面照亮 —— 看夜灯必须关掉它
      if (S.fillLight) S.fillLight.intensity = 0;
      if (S.hemi) S.hemi.intensity = 0.10;
      if (S.ambient) S.ambient.intensity = 0.06;
    }
    // 从「太阳 → 天体」的反方向看过去
    const away = p.clone();
    if (away.length() < 1e-6) away.set(0, 0, 1);
    away.normalize();
    const cam = S.camera;
    cam.position.set(
      p.x + away.x * R * f + R * 0.55,
      p.y + away.y * R * f + R * oy,
      p.z + away.z * R * f + R * 0.55,
    );
    app.controls.target.copy(p);
    app.controls.update();
    if (spin) b.mesh.rotation.y = spin;
    requestAnimationFrame(tick);
  };
  tick();
})()
