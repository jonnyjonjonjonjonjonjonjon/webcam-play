// Shared bits for the hitting games: hand blades, hit sounds, pop-up words,
// a score badge, screen shake and emoji sprites.

import { rand } from '../fx.js';

// ---------------------------------------------------------------------------
// Blades: remember where each hand (and the mouse) has been for a moment, so
// fast swipes can be drawn as a glowing trail and tested against targets.

export class Blades {
  constructor() { this.trails = new Map(); this.t = 0; }

  update(dt, body) {
    this.t += dt;
    const seen = new Set();
    for (const h of body.hands) {
      seen.add(h.id);
      let tr = this.trails.get(h.id);
      if (!tr) { tr = { pts: [], hue: rand(170, 320) }; this.trails.set(h.id, tr); }
      tr.pts.push({ x: h.x, y: h.y, t: this.t, speed: h.speed });
    }
    for (const [id, tr] of this.trails) {
      while (tr.pts.length && this.t - tr.pts[0].t > 0.16) tr.pts.shift();
      if (!seen.has(id) && !tr.pts.length) this.trails.delete(id);
    }
  }

  // Segments moved this frame: [{x0,y0,x1,y1,vx,vy,speed}]
  segments() {
    const out = [];
    for (const tr of this.trails.values()) {
      const n = tr.pts.length;
      if (n < 2) continue;
      const a = tr.pts[n - 2], b = tr.pts[n - 1];
      const dt = Math.max(1 / 120, b.t - a.t);
      const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
      out.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y, vx, vy, speed: Math.max(Math.hypot(vx, vy), b.speed) });
    }
    return out;
  }

  draw(ctx, H, minSpeed) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const tr of this.trails.values()) {
      const p = tr.pts;
      for (let i = 1; i < p.length; i++) {
        const sp = Math.max(p[i].speed, Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y) / Math.max(1 / 120, p[i].t - p[i - 1].t));
        const k = Math.min(1, sp / (minSpeed * 1.5));
        if (k < 0.25) continue;
        const age = (this.t - p[i].t) / 0.16;
        const w = H * 0.022 * (1 - age) * k;
        if (w <= 0.5) continue;
        ctx.strokeStyle = `hsla(${tr.hue},100%,70%,${0.5 * k})`;
        ctx.lineWidth = w * 2.2;
        ctx.beginPath(); ctx.moveTo(p[i - 1].x, p[i - 1].y); ctx.lineTo(p[i].x, p[i].y); ctx.stroke();
        ctx.strokeStyle = `rgba(255,255,255,${0.9 * k})`;
        ctx.lineWidth = w * 0.8;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

// Closest distance from point (px,py) to segment s, and where along it (0..1).
export function segDist(s, px, py) {
  const dx = s.x1 - s.x0, dy = s.y1 - s.y0;
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - s.x0) * dx + (py - s.y0) * dy) / l2));
  return Math.hypot(px - (s.x0 + dx * t), py - (s.y0 + dy * t));
}

// ---------------------------------------------------------------------------
// Sounds, built on the shared synth so no audio files are needed.

export const sounds = {
  slash(sfx, s = 0.5) {
    if (!sfx.allow(6)) return;
    sfx.noiseBurst(0.14, 0.15 + s * 0.3, 3500 + s * 3000, 1.5);
    sfx.tone('sine', 1400 + s * 900, 500, 0.12, 0.05 + s * 0.08);
  },
  splat(sfx, s = 0.5) {
    if (!sfx.allow(6)) return;
    sfx.noiseBurst(0.18, 0.3 + s * 0.3, 700, 0.9, 0.02);
    sfx.tone('sine', 260, 70, 0.16, 0.18 + s * 0.15, 0.02);
  },
  thwack(sfx, s = 0.5) {
    if (!sfx.allow(6)) return;
    sfx.noiseBurst(0.12, 0.4 + s * 0.4, 900 + s * 600, 0.7);
    sfx.tone('triangle', 220 + s * 120, 60, 0.18, 0.25 + s * 0.2);
  },
  crunch(sfx, size = 1, s = 0.5) {
    if (!sfx.allow(6)) return;
    sfx.noiseBurst(0.22 * size, 0.35 + s * 0.35, 500 / size + 300, 0.6);
    sfx.noiseBurst(0.08, 0.25, 2600, 1.2, 0.03);
    sfx.tone('square', 140 / size, 40, 0.15, 0.1 + s * 0.1);
  },
  boom(sfx) {
    if (!sfx.allow(12)) return;
    sfx.noiseBurst(0.6, 0.9, 250, 0.5);
    sfx.tone('sine', 120, 30, 0.6, 0.7);
  },
  eww(sfx) {
    if (!sfx.allow(12)) return;
    sfx.tone('sawtooth', 300, 120, 0.4, 0.12);
    sfx.tone('sawtooth', 240, 90, 0.45, 0.1, 0.05);
  },
  catch(sfx, n = 0) {
    if (!sfx.allow(8)) return;
    const f = 660 * 2 ** (([0, 2, 4, 7, 9, 12][n % 6]) / 12);
    sfx.tone('triangle', f, f * 1.01, 0.18, 0.16);
    sfx.tone('sine', f * 2, f * 2, 0.1, 0.06, 0.03);
  },
  fanfare(sfx) {
    if (!sfx.allow(12)) return;
    [0, 4, 7, 12, 16].forEach((s, i) => sfx.tone('triangle', 392 * 2 ** (s / 12), 392 * 2 ** (s / 12), 0.4, 0.15, i * 0.08));
  },
};

// ---------------------------------------------------------------------------
// Pop-up words ("Combo x3!", "Boom!") that bounce in and float away.

export class Popups {
  constructor() { this.list = []; }
  add(x, y, text, { color = '#fff', size = 1 } = {}) {
    this.list.push({ x, y, text, color, size, t: 0, life: 1.1, rot: rand(-0.15, 0.15) });
    if (this.list.length > 20) this.list.shift();
  }
  update(dt) {
    for (const p of this.list) { p.t += dt; p.y -= dt * 60; }
    this.list = this.list.filter((p) => p.t < p.life);
  }
  draw(ctx, H) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.list) {
      const k = p.t / p.life;
      const pop = k < 0.15 ? 0.4 + (k / 0.15) * 0.8 : 1.2 - Math.min(0.2, (k - 0.15) * 1.5);
      ctx.globalAlpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(pop, pop);
      ctx.font = `800 ${H * 0.06 * p.size}px "Baloo 2", system-ui, sans-serif`;
      ctx.lineWidth = H * 0.012 * p.size;
      ctx.strokeStyle = 'rgba(20,10,40,0.85)';
      ctx.strokeText(p.text, 0, 0);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }
}

// A rounded badge at the top middle showing a friendly running total.
export function drawBadge(ctx, app, icon, value, bump = 0) {
  const { W, H } = app;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const s = 1 + bump * 0.25;
  ctx.translate(W / 2, H * 0.065);
  ctx.scale(s, s);
  ctx.font = `800 ${H * 0.055}px "Baloo 2", system-ui, sans-serif`;
  const text = `${icon} ${value}`;
  const w = ctx.measureText(text).width + H * 0.07;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -H * 0.04, w, H * 0.08, H * 0.04);
  ctx.fillStyle = 'rgba(20,14,50,0.7)';
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(text, 0, H * 0.004);
  ctx.restore();
}

// Screen shake: call kick(amount) on big hits, then wrap drawing in apply().
export class Shake {
  constructor() { this.a = 0; }
  kick(a) { this.a = Math.min(40, this.a + a); }
  update(dt) { this.a *= Math.max(0, 1 - dt * 8); if (this.a < 0.3) this.a = 0; }
  apply(ctx) { if (this.a) ctx.translate(rand(-this.a, this.a), rand(-this.a, this.a)); }
}

// Emoji drawn once onto a small canvas, so they can be rotated, clipped and
// cut in half cheaply. filter is an optional canvas filter (e.g. for rotten fruit).
const spriteCache = new Map();
export function emojiSprite(ch, px = 128, filter = '') {
  const key = ch + px + filter;
  let c = spriteCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  if (filter) g.filter = filter;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${px * 0.82}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
  g.fillText(ch, px / 2, px * 0.54);
  spriteCache.set(key, c);
  return c;
}

// Forget them all (after the graphics chip was reset, they are blank).
export function clearSprites() { spriteCache.clear(); }
