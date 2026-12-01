// Elasto Mania launcher backdrop: a rider bouncing over rolling hills at night. Original artwork (canvas 2D).
import { scene, rng, TAU } from './kit/fx.js';

const hillY = (x, t, w, h, k, amp, base) => base + Math.sin((x / w) * TAU * k + t) * amp + Math.sin((x / w) * TAU * k * 2.3 + t * 1.7) * amp * 0.35;

function wheel(c, x, y, r, a) {
  c.strokeStyle = '#f5d200'; c.lineWidth = r * 0.26;
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke();
  c.lineWidth = r * 0.08; c.globalAlpha = 0.75;
  for (let i = 0; i < 4; i++) { const q = a + (i * Math.PI) / 4; c.beginPath(); c.moveTo(x - Math.cos(q) * r, y - Math.sin(q) * r); c.lineTo(x + Math.cos(q) * r, y + Math.sin(q) * r); c.stroke(); }
  c.globalAlpha = 1;
}

export default (canvas) => scene(canvas, {
  fps: 30, pixel: 2,
  init(w, h, s) {
    const r = rng(7);
    s.stars = Array.from({ length: 70 }, () => ({ x: r() * w, y: r() * h * 0.55, k: r.range(0.6, 1.6), p: r() * TAU }));
  },
  draw(c, t, dt, w, h, s) {
    const sky = c.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#081430'); sky.addColorStop(0.7, '#1d3f8f'); sky.addColorStop(1, '#27509f');
    c.fillStyle = sky; c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff';
    for (const p of s.stars) { c.globalAlpha = 0.35 + 0.35 * Math.sin(t * p.k + p.p); c.fillRect(p.x, p.y, 1.5, 1.5); }
    c.globalAlpha = 1;
    // far hills, near hills (scrolling)
    const layers = [[0.12 * t, 0.9, h * 0.035, h * 0.66, '#163a6e'], [0.35 * t, 1.4, h * 0.05, h * 0.76, '#1f8a35'], [0.35 * t, 1.4, h * 0.05, h * 0.765, '#3fd65a']];
    for (const [off, k, amp, base, col] of layers) {
      c.fillStyle = col; c.beginPath(); c.moveTo(0, h);
      for (let x = 0; x <= w; x += 4) c.lineTo(x, hillY(x, off, w, h, k, amp, base));
      c.lineTo(w, h); c.closePath(); c.fill();
    }
    c.fillStyle = '#0b1a3a'; c.globalAlpha = 0.55; c.beginPath(); c.moveTo(0, h);
    for (let x = 0; x <= w; x += 4) c.lineTo(x, hillY(x, 0.35 * t, w, h, 1.4, h * 0.05, h * 0.765) + h * 0.03);
    c.lineTo(w, h); c.closePath(); c.fill(); c.globalAlpha = 1;
    // rider on the near hill
    const r = h * 0.045, bx = w * 0.72;
    const yb = hillY(bx - r * 2.3, 0.35 * t, w, h, 1.4, h * 0.05, h * 0.765) - r;
    const yf = hillY(bx + r * 2.3, 0.35 * t, w, h, 1.4, h * 0.05, h * 0.765) - r;
    const bounce = Math.max(0, Math.sin(t * 3.1)) * r * 0.5;
    const a = -t * 6;
    const xb = bx - r * 2.3, xf = bx + r * 2.3, y1 = yb - bounce, y2 = yf - bounce;
    wheel(c, xb, y1, r, a); wheel(c, xf, y2, r, a);
    const mx = (xb + xf) / 2, my = (y1 + y2) / 2 - r * 0.9;
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = '#fff'; c.lineWidth = r * 0.28;
    c.beginPath(); c.moveTo(xb, y1); c.lineTo(mx - r * 0.3, my + r * 0.4); c.lineTo(mx + r * 0.9, my + r * 0.3); c.lineTo(xf, y2); c.stroke();
    c.beginPath(); c.moveTo(mx + r * 0.9, my + r * 0.3); c.lineTo(xf - r * 0.2, my - r * 0.6); c.stroke();
    c.strokeStyle = '#e8433a'; c.lineWidth = r * 0.32;
    c.beginPath(); c.moveTo(mx - r * 0.3, my + r * 0.2); c.lineTo(mx - r * 0.7, my - r * 1.1); c.lineTo(xf - r * 0.3, my - r * 0.8); c.stroke();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(mx - r * 0.8, my - r * 1.6, r * 0.5, 0, TAU); c.fill();
  },
});
