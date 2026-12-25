// A small Chrome driver without packages (the built-in WebSocket of Node 22 is enough).
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = process.env.MOCK_PORT ?? '8131'; // so that several tests can run at the same time
export const ADDRESS = `http://127.0.0.1:${PORT}`;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HERE = dirname(fileURLToPath(import.meta.url));

// If a test is interrupted, no browser or server must be left behind.
const children = new Set();
const profiles = new Set();
function clean() {
  for (const c of children) c.kill('SIGKILL');
  for (const p of profiles) try { rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* the browser is still closing */ }
}
process.on('exit', clean);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(1));
const start = (...a) => { const c = spawn(...a); children.add(c); c.once('exit', () => children.delete(c)); return c; };

export async function startServer(...extra) {
  const s = start(join(HERE, '../../.venv/bin/python'), ['server.py', '--port', PORT, ...extra], { cwd: HERE, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { s.stdout.once('data', resolve); s.once('exit', () => reject(new Error('the mock server did not start'))); });
  await wait(100);
  return { close: () => new Promise((r) => { s.once('exit', r); s.kill('SIGKILL'); }) };
}
export const settings = (a) => fetch(`${ADDRESS}/mock/settings`, { method: 'POST', body: JSON.stringify(a) }).then((y) => y.json());
export const log = () => fetch(`${ADDRESS}/mock/log`).then((y) => y.json());

export async function openBrowser(extraFlags = []) {
  const profile = mkdtempSync(join(tmpdir(), 'mock-chrome-'));
  profiles.add(profile);
  const c = start('google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions',
    '--disable-background-networking', '--disable-sync', '--disable-component-update', '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4', ...extraFlags, 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await wait(100);
    try { port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* not open yet */ }
  }
  const close = async () => {
    await new Promise((r) => { c.once('exit', r); c.kill(); setTimeout(() => c.kill('SIGKILL'), 3000).unref(); });
    await wait(300);
    clean();
    profiles.delete(profile);
  };
  return { close, page: (options) => openPage(port, options) };
}

async function openPage(port, { width, height, dpr = 1, touch = false, path = '/', before = '' }) {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let no = 0;
  const waiting = new Map();
  const errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const [t, o] = waiting.get(m.id); waiting.delete(m.id); m.error ? o(new Error(m.error.message)) : t(m.result); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((t, o) => { waiting.set(++no, [t, o]); ws.send(JSON.stringify({ id: no, method, params })); });
  await Promise.all([send('Page.enable'), send('Runtime.enable'), send('DOM.enable'), send('Network.enable')]);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: touch });
  if (touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: before });

  const s = {
    send, errors,
    go: async (y = path) => { await send('Page.navigate', { url: ADDRESS + y }); await wait(150); },
    js: async (code) => {
      const y = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
      if (y.exceptionDetails) throw new Error(y.exceptionDetails.exception?.description ?? y.exceptionDetails.text);
      return y.result.value;
    },
    until: async (code, duration = 8000) => {
      const last = Date.now() + duration;
      while (Date.now() < last) { if (await s.js(code).catch(() => false)) return true; await wait(40); }
      throw new Error(`Did not happen: ${code}`);
    },
    ready: () => s.until(`document.querySelector('.stage')?.getAttribute('aria-busy') === 'false' && document.querySelector('.suggestion[aria-checked=true], .suggestions[hidden]')`).then(() => wait(500)),
    shoot: async (file) => {
      await send('Page.bringToFront');
      writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    },
    spot: (picker) => s.js(`(() => { const e = document.querySelector(${JSON.stringify(picker)}); const k = e.getBoundingClientRect(); return { x: k.x + k.width / 2, y: k.y + k.height / 2, width: k.width, height: k.height, left: k.x, top: k.y }; })()`),
    mouse: (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse', ...extra }),
    finger: (type, ...n) => send('Input.dispatchTouchEvent', { type, touchPoints: n.map(([x, y]) => ({ x, y })) }),
    click: async (picker) => {
      const k = await s.spot(picker);
      if (touch) { await s.finger('touchStart', [k.x, k.y]); await s.finger('touchEnd'); } else { await s.mouse('mousePressed', k.x, k.y); await s.mouse('mouseReleased', k.x, k.y); }
      await wait(60);
    },
    key: async (key, extra = {}, press = 'both') => {
      const code = { ' ': 'Space', z: 'KeyZ', y: 'KeyY', s: 'KeyS' }[key] ?? key;
      const vk = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Tab: 9, Enter: 13, Escape: 27, ' ': 32, z: 90, y: 89, s: 83, Backspace: 8 }[key];
      const o = { key, code, windowsVirtualKeyCode: vk, ...(key === 'Enter' ? { text: '\r' } : key === ' ' ? { text: ' ' } : {}), ...extra };
      if (press !== 'drop') await send('Input.dispatchKeyEvent', { type: o.text && !o.modifiers ? 'keyDown' : 'rawKeyDown', ...o });
      if (press !== 'press') await send('Input.dispatchKeyEvent', { type: 'keyUp', ...o, text: undefined });
      await wait(40);
    },
    type: (text) => send('Input.insertText', { text }),
    files: async (picker, ...files) => {
      const { root } = await send('DOM.getDocument');
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: picker });
      await send('DOM.setFileInputFiles', { nodeId, files });
    },
    close: () => send('Page.close').catch(() => {}),
  };
  await s.go();
  return s;
}
