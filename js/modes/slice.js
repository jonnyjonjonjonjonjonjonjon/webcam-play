// Slice it: fruit, pumpkins or presents are thrown up and sliced with fast
// swipes that leave a blade trail. Bombs and rotten ones are best left alone,
// but hitting one is only a short, silly setback.

import { PARTY, rand, pick } from '../fx.js';
import { Blades, segDist, sounds, Popups, drawBadge, Shake, emojiSprite } from './hitkit.js';

const THEMES = [
  { name: 'Fruit salad!', items: ['🍉', '🍊', '🍎', '🍍', '🥝', '🍋', '🍇', '🍑', '🥥', '🍓'] },
  { name: 'Pumpkin smash!', items: ['🎃', '🎃', '🎃', '🍎', '🍬'] },
  { name: 'Present party!', items: ['🎁', '🎁', '🎁', '🍪', '🧁'] },
];
const JUICE = {
  '🍉': '#ff4d6d', '🍊': '#ffa500', '🍎': '#fff1b8', '🍍': '#ffd60a', '🥝': '#8bd346', '🍋': '#fff176',
  '🍇': '#a46be5', '🍑': '#ffb07c', '🥥': '#ffffff', '🍓': '#ff3355', '🎃': '#ff8c1a', '🍬': '#ff8fab',
  '🍪': '#c68642', '🧁': '#ffb3d9',
};
const ROTTEN_FILTER = 'sepia(1) saturate(2.5) hue-rotate(45deg) brightness(0.55)';
const THEME_TIME = 40;

export const slice = {
  id: 'slice',
  title: 'Slice it',
  icon: '🍉',
  color: '#06d6a0',
  hint: 'Swipe fast to slice! Leave the bombs 💣 and rotten fruit alone.',
  handLights: true,

  init(app) {
    this.app = app;
    this.items = [];
    this.pieces = [];
    this.stains = [];
    this.goo = [];
    this.blades = new Blades();
    this.popups = new Popups();
    this.shake = new Shake();
    this.t = 0;
    this.nextThrow = 1;
    this.score = 0;
    this.bump = 0;
    this.combo = { n: 0, t: 0, x: 0, y: 0 };
    this.theme = 0;
    this.themeT = 0;
  },

  resize() {},

  minSpeed() { return this.app.H * 1.1; },

  throwWave() {
    const { W, H } = this.app;
    const n = pick([1, 1, 2, 2, 3, 3, 4]);
    const g = H * 0.8;
    for (let i = 0; i < n; i++) {
      const r = H * rand(0.065, 0.085);
      const x = rand(0.15, 0.85) * W;
      const apex = H * rand(0.12, 0.42);
      const vy = -Math.sqrt(2 * g * (H + r - apex));
      const tFlight = (-vy / g) * 2;
      const tx = rand(0.25, 0.75) * W;
      const vx = (tx - x) / tFlight + rand(-40, 40);
      let kind = 'good';
      const roll = Math.random();
      if (this.t > 6 && roll < 0.12) kind = 'bomb';
      else if (this.t > 6 && roll < 0.22) kind = 'rotten';
      const ch = kind === 'bomb' ? '💣' : kind === 'rotten' ? pick(['🍎', '🍌', '🍐']) : pick(THEMES[this.theme].items);
      this.items.push({
        x, y: H + r + i * r * 0.5, vx, vy, g, r, kind, ch,
        rot: rand(0, 6), vr: rand(-3, 3), age: 0,
        sprite: emojiSprite(ch, 160, kind === 'rotten' ? ROTTEN_FILTER : ''),
        flyPh: rand(0, 6),
      });
    }
    this.nextThrow = rand(1.1, 2.0) + n * 0.15;
  },

  update(dt, app) {
    const { W, H, body, fx, sfx } = app;
    this.t += dt;
    this.themeT += dt;
    if (this.themeT > THEME_TIME) {
      this.themeT = 0;
      this.theme = (this.theme + 1) % THEMES.length;
      this.popups.add(W / 2, H * 0.3, THEMES[this.theme].name, { color: '#ffd60a', size: 1.3 });
      sounds.fanfare(sfx);
    }
    this.nextThrow -= dt;
    if (this.nextThrow <= 0 && this.items.length < 9) this.throwWave();
    this.blades.update(dt, body);
    this.popups.update(dt);
    this.shake.update(dt);
    this.bump = Math.max(0, this.bump - dt * 4);
    this.combo.t -= dt;
    if (this.combo.t <= 0 && this.combo.n) {
      if (this.combo.n >= 3) {
        this.popups.add(this.combo.x, this.combo.y, `Combo x${this.combo.n}!`, { color: '#80ffdb', size: 1.2 });
        sounds.fanfare(sfx);
        this.score += this.combo.n;
        this.bump = 1;
      }
      this.combo.n = 0;
    }

    const segs = this.blades.segments().filter((s) => s.speed > this.minSpeed());
    for (let i = this.items.length - 1; i >= 0; i--) {
      const f = this.items[i];
      f.age += dt;
      f.vy += f.g * dt;
      fx.push(f, 1.5);
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.rot += f.vr * dt;
      if (f.kind === 'bomb' && Math.random() < dt * 30) {
        const a = f.rot - 0.9;
        fx.burst(f.x + Math.cos(a) * f.r * 0.75, f.y + Math.sin(a) * f.r * 0.75, { count: 1, speed: 120, size: 3, colors: ['#ffd60a', '#ff8c1a', '#fff'], life: 0.3, gravity: -100 });
      }
      if (f.y > H + f.r * 3 && f.vy > 0) { this.items.splice(i, 1); continue; }
      if (f.age < 0.15) continue;

      // A fast swipe through it slices it.
      let cut = null;
      for (const s of segs) {
        if (segDist(s, f.x, f.y) < f.r + H * 0.03) { cut = { vx: s.vx, vy: s.vy, speed: s.speed }; break; }
      }
      // Backup for when hand tracking blurs: a fast-moving arm or leg right on it.
      // Only arms and legs count, so a still head or body next to a moving arm doesn't slice.
      if (!cut && f.y < H - f.r && body.sample(f.x, f.y) > 0.5 && body.motionAt(f.x, f.y) > 0.5) {
        const [vx, vy] = body.velocityAt(f.x, f.y, f.r + H * 0.08, true);
        const sp = Math.hypot(vx, vy);
        if (sp > this.minSpeed() * 0.8) cut = { vx, vy, speed: sp };
      }
      if (!cut) continue;
      this.items.splice(i, 1);
      this.hit(f, cut);
    }

    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i];
      p.vy += p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.rot += p.vr * dt;
      p.age += dt;
      if (p.y > H + p.r * 3 || p.age > 4) this.pieces.splice(i, 1);
    }
    for (const s of this.stains) { s.age += dt; s.drip += dt * s.dripV; }
    this.stains = this.stains.filter((s) => s.age < 4);
    for (const g of this.goo) { g.age += dt; g.y += dt * g.slide; }
    this.goo = this.goo.filter((g) => g.age < 3.5);
  },

  hit(f, cut) {
    const { fx, sfx, H, W } = this.app;
    const s = Math.min(1, (cut.speed - this.minSpeed() * 0.8) / (H * 3));
    const a = Math.atan2(cut.vy, cut.vx);

    if (f.kind === 'bomb') {
      sounds.boom(sfx);
      this.shake.kick(H * 0.035);
      fx.burst(f.x, f.y, { count: 60, speed: 900, size: 9, colors: ['#ffd60a', '#ff8c1a', '#ff4d6d', '#fff'], life: 0.7, gravity: 200 });
      fx.burst(f.x, f.y, { count: 30, speed: 300, size: 18, colors: ['#555', '#777', '#999'], life: 1.4, gravity: -120 });
      this.popups.add(f.x, f.y, pick(['BOOM!', 'KABOOM!', 'Oops!']), { color: '#ff8c1a', size: 1.5 });
      this.combo.n = 0;
      // Blast everything else away: a funny setback rather than a loss.
      for (const o of this.items) {
        const dx = o.x - f.x, dy = o.y - f.y, d = Math.hypot(dx, dy) || 1;
        o.vx += (dx / d) * H * 1.5; o.vy += (dy / d) * H * 1.5 - H * 0.3; o.vr += rand(-8, 8);
      }
      this.splitHalves(f, a, H * 0.6, 0.5);
      return;
    }

    if (f.kind === 'rotten') {
      sounds.eww(sfx);
      sounds.splat(sfx, 0.8);
      this.popups.add(f.x, f.y, pick(['Eww!', 'Yuck!', 'Stinky!']), { color: '#a7d34a', size: 1.3 });
      fx.burst(f.x, f.y, { count: 35, speed: 600, size: 8, colors: ['#6b8e23', '#8fbc3a', '#556b2f'], gravity: 700 });
      for (let k = 0; k < 6; k++) this.goo.push({ x: rand(0.1, 0.9) * W, y: rand(0.1, 0.7) * H, r: H * rand(0.06, 0.13), age: 0, slide: H * rand(0.03, 0.08), seed: Math.random() * 100 });
      this.combo.n = 0;
      this.splitHalves(f, a, 150, 1);
      return;
    }

    // Good slice.
    this.score++;
    this.bump = 1;
    this.combo.n++;
    this.combo.t = 0.45;
    this.combo.x = f.x; this.combo.y = f.y - f.r;
    sounds.slash(sfx, s);
    const present = f.ch === '🎁';
    if (present) {
      sfx.chime();
      fx.burst(f.x, f.y, { count: 50, speed: 700 + s * 500, size: 7, shape: 'rect', gravity: 500 });
    } else {
      sounds.splat(sfx, s);
      const juice = JUICE[f.ch] || pick(PARTY);
      fx.burst(f.x, f.y, { count: 20 + (s * 25 | 0), speed: 350 + s * 700, size: 6, colors: [juice, juice, '#fff'], gravity: 900, vx: cut.vx * 0.15, vy: cut.vy * 0.15 });
      this.stains.push({ x: f.x, y: f.y, r: f.r * (1 + s * 0.6), color: juice, age: 0, drip: 0, dripV: H * rand(0.02, 0.05), seed: Math.random() * 100 });
    }
    this.splitHalves(f, a, 140 + s * 500, 1);
  },

  splitHalves(f, a, sep, gScale) {
    const nx = -Math.sin(a), ny = Math.cos(a);
    for (const side of [1, -1]) {
      this.pieces.push({
        x: f.x, y: f.y, r: f.r, sprite: f.sprite, rot: f.rot, cut: a - f.rot, side,
        vx: f.vx * 0.4 + nx * sep * side + Math.cos(a) * sep * 0.3,
        vy: Math.min(f.vy * 0.4, 0) + ny * sep * side - 120,
        vr: side * rand(2, 6), g: f.g * 1.3 * gScale, age: 0,
      });
    }
  },

  onShockwave() {},

  draw(ctx, app) {
    const { H } = app;
    ctx.save();
    this.shake.apply(ctx);

    // Juice stains left behind on the screen.
    for (const s of this.stains) {
      const a = Math.max(0, 1 - s.age / 4) * 0.4;
      ctx.globalAlpha = a;
      ctx.fillStyle = s.color;
      blob(ctx, s.x, s.y, s.r, s.seed);
      // A couple of drips running down.
      for (const k of [-0.35, 0.2]) {
        const len = s.r * 0.5 + s.drip * (1 + k);
        ctx.fillRect(s.x + k * s.r - s.r * 0.05, s.y, s.r * 0.1, len);
        ctx.beginPath(); ctx.arc(s.x + k * s.r, s.y + len, s.r * 0.08, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    for (const p of this.pieces) {
      const sz = p.r * 2.3;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.save();
      ctx.rotate(p.cut);
      ctx.beginPath();
      ctx.rect(-sz, p.side > 0 ? 0 : -sz, sz * 2, sz);
      ctx.restore();
      ctx.clip();
      ctx.globalAlpha = Math.min(1, 4 - p.age);
      ctx.drawImage(p.sprite, -sz / 2, -sz / 2, sz, sz);
      ctx.restore();
    }

    for (const f of this.items) {
      const sz = f.r * 2.3;
      ctx.save();
      ctx.translate(f.x, f.y);
      if (f.kind === 'rotten') {
        // Stink lines and a couple of flies.
        ctx.strokeStyle = 'rgba(160,210,80,0.7)';
        ctx.lineWidth = H * 0.005;
        for (let k = -1; k <= 1; k++) {
          ctx.beginPath();
          for (let j = 0; j <= 8; j++) {
            const yy = -f.r * 1.1 - j * f.r * 0.08;
            const xx = k * f.r * 0.4 + Math.sin(j * 0.9 + this.t * 6 + k) * f.r * 0.1;
            j ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy);
          }
          ctx.stroke();
        }
        ctx.fillStyle = '#111';
        for (let k = 0; k < 2; k++) {
          const a = this.t * (5 + k * 2) + f.flyPh + k * 3;
          ctx.beginPath(); ctx.arc(Math.cos(a) * f.r * 1.2, Math.sin(a * 1.3) * f.r * 0.8 - f.r * 0.3, H * 0.006, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (f.kind === 'bomb') {
        const pulse = 0.5 + 0.5 * Math.sin(this.t * 12);
        ctx.fillStyle = `rgba(255,60,60,${0.18 + pulse * 0.2})`;
        ctx.beginPath(); ctx.arc(0, 0, f.r * 1.25, 0, Math.PI * 2); ctx.fill();
      }
      ctx.rotate(f.rot);
      ctx.drawImage(f.sprite, -sz / 2, -sz / 2, sz, sz);
      ctx.restore();
    }

    this.blades.draw(ctx, H, this.minSpeed());

    // Rotten goo splats over the screen, sliding down and fading.
    for (const g of this.goo) {
      const a = Math.min(1, (3.5 - g.age) / 1.2) * 0.75;
      ctx.globalAlpha = a;
      ctx.fillStyle = '#7da832';
      blob(ctx, g.x, g.y, g.r, g.seed);
      ctx.fillStyle = 'rgba(230,255,180,0.5)';
      ctx.beginPath(); ctx.arc(g.x - g.r * 0.3, g.y - g.r * 0.3, g.r * 0.18, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    this.popups.draw(ctx, H);
    drawBadge(ctx, app, '🔪', this.score, this.bump);
  },
};

// A soft splat: a lumpy middle with droplets thrown around it.
function blob(ctx, x, y, r, seed) {
  const n = 10;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 0.78 + 0.2 * Math.sin(seed * 3.1 + i * 2.7);
    pts.push([x + Math.cos(a) * r * k, y + Math.sin(a) * r * k]);
  }
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const p = pts[i % n], q = pts[(i + 1) % n];
    const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
    i ? ctx.quadraticCurveTo(p[0], p[1], mx, my) : ctx.moveTo(mx, my);
  }
  ctx.closePath();
  for (let i = 0; i < 7; i++) {
    const a = seed * 1.7 + i * 0.9 + Math.sin(seed + i) * 0.5;
    const d = r * (1.05 + 0.35 * Math.abs(Math.sin(seed * 2.3 + i * 1.3)));
    const dr = r * (0.08 + 0.12 * Math.abs(Math.sin(seed * 0.9 + i * 2.1)));
    ctx.moveTo(x + Math.cos(a) * d + dr, y + Math.sin(a) * d);
    ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, dr, 0, Math.PI * 2);
  }
  ctx.fill();
}
