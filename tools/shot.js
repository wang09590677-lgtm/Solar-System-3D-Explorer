/**
 * 用 Chrome 无头模式截图 + 捕获控制台错误
 * 用法: node tools/shot.js <url> <out.png> [waitMs] [width] [height] [extraJS]
 *
 * ⚠️ extraJS 走 base64 传参（`extraB64` 环境变量或第 8 个参数），
 *    避免 shell 把多行 JS / 引号吃掉。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2];
const out = process.argv[3];
const waitMs = parseInt(process.argv[4] || '9000', 10);
const W = parseInt(process.argv[5] || '1600', 10);
const H = parseInt(process.argv[6] || '900', 10);

// 优先读文件（最稳），其次读 base64 参数，最后读原始表达式
let extraJS = '';
const exprFile = process.env.EXPR_FILE;
const exprB64 = process.env.EXPR_B64 || process.argv[8];
if (exprFile && fs.existsSync(exprFile)) {
  extraJS = fs.readFileSync(exprFile, 'utf8');
} else if (exprB64) {
  extraJS = Buffer.from(exprB64, 'base64').toString('utf8');
} else {
  extraJS = process.argv[7] || '';
}

const profile = path.join(os.tmpdir(), 'cdp-shot-' + Date.now());
const port = 9222 + Math.floor(Math.random() * 500);

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  `--window-size=${W},${H}`,
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-features=Translate,MediaRouter',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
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
    try { await getJSON('/json/version'); return true; } catch { await new Promise(r => setTimeout(r, 500)); }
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
  let ws;
  try { ws = new WebSocket(ver.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 }); }
  catch (e) {
    console.error('ws module missing: ' + e.message);
    chrome.kill(); process.exit(1);
  }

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
      logs.push('[' + m.params.type + '] ' + m.params.args.map(a =>
        a.value !== undefined ? a.value : (a.description || a.type)).join(' '));
    } else if (m.method === 'Runtime.exceptionThrown') {
      logs.push('[EXCEPTION] ' + (m.params.exceptionDetails.exception?.description
        || m.params.exceptionDetails.text));
    } else if (m.method === 'Log.entryAdded') {
      logs.push('[' + m.params.entry.level + '] ' + m.params.entry.text);
    } else if (m.method === 'Network.responseReceived') {
      const resp = m.params.response;
      if (resp.status >= 400) {
        logs.push('[HTTP ' + resp.status + '] ' + resp.url);
      }
    } else if (m.method === 'Network.loadingFailed') {
      logs.push('[NETFAIL] ' + m.params.errorText + ' ' + (m.params.type || ''));
    }
  });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);

  await S('Page.enable');
  await S('Runtime.enable');
  await S('Log.enable');
  await S('Network.enable');
  await S('Emulation.setDeviceMetricsOverride', {
    width: W, height: H, deviceScaleFactor: 1, mobile: false,
  });

  await S('Page.navigate', { url });
  await new Promise(r => setTimeout(r, waitMs));

  if (extraJS && extraJS.trim()) {
    try {
      const r = await S('Runtime.evaluate', {
        expression: extraJS, awaitPromise: true, returnByValue: true,
      });
      const v = r.result?.value;
      console.log('EVAL:', typeof v === 'string' ? v : JSON.stringify(v));
      if (r.exceptionDetails) {
        console.log('EVAL EXCEPTION:', r.exceptionDetails.exception?.description
          || r.exceptionDetails.text);
      }
    } catch (e) { console.log('EVAL ERROR:', e.message); }
    await new Promise(r => setTimeout(r, 2500));
  }

  // ── 真实输入事件（CDP Input）──────────────────────────────
  // 合成 PointerEvent 无法注册浏览器 pointer capture，OrbitControls 会报
  // setPointerCapture 错误。测交互必须用 CDP 派发真实输入。
  // INPUT_FILE 是 JSON 数组，支持：
  //   {"type":"wheel","x":1100,"y":450,"deltaY":-300}
  //   {"type":"drag","from":[x,y],"to":[x,y],"steps":12}
  //   {"type":"click","x":450,"y":485}
  //   {"type":"wait","ms":500}
  const inputFile = process.env.INPUT_FILE;
  if (inputFile && fs.existsSync(inputFile)) {
    const actions = JSON.parse(fs.readFileSync(inputFile, 'utf8'));
    for (const a of actions) {
      if (a.type === 'wait') {
        await new Promise(r => setTimeout(r, a.ms || 300));
      } else if (a.type === 'wheel') {
        await S('Input.dispatchMouseEvent', {
          type: 'mouseWheel', x: a.x, y: a.y,
          deltaX: a.deltaX || 0, deltaY: a.deltaY, deltaZ: 0,
        });
        await new Promise(r => setTimeout(r, a.pause || 80));
      } else if (a.type === 'click') {
        await S('Input.dispatchMouseEvent', { type: 'mousePressed',
          x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1 });
        await S('Input.dispatchMouseEvent', { type: 'mouseReleased',
          x: a.x, y: a.y, button: 'left', buttons: 0, clickCount: 1 });
        await new Promise(r => setTimeout(r, a.pause || 200));
      } else if (a.type === 'type') {
        // 真实键盘输入：先点击聚焦，再逐字派发 keyDown/char/keyUp
        await S('Input.dispatchMouseEvent', { type: 'mousePressed',
          x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1 });
        await S('Input.dispatchMouseEvent', { type: 'mouseReleased',
          x: a.x, y: a.y, button: 'left', buttons: 0, clickCount: 1 });
        await new Promise(r => setTimeout(r, 60));
        if (a.clear) {
          // Ctrl+A 全选后删除，模拟"清空输入框重新输入"
          await S('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA',
            windowsVirtualKeyCode: 65, modifiers: 2 });
          await S('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA',
            windowsVirtualKeyCode: 65, modifiers: 2 });
          await S('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace',
            code: 'Backspace', windowsVirtualKeyCode: 8 });
          await S('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace',
            code: 'Backspace', windowsVirtualKeyCode: 8 });
          await new Promise(r => setTimeout(r, 60));
        }
        for (const ch of String(a.text)) {
          await S('Input.dispatchKeyEvent', { type: 'keyDown', key: ch,
            code: 'Digit' + ch, windowsVirtualKeyCode: ch.charCodeAt(0), text: ch });
          await S('Input.dispatchKeyEvent', { type: 'keyUp', key: ch,
            code: 'Digit' + ch, windowsVirtualKeyCode: ch.charCodeAt(0) });
          await new Promise(r => setTimeout(r, 30));
        }
        await new Promise(r => setTimeout(r, a.pause || 200));
      } else if (a.type === 'drag') {
        const [x0, y0] = a.from, [x1, y1] = a.to;
        await S('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0,
          button: 'left', buttons: 1, clickCount: 1 });
        const steps = a.steps || 10;
        for (let i = 1; i <= steps; i++) {
          await S('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: x0 + (x1 - x0) * i / steps,
            y: y0 + (y1 - y0) * i / steps,
            button: 'left', buttons: 1,
          });
          await new Promise(r => setTimeout(r, 16));
        }
        await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1,
          button: 'left', buttons: 0, clickCount: 1 });
        await new Promise(r => setTimeout(r, a.pause || 300));
      }
    }
  }

  // 输入事件后再执行一次表达式（用于读取交互后的测量结果）
  const afterFile = process.env.AFTER_FILE;
  if (afterFile && fs.existsSync(afterFile)) {
    const afterJS = fs.readFileSync(afterFile, 'utf8');
    try {
      const r = await S('Runtime.evaluate', {
        expression: afterJS, awaitPromise: true, returnByValue: true,
      });
      const v = r.result?.value;
      console.log('AFTER:', typeof v === 'string' ? v : JSON.stringify(v));
      if (r.exceptionDetails) {
        console.log('AFTER EXCEPTION:', r.exceptionDetails.exception?.description
          || r.exceptionDetails.text);
      }
    } catch (e) { console.log('AFTER ERROR:', e.message); }
  }

  const shot = await S('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('SAVED ' + out + ' (' + fs.statSync(out).size + ' bytes)');
  console.log('--- CONSOLE (' + logs.length + ') ---');
  logs.slice(0, 60).forEach(l => console.log(l));

  ws.close(); chrome.kill();
  await new Promise(r => setTimeout(r, 400));
  process.exit(0);
})().catch(e => { console.error('FATAL', e); chrome.kill(); process.exit(1); });
