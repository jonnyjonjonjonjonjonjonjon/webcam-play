// Fireworks show: a rocket goes up on each beat, harder beats make bigger
// shells, build-ups fizz with glitter fountains and a drop sets off the finale.

import { shade } from './shade.js';

const COLORS = [0, 30, 50, 120, 190, 220, 280, 320];

export function makeFireworks() {
  return {
    id: 'fireworks',
    title: 'Fireworks show',
    init(W, H) {
      this.canvas = document.createElement('canvas');
      this.c = this.canvas.getContext('2d');
      this.rockets = [];
      this.parts = [];
      this.queue = [];   // delayed launches for the finale
      this.flash = 0;
      this.t = 0;
      this.resize(W, H);
    },
    resize(W, H) {
      this.canvas.width = W; this.canvas.height = H;
      this.c.fillStyle = '#05030c'; this.c.fillRect(0, 0, W, H);
      // a little city skyline along the bottom
      this.sky = [];
      let x = 0;
      while (x < W) {
        const w = H * (0.04 + Math.random() * 0.07);
        this.sky.push({ x, w, h: H * (0.03 + Math.random() * 0.11), win: Math.random() });
        x += w;
      }
    },
    launch(W, H, power = 0.6, x) {
      if (this.rockets.length > 10) return;
      const hue = COLORS[(Math.random() * COLORS.length) | 0];
      const tx = x ?? W * (0.12 + Math.random() * 0.76);
      const ty = H * (0.12 + Math.random() * 0.3);
      const vy = -Math.sqrt(2 * H * 1.0 * (H - ty)) * 1.02;
      this.rockets.push({ x: tx + (Math.random() - 0.5) * W * 0.1, y: H, vx: (Math.random() - 0.5) * H * 0.08, vy, ty, hue, power,
        kind: power > 0.85 ? 'big' : ['peony', 'ring', 'willow', 'peony', 'crossette', 'heart'][(Math.random() * 6) | 0] });
    },
    explode(r, H) {
      const n = Math.round(60 + r.power * 110 + (r.kind === 'big' ? 120 : 0));
      const sp = H * (0.25 + r.power * 0.35) * (r.kind === 'big' ? 1.5 : 1);
      const hue2 = (r.hue + 40 + Math.random() * 120) % 360;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.1;
        let s = sp * (r.kind === 'ring' ? 1 : Math.cbrt(Math.random()));
        let vx = Math.cos(a) * s, vy = Math.sin(a) * s;
        if (r.kind === 'heart') {
          const hx = 16 * Math.sin(a) ** 3, hy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a));
          vx = hx / 16 * sp; vy = hy / 16 * sp;
        }
        const willow = r.kind === 'willow';
        this.parts.push({ x: r.x, y: r.y, vx, vy, hue: willow ? 42 : (i % 3 === 0 ? hue2 : r.hue), sat: willow ? 90 : 100,
          life: (willow ? 2.6 : 1.4) + Math.random() * 0.6, age: 0, drag: willow ? 1.6 : 1.1, g: willow ? 0.18 : 0.3,
          size: (willow ? 1.6 : 2.2) * (H / 700), crackle: r.kind === 'crossette' && i % 6 === 0 });
      }
      this.flash = Math.max(this.flash, 0.15 + r.power * 0.2);
      if (this.parts.length > 5000) this.parts.splice(0, this.parts.length - 5000);
    },
    update(dt, m, W, H) {
      this.t += dt;
      if (m.beat) {
        this.launch(W, H, m.beatStrength * 0.7 + m.bass * 0.3);
        if (m.beatCount % 4 === 0 && m.volume > 0.5) this.launch(W, H, 0.5);
      }
      if (m.drop) {
        // grand finale: a wave of shells across the sky, then a few big ones
        for (let i = 0; i < 14; i++) this.queue.push({ at: this.t + i * 0.09, x: W * (0.08 + (i / 13) * 0.84), p: 0.7 });
        for (let i = 0; i < 4; i++) this.queue.push({ at: this.t + 1.4 + i * 0.25, p: 1 });
        this.flash = 1;
      }
      this.queue = this.queue.filter((q) => {
        if (q.at > this.t) return true;
        this.rockets.length = Math.min(this.rockets.length, 8);
        this.launch(W, H, q.p, q.x);
        return false;
      });
      // glitter fountains during a build-up
      if (m.tension > 0.15) {
        const n = Math.round(m.tension * 10);
        for (let i = 0; i < n; i++) {
          const x = W * (0.2 + 0.6 * ((i % 2) ? 0.15 : 0.85)) + (Math.random() - 0.5) * W * 0.02;
          this.parts.push({ x, y: H * 0.97, vx: (Math.random() - 0.5) * H * 0.25, vy: -H * (0.5 + m.tension * 0.7) * (0.6 + Math.random() * 0.4),
            hue: 45, sat: 40, life: 1 + Math.random() * 0.5, age: 0, drag: 0.8, g: 0.6, size: 1.4 * (H / 700) });
        }
      }
      const g = H;
      for (const r of this.rockets) {
        r.vy += g * dt; r.x += r.vx * dt; r.y += r.vy * dt;
        if (Math.random() < 0.8) this.parts.push({ x: r.x, y: r.y, vx: (Math.random() - 0.5) * 40, vy: 60, hue: 35, sat: 60, life: 0.5, age: 0, drag: 3, g: 0.2, size: 1.3 * (H / 700) });
        if (r.vy >= -H * 0.05) { r.dead = true; this.explode(r, H); }
      }
      this.rockets = this.rockets.filter((r) => !r.dead);
      const ps = this.parts;
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.age += dt;
        if (p.age > p.life) {
          if (p.crackle) for (let k = 0; k < 6; k++) { const a = Math.random() * 6.3; ps.push({ x: p.x, y: p.y, vx: Math.cos(a) * H * 0.12, vy: Math.sin(a) * H * 0.12, hue: 55, sat: 30, life: 0.4, age: 0, drag: 2, g: 0.2, size: p.size * 0.8 }); }
          ps[i] = ps[ps.length - 1]; ps.pop(); continue;
        }
        const d = 1 - p.drag * dt;
        p.vx *= d; p.vy = p.vy * d + g * p.g * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
      this.flash = Math.max(0, this.flash - dt * 2);
    },
    draw(ctx, W, H, m) {
      const c = this.c;
      // fade the previous frame to leave trails
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = 'rgba(5,3,14,0.22)';
      c.fillRect(0, 0, W, H);
      c.globalCompositeOperation = 'lighter';
      for (const p of this.parts) {
        const k = 1 - p.age / p.life;
        const tw = p.life > 2 || Math.random() > 0.15 ? 1 : 0.2; // a bit of twinkle
        c.fillStyle = shade(p.hue, p.sat, 55 + k * 30);
        c.globalAlpha = k * tw;
        const s = p.size * (0.6 + k * 0.8);
        c.fillRect(p.x - s, p.y - s, s * 2, s * 2);
      }
      c.globalAlpha = 1;
      for (const r of this.rockets) {
        c.fillStyle = '#fff6d0';
        c.fillRect(r.x - 2, r.y - 2, 4, 4);
      }
      ctx.drawImage(this.canvas, 0, 0);
      // sky glow from the bursts
      if (this.flash > 0) {
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, `rgba(255,220,200,${this.flash * 0.25})`);
        g.addColorStop(1, 'rgba(255,220,200,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      }
      // skyline with windows that flicker to the hi-hats
      ctx.fillStyle = '#020108';
      for (const b of this.sky) ctx.fillRect(b.x, H - b.h, b.w + 1, b.h);
      ctx.fillStyle = `rgba(255,210,120,${0.25 + m.high * 0.5})`;
      for (const b of this.sky) {
        if (b.win < 0.35) continue;
        const s = H * 0.008;
        for (let y = H - b.h + s * 2; y < H - s * 2; y += s * 3)
          for (let x = b.x + s; x < b.x + b.w - s * 2; x += s * 3)
            if (((x * 7 + y * 13) | 0) % 5 === 0) ctx.fillRect(x, y, s, s * 1.3);
      }
    },
  };
}
