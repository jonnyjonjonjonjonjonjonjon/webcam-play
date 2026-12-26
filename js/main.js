// Webcam Play: app shell, home menu, hand-hover controls and the main loop.

import { Tracker, Body } from './tracker.js';
import { Sfx } from './audio.js';
import { Fx } from './fx.js';
import { PhotoFolder } from './photos.js';
import { makeStorm } from './modes/storm.js';
import { balloons } from './modes/balloons.js';
import { bubbles } from './modes/bubbles.js';
import { paint } from './modes/paint.js';
import { statue } from './modes/statue.js';
import { butterflies } from './modes/butterflies.js';
import { slice } from './modes/slice.js';
import { asteroids } from './modes/asteroids.js';
import { pinata } from './modes/pinata.js';
import { dangerzone } from './modes/dangerzone.js';
import { battle } from './modes/battle.js';
import { party } from './modes/party.js';
import { filters } from './modes/filters.js';
import { emojiSprite, clearSprites } from './modes/hitkit.js';

const MODES = [makeStorm('snow'), makeStorm('confetti'), balloons, bubbles, paint, statue, butterflies, slice, asteroids, pinata, dangerzone, battle, party, filters];
const HOLD_MENU = 1.2;   // seconds a hand must hover to pick a tile
// Canvas pixels per CSS pixel, sharpest first. Drops down the list if this computer
// can't keep up. Games never notice: they always work in the sharpest size (W x H)
// and the canvas scales what they draw.
const SHARPNESS = [1.6, 1.25, 1];
const SLOW_FPS = 45, SLOW_SECONDS = 3, JUDGE_SECONDS = 3;
const HOLD_CORNER = 1.5; // seconds to trigger a corner button

class App {
  constructor() {
    this.canvas = document.getElementById('stage');
    this.ctx = this.canvas.getContext('2d'); // see-through where the camera shows
    this.tracker = new Tracker();
    this.camera = document.getElementById('camera');
    this.camera.append(this.tracker.video);
    this.cameraShown = null;
    this.body = new Body(this.tracker);
    this.sfx = new Sfx();
    this.fx = new Fx(this);
    this.photos = new PhotoFolder(); // where Danger Zone keeps its photos, if the player wants that
    this.mode = null;          // null = home menu
    this.view = 'video';       // video | silhouette | dark
    this.debug = false;
    this.hover = new Map();    // target id -> progress 0..1
    this.targets = [];
    this.last = performance.now();
    this.fps = 60;
    this.sharp = 0;            // place in SHARPNESS
    this.res = 1;              // canvas pixels per game pixel
    this.slowFor = 0;
    this.trial = null;         // checking whether the last drop in sharpness helped
    this.badFrames = 0;
    this.lastError = '';
    this.toast = { text: '', t: 0 };
    this.homeBg = makeStorm('confetti');
    this.silCanvas = document.createElement('canvas');
    this.silCtx = this.silCanvas.getContext('2d');

    this.resize();
    window.addEventListener('resize', () => this.resize());
    // The graphics chip was reset (sleep, driver restart): every drawing kept in memory
    // is blank now, so start the current game afresh.
    this.canvas.addEventListener('contextrestored', () => {
      clearSprites();
      this.headKey = '';
      this.homeBg.init(this);
      if (this.mode) this.setMode(this.mode);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (this.sfx.ctx) this.sfx.unlock(); // sound can stay paused after sleep
      if (this.started) this.keepAwake();
    });
    this.bindInput();
    this.homeBg.init(this);
    requestAnimationFrame((t) => this.loop(t));
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, SHARPNESS[0]);
    this.W = Math.round(window.innerWidth * dpr);
    this.H = Math.round(window.innerHeight * dpr);
    this.dpr = dpr;
    this.sizeCanvas();
    this.body.layout(this.W, this.H);
    if (this.mode && this.mode.resize) this.mode.resize(this.W, this.H);
    if (this.homeBg.p) this.homeBg.resize(this.W, this.H);
    this.layoutTargets();
  }

  sizeCanvas() {
    this.res = Math.min(1, SHARPNESS[this.sharp] / this.dpr);
    this.canvas.width = Math.round(this.W * this.res);
    this.canvas.height = Math.round(this.H * this.res);
  }

  // The laptop must not dim or sleep while people play without touching it.
  async keepAwake() {
    this.started = true;
    try { this.awake = await navigator.wakeLock.request('screen'); } catch (_) { /* not supported, or on low battery */ }
  }

  layoutTargets() {
    const { W, H } = this;
    this.targets = [];
    // The home menu, or a mode's own picker (Filters has one), as a grid of tiles.
    const menu = !this.mode ? MODES : (this.mode.menu ? this.mode.menu() : null);
    if (menu) {
      const n = menu.length;
      const cols = W / H > 1.3 ? (n > 12 ? 5 : n > 9 ? 4 : 3) : (n > 8 ? 3 : 2);
      const rows = Math.ceil(n / cols);
      const areaTop = H * 0.24, areaH = H * 0.62;
      const gap = H * 0.03;
      const th = Math.min((areaH - gap * (rows - 1)) / rows, H * 0.3);
      const tw = Math.min(th * 1.35, (W * 0.9 - gap * (cols - 1)) / cols);
      menu.forEach((m, i) => {
        const r = Math.floor(i / cols), c = i % cols;
        const inRow = Math.min(cols, n - r * cols);
        const rowW = inRow * tw + (inRow - 1) * gap;
        const x = (W - rowW) / 2 + c * (tw + gap);
        const y = areaTop + r * (th + gap);
        this.targets.push({ id: 'mode:' + m.id, x, y, w: tw, h: th, item: m, mode: this.mode ? null : m, hold: HOLD_MENU });
      });
      if (this.mode) {
        const s = Math.max(70, H * 0.13);
        this.targets.push({ id: 'home', x: 0, y: 0, w: s, h: s, corner: 'home', hold: HOLD_CORNER });
      }
    } else {
      const s = Math.max(70, H * 0.13);
      this.targets.push({ id: 'home', x: 0, y: 0, w: s, h: s, corner: 'home', hold: HOLD_CORNER });
      this.targets.push({ id: 'next', x: W - s, y: 0, w: s, h: s, corner: 'next', hold: HOLD_CORNER });
      if (this.mode.hasMenu) this.targets.push({ id: 'options', x: s, y: 0, w: s, h: s, corner: 'options', hold: HOLD_CORNER });
      // Style buttons along the bottom (Filters: pick an animal, element, place...).
      const chips = this.mode.buttons ? this.mode.buttons() : null;
      if (chips && chips.length) {
        const cs = Math.min(H * 0.1, (W * 0.8) / chips.length), gap = cs * 0.15;
        const rowW = chips.length * cs + (chips.length - 1) * gap;
        chips.forEach((c, i) => {
          this.targets.push({ id: 'chip:' + i, x: (W - rowW) / 2 + i * (cs + gap), y: H - cs - H * 0.02, w: cs, h: cs, chip: c, index: i, hold: HOLD_CORNER });
        });
      }
    }
    this.hover.clear();
  }

  bindInput() {
    const toCanvas = (e) => [e.clientX * this.dpr, e.clientY * this.dpr];
    let lastT = 0;
    this.canvas.addEventListener('pointermove', (e) => {
      const [x, y] = toCanvas(e);
      const m = this.body.mouse, now = performance.now();
      const dt = Math.max(0.008, (now - lastT) / 1000);
      if (m.x >= 0 && dt < 0.2) { m.vx = m.vx * 0.5 + ((x - m.x) / dt) * 0.5; m.vy = m.vy * 0.5 + ((y - m.y) / dt) * 0.5; }
      m.x = x; m.y = y; m.lastMove = now; lastT = now;
    });
    this.canvas.addEventListener('pointerleave', () => { this.body.mouse.x = -1; });
    this.canvas.addEventListener('pointerdown', (e) => {
      this.sfx.unlock();
      const [x, y] = toCanvas(e);
      this.body.mouse.lastMove = performance.now();
      const t = this.targets.find((t) => x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h);
      if (t) this.activate(t);
      else if (this.mode) this.fx.shockwave(x, y);
    });
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (this.mode && this.mode.key && this.mode.key(k, this)) { e.preventDefault(); return; }
      if (k === 'escape' || k === 'h') this.goHome();
      else if (/^[0-9]$/.test(k) && MODES[(+k + 9) % 10]) this.setMode(MODES[(+k + 9) % 10]); // 1–9, 0 = 10th
      else if (k === 'p') this.setMode(party);
      else if (k === 'k') this.setMode(battle);
      else if (k === 'z') this.setMode(dangerzone);
      else if (k === 'c') { if (this.mode === filters) filters.home(this); else this.setMode(filters); }
      else if (k === ' ') { e.preventDefault(); this.fx.shockwave(this.W / 2, this.H / 2); }
      else if (k === 'm') { this.sfx.muted = !this.sfx.muted; this.say(this.sfx.muted ? 'Sound off' : 'Sound on'); }
      else if (k === 'v') { this.view = { video: 'silhouette', silhouette: 'dark', dark: 'video' }[this.view]; this.say('View: ' + this.view); }
      else if (k === 'b') { const p = this.tracker.picture; p.auto = !p.auto; this.say(p.auto ? 'Picture boost on' : 'Picture boost off: just as the camera sends it'); }
      else if (k === 'd') this.debug = !this.debug;
      else if (k === 'g' && this.tracker.ready) {
        this.say(!this.tracker.group ? 'Big group mode: finding up to 8 people…' : 'Normal mode');
        this.tracker.setGroupMode(!this.tracker.group);
      }
      else if (k === 'f') toggleFullscreen();
      else if (k === 'n' && this.mode) this.nextMode();
    });
    window.addEventListener('hashchange', () => {
      const m = MODES.find((m) => '#' + m.id === location.hash);
      if (m && m !== this.mode) this.setMode(m);
      if (!location.hash && this.mode) this.goHome();
    });
  }

  say(text) { this.toast = { text, t: 2.5 }; }

  activate(t) {
    this.sfx.select();
    this.fx.burst(t.x + t.w / 2, t.y + t.h / 2, { count: 30, speed: 500, size: 6 });
    if (t.mode) this.setMode(t.mode);
    else if (t.item) this.mode.pick(t.item, this);
    else if (t.chip) this.mode.choose(t.index, this);
    else if (t.corner === 'home') { if (!(this.mode && this.mode.home && this.mode.home(this))) this.goHome(); }
    else if (t.corner === 'next') this.nextMode();
    else if (t.corner === 'options') this.mode.toggleMenu(this);
  }

  // Slow for a few seconds: draw fewer pixels. If that doesn't make it faster,
  // the pixels weren't the problem (say, a TV that only does 30 pictures a
  // second), so go back to sharp and stay there.
  checkDrawSpeed(dt) {
    if (!this.tracker.ready) return;
    if (this.trial) {
      if ((this.trial.t += dt) < JUDGE_SECONDS) return;
      if (this.fps < this.trial.before * 1.12) { this.sharp = this.trial.from; this.sharpLocked = true; this.sizeCanvas(); }
      this.trial = null;
      this.slowFor = 0;
      return;
    }
    if (this.sharpLocked) return;
    this.slowFor = this.fps < SLOW_FPS ? this.slowFor + dt : 0;
    if (this.slowFor < SLOW_SECONDS) return;
    // The next step that really has fewer pixels on this screen.
    let next = this.sharp + 1;
    while (next < SHARPNESS.length && SHARPNESS[next] >= this.dpr * this.res) next++;
    if (next >= SHARPNESS.length) { this.sharpLocked = true; return; }
    this.trial = { t: 0, before: this.fps, from: this.sharp };
    this.sharp = next;
    this.sizeCanvas();
  }

  setMode(m) {
    if (this.mode && this.mode !== m && this.mode.exit) this.mode.exit(this);
    this.fx.clear();
    this.mode = null;
    this.mode = m;
    m.init(this);
    this.layoutTargets();
    this.say(m.hint);
    if (location.hash !== '#' + m.id) history.replaceState(null, '', '#' + m.id);
  }

  nextMode() {
    if (this.mode && this.mode.next && this.mode.next(this)) return; // modes with their own scenes
    const i = MODES.indexOf(this.mode);
    this.setMode(MODES[(i + 1) % MODES.length]);
  }

  goHome() {
    if (this.mode && this.mode.exit) this.mode.exit(this);
    this.fx.clear();
    this.mode = null;
    this.layoutTargets();
    history.replaceState(null, '', location.pathname + location.search);
  }

  // The loop itself: one bad frame must never freeze the app.
  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    try {
      this.frame(now);
      this.badFrames = Math.max(0, this.badFrames - 0.05);
    } catch (err) {
      this.recover(err);
    }
  }

  // Something threw while updating or drawing. Clean up and carry on; if the same
  // game keeps failing, leave it for the menu.
  recover(err) {
    if (this.lastError !== String(err)) console.error(err);
    this.lastError = String(err);
    if (this.ctx.reset) this.ctx.reset(); // drops any half-finished clip, transform or filter
    if (++this.badFrames < 5) return;
    this.badFrames = 0;
    const mode = this.mode;
    try { if (mode && mode.exit) mode.exit(this); } catch (_) { /* it's broken anyway */ }
    this.fx.clear();
    this.mode = null;
    try { this.homeBg.init(this); } catch (_) { /* the menu still works without it */ }
    this.layoutTargets();
    history.replaceState(null, '', location.pathname + location.search);
    if (mode) this.say(`${mode.title} hit a snag. Pick it again to restart it`);
  }

  frame(now) {
    const rawDt = Math.max(0.001, (now - this.last) / 1000);
    const dt = Math.min(1 / 30, rawDt);
    this.last = now;
    this.frameNo = (this.frameNo || 0) + 1;
    this.fps = this.fps * 0.95 + (1 / rawDt) * 0.05;
    this.body.engulfDt = dt;
    this.checkDrawSpeed(Math.min(0.1, rawDt)); // a hidden tab is not a slow one

    this.tracker.update(now);
    this.body.layout(this.W, this.H);
    this.body.refresh(now);
    for (const c of this.tracker.takeClaps()) {
      const [x, y] = this.body.toScreen(c.u, c.v);
      this.fx.shockwave(x, y);
    }

    this.updateHover(dt);
    this.fx.update(dt);
    const scene = this.mode || this.homeBg;
    scene.update(dt, this);
    if (this.toast.t > 0) this.toast.t -= dt;

    this.draw(scene);
  }

  updateHover(dt) {
    const hands = this.body.hands.filter((h) => !h.mouse);
    for (const t of this.targets) {
      // Corner buttons get a generous hit area; tiles use their own box.
      const inside = hands.some((h) => h.x >= t.x && h.x <= t.x + t.w && h.y >= t.y && h.y <= t.y + t.h);
      let p = this.hover.get(t.id) || 0;
      p = inside ? p + dt / t.hold : Math.max(0, p - dt * 1.5);
      if (p >= 1) { this.hover.set(t.id, 0); this.activate(t); return; }
      this.hover.set(t.id, p);
    }
  }

  draw(scene) {
    const { ctx, W, H } = this;
    ctx.setTransform(this.res, 0, 0, this.res, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    this.drawBackground(scene);
    scene.draw(ctx, this);
    this.fx.draw(ctx);
    if (!scene.hideHands) this.drawHands();
    if (this.targets.some((t) => t.item)) this.drawHome(this.mode ? this.mode.menuTitle || this.mode.title : 'Webcam Play');
    if (this.mode) this.drawCorners();
    if (this.targets.some((t) => t.chip)) this.drawChips();
    this.drawToast();
    if (this.debug) this.drawDebug();
  }

  // Which camera picture shows behind the drawing: the camera itself, the boosted copy, or none.
  showCamera(el) {
    if (this.cameraShown === el) return;
    if (this.cameraShown) this.cameraShown.classList.remove('shown');
    this.cameraShown = el;
    if (!el) return;
    if (el.parentNode !== this.camera) this.camera.append(el);
    el.classList.add('shown');
  }

  drawBackground(scene) {
    const { ctx, W, H, tracker } = this;
    const dim = scene.videoDim ?? 0;
    // Scenes at 1 paint the whole screen themselves.
    const live = tracker.cameraOn && this.view === 'video' && dim < 1;
    this.showCamera(live ? tracker.picture.source() : null);
    if (live) ctx.clearRect(0, 0, W, H);
    else { ctx.fillStyle = '#0b0820'; ctx.fillRect(0, 0, W, H); }
    if (!tracker.cameraOn) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#1a1040'); g.addColorStop(1, '#0b0820');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      return;
    }
    if (live && dim > 0) {
      ctx.fillStyle = `rgba(8,6,30,${dim})`;
      ctx.fillRect(0, 0, W, H);
    }
    if ((this.view === 'silhouette' || this.debug) && tracker.ready) this.drawSilhouette();
  }

  drawSilhouette() {
    const { tracker: t, body, ctx } = this;
    if (this.silCanvas.width !== t.gw) { this.silCanvas.width = t.gw; this.silCanvas.height = t.gh; this.silImg = this.silCtx.createImageData(t.gw, t.gh); this.silMask = null; }
    if (this.silMask !== t.mask) { // only when tracking has something new
      this.silMask = t.mask;
      const d = this.silImg.data;
      for (let i = 0; i < t.gw * t.gh; i++) {
        const m = t.mask[i];
        d[i * 4] = 90; d[i * 4 + 1] = 120 + m * 80; d[i * 4 + 2] = 255; d[i * 4 + 3] = m > 0.5 ? 150 : m * 80;
      }
      this.silCtx.putImageData(this.silImg, 0, 0);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.silCanvas, body.ox, body.oy, body.dw, body.dh);
  }

  // A small light on each hand: always in menus and in games played with the hands
  // (handLights). In other games it only fades in as a hand gets close to a button,
  // so people can still see what they're pointing at.
  drawHands() {
    const { ctx, H } = this;
    const always = !this.mode || this.mode.handLights || this.targets.some((t) => t.item);
    const r = H * 0.02;
    for (const h of this.body.hands) {
      if (h.mouse) continue;
      const alpha = always ? 1 : this.nearButton(h);
      if (alpha <= 0) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      // White inside deeper blue, to stand out against bright and dark rooms alike.
      const g = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, r * 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.25, 'rgba(225,246,255,0.95)');
      g.addColorStop(0.5, 'rgba(50,165,255,0.65)');
      g.addColorStop(1, 'rgba(50,165,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(h.x, h.y, r * 2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  // 1 with a hand on a button, fading to 0 a short way from it.
  nearButton(h) {
    let d = Infinity;
    for (const t of this.targets) {
      d = Math.min(d, Math.hypot(Math.max(t.x - h.x, 0, h.x - t.x - t.w), Math.max(t.y - h.y, 0, h.y - t.y - t.h)));
    }
    return Math.max(0, 1 - d / (this.H * 0.12));
  }

  // The glowing heading, drawn once and kept: a blur this size is slow every frame.
  headingImage(text) {
    const { W, H } = this;
    const key = [text, W, H, document.fonts.status].join();
    if (this.headKey === key) return this.head;
    const c = document.createElement('canvas');
    c.width = W; c.height = Math.ceil(H * 0.22);
    const g = c.getContext('2d');
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${H * 0.09}px "Baloo 2", system-ui, sans-serif`;
    g.fillStyle = '#fff';
    g.shadowColor = 'rgba(255,80,180,0.8)';
    g.shadowBlur = H * 0.03;
    g.fillText(text, W / 2, c.height / 2);
    this.headKey = key;
    this.head = c;
    return c;
  }

  drawHome(heading) {
    const { ctx, W, H } = this;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const head = this.headingImage(heading);
    ctx.drawImage(head, (W - head.width) / 2, H * 0.12 - head.height / 2);
    for (const t of this.targets) {
      if (!t.item) continue;
      const p = this.hover.get(t.id) || 0;
      const m = t.item;
      const grow = 1 + p * 0.06;
      const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
      const w = t.w * grow, h = t.h * grow;
      ctx.save();
      ctx.translate(cx, cy);
      roundRect(ctx, -w / 2, -h / 2, w, h, H * 0.03);
      ctx.fillStyle = 'rgba(20,14,50,0.72)';
      ctx.fill();
      ctx.lineWidth = H * 0.006;
      ctx.strokeStyle = m.color;
      ctx.stroke();
      if (p > 0) {
        // progress bar fills along the bottom
        ctx.save();
        roundRect(ctx, -w / 2, -h / 2, w, h, H * 0.03);
        ctx.clip();
        ctx.fillStyle = m.color;
        ctx.globalAlpha = 0.45;
        ctx.fillRect(-w / 2, h / 2 - h * p, w, h * p);
        ctx.restore();
      }
      const s = h * 0.42 / 0.82; // emojiSprite draws the emoji at 82% of its square
      ctx.drawImage(emojiSprite(m.icon, 256), -s / 2, -h * 0.1 - s * 0.54, s, s);
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${h * 0.13}px "Baloo 2", system-ui, sans-serif`;
      ctx.fillText(m.title, 0, h * 0.33);
      ctx.restore();
    }
    ctx.font = `600 ${H * 0.03}px "Baloo 2", system-ui, sans-serif`;
    ctx.fillStyle = '#fff';
    const t = this.tracker;
    let line;
    if (this.mode && this.mode.menuHint) line = this.mode.menuHint(this);
    else if (t.ready) line = 'Hold your hand over a picture to pick it  •  Clap for a shockwave!';
    else if (t.status === 'idle') line = 'Playing with the mouse  •  Click a picture to pick it';
    else if (t.status === 'ready') line = '';
    else line = t.status + (t.error ? '  •  You can still play with the mouse' : '');
    ctx.lineJoin = 'round'; // outlined, to read over a bright camera picture
    ctx.lineWidth = H * 0.009;
    ctx.strokeStyle = 'rgba(20,14,50,0.85)';
    ctx.strokeText(line, W / 2, H * 0.94);
    ctx.fillText(line, W / 2, H * 0.94);
    ctx.restore();
  }

  drawCorners() {
    const { ctx, H } = this;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.targets) {
      if (!t.corner) continue;
      const p = this.hover.get(t.id) || 0;
      const cx = t.x + t.w / 2, cy = t.y + t.h / 2, r = t.w * 0.36;
      ctx.globalAlpha = 0.55 + p * 0.45;
      ctx.fillStyle = 'rgba(20,14,50,0.7)';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = H * 0.005;
      ctx.stroke();
      if (p > 0) {
        ctx.strokeStyle = '#ffd60a';
        ctx.lineWidth = H * 0.012;
        ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = '#fff';
      ctx.font = `${r * 0.95}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
      ctx.fillText({ home: '🏠', next: '⏭️', options: '⚙️' }[t.corner], cx, cy + r * 0.05);
    }
    ctx.restore();
  }

  drawChips() {
    const { ctx, H } = this;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.targets) {
      if (!t.chip) continue;
      const p = this.hover.get(t.id) || 0;
      const on = this.mode.buttonActive && this.mode.buttonActive(t.index);
      ctx.globalAlpha = on ? 0.95 : 0.6 + p * 0.4;
      roundRect(ctx, t.x, t.y, t.w, t.h, t.w * 0.2);
      ctx.fillStyle = 'rgba(20,14,50,0.75)';
      ctx.fill();
      if (p > 0) {
        ctx.save(); ctx.clip();
        ctx.fillStyle = 'rgba(255,214,10,0.45)';
        ctx.fillRect(t.x, t.y + t.h * (1 - p), t.w, t.h * p);
        ctx.restore();
      }
      ctx.lineWidth = H * (on ? 0.007 : 0.003);
      ctx.strokeStyle = on ? '#ffd60a' : 'rgba(255,255,255,0.35)';
      roundRect(ctx, t.x, t.y, t.w, t.h, t.w * 0.2);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `${t.h * 0.42}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
      ctx.fillText(t.chip.icon, t.x + t.w / 2, t.y + t.h * 0.4);
      ctx.font = `700 ${t.h * 0.16}px "Baloo 2", system-ui, sans-serif`;
      ctx.fillText(t.chip.label, t.x + t.w / 2, t.y + t.h * 0.82, t.w * 0.95);
      // keyboard number in the corner
      ctx.globalAlpha *= 0.6;
      ctx.font = `700 ${t.h * 0.14}px "Baloo 2", system-ui, sans-serif`;
      ctx.fillText(String(t.index + 1), t.x + t.w * 0.13, t.y + t.h * 0.13);
    }
    ctx.restore();
  }

  drawToast() {
    if (this.toast.t <= 0) return;
    const { ctx, W, H } = this;
    ctx.save();
    ctx.globalAlpha = Math.min(1, this.toast.t);
    ctx.font = `700 ${H * 0.04}px "Baloo 2", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(this.toast.text).width + H * 0.08;
    const ty = this.targets.some((t) => t.chip) ? H * 0.74 : H * 0.86; // above the style buttons
    roundRect(ctx, W / 2 - w / 2, ty, w, H * 0.08, H * 0.04);
    ctx.fillStyle = 'rgba(20,14,50,0.8)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(this.toast.text, W / 2, ty + H * 0.04);
    ctx.restore();
  }

  drawDebug() {
    const { ctx, H } = this;
    ctx.save();
    ctx.fillStyle = '#0f0';
    for (const p of this.body.points) { ctx.fillRect(p.x - 4, p.y - 4, 8, 8); }
    ctx.fillStyle = '#ff0';
    for (const h of this.body.hands) { ctx.beginPath(); ctx.arc(h.x, h.y, 10, 0, Math.PI * 2); ctx.fill(); }
    ctx.font = `${H * 0.025}px monospace`;
    ctx.textAlign = 'left';
    const t = this.tracker;
    // What the person finder sees: green counts as a person, grey doesn't.
    for (const b of t.spots) {
      const [x, y] = this.body.toScreen(b.x, b.y);
      ctx.fillStyle = ctx.strokeStyle = b.person ? '#3dffa2' : '#999';
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, b.w * this.body.dw, b.h * this.body.dh);
      ctx.fillText(`${Math.round(b.score * 100)}%`, x + 6, Math.max(y, 0) + H * 0.03);
    }
    ctx.fillStyle = '#fff';
    ctx.fillText(`camera ${t.video.videoWidth}x${t.video.videoHeight}  screen ${this.W}x${this.H}  light ${(t.picture.light * 100).toFixed(0)}% ${t.picture.auto ? `x${t.picture.gain.toFixed(2)} g${t.picture.gamma.toFixed(2)}${t.picture.broken ? ' plain' : ''}` : 'plain'}  fps ${this.fps.toFixed(0)}  tracking ${t.trackFps.toFixed(0)}  model ${t.poseModel || "-"} ${t.group ? "group " : ""}tiles ${t.grid || "-"} ${t.delegate || ""} ${t.engine ? t.engine.kind : ""} ${(t.poseMs || 0).toFixed(0)}ms  people ${this.body.peopleCount}/${t.numPoses}${t.closeUps ? ` (${t.closeUps} close-up)` : ''}  finder ${t.spotMs >= 0 ? `${t.spotMs.toFixed(0)}ms` : 'off'}  ${t.status}`, 10, H - 14);
    const trouble = [t.restarts && `tracking restarted ${t.restarts}x (${t.lastBreak})`, this.lastError].filter(Boolean).join('  ');
    if (trouble) { ctx.fillStyle = '#ff8fab'; ctx.fillText(trouble.slice(0, 160), 10, H - 14 - H * 0.03); }
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function toggleFullscreen() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.();
}

// ---------------------------------------------------------------------------

const app = new App();
window.app = app; // handy for debugging

const startEl = document.getElementById('start');
const params = new URLSearchParams(location.search);

let begun = false;
async function begin(useCamera) {
  if (begun) return;
  begun = true;
  // Start is a click, so it's the moment to get the photo folder of last time back.
  // Before full screen, because the browser's question would close that again.
  if (app.photos.state === 'ask' && navigator.userActivation?.isActive) await app.photos.reopen();
  startEl.classList.add('hidden');
  app.keepAwake();
  app.sfx.unlock();
  if (!params.has('nofs')) toggleFullscreen();
  if (useCamera) app.tracker.start((s) => { if (s !== 'ready') app.say(s); });
  const m = MODES.find((m) => '#' + m.id === location.hash);
  if (m) app.setMode(m);
}

document.getElementById('go').addEventListener('click', () => begin(true));
document.getElementById('mouse').addEventListener('click', () => begin(false));
if (!params.has('mouse')) app.tracker.preload();

// Keep a copy of the app on this computer, so it opens fast and works offline (sw.js).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || params.has('sw'))) {
  window.addEventListener('load', async () => {
    try {
      await navigator.serviceWorker.register('sw.js');
      const reg = await navigator.serviceWorker.ready;
      const files = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin));
      setTimeout(() => reg.active.postMessage({ type: 'save', files }), 15000); // once play is under way
    } catch (e) { console.warn('offline copy unavailable', e); }
  });
}
if (params.has('autostart')) begin(!params.has('mouse'));
