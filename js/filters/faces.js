// Face filters: animal faces, funhouse heads and face swap.
// Faces come from the pose tracker's head points (nose, eyes, ears, mouth corners),
// so they work from a couple of metres away, not just close up.

import { drawVideo, ellipse, say } from './util.js';

// ---------------------------------------------------------------------------
// Animal faces: ears, nose and whiskers on everyone. Both hands up = ROAR.

const ANIMALS = [
  { name: 'cat', icon: '🐱', ears: 'pointy', fur: '#ffb347', inner: '#ff8fab', nose: '#ff6b9a', whiskers: true, word: 'MEOW!', emoji: '🐾' },
  { name: 'tiger', icon: '🐯', ears: 'round', fur: '#ff8c1a', inner: '#fff1d6', nose: '#4a2a1a', whiskers: true, stripes: true, word: 'ROAR!', emoji: '🔥' },
  { name: 'bunny', icon: '🐰', ears: 'long', fur: '#f6f0ff', inner: '#ffb3d1', nose: '#ff7aa8', whiskers: true, teeth: true, word: 'BOING!', emoji: '🥕' },
  { name: 'dog', icon: '🐶', ears: 'floppy', fur: '#a0673a', inner: '#7a4a26', nose: '#1d1d1d', tongue: true, word: 'WOOF!', emoji: '🦴' },
  { name: 'bear', icon: '🐻', ears: 'round', fur: '#7b4b2a', inner: '#d9a27a', nose: '#2a1a10', word: 'GRRR!', emoji: '🍯' },
  { name: 'fox', icon: '🦊', ears: 'pointy', fur: '#ff6a1a', inner: '#fff', nose: '#1d1d1d', whiskers: true, word: 'YIP!', emoji: '🍂' },
];

export function makeAnimals() {
  return {
    id: 'animals', title: 'Animal faces', icon: '🐱', color: '#ffb347',
    faces: true,
    hint: 'Raise both hands up high to ROAR! Pick an animal at the bottom, or clap to swap.',
    videoDim: 0,
    // 'Mix' gives everyone a different animal; the others put everyone in the same one.
    styles: [{ label: 'Mix', icon: '🎲' }, ...ANIMALS.map((a) => ({ label: a.name[0].toUpperCase() + a.name.slice(1), icon: a.icon }))],
    init(app) { this.app = app; this.shift = 0; this.only = -1; this.roars = new Map(); this.bubbles = []; },
    styleIndex() { return this.only + 1; },
    setStyle(i) { this.only = i - 1; this.app.sfx.select(); },
    onShockwave() {
      if (this.only < 0) this.shift++; else this.only = (this.only + 1) % ANIMALS.length;
      this.app.sfx.select();
    },
    update(dt, app, ppl) {
      this.ppl = ppl;
      const now = performance.now();
      for (const p of ppl) {
        const f = p.face;
        if (!f) continue;
        const P = p.pts;
        if (!P) continue;
        // Both wrists above the top of the head.
        const top = f.ey - f.size * 0.6;
        const up = P[15].vis > 0.4 && P[16].vis > 0.4 && P[15].y < top && P[16].y < top;
        const last = this.roars.get(p.id) || 0;
        if (up && now - last > 1500) {
          this.roars.set(p.id, now);
          const a = this.animalFor(p);
          this.bubbles.push({ x: f.mouth.x, y: f.mouth.y, size: f.size, word: a.word, t: 0, id: p.id });
          app.fx.burst(f.mouth.x, f.mouth.y, { count: 30, speed: f.size * 6, size: f.size * 0.05, gravity: 200, colors: a.name === 'tiger' ? ['#ff4d00', '#ffb703', '#ffd60a'] : undefined });
          roarSound(app.sfx, a.name);
        }
      }
      for (const b of this.bubbles) b.t += dt;
      this.bubbles = this.bubbles.filter((b) => b.t < 1.4);
    },
    animalFor(p) { return ANIMALS[this.only >= 0 ? this.only : (p.id + this.shift) % ANIMALS.length]; },
    draw(ctx, app) {
      for (const p of this.ppl || []) if (p.face) drawAnimal(ctx, p.face, this.animalFor(p), performance.now() / 1000);
      for (const b of this.bubbles) {
        const k = Math.min(1, b.t * 6), fade = Math.min(1, (1.4 - b.t) * 3);
        ctx.save();
        ctx.globalAlpha = fade;
        say(ctx, b.word, b.x, b.y + b.size * 0.4 + b.t * b.size * 0.3, b.size * 0.45 * k + 1, '#ffd60a');
        ctx.restore();
      }
    },
  };
}

function roarSound(sfx, kind) {
  if (!sfx.allow(4)) return;
  if (kind === 'cat') { sfx.tone('triangle', 700, 1100, 0.18, 0.25); sfx.tone('triangle', 1100, 600, 0.35, 0.25, 0.16); }
  else if (kind === 'dog' || kind === 'fox') { sfx.tone('square', 320, 180, 0.12, 0.2); sfx.tone('square', 320, 170, 0.14, 0.2, 0.2); }
  else if (kind === 'bunny') { sfx.tone('sine', 300, 1200, 0.25, 0.3); }
  else { sfx.noiseBurst(0.8, 0.6, 300, 0.7); sfx.tone('sawtooth', 160, 70, 0.8, 0.25); }
}

function drawAnimal(ctx, f, a, t) {
  const s = f.size;
  ctx.save();
  ctx.translate(f.ex, f.ey);
  ctx.rotate(f.angle);
  ctx.lineJoin = 'round';
  // Local position of the nose (x across, y down the face).
  const nx = (f.nose.x - f.ex) * f.ax + (f.nose.y - f.ey) * f.ay;
  const ny = (f.nose.x - f.ex) * f.dx + (f.nose.y - f.ey) * f.dy;
  const mx = (f.mouth.x - f.ex) * f.ax + (f.mouth.y - f.ey) * f.ay;
  const my = Math.max(ny + s * 0.08, (f.mouth.x - f.ex) * f.dx + (f.mouth.y - f.ey) * f.dy);
  const wig = Math.sin(t * 3) * 0.04;

  // Ears
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side * s * 0.36, -s * 0.55);
    ctx.rotate(side * (0.25 + wig));
    ctx.fillStyle = a.fur;
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = s * 0.02;
    if (a.ears === 'pointy') {
      tri(ctx, s * 0.2, s * 0.38); ctx.fill(); ctx.stroke();
      ctx.fillStyle = a.inner; ctx.save(); ctx.translate(0, s * 0.04); tri(ctx, s * 0.11, s * 0.24); ctx.fill(); ctx.restore();
    } else if (a.ears === 'round') {
      ellipse(ctx, 0, -s * 0.06, s * 0.15, s * 0.15); ctx.fill(); ctx.stroke();
      ctx.fillStyle = a.inner; ellipse(ctx, 0, -s * 0.05, s * 0.08, s * 0.08); ctx.fill();
    } else if (a.ears === 'long') {
      ctx.rotate(-side * 0.15);
      ellipse(ctx, 0, -s * 0.38, s * 0.11, s * 0.42); ctx.fill(); ctx.stroke();
      ctx.fillStyle = a.inner; ellipse(ctx, 0, -s * 0.36, s * 0.055, s * 0.32); ctx.fill();
    } else if (a.ears === 'floppy') {
      ctx.rotate(side * 0.5 + Math.sin(t * 5) * 0.08 * side);
      ellipse(ctx, side * s * 0.12, s * 0.22, s * 0.12, s * 0.32); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  // Tiger stripes on the forehead and cheeks
  if (a.stripes) {
    ctx.strokeStyle = 'rgba(30,15,5,0.75)';
    ctx.lineWidth = s * 0.035;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(side * s * (0.38 - i * 0.02), ny - s * 0.05 + i * s * 0.07);
        ctx.lineTo(side * s * (0.24 - i * 0.01), ny - s * 0.02 + i * s * 0.08);
        ctx.stroke();
      }
    }
    for (const dx of [-0.07, 0, 0.07]) {
      ctx.beginPath(); ctx.moveTo(dx * s, -s * 0.42); ctx.lineTo(dx * s * 0.6, -s * 0.28); ctx.stroke();
    }
  }

  // Whiskers
  if (a.whiskers) {
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = s * 0.012;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(nx + side * s * 0.12, ny + s * 0.05 + i * s * 0.035);
      ctx.quadraticCurveTo(nx + side * s * 0.3, ny + s * 0.04 + i * s * 0.06, nx + side * s * 0.46, ny + s * 0.02 + i * s * 0.1 + wig * s);
      ctx.stroke();
    }
  }

  // Tongue / teeth
  if (a.tongue) {
    ctx.fillStyle = '#ff5c8a';
    ellipse(ctx, mx, my + s * 0.1 + Math.abs(Math.sin(t * 6)) * s * 0.03, s * 0.08, s * 0.12); ctx.fill();
    ctx.strokeStyle = '#d6336c'; ctx.lineWidth = s * 0.01;
    ctx.beginPath(); ctx.moveTo(mx, my + s * 0.04); ctx.lineTo(mx, my + s * 0.15); ctx.stroke();
  }
  if (a.teeth) {
    ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = s * 0.008;
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.rect(mx + (side < 0 ? -s * 0.06 : 0), my - s * 0.01, s * 0.06, s * 0.09); ctx.fill(); ctx.stroke(); }
  }

  // Nose
  ctx.fillStyle = a.nose;
  ctx.beginPath();
  ctx.moveTo(nx - s * 0.075, ny - s * 0.02);
  ctx.quadraticCurveTo(nx, ny - s * 0.06, nx + s * 0.075, ny - s * 0.02);
  ctx.quadraticCurveTo(nx + s * 0.02, ny + s * 0.07, nx, ny + s * 0.07);
  ctx.quadraticCurveTo(nx - s * 0.02, ny + s * 0.07, nx - s * 0.075, ny - s * 0.02);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ellipse(ctx, nx - s * 0.025, ny - s * 0.015, s * 0.018, s * 0.01); ctx.fill();

  // Rosy cheeks
  ctx.fillStyle = 'rgba(255,110,150,0.28)';
  for (const side of [-1, 1]) { ellipse(ctx, side * s * 0.27, ny + s * 0.06, s * 0.08, s * 0.05); ctx.fill(); }
  ctx.restore();
}

function tri(ctx, w, h) {
  ctx.beginPath();
  ctx.moveTo(-w, 0);
  ctx.quadraticCurveTo(-w * 0.2, -h * 0.7, 0, -h);
  ctx.quadraticCurveTo(w * 0.2, -h * 0.7, w, 0);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Funhouse heads: giant heads, stretchy heads, bug eyes and googly eyes.
// Jump (or clap) for a new one.

const LOOKS = [
  { name: 'Giant head', short: 'Giant', icon: '🤯', sx: 1.9, sy: 1.9 },
  { name: 'Googly eyes', short: 'Googly', icon: '👀', googly: true },
  { name: 'Tall head', short: 'Tall', icon: '🥒', sx: 0.8, sy: 1.8 },
  { name: 'Bug eyes', short: 'Bug eyes', icon: '🐞', eyes: 2.4 },
  { name: 'Wide head', short: 'Wide', icon: '🍔', sx: 1.9, sy: 0.85 },
  { name: 'Giant head + googly eyes', short: 'Both', icon: '🤪', sx: 1.7, sy: 1.7, googly: true },
];

export function makeFunhouse() {
  return {
    id: 'funhouse', title: 'Funhouse heads', icon: '🤪', color: '#06d6a0',
    faces: true,
    hint: 'Jump for a new silly head! Or pick one at the bottom.',
    videoDim: 0,
    // 'Mix': everyone different, jump to shuffle. The others give everyone the same head.
    styles: [{ label: 'Mix', icon: '🎲' }, ...LOOKS.map((l) => ({ label: l.short, icon: l.icon }))],
    init(app) { this.app = app; this.fixed = -1; this.look = new Map(); this.eyes = new Map(); this.lastJump = new Map(); this.pops = []; },
    styleIndex() { return this.fixed + 1; },
    setStyle(i) { this.fixed = i - 1; this.app.sfx.select(); },
    shuffle(id) {
      const cur = this.look.get(id) ?? -1;
      let n = (Math.random() * LOOKS.length) | 0;
      if (n === cur) n = (n + 1) % LOOKS.length;
      this.look.set(id, n);
      return LOOKS[n];
    },
    onShockwave() {
      this.fixed = -1;
      for (const p of this.ppl || []) this.shuffle(p.id);
      this.app.sfx.select();
    },
    update(dt, app, ppl) {
      this.ppl = ppl;
      const now = performance.now();
      for (const p of ppl) {
        if (!this.look.has(p.id)) this.look.set(p.id, (p.id - 1) % LOOKS.length);
        // Jump: shoulders and hips all moving up fast.
        if (!p.pts) continue;
        const P = p.pts, sh = Math.hypot(P[11].x - P[12].x, P[11].y - P[12].y) || 100;
        const vy = (P[11].vy + P[12].vy) / 2;
        const hips = P[23].vis > 0.3 && P[24].vis > 0.3 ? (P[23].vy + P[24].vy) / 2 : vy;
        if (vy < -sh * 3 && hips < -sh * 2 && now - (this.lastJump.get(p.id) || 0) > 900) {
          this.lastJump.set(p.id, now);
          if (this.fixed >= 0) { for (const q of ppl) this.look.set(q.id, this.fixed); this.fixed = -1; }
          const l = this.shuffle(p.id);
          if (p.face) this.pops.push({ x: p.face.cx, y: p.face.cy - p.face.size, text: l.name, t: 0, s: p.face.size });
          app.sfx.boing(0.7, 0.7);
        }
        // Googly eye physics: pupils hang and swing as the head moves.
        if (p.face) for (const [k, e] of [['l', p.face.le], ['r', p.face.re]]) {
          const key = p.id + k;
          let g = this.eyes.get(key);
          if (!g) { g = { x: 0, y: 0, vx: 0, vy: 0, px: e.x, py: e.y }; this.eyes.set(key, g); }
          const r = p.face.size * 0.08;
          const ax = -(e.x - g.px) / Math.max(dt, 0.001) * 0.6, ay = -(e.y - g.py) / Math.max(dt, 0.001) * 0.6;
          g.px = e.x; g.py = e.y;
          g.vx += (ax * 0.02 - g.x * 8) * dt * 6; g.vy += (ay * 0.02 + r * 30 - g.y * 8) * dt * 6;
          g.vx *= 0.92; g.vy *= 0.92;
          g.x += g.vx * dt; g.y += g.vy * dt;
          const d = Math.hypot(g.x, g.y), max = r * 0.55;
          if (d > max) { g.x *= max / d; g.y *= max / d; g.vx *= -0.4; g.vy *= -0.4; }
        }
      }
      for (const q of this.pops) q.t += dt;
      this.pops = this.pops.filter((q) => q.t < 1.2);
    },
    draw(ctx, app) {
      for (const p of this.ppl || []) {
        const f = p.face;
        if (!f) continue;
        const L = LOOKS[this.fixed >= 0 ? this.fixed : this.look.get(p.id) ?? 0];
        if (L.sx) drawStretchedHead(ctx, app, f, L.sx, L.sy);
        if (L.eyes) for (const e of [f.le, f.re]) zoomCircle(ctx, app, e.x, e.y, f.size * 0.13, L.eyes);
        if (L.googly) {
          // Eyes move with the stretched head.
          const k = L.sx ? Math.min(L.sx, L.sy) : 1;
          for (const [kk, e] of [['l', f.le], ['r', f.re]]) {
            const [ex, ey] = L.sx ? stretchPoint(f, L.sx, L.sy, e.x, e.y) : [e.x, e.y];
            const g = this.eyes.get(p.id + kk) || { x: 0, y: 0 };
            const r = f.size * 0.1 * Math.sqrt(k);
            ctx.fillStyle = '#fff'; ctx.strokeStyle = '#111'; ctx.lineWidth = r * 0.12;
            ellipse(ctx, ex, ey, r, r); ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#111';
            ellipse(ctx, ex + g.x * Math.sqrt(k), ey + g.y * Math.sqrt(k), r * 0.45, r * 0.45); ctx.fill();
            ctx.fillStyle = '#fff';
            ellipse(ctx, ex + g.x - r * 0.15, ey + g.y - r * 0.15, r * 0.1, r * 0.1); ctx.fill();
          }
        }
      }
      for (const q of this.pops) {
        ctx.save(); ctx.globalAlpha = Math.min(1, (1.2 - q.t) * 3);
        say(ctx, q.text, q.x, q.y - q.t * q.s * 0.4, q.s * 0.22, '#80ffdb');
        ctx.restore();
      }
    },
  };
}

// Where a point on the face ends up when the head is stretched (see below).
function stretchPoint(f, sx, sy, x, y) {
  const ry = f.size * 0.82;
  const ax = f.cx + f.dx * ry * 0.75, ay = f.cy + f.dy * ry * 0.75;
  const lx = (x - ax) * f.ax + (y - ay) * f.ay, ly = (x - ax) * f.dx + (y - ay) * f.dy;
  return [ax + lx * sx * f.ax + ly * sy * f.dx, ay + lx * sx * f.ay + ly * sy * f.dy];
}

// Copy the head out of the camera picture and paste it back stretched.
// The chin stays roughly where it was, so the head grows upwards.
function drawStretchedHead(ctx, app, f, sx, sy) {
  const rx = f.size * 0.62, ry = f.size * 0.82;
  // anchor near the chin
  const ax = f.cx + f.dx * ry * 0.75, ay = f.cy + f.dy * ry * 0.75;
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(f.angle);
  ctx.scale(sx, sy);
  ctx.rotate(-f.angle);
  ctx.translate(-ax, -ay);
  ellipse(ctx, f.cx, f.cy, rx, ry, f.angle);
  ctx.save();
  ctx.clip();
  drawVideo(ctx, app);
  ctx.restore();
  ctx.lineWidth = f.size * 0.025;
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.stroke();
  ctx.restore();
}

// Magnify a circle of the camera picture in place (bug eyes).
function zoomCircle(ctx, app, x, y, r, k) {
  ctx.save();
  ellipse(ctx, x, y, r * k, r * k);
  ctx.clip();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.translate(-x, -y);
  drawVideo(ctx, app);
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = r * 0.12;
  ellipse(ctx, x, y, r * k, r * k);
  ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Face swap: faces trade places between neighbours. On your own, your face
// turns upside down instead.

const FACE_W = 192, FACE_H = 240;

export function makeFaceSwap() {
  return {
    id: 'faceswap', title: 'Face swap', icon: '🔄', color: '#c77dff',
    faces: true,
    hint: 'Stand next to someone and swap faces! Clap to switch who gets whose.',
    videoDim: 0,
    init(app) {
      this.app = app;
      this.canvases = [];
      this.rot = 0;
      this.feather = makeFeather();
    },
    onShockwave() { this.rot++; this.app.sfx.select(); },
    update(dt, app, ppl) { this.ppl = ppl.filter((p) => p.face); },
    draw(ctx, app) {
      const faces = this.ppl || [];
      // Cut every face out into its own upright, same-sized picture with soft edges.
      faces.forEach((p, i) => {
        if (!this.canvases[i]) { const c = document.createElement('canvas'); c.width = FACE_W; c.height = FACE_H; this.canvases[i] = c; }
        cutFace(this.canvases[i], app, p.face, this.feather);
      });
      if (faces.length === 1) {
        const f = faces[0].face;
        pasteFace(ctx, this.canvases[0], f, true);
        say(ctx, 'Get a friend in to swap faces!', app.W / 2, app.H * 0.12, app.H * 0.045);
        return;
      }
      if (!faces.length) return;
      const n = faces.length;
      const shift = 1 + (this.rot % Math.max(1, n - 1));
      faces.forEach((p, i) => pasteFace(ctx, this.canvases[(i + shift) % n], p.face, false));
    },
  };
}

function makeFeather() {
  const c = document.createElement('canvas');
  c.width = FACE_W; c.height = FACE_H;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(FACE_W / 2, FACE_H / 2, FACE_W * 0.25, FACE_W / 2, FACE_H / 2, FACE_W / 2);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.7, 'rgba(0,0,0,1)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.save();
  g.translate(FACE_W / 2, FACE_H / 2);
  g.scale(1, FACE_H / FACE_W);
  g.translate(-FACE_W / 2, -FACE_H / 2);
  g.fillStyle = grad;
  g.fillRect(0, 0, FACE_W, FACE_H);
  g.restore();
  return c;
}

// The face box: head width wide, a bit taller, centred just below the eyes.
function cutFace(c, app, f, feather) {
  const g = c.getContext('2d');
  const k = FACE_W / (f.size * 0.95);
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, FACE_W, FACE_H);
  g.save();
  g.translate(FACE_W / 2, FACE_H / 2);
  g.scale(k, k);
  g.rotate(-f.angle);
  g.translate(-f.cx, -f.cy);
  drawVideo(g, app);
  g.restore();
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(feather, 0, 0);
  g.globalCompositeOperation = 'source-over';
}

function pasteFace(ctx, c, f, flip) {
  const k = (f.size * 0.95) / FACE_W;
  ctx.save();
  ctx.translate(f.cx, f.cy);
  ctx.rotate(f.angle + (flip ? Math.PI : 0));
  ctx.scale(k, k);
  ctx.drawImage(c, -FACE_W / 2, -FACE_H / 2);
  ctx.restore();
}

