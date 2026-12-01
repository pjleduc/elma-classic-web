/*
 * touchpad.js: on-screen touch controls as a virtual "standard" gamepad.
 *
 * Every engine here reads controllers through SDL's Emscripten backend, which
 * polls navigator.getGamepads(). This module wraps that function so the
 * engine always sees ONE pad at index 0: the virtual pad driven by touch,
 * merged with a real Bluetooth controller if one is connected. No engine
 * changes, and the game's own controller bindings apply unchanged.
 *
 * Must be installed before the engine initialises SDL (i.e. before callMain).
 *
 *   installTouchpad({ layout, accent, root }) -> { show(), hide(), destroy() }
 *
 * layout: array of controls (positions in CSS, relative to the safe area):
 *   { type: 'stick', zone: 'left'|'right', axes: [0,1] }      floating stick in that half
 *   { type: 'button', id, label, btn: <std index>, x, y, size, primary? }
 *   { type: 'cbuttons', x, y, size }   N64 C-buttons -> right stick axes 2/3
 * Standard gamepad indices: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back,
 * 9 Start, 10 LS, 11 RS, 12 Up, 13 Down, 14 Left, 15 Right, 16 Home.
 */

const NUM_BUTTONS = 17;
const PREF_KEY = 'n64-touch-controls';   // per site (each game is its own origin)

/* The player's choice from the launcher's TOUCH CONTROLS toggle. Default: on for
 * touch screens (phones, tablets), off for mouse/keyboard computers. */
export function touchControlsEnabled() {
  const v = localStorage.getItem(PREF_KEY);
  if (v === 'on') return true;
  if (v === 'off') return false;
  return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
}
export function setTouchControlsEnabled(on) { localStorage.setItem(PREF_KEY, on ? 'on' : 'off'); }

export function installTouchpad({ layout, accent = '#ffffff', root = document.body } = {}) {
  const virt = {
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: NUM_BUTTONS }, () => ({ pressed: false, touched: false, value: 0 })),
    stamp: 0,
  };
  const touch = () => { virt.stamp = performance.now(); };

  /* ---- merged pad for the engine ---- */
  const origGet = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : () => [];
  let realActiveAt = 0;
  const merged = {
    id: 'Touch Controller (STANDARD GAMEPAD Vendor: 7ab0 Product: 0001)',
    index: 0, connected: true, mapping: 'standard', timestamp: 0,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: NUM_BUTTONS }, () => ({ pressed: false, touched: false, value: 0 })),
  };
  // Launcher menus (and its CONTROLLER READY badge) should only see physical pads.
  navigator.getRealGamepads = origGet;
  navigator.getGamepads = function () {
    let real = null;
    for (const p of origGet() || []) if (p && p.connected) { real = p; break; }
    let realBusy = false;
    for (let i = 0; i < NUM_BUTTONS; i++) {
      const r = real && real.buttons[i], v = virt.buttons[i];
      const rv = r ? (r.value || (r.pressed ? 1 : 0)) : 0;
      if (rv > 0.1) realBusy = true;
      const val = Math.max(rv, v.value);
      merged.buttons[i] = { pressed: val > 0.1, touched: val > 0, value: val };
    }
    for (let a = 0; a < 4; a++) {
      const rv = real && real.axes[a] !== undefined ? real.axes[a] : 0;
      if (Math.abs(rv) > 0.25) realBusy = true;
      merged.axes[a] = Math.abs(virt.axes[a]) > 0.02 ? virt.axes[a] : rv;
    }
    if (realBusy) { realActiveAt = performance.now(); if (visible) autoHide(); }
    merged.timestamp = Math.max(virt.stamp, real ? real.timestamp || 0 : 0, performance.now());
    return [merged, null, null, null];
  };

  /* ---- DOM ---- */
  const el = document.createElement('div');
  el.className = 'tp';
  el.style.setProperty('--tp-accent', accent);
  el.setAttribute('aria-hidden', 'true');
  root.appendChild(el);
  let visible = false;

  const controls = [];
  for (const c of layout) {
    if (c.type === 'stick') controls.push(makeStick(c));
    else if (c.type === 'button') controls.push(makeButton(c));
    else if (c.type === 'cbuttons') controls.push(makeCButtons(c));
  }

  function place(node, c) {
    if (c.x === 'center') { node.style.left = '50%'; node.style.marginLeft = `-${(c.size || 56) / 2}px`; }
    else if (c.x !== undefined) node.style[c.x < 0 ? 'right' : 'left'] = `calc(var(--tp-sl) + ${Math.abs(c.x)}px)`;
    if (c.y !== undefined) node.style[c.y < 0 ? 'bottom' : 'top'] = `calc(var(--tp-sb) + ${Math.abs(c.y)}px)`;
    if (c.size) { node.style.width = node.style.height = `${c.size}px`; }
  }

  function setButton(i, down) {
    virt.buttons[i] = { pressed: down, touched: down, value: down ? 1 : 0 };
    touch();
  }

  function makeButton(c) {
    const b = document.createElement('div');
    b.className = 'tp-btn' + (c.primary ? ' tp-primary' : '') + (c.small ? ' tp-small' : '');
    b.textContent = c.label;
    if (c.color) b.style.setProperty('--tp-btn', c.color);
    place(b, c);
    el.appendChild(b);
    const ids = new Set();
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); ids.add(e.pointerId); b.setPointerCapture(e.pointerId); b.classList.add('on'); setButton(c.btn, true); });
    const up = (e) => { if (!ids.delete(e.pointerId)) return; if (!ids.size) { b.classList.remove('on'); setButton(c.btn, false); } };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
    return { reset() { ids.clear(); b.classList.remove('on'); setButton(c.btn, false); } };
  }

  function makeCButtons(c) {
    // Four small yellow buttons in a diamond, driving the right stick (C-buttons
    // are mapped to right-stick directions by these engines).
    const wrap = document.createElement('div');
    wrap.className = 'tp-c';
    place(wrap, c);
    el.appendChild(wrap);
    const dirs = [['up', 3, -1, '▲'], ['down', 3, 1, '▼'], ['left', 2, -1, '◀'], ['right', 2, 1, '▶']];
    const held = new Map();   // pointerId -> [axis, value]
    const apply = () => {
      virt.axes[2] = 0; virt.axes[3] = 0;
      for (const [axis, v] of held.values()) virt.axes[axis] = v;
      touch();
    };
    for (const [name, axis, v, glyph] of dirs) {
      const b = document.createElement('div');
      b.className = `tp-cb tp-cb-${name}`;
      b.textContent = glyph;
      wrap.appendChild(b);
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); held.set(e.pointerId, [axis, v]); b.classList.add('on'); apply(); });
      const up = (e) => { if (!held.delete(e.pointerId)) return; b.classList.remove('on'); apply(); };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
    }
    return { reset() { held.clear(); wrap.querySelectorAll('.on').forEach((n) => n.classList.remove('on')); apply(); } };
  }

  function makeStick(c) {
    // Floating stick: the base appears under the thumb anywhere in its zone.
    const zone = document.createElement('div');
    zone.className = `tp-zone tp-zone-${c.zone}`;
    if (c.zoneWidth) zone.style.width = c.zoneWidth;
    const base = document.createElement('div'); base.className = 'tp-base';
    const knob = document.createElement('div'); knob.className = 'tp-knob';
    base.appendChild(knob);
    if (c.hint) { const h = document.createElement('div'); h.className = 'tp-hint'; h.textContent = c.hint; zone.appendChild(h); }
    zone.appendChild(base);
    el.appendChild(zone);
    const R = c.radius || 56;
    const [ax, ay] = c.axes;
    let id = null, ox = 0, oy = 0;
    const rest = () => {
      base.classList.remove('on');
      base.style.left = c.zone === 'left' ? '22%' : '28%'; base.style.top = '62%';
      knob.style.transform = 'translate(-50%, -50%)';
    };
    rest();
    const move = (e) => {
      let dx = e.clientX - ox, dy = e.clientY - oy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      virt.axes[ax] = +(dx / R).toFixed(3);
      virt.axes[ay] = +(dy / R).toFixed(3);
      touch();
    };
    zone.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault();
      id = e.pointerId; zone.setPointerCapture(id);
      const r = zone.getBoundingClientRect();
      ox = e.clientX; oy = e.clientY;
      base.style.left = `${ox - r.left}px`; base.style.top = `${oy - r.top}px`;
      base.classList.add('on');
      move(e);
    });
    zone.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null; virt.axes[ax] = 0; virt.axes[ay] = 0; touch(); rest();
    };
    zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);
    return { reset() { id = null; virt.axes[ax] = 0; virt.axes[ay] = 0; touch(); rest(); } };
  }

  /* ---- visibility: touch shows it, a real controller hides it ---- */
  let enabled = touchControlsEnabled(), active = false;
  function show() { if (!enabled) return; visible = true; el.classList.add('tp-on'); }
  function hide() { visible = false; el.classList.remove('tp-on'); controls.forEach((c) => c.reset()); }
  function autoHide() { hide(); }   // a real controller is in use: get out of the way until the next touch
  const onTouch = () => { if (active && !visible && performance.now() - realActiveAt > 1500) show(); };
  window.addEventListener('touchstart', onTouch, { passive: true });

  return {
    // Call when the game starts. Shown if the player turned touch controls on.
    activate() { active = true; el.classList.add('tp-active'); show(); },
    setEnabled(on) { enabled = !!on; setTouchControlsEnabled(enabled); if (!enabled) hide(); else if (active) show(); },
    get enabled() { return enabled; },
    show, hide,
    destroy() { window.removeEventListener('touchstart', onTouch); navigator.getGamepads = origGet; delete navigator.getRealGamepads; el.remove(); },
  };
}

/* Standard N64 layout for the libultraship ports (their default SDL mapping:
 * A->A, B->B, Z->left trigger, R->right trigger, L->LB, C-buttons->right stick,
 * Start->Start). Labels are per game. Landscape phone geometry. */
export function n64Layout({ a = 'A', b = 'B', z = 'Z', r = 'R', l = null, stickHint = 'MOVE' } = {}) {
  const layout = [
    { type: 'stick', zone: 'left', axes: [0, 1], hint: stickHint },
    { type: 'button', label: a, btn: 0, x: -26, y: -60, size: 76, color: '#3b6fe0', primary: true },
    { type: 'button', label: b, btn: 1, x: -118, y: -100, size: 62, color: '#2fa84f' },
    { type: 'button', label: z, btn: 6, x: -118, y: -26, size: 54, color: '#9aa0a6' },
    { type: 'button', label: r, btn: 7, x: -170, y: 20, size: 52, color: '#9aa0a6', small: true },
    { type: 'cbuttons', x: -30, y: 26 },
    { type: 'button', label: 'START', btn: 9, x: 'center', y: 12, size: 58, color: '#d33a3a', small: true },
  ];
  if (l) layout.push({ type: 'button', label: l, btn: 4, x: 20, y: 14, size: 50, color: '#9aa0a6', small: true });
  return layout;
}
