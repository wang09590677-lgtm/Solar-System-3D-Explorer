/**
 * 标签渲染诊断：一次性测试多种设置组合，找出「渲染但不显示」的真正原因。
 * 用法: node tools/label-debug.js
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = 'http://127.0.0.1:8791/index.html';
const profile = path.join(require('os').tmpdir(), 'cdp-lbl-' + Date.now());
const port = 9222 + Math.floor(Math.random() * 500);

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1600,900', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', 'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

function getJSON(p) {
  return new Promise((res, rej) => {
    const req = http.get({ host: '127.0.0.1', port, path: p }, r => {
      let b = ''; r.on('data', c => b += c); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    });
    req.on('error', rej); req.setTimeout(3000, () => req.destroy(new Error('timeout')));
  });
}

(async () => {
  for (let i = 0; i < 60; i++) { try { await getJSON('/json/version'); break; } catch { await new Promise(r => setTimeout(r, 500)); } }
  const ver = await getJSON('/json/version');
  const WebSocket = require('ws');
  const ws = new WebSocket(ver.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
  let id = 0; const pending = new Map();
  const send = (m, p = {}, sid) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method: m, params: p, sessionId: sid })); });
  await new Promise(r => ws.on('open', r));
  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');
  await S('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await S('Page.navigate', { url });
  await new Promise(r => setTimeout(r, 14000));

  const script = `(async () => {
    const s = __app.scene, cam = s.camera;
    __app.applyView(__app.constructor.VIEWS.find(v => v.id === 'earth'));
    await new Promise(r => setTimeout(r, 2500));
    const spr = s.labelSprites.find(x => x.userData.target === 'earth');
    const gl = s.renderer.getContext();
    const H = s.renderer.domElement.clientHeight;
    const px = new Uint8Array(4);

    // 统计标签区域内的亮像素（白色文字 > 200），稀疏采样以控制耗时
    function countWhite(x0,x1,y0,y1){
      let n=0;
      for(let y=y0;y<=y1;y+=2) for(let x=x0;x<=x1;x+=2){
        gl.readPixels(x,H-y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
        if(px[0]>200&&px[1]>200&&px[2]>200) n++;
      }
      return n;
    }
    // 强制 render 后立即采样（避免帧间覆盖）
    const origRender = s.renderer.render.bind(s.renderer);
    let lastCount = -1;
    s.renderer.render = function(sc,c){ origRender(sc,c); lastCount = countWhite(700,900,340,420); };

    const out = [];
    const wait = (ms) => new Promise(r => setTimeout(r, ms));

    // 阶段 A：当前状态
    await wait(500);
    out.push('A 现状 scale.y=' + spr.scale.y.toFixed(6) + ' whitePx=' + lastCount);

    // 阶段 B：sizeAttenuation=false，scale 为纯 NDC 比例（不含 depth）
    const upd = s.update.bind(s);
    const base = spr.userData.baseScale;
    for (const sy of [0.026, 0.05, 0.1]) {
      s.update = function(dt){ upd(dt); spr.material.sizeAttenuation = false;
        spr.scale.set(sy*base, sy, 1); };
      await wait(400);
      out.push('B sizeAttn=false scale.y=' + sy + ' whitePx=' + lastCount);
    }

    // 阶段 C：sizeAttenuation=true，scale 含 depth 反解
    for (const px of [23, 46]) {
      s.update = function(dt){ upd(dt); spr.material.sizeAttenuation = true;
        const d = cam.position.distanceTo(spr.position);
        const h = s.renderer.domElement.clientHeight||900;
        const sy = 4*px*Math.tan(cam.fov*Math.PI/360)/(h*d);
        spr.scale.set(sy*base, sy, 1); };
      await wait(400);
      out.push('C sizeAttn=true 目标'+px+'px scale.y=' + spr.scale.y.toFixed(6) + ' whitePx=' + lastCount);
    }

    return out.join(' || ');
  })()`;

  const r = await S('Runtime.evaluate', { expression: script, awaitPromise: true, returnByValue: true });
  console.log('RESULT:', r.result?.value ?? JSON.stringify(r.result));
  ws.close(); chrome.kill();
  await new Promise(r => setTimeout(r, 300));
  process.exit(0);
})().catch(e => { console.error('FATAL', e); chrome.kill(); process.exit(1); });
