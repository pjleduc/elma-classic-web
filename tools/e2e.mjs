// End-to-end check of the web port in headless Chrome (two "devices" with
// separate browser profiles) against a local copy of deploy/server.js.
// Usage: node tools/e2e.mjs <outdir>   (server must be on http://localhost:3914, password "localtest")
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const OUT = process.argv[2];
const BASE = 'http://localhost:3914';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function device(name, port) {
  const prof = mkdtempSync(path.join(tmpdir(), 'elma-' + name + '-'));
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`,
    '--window-size=844,390', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
  let list;
  for (let i = 0; i < 50; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await sleep(200); } }
  const page = list.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pending = new Map(); const logs = [];
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    if (d.method === 'Runtime.consoleAPICalled') logs.push(d.params.args.map((a) => a.value).join(' '));
    if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + JSON.stringify(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
  });
  const send = (method, params = {}) => new Promise((r, j) => {
    const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
    setTimeout(() => { if (pending.has(i)) { pending.delete(i); j(new Error(name + ': timeout in ' + method + ' ' + JSON.stringify(params).slice(0, 120))); } }, 20000);
  });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(name + ': ' + JSON.stringify(r.result.exceptionDetails.exception?.description));
    return r.result?.result?.value;
  };
  const go = async (url) => { await send('Page.navigate', { url }); await sleep(1500); };
  const shot = async (file) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(OUT, file), Buffer.from(r.result.data, 'base64'));
  };
  return { name, ev, go, shot, logs, close: () => { ws.close(); proc.kill(); } };
}

const startGame = async (d) => {
  if (!d.loggedIn) { d.loggedIn = true; await d.go(BASE + '/'); await d.ev(`fetch('/login', { method: 'POST', body: 'password=localtest', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).then(r => r.status)`); }
  await d.go(BASE + '/?online');
  for (let i = 0; i < 60; i++) { if (await d.ev('typeof started !== "undefined" && started')) break; await sleep(250); }
  await sleep(2500);
};
const tap = (d, x, y) => d.ev(`Module._elma_tap(${x}, ${y})`);
const type = (d, t) => d.ev(`for (const c of ${JSON.stringify(t)}) Module._elma_char(c.charCodeAt(0))`);
const server = async () => { const r = await fetch(BASE + '/api/save'); return r.status + ' ' + r.headers.get('x-save-tag'); };

const A = await device('A', 9301), B = await device('B', 9302);
const step = (s) => console.log('--', s);
try {
  step('A: first start, creates player Alpha');
  await startGame(A);
  await A.shot('a1-title.png');
  await tap(A, 320, 240); await sleep(2500);
  await A.shot('a2-name.png');
  await type(A, 'Alpha'); await sleep(300); await tap(A, 320, 240); await sleep(3500);
  await A.shot('a3-menu.png');
  console.log('server after A:', await A.ev(`fetch('/api/save',{cache:'no-store'}).then(r => r.status + ' ' + r.headers.get('X-Save-Tag'))`));

  step('B: second device starts, should see Alpha in the player list');
  await startGame(B);
  await tap(B, 320, 240); await sleep(2500);
  await B.shot('b1-choose.png');
  step('B: taps "Create New Player", makes Beta');
  await B.ev('1');
  await tap(B, 320, 95); await sleep(1500); // first menu line
  await B.shot('b2-name.png');
  await type(B, 'Beta'); await sleep(300); await tap(B, 320, 240); await sleep(3500);
  await B.shot('b3-menu.png');

  step('A (stale copy): Options > Player A > Create New Player "Gamma", back to main menu -> conflict');
  const key = async (d, k, n = 1) => { for (let i = 0; i < n; i++) { await d.ev(`Module._elma_key(${k},1)`); await sleep(120); await d.ev(`Module._elma_key(${k},0)`); await sleep(350); } };
  await key(A, 208, 3); await key(A, 28); await sleep(800);        // Options
  await key(A, 208, 1); await key(A, 28); await sleep(1000);       // Player A -> Choose Player
  await A.shot('a4-choose.png');
  await key(A, 200, 3); await key(A, 28); await sleep(1000);       // Create New Player
  await type(A, 'Gamma'); await sleep(300); await key(A, 28); await sleep(1000);
  await key(A, 1); await sleep(2500);                              // back to main menu: save + upload (412) + fetch
  await A.shot('a5-menu.png');
  await key(A, 208, 3); await key(A, 28); await sleep(800); await key(A, 1); await sleep(3000); // main menu again: merge + upload
  console.log('server now:', await A.ev(`fetch('/api/save',{cache:'no-store'}).then(r => r.status + ' ' + r.headers.get('X-Save-Tag'))`));

  step('B: restart, list should show Alpha, Beta, Gamma');
  await startGame(B);
  await tap(B, 320, 240); await sleep(2500);
  await B.shot('b4-choose.png');
  console.log('A logs:', A.logs.filter((l) => /save|error|EXC|hiba/i.test(l)).slice(-10));
  console.log('B logs:', B.logs.filter((l) => /save|error|EXC|hiba/i.test(l)).slice(-10));
} finally { A.close(); B.close(); }
