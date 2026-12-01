// Elasto Mania web engine: public static files (the engine only; players bring
// their own game files), plus an optional family save (state.dat: players,
// progress, best times) at /api/save for devices signed in with the family password.
// Plain Node, no dependencies. Env: PORT, SITE_PASSWORD, COOKIE_SECRET, DATA_DIR.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = +process.env.PORT || 3013;
const PASSWORD = process.env.SITE_PASSWORD || '';
const SECRET = process.env.COOKIE_SECRET || '';
if (!PASSWORD || !SECRET) { console.error('SITE_PASSWORD and COOKIE_SECRET are required'); process.exit(1); }
const ROOT = path.join(__dirname, 'public');
const COOKIE = 'elma_auth';
const TOKEN = crypto.createHmac('sha256', SECRET).update('elma-ok:' + PASSWORD).digest('base64url');
const MAX_AGE = 400 * 24 * 3600; // longest a browser keeps a cookie
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const SAVE = path.join(DATA, 'state.dat');
const BACKUPS = path.join(DATA, 'backups');
const MAX_SAVE = 256 * 1024;
const KEEP_BACKUPS = 200;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.data': 'application/octet-stream', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };

function authed(req) {
  const m = /(?:^|;\s*)elma_auth=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const a = Buffer.from(m[1]), b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const attempts = new Map(); // ip -> [timestamps]
function limited(ip) {
  const now = Date.now(), list = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60e3);
  attempts.set(ip, list);
  return list.length >= 10;
}

function loginPage(res, bad) {
  res.writeHead(bad ? 401 : 200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Elma">
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-180.png">
<title>Elasto Mania</title>
<style>
:root { color-scheme: dark; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #000; color: #fff;
  font: 16px/1.4 -apple-system, system-ui, sans-serif; padding: 16px; box-sizing: border-box; }
form { width: min(320px, 100%); display: grid; gap: 12px; text-align: center; }
img { width: 96px; height: 96px; border-radius: 22px; margin: 0 auto; image-rendering: pixelated; }
input, button { font: inherit; padding: 12px; border-radius: 10px; border: 1px solid #555; background: #111; color: #fff; }
button { background: #f5d200; color: #000; border: 0; font-weight: 600; }
.err { color: #ff8a80; min-height: 1.4em; margin: 0; }
</style></head><body><form method="post" action="/login">
<img src="/icon-180.png" alt="">
<h1 style="margin:0;font-size:22px">Sync your saves</h1>
<p style="margin:0;color:#aaa">Enter the family password to share players and progress across devices.</p>
<input type="text" name="username" value="family" autocomplete="username" hidden readonly>
<input type="password" name="password" placeholder="Password" autocomplete="current-password" autofocus required>
<button>Sign in</button><a href="/" style="color:#aaa">Skip, play without syncing</a><p class="err">${bad ? 'Wrong password.' : ''}</p>
</form></body></html>`);
}

// ---- family save file --------------------------------------------------
function saveTag() {
  try { return crypto.createHash('sha256').update(fs.readFileSync(SAVE)).digest('hex').slice(0, 16); }
  catch (e) { return 'none'; }
}
function getSave(res) {
  let buf;
  try { buf = fs.readFileSync(SAVE); } catch (e) {
    res.writeHead(404, { 'Cache-Control': 'no-store', 'X-Save-Tag': 'none' }); return res.end();
  }
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store',
    'X-Save-Tag': crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16) });
  res.end(buf);
}
function putSave(req, res, ip) {
  const chunks = []; let size = 0, tooBig = false;
  req.on('data', (c) => { size += c.length; if (size > MAX_SAVE) { tooBig = true; req.destroy(); } else chunks.push(c); });
  req.on('end', () => {
    if (tooBig) return;
    const body = Buffer.concat(chunks);
    if (body.length < 1000) { res.writeHead(400); return res.end('bad save'); }
    // Only replace the copy the device last saw; otherwise it must merge first.
    const current = saveTag(), expected = req.headers['if-match'] || '';
    if (expected !== current) {
      res.writeHead(412, { 'X-Save-Tag': current, 'Cache-Control': 'no-store' }); return res.end('changed');
    }
    fs.mkdirSync(BACKUPS, { recursive: true });
    if (current !== 'none') {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      try { fs.copyFileSync(SAVE, path.join(BACKUPS, 'state-' + stamp + '.dat')); } catch (e) {}
      const old = fs.readdirSync(BACKUPS).filter((f) => f.startsWith('state-')).sort();
      for (const f of old.slice(0, Math.max(0, old.length - KEEP_BACKUPS))) fs.unlinkSync(path.join(BACKUPS, f));
    }
    const tmp = SAVE + '.tmp';
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, SAVE);
    const tag = saveTag();
    console.log('save stored', body.length, 'bytes from', ip);
    res.writeHead(200, { 'X-Save-Tag': tag, 'Cache-Control': 'no-store' });
    res.end(tag);
  });
}

function serveFile(req, res, p) {
  let rel;
  try { rel = decodeURIComponent(p); } catch (e) { res.writeHead(400); return res.end(); }
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(400); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const ext = path.extname(file);
    const headers = {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'X-Robots-Tag': 'noindex',
      // Always revalidate (cheap 304s); the launcher's service worker does the offline caching.
      'Cache-Control': 'no-cache',
      'Last-Modified': st.mtime.toUTCString(),
    };
    const since = Date.parse(req.headers['if-modified-since'] || '');
    if (since && Math.floor(st.mtimeMs / 1000) * 1000 <= since) { delete headers['Content-Length']; res.writeHead(304, headers); return res.end(); }
    if (req.method === 'HEAD') { res.writeHead(200, headers); return res.end(); }
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
}

http.createServer((req, res) => {
  try { handle(req, res); } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(PORT, '127.0.0.1', () => console.log('elma on 127.0.0.1:' + PORT));

function handle(req, res) {
  // Path only; collapse repeated slashes ("//" must not crash the URL parser).
  const p = ('/' + (req.url || '/').split('?')[0]).replace(/\/{2,}/g, '/');
  const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress;
  if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (p === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('User-agent: *\nDisallow: /\n'); }
  if (p === '/login' && req.method === 'POST') {
    if (limited(ip)) { res.writeHead(429, { 'Content-Type': 'text/plain' }); return res.end('Too many tries. Wait 15 minutes.'); }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', () => {
      const given = Buffer.from(new URLSearchParams(body).get('password') || '');
      const want = Buffer.from(PASSWORD);
      const ok = given.length === want.length && crypto.timingSafeEqual(given, want);
      if (!ok) { attempts.get(ip).push(Date.now()); console.log('login failed from', ip); return loginPage(res, true); }
      console.log('login ok from', ip, (req.headers['user-agent'] || '').slice(0, 120));
      res.writeHead(303, { Location: '/', 'Set-Cookie': `${COOKIE}=${TOKEN}; Max-Age=${MAX_AGE}; Path=/; HttpOnly; Secure; SameSite=Lax` });
      res.end();
    });
    return;
  }
  if (p === '/api/save') {
    if (!authed(req)) { res.writeHead(401, { 'Cache-Control': 'no-store' }); return res.end(); }
    if (req.method === 'GET') return getSave(res);
    if (req.method === 'HEAD') { res.writeHead(200, { 'X-Save-Tag': saveTag(), 'Cache-Control': 'no-store' }); return res.end(); }
    if (req.method === 'PUT') return putSave(req, res, ip);
    res.writeHead(405); return res.end();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  if (p === '/login') {
    if (authed(req)) { res.writeHead(303, { Location: '/' }); return res.end(); }
    return loginPage(res, false);
  }
  serveFile(req, res, p);
}
