// Helpers for per-game animated attract backdrops (canvas 2D, original artwork only).
//
//   import { scene, rng, TAU, ... } from './kit/fx.js';
//   export default (canvas) => scene(canvas, { fps: 30, pixel: 2, init(w, h, s) {...}, draw(c, t, dt, w, h, s) {...} });
//
// scene() handles DPR + resize, ~fps throttling, pausing when the tab is hidden or the game is playing,
// and prefers-reduced-motion (one still frame, redrawn on resize). `pixel` renders at 1/pixel resolution
// for a chunky retro look and a cheaper fill rate on phones.

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const mix = (c1, c2, t) => c1.map((v, i) => Math.round(lerp(v, c2[i], t)));
export const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/** Small deterministic PRNG (mulberry32). */
export function rng(seed = 1) {
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  return r;
}

/** Path for an n-point star centred at (x, y). */
export function starPath(c, x, y, points, outer, inner, rot = -Math.PI / 2) {
  c.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = rot + (i * Math.PI) / points;
    c[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  c.closePath();
}

export function scene(canvas, { fps = 30, pixel = 1, maxDpr = 1.5, init, draw, still = 4 } = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0, h = 0, state = {}, last = 0, t0 = performance.now(), raf = 0, stopped = false;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const cw = canvas.clientWidth || window.innerWidth;
    const ch = canvas.clientHeight || window.innerHeight;
    const k = dpr / pixel;
    canvas.width = Math.max(2, Math.round(cw * k));
    canvas.height = Math.max(2, Math.round(ch * k));
    w = canvas.width; h = canvas.height;
    ctx.imageSmoothingEnabled = pixel === 1;
    state = {};
    if (init) init(w, h, state);
    if (reduce) frame(performance.now(), true);
  }

  function frame(now, force) {
    const t = reduce ? still : Math.max(0, (now - t0) / 1000); // rAF timestamps can precede t0 on the first frame
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.016;
    last = now;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    draw(ctx, t, dt, w, h, state);
    if (force) return;
  }

  function loop(now) {
    if (stopped) return;
    raf = requestAnimationFrame(loop);
    const cl = document.body.classList;
    if (document.hidden || (cl.contains('playing') && !cl.contains('booting'))) { last = 0; return; }
    if (now - last < 1000 / fps - 2) return;
    frame(now);
  }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  if (ro) ro.observe(canvas); else window.addEventListener('resize', resize);
  resize();
  if (!reduce) raf = requestAnimationFrame(loop);
  return { stop() { stopped = true; cancelAnimationFrame(raf); if (ro) ro.disconnect(); } };
}
