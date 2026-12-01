// Elasto Mania: the page side of the engine (display, sound, keyboard and
// touch pad, family save sync, game-file unpacking). Used by adapter.js; the
// arcade launcher kit (kit/kit.js) runs the screens around it.
import { RomError, sha1Hex } from './kit/kit.js';

let M = null;            // the engine instance (createElma)
let canvas = null, ctx2d = null, img = null;
let started = false;     // main() has set up the file system
let firstFrame = null;   // ctx.ready from the kit (ends its STARTING screen)
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- keyboard codes
// DirectInput scan codes the game uses, by KeyboardEvent.code.
const CODE = {Escape:1,Digit1:2,Digit2:3,Digit3:4,Digit4:5,Digit5:6,Digit6:7,Digit7:8,Digit8:9,Digit9:10,Digit0:11,
  Minus:12,Equal:13,Backspace:14,Tab:15,KeyQ:16,KeyW:17,KeyE:18,KeyR:19,KeyT:20,KeyY:21,KeyU:22,KeyI:23,KeyO:24,KeyP:25,
  BracketLeft:26,BracketRight:27,Enter:28,ControlLeft:29,KeyA:30,KeyS:31,KeyD:32,KeyF:33,KeyG:34,KeyH:35,KeyJ:36,KeyK:37,
  KeyL:38,Semicolon:39,Quote:40,Backquote:41,ShiftLeft:42,Backslash:43,KeyZ:44,KeyX:45,KeyC:46,KeyV:47,KeyB:48,KeyN:49,
  KeyM:50,Comma:51,Period:52,Slash:53,ShiftRight:54,NumpadMultiply:55,AltLeft:56,Space:57,CapsLock:58,F1:59,F2:60,F3:61,
  F4:62,F5:63,F6:64,F7:65,F8:66,F9:67,F10:68,NumLock:69,ScrollLock:70,Numpad7:71,Numpad8:72,Numpad9:73,NumpadSubtract:74,
  Numpad4:75,Numpad5:76,Numpad6:77,NumpadAdd:78,Numpad1:79,Numpad2:80,Numpad3:81,Numpad0:82,NumpadDecimal:83,F11:87,F12:88,
  NumpadEnter:156,ControlRight:157,NumpadDivide:181,AltRight:184,Home:199,ArrowUp:200,PageUp:201,ArrowLeft:203,
  ArrowRight:205,End:207,ArrowDown:208,PageDown:209,Insert:210,Delete:211};
// For keyboards that give e.key but no reliable e.code (iOS).
const KEYNAME = {Enter:28,Escape:1,ArrowUp:200,ArrowDown:208,ArrowLeft:203,ArrowRight:205,Backspace:14,Tab:15,
  ' ':57,Shift:42,Control:29,Alt:56,PageUp:201,PageDown:209,Delete:211,Home:199,End:207};
function dikForChar(ch) {
  if (/^[a-z]$/i.test(ch)) return CODE['Key' + ch.toUpperCase()];
  if (/^[0-9]$/.test(ch)) return CODE['Digit' + ch];
  return {' ':57,'.':52,'-':12,'=':13,',':51,'/':53}[ch] || 0;
}
const dikFor = (e) => CODE[e.code] || KEYNAME[e.key] || (e.key && e.key.length === 1 ? dikForChar(e.key) : 0);
const playing = () => document.body.classList.contains('playing');

// ---------------------------------------------------------------- display
// Riding view width that matches the screen's shape (height stays 480).
function wantedWidth() {
  // The canvas box itself (full screen while playing), so the picture fills it exactly.
  const r = canvas && canvas.getBoundingClientRect();
  const vv = window.visualViewport;
  const w = r && r.width > 0 ? r.width : (vv ? vv.width : innerWidth);
  const h = r && r.height > 0 ? r.height : (vv ? vv.height : innerHeight);
  return Math.max(640, Math.min(1120, Math.round(480 * w / h / 8) * 8));
}
// Notch / rounded-corner margins (CSS px) as reported by this iPhone.
let probe = null;
function safeInsets() {
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;top:0;left:0;padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px)';
    document.body.appendChild(probe);
  }
  const cs = getComputedStyle(probe);
  return [parseFloat(cs.paddingLeft) || 0, parseFloat(cs.paddingRight) || 0];
}
function sendWidth() {
  if (!started || !M._elma_setwidth) return;
  const w = wantedWidth();
  M._elma_setwidth(w);
  if (M._elma_setsafe) {
    const r = canvas.getBoundingClientRect(), [l, rr] = safeInsets();
    const k = r.width > 0 ? w / r.width : 1; // CSS px -> game px
    M._elma_setsafe(Math.round(l * k), Math.round(rr * k));
  }
}
addEventListener('resize', sendWidth);
addEventListener('orientationchange', () => setTimeout(sendWidth, 300));

// Sharp on every screen: the game picture (fw x 480) is first enlarged by a whole number with
// hard pixel edges to at least the screen's physical resolution, then the browser shrinks it
// smoothly to the exact size. Plain stretching by an odd factor makes pixels uneven (shimmer).
let fw = 640, fh = 480, scale = 1, src = null, sctx = null;
function pickScale() {
  const r = canvas.getBoundingClientRect();
  const phys = Math.max(r.height, 1) * (window.devicePixelRatio || 1);
  return Math.max(1, Math.min(4, Math.ceil(phys / 480 - 0.05)));
}
function present(ptr, w, h) {
  if (!src) { src = document.createElement('canvas'); sctx = src.getContext('2d', { alpha: false }); }
  if (!img || img.width !== w || img.height !== h) {
    src.width = w; src.height = h;
    img = sctx.createImageData(w, h);
  }
  const k = pickScale();
  if (canvas.width !== w * k || canvas.height !== h * k) { canvas.width = w * k; canvas.height = h * k; }
  fw = w; fh = h; scale = k;
  img.data.set(M.HEAPU8.subarray(ptr, ptr + w * h * 4));
  sctx.putImageData(img, 0, 0);
  ctx2d.imageSmoothingEnabled = false;
  ctx2d.drawImage(src, 0, 0, w * k, h * k);
  if (firstFrame) { const f = firstFrame; firstFrame = null; f(); }
}

// ---------------------------------------------------------------- audio
// iPhone treats Web Audio as "ambient" sound, which the silent switch mutes. Game sound should behave
// like media: declare a playback session (Safari 17+), and on older iOS keep a silent looping media
// element playing, which moves the page into the playback category too.
function playbackSession() {
  try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) {}
}
playbackSession();
let silentEl = null;
function silentLoop() {
  if (navigator.audioSession) return; // the session type is enough
  if (!silentEl) {
    // 0.5 s of 8 kHz 8-bit mono silence as a WAV file
    const n = 4000, b = new Uint8Array(44 + n), dv = new DataView(b.buffer);
    const str = (o, t) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
    str(0, 'RIFF'); dv.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true);
    dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); str(36, 'data'); dv.setUint32(40, n, true); b.fill(128, 44);
    silentEl = document.createElement('audio');
    silentEl.src = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
    silentEl.loop = true; silentEl.setAttribute('playsinline', ''); silentEl.setAttribute('x-webkit-airplay', 'deny');
  }
  if (silentEl.paused) silentEl.play().catch(() => {});
}

const RATE = 11025, RING = 1 << 16;
let actx = null, ring = new Float32Array(RING), rHead = 0, rTail = 0, played = 0, frac = 0;
function audioStart() {
  playbackSession();
  silentLoop();
  if (actx) { if (actx.state !== 'running') actx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  actx = new AC();
  const node = actx.createScriptProcessor(1024, 0, 1);
  node.onaudioprocess = (e) => {
    const out = e.outputBuffer.getChannelData(0);
    for (let i = 0; i < out.length; i++) {
      if (rHead !== rTail) { out[i] = ring[rHead]; rHead = (rHead + 1) & (RING - 1); } else out[i] = 0;
    }
    played += out.length;
  };
  node.connect(actx.destination);
  actx.resume();
}
function audioPush(ptr, n) {
  if (!actx) return;
  const src = M.HEAP16.subarray(ptr >> 1, (ptr >> 1) + n);
  const step = RATE / actx.sampleRate;
  let pos = frac; // linear resample 11025 Hz -> device rate
  while (pos < n - 1) {
    const i = pos | 0, f = pos - i;
    const v = (src[i] * (1 - f) + src[i + 1] * f) / 32768;
    const nt = (rTail + 1) & (RING - 1);
    if (nt === rHead) break;
    ring[rTail] = v; rTail = nt;
    pos += step;
  }
  frac = pos - (n - 1);
}

// ---------------------------------------------------------------- input
function key(dik, down) { if (started && dik) M._elma_key(dik, down ? 1 : 0); }
function installInput() {
  const kbd = $('kbd');
  window.addEventListener('keydown', (e) => {
    if (!playing() || e.target === kbd) return;
    const d = dikFor(e); audioStart();
    if (d) { key(d, true); e.preventDefault(); }
  });
  window.addEventListener('keyup', (e) => {
    if (!playing() || e.target === kbd) return;
    const d = dikFor(e); if (d) { key(d, false); e.preventDefault(); }
  });
  window.addEventListener('blur', () => { for (let i = 1; i < 256; i++) key(i, false); });

  // Touch pad: each finger presses the button under it and can slide between buttons.
  const fingers = new Map();
  const btnAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest ? el.closest('.b[data-k]') : null; };
  function setFinger(id, el) {
    const prev = fingers.get(id) || null;
    if (prev === el) return;
    if (prev) { prev.classList.remove('on'); if (![...fingers.entries()].some(([k, v]) => k !== id && v === prev)) key(+prev.dataset.k, false); }
    if (el) { el.classList.add('on'); key(+el.dataset.k, true); fingers.set(id, el); } else fingers.delete(id);
  }
  $('pad').addEventListener('pointerdown', (e) => {
    audioStart();
    // A palm resting on the screen edge reports a very large contact: not a finger press.
    if (e.pointerType === 'touch' && (e.width > 80 || e.height > 80)) { e.preventDefault(); return; }
    setFinger(e.pointerId, btnAt(e.clientX, e.clientY)); e.preventDefault();
  });
  window.addEventListener('pointermove', (e) => { if (fingers.has(e.pointerId)) setFinger(e.pointerId, btnAt(e.clientX, e.clientY)); });
  const lift = (e) => setFinger(e.pointerId, null);
  window.addEventListener('pointerup', lift); window.addEventListener('pointercancel', lift);
  // Safety nets: iPhone sometimes never sends the "finger lifted" pointer event, which leaves a key
  // held down (the game then seems to press keys by itself). When no finger is on the screen any more,
  // or the app loses focus, release every pad key.
  const releaseAll = () => { for (const id of [...fingers.keys()]) setFinger(id, null); };
  for (const t of ['touchend', 'touchcancel']) {
    document.addEventListener(t, (e) => { if (e.touches.length === 0) releaseAll(); }, { passive: true, capture: true });
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
  window.addEventListener('blur', releaseAll);

  if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) document.body.classList.add('touch');

  // While riding: no zooming (iOS ignores user-scalable=no). The launcher screens keep normal taps.
  const allowed = (e) => e.target === kbd || (e.target.closest && e.target.closest('#kbdbtn, #msg'));
  for (const t of ['touchstart', 'touchend', 'touchmove']) {
    document.addEventListener(t, (e) => { if (playing() && !allowed(e)) e.preventDefault(); }, { passive: false });
  }
  document.addEventListener('dblclick', (e) => { if (playing()) e.preventDefault(); }, { passive: false });
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => e.preventDefault());

  // Text entry (player names) through the phone keyboard; it goes straight into the game's character queue.
  const MK_ENTER = 400, MK_BACKSPACE = 408;
  const typeChar = (c) => { if (started) M._elma_char(c); };
  $('kbdbtn').addEventListener('click', (e) => { e.preventDefault(); kbd.value = ''; kbd.focus(); }); // iOS: keyboard only from a click
  kbd.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { typeChar(MK_ENTER); kbd.blur(); e.preventDefault(); }
    else if (e.key === 'Backspace') { typeChar(MK_BACKSPACE); e.preventDefault(); }
  });
  kbd.addEventListener('input', (e) => {
    for (const ch of e.data || '') if (/^[A-Za-z0-9 .\-]$/.test(ch)) typeChar(ch.charCodeAt(0));
    kbd.value = '';
  });

  // Mouse (the level editor) and taps on the picture (menus: pick a line; elsewhere: Enter).
  const toGame = (e) => {
    const r = canvas.getBoundingClientRect(), s = Math.min(r.width / fw, r.height / fh);
    return [(e.clientX - r.left - (r.width - fw * s) / 2) / s, (e.clientY - r.top - (r.height - fh * s) / 2) / s];
  };
  canvas.addEventListener('mousemove', (e) => {
    const [x, y] = toGame(e);
    mouse.x = Math.max(0, Math.min(fw - 1, Math.round(x))); mouse.y = Math.max(0, Math.min(479, Math.round(y)));
  });
  canvas.addEventListener('mousedown', (e) => { audioStart(); mouse.buttons |= e.button === 2 ? 2 : 1; });
  window.addEventListener('mouseup', (e) => { mouse.buttons &= e.button === 2 ? ~2 : ~1; });
  // In menus: drag up/down to move the selection (one line per STEP of finger travel; the
  // highlight follows the finger); a tap without dragging picks the line under the finger.
  const MK_UP = 401, MK_DOWN = 402, STEP = 36, TAP_SLOP = 12;
  const gest = new Map(); // pointerId -> { x0, y0, ylast, moved }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !started) return;
    audioStart();
    gest.set(e.pointerId, { x0: e.clientX, y0: e.clientY, ylast: e.clientY, moved: false });
  });
  canvas.addEventListener('pointermove', (e) => {
    const g = gest.get(e.pointerId);
    if (!g) return;
    if (Math.abs(e.clientY - g.y0) > TAP_SLOP || Math.abs(e.clientX - g.x0) > TAP_SLOP) g.moved = true;
    if (!g.moved || !(M._elma_inmenu && M._elma_inmenu())) return;
    while (e.clientY - g.ylast >= STEP) { M._elma_char(MK_DOWN); g.ylast += STEP; }
    while (g.ylast - e.clientY >= STEP) { M._elma_char(MK_UP); g.ylast -= STEP; }
  });
  const endGesture = (e, cancelled) => {
    const g = gest.get(e.pointerId);
    if (!g) return;
    gest.delete(e.pointerId);
    if (cancelled || g.moved) return;
    let [x, y] = toGame(e);
    if (fw > 640) x -= (fw - 640) / 2;
    M._elma_tap(Math.round(x), Math.round(y));
  };
  canvas.addEventListener('pointerup', (e) => endGesture(e, false));
  canvas.addEventListener('pointercancel', (e) => endGesture(e, true));
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
}
const mouse = { x: 0, y: 0, buttons: 0 };

// ---------------------------------------------------------------- saves
// Local: the kit keeps /elma in IndexedDB. Online (optional, signed-in devices):
// the family state.dat at /api/save; a newer server copy goes to /tmp/remote.dat
// and the game merges it (port/websave.cpp) at start and at every main menu.
let syncing = null, again = false;
function flush() {
  if (!M) return Promise.resolve();
  if (syncing) { again = true; return syncing; }
  syncing = new Promise((resolve) => {
    M.FS.syncfs(false, (err) => {
      if (err) console.warn('save failed', err && (err.name || ''), err && err.errno);
      syncing = null; resolve();
      if (err) again = true; // e.g. a temp file vanished mid-sync: try again
      if (again) { again = false; setTimeout(flush, err ? 500 : 0); }
    });
  });
  return syncing;
}
let ONLINE = false, saveTag = null, lastSent = null, uploading = false, uploadAgain = false;
const sameBytes = (a, b) => { if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
export async function fetchRemote() {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch('/api/save', { cache: 'no-store', credentials: 'same-origin', signal: ctl.signal });
    if (!r.headers.get('X-Save-Tag')) { ONLINE = false; return null; } // not signed in
    ONLINE = true;
    if (r.status === 404) { saveTag = 'none'; return null; }
    if (!r.ok) return null;
    saveTag = r.headers.get('X-Save-Tag');
    return new Uint8Array(await r.arrayBuffer());
  } catch (e) { return null; } finally { clearTimeout(t); }
}
async function upload() {
  if (!ONLINE || !M) return;
  if (uploading) { uploadAgain = true; return; }
  uploading = true;
  try {
    let data; try { data = M.FS.readFile('/elma/state.dat'); } catch (e) { return; }
    if (sameBytes(data, lastSent)) return;
    if (saveTag === null) { const b = await fetchRemote(); if (b) M.FS.writeFile('/tmp/remote.dat', b); }
    if (saveTag === null) return;
    const r = await fetch('/api/save', { method: 'PUT', body: data, credentials: 'same-origin',
      headers: { 'If-Match': saveTag, 'Content-Type': 'application/octet-stream' } });
    if (r.ok) { saveTag = r.headers.get('X-Save-Tag'); lastSent = data; notice('SAVED'); }
    else if (r.status === 412) { const b = await fetchRemote(); if (b) M.FS.writeFile('/tmp/remote.dat', b); notice('SYNCING…'); }
    else if (r.status === 401) { ONLINE = false; notice('SIGN IN AGAIN TO SAVE ONLINE'); }
  } catch (e) { /* offline: retried on the next save */ }
  finally { uploading = false; if (uploadAgain) { uploadAgain = false; upload(); } }
}
addEventListener('online', () => upload());
let noticeTimer = 0;
function notice(t) {
  const el = $('saved'); if (!el) return;
  el.textContent = t; el.classList.add('show');
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => el.classList.remove('show'), 1600);
}

// ---------------------------------------------------------------- pause in the background
// The game clock skips time spent in the background, so a level is paused, not run on.
let hiddenAt = document.hidden ? performance.now() : null, pausedFor = 0, visibleWaiters = [];
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = performance.now(); if (started) { flush(); upload(); } }
  else {
    if (hiddenAt !== null) pausedFor += performance.now() - hiddenAt;
    hiddenAt = null;
    const w = visibleWaiters; visibleWaiters = []; w.forEach((f) => f());
    playbackSession();
    if (silentEl && silentEl.paused && playing()) silentEl.play().catch(() => {});
    if (actx && actx.state !== 'running') actx.resume();
  }
});
window.addEventListener('pagehide', () => { if (started) { flush(); upload(); } });

// ---------------------------------------------------------------- hooks for the engine (EM_JS calls these)
export function hooks() {
  return {
    elmaNow: () => performance.now() - pausedFor - (hiddenAt !== null ? performance.now() - hiddenAt : 0),
    elmaWhenVisible: (f) => { if (!document.hidden) f(); else visibleWaiters.push(f); },
    elmaPresent: present,
    async elmaFsInit() {
      // The kit has already mounted /elma (IndexedDB) and loaded it.
      for (const d of ['/elma/Rec', '/elma/Lev', '/elma/Lgr']) { try { M.FS.mkdir(d); } catch (e) {} }
      const remote = await fetchRemote();
      if (remote) M.FS.writeFile('/tmp/remote.dat', remote);
      M.FS.chdir('/elma');
      started = true;
      sendWidth();
    },
    elmaFsDirty(path) {
      clearTimeout(hooks.t);
      hooks.t = setTimeout(() => { flush(); if (/state\.dat$/i.test(path)) upload(); }, 250);
    },
    elmaAudioTime: () => (actx && actx.state === 'running' ? played / actx.sampleRate : -1),
    elmaAudioPush: audioPush,
    elmaMouse: mouse,
    elmaMessage(t) { $('msgtext').textContent = t; $('msg').classList.add('show'); },
    async elmaExit() {
      await flush(); await upload();
      location.href = './';
    },
  };
}

export function attach(engine, cnv) {
  M = engine; canvas = cnv;
  ctx2d = canvas.getContext('2d', { alpha: false });
  installInput();
  $('msgok').addEventListener('click', () => location.reload());
}

// Inside the PRESS START tap: sound must start here on iOS.
export function start(ctx) {
  firstFrame = ctx.ready;
  setTimeout(sendWidth, 50); setTimeout(sendWidth, 600);
  audioStart();
  try { M.callMain([]); } catch (e) { if (e !== 'unwind') throw e; }
}
export const audioContext = () => actx;

// ---------------------------------------------------------------- the cartridge: .elma / .zip of the game folder
async function inflateRaw(bytes) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')));
  return new Uint8Array(await out.arrayBuffer());
}
function readZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new RomError('NOT A GAME FILE\nCHOOSE YOUR .ELMA FILE OR A ZIP OF THE ELASTO MANIA FOLDER.');
  const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
  const files = [];
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new RomError('THIS FILE IS DAMAGED');
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    files.push({ name, get: async () => {
      const raw = u8.subarray(start, start + csize);
      if (method === 0) return raw.slice();
      if (method === 8) return inflateRaw(raw);
      throw new RomError('UNSUPPORTED COMPRESSION IN ' + name.toUpperCase());
    } });
  }
  return files;
}
// Elma.res header: the registered 1.11 build uses a different key from the shareware one.
function resKind(b) {
  if (b.length < 3608) return 'bad';
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = dv.getInt32(0, true);
  if (count <= 0 || count > 150) return 'bad';
  const tryKey = (bkey) => {
    const t = b.slice(4, 4 + 150 * 24);
    let a = 23, bb = bkey; const c = 3391;
    const s16 = (x) => ((x & 0xffff) ^ 0x8000) - 0x8000;
    for (let i = 0; i < t.length; i++) { t[i] ^= a & 0xff; a = s16(a % c); bb = s16(bb + a * c); a = s16(31 * bb + c); }
    return /^[A-Z0-9_]{1,8}\.[A-Z0-9]{1,3}$/i.test(new TextDecoder('latin1').decode(t.subarray(0, 16)).split('\0')[0]);
  };
  if (tryKey(9982)) return 'registered';
  if (tryKey(9882)) return 'shareware';
  return 'bad';
}
async function inspect(u8) {
  const entries = readZip(u8);
  const res = entries.find((e) => /(^|\/)elma\.res$/i.test(e.name));
  if (!res) throw new RomError('NO GAME DATA INSIDE\nTHE FILE HAS NO ELMA.RES. CHOOSE YOUR .ELMA FILE OR A ZIP OF THE WHOLE GAME FOLDER.');
  const resBytes = await res.get();
  const kind = resKind(resBytes);
  if (kind === 'shareware') throw new RomError('SHAREWARE VERSION\nTHIS IS THE FREE SHAREWARE ELASTO MANIA. THIS ENGINE NEEDS THE FULL (REGISTERED) VERSION 1.11.');
  if (kind !== 'registered') throw new RomError('UNSUPPORTED VERSION\nTHAT ELMA.RES IS NOT FROM ELASTO MANIA 1.11.');
  if (!entries.some((e) => /(^|\/)default\.lgr$/i.test(e.name))) throw new RomError('GRAPHICS MISSING\nDEFAULT.LGR IS NOT IN THE FILE. IT IS IN THE LGR FOLDER OF THE GAME.');
  return { entries, res, resBytes };
}

// Kit hook: check the picked file (it is kept on this device as /elma/cartridge.elma).
export async function readCartridge(file) {
  if (file.size > 200 * 1024 * 1024) throw new RomError('WRONG FILE\nTHAT FILE IS FAR TOO BIG FOR ELASTO MANIA.');
  const u8 = new Uint8Array(await file.arrayBuffer());
  if (!(u8[0] === 0x50 && u8[1] === 0x4b)) throw new RomError('NOT A GAME FILE\nCHOOSE YOUR .ELMA FILE OR A ZIP OF THE ELASTO MANIA FOLDER.');
  await inspect(u8);
  return { bytes: u8, sha1: await sha1Hex(u8), info: { label: 'VERSION 1.11' }, format: 'elma' };
}

// Kit hook (prepare): unpack the cartridge into /elma: Elma.res, Lgr/, Lev/, Rec/.
export async function unpack(engine, ctx) {
  const FS = engine.FS;
  const u8 = new Uint8Array(FS.readFile('/elma/cartridge.elma'));
  const { entries, res, resBytes } = await inspect(u8);
  const base = res.name.slice(0, res.name.length - 'elma.res'.length).toLowerCase();
  const mk = (p) => { try { FS.mkdir(p); } catch (e) {} };
  ['/elma/Lgr', '/elma/Lev', '/elma/Rec'].forEach(mk);
  for (const stale of ['/elma/Elma.res', '/elma/elma.res']) { try { FS.unlink(stale); } catch (e) {} }
  FS.writeFile('/elma/Elma.res', resBytes);
  const todo = entries.filter((e) => /\.(lgr|lev)$/i.test(e.name) || (/\.rec$/i.test(e.name) && e.name.toLowerCase().startsWith(base)));
  let n = 0, lev = 0;
  for (const e of todo) {
    const file = e.name.split('/').pop();
    const dir = /\.lgr$/i.test(file) ? 'Lgr' : /\.lev$/i.test(file) ? 'Lev' : 'Rec';
    FS.writeFile('/elma/' + dir + '/' + file, await e.get());
    if (dir === 'Lev') lev++;
    if (++n % 25 === 0) { ctx.progress(n / todo.length, n + ' / ' + todo.length); await new Promise((r) => setTimeout(r, 0)); }
  }
  ctx.progress(1, lev + ' LEVELS');
}
