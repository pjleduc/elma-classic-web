// Arcade launcher kit: boot checks, ROM import, persistence, input, audio, start.
// Generalised from the GoldenEye launcher (goldeneye-web/web/app.js). Engine specifics live in a
// small per-game ADAPTER object; everything else is shared.
//
//   import { launch } from './kit/kit.js';
//   launch({ config, adapter, attract });
//
// Flow: boot -> fatal | unavailable | cartridge -> converting -> ready -> playing
//
// ADAPTER (see CLAUDE.md for the long version):
//   createModule(canvas, io) -> Promise<Module>   io = { print, printErr, onAbort, onExit, setStatus }
//   romTargetPath: string | (romInfo) => string   where the normalised .z64 is written in the FS
//   persistDirs: ['/data', ...]                    IDBFS mount points (disjoint, absolute)
//   isReady(FS) -> boolean | Promise<boolean>      true when the game can start (ROM / assets present)
//   start(M, ctx)                                  runs inside the START tap (usually M.callMain([]))
//   optional: available(), prepare(M, ctx), steps[], audioContext(M), beforeSync(M), onSynced(M)
//   optional: readRom(file) -> { bytes, sha1, info, format } (games whose cartridge is not an N64 ROM; throw RomError)
//   optional: syncsOnExit (engine syncs itself on exit: the kit never syncs an exited instance),
//             waitsForFirstFrame (start() gets ctx.ready(); the launcher shows a STARTING screen until it is called),
//             prepare() may resolve { reload: true } (engine exited by design: the kit reloads, no further sync)
//             and may reject with err.reloadOnRetry = true (TRY AGAIN reloads the page instead of retrying in place)
'use strict';

// ----------------------------------------------------------------------------- small helpers
import { installTouchpad } from './touchpad.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (n) => n.toLocaleString('en-US');
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const clean = (e) => String((e && e.message) || e);

export const MAGIC = { z64: 0x80371240, v64: 0x37804012, n64: 0x40123780 };

// ----------------------------------------------------------------------------- default copy
export const DEFAULT_COPY = {
  bootHeadline: 'SYSTEM CHECK',
  bootStatus: 'WARMING UP THE CABINET...',
  fatalHeadline: 'SYSTEM FAILURE',
  reload: 'RELOAD',
  unavailableHeadline: 'PORT IN PROGRESS',
  unavailableSub: 'THE {TITLE} ENGINE IS STILL BEING BUILT FOR THE WEB.\nCHECK BACK SOON.',
  unavailableBack: 'BACK TO ARCADE',
  cartridgeHeadline: 'INSERT CARTRIDGE',
  cartridgeSub: 'CHOOSE YOUR OWN {TITLE} ROM FILE.\nIT IS PREPARED ON THIS DEVICE. NOTHING IS UPLOADED.',
  cartridgePick: 'CHOOSE ROM FILE',
  cartridgeFine: '.Z64 / .V64 / .N64 · {ROMNOTE}',
  convertingHeadline: 'NOW LOADING',
  convertingUpdate: 'UPDATING GAME DATA',
  convertingNote: '',
  convertingFailed: 'LOADING FAILED',
  retry: 'TRY AGAIN',
  accepted: 'CARTRIDGE ACCEPTED',
  readyInfo: '{TITLE} · {ROMLABEL}',
  start: 'PRESS START',
  starting: 'STARTING...',
  reset: 'RESET DATA',
  resetHeadline: 'ERASE EVERYTHING?',
  resetSub: 'THIS DELETES THE STORED CARTRIDGE, THE GAME DATA AND YOUR SAVE FILES FROM THIS DEVICE. IT CANNOT BE UNDONE.',
  resetCancel: 'CANCEL',
  resetConfirm: 'ERASE',
  erasing: 'ERASING...',
  footNote: 'YOUR ROM NEVER LEAVES THIS DEVICE',
  back: 'ARCADE',
  soundHint: 'TAP FOR SOUND',
  padReady: 'CONTROLLER READY',
  padToast: 'TOUCH THE SCREEN (OR PRESS ENTER) TO OPEN THE FILE PICKER',
};

// ----------------------------------------------------------------------------- ROM handling
export class RomError extends Error {}

/** Detects the byte order of a ROM image and converts it IN PLACE to big-endian (.z64). */
export function normaliseRom(u8) {
  if (u8.length < 4) return null;
  const sig = ((u8[0] << 24) | (u8[1] << 16) | (u8[2] << 8) | u8[3]) >>> 0;
  if (sig === MAGIC.z64) return 'z64';
  if (sig === MAGIC.v64) { // 16-bit byteswapped
    for (let i = 0; i + 1 < u8.length; i += 2) { const t = u8[i]; u8[i] = u8[i + 1]; u8[i + 1] = t; }
    return 'v64';
  }
  if (sig === MAGIC.n64) { // 32-bit little-endian words
    for (let i = 0; i + 3 < u8.length; i += 4) {
      let t = u8[i]; u8[i] = u8[i + 3]; u8[i + 3] = t;
      t = u8[i + 1]; u8[i + 1] = u8[i + 2]; u8[i + 2] = t;
    }
    return 'n64';
  }
  return null;
}

export async function sha1Hex(u8) {
  return hex(await crypto.subtle.digest('SHA-1', u8));
}

/**
 * Reads a picked File, normalises its byte order, and checks it against romCfg.accepted
 * ([{ sha1, label }], hash of the big-endian image). Returns { bytes, sha1, info, format }.
 */
export async function readRom(file, romCfg, title = 'THIS GAME') {
  const label = romCfg.label || title;
  const sizes = romCfg.sizes && romCfg.sizes.length ? romCfg.sizes : null;
  if (file.size > 160 * 1024 * 1024) throw new RomError(`WRONG FILE\nTHIS FILE IS ${fmt(file.size)} BYTES. A NINTENDO 64 ROM IS NEVER THAT BIG.`);
  if (sizes && !sizes.includes(file.size)) {
    const want = sizes.map((s) => `${fmt(s)} BYTES (${Math.round(s / 1048576)} MB)`).join(' OR ');
    throw new RomError(
      `WRONG FILE SIZE\nTHIS FILE IS ${fmt(file.size)} BYTES. A ${label.toUpperCase()} ROM IS ${want}.\nPICK THE ROM FILE ITSELF (.Z64 / .V64 / .N64), NOT AN ARCHIVE.`
    );
  }
  const u8 = new Uint8Array(await file.arrayBuffer());
  if (u8[0] === 0x50 && u8[1] === 0x4b) throw new RomError('THAT LOOKS LIKE A ZIP ARCHIVE\nEXTRACT IT FIRST, THEN PICK THE .Z64 / .V64 / .N64 FILE INSIDE.');
  const format = normaliseRom(u8);
  if (!format) throw new RomError('NOT A NINTENDO 64 ROM\nTHE FILE HEADER DOES NOT MATCH .Z64, .V64 OR .N64 FORMAT.');
  const sha1 = await sha1Hex(u8);
  const info = (romCfg.accepted || []).find((a) => a.sha1.toLowerCase() === sha1);
  // known dumps the port cannot use get their own message (romCfg.rejected: [{ sha1, label, message }])
  const known = !info && (romCfg.rejected || []).find((r) => r.sha1.toLowerCase() === sha1);
  if (known) throw new RomError(known.message || `THE ${known.label} DUMP IS NOT SUPPORTED\n${romCfg.hint || ''}`);
  if (!info) {
    throw new RomError(
      `UNSUPPORTED VERSION\n${romCfg.hint || 'ONLY THE RELEASES THIS PORT SUPPORTS WILL WORK. OTHER REGIONS AND MODIFIED ROMS ARE REJECTED.'}\nYOUR FILE SHA-1: ${sha1.slice(0, 12)}...`
    );
  }
  return { bytes: u8, sha1, info, format };
}

// ----------------------------------------------------------------------------- engine script helper (for adapters)
/** Loads a classic <script src> once; resolves when it has run. */
export function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = $$('script').find((s) => s.getAttribute('data-kit-src') === src);
    if (existing) { resolve(); return; }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.setAttribute('data-kit-src', src);
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('could not load ' + src));
    document.head.append(s);
  });
}

/** Reads ./engine/engine.json (no-store). Returns the parsed object, or null when absent/invalid. */
export async function readEngineManifest(base = './engine/') {
  try {
    const r = await fetch(base + 'engine.json', { cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    return j && typeof j === 'object' ? j : null;
  } catch { return null; }
}

// ----------------------------------------------------------------------------- AudioContext tracking
// Engines create their own contexts (SDL, OpenAL...). Wrap the constructor once so the kit can resume
// whichever ones exist inside user gestures, whatever the engine calls them.
const audioContexts = new Set();
(function trackAudio() {
  const Native = window.AudioContext || window.webkitAudioContext;
  if (!Native || Native.__arcadeTracked) return;
  class Tracked extends Native {
    constructor(...a) { super(...a); audioContexts.add(this); }
  }
  Tracked.__arcadeTracked = true;
  window.AudioContext = Tracked;
  if (window.webkitAudioContext) window.webkitAudioContext = Tracked;
})();

// ----------------------------------------------------------------------------- the launcher
export function launch({ config, adapter, attract = null }) {
  return run(config, adapter, attract).catch((e) => {
    console.error('launcher crashed', e);
    try {
      const ul = $('#fatal-list');
      if (ul) {
        const li = document.createElement('li');
        const b = document.createElement('b');
        b.textContent = 'STARTUP FAILED';
        li.append(b, document.createTextNode(clean(e)));
        ul.replaceChildren(li);
        for (const s of $$('.screen')) s.hidden = s.dataset.screen !== 'fatal';
        document.body.dataset.screen = 'fatal';
      }
    } catch { /* nothing more to do */ }
  });
}

async function run(config, adapter, attractFn) {
  const copy = { ...DEFAULT_COPY, ...(config.copy || {}) };
  const rom = config.rom || { accepted: [] };
  const persistDirs = adapter.persistDirs && adapter.persistDirs.length ? adapter.persistDirs : ['/data'];
  const META = persistDirs[0].replace(/\/$/, '') + '/.arcade.json';
  const SAVE_MS = config.saveIntervalMs || 5000;
  const SETUP_VERSION = config.setupVersion || 1;
  const hubUrl = config.hubUrl || '/';
  const q = new URLSearchParams(location.search);

  const state = { screen: 'boot', M: null, playing: false, converting: false, navLockUntil: 0, retry: null, logs: [], romInfo: null };
  const canvas = $('#canvas');
  const fill = (s) => String(s)
    .replaceAll('{TITLE}', config.title)
    .replaceAll('{ROMNOTE}', rom.note || (rom.accepted && rom.accepted.length ? 'SUPPORTED VERSIONS ONLY' : ''))
    .replaceAll('{ROMLABEL}', (state.romInfo && state.romInfo.label) || 'CARTRIDGE OK');
  const log = (s) => { state.logs.push(s); if (state.logs.length > 300) state.logs.shift(); };

  // ------------------------------------------------------------------- DOM
  buildDom();
  function buildDom() {
    const stage = $('#stage');
    stage.innerHTML = `
    <section class="screen" data-screen="boot">
      <p class="headline" data-copy="bootHeadline"></p>
      <div class="blocks" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
      <p class="sub" id="boot-status" data-copy="bootStatus"></p>
    </section>
    <section class="screen" data-screen="fatal" hidden>
      <p class="headline red" data-copy="fatalHeadline"></p>
      <ul class="problems" id="fatal-list"></ul>
      <p class="sub" id="fatal-hint"></p>
      <div class="actions"><button class="btn" id="btn-reload" data-default data-copy="reload"></button></div>
    </section>
    <section class="screen" data-screen="unavailable" hidden>
      <p class="headline" data-copy="unavailableHeadline"></p>
      <p class="sub" data-copy="unavailableSub"></p>
      <ul class="chips" id="port-chips" aria-label="Port progress"></ul>
      <div class="actions"><button class="btn" id="btn-hub" data-default data-back data-copy="unavailableBack"></button></div>
    </section>
    <section class="screen" data-screen="cartridge" hidden>
      <p class="headline" data-copy="cartridgeHeadline"></p>
      <p class="sub" data-copy="cartridgeSub"></p>
      <div class="actions"><button class="btn" id="btn-pick" data-default data-copy="cartridgePick"></button></div>
      <p class="error" id="rom-error" role="alert" hidden></p>
      <p class="fine" data-copy="cartridgeFine"></p>
      <input type="file" id="rom-input" tabindex="-1" aria-label="ROM file">  <!-- no accept filter: iOS greys out extensions it has no type for (.z64) -->
    </section>
    <section class="screen" data-screen="converting" hidden>
      <p class="headline" id="conv-title" data-copy="convertingHeadline"></p>
      <ol class="steps" id="steps"></ol>
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="bar"><i id="bar-fill"></i></div>
      <p class="log" id="conv-log">&nbsp;</p>
      <p class="fine" id="conv-note" data-copy="convertingNote"></p>
      <div class="conv-fail" id="conv-fail" hidden>
        <p class="error" id="conv-error" role="alert"></p>
        <div class="actions"><button class="btn" id="btn-conv-retry" data-default data-back data-copy="retry"></button></div>
      </div>
    </section>
    <section class="screen" data-screen="ready" hidden>
      <button class="start" id="btn-start" data-default data-copy="start"></button>
      <p class="sub" id="ready-info"></p>
      <div class="actions small"><button class="btn ghost" id="btn-touch" hidden></button><button class="btn ghost" id="btn-reset" data-copy="reset"></button></div>
    </section>`;
    const foot = $('#foot');
    if (foot) {
      foot.innerHTML = `<a class="back-chip" id="back-chip" href="${hubUrl}">‹ <span data-copy="back"></span></a>
        <span id="pad-badge" hidden data-copy="padReady"></span>
        <span class="foot-note" data-copy="footNote"></span>`;
    }
    document.body.insertAdjacentHTML('beforeend', `
    <div id="modal" class="modal kit-overlay" hidden role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="modal-box">
        <p class="headline red" id="modal-title" data-copy="resetHeadline"></p>
        <p class="sub" data-copy="resetSub"></p>
        <div class="actions">
          <button class="btn" id="btn-reset-no" data-default data-back data-copy="resetCancel"></button>
          <button class="btn danger" id="btn-reset-yes" data-copy="resetConfirm"></button>
        </div>
      </div>
    </div>
    <div id="toast" class="toast" hidden role="status"></div>
    <div id="sound-hint" class="sound-hint" hidden data-copy="soundHint"></div>`);
    for (const el of $$('[data-copy]')) el.textContent = fill(copy[el.dataset.copy] ?? '');
    // converting steps: verify + adapter steps + save
    const steps = [{ id: 'verify', label: 'VERIFY CARTRIDGE' }, ...(adapter.steps || []), { id: 'save', label: 'SAVE TO THIS DEVICE' }];
    const ol = $('#steps');
    for (const s of steps) {
      const li = document.createElement('li');
      li.dataset.step = s.id;
      li.innerHTML = '<b></b><span></span><em></em>';
      $('span', li).textContent = s.label;
      ol.append(li);
    }
    state.steps = steps;
    // port-in-progress chips
    const chips = $('#port-chips');
    for (const label of config.portStages || ['ENGINE', 'ROM CHECK', 'ASSETS', 'PLAY']) {
      const li = document.createElement('li');
      li.textContent = label;
      chips.append(li);
    }
    const first = chips.firstElementChild; if (first) first.className = 'now';
    document.title = config.title;
  }

  // ------------------------------------------------------------------- screens + focus
  const activeScope = () => { const m = $('#modal'); return !m.hidden ? m : $(`.screen[data-screen="${state.screen}"]`); };
  const focusables = () => $$('button:not([disabled])', activeScope()).filter((b) => b.getClientRects().length > 0);
  function focusDefault() {
    const scope = activeScope();
    const el = $('[data-default]', scope) || focusables()[0];
    if (el && el.getClientRects().length) el.focus({ preventScroll: true });
  }
  function show(name) {
    state.screen = name;
    state.navLockUntil = performance.now() + 350;
    for (const s of $$('.screen')) s.hidden = s.dataset.screen !== name;
    document.body.dataset.screen = name;
    focusDefault();
  }
  function moveFocus(dir) {
    const list = focusables();
    if (!list.length) return;
    const i = list.indexOf(document.activeElement);
    list[(i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length)].focus({ preventScroll: true });
  }
  function confirmFocused() {
    const el = document.activeElement;
    const btn = el && el.matches && el.matches('button') && activeScope().contains(el) ? el : $('[data-default]', activeScope());
    if (btn) btn.click();
  }
  function goBack() {
    const b = $('[data-back]', activeScope());
    if (b && b.getClientRects().length) b.click();
  }
  let toastTimer = 0;
  function toast(msg, ms = 3200) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // keyboard
  document.addEventListener('keydown', (e) => {
    if (state.playing || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowRight') { e.preventDefault(); moveFocus(1); }
    else if (k === 'ArrowUp' || k === 'ArrowLeft') { e.preventDefault(); moveFocus(-1); }
    else if (k === 'Escape' || k === 'Backspace') { e.preventDefault(); goBack(); }
    else if ((k === 'Enter' || k === ' ') && !(document.activeElement instanceof HTMLButtonElement)) { e.preventDefault(); confirmFocused(); }
  });

  // gamepad (standard mapping): A / Start = confirm, B = back, d-pad or left stick = move
  const pad = { prev: { confirm: false, back: false, prevb: false, nextb: false }, repeatAt: 0, seen: false };
  const setPadSeen = (v) => { pad.seen = v; $('#pad-badge').hidden = !v; document.body.classList.toggle('has-pad', v); };
  function pollPad(now) {
    requestAnimationFrame(pollPad);
    if (state.playing || !navigator.getGamepads) return;
    let pads;
    try { pads = (navigator.getRealGamepads || navigator.getGamepads).call(navigator) || []; } catch { return; }
    const cur = { confirm: false, back: false, prevb: false, nextb: false };
    let any = false;
    for (const p of pads) {
      if (!p || !p.connected) continue;
      any = true;
      const b = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      cur.confirm = cur.confirm || b(0) || b(9);
      cur.back = cur.back || b(1);
      cur.prevb = cur.prevb || b(12) || b(14) || ay < -0.6 || ax < -0.6;
      cur.nextb = cur.nextb || b(13) || b(15) || ay > 0.6 || ax > 0.6;
    }
    if (any !== pad.seen) setPadSeen(any);
    const edge = (k) => cur[k] && !pad.prev[k];
    if (now >= state.navLockUntil) {
      if (edge('confirm')) confirmFocused();
      else if (edge('back')) goBack();
      if (edge('prevb')) { moveFocus(-1); pad.repeatAt = now + 380; }
      else if (edge('nextb')) { moveFocus(1); pad.repeatAt = now + 380; }
      else if ((cur.prevb || cur.nextb) && now >= pad.repeatAt) { moveFocus(cur.prevb ? -1 : 1); pad.repeatAt = now + 140; }
    }
    pad.prev = cur;
  }
  requestAnimationFrame(pollPad);
  window.addEventListener('gamepadconnected', () => setPadSeen(true));

  // ------------------------------------------------------------------- feature checks
  function checkSupport() {
    const problems = [];
    if (!window.isSecureContext) problems.push(['NOT A SECURE PAGE', 'This page has to be opened over HTTPS.']);
    if (config.requireIsolation !== false) {
      if (!window.crossOriginIsolated) problems.push(['NOT CROSS-ORIGIN ISOLATED', 'The game needs shared memory, which the browser disabled for this page.']);
      else if (typeof SharedArrayBuffer === 'undefined') problems.push(['NO SHARED MEMORY', 'This browser has no SharedArrayBuffer.']);
    }
    if (typeof WebAssembly === 'undefined') problems.push(['NO WEBASSEMBLY', 'This browser cannot run WebAssembly.']);
    if (!window.indexedDB) problems.push(['NO LOCAL STORAGE', 'IndexedDB is unavailable (private browsing?). Saves cannot be kept.']);
    if (config.requireWebGL !== false) try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (!gl) problems.push(['NO WEBGL2', 'This browser or device does not offer WebGL 2.']);
      else { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
    } catch { problems.push(['NO WEBGL2', 'This browser or device does not offer WebGL 2.']); }
    return problems;
  }
  function fatal(problems, hint) {
    const ul = $('#fatal-list');
    ul.textContent = '';
    for (const [t, d] of problems) {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = t;
      li.append(b, document.createTextNode(d));
      ul.append(li);
    }
    $('#fatal-hint').textContent = hint || '';
    show('fatal');
  }

  // ------------------------------------------------------------------- filesystem (IDBFS)
  const FS = () => state.M.FS;
  const syncfs = (populate) => new Promise((res, rej) => FS().syncfs(populate, (e) => (e ? rej(e) : res())));
  function fileSize(path) {
    try { const st = FS().stat(path); return FS().isFile(st.mode) ? st.size : -1; } catch { return -1; }
  }
  function ensureDir(path) {
    let cur = '';
    for (const p of path.split('/').filter(Boolean)) {
      cur += '/' + p;
      try { FS().mkdir(cur); } catch { /* exists */ }
    }
  }
  function wipeDir(dir) {
    for (const name of FS().readdir(dir)) {
      if (name === '.' || name === '..') continue;
      const p = dir + '/' + name;
      let st;
      try { st = FS().stat(p); } catch { continue; }
      if (FS().isDir(st.mode)) {
        try { wipeDir(p); FS().rmdir(p); } catch { /* a nested mount point stays */ }
      } else FS().unlink(p);
    }
  }
  const romPathFor = (info) => (typeof adapter.romTargetPath === 'function' ? adapter.romTargetPath(info) : adapter.romTargetPath);
  function readMeta() {
    try { return JSON.parse(FS().readFile(META, { encoding: 'utf8' })); } catch { return null; }
  }
  function writeMeta(info, sha1) {
    FS().writeFile(META, JSON.stringify({ v: SETUP_VERSION, sha1, info, at: Date.now() }));
  }
  function storedRom() {
    const meta = readMeta();
    if (!meta) return null;
    const path = romPathFor(meta.info);
    return fileSize(path) > 0 ? { meta, path } : null;
  }

  // persistence while playing: every SAVE_MS (never overlapping) + when hidden/closing
  let syncing = false, syncAgain = false;
  function persist() {
    // Never sync an exited / aborted instance: IDBFS would delete entries a newer instance wrote.
    if (!state.M || state.exited) return;
    if (syncing) { syncAgain = true; return; }
    syncing = true;
    try {
      if (adapter.beforeSync) adapter.beforeSync(state.M);
      FS().syncfs(false, (err) => {
        syncing = false;
        if (err) console.warn('syncfs failed', err);
        else if (adapter.onSynced) { try { adapter.onSynced(state.M); } catch { /* ignore */ } }
        if (syncAgain) { syncAgain = false; persist(); }
      });
    } catch (e) { syncing = false; console.warn('syncfs threw', e); }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && state.playing) persist(); });
  window.addEventListener('pagehide', () => { if (state.playing) persist(); });

  // ------------------------------------------------------------------- converting UI
  const stepState = {};
  let stepFrac = 0;
  function resetSteps() {
    for (const s of state.steps) stepState[s.id] = null;
    stepFrac = 0;
    for (const li of $$('#steps li')) { li.className = ''; $('em', li).textContent = ''; }
    $('#conv-log').textContent = ' ';
    $('#conv-fail').hidden = true;
    $('#conv-note').hidden = !copy.convertingNote;
    updateBar();
  }
  function setStep(id, st, note) {
    stepState[id] = st;
    const li = $(`#steps li[data-step="${id}"]`);
    if (li) { li.className = st || ''; if (note !== undefined) $('em', li).textContent = note; }
    updateBar();
  }
  function updateBar() {
    const n = state.steps.length;
    let p = 0;
    for (const s of state.steps) {
      if (stepState[s.id] === 'done') p += 1;
      else if (stepState[s.id] === 'active') p += 0.1 + 0.9 * stepFrac;
    }
    p = Math.round(Math.min(100, (p / n) * 100));
    $('#bar-fill').style.width = p + '%';
    $('#bar').setAttribute('aria-valuenow', String(p));
  }
  const stepCtx = (info) => ({
    romInfo: info,
    step: (id, st, note) => { if (st === 'active') stepFrac = 0; setStep(id, st, note); },
    progress: (frac, note) => { stepFrac = Math.max(0, Math.min(1, frac)); const a = Object.keys(stepState).find((k) => stepState[k] === 'active'); if (a && note !== undefined) $(`#steps li[data-step="${a}"] em`).textContent = note; updateBar(); },
    log: (text) => { $('#conv-log').textContent = text; log('[prep] ' + text); },
    persist: () => syncfs(false),
  });

  async function install(bytes, info, sha1, { fromStore = false } = {}) {
    state.converting = true;
    state.retry = null;
    resetSteps();
    $('#conv-title').textContent = fromStore ? copy.convertingUpdate : copy.convertingHeadline;
    show('converting');
    $('#bar').classList.add('busy');
    setStep('verify', 'done');
    try {
      const path = romPathFor(info);
      if (!fromStore) {
        const dir = path.slice(0, path.lastIndexOf('/'));
        if (dir) ensureDir(dir);
        FS().writeFile(path, bytes);
        writeMeta(info, sha1);
      }
      state.romInfo = info;
      const prep = adapter.prepare ? await adapter.prepare(state.M, stepCtx(info)) : null;
      if (prep && prep.reload) {
        // the engine finished and exited by design (it synced itself): restart cleanly, never sync this instance
        state.exited = true;
        setStep('save', 'done');
        $('#bar').classList.remove('busy');
        $('#conv-log').textContent = fill(copy.accepted);
        await sleep(900);
        location.reload();
        return;
      }
      setStep('save', 'active');
      $('#conv-log').textContent = 'WRITING TO THIS DEVICE...';
      if (!fromStore) writeMeta(info, sha1);
      await syncfs(false);
      setStep('save', 'done');
      if (!(await adapter.isReady(FS()))) throw new Error('SETUP FINISHED BUT THE GAME DATA IS STILL MISSING');
      $('#bar').classList.remove('busy');
      $('#conv-log').textContent = fill(copy.accepted);
      state.converting = false;
      await sleep(700);
      enterReady();
    } catch (e) {
      state.converting = false;
      console.error('install failed', e);
      $('#bar').classList.remove('busy');
      const active = Object.keys(stepState).find((k) => stepState[k] === 'active');
      if (active) setStep(active, 'fail');
      $('#conv-title').textContent = copy.convertingFailed;
      $('#conv-note').hidden = true;
      $('#conv-error').textContent = clean(e);
      $('#conv-fail').hidden = false;
      state.retry = e && e.reloadOnRetry ? () => location.reload() : fromStore ? () => install(bytes, info, sha1, { fromStore: true }) : null;
      state.navLockUntil = performance.now() + 350;
      focusDefault();
    }
  }

  // ------------------------------------------------------------------- cartridge screen
  const romInput = $('#rom-input');
  function showRomError(msg) { const el = $('#rom-error'); el.hidden = !msg; el.textContent = msg || ''; }
  $('#btn-pick').addEventListener('click', () => {
    showRomError(null);
    // A gamepad press is not a user gesture, so the browser would silently refuse the picker.
    if (navigator.userActivation && !navigator.userActivation.isActive) { toast(copy.padToast); return; }
    romInput.click();
  });
  romInput.addEventListener('change', () => {
    const f = romInput.files && romInput.files[0];
    romInput.value = '';
    if (f) onRomChosen(f);
  });
  async function onRomChosen(file) {
    showRomError(null);
    $('#btn-pick').disabled = true;
    try {
      const r = adapter.readRom ? await adapter.readRom(file) : await readRom(file, rom, config.title);
      $('#btn-pick').disabled = false;
      await install(r.bytes, r.info, r.sha1);
    } catch (e) {
      $('#btn-pick').disabled = false;
      if (e instanceof RomError) showRomError(e.message);
      else { console.error(e); showRomError('COULD NOT READ THAT FILE\n' + clean(e)); }
      show('cartridge');
    }
  }
  window.addEventListener('dragover', (e) => { if (state.screen === 'cartridge') e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (state.screen !== 'cartridge') return;
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) onRomChosen(f);
  });
  $('#btn-conv-retry').addEventListener('click', () => { if (state.retry) state.retry(); else { showRomError(null); show('cartridge'); } });
  $('#btn-reload').addEventListener('click', () => location.reload());
  $('#btn-hub').addEventListener('click', () => { location.href = hubUrl; });

  // ------------------------------------------------------------------- ready / reset
  function enterReady() {
    $('#ready-info').textContent = fill(copy.readyInfo);
    show('ready');
  }
  $('#btn-reset').addEventListener('click', () => { $('#modal').hidden = false; state.navLockUntil = performance.now() + 350; focusDefault(); });
  $('#btn-reset-no').addEventListener('click', () => { $('#modal').hidden = true; focusDefault(); });
  $('#btn-reset-yes').addEventListener('click', async () => {
    $('#modal').hidden = true;
    $('#boot-status').textContent = copy.erasing;
    show('boot');
    try {
      for (const d of persistDirs) wipeDir(d);
      await syncfs(false); // empty trees -> IDBFS deletes every stored entry
    } catch (e) { console.warn('reset sync failed', e); }
    try {
      const dbs = state.M.IDBFS && state.M.IDBFS.dbs;
      for (const d of persistDirs) {
        const db = dbs && dbs[d];
        if (db && db.close) db.close();
        indexedDB.deleteDatabase(d);
      }
    } catch { /* best effort */ }
    await sleep(500);
    location.reload();
  });

  // ------------------------------------------------------------------- audio (iOS)
  function allAudio() {
    const list = new Set(audioContexts);
    try {
      const c = adapter.audioContext ? adapter.audioContext(state.M) : (state.M && ((state.M.SDL2 && state.M.SDL2.audioContext) || (state.M.SDL3 && state.M.SDL3.audioContext) || state.M.audioContext));
      if (c) list.add(c);
    } catch { /* ignore */ }
    return [...list];
  }
  function resumeAudio() { for (const c of allAudio()) if (c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {}); }
  for (const t of ['touchend', 'pointerup', 'mouseup', 'click', 'keydown']) window.addEventListener(t, resumeAudio, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumeAudio(); });
  setInterval(() => {
    const ctxs = allAudio().filter((c) => c.state !== 'closed');
    $('#sound-hint').hidden = !(state.playing && ctxs.length && ctxs.some((c) => c.state !== 'running'));
  }, 600);

  // ------------------------------------------------------------------- wake lock + start
  let wakeLock = null;
  async function requestWakeLock() {
    try {
      if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { /* unsupported or denied */ }
  }
  document.addEventListener('visibilitychange', () => { if (state.playing && document.visibilityState === 'visible' && !wakeLock) requestWakeLock(); });

  function startGame() {
    if (state.playing || !state.M) return;
    state.playing = true;
    document.body.classList.add('playing');
    if (adapter.waitsForFirstFrame) { // keep a STARTING screen up until the engine draws (loading can take seconds)
      $('#boot-status').textContent = copy.starting;
      document.body.classList.add('booting');
      show('boot');
      setTimeout(endBooting, 90000); // never trap the player behind the overlay
    }
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    void canvas.offsetWidth; // flush layout: engines size their buffer from the canvas CSS size
    // kick these off before the (long, synchronous) start() so they stay inside the user gesture
    requestWakeLock();
    const orient = config.orientation === undefined ? 'landscape' : config.orientation;
    try { if (orient && screen.orientation && screen.orientation.lock) screen.orientation.lock(orient).catch(() => {}); } catch { /* ignore */ }
    try {
      const r = adapter.start(state.M, { canvas, persist, log, ready: endBooting });
      if (r && r.catch) r.catch((e) => stopWithError('THE GAME FAILED TO START', clean(e)));
    } catch (e) {
      console.error('start failed', e);
      stopWithError('THE GAME FAILED TO START', clean(e));
      return;
    }
    setInterval(persist, SAVE_MS);
    resumeAudio();
    if (tp) tp.activate();
  }
  function endBooting() { document.body.classList.remove('booting'); }
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  function stopWithError(title, detail) {
    persist();
    state.playing = false;
    document.body.classList.remove('playing', 'booting');
    fatal([[title, detail]], 'CLOSE OTHER TABS AND APPS, THEN RELOAD. YOUR SAVE FILES ARE KEPT.');
  }
  $('#btn-start').addEventListener('click', startGame);

  /* On-screen touch controls: a virtual gamepad (kit/touchpad.js) installed before the
   * engine initialises SDL, and a TOUCH CONTROLS ON/OFF setting on the READY screen. */
  const tp = config.touch ? installTouchpad({ layout: config.touch.layout, accent: config.touch.accent || '#ffffff' }) : null;
  if (tp) {
    const tbtn = $('#btn-touch');
    const label = () => { tbtn.textContent = `TOUCH CONTROLS: ${tp.enabled ? 'ON' : 'OFF'}`; tbtn.setAttribute('aria-pressed', String(tp.enabled)); };
    tbtn.hidden = false;
    label();
    tbtn.addEventListener('click', () => { tp.setEnabled(!tp.enabled); label(); });
  }

  // ------------------------------------------------------------------- service worker
  let swPromise = null;
  function initServiceWorker() { return swPromise || (swPromise = registerServiceWorker()); }
  async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return null;
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // a NEW worker took over an existing session: reload once, but never during play/convert
      if (hadController && !state.playing && !state.converting && !reloading) { reloading = true; location.reload(); }
    });
    try {
      const reg = await navigator.serviceWorker.register(config.swPath || './sw.js', { scope: './' });
      const activateWaiting = () => {
        if (reg.waiting && navigator.serviceWorker.controller && !state.playing && !state.converting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      };
      activateWaiting();
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (nw) nw.addEventListener('statechange', () => { if (nw.state === 'installed') activateWaiting(); });
      });
      reg.update().catch(() => {});
      return reg;
    } catch (e) { console.warn('service worker registration failed', e); return null; }
  }
  // Hosts that cannot send COOP/COEP: our service worker adds them to everything it serves, so after it
  // is installed ONE reload makes the page isolated. Guarded by sessionStorage so it can never loop.
  async function tryIsolateViaSW() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return false;
    const key = 'arcade_coi_' + config.id;
    try {
      if (sessionStorage.getItem(key)) return false;
      sessionStorage.setItem(key, '1');
      $('#boot-status').textContent = 'PREPARING OFFLINE ENGINE...';
      if (!(await initServiceWorker())) return false;
      await Promise.race([navigator.serviceWorker.ready, sleep(15000)]);
      if (!navigator.serviceWorker.controller) {
        await Promise.race([new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })), sleep(3000)]);
      }
      if (navigator.serviceWorker.controller) { location.reload(); return true; }
    } catch (e) { console.warn('isolation fallback failed', e); }
    return false;
  }

  // ------------------------------------------------------------------- attract backdrop
  function startAttract() {
    const c = $('#attract');
    if (!c || !attractFn) return;
    try { attractFn(c); } catch (e) { console.warn('attract failed', e); }
  }

  // ------------------------------------------------------------------- debug / test hook
  window.__arcade = {
    state, config, adapter, copy,
    get M() { return state.M; },
    show, persist, readRom: (f) => readRom(f, rom, config.title), sha1Hex,
    size: fileSize,
    async sha1(path) { return sha1Hex(FS().readFile(path)); },
    audioContexts: () => [...audioContexts].map((c) => c.state),
  };

  // ------------------------------------------------------------------- preview (design review, no engine)
  if (q.has('preview') && config.allowPreview !== false) {
    startAttract();
    const which = q.get('preview');
    if (which === 'fatal') fatal([['NOT CROSS-ORIGIN ISOLATED', 'The game needs shared memory, which the browser disabled for this page.'], ['NO WEBGL2', 'This browser or device does not offer WebGL 2.']], 'OPEN THIS PAGE IN A CURRENT VERSION OF SAFARI OR CHROME.');
    else if (which === 'converting') {
      resetSteps(); show('converting'); $('#bar').classList.add('busy');
      setStep('verify', 'done');
      const mid = state.steps[Math.min(1, state.steps.length - 1)].id;
      setStep(mid, 'active'); stepFrac = 0.4; updateBar();
      $('#conv-log').textContent = 'EXTRACTING ASSETS...';
    } else if (which === 'error') { show('cartridge'); showRomError('UNSUPPORTED VERSION\nONLY THE RELEASES THIS PORT SUPPORTS WILL WORK.\nYOUR FILE SHA-1: 0123456789ab...'); }
    else if (which === 'ready') { state.romInfo = (rom.accepted && rom.accepted[0]) || null; enterReady(); }
    else if (which === 'modal') { state.romInfo = (rom.accepted && rom.accepted[0]) || null; enterReady(); $('#modal').hidden = false; focusDefault(); }
    else if (which === 'cartridge') show('cartridge');
    else show('unavailable');
    return;
  }

  // ------------------------------------------------------------------- boot
  show('boot');
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch { /* ignore */ }
  startAttract();

  // the launcher is installable / offline-capable even while the port is still in progress
  window.addEventListener('load', initServiceWorker, { once: true });
  if (document.readyState === 'complete') initServiceWorker();

  // 1. is there an engine at all? (stub adapters say no until an engine is dropped in)
  let avail = true;
  try { if (adapter.available) { const a = await adapter.available(); avail = a !== false && !(a && a.ok === false); } } catch { avail = false; }
  if (!avail) { show('unavailable'); return; }

  // 2. cross-origin isolation (the SW can add the headers on hosts that cannot) + device checks
  if (config.requireIsolation !== false && !window.crossOriginIsolated && (await tryIsolateViaSW())) return;
  const problems = checkSupport();
  if (problems.length) {
    const iso = problems.some((p) => p[0].startsWith('NOT CROSS-ORIGIN'));
    fatal(problems, iso
      ? 'TRY RELOADING. IF THIS KEEPS HAPPENING, OPEN THIS ADDRESS IN SAFARI (NOT INSIDE ANOTHER APP). IF YOU ADDED IT TO THE HOME SCREEN, REMOVE IT AND ADD IT AGAIN.'
      : 'OPEN THIS PAGE IN A CURRENT VERSION OF SAFARI OR CHROME.');
    return;
  }

  // 3. engine
  try {
    $('#boot-status').textContent = 'LOADING GAME ENGINE...';
    // Emscripten reports a failed wasm/data download or an allocation failure as an uncaught error and never settles the
    // factory promise: turn those into a visible failure instead of an endless LOADING screen.
    let stopWatch = noop;
    const loadFailed = new Promise((_, reject) => {
      const h = (e) => {
        const msg = String((e && (e.message || (e.reason && e.reason.message || e.reason))) || '');
        if (/abort|404|failed|network|wasm|memory|RangeError|CompileError|LinkError|out of/i.test(msg)) reject(new Error(msg));
      };
      window.addEventListener('error', h);
      window.addEventListener('unhandledrejection', h);
      stopWatch = () => { window.removeEventListener('error', h); window.removeEventListener('unhandledrejection', h); };
    });
    loadFailed.catch(noop);
    state.M = await Promise.race([loadFailed, adapter.createModule(canvas, {
      print: log,
      printErr: (s) => log('ERR ' + s),
      setStatus: noop,
      onAbort: (what) => {
        const was = state.playing;
        if (was && !adapter.syncsOnExit) persist();
        state.exited = true;
        if (was) stopWithError('THE GAME CRASHED', String(what || 'abort'));
      },
      onExit: () => {
        const was = state.playing;
        if (was && !adapter.syncsOnExit) persist();
        state.exited = true;
        if (was) setTimeout(() => location.reload(), 400);
      },
    })]);
    stopWatch();
    if (!state.M || !state.M.FS || !state.M.IDBFS) throw new Error('The engine build does not export FS and IDBFS (link with -lidbfs.js and EXPORTED_RUNTIME_METHODS=FS,IDBFS,callMain).');
  } catch (e) {
    console.error('engine load failed', e);
    fatal([['COULD NOT START THE ENGINE', clean(e)]], 'THE DEVICE MAY BE OUT OF MEMORY. CLOSE OTHER TABS AND APPS, THEN RELOAD.');
    return;
  }

  // 4. storage
  try {
    $('#boot-status').textContent = 'READING SAVED DATA...';
    for (const d of persistDirs) { ensureDir(d); FS().mount(state.M.IDBFS, {}, d); }
    await syncfs(true);
  } catch (e) {
    console.error('storage failed', e);
    fatal([['LOCAL STORAGE FAILED', clean(e)]], 'PRIVATE BROWSING OR LOW DISK SPACE CAN CAUSE THIS.');
    return;
  }

  // 5. where are we?
  const stored = storedRom();
  const anyMeta = readMeta();
  if (anyMeta && anyMeta.info) state.romInfo = anyMeta.info; // shown on READY even when the ROM itself is not kept
  const ready = await adapter.isReady(FS());
  const meta = stored && stored.meta;
  if (ready && (!meta || !adapter.prepare || meta.v === SETUP_VERSION)) { enterReady(); return; }
  if (stored && adapter.prepare) {
    // ROM is stored but derived data is missing or from an older setup: rebuild without asking again
    try {
      const bytes = new Uint8Array(FS().readFile(stored.path)).slice();
      const sha1 = await sha1Hex(bytes);
      if (sha1 === stored.meta.sha1) { install(bytes, stored.meta.info, sha1, { fromStore: true }); return; }
    } catch (e) { console.warn('stored ROM unreadable', e); }
    try { FS().unlink(stored.path); } catch { /* ignore */ }
  }
  show('cartridge');
}

function noop() {}
