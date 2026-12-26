// Asteroid swat: rocks drift in from the edges and smash into smaller bits
// when hit; harder swings send the pieces further.

import { rand, pick } from '../fx.js';
import { sounds, Popups, drawBadge, Shake } from './hitkit.js';

const ROCK_COLORS = [['#8d7b68', '#4a3f35'], ['#9a8c98', '#4a4458'], ['#a68a64', '#5c4a32'], ['#7d8597', '#3c4150']];
const GOLD = ['#ffe66d', '#b8860b'];

export const asteroids = {
  id: 'asteroids',
  title: 'Asteroid swat',
  icon: '☄️',
  color: '#ff8c1a',
  hint: 'Swat the asteroids! Swing hard to smash them to bits.',
  handLights: true,

  init(app) {
    this.app = app;
    this.rocks = [];
    this.popups = new Popups();
    this.shake = new Shake();
    this.t = 0;
    this.spawnT = 0.5;
    this.score = 0;
    this.bump = 0;
    this.stars = Array.from({ length: 140 }, () => ({ x: Math.random(), y: Math.random(), s: rand(0.5, 2.2), ph: rand(0, 6), sp: rand(0.003, 0.02) }));
  },

  resize() {},

  makeRock(x, y, level, gold = false) {
    const { H } = this.app;
    const r = H * [0, 0.035, 0.065, 0.11][level] * rand(0.9, 1.1);
    const n = 9 + level * 2;
    return {
      x, y, vx: 0, vy: 0, r, level, gold,
      shape: Array.from({ length: n }, () => rand(0.75, 1.08)),
      craters: Array.from({ length: level + 1 }, () => ({ a: rand(0, 6), d: rand(0, 0.55), s: rand(0.12, 0.25) })),
      rot: rand(0, 6), vr: rand(-0.8, 0.8),
      colors: gold ? GOLD : pick(ROCK_COLORS),
      sq: 0, sqV: 0, sqAng: 0, cool: 0, age: 0,
    };
  },

  spawn() {
    const { W, H } = this.app;
    const gold = Math.random() < 0.08;
    const level = gold ? 2 : Math.random() < 0.65 ? 3 : 2;
    const side = pick(['left', 'right', 'top', 'top']);
    const m = H * 0.15;
    const x = side === 'left' ? -m : side === 'right' ? W + m : rand(0.1, 0.9) * W;
    const y = side === 'top' ? -m : rand(0.05, 0.55) * H;
    const rock = this.makeRock(x, y, level, gold);
    const tx = rand(0.25, 0.75) * W, ty = rand(0.3, 0.7) * H;
    const d = Math.hypot(tx - x, ty - y) || 1, sp = H * rand(0.12, 0.22);
    rock.vx = ((tx - x) / d) * sp;
    rock.vy = ((ty - y) / d) * sp;
    this.rocks.push(rock);
  },

  update(dt, app) {
    const { W, H, body, fx, sfx } = app;
    this.t += dt;
    this.popups.update(dt);
    this.shake.update(dt);
    this.bump = Math.max(0, this.bump - dt * 4);
    this.spawnT -= dt;
    const big = this.rocks.filter((r) => r.level >= 2).length;
    if (this.spawnT <= 0 && big < 6) { this.spawn(); this.spawnT = rand(0.9, 1.8); }

    const fastHands = body.hands.filter((h) => h.speed > H * 0.8);
    const rocks = this.rocks;
    for (let i = rocks.length - 1; i >= 0; i--) {
      const r = rocks[i];
      r.age += dt;
      r.cool = Math.max(0, r.cool - dt);
      // Space has a little drag so pieces don't fly forever.
      const drag = 1 - Math.min(1, dt * 0.25);
      r.vx *= drag; r.vy *= drag;
      fx.push(r, r.level * 0.6);
      r.x += r.vx * dt; r.y += r.vy * dt;
      r.rot += r.vr * dt;
      r.sqV += (-r.sq * 200 - r.sqV * 10) * dt;
      r.sq += r.sqV * dt;

      // Gone once it is well off screen and heading away.
      const off = H * 0.25 + r.r;
      if ((r.x < -off && r.vx <= 0) || (r.x > W + off && r.vx >= 0) || (r.y < -off && r.vy <= 0) || (r.y > H + off && r.vy >= 0)) {
        if (r.age > 1) { rocks.splice(i, 1); continue; }
      }
      if (r.cool > 0) continue;

      // A fast hand right on it smashes it in the hand's direction.
      let smash = null;
      for (const h of fastHands) {
        if (Math.hypot(h.x - r.x, h.y - r.y) < r.r + H * 0.035) { smash = { vx: h.vx, vy: h.vy, x: h.x, y: h.y }; break; }
      }
      // Otherwise the whole body is a bat: it bounces, and smashes if hit hard enough.
      if (!smash) {
        const hit = body.collide(r, r.r * 0.9, 0.7);
        if (hit && hit.impact > 80) {
          const s = Math.min(1, hit.impact / 1500);
          r.sqAng = Math.atan2(hit.ny, hit.nx);
          r.sqV += Math.min(4, hit.impact / 300);
          r.cool = 0.15;
          if (hit.impact > 380) {
            const sp = Math.max(hit.impact, Math.hypot(r.vx, r.vy));
            smash = { vx: hit.nx * sp, vy: hit.ny * sp, x: r.x - hit.nx * r.r, y: r.y - hit.ny * r.r };
          } else {
            sounds.thwack(sfx, s * 0.5);
            fx.burst(r.x - hit.nx * r.r, r.y - hit.ny * r.r, { count: 5, speed: 250, size: 4, colors: r.colors, gravity: 0, life: 0.4 });
          }
        }
      }
      if (smash) {
        rocks.splice(i, 1);
        this.smash(r, smash);
      }
    }

    // Rocks bump into each other.
    for (let i = 0; i < rocks.length; i++) {
      for (let j = i + 1; j < rocks.length; j++) {
        const a = rocks[i], c = rocks[j];
        const dx = c.x - a.x, dy = c.y - a.y, rr = (a.r + c.r) * 0.9;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, ov = rr - d;
        const ma = a.r * a.r, mc = c.r * c.r, tot = ma + mc;
        a.x -= nx * ov * (mc / tot); a.y -= ny * ov * (mc / tot);
        c.x += nx * ov * (ma / tot); c.y += ny * ov * (ma / tot);
        const rv = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
        if (rv < 0) {
          const jimp = (-1.6 * rv) / (1 / ma + 1 / mc);
          a.vx -= (jimp / ma) * nx; a.vy -= (jimp / ma) * ny;
          c.vx += (jimp / mc) * nx; c.vy += (jimp / mc) * ny;
        }
      }
    }
  },

  smash(r, hit) {
    const { fx, sfx, H } = this.app;
    const sp = Math.min(H * 4, Math.hypot(hit.vx, hit.vy));
    const s = Math.min(1, sp / (H * 3));
    const dx = sp > 1 ? hit.vx / sp : 0, dy = sp > 1 ? hit.vy / sp : -1;
    sounds.crunch(sfx, r.level / 2, s);
    this.shake.kick(r.level * H * 0.004 * (0.5 + s));
    this.score++;
    this.bump = 1;
    fx.burst(r.x, r.y, { count: 14 + r.level * 10, speed: 300 + s * 600, size: 3 + r.level * 1.5, colors: [r.colors[0], r.colors[1], '#ffffff'], gravity: 0, life: 0.9, vx: hit.vx * 0.25, vy: hit.vy * 0.25 });
    fx.burst(r.x, r.y, { count: 8, speed: 250, size: 8, colors: ['#ffd60a', '#ff8c1a'], gravity: 0, life: 0.35 });

    if (r.gold) {
      sounds.fanfare(sfx);
      this.score += 4;
      this.popups.add(r.x, r.y, 'Gold! +5', { color: '#ffe66d', size: 1.3 });
      fx.burst(r.x, r.y, { count: 60, speed: 800, size: 7, colors: ['#ffe66d', '#ffd60a', '#fff'], gravity: 0, life: 1.2 });
    } else if (r.level === 3 && s > 0.7) {
      this.popups.add(r.x, r.y, pick(['SMASH!', 'POW!', 'Kaboom!']), { color: '#ff8c1a', size: 1.2 });
    }

    if (r.level <= 1) return;
    // Break into smaller rocks; harder swings send them further.
    const n = r.level === 3 ? 3 : pick([2, 3]);
    for (let k = 0; k < n; k++) {
      const a = Math.atan2(dy, dx) + (k - (n - 1) / 2) * 0.7 + rand(-0.2, 0.2);
      const kid = this.makeRock(r.x + Math.cos(a) * r.r * 0.4, r.y + Math.sin(a) * r.r * 0.4, r.level - 1, r.gold);
      const ksp = H * 0.2 + sp * rand(0.5, 0.8);
      kid.vx = Math.cos(a) * ksp + r.vx * 0.3;
      kid.vy = Math.sin(a) * ksp + r.vy * 0.3;
      kid.vr = rand(-4, 4);
      kid.cool = 0.35;
      this.rocks.push(kid);
    }
  },

  onShockwave() {},

  draw(ctx, app) {
    const { W, H } = app;
    // Twinkling stars drifting slowly down.
    ctx.save();
    ctx.fillStyle = '#fff';
    for (const s of this.stars) {
      const y = ((s.y + this.t * s.sp) % 1) * H;
      ctx.globalAlpha = 0.35 + 0.35 * Math.sin(this.t * 2 + s.ph);
      ctx.fillRect(s.x * W, y, s.s * H / 600, s.s * H / 600);
    }
    ctx.restore();

    ctx.save();
    this.shake.apply(ctx);
    for (const r of this.rocks) {
      ctx.save();
      ctx.translate(r.x, r.y);
      const sq = Math.max(-0.3, Math.min(0.3, r.sq * 0.2));
      ctx.rotate(r.sqAng);
      ctx.scale(1 - sq, 1 + sq);
      ctx.rotate(r.rot - r.sqAng);
      if (r.gold) {
        ctx.shadowColor = 'rgba(255,220,80,0.9)';
        ctx.shadowBlur = r.r * 0.8;
      }
      ctx.beginPath();
      const n = r.shape.length;
      for (let k = 0; k <= n; k++) {
        const a = (k / n) * Math.PI * 2, d = r.r * r.shape[k % n];
        k ? ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d) : ctx.moveTo(Math.cos(a) * d, Math.sin(a) * d);
      }
      ctx.closePath();
      const g = ctx.createRadialGradient(-r.r * 0.35, -r.r * 0.35, r.r * 0.1, 0, 0, r.r * 1.1);
      g.addColorStop(0, lighten(r.colors[0], 0.3));
      g.addColorStop(0.5, r.colors[0]);
      g.addColorStop(1, r.colors[1]);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = Math.max(2, r.r * 0.06);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      for (const c of r.craters) {
        ctx.beginPath();
        ctx.arc(Math.cos(c.a) * c.d * r.r, Math.sin(c.a) * c.d * r.r, c.s * r.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();

    this.popups.draw(ctx, H);
    drawBadge(ctx, app, '☄️', this.score, this.bump);
  },
};

function lighten(h, a) {
  const n = parseInt(h.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgb(${r + (255 - r) * a | 0},${g + (255 - g) * a | 0},${b + (255 - b) * a | 0})`;
}
