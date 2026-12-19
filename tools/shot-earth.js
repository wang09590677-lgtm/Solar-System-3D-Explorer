/**
 * 交付截图：地球夜面城市灯（修复后）
 * 用法：EXPR_FILE=tools/shot-earth.js node tools/shot.js <url> <out.png> <waitMs> <w> <h>
 * 通过 URL 参数控制：?deg=自转角 & night=1(夜面,默认) / 0(昼面)
 */
(async () => {
  const app = window.__app;
  const sc = app.scene;
  const earth = sc.bodies.get('earth');
  const cam = sc.camera;

  const q = new URLSearchParams(location.search);
  const deg = parseFloat(q.get('deg') || '0');
  const night = q.get('night') !== '0';
  const dist = parseFloat(q.get('dist') || '2.6');
  const offY = parseFloat(q.get('offy') || '0.42');
  const offX = parseFloat(q.get('offx') || '0.78');

  const R = earth.rVisual || earth.r;
  const away = earth.group.position.clone().normalize();
  const toSun = away.clone().negate();
  const dir = night ? away : toSun;
  const camPos = earth.group.position.clone().addScaledVector(dir, R * dist);
  camPos.y += R * offY;
  camPos.x += R * offX;

  const pin = () => {
    cam.position.copy(camPos);
    app.controls.target.copy(earth.group.position);
    app.controls.update();
  };
  const timer = setInterval(pin, 16);
  pin();
  await new Promise(r => setTimeout(r, 1400));

  earth.mesh.rotation.y = deg * Math.PI / 180;
  await new Promise(r => setTimeout(r, 900));
  pin();
  await new Promise(r => setTimeout(r, 400));
  clearInterval(timer);
  pin();
  return JSON.stringify({ deg, night, rVisual: +R.toFixed(3) });
})()
