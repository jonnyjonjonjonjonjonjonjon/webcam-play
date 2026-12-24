// Whole-body filters: skeleton / robot, and elemental bodies (fire, water,
// lightning, stars). Uses the pose skeleton and the body mask.

import { maskCanvas, bodyEdges, ellipse } from './util.js';
import { rand, pick } from '../fx.js';

// ---------------------------------------------------------------------------
// Skeleton x-ray and robot suit. Clap to switch.

const LIMBS = [[11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];

export function makeSkeleton() {
  return {
    id: 'skeleton', title: 'Skeleton & robot', icon: '💀', color: '#e0fbfc',
    hint: 'X-ray vision! Clap (or pick at the bottom) to turn into a robot.',
    videoDim: 0.55,
    styles: [{ label: 'Skeleton', icon: '💀' }, { label: 'Robot', icon: '🤖' }],
    init(app) { this.app = app; this.robot = false; this.t = 0; },
    styleIndex() { return this.robot ? 1 : 0; },
    setStyle(i) { if ((i === 1) !== this.robot) this.toggle(); },
    onShockwave() {
      this.toggle();
      this.app.say(this.robot ? 'Robot suit! 🤖' : 'Skeleton x-ray! 💀');
    },
    toggle() {
      this.robot = !this.robot;
      const s = this.app.sfx;
      if (s.allow(4)) { if (this.robot) { s.tone('square', 220, 440, 0.12, 0.15); s.tone('square', 440, 330, 0.15, 0.15, 0.12); } else { s.noiseBurst(0.25, 0.4, 3000, 3); s.noiseBurst(0.2, 0.4, 2500, 3, 0.12); } }
    },
    update(dt, app, ppl) { this.ppl = ppl; this.t += dt; },
    draw(ctx, app) {
      const { W, H } = app;
      if (!this.robot) {
        // x-ray tint and a faint glowing body
        ctx.save();
        ctx.fillStyle = 'rgba(0,40,70,0.55)';
        ctx.fillRect(0, 0, W, H);
        if (app.tracker.ready) {
          ctx.globalAlpha = 0.35;
          ctx.globalCompositeOperation = 'lighter';
          ctx.imageSmoothingEnabled = true;
          const b = app.body, m = maskCanvas(app, 0.2, 0.8);
          ctx.filter = 'none';
          ctx.drawImage(tint(m, '#2ec4ff'), b.ox, b.oy, b.dw, b.dh);
        }
        ctx.restore();
      }
      for (const p of this.ppl || []) (this.robot ? drawRobot : drawSkeleton)(ctx, p, this.t);
    },
  };
}

// Colour a white alpha mask (cached per colour).
const tintCache = new Map();
function tint(mask, color) {
  let c = tintCache.get(color);
  if (!c) { c = document.createElement('canvas'); tintCache.set(color, c); }
  if (c.width !== mask.width || c.height !== mask.height) { c.width = mask.width; c.height = mask.height; }
  const g = c.getContext('2d');
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, c.width, c.height);
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

const ok = (...pts) => pts.every((p) => p.vis > 0.35);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, vis: Math.min(a.vis, b.vis) });
const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

function sizeOf(P) {
  const sw = Math.hypot(P[11].x - P[12].x, P[11].y - P[12].y);
  const head = P[2].vis > 0.3 && P[5].vis > 0.3 ? Math.hypot(P[2].x - P[5].x, P[2].y - P[5].y) * 3.2 : 0;
  return Math.max(sw, head, 30);
}

function bone(ctx, a, b, w) {
  ctx.lineWidth = w;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  // knobbly ends
  const ang = Math.atan2(b.y - a.y, b.x - a.x), nx = -Math.sin(ang) * w * 0.45, ny = Math.cos(ang) * w * 0.45;
  for (const e of [a, b]) {
    ellipse(ctx, e.x + nx, e.y + ny, w * 0.55, w * 0.55); ctx.fill();
    ellipse(ctx, e.x - nx, e.y - ny, w * 0.55, w * 0.55); ctx.fill();
  }
}

// Drawn twice: a wide faint blue copy first makes the glow (a blur on every bone is slow).
function drawSkeleton(ctx, p, t) {
  if (!p.pts) return;
  bones(ctx, p, t, true);
  bones(ctx, p, t, false);
}

function bones(ctx, p, t, glow) {
  const P = p.pts, s = sizeOf(P), w = s * (glow ? 0.12 : 0.07);
  ctx.save();
  ctx.lineCap = 'round';
  if (glow) ctx.globalAlpha = 0.35;
  ctx.strokeStyle = ctx.fillStyle = glow ? '#78dcff' : '#f4f9ff';
  const sh = ok(P[11], P[12]) ? mid(P[11], P[12]) : null;
  const hip = ok(P[23], P[24]) ? mid(P[23], P[24]) : null;
  // Limbs
  for (const [a, b] of LIMBS) if (ok(P[a], P[b])) bone(ctx, P[a], P[b], w);
  // Fingers and toes
  ctx.lineWidth = w * 0.3;
  for (const [wr, tips] of [[15, [17, 19, 21]], [16, [18, 20, 22]], [27, [29, 31]], [28, [30, 32]]]) {
    if (!ok(P[wr])) continue;
    for (const k of tips) if (P[k].vis > 0.3) { ctx.beginPath(); ctx.moveTo(P[wr].x, P[wr].y); ctx.lineTo(P[k].x, P[k].y); ctx.stroke(); }
  }
  if (sh) {
    // Collar bones
    bone(ctx, P[11], P[12], w * 0.6);
    if (hip) {
      // Spine with vertebrae
      ctx.lineWidth = w * 0.45;
      ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.lineTo(hip.x, hip.y); ctx.stroke();
      for (let i = 1; i < 9; i++) { const q = lerp(sh, hip, i / 9); ellipse(ctx, q.x, q.y, w * 0.45, w * 0.3); ctx.fill(); }
      // Ribs: curved pairs down the upper half of the chest
      const half = Math.hypot(P[11].x - P[12].x, P[11].y - P[12].y) / 2;
      const ang = Math.atan2(P[11].y - P[12].y, P[11].x - P[12].x);
      ctx.lineWidth = w * 0.32;
      for (let i = 0; i < 5; i++) {
        const q = lerp(sh, hip, 0.12 + i * 0.1), r = half * (0.85 - i * 0.07);
        ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(ang);
        for (const side of [-1, 1]) {
          ctx.beginPath(); ctx.moveTo(0, 0);
          ctx.quadraticCurveTo(side * r * 1.05, -r * 0.05, side * r * 0.8, r * 0.35);
          ctx.stroke();
        }
        ctx.restore();
      }
      // Pelvis
      ctx.lineWidth = w * 0.5;
      ctx.beginPath();
      ctx.moveTo(P[23].x, P[23].y);
      ctx.quadraticCurveTo(hip.x, hip.y - s * 0.25, P[24].x, P[24].y);
      ctx.quadraticCurveTo(hip.x, hip.y + s * 0.15, P[23].x, P[23].y);
      ctx.stroke();
    }
  }
  // Skull
  const f = p.face;
  if (f) {
    ctx.save();
    ctx.translate(f.cx, f.cy);
    ctx.rotate(f.angle);
    const r = Math.max(f.size * 0.5, s * 0.3) * (glow ? 1.06 : 1);
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.15, r * 0.95, r * 1.0, 0, Math.PI * 0.95, Math.PI * 2.05);
    ctx.lineTo(r * 0.55, r * 0.75);
    ctx.lineTo(-r * 0.55, r * 0.75);
    ctx.closePath();
    ctx.fill();
    if (glow) { ctx.restore(); ctx.restore(); return; }
    ctx.fillStyle = '#08131f';
    const jaw = Math.sin(t * 6) * 0.04 * r;
    for (const side of [-1, 1]) { ellipse(ctx, side * r * 0.36, -r * 0.12, r * 0.24, r * 0.27); ctx.fill(); }
    ctx.beginPath(); ctx.moveTo(0, r * 0.15); ctx.lineTo(-r * 0.1, r * 0.35); ctx.lineTo(r * 0.1, r * 0.35); ctx.closePath(); ctx.fill();
    // teeth
    ctx.strokeStyle = '#08131f'; ctx.lineWidth = r * 0.04;
    ctx.beginPath(); ctx.moveTo(-r * 0.45, r * 0.55 + jaw); ctx.lineTo(r * 0.45, r * 0.55 + jaw); ctx.stroke();
    for (let i = -3; i <= 3; i++) { ctx.beginPath(); ctx.moveTo(i * r * 0.12, r * 0.45 + jaw); ctx.lineTo(i * r * 0.12, r * 0.68 + jaw); ctx.stroke(); }
    ctx.restore();
  }
  ctx.restore();
}

function metal(ctx, a, b, w) {
  ctx.lineWidth = w;
  ctx.strokeStyle = '#4b5563';
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  ctx.lineWidth = w * 0.7;
  ctx.strokeStyle = '#b8c4d6';
  ctx.stroke();
  ctx.lineWidth = w * 0.18;
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.beginPath(); ctx.moveTo(a.x - w * 0.15, a.y - w * 0.15); ctx.lineTo(b.x - w * 0.15, b.y - w * 0.15); ctx.stroke();
}

function bolt(ctx, q, r, t) {
  ctx.fillStyle = '#374151';
  ellipse(ctx, q.x, q.y, r, r); ctx.fill();
  ctx.fillStyle = '#ffd60a';
  ellipse(ctx, q.x, q.y, r * 0.45, r * 0.45); ctx.fill();
}

function drawRobot(ctx, p, t) {
  if (!p.pts) return;
  const P = p.pts, s = sizeOf(P), w = s * 0.16;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Torso: a chest box between shoulders and hips
  if (ok(P[11], P[12], P[23], P[24])) {
    ctx.fillStyle = '#9aa8bd';
    ctx.strokeStyle = '#374151';
    ctx.lineWidth = s * 0.03;
    ctx.beginPath();
    ctx.moveTo(P[11].x, P[11].y); ctx.lineTo(P[12].x, P[12].y); ctx.lineTo(P[24].x, P[24].y); ctx.lineTo(P[23].x, P[23].y);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    // chest panel with blinking lights
    const c = mid(mid(P[11], P[12]), mid(P[23], P[24]));
    const pw = s * 0.45, ph = s * 0.3;
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(c.x - pw / 2, c.y - ph * 0.9, pw, ph);
    const cols = ['#ff4d6d', '#06d6a0', '#ffd60a', '#4cc9f0'];
    for (let i = 0; i < 4; i++) {
      const on = Math.sin(t * 5 + i * 1.7 + p.id) > 0;
      ctx.fillStyle = on ? cols[i] : '#374151';
      ellipse(ctx, c.x - pw * 0.33 + i * pw * 0.22, c.y - ph * 0.55, s * 0.035, s * 0.035); ctx.fill();
    }
    ctx.fillStyle = '#4cc9f0';
    ctx.fillRect(c.x - pw * 0.4, c.y - ph * 0.3, pw * 0.8 * (0.5 + 0.5 * Math.sin(t * 2 + p.id)), ph * 0.12);
  }
  for (const [a, b] of LIMBS) if (ok(P[a], P[b])) metal(ctx, P[a], P[b], w);
  for (const i of [11, 12, 13, 14, 23, 24, 25, 26]) if (ok(P[i])) bolt(ctx, P[i], w * 0.45, t);
  // Claw hands and boots
  for (const i of [15, 16]) if (ok(P[i])) {
    ctx.fillStyle = '#6b7280'; ellipse(ctx, P[i].x, P[i].y, w * 0.6, w * 0.6); ctx.fill();
    ctx.strokeStyle = '#374151'; ctx.lineWidth = w * 0.15; ctx.stroke();
  }
  for (const i of [27, 28]) if (ok(P[i])) { ctx.fillStyle = '#374151'; ctx.fillRect(P[i].x - w * 0.7, P[i].y - w * 0.3, w * 1.4, w * 0.8); }
  // Boxy head
  const f = p.face;
  if (f) {
    ctx.save();
    ctx.translate(f.cx, f.cy);
    ctx.rotate(f.angle);
    const r = Math.max(f.size * 0.6, s * 0.36);
    ctx.fillStyle = '#b8c4d6'; ctx.strokeStyle = '#374151'; ctx.lineWidth = r * 0.06;
    roundBox(ctx, -r, -r * 1.05, r * 2, r * 1.9, r * 0.25); ctx.fill(); ctx.stroke();
    // antenna
    ctx.beginPath(); ctx.moveTo(0, -r * 1.05); ctx.lineTo(0, -r * 1.45); ctx.stroke();
    ctx.fillStyle = Math.sin(t * 8) > 0 ? '#ff4d6d' : '#ffd60a';
    ellipse(ctx, 0, -r * 1.5, r * 0.12, r * 0.12); ctx.fill();
    // ears
    ctx.fillStyle = '#6b7280';
    for (const side of [-1, 1]) { ctx.fillRect(side > 0 ? r : -r * 1.18, -r * 0.4, r * 0.18, r * 0.6); }
    // visor eyes
    ctx.fillStyle = '#111827';
    roundBox(ctx, -r * 0.75, -r * 0.55, r * 1.5, r * 0.5, r * 0.2); ctx.fill();
    ctx.fillStyle = '#4cc9f0';
    ctx.shadowColor = '#4cc9f0'; ctx.shadowBlur = r * 0.4;
    const look = Math.sin(t * 1.5) * r * 0.08;
    for (const side of [-1, 1]) { ellipse(ctx, side * r * 0.35 + look, -r * 0.3, r * 0.15, r * 0.13); ctx.fill(); }
    ctx.shadowBlur = 0;
    // mouth grille
    ctx.fillStyle = '#374151';
    roundBox(ctx, -r * 0.5, r * 0.3, r, r * 0.3, r * 0.08); ctx.fill();
    ctx.strokeStyle = '#9aa8bd'; ctx.lineWidth = r * 0.04;
    for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(-r * 0.5 + i * r * 0.2, r * 0.32); ctx.lineTo(-r * 0.5 + i * r * 0.2, r * 0.58); ctx.stroke(); }
    ctx.restore();
  }
  ctx.restore();
}

function roundBox(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Elemental bodies: your silhouette becomes fire, water, lightning or a
// window into space, trailing sparks as you move. Clap to change element.

const ELEMENTS = [
  { name: 'Fire', emoji: '🔥', sparks: ['#ff4d00', '#ff8c1a', '#ffd60a', '#fff3b0'], up: -1 },
  { name: 'Water', emoji: '🌊', sparks: ['#4cc9f0', '#90e0ef', '#caf0f8', '#ffffff'], up: 1 },
  { name: 'Lightning', emoji: '⚡', sparks: ['#ffffff', '#bde0fe', '#a2d2ff', '#e0aaff'], up: 0 },
  { name: 'Stars', emoji: '✨', sparks: ['#ffffff', '#ffd60a', '#e0aaff', '#80ffdb'], up: 0 },
];

export function makeElements() {
  return {
    id: 'elements', title: 'Elemental bodies', icon: '🔥', color: '#ff6b35',
    hint: 'You are made of fire! Clap, or pick an element at the bottom.',
    videoDim: 0.82,
    styles: ELEMENTS.map((e) => ({ label: e.name, icon: e.emoji })),
    styleIndex() { return this.el; },
    setStyle(i) { this.el = i; },
    init(app) {
      this.app = app;
      this.el = 0;
      this.t = 0;
      this.parts = [];
      this.fill = document.createElement('canvas');
      this.fillCtx = this.fill.getContext('2d');
      this.stars = [];
      this.bolts = [];
      this.boltT = 0;
    },
    onShockwave() {
      this.el = (this.el + 1) % ELEMENTS.length;
      const E = ELEMENTS[this.el];
      this.app.say(`${E.emoji} ${E.name}!`);
    },
    update(dt, app) {
      this.t += dt;
      const E = ELEMENTS[this.el], { H } = app;
      if (!app.tracker.ready) return;
      const edges = bodyEdges(app);
      this.edges = edges;
      // Sparks: a few from anywhere on the outline, more where the body is moving.
      if (edges.length) {
        const n = Math.min(14, 2 + edges.length * 0.004);
        for (let i = 0; i < n; i++) this.spawn(pick(edges), E, H, 0.3);
        for (let i = 0; i < 30; i++) {
          const e = pick(edges);
          if (e.motion > 0.25) this.spawn(e, E, H, e.motion);
        }
      }
      if (this.parts.length > 500) this.parts.splice(0, this.parts.length - 500);
      for (const q of this.parts) {
        q.life -= dt;
        q.vy += q.g * dt;
        q.vx *= 1 - dt * 1.5;
        q.x += q.vx * dt; q.y += q.vy * dt;
      }
      this.parts = this.parts.filter((q) => q.life > 0);
      // Lightning: zaps between nearby points on the outline.
      if (E.name === 'Lightning' && edges.length > 10) {
        this.boltT -= dt;
        if (this.boltT <= 0) {
          this.boltT = rand(0.04, 0.12);
          const a = pick(edges);
          let b = pick(edges);
          for (let k = 0; k < 8 && Math.hypot(a.x - b.x, a.y - b.y) > H * 0.35; k++) b = pick(edges);
          this.bolts.push({ pts: jag(a, b, H * 0.04), life: 0.15 });
          if (Math.random() < 0.15 && app.sfx.allow(3)) app.sfx.noiseBurst(0.08, 0.12, 4000, 2);
        }
      }
      for (const b of this.bolts) b.life -= dt;
      this.bolts = this.bolts.filter((b) => b.life > 0);
      // Stars: fixed points on screen, only seen through the body.
      if (E.name === 'Stars' && this.stars.length < 220) {
        for (let i = 0; i < 220; i++) this.stars.push({ x: rand(0, app.W), y: rand(0, app.H), r: rand(0.6, 2.2) * H / 700, ph: rand(0, 6) });
      }
    },
    spawn(e, E, H, k) {
      const sp = H * (0.05 + k * 0.4);
      this.parts.push({
        x: e.x, y: e.y,
        vx: e.nx * sp * 2 + rand(-1, 1) * H * 0.05,
        vy: e.ny * sp * 2 + rand(-1, 1) * H * 0.05 + E.up * H * 0.15,
        g: E.up * H * 0.5, life: rand(0.4, 1.1), max: 1.1,
        size: H * rand(0.003, 0.009) * (1 + k), color: pick(E.sparks),
      });
    },
    draw(ctx, app) {
      if (!app.tracker.ready) return;
      const E = ELEMENTS[this.el], b = app.body, t = this.t;
      const m = app.tracker.mask, gw = app.tracker.gw, gh = app.tracker.gh;
      // Paint the body fill at the mask's resolution, then stretch it over the screen.
      const c = this.fill;
      if (c.width !== gw || c.height !== gh) { c.width = gw; c.height = gh; this.img = this.fillCtx.createImageData(gw, gh); }
      const d = this.img.data;
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const i = y * gw + x, a = Math.max(0, Math.min(1, (m[i] - 0.3) * 2.5));
        let r, g, bl;
        if (E.name === 'Fire') {
          const n = 0.5 + 0.25 * Math.sin(x * 0.35 + t * 4 + Math.sin(y * 0.2 + t * 3)) + 0.25 * Math.sin(y * 0.45 + t * 9 + x * 0.1);
          const h = Math.min(1, n * 0.8 + (1 - y / gh) * 0.1 + (m[i] > 0.95 ? 0.15 : 0));
          r = 255; g = 60 + h * 190; bl = h > 0.8 ? (h - 0.8) * 900 : 20;
        } else if (E.name === 'Water') {
          const n = Math.sin(x * 0.4 + t * 2 + Math.sin(y * 0.3 - t * 1.5) * 2) * Math.sin(y * 0.35 + t * 1.7);
          const c2 = Math.pow(Math.max(0, n), 3);
          r = 20 + c2 * 200; g = 110 + c2 * 145; bl = 220 + c2 * 35;
        } else if (E.name === 'Lightning') {
          const f = Math.random() < 0.02 ? 1 : 0.55 + 0.15 * Math.sin(t * 40 + y * 0.3);
          r = 120 * f; g = 180 * f; bl = 255 * f;
        } else {
          const n = 0.5 + 0.5 * Math.sin(x * 0.08 + y * 0.05 + t * 0.4);
          r = 25 + n * 60; g = 10 + n * 15; bl = 70 + n * 80;
        }
        d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = bl; d[i * 4 + 3] = a * 235;
      }
      this.fillCtx.putImageData(this.img, 0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      // soft glow first, then the body itself
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.35;
      const grow = 0.03;
      ctx.drawImage(c, b.ox - b.dw * grow / 2, b.oy - b.dh * grow / 2, b.dw * (1 + grow), b.dh * (1 + grow));
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = E.name === 'Stars' ? 'source-over' : 'lighter';
      ctx.drawImage(c, b.ox, b.oy, b.dw, b.dh);
      // stars inside the body
      if (E.name === 'Stars') {
        ctx.globalCompositeOperation = 'lighter';
        for (const s of this.stars) {
          if (!app.body.inside(s.x, s.y)) continue;
          const tw = 0.5 + 0.5 * Math.sin(t * 3 + s.ph);
          ctx.fillStyle = `rgba(255,255,255,${0.4 + tw * 0.6})`;
          ellipse(ctx, s.x, s.y, s.r * (1 + tw), s.r * (1 + tw)); ctx.fill();
        }
      }
      // sparks
      ctx.globalCompositeOperation = 'lighter';
      for (const q of this.parts) {
        ctx.globalAlpha = Math.min(1, q.life * 2);
        ctx.fillStyle = q.color;
        if (E.name === 'Stars' && q.size > app.H * 0.008) star(ctx, q.x, q.y, q.size * 1.4);
        else { ellipse(ctx, q.x, q.y, q.size, q.size); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
      // lightning bolts
      for (const bo of this.bolts) {
        ctx.strokeStyle = `rgba(220,235,255,${bo.life / 0.15})`;
        ctx.lineWidth = app.H * 0.004;
        ctx.shadowColor = '#a2d2ff'; ctx.shadowBlur = app.H * 0.02;
        ctx.beginPath();
        bo.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
      }
      ctx.restore();
    },
  };
}

function jag(a, b, amp) {
  const pts = [a];
  const n = 7;
  for (let i = 1; i < n; i++) {
    const k = i / n;
    pts.push({ x: a.x + (b.x - a.x) * k + rand(-amp, amp), y: a.y + (b.y - a.y) * k + rand(-amp, amp) });
  }
  pts.push(b);
  return pts;
}

function star(ctx, x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2, rr = i % 2 ? r * 0.45 : r;
    i ? ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
}
