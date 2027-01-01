/**
 * 用 4k_8k_地球.html（地球云层贴图生成器）导出指定分辨率的云图 PNG。
 *
 * 用法:
 *   node tools/marsgen_export.js <outPng> <res:2048|4096|8192> [paramsJson]
 * paramsJson 例: {"density":0.42,"polar":0.55,"belt":0.48,"warp":0.68,"contrast":1.45,"tint":0.35,"mode":"black","seed":1337}
 * 说明: 直接驱动页面自身的导出按钮（renderMarsClouds + toBlob），与手动点击完全一致。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PAGE = 'http://127.0.0.1:8791/4k_8k_地球.html';
const outPng = path.resolve(process.argv[2]);
const RES = String(process.argv[3] || '8192');
const params = process.argv[4] ? JSON.parse(process.argv[4]) : {};
const dlDir = path.join(os.tmpdir(), 'earthgen-dl-' + Date.now());
fs.mkdirSync(dlDir, { recursive: true });
fs.mkdirSync(path.dirname(outPng), { recursive: true });

const profile = path.join(os.tmpdir(), 'earthgen-prof-' + Date.now());
const port = 9300 + Math.floor(Math.random() * 600);
const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  '--window-size=1400,1000',
  '--no-first-run', '--no-default-browser-check',
  '--use-gl=angle', '--use-angle=d3d11',
  '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox',
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });
let err = '';
chrome.stderr.on('data', d => { err += d.toString(); });

const getJSON = (p) => new Promise((res, rej) => {
  const req = http.get({ host: '127.0.0.1', port, path: p }, r => {
    let b = ''; r.on('data', c => b += c); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
  });
  req.on('error', rej); req.setTimeout(3000, () => req.destroy(new Error('timeout')));
});

(async () => {
  let ok = false;
  for (let i = 0; i < 60; i++) { try { await getJSON('/json/version'); ok = true; break; } catch { await new Promise(r => setTimeout(r, 500)); } }
  if (!ok) { console.error('chrome failed\n' + err.slice(-1000)); chrome.kill(); process.exit(1); }
  const WebSocket = require('ws');
  const ver = await getJSON('/json/version');
  const ws = new WebSocket(ver.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 512 * 1024 * 1024 });
  let id = 0; const pending = new Map();
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const mid = ++id; pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
  });
  await new Promise(r => ws.on('open', r));
  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');
  await S('Page.navigate', { url: PAGE });
  await new Promise(r => setTimeout(r, 3000));

  const ev = async (expression, timeoutMs = 600000) => {
    const r = await Promise.race([
      S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('eval timeout')), timeoutMs)),
    ]);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };

  // 设置参数
  const setExpr = `(() => {
    const p = ${JSON.stringify(params)};
    if (p.seed !== undefined) SEED = p.seed;
    for (const k of ['coverage','itcz','midlat','swirl','hurricanes','contrast']) if (p[k] !== undefined) document.getElementById(k).value = p[k];
    if (p.mode) document.getElementById('export-mode').value = p.mode;
    updatePreview();
    return { seed: SEED, ...getParams() };
  })()`;
  console.log('PARAMS', JSON.stringify(await ev(setExpr)));

  const t0 = Date.now();
  // 直接调用页面自身导出逻辑（等价点击按钮），完成后在 window.__done 打标记
  const clickExpr = `(() => {
    window.__dlDone = false;
    document.querySelector('.export-btn[data-res="${RES}"]').click();
    const t = setInterval(() => {
      const ov = document.getElementById('loading-overlay');
      if (ov.classList.contains('hidden')) { clearInterval(t); window.__dlDone = true; }
    }, 500);
    return 'clicked ${RES}';
  })()`;
  console.log(await ev(clickExpr));
  // 轮询下载目录
  let file = null;
  for (let i = 0; i < 1200; i++) {
    const files = fs.readdirSync(dlDir).filter(f => f.endsWith('.png') && !f.endsWith('.crdownload'));
    if (files.length) { file = path.join(dlDir, files[0]); break; }
    await new Promise(r => setTimeout(r, 1000));
  }
  if (!file) { console.error('download timeout'); chrome.kill(); process.exit(1); }
  // 等文件大小稳定
  let last = -1;
  for (let i = 0; i < 60; i++) { const s = fs.statSync(file).size; if (s === last && s > 0) break; last = s; await new Promise(r => setTimeout(r, 500)); }
  fs.copyFileSync(file, outPng);
  console.log('SAVED', outPng, fs.statSync(outPng).size, 'bytes in', ((Date.now() - t0) / 1000).toFixed(1), 's');
  ws.close(); chrome.kill();
  await new Promise(r => setTimeout(r, 300));
  process.exit(0);
})().catch(e => { console.error('FATAL', e); chrome.kill(); process.exit(1); });
