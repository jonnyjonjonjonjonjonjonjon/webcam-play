// Bubble bath: bubbles float up, wobble as hands pass near and pop at a touch.

import { rand } from '../fx.js';

export const bubbles = {
  id: 'bubbles',
  title: 'Bubble bath',
  icon: '🫧',
  color: '#80ffdb',
  hint: 'Pop the bubbles! Wave near them to make them wobble.',
  handLights: true,

  init(app) {
    this.app = app;
    this.b = [];
    this.t = 0;
    this.acc = 0;
    this.sprite = makeBubble();
    for (let i = 0; i < 25; i++) this.add(rand(0, app.H));
  },

  resize() {},

  add(y) {
    const { W, H } = this.app;
    const r = H * rand(0.02, 0.065);
    this.b.push({ x: rand(0, W), y: y ?? H + r, vx: rand(-15, 15), vy: -rand(40, 90), r, wob: 0, ph: Math.random() * 6, age: 0, hue: rand(0, 360) });
  },

  update(dt, app) {
    const { W, H, body, fx, sfx } = app;
    this.t += dt;
    this.acc += dt * 4;
    while (this.acc > 1) { this.acc--; if (this.b.length < 60) this.add(); }
    for (let i = this.b.length - 1; i >= 0; i--) {
      const b = this.b[i];
      b.age += dt;
      // Rise, drifting side to side.
      b.vy += (-70 - b.vy) * Math.min(1, dt * 0.8);
      b.vx += Math.sin(this.t * 1.3 + b.ph) * 25 * dt;
      b.vx *= 1 - Math.min(1, dt * 0.8);
      fx.push(b, 0.5);
      // Hands nearby make it wobble and nudge it away.
      for (const h of body.hands) {
        const dx = b.x - h.x, dy = b.y - h.y, d = Math.hypot(dx, dy);
        const near = b.r + H * 0.12;
        if (d < near) {
          const k = 1 - d / near;
          b.wob = Math.min(1, b.wob + k * dt * (2 + h.speed / 300));
          b.vx += (dx / (d || 1)) * k * 300 * dt + h.vx * k * dt;
          b.vy += (dy / (d || 1)) * k * 300 * dt + h.vy * k * dt;
        }
      }
      b.wob *= 1 - Math.min(1, dt * 1.5);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.x < -b.r) b.x = W + b.r; else if (b.x > W + b.r) b.x = -b.r;

      let popped = b.y < -b.r * 2 ? 'gone' : null;
      if (!popped && b.age > 0.3 && body.sample(b.x, b.y) > 0.5) popped = 'pop';
      if (!popped) for (const h of body.hands) if (Math.hypot(b.x - h.x, b.y - h.y) < b.r + H * 0.02) { popped = 'pop'; break; }
      if (popped) {
        if (popped === 'pop') {
          sfx.bubble();
          fx.burst(b.x, b.y, { count: 14, speed: 250 + b.r * 3, size: Math.max(2, b.r * 0.08), colors: ['#ffffff', '#bdefff', '#ffd6ff'], gravity: 300, life: 0.5 });
        }
        this.b.splice(i, 1);
      }
    }
  },

  onShockwave() {},

  draw(ctx) {
    for (const b of this.b) {
      const w = 1 + Math.sin(this.t * 14 + b.ph) * 0.12 * b.wob;
      const h = 1 + Math.cos(this.t * 14 + b.ph) * 0.12 * b.wob;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.scale(w, h);
      ctx.drawImage(this.sprite, -b.r, -b.r, b.r * 2, b.r * 2);
      ctx.restore();
    }
  },
};

function makeBubble() {
  const s = 128, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const m = s / 2;
  const grd = g.createRadialGradient(m, m, m * 0.6, m, m, m);
  grd.addColorStop(0, 'rgba(255,255,255,0.03)');
  grd.addColorStop(0.8, 'rgba(180,240,255,0.25)');
  grd.addColorStop(0.93, 'rgba(255,200,255,0.7)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.beginPath(); g.arc(m, m, m, 0, Math.PI * 2); g.fill();
  // rainbow sheen
  const lg = g.createLinearGradient(0, 0, s, s);
  ['rgba(255,0,150,0.18)', 'rgba(255,220,0,0.15)', 'rgba(0,255,200,0.18)', 'rgba(80,120,255,0.18)'].forEach((col, i) => lg.addColorStop(i / 3, col));
  g.fillStyle = lg;
  g.beginPath(); g.arc(m, m, m * 0.97, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.beginPath(); g.ellipse(m * 0.62, m * 0.55, m * 0.16, m * 0.09, -0.7, 0, Math.PI * 2); g.fill();
  return c;
}
