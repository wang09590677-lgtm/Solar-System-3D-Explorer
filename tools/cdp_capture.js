/**
 * 通用无头 Chrome CDP 验收脚本（关闭 rAF 节流，支持连续多步执行与截图）。
 *
 * 用法:
 *   node tools/cdp_capture.js <url> <specJsonPath>
 *
 * spec JSON:
 * {
 *   "width": 1440, "height": 900, "initWaitMs": 16000,
 *   "initExpr": "(async()=>{ ... })()",           // 可选，页面加载后先执行一次
 *   "steps": [
 *     { "name": "earth", "expr": "...", "waitMs": 0, "shot": true, "timeoutMs": 30000 }
 *   ]
 * }
 *
 * 每个 step 输出一行 `STEP <name> <JSON结果>`；若 shot !== false 则保存到
 * `shots/cdp/<name>.png`（或 spec.outDir 指定目录）。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2];
const specPath = process.argv[3];
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const W = spec.width || 1440;
const H = spec.height || 900;
const outDir = spec.outDir || path.join(__dirname, '..', 'shots', 'cdp');
fs.mkdirSync(outDir, { recursive: true });

const profile = path.join(os.tmpdir(), 'cdp-cap-' + Date.now());
const port = 9300 + Math.floor(Math.random() * 600);

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  `--window-size=${W},${H}`,
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-features=Translate,MediaRouter',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  ...(spec.gpu ? ['--use-gl=angle', '--use-angle=d3d11'] : [
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  ]),
  '--enable-webgl',
  '--ignore-gpu-blocklist',
  '--disable-gpu-sandbox',
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

let chromeErr = '';
chrome.stderr.on('data', d => { chromeErr += d.toString(); });

function getJSON(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: urlPath }, res => {
      let b = '';
      res.on('data', c => b += c);
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('timeout')));
  });
}

async function waitPort() {
  for (let i = 0; i < 60; i++) {
    try { await getJSON('/json/version'); return true; }
    catch { await new Promise(r => setTimeout(r, 500)); }
  }
  return false;
}

(async () => {
  if (!await waitPort()) {
    console.error('chrome did not start\n' + chromeErr.slice(-1500));
    chrome.kill(); process.exit(1);
  }
  const ver = await getJSON('/json/version');
  const WebSocket = require('ws');
  const ws = new WebSocket(ver.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  const logs = [];
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const mid = ++id;
    pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
  });

  await new Promise(r => ws.on('open', r));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
    } else if (m.method === 'Runtime.consoleAPICalled') {
      const txt = '[' + m.params.type + '] ' + m.params.args.map(a =>
        a.value !== undefined ? a.value : (a.description || a.type)).join(' ');
      if (!/GPU stall due to ReadPixels/.test(txt)) logs.push(txt);
    } else if (m.method === 'Runtime.exceptionThrown') {
      logs.push('[EXCEPTION] ' + (m.params.exceptionDetails.exception?.description
        || m.params.exceptionDetails.text));
    } else if (m.method === 'Network.responseReceived') {
      const resp = m.params.response;
      if (resp.status >= 400 && !/moons_glb|models\/probes/.test(resp.url)) {
        logs.push('[HTTP ' + resp.status + '] ' + resp.url);
      }
    }
  });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);

  await S('Page.enable');
  await S('Runtime.enable');
  await S('Network.enable');
  await S('Emulation.setDeviceMetricsOverride', {
    width: W, height: H, deviceScaleFactor: 1, mobile: false,
  });

  await S('Page.navigate', { url });
  await new Promise(r => setTimeout(r, spec.initWaitMs || 16000));

  const evalExpr = async (expression, timeoutMs = 60000) => {
    return Promise.race([
      S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('eval timeout')), timeoutMs)),
    ]);
  };

  if (spec.initExpr) {
    try {
      const r = await evalExpr(spec.initExpr, 120000);
      console.log('INIT:', JSON.stringify(r.result?.value ?? r.result?.description ?? null));
      if (r.exceptionDetails) console.log('INIT EXC:', r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    } catch (e) { console.log('INIT ERR:', e.message); }
  }

  for (const step of spec.steps || []) {
    const t0 = Date.now();
    let result = null;
    try {
      if (step.expr) {
        const r = await evalExpr(step.expr, step.timeoutMs || 90000);
        result = r.result?.value !== undefined ? r.result.value : (r.result?.description || null);
        if (r.exceptionDetails) {
          result = { EXCEPTION: r.exceptionDetails.exception?.description || r.exceptionDetails.text };
        }
      }
      if (step.waitMs) await new Promise(r => setTimeout(r, step.waitMs));
      if (step.shot !== false) {
        const shot = await S('Page.captureScreenshot', { format: 'png' });
        const fp = path.join(outDir, step.name + '.png');
        fs.writeFileSync(fp, Buffer.from(shot.data, 'base64'));
      }
    } catch (e) {
      result = { ERROR: e.message };
    }
    console.log('STEP ' + step.name + ' ' + (typeof result === 'string' ? result : JSON.stringify(result)) + ' (' + (Date.now() - t0) + 'ms)');
  }

  if (spec.endExpr) {
    try {
      const r = await evalExpr(spec.endExpr, 60000);
      console.log('END:', JSON.stringify(r.result?.value ?? null));
    } catch (e) { console.log('END ERR:', e.message); }
  }

  console.log('--- LOGS (' + logs.length + ') ---');
  logs.slice(0, 40).forEach(l => console.log(l));
  ws.close(); chrome.kill();
  await new Promise(r => setTimeout(r, 300));
  process.exit(0);
})().catch(e => { console.error('FATAL', e); chrome.kill(); process.exit(1); });
