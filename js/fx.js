// Shared effects: particle bursts and clap shockwaves.

export const PARTY = ['#ff4d6d', '#ffb703', '#ffd60a', '#06d6a0', '#4cc9f0', '#4361ee', '#b5179e', '#ff8fab', '#80ffdb'];
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = (arr) => arr[(Math.random() * arr.length) | 0];

export class Fx {
  constructor(app) {
    this.app = app;
    this.sparks = [];
    this.waves = [];
    this.waveId = 0;
  }

  clear() { this.sparks.length = 0; this.waves.length = 0; }

  // A burst of short-lived sparks.
  burst(x, y, { count = 16, speed = 400, colors = PARTY, size = 5, life = 0.8, gravity = 600, vx = 0, vy = 0, shape = 'dot' } = {}) {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length > 1500) this.sparks[(Math.random() * 1500) | 0] = this.sparks.pop();
      const a = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random() * 0.7);
      this.sparks.push({
        x, y, vx: Math.cos(a) * s + vx, vy: Math.sin(a) * s + vy,
        life, max: life * rand(0.6, 1.2), size: size * rand(0.6, 1.3), color: pick(colors),
        g: gravity, rot: Math.random() * 6, vr: rand(-12, 12), shape,
      });
    }
  }

  // Clap shockwave: a ring that pushes everything outward as it passes.
  shockwave(x, y, strength = 1) {
    const H = this.app.H;
    this.waves.push({ id: ++this.waveId, x, y, r: 0, prevR: 0, speed: H * 1.6, maxR: Math.hypot(this.app.W, this.app.H), strength, age: 0 });
    this.burst(x, y, { count: 40, speed: 700, size: 6, life: 0.7, gravity: 0 });
    this.app.sfx.whoosh();
    if (this.app.mode && this.app.mode.onShockwave) this.app.mode.onShockwave(x, y);
  }

  // Apply any shockwave fronts passing over an object. mass > 0. Returns true if hit.
  push(obj, mass = 1) {
    let hit = false;
    for (const w of this.waves) {
      const dx = obj.x - w.x, dy = obj.y - w.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d > w.prevR && d <= w.r) {
        const fall = Math.max(0.15, 1 - w.r / (this.app.H * 1.4));
        const imp = this.app.H * 2.2 * w.strength * fall / mass;
        obj.vx += (dx / d) * imp;
        obj.vy += (dy / d) * imp;
        hit = true;
      }
    }
    return hit;
  }

  update(dt) {
    for (const w of this.waves) {
      w.prevR = w.r;
      w.r += w.speed * dt;
      w.age += dt;
    }
    this.waves = this.waves.filter((w) => w.r < w.maxR);
    const s = this.sparks;
    for (let i = s.length - 1; i >= 0; i--) {
      const p = s[i];
      p.life -= dt;
      if (p.life <= 0) { s[i] = s[s.length - 1]; s.pop(); continue; }
      p.vx *= 1 - 1.5 * dt; p.vy *= 1 - 1.5 * dt;
      p.vy += p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
  }

  draw(ctx) {
    ctx.save();
    for (const w of this.waves) {
      const a = Math.max(0, 1 - w.r / (this.app.H * 1.3));
      if (a <= 0) continue;
      ctx.strokeStyle = `rgba(255,255,255,${a * 0.9})`;
      ctx.lineWidth = 6 + 18 * a;
      ctx.beginPath(); ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = `rgba(120,220,255,${a * 0.6})`;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(w.x, w.y, Math.max(0, w.r - 25), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.sparks) {
      const a = Math.min(1, p.life / (p.max * 0.5));
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      if (p.shape === 'rect') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillRect(-p.size, -p.size * 0.5, p.size * 2, p.size);
        ctx.restore();
      } else {
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }
}
