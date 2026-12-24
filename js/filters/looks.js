// Camera looks: heat camera, comic book, kaleidoscope, mirror twins and
// background swap. These change the whole picture rather than one person.

import { drawVideo, smallVideo, maskCanvas, say, ellipse, EMOJI_FONT } from './util.js';
import { rand, pick } from '../fx.js';
import { emojiSprite } from '../modes/hitkit.js';

const CLEAR = 1280; // width of the picture copy for looks that show it large

// ---------------------------------------------------------------------------
// Heat camera: people glow hot, the room is cold. Uses the tracker's own
// small frame and body mask, so it costs almost nothing.

const IRON = makePalette([
  [0, [0, 0, 20]], [0.2, [40, 0, 110]], [0.4, [150, 0, 140]], [0.55, [230, 40, 60]],
  [0.7, [255, 120, 0]], [0.85, [255, 210, 30]], [1, [255, 255, 230]],
]);
const RAINBOW = makePalette([
  [0, [10, 0, 60]], [0.25, [0, 60, 255]], [0.45, [0, 220, 200]], [0.6, [60, 230, 60]],
  [0.75, [255, 230, 0]], [0.88, [255, 80, 0]], [1, [255, 255, 255]],
]);

function makePalette(stops) {
  const p = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    let k = 0;
    while (k < stops.length - 2 && v > stops[k + 1][0]) k++;
    const [a, ca] = stops[k], [b, cb] = stops[k + 1];
    const f = Math.max(0, Math.min(1, (v - a) / (b - a)));
    for (let c = 0; c < 3; c++) p[i * 3 + c] = ca[c] + (cb[c] - ca[c]) * f;
  }
  return p;
}

export function makeHeat() {
  return {
    id: 'heat', title: 'Heat camera', icon: '🌡️', color: '#ff006e',
    hint: 'Heat vision! Wave to warm up. Clap to change colours.',
    videoDim: 1,
    styles: [{ label: 'Classic', icon: '🌡️' }, { label: 'Rainbow', icon: '🌈' }],
    styleIndex() { return this.pal; },
    setStyle(i) { this.pal = i; },
    init(app) { this.app = app; this.pal = 0; this.c = document.createElement('canvas'); this.g = this.c.getContext('2d'); },
    onShockwave() { this.pal ^= 1; },
    update() {},
    draw(ctx, app) {
      const t = app.tracker;
      const px = t.framePx;
      if (!t.ready || !px) return;
      const cw = t.frameW, ch = t.frameH, gw = t.gw;
      if (this.c.width !== cw || this.c.height !== ch) { this.c.width = cw; this.c.height = ch; this.img = this.g.createImageData(cw, ch); this.seen = null; }
      if (this.seen !== px || this.seenPal !== this.pal) { this.seen = px; this.seenPal = this.pal; this.paint(t); }
      this.show(ctx, app);
    },
    // Colour in the picture: only when tracking has a new frame.
    paint(t) {
      const px = t.framePx, cw = t.frameW, ch = t.frameH, gw = t.gw;
      const d = this.img.data, m = t.mask, mo = t.motion;
      const pal = this.pal ? RAINBOW : IRON;
      const time = performance.now() / 1000;
      const gh = t.gh;
      for (let y = 0; y < ch; y++) {
        // the mask is half the size of the frame: blend neighbouring cells for smooth edges
        const fy = Math.min(gh - 1.001, Math.max(0, y / 2 - 0.25)), gy = fy | 0, wy = fy - gy;
        for (let x = 0; x < cw; x++) {
          const i = y * cw + x;
          const fx = Math.min(gw - 1.001, Math.max(0, x / 2 - 0.25)), gx = fx | 0, wx = fx - gx;
          const g = gy * gw + gx;
          const mm = (m[g] * (1 - wx) + m[g + 1] * wx) * (1 - wy) + (m[g + gw] * (1 - wx) + m[g + gw + 1] * wx) * wy;
          const lum = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.55 + px[i * 4 + 2] * 0.15) / 255;
          // body is warm, with a little picture detail; movement runs hotter
          const ripple = 0.012 * Math.sin(x * 0.15 + y * 0.1 + time * 2);
          let h = 0.12 + lum * 0.22 + mm * (0.45 + lum * 0.15) + mo[g] * 0.6 + ripple;
          const k = Math.max(0, Math.min(255, h * 255)) | 0;
          d[i * 4] = pal[k * 3]; d[i * 4 + 1] = pal[k * 3 + 1]; d[i * 4 + 2] = pal[k * 3 + 2]; d[i * 4 + 3] = 255;
        }
      }
      this.g.putImageData(this.img, 0, 0);
    },
    show(ctx, app) {
      const pal = this.pal ? RAINBOW : IRON;
      const b = app.body;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.c, b.ox, b.oy, b.dw, b.dh);
      // temperature scale
      const H = app.H, x = app.W - H * 0.06, y0 = H * 0.25, hh = H * 0.5;
      for (let i = 0; i < 64; i++) {
        const k = (255 - i * 4) * 3;
        ctx.fillStyle = `rgb(${pal[k]},${pal[k + 1]},${pal[k + 2]})`;
        ctx.fillRect(x, y0 + (i / 64) * hh, H * 0.02, hh / 64 + 1);
      }
      ctx.font = `700 ${H * 0.025}px "Baloo 2", system-ui, sans-serif`;
      ctx.fillStyle = '#fff'; ctx.textAlign = 'right';
      ctx.fillText('HOT', x - H * 0.01, y0 + H * 0.02);
      ctx.fillText('COLD', x - H * 0.01, y0 + hh);
      ctx.restore();
    },
  };
}

// ---------------------------------------------------------------------------
// Comic book: bold colours, black ink lines, halftone dots, and POW! BAM!
// when you swing your arms.

const WORDS = ['POW!', 'BAM!', 'ZAP!', 'WHAM!', 'BOOM!', 'KAPOW!', 'ZOOM!', 'BIFF!'];
const INK = ['#ffd60a', '#ff4d6d', '#4cc9f0', '#06d6a0', '#ff8c1a'];

export function makeComic() {
  return {
    id: 'comic', title: 'Comic book', icon: '💥', color: '#ffd60a',
    hint: 'You\'re in a comic! Swing your arms for POW! and BAM!',
    videoDim: 1,
    init(app) {
      this.app = app;
      this.c = document.createElement('canvas'); this.g = this.c.getContext('2d');
      this.words = []; this.cool = new Map();
      this.dots = null;
    },
    onShockwave(x, y) { this.pow(x, y, 1.4); },
    pow(x, y, k = 1) {
      const H = this.app.H;
      this.words.push({ x, y, text: pick(WORDS), color: pick(INK), t: 0, s: H * 0.09 * k, rot: rand(-0.3, 0.3) });
      if (this.words.length > 8) this.words.shift();
      const s = this.app.sfx;
      if (s.allow(4)) { s.noiseBurst(0.15, 0.5, 900, 0.8); s.tone('square', 300, 80, 0.12, 0.15); }
    },
    update(dt, app) {
      const now = performance.now();
      for (const h of app.body.hands) {
        if (h.mouse) continue;
        if (h.speed > app.H * 3.2 && now - (this.cool.get(h.id) || 0) > 700) {
          this.cool.set(h.id, now);
          this.pow(h.x, h.y);
        }
      }
      for (const w of this.words) w.t += dt;
      this.words = this.words.filter((w) => w.t < 1.1);
    },
    draw(ctx, app) {
      if (!app.tracker.cameraOn) return;
      const s = smallVideo(app, 400, true);
      if (this.seen !== s.time || !this.img) { this.seen = s.time; this.paint(s); }
      this.show(ctx, app);
    },
    // Ink and colour the picture: only when the camera has a new frame.
    paint(s) {
      const w = s.canvas.width, h = s.canvas.height;
      const src = s.ctx.getImageData(0, 0, w, h).data;
      if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; this.img = this.g.createImageData(w, h); this.lum = new Float32Array(w * h); }
      const d = this.img.data, L = this.lum;
      for (let i = 0; i < w * h; i++) L[i] = src[i * 4] * 0.3 + src[i * 4 + 1] * 0.59 + src[i * 4 + 2] * 0.11;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, o = i * 4;
        // ink lines: strong brightness edges (Sobel)
        let e = 0;
        if (x > 0 && y > 0 && x < w - 1 && y < h - 1) {
          const gx = L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1];
          const gy = L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1];
          e = Math.abs(gx) + Math.abs(gy);
        }
        if (e > 190) { d[o] = d[o + 1] = d[o + 2] = 15; d[o + 3] = 255; continue; }
        // punchy colours: boost saturation, then flatten into a few levels
        let r = src[o], g = src[o + 1], b = src[o + 2];
        const l = L[i];
        r = l + (r - l) * 1.8; g = l + (g - l) * 1.8; b = l + (b - l) * 1.8;
        d[o] = q4(r); d[o + 1] = q4(g); d[o + 2] = q4(b); d[o + 3] = 255;
      }
      this.g.putImageData(this.img, 0, 0);
    },
    show(ctx, app) {
      const bo = app.body;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.c, bo.ox, bo.oy, bo.dw, bo.dh);
      // halftone dots over everything
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = this.dotPattern(ctx, app.H);
      ctx.fillRect(0, 0, app.W, app.H);
      ctx.globalCompositeOperation = 'source-over';
      // thick comic panel border
      ctx.lineWidth = app.H * 0.02;
      ctx.strokeStyle = '#111';
      ctx.strokeRect(app.H * 0.01, app.H * 0.01, app.W - app.H * 0.02, app.H - app.H * 0.02);
      for (const w of this.words) drawPow(ctx, w);
      ctx.restore();
    },
    dotPattern(ctx, H) {
      const s = Math.max(6, Math.round(H * 0.008));
      if (this.dots && this.dotS === s) return this.dots;
      const c = document.createElement('canvas');
      c.width = c.height = s;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, s, s);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.beginPath(); g.arc(s / 2, s / 2, s * 0.28, 0, Math.PI * 2); g.fill();
      this.dots = ctx.createPattern(c, 'repeat');
      this.dotS = s;
      return this.dots;
    },
  };
}

const q4 = (v) => (v < 50 ? 20 : v < 120 ? 90 : v < 190 ? 170 : 250);

function drawPow(ctx, w) {
  const k = Math.min(1, w.t * 8) * (1 + Math.max(0, 0.15 - w.t) * 2);
  const s = w.s * k;
  ctx.save();
  ctx.globalAlpha = Math.min(1, (1.1 - w.t) * 4);
  ctx.translate(w.x, w.y);
  ctx.rotate(w.rot);
  // spiky burst
  ctx.beginPath();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2, r = (i % 2 ? 0.9 : 1.5) * s;
    i ? ctx.lineTo(Math.cos(a) * r * 1.3, Math.sin(a) * r) : ctx.moveTo(Math.cos(a) * r * 1.3, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fillStyle = w.color; ctx.fill();
  ctx.lineWidth = s * 0.08; ctx.strokeStyle = '#111'; ctx.stroke();
  ctx.font = `800 ${s * 0.8}px "Baloo 2", system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = s * 0.12; ctx.strokeStyle = '#111'; ctx.lineJoin = 'round';
  ctx.strokeText(w.text, 0, s * 0.05);
  ctx.fillStyle = '#fff'; ctx.fillText(w.text, 0, s * 0.05);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Kaleidoscope: the picture folded into a spinning mandala. Clap for more or
// fewer mirrors.

export function makeKaleido() {
  return {
    id: 'kaleido', title: 'Kaleidoscope', icon: '🔮', color: '#9d4edd',
    hint: 'Move about to make patterns! Clap for more mirrors.',
    videoDim: 1,
    styles: [{ label: '6 sides', icon: '❄️', n: 6 }, { label: '8 sides', icon: '🌸', n: 8 }, { label: '12 sides', icon: '🌼', n: 12 }],
    styleIndex() { return this.styles.findIndex((s) => s.n === this.n); },
    setStyle(i) { this.n = this.styles[i].n; },
    init(app) { this.app = app; this.n = 8; this.rot = 0; this.spin = 0.15; },
    onShockwave() { this.n = { 6: 8, 8: 12, 12: 6 }[this.n]; this.app.say(`${this.n} mirrors`); },
    update(dt, app) {
      // spin faster when people move
      let move = 0;
      for (const h of app.body.hands) move = Math.max(move, h.speed / app.H);
      this.spin += (0.15 + Math.min(2, move * 0.5) - this.spin) * Math.min(1, dt * 2);
      this.rot += this.spin * dt;
    },
    draw(ctx, app) {
      if (!app.tracker.cameraOn) return;
      const { W, H, body } = app;
      const s = smallVideo(app, CLEAR);
      const cx = W / 2, cy = H / 2, R = Math.hypot(W, H) / 2 + 2;
      const n = this.n, wedge = (Math.PI * 2) / n;
      ctx.save();
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < n; i++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(i * wedge + this.rot);
        if (i % 2) ctx.scale(1, -1);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, R, -wedge / 2 - 0.004, wedge / 2 + 0.004);
        ctx.closePath();
        ctx.clip();
        // the wedge shows the middle band of the picture, which is where people usually are
        ctx.rotate(-Math.PI / 2);
        ctx.drawImage(s.canvas, -body.dw / 2, -body.dh * 0.1, body.dw, body.dh);
        ctx.restore();
      }
      ctx.restore();
    },
  };
}

// ---------------------------------------------------------------------------
// Mirror twins: half of the picture folded onto the other half. Clap to
// change which way it folds.

const FOLDS = ['left', 'right', 'top', 'four'];

export function makeMirror() {
  return {
    id: 'mirror', title: 'Mirror twins', icon: '🪞', color: '#4cc9f0',
    hint: 'Step into the middle to meet your twin! Clap to change the mirror.',
    videoDim: 0,
    styles: [{ label: 'Left', icon: '👈' }, { label: 'Right', icon: '👉' }, { label: 'Top', icon: '👆' }, { label: 'Four', icon: '🍀' }],
    styleIndex() { return this.fold; },
    setStyle(i) { this.fold = i; },
    init(app) { this.app = app; this.fold = 0; },
    onShockwave() { this.fold = (this.fold + 1) % FOLDS.length; },
    update() {},
    draw(ctx, app) {
      if (!app.tracker.cameraOn) return;
      const { W, H } = app, f = FOLDS[this.fold];
      const piece = (clip, sx, sy, tx, ty) => {
        ctx.save();
        ctx.beginPath(); ctx.rect(...clip); ctx.clip();
        ctx.translate(tx, ty);
        ctx.scale(sx, sy);
        drawVideo(ctx, app);
        ctx.restore();
      };
      // Both halves from the same camera frame, so they always meet at the fold.
      drawVideo(ctx, app);
      if (f === 'left') piece([W / 2, 0, W / 2, H], -1, 1, W, 0);
      else if (f === 'right') piece([0, 0, W / 2, H], -1, 1, W, 0);
      else if (f === 'top') piece([0, H / 2, W, H / 2], 1, -1, 0, H);
      else {
        piece([W / 2, 0, W / 2, H / 2], -1, 1, W, 0);
        piece([0, H / 2, W / 2, H / 2], 1, -1, 0, H);
        piece([W / 2, H / 2, W / 2, H / 2], -1, -1, W, H);
      }
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (f !== 'top') { ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); }
      if (f === 'top' || f === 'four') { ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); }
      ctx.stroke();
      ctx.restore();
    },
  };
}

// ---------------------------------------------------------------------------
// Background swap: you're cut out and put somewhere else. Clap to travel.

const PLACES = [
  { name: 'Outer space', short: 'Space', emoji: '🚀' },
  { name: 'Under the sea', short: 'Sea', emoji: '🐠' },
  { name: 'Desert island', short: 'Island', emoji: '🏝️' },
  { name: 'Dino land', short: 'Dinos', emoji: '🦕' },
  { name: 'Snowy mountains', short: 'Snow', emoji: '⛄' },
];

export function makeBackdrop() {
  return {
    id: 'backdrop', title: 'Magic places', icon: '🏝️', color: '#2ec4b6',
    hint: 'You\'re in space! Clap, or pick a place at the bottom.',
    videoDim: 1, snap: true,
    styles: PLACES.map((p) => ({ label: p.short, icon: p.emoji })),
    styleIndex() { return this.place; },
    setStyle(i) { this.place = i; this.flash = 1; this.setup(); },
    init(app) {
      this.app = app;
      this.place = 0;
      this.t = 0;
      this.cut = document.createElement('canvas');
      this.cutCtx = this.cut.getContext('2d');
      this.things = [];
      this.flash = 0;
      this.setup();
    },
    onShockwave() {
      this.place = (this.place + 1) % PLACES.length;
      this.flash = 1;
      this.setup();
      const P = PLACES[this.place];
      this.app.say(`${P.emoji} ${P.name}!`);
    },
    setup() {
      const { W, H } = this.app;
      this.things = [];
      const P = PLACES[this.place].name;
      if (P === 'Outer space') {
        for (let i = 0; i < 160; i++) this.things.push({ kind: 'star', x: rand(0, W), y: rand(0, H), r: rand(0.5, 2) * H / 700, ph: rand(0, 6) });
        for (const e of ['🪐', '🛸', '☄️', '🌙', '🛰️']) this.things.push({ kind: 'float', e, x: rand(0, W), y: rand(0, H * 0.6), vx: rand(-20, 20), s: H * rand(0.06, 0.12), ph: rand(0, 6) });
      } else if (P === 'Under the sea') {
        for (const e of ['🐠', '🐟', '🐡', '🐙', '🦀', '🐢', '🐬', '🪼']) this.things.push({ kind: 'swim', e, x: rand(0, W), y: rand(H * 0.1, H * 0.9), vx: rand(30, 90) * (Math.random() < 0.5 ? -1 : 1), s: H * rand(0.05, 0.1), ph: rand(0, 6) });
        for (let i = 0; i < 40; i++) this.things.push({ kind: 'bubble', x: rand(0, W), y: rand(0, H), r: H * rand(0.004, 0.012), vy: -rand(30, 80) });
      } else if (P === 'Desert island') {
        for (const e of ['☁️', '☁️', '🕊️']) this.things.push({ kind: 'float', e, x: rand(0, W), y: rand(H * 0.05, H * 0.3), vx: rand(10, 30), s: H * rand(0.08, 0.14), ph: rand(0, 6) });
      } else if (P === 'Dino land') {
        for (const e of ['🦕', '🦖', '🌋', '🦖']) this.things.push({ kind: 'walk', e, x: rand(0, W), y: H * rand(0.55, 0.75), vx: rand(15, 40) * (Math.random() < 0.5 ? -1 : 1), s: H * rand(0.1, 0.18), ph: rand(0, 6) });
        this.things.push({ kind: 'float', e: '🦅', x: rand(0, W), y: H * 0.15, vx: 60, s: H * 0.07, ph: 0 });
      } else {
        for (let i = 0; i < 150; i++) this.things.push({ kind: 'snow', x: rand(0, W), y: rand(0, H), r: H * rand(0.002, 0.006), vy: rand(30, 80), ph: rand(0, 6) });
      }
    },
    update(dt, app) {
      this.t += dt;
      this.flash = Math.max(0, this.flash - dt * 2);
      const { W, H } = app;
      for (const o of this.things) {
        if (o.vx) { o.x += o.vx * dt; if (o.x < -H * 0.2) o.x = W + H * 0.2; if (o.x > W + H * 0.2) o.x = -H * 0.2; }
        if (o.vy) { o.y += o.vy * dt; if (o.y < -10) o.y = H + 10; if (o.y > H + 10) o.y = -10; }
      }
    },
    draw(ctx, app) {
      const { W, H } = app, t = this.t;
      ctx.save();
      drawPlace(ctx, PLACES[this.place].name, W, H, t);
      // things behind the people
      for (const o of this.things) drawThing(ctx, o, t, false);
      // the people, cut out with the body mask
      const snap = app.tracker.snap;
      if (app.tracker.cameraOn && snap) {
        const c = this.cut, g = this.cutCtx;
        const w = Math.min(CLEAR, snap.width), h = Math.round(w * snap.height / snap.width);
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this.cutSnap = null; }
        if (this.cutSnap !== snap) { // the mask belongs to exactly this picture
          this.cutSnap = snap;
          g.globalCompositeOperation = 'source-over';
          g.imageSmoothingEnabled = true;
          g.clearRect(0, 0, w, h);
          g.save();
          g.translate(w, 0);
          g.scale(-1, 1);
          g.drawImage(snap, 0, 0, w, h);
          g.restore();
          g.globalCompositeOperation = 'destination-in';
          g.drawImage(maskCanvas(app, 0.35, 0.75), 0, 0, w, h);
        }
        const b = app.body;
        ctx.drawImage(c, b.ox, b.oy, b.dw, b.dh);
      }
      // things in front (bubbles, snow)
      for (const o of this.things) drawThing(ctx, o, t, true);
      if (this.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${this.flash * 0.8})`; ctx.fillRect(0, 0, W, H); }
      ctx.restore();
    },
  };
}

function drawPlace(ctx, name, W, H, t) {
  const sky = (stops) => {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    stops.forEach(([k, c]) => g.addColorStop(k, c));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  };
  if (name === 'Outer space') {
    sky([[0, '#02010a'], [0.6, '#120a3a'], [1, '#2a0f4a']]);
    // big planet in the corner
    const g = ctx.createRadialGradient(W * 0.85, H * 0.95, H * 0.05, W * 0.85, H * 1.1, H * 0.6);
    g.addColorStop(0, '#4cc9f0'); g.addColorStop(0.6, '#3a0ca3'); g.addColorStop(1, 'rgba(58,12,163,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else if (name === 'Under the sea') {
    sky([[0, '#48cae4'], [0.5, '#0077b6'], [1, '#03045e']]);
    // light rays
    ctx.save();
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 6; i++) {
      const x = W * (i / 5) + Math.sin(t * 0.5 + i) * W * 0.04;
      ctx.beginPath(); ctx.moveTo(x - W * 0.03, 0); ctx.lineTo(x + W * 0.03, 0); ctx.lineTo(x + W * 0.12, H); ctx.lineTo(x - W * 0.02, H); ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = '#e9c46a';
    ctx.beginPath(); ctx.moveTo(0, H); ctx.quadraticCurveTo(W * 0.5, H * 0.82, W, H * 0.92); ctx.lineTo(W, H); ctx.fill();
    ctx.font = `${H * 0.12}px ${EMOJI_FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.fillText('🪸', W * 0.1, H * 0.95); ctx.fillText('🌿', W * 0.9, H * 0.95); ctx.fillText('🐚', W * 0.75, H * 0.97);
  } else if (name === 'Desert island') {
    sky([[0, '#4cc9f0'], [0.55, '#bde0fe'], [0.56, '#00b4d8'], [0.75, '#0096c7'], [1, '#0077b6']]);
    ctx.fillStyle = '#ffd166';
    ellipse(ctx, W * 0.85, H * 0.15, H * 0.08, H * 0.08); ctx.fill();
    ctx.fillStyle = '#f4d58d';
    ctx.beginPath(); ctx.ellipse(W * 0.5, H * 1.05, W * 0.6, H * 0.3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.font = `${H * 0.35}px ${EMOJI_FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.fillText('🌴', W * 0.12, H * 0.82); ctx.fillText('🌴', W * 0.9, H * 0.85);
    ctx.font = `${H * 0.08}px ${EMOJI_FONT}`;
    ctx.fillText('🦀', W * 0.3 + Math.sin(t) * W * 0.05, H * 0.95);
    ctx.fillText('⛵', W * 0.65 + Math.sin(t * 0.2) * W * 0.1, H * 0.6);
  } else if (name === 'Dino land') {
    sky([[0, '#ff9e00'], [0.45, '#ffd29d'], [0.46, '#6a994e'], [1, '#386641']]);
    ctx.fillStyle = '#7f4f24';
    ctx.beginPath(); ctx.moveTo(W * 0.55, H * 0.46); ctx.lineTo(W * 0.68, H * 0.2); ctx.lineTo(W * 0.74, H * 0.2); ctx.lineTo(W * 0.9, H * 0.46); ctx.fill();
    // volcano smoke
    ctx.fillStyle = 'rgba(80,80,80,0.5)';
    for (let i = 0; i < 4; i++) { const k = (t * 0.2 + i / 4) % 1; ellipse(ctx, W * 0.71 + Math.sin(k * 6) * H * 0.03, H * (0.2 - k * 0.2), H * (0.03 + k * 0.06), H * (0.03 + k * 0.06)); ctx.fill(); }
    ctx.font = `${H * 0.2}px ${EMOJI_FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.fillText('🌴', W * 0.05, H * 0.6); ctx.fillText('🌿', W * 0.95, H * 0.95);
  } else {
    sky([[0, '#a2d2ff'], [0.5, '#e0f2ff'], [1, '#ffffff']]);
    ctx.fillStyle = '#8ecae6';
    ctx.beginPath(); ctx.moveTo(0, H * 0.6); ctx.lineTo(W * 0.2, H * 0.25); ctx.lineTo(W * 0.4, H * 0.55); ctx.lineTo(W * 0.6, H * 0.2); ctx.lineTo(W * 0.85, H * 0.5); ctx.lineTo(W, H * 0.35); ctx.lineTo(W, H * 0.75); ctx.lineTo(0, H * 0.75); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.moveTo(W * 0.15, H * 0.31); ctx.lineTo(W * 0.2, H * 0.25); ctx.lineTo(W * 0.25, H * 0.32); ctx.fill();
    ctx.beginPath(); ctx.moveTo(W * 0.55, H * 0.27); ctx.lineTo(W * 0.6, H * 0.2); ctx.lineTo(W * 0.66, H * 0.28); ctx.fill();
    ctx.fillStyle = '#f8f9fa';
    ctx.fillRect(0, H * 0.72, W, H * 0.28);
    ctx.font = `${H * 0.18}px ${EMOJI_FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.fillText('🌲', W * 0.06, H * 0.85); ctx.fillText('⛄', W * 0.92, H * 0.9); ctx.fillText('🌲', W * 0.82, H * 0.8);
  }
}

function drawThing(ctx, o, t, front) {
  const inFront = o.kind === 'bubble' || o.kind === 'snow';
  if (inFront !== front) return;
  if (o.kind === 'star') {
    ctx.fillStyle = `rgba(255,255,255,${0.5 + 0.5 * Math.sin(t * 2 + o.ph)})`;
    ellipse(ctx, o.x, o.y, o.r, o.r); ctx.fill();
  } else if (o.kind === 'bubble') {
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.5;
    ellipse(ctx, o.x + Math.sin(t * 2 + o.x) * 4, o.y, o.r, o.r); ctx.stroke();
  } else if (o.kind === 'snow') {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ellipse(ctx, o.x + Math.sin(t + o.ph) * 10, o.y, o.r, o.r); ctx.fill();
  } else {
    ctx.save();
    ctx.translate(o.x, o.y + Math.sin(t * 2 + o.ph) * o.s * 0.1);
    if (o.vx > 0 && o.kind !== 'float') ctx.scale(-1, 1); // emoji face left; flip to face the way they swim
    const s = o.s / 0.82; // emojiSprite draws the emoji at 82% of its square
    ctx.drawImage(emojiSprite(o.e, 256), -s / 2, -s * 0.54, s, s);
    ctx.restore();
  }
}
