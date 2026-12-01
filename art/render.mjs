// Render the icon SVG to PNGs with headless Chrome (no image libraries on this Mac).
import { spawn } from 'node:child_process'; import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import path from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const svg = readFileSync(process.argv[2], 'utf8'); const outDir = process.argv[3];
const proc = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=9321', `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'icon-'))}`, 'about:blank'], { stdio: 'ignore' });
let list; for (let i = 0; i < 50; i++) { try { list = await (await fetch('http://127.0.0.1:9321/json')).json(); break; } catch { await sleep(200); } }
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pend = new Map(); ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
for (const size of (process.argv[4] || "512,192,180").split(",").map(Number)) {
  await send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'data:text/html,' + encodeURIComponent(`<style>html,body{margin:0;background:#000}svg{width:${size}px;height:${size}px;display:block}</style>` + svg) });
  await sleep(600);
  const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size, height: size, scale: 1 } });
  writeFileSync(path.join(outDir, `icon-${size}.png`), Buffer.from(r.result.data, 'base64'));
}
ws.close(); proc.kill();
