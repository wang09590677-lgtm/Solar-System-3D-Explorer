/**
 * 通用抓帧：等 window.__app 就绪（太阳系页面），执行 setup，抓 N 帧。
 *
 * 用法:
 *   node tools/frames.js <url> <outPrefix> [frames=1] [intervalMs=3000] [W=1200] [H=800]
 * 环境变量:
 *   SETUP_FILE   执行一次的同步表达式
 *   PROBE_FILE   每帧前执行，返回值打印
 *   READY_EXPR   页面就绪判定表达式（默认 !!window.__app）
 *   READY_TIMEOUT_MS  就绪等待上限（默认 180000，ISS 91MB 要解码很久）
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2];
const outPrefix = process.argv[3];
const FRAMES = parseInt(process.argv[4] || '1', 10);
const INTERVAL = parseInt(process.argv[5] || '3000', 10);
const W = parseInt(process.argv[6] || '1200', 10);
const H = parseInt(process.argv[7] || '800', 10);

const readIf = (p) => (p && fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
const setupJS = readIf(process.env.SETUP_FILE);
const probeJS = readIf(process.env.PROBE_FILE);
const readyExpr = process.env.READY_EXPR || '!!window.__app';
const readyTimeout = parseInt(process.env.READY_TIMEOUT_MS || '180000', 10);

const profile = path.join(os.tmpdir(), 'cdp-frames-' + Date.now());
const port = 9300 + Math.floor(Math.random() * 500);

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  `--window-size=${W},${H}`,
  '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--disable-features=Translate,MediaRouter',
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox',
  '--js-flags=--max-old-space-size=8192',
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

let chromeErr = '';
chrome.stderr.on('data', d => { chromeErr += d.toString(); });

function getJSON(p) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: p }, res => {
      let b = ''; res.on('data', c => b += c);
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('timeout')));
  });
}
async function waitPort() {
  for (let i = 0; i < 120; i++) {
    try { await getJSON('/json/version'); return true; } catch { await new Promise(r => setTimeout(r, 500)); }
  }
  return false;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  if (!await waitPort()) { console.error('chrome did not start\n' + chromeErr.slice(-1500)); chrome.kill(); process.exit(1); }
  const ver = await getJSON('/json/version');
  const WebSocket = require('ws');
  const ws = new WebSocket(ver.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 512 * 1024 * 1024 });

  let id = 0; const pending = new Map(); const logs = [];
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const mid = ++id; pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
  });
  await new Promise(r => ws.on('open', r));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
    } else if (m.method === 'Runtime.consoleAPICalled') {
      logs.push('[' + m.params.type + '] ' + m.params.args.map(a => a.value !== undefined ? a.value : (a.description || a.type)).join(' '));
    } else if (m.method === 'Runtime.exceptionThrown') {
      logs.push('[EXCEPTION] ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    } else if (m.method === 'Log.entryAdded') {
      logs.push('[' + m.params.entry.level + '] ' + m.params.entry.text);
    }
  });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);

  await S('Page.enable'); await S('Runtime.enable'); await S('Log.enable');
  await S('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await S('Page.navigate', { url });

  const ev = async (expr) => {
    if (!expr.trim()) return '';
    const r = await S('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) return 'EXC ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return typeof r.result?.value === 'string' ? r.result.value : JSON.stringify(r.result?.value);
  };

  // 等就绪
  const t0 = Date.now();
  let ready = false;
  while (Date.now() - t0 < readyTimeout) {
    await sleep(1000);
    const r = await S('Runtime.evaluate', { expression: readyExpr, returnByValue: true });
    if (r.result?.value === true) { ready = true; break; }
  }
  console.log(`READY=${ready} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  if (setupJS) console.log('SETUP:', await ev(setupJS));
  await sleep(2000);

  for (let f = 0; f < FRAMES; f++) {
    if (f > 0) await sleep(INTERVAL);
    const probe = probeJS ? await ev(probeJS) : '';
    const shot = await S('Page.captureScreenshot', { format: 'png' });
    const out = `${outPrefix}-${f}.png`;
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log(`FRAME ${f} ${out} (${fs.statSync(out).size} bytes) ${probe}`);
  }

  console.log('--- CONSOLE (' + logs.length + ') ---');
  logs.filter(l => !/ReadPixels|GPU stall/.test(l)).slice(0, 40).forEach(l => console.log(l));
  ws.close(); chrome.kill();
  await sleep(400); process.exit(0);
})().catch(e => { console.error('FATAL', e); chrome.kill(); process.exit(1); });
