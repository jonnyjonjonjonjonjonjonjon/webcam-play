// Face filters: animal faces, funhouse heads and face swap.
// Faces come from the pose tracker's head points (nose, eyes, ears, mouth corners),
// so they work from a couple of metres away, not just close up.

import { drawVideo, ellipse, say } from './util.js';
import { FaceWarp } from './facewarp.js';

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
//
// Each face has a 478-point face mesh. A face is cut out along its outline,
// stretched (an affine fit over eyes, nose, mouth, chin and outline) to fit the
// other face, and pasted with a soft edge. The picture behind is the same still
// frame the meshes were measured on, so the faces never lag behind the video.

// Face outline, in order round the face (MediaPipe face mesh indices).
const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
  152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
// Points the faces are matched on: eye corners, brows, nose, mouth, chin, outline.
const MATCH = [33, 133, 362, 263, 70, 300, 168, 1, 4, 61, 291, 0, 17, 152, 10, 234, 454, 58, 288, 132, 361, 21, 251];

export function makeFaceSwap() {
  return {
    id: 'faceswap', title: 'Face swap', icon: '🔄', color: '#c77dff',
    faces: true, mesh: true, snap: true,
    hint: 'Get together and swap faces (up to 10)! Clap or click to shuffle them.',
    videoDim: 0,
    init(app) { this.app = app; this.rot = 0; this.perm = new Map(); this.off = document.createElement('canvas'); this.offCtx = this.off.getContext('2d'); },
    // Clap or click: everyone gets a different face from before.
    onShockwave() { this.shuffle(); this.app.sfx.select(); },
    shuffle() {
      const ids = this.app.tracker.meshes.map((m) => m.id);
      const old = this.perm;
      let best = null;
      for (let tries = 0; tries < 30; tries++) {
        const p = derangement(ids);
        if (!p) break;
        // prefer an order where nobody keeps the face they had
        const same = ids.filter((id) => old.get(id) === p.get(id)).length;
        if (!best || same < best.same) best = { p, same };
        if (!same) break;
      }
      if (best) this.perm = best.p;
      this.rot++;
    },
    // Who gets whose face: keeps the current order, fixing it up when people come and go.
    pairs(meshes) {
      const ids = meshes.map((m) => m.id), have = new Set(ids);
      const p = new Map();
      for (const [d, sr] of this.perm) if (have.has(d) && have.has(sr) && d !== sr) p.set(d, sr);
      const used = new Set(p.values());
      const free = ids.filter((id) => !used.has(id));
      for (const d of ids) {
        if (p.has(d)) continue;
        // hand out the unused faces, never your own
        let k = free.findIndex((sr) => sr !== d);
        if (k < 0) {
          // only your own face is left: trade with someone else
          const other = ids.find((o) => o !== d && p.has(o));
          if (other === undefined) { p.set(d, d); free.splice(free.indexOf(d), 1); continue; }
          p.set(d, p.get(other)); p.set(other, d); free.splice(free.indexOf(d), 1);
          continue;
        }
        p.set(d, free[k]); free.splice(k, 1);
      }
      if (p.size !== this.perm.size || [...p].some(([d, sr]) => this.perm.get(d) !== sr)) { this.perm = p; this.rot++; }
      const at = new Map(ids.map((id, i) => [id, i]));
      return ids.map((d, i) => [at.get(p.get(d)), i]);
    },
    update(dt, app, ppl) { this.ppl = ppl.filter((p) => p.face); },
    drawWarped: drawWarpedImpl,
    draw(ctx, app) {
      const t = app.tracker;
      if (!t.snap || !t.meshReady) return; // still loading: plain camera picture
      // background: the still frame the faces were measured on
      drawSnap(ctx, app);
      const b = app.body;
      if (!this.warp || this.warp.lost) { this.warp = new FaceWarp(); this.drawn = null; } // lost: the graphics chip was reset
      if (this.warp.ok) { this.drawWarped(ctx, app); return; }
      const meshes = t.meshes.slice().sort((a, c) => a.cx - c.cx).map((m) => {
        const P = (i) => { const [x, y] = b.toScreen(m.pts[i * 2], m.pts[i * 2 + 1]); return { x, y }; };
        return { m, P, w: m.w * b.dw };
      });
      if (meshes.length === 1) {
        // on your own: your face upside down, turned about its middle
        const f = meshes[0], c = f.P(168), n = f.P(1);
        const cx = (c.x + n.x) / 2, cy = (c.y + n.y) / 2;
        paste(ctx, app, this, f, f, { a: -1, b: 0, c: 0, d: -1, e: 2 * cx, f: 2 * cy });
        say(ctx, 'Get a friend in to swap faces!', app.W / 2, app.H * 0.12, app.H * 0.045);
        return;
      }
      if (meshes.length < 2) return;
      for (const [si, di] of this.pairs(meshes.map((f) => f.m))) {
        const dst = meshes[di], src = meshes[si];
        paste(ctx, app, this, src, dst, fitAffine(MATCH.map(src.P), MATCH.map(dst.P)));
      }
    },
  };
}

// Point-by-point warp with WebGL (the normal path; the affine one below is a fallback).
function drawWarpedImpl(ctx, app) {
  const t = app.tracker, b = app.body, warp = this.warp;
  const meshes = t.meshes.slice().sort((a, c) => a.cx - c.cx);
  if (!meshes.length) return;
  if (!warp.ready) warp.setup(meshes[0].pts);
  // The screen draws more often than faces are measured: reuse the last warp until there's news.
  const n = meshes.length;
  const pairs = n > 1 ? this.pairs(meshes) : null;
  const news = [this.rot, app.W, app.H].join();
  if (this.drawn !== t.snap || this.drawnFor !== news) {
    this.drawn = t.snap; this.drawnFor = news;
    warp.begin(app.W, app.H, t.snap);
    const toScreen = (u, v) => b.toScreen(u, v);
    if (n === 1) warp.face(meshes[0].pts, meshes[0].pts, toScreen, true);
    else for (const [si, di] of pairs) warp.face(meshes[si].pts, meshes[di].pts, toScreen);
  }
  ctx.drawImage(warp.canvas, 0, 0);
  if (n === 1) say(ctx, 'Get a friend in to swap faces!', app.W / 2, app.H * 0.12, app.H * 0.045);
}

// A random order where nobody gets their own face back (a Map of id -> id).
function derangement(ids) {
  if (ids.length < 2) return null;
  for (let tries = 0; tries < 100; tries++) {
    const a = ids.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; }
    if (a.every((v, i) => v !== ids[i])) return new Map(ids.map((id, i) => [id, a[i]]));
  }
  return new Map(ids.map((id, i) => [id, ids[(i + 1) % ids.length]]));
}

function drawSnap(g, app) {
  const { body, tracker } = app;
  g.save();
  g.translate(body.ox + body.dw, body.oy);
  g.scale(-1, 1);
  g.drawImage(tracker.snap, 0, 0, body.dw, body.dh);
  g.restore();
}

// Paste the src face, moved by transform T (screen to screen), inside dst's outline.
function paste(ctx, app, st, src, dst, T) {
  // outline of the destination face, pulled in a little so no hair or background shows
  const pts = OVAL.map(dst.P);
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p.x; cy += p.y; }
  cx /= pts.length; cy /= pts.length;
  const k = 0.93;
  const poly = pts.map((p) => ({ x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k }));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of poly) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const feather = Math.max(2, dst.w * 0.035);
  const pad = feather * 3;
  x0 = Math.floor(x0 - pad); y0 = Math.floor(y0 - pad);
  const w = Math.ceil(x1 + pad) - x0, h = Math.ceil(y1 + pad) - y0;
  if (w < 4 || h < 4 || w > app.W * 2) return;
  const off = st.off, g = st.offCtx;
  if (off.width < w || off.height < h) { off.width = Math.max(off.width, w); off.height = Math.max(off.height, h); }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, off.width, off.height);
  // the moved face, drawn in this little canvas's own coordinates
  g.setTransform(T.a, T.b, T.c, T.d, T.e - x0, T.f - y0);
  drawSnap(g, app);
  g.setTransform(1, 0, 0, 1, 0, 0);
  // keep only the inside of the outline, with a soft edge
  g.globalCompositeOperation = 'destination-in';
  g.filter = `blur(${feather.toFixed(1)}px)`;
  g.beginPath();
  poly.forEach((p, i) => (i ? g.lineTo(p.x - x0, p.y - y0) : g.moveTo(p.x - x0, p.y - y0)));
  g.closePath();
  g.fillStyle = '#000';
  g.fill();
  g.filter = 'none';
  g.globalCompositeOperation = 'source-over';
  ctx.drawImage(off, 0, 0, w, h, x0, y0, w, h);
}

// Least-squares affine transform taking points S onto points D.
// Returns canvas setTransform values: x' = a x + c y + e, y' = b x + d y + f.
function fitAffine(S, D) {
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, n = S.length;
  let ux = 0, uy = 0, u1 = 0, vx = 0, vy = 0, v1 = 0;
  for (let i = 0; i < n; i++) {
    const { x, y } = S[i], X = D[i].x, Y = D[i].y;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y;
    ux += X * x; uy += X * y; u1 += X;
    vx += Y * x; vy += Y * y; v1 += Y;
  }
  // normal equations M [p q r] = rhs, with M = [[sxx sxy sx],[sxy syy sy],[sx sy n]]
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const solve = (r) => {
    const A = M.map((row, i) => [...row, r[i]]);
    for (let c = 0; c < 3; c++) {
      let piv = c;
      for (let r2 = c + 1; r2 < 3; r2++) if (Math.abs(A[r2][c]) > Math.abs(A[piv][c])) piv = r2;
      [A[c], A[piv]] = [A[piv], A[c]];
      const d = A[c][c] || 1e-9;
      for (let k = c; k < 4; k++) A[c][k] /= d;
      for (let r2 = 0; r2 < 3; r2++) if (r2 !== c) { const f = A[r2][c]; for (let k = c; k < 4; k++) A[r2][k] -= f * A[c][k]; }
    }
    return [A[0][3], A[1][3], A[2][3]];
  };
  const [a, c, e] = solve([ux, uy, u1]);
  const [b, d, f] = solve([vx, vy, v1]);
  return { a, b, c, d, e, f };
}
