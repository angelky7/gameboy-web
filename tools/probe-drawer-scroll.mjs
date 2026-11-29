// Verify the drawer scrolls when the recent-ROM list is long, in portrait and
// phone landscape. Also reports whether the page behind is scroll-locked.
//
//   node tools/probe-drawer-scroll.mjs [--sizes 390x844,844x390] [--url ...]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const sizes = flag('sizes', '390x844,844x390').split(',');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `drawer-${Date.now()}`);
const log = fs.openSync(path.resolve('build/drawer-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9777', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9777/json/list')).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
await new Promise((r) => ws.addEventListener('open', r));
const send = (method, params = {}) => new Promise((res) => {
  const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
});
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await sleep(2600);

for (const size of sizes) {
  const [w, h] = size.split('x').map(Number);
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(500);

  const raw = await ev(`(async () => {
    const listEl = document.getElementById('recent-list');
    const wrap = document.getElementById('recent-wrap');
    if (wrap) wrap.hidden = false;
    for (let i = 0; i < 14; i++) {
      const item = document.createElement('mdui-list-item');
      item.setAttribute('headline', 'GAME ' + (i + 1));
      item.setAttribute('description', '32 KB · 示例');
      listEl.appendChild(item);
    }
    document.body.classList.add('side-open');
    // Custom elements upgrade asynchronously: wait so heights are real.
    await new Promise((r) => setTimeout(r, 500));

    const side = document.getElementById('side');
    const before = side.scrollTop;
    side.scrollTop = 400;
    const after = side.scrollTop;
    const rect = side.getBoundingClientRect();
    return JSON.stringify({
      viewport: [innerWidth, innerHeight],
      sideSize: [Math.round(rect.width), Math.round(rect.height)],
      overflowY: getComputedStyle(side).overflowY,
      scrollHeight: side.scrollHeight,
      clientHeight: side.clientHeight,
      canScroll: side.scrollHeight > side.clientHeight,
      scrollWorked: after !== before,
      bodyOverflow: getComputedStyle(document.body).overflow,
    });
  })()`);
  console.log(size.padEnd(10), raw);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`build/drawer-${size}.png`, Buffer.from(shot.result.data, 'base64'));

  await ev(`(() => {
    document.body.classList.remove('side-open');
    document.querySelectorAll('#recent-list mdui-list-item').forEach((n) => n.remove());
    return true;
  })()`);
  await sleep(300);
}

ws.close();
child.kill();
process.exit(0);