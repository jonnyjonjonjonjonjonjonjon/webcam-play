// Balloon party: balloons drift and bounce off bodies; harder hits send them
// further, and big ones pop into a shower of small ones.

import { PARTY, rand, pick } from '../fx.js';

export const balloons = {
  id: 'balloons',
  title: 'Balloon party',
  icon: '🎈',
  color: '#ffb703',
  hint: 'Keep the balloons up! Hit the big ones hard to pop them.',

  init(app) {
    this.app = app;
    this.b = [];
    this.t = 0;
    for (let i = 0; i < 6; i++) this.addBig(rand(0.1, 0.9) * app.W, rand(-0.2, 0.5) * app.H);
  },

  resize() {},

  bigR() { return this.app.H * rand(0.075, 0.1); },

  addBig(x, y) {
    this.b.push(this.make(x, y, this.bigR(), true));
  },

  make(x, y, r, big) {
    return {
      x, y, vx: rand(-40, 40), vy: rand(-20, 40), r, big,
      color: pick(PARTY), sq: 0, sqAng: 0, sqV: 0,
      age: 0, life: big ? Infinity : rand(18, 30), wob: Math.random() * 6, cool: 0,
    };
  },

  pop(b, burstKids) {
    const { fx, sfx } = this.app;
    sfx.pop(b.big ? 1.2 : 0.7);
    fx.burst(b.x, b.y, { count: b.big ? 50 : 18, speed: b.big ? 650 : 350, size: b.big ? 7 : 4, shape: 'rect', gravity: 500 });
    fx.burst(b.x, b.y, { count: 10, speed: 300, size: 10, colors: [b.color], gravity: 300, life: 0.4 });
    if (burstKids) {
      const n = 6;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rand(-0.2, 0.2);
        const k = this.make(b.x + Math.cos(a) * b.r * 0.5, b.y + Math.sin(a) * b.r * 0.5, b.r * rand(0.32, 0.42), false);
        k.vx = b.vx * 0.5 + Math.cos(a) * rand(250, 450);
        k.vy = b.vy * 0.5 + Math.sin(a) * rand(250, 450) - 100;
        k.color = pick(PARTY);
        k.cool = 0.4;
        this.b.push(k);
      }
    }
  },

  update(dt, app) {
    const { W, H, body, fx, sfx } = app;
    this.t += dt;
    const bs = this.b;
    const bigCount = bs.filter((b) => b.big).length;
    if (bigCount < 5 && Math.random() < dt * 0.8) this.addBig(rand(0.1, 0.9) * W, -this.bigR() * 1.5);

    for (let i = bs.length - 1; i >= 0; i--) {
      const b = bs[i];
      b.age += dt;
      b.cool = Math.max(0, b.cool - dt);
      if (b.age > b.life) { this.pop(b, false); bs.splice(i, 1); continue; }

      // Slow float down, like a real party balloon, with a little drift.
      b.vy += (b.big ? 55 : 40) * dt;
      b.vx += Math.sin(this.t * 0.7 + b.wob) * 12 * dt;
      const drag = 1 - Math.min(1, (b.big ? 0.9 : 0.7) * dt);
      b.vx *= drag; b.vy *= drag;
      fx.push(b, b.big ? 1.2 : 0.7);
      const sp = Math.hypot(b.vx, b.vy), maxSp = H * 2.5;
      if (sp > maxSp) { b.vx *= maxSp / sp; b.vy *= maxSp / sp; }
      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // Walls, floor and ceiling.
      if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.7; }
      if (b.x > W - b.r) { b.x = W - b.r; b.vx = -Math.abs(b.vx) * 0.7; }
      if (b.y > H - b.r) { b.y = H - b.r; if (b.vy > 60) this.squash(b, 0, -1, b.vy); b.vy = -Math.abs(b.vy) * 0.55; b.vx *= 0.9; }
      if (b.y < b.r && b.age > 3) { b.y = b.r; b.vy = Math.abs(b.vy) * 0.6; }

      // Body.
      const hit = body.collide(b, b.r * 0.92, 0.85);
      if (hit) {
        // A minimum bounce so every touch feels like something.
        const vn = b.vx * hit.nx + b.vy * hit.ny;
        const minUp = 160 + hit.impact * 0.35;
        if (vn < minUp) { b.vx += hit.nx * (minUp - vn); b.vy += hit.ny * (minUp - vn); }
        if (b.cool <= 0 && hit.impact > 60) {
          const s = Math.min(1, hit.impact / 1400);
          this.squash(b, hit.nx, hit.ny, hit.impact);
          sfx.boing(b.r / (H * 0.08), s);
          fx.burst(b.x - hit.nx * b.r, b.y - hit.ny * b.r, { count: 4 + (s * 10) | 0, speed: 200 + s * 400, size: 4, gravity: 200, life: 0.5 });
          b.cool = 0.12;
          if (b.big && hit.impact > 1100) { this.pop(b, true); bs.splice(i, 1); continue; }
        }
      }

      // Squash spring.
      b.sqV += (-b.sq * 180 - b.sqV * 9) * dt;
      b.sq += b.sqV * dt;
    }

    // Balloons bump each other.
    for (let i = 0; i < bs.length; i++) {
      for (let j = i + 1; j < bs.length; j++) {
        const a = bs[i], c = bs[j];
        const dx = c.x - a.x, dy = c.y - a.y, rr = a.r + c.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, ov = rr - d;
        const ma = a.r * a.r, mc = c.r * c.r, tot = ma + mc;
        a.x -= nx * ov * (mc / tot); a.y -= ny * ov * (mc / tot);
        c.x += nx * ov * (ma / tot); c.y += ny * ov * (ma / tot);
        const rv = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
        if (rv < 0) {
          const jimp = (-(1.8) * rv) / (1 / ma + 1 / mc);
          a.vx -= (jimp / ma) * nx; a.vy -= (jimp / ma) * ny;
          c.vx += (jimp / mc) * nx; c.vy += (jimp / mc) * ny;
        }
      }
    }
  },

  squash(b, nx, ny, impact) {
    b.sqAng = Math.atan2(ny, nx);
    b.sqV += Math.min(4, impact / 300);
  },

  onShockwave() {},

  draw(ctx) {
    for (const b of this.b) {
      const r = b.r;
      // String
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = Math.max(1.5, r * 0.03);
      ctx.beginPath();
      const sx = b.x, sy = b.y + r * 1.08;
      ctx.moveTo(sx, sy);
      const len = r * 1.6;
      for (let k = 1; k <= 8; k++) {
        const t = k / 8;
        ctx.lineTo(sx + Math.sin(t * 6 + this.t * 3 + b.wob) * r * 0.12 * t - b.vx * 0.04 * t, sy + len * t);
      }
      ctx.stroke();

      ctx.save();
      ctx.translate(b.x, b.y);
      // squash along hit direction
      const s = Math.max(-0.35, Math.min(0.35, b.sq * 0.25));
      ctx.rotate(b.sqAng);
      ctx.scale(1 - s, 1 + s);
      ctx.rotate(-b.sqAng);
      // body
      const grd = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.1);
      grd.addColorStop(0, lighten(b.color, 0.6));
      grd.addColorStop(0.35, b.color);
      grd.addColorStop(1, darken(b.color, 0.45));
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.92, r * 1.05, 0, 0, Math.PI * 2);
      ctx.fill();
      // knot
      ctx.fillStyle = darken(b.color, 0.3);
      ctx.beginPath();
      ctx.moveTo(-r * 0.1, r * 1.12); ctx.lineTo(r * 0.1, r * 1.12); ctx.lineTo(0, r * 1.0);
      ctx.fill();
      // shine
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(-r * 0.38, -r * 0.45, r * 0.13, r * 0.24, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
};

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function lighten(h, a) { const [r, g, b] = hexToRgb(h); return `rgb(${r + (255 - r) * a | 0},${g + (255 - g) * a | 0},${b + (255 - b) * a | 0})`; }
function darken(h, a) { const [r, g, b] = hexToRgb(h); return `rgb(${r * (1 - a) | 0},${g * (1 - a) | 0},${b * (1 - a) | 0})`; }
