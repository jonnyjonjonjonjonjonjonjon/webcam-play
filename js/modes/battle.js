// Hero battle: you are the hero, and King Krackle, a one-eyed crystal storm giant with
// two floating fists, has come to zap the planet. Punch and kick him, swat away his
// lightning balls, fill the power bar, then clap (or put both hands up) for a mega blast.
//
// Made for young children: nobody can lose. Getting zapped only costs some power.

import { rand, pick } from '../fx.js';
import { sounds, Popups, Shake } from './hitkit.js';
import { People } from './stillness.js';

const HP = 160;
const HANDS_UP = 0.7;     // seconds both hands must be up to fire the blast
const FINAL_WAIT = 8;     // then the finishing blast fires by itself
const LOOKS = [           // he comes back in new colours each round
  { rock: '#6b2f8f', dark: '#351650', light: '#b06be0', glow: '#b6ff3c' },
  { rock: '#0f7c86', dark: '#07404a', light: '#53d3d8', glow: '#ff9f1c' },
  { rock: '#a83a5b', dark: '#541a33', light: '#f58aa6', glow: '#6ff7ff' },
  { rock: '#4b5a78', dark: '#222c42', light: '#a4b6d8', glow: '#ff6bd6' },
];
const TAUNTS = ['Is that all?', 'I am the storm!', 'Ha ha ha!', 'Tiny hero!', 'Feel my fizz!'];
const OUCH = ['POW!', 'BAM!', 'WHAM!', 'KAPOW!', 'BOOF!', 'SMASH!'];
const HERO = ['#ffd60a', '#fff', '#4cc9f0', '#ff4d6d'];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const up = (h, pl) => h[1] < pl.nose[1] - pl.sw * 0.45;

export const battle = {
  id: 'battle',
  title: 'Hero battle',
  icon: '🦸',
  color: '#b6ff3c',
  hint: 'Punch and kick King Krackle! Swat his lightning balls away!',
  hideHands: true, // this game draws its own power gloves

  init(app) {
    this.app = app;
    this.people = new People();
    this.players = [];
    this.popups = new Popups();
    this.shake = new Shake();
    this.t = 0;
    this.round = 0;
    this.power = 0;
    this.newRound();
  },

  resize() { this.orbs = []; },

  newRound() {
    const { W, H } = this.app;
    this.round++;
    this.look = LOOKS[(this.round - 1) % LOOKS.length];
    this.maxHp = HP * (1 + 0.25 * Math.min(4, this.round - 1));
    this.hp = this.shownHp = this.maxHp;
    this.orbs = [];
    this.blast = null;
    this.handsUp = 0;
    this.finalT = 0;
    this.roared = false;
    this.b = {
      x: W * 0.72, y: -H * 0.4, side: 1, sideT: 7,
      sq: 0, sqV: 0, flash: 0, cool: 0, kx: 0, ky: 0,
      attackT: 3, wind: 0, fist: 0, tauntT: 5, blink: 2,
    };
    this.go('intro');
  },

  go(state) { this.state = state; this.stateT = 0; },

  R() { return this.app.H * 0.17; },
  anger() { return 1 - this.hp / this.maxHp; },
  finalReady() { return this.state === 'fight' && this.hp <= 0; },
  ready() { return this.state === 'fight' && this.power >= 1; },

  // The player he is squaring up to: whoever is nearest.
  target() {
    let best = null, bd = Infinity;
    for (const pl of this.players) {
      const d = Math.abs(pl.nose[0] - this.b.x);
      if (d < bd) { bd = d; best = pl; }
    }
    return best;
  },

  chest(pl) { return [pl.nose[0], pl.nose[1] + pl.sw * 0.9]; },

  update(dt, app) {
    this.t += dt;
    this.stateT += dt;
    this.players = this.people.update(app, dt);
    this.popups.update(dt);
    this.shake.update(dt);
    this.shownHp += (Math.max(0, this.hp) - this.shownHp) * Math.min(1, dt * 5);

    const b = this.b;
    b.flash = Math.max(0, b.flash - dt * 4);
    b.cool = Math.max(0, b.cool - dt);
    b.sqV += (-b.sq * 200 - b.sqV * 9) * dt;
    b.sq += b.sqV * dt;
    b.kx *= Math.exp(-dt * 5);
    b.ky *= Math.exp(-dt * 5);
    b.blink -= dt;
    if (b.blink < -0.14) b.blink = rand(1.5, 4);

    if (this.state === 'win') {
      if (this.stateT > 8) this.newRound();
      return;
    }
    this.moveBoss(dt);
    if (this.state === 'intro') {
      if (this.stateT > 1.1 && !this.roared) { this.roared = true; this.laugh(); this.shake.kick(app.H * 0.012); }
      if (this.stateT > 3.2) this.go('fight');
    } else if (this.state === 'blast') {
      this.updateBlast(dt);
    } else {
      this.checkHits();
      if (!this.finalReady()) this.attack(dt);
      this.checkBlastPose(dt);
    }
    this.moveOrbs(dt);
  },

  // Hover beside the nearest player, close enough to punch, and swap sides now and then.
  moveBoss(dt) {
    const { W, H } = this.app, b = this.b, R = this.R();
    const pl = this.target();
    let tx = W * 0.7, ty = H * 0.42;
    if (pl) {
      if (this.state === 'fight' && !this.finalReady() && !b.wind) b.sideT -= dt;
      if (b.sideT <= 0) { b.side *= -1; b.sideT = rand(6, 9); }
      const gap = pl.sw * 0.8 + R * 1.15, lo = R * 1.5, hi = W - R * 1.5;
      const spot = (side) => pl.nose[0] + side * gap;
      if ((spot(b.side) < lo || spot(b.side) > hi) && spot(-b.side) >= lo && spot(-b.side) <= hi) b.side *= -1;
      tx = clamp(spot(b.side), lo, hi);
      ty = clamp(pl.nose[1] + pl.sw * 0.5, H * 0.36, H * 0.62);
    }
    ty += Math.sin(this.t * 1.7) * H * 0.025;
    const k = Math.min(1, dt * (this.state === 'intro' ? 2 : 2.4));
    b.x += (tx - b.x) * k + b.kx * dt;
    b.y += (ty - b.y) * k + b.ky * dt;
  },

  // Any fast hand, elbow, knee or foot counts, and so does charging into him.
  checkHits() {
    const { H, body } = this.app, b = this.b, R = this.R();
    if (b.cool > 0 || b.y < 0) return;
    let hit = null;
    const test = (p) => {
      if (hit || Math.hypot(p.x - b.x, p.y - b.y) > R * 1.3) return;
      if (Math.hypot(p.vx, p.vy) > H * 0.4) hit = { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
    };
    body.hands.forEach(test);
    for (const p of body.points) if (p.limb) test(p);
    if (!hit) {
      for (let k = 0; k < 8 && !hit; k++) {
        const a = (k / 8) * Math.PI * 2, x = b.x + Math.cos(a) * R * 0.8, y = b.y + Math.sin(a) * R * 0.8;
        if (body.sample(x, y) < 0.5 || body.motionAt(x, y) < 0.3) continue;
        const [vx, vy] = body.velocityAt(x, y, H * 0.2);
        if (Math.hypot(vx, vy) > H * 0.4) hit = { x, y, vx, vy };
      }
    }
    if (hit) this.punch(hit);
  },

  punch({ x, y, vx, vy }) {
    const { H, fx, sfx } = this.app, b = this.b;
    const sp = Math.hypot(vx, vy) || 1, s = Math.min(1, sp / (H * 3));
    b.cool = 0.24;
    b.flash = 1;
    b.sqV += 3 + s * 4;
    b.kx += (vx / sp) * H * (0.25 + s * 0.4);
    b.ky += (vy / sp) * H * (0.1 + s * 0.2);
    this.shake.kick(H * 0.005 * (1 + s * 2));
    sounds.thwack(sfx, 0.4 + s * 0.6);
    fx.burst(x, y, { count: 14 + (s * 18 | 0), speed: 400 + s * 500, size: 6, colors: [this.look.glow, this.look.light, '#fff'], shape: 'rect', gravity: 500 });
    if (Math.random() < 0.5) this.popups.add(x, y - H * 0.06, pick(OUCH), { color: pick(['#ffd60a', '#fff', this.look.glow]), size: 1 + s * 0.4 });
    if (this.hp > 0) this.damage(1.2 + s * 1.3);
    this.addPower(0.05);
  },

  damage(n) {
    const before = this.anger();
    this.hp = Math.max(0, this.hp - n);
    const after = this.anger();
    if (this.hp <= 0) {
      this.power = 1;
      this.finalT = 0;
      this.orbs = [];
      this.b.wind = 0;
      this.app.sfx.chime();
    } else if ((before < 0.35 && after >= 0.35) || (before < 0.7 && after >= 0.7)) {
      this.popups.add(this.b.x, this.b.y - this.R() * 1.5, pick(['Now I am CROSS!', 'Grrrr!']), { color: this.look.glow });
      this.laugh();
    }
  },

  addPower(n) {
    const was = this.power;
    this.power = clamp(this.power + n, 0, 1);
    if (was < 1 && this.power >= 1) this.app.sfx.chime();
  },

  attack(dt) {
    const { H } = this.app, b = this.b, pl = this.target();
    b.fist = Math.max(0, b.fist - dt * 4);
    b.tauntT -= dt;
    if (b.tauntT <= 0) {
      b.tauntT = rand(7, 11);
      this.popups.add(b.x, b.y - this.R() * 1.5, pick(TAUNTS), { color: this.look.glow, size: 0.8 });
    }
    if (!pl) { b.wind = 0; return; }
    if (b.wind > 0) {
      b.wind += dt;
      if (b.wind < 1) return;
      b.wind = 0;
      b.fist = 1;
      b.attackT = rand(2.4, 3.4) - this.anger() * 1.1;
      const [x, y] = this.fistPos(-b.side), [cx, cy] = this.chest(pl);
      const d = Math.hypot(cx - x, cy - y) || 1, sp = H * (0.26 + this.anger() * 0.12);
      this.orbs.push({ x, y, vx: ((cx - x) / d) * sp, vy: ((cy - y) / d) * sp, sp, r: H * 0.045, pl, age: 0, out: false });
      if (this.app.sfx.allow(8)) this.app.sfx.tone('sawtooth', 700, 160, 0.35, 0.12);
      return;
    }
    b.attackT -= dt;
    if (b.attackT <= 0) {
      b.wind = 0.001;
      if (this.app.sfx.allow(8)) this.app.sfx.tone('triangle', 160, 640, 0.9, 0.12);
    }
  },

  moveOrbs(dt) {
    const { W, H, body, fx, sfx } = this.app;
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const o = this.orbs[i];
      o.age += dt;
      if (!o.out && this.players.includes(o.pl)) {
        // Turn gently towards the player: slow enough to duck or step aside.
        const [cx, cy] = this.chest(o.pl), d = Math.hypot(cx - o.x, cy - o.y) || 1;
        const k = Math.min(1, dt * 0.8);
        o.vx += ((cx - o.x) / d * o.sp - o.vx) * k;
        o.vy += ((cy - o.y) / d * o.sp - o.vy) * k;
        const hand = body.hands.find((h) => Math.hypot(h.x - o.x, h.y - o.y) < o.r + H * 0.05);
        if (hand && o.age > 0.15) {
          this.orbs.splice(i, 1);
          sounds.slash(sfx, 0.7);
          fx.burst(o.x, o.y, { count: 26, speed: 600, size: 6, colors: [this.look.glow, ...HERO], gravity: 0 });
          this.popups.add(o.x, o.y - H * 0.05, 'Blocked!', { color: '#4cc9f0' });
          this.addPower(0.14);
          continue;
        }
        if (d < o.pl.sw * 0.5) {
          this.orbs.splice(i, 1);
          this.power = Math.max(0, this.power - 0.2);
          this.shake.kick(H * 0.01);
          if (sfx.allow(8)) { sfx.noiseBurst(0.3, 0.35, 3000, 3); sfx.tone('square', 220, 60, 0.3, 0.1); }
          fx.burst(o.x, o.y, { count: 30, speed: 500, size: 5, colors: [this.look.glow, '#fff'], gravity: 0 });
          this.popups.add(o.x, o.y - H * 0.08, 'Zap! Block it with your hands!', { color: this.look.glow, size: 0.7 });
          continue;
        }
      }
      if (fx.push(o)) o.out = true; // a clap sends them flying
      o.x += o.vx * dt; o.y += o.vy * dt;
      if (o.age > 7 || o.x < -o.r * 3 || o.x > W + o.r * 3 || o.y < -o.r * 3 || o.y > H + o.r * 3) this.orbs.splice(i, 1);
    }
  },

  // Not every clap is seen, so holding both hands up works too.
  checkBlastPose(dt) {
    if (this.finalReady() && (this.finalT += dt) > FINAL_WAIT) { this.fire(); return; }
    if (!this.ready()) { this.handsUp = 0; return; }
    const pl = this.players.find((p) => !p.virtual && p.hands.length === 2 && p.hands.every((h) => up(h, p)));
    this.handsUp = pl ? this.handsUp + dt : Math.max(0, this.handsUp - dt * 2);
    if (this.handsUp > HANDS_UP) this.fire(pl);
  },

  onShockwave() { if (this.ready()) this.fire(); },

  fire(pl = this.target()) {
    const { W, H, sfx } = this.app;
    this.blast = { pl, from: pl ? this.chest(pl) : [W / 2, H], final: this.hp <= 0, hit: false };
    this.power = 0;
    this.handsUp = 0;
    this.orbs = [];
    this.b.wind = 0;
    this.go('blast');
    if (sfx.allow(12)) { sfx.tone('sawtooth', 120, 900, 0.7, 0.2); sfx.tone('triangle', 240, 1800, 0.7, 0.2); }
  },

  updateBlast() {
    const { H, fx, sfx } = this.app, B = this.blast, b = this.b;
    if (B.pl && this.players.includes(B.pl)) B.from = this.chest(B.pl);
    if (this.stateT < 0.45) return;
    if (!B.hit) {
      B.hit = true;
      sounds.boom(sfx);
      this.shake.kick(H * 0.025);
      this.popups.add(b.x, b.y - this.R() * 1.4, 'MEGA BLAST!', { color: '#ffd60a', size: 1.5 });
    }
    b.flash = 1;
    b.sq = Math.sin(this.t * 40) * 0.5;
    fx.burst(b.x, b.y, { count: 4, speed: 900, size: 7, colors: HERO, gravity: 0, life: 0.5 });
    if (this.stateT < 1.5) return;
    this.blast = null;
    if (B.final) { this.win(); return; }
    this.go('fight');
    b.attackT = 2.5;
    b.kx = b.side * H * 0.8;
    this.damage(18);
  },

  win() {
    const { H, fx, sfx } = this.app, b = this.b;
    this.go('win');
    sounds.boom(sfx);
    sounds.fanfare(sfx);
    this.shake.kick(H * 0.04);
    fx.burst(b.x, b.y, { count: 200, speed: 1300, size: 9, shape: 'rect', gravity: 500, life: 1.8 });
    fx.burst(b.x, b.y, { count: 80, speed: 800, size: 8, colors: [this.look.glow, this.look.light], gravity: 200, life: 1.5 });
  },

  laugh() {
    const { sfx } = this.app;
    if (!sfx.allow(8)) return;
    for (let i = 0; i < 4; i++) sfx.tone('sawtooth', 150 - i * 14, 85 - i * 8, 0.17, 0.2, i * 0.2);
  },

  // side: -1 = his fist on the left of the screen, 1 = on the right.
  fistPos(side) {
    const b = this.b, R = this.R();
    const near = side === -b.side; // the one next to the player does the throwing
    const w = near ? Math.min(1, b.wind) : 0, f = near ? b.fist : 0;
    return [
      b.x + side * R * (1.45 - w * 0.1 + f * 0.5),
      b.y + R * (0.35 - w * 1.2 + Math.sin(this.t * 2.3 + side) * 0.1),
    ];
  },

  draw(ctx, app) {
    const { W, H } = app;
    ctx.save();
    this.shake.apply(ctx);
    if (this.state !== 'win') this.drawBoss(ctx);
    for (const o of this.orbs) this.drawOrb(ctx, o.x, o.y, o.r);
    if (this.blast) this.drawBeam(ctx);
    this.drawGloves(ctx);
    ctx.restore();

    this.popups.draw(ctx, H);
    if (this.state === 'win') { this.drawWin(ctx); return; }
    this.drawHealth(ctx);
    if (this.state !== 'intro') this.drawPower(ctx); // the hint is there at first
    if (this.state === 'intro' && this.stateT > 0.8) {
      words(ctx, 'KING KRACKLE', W / 2, H * 0.27, H * 0.13, this.look.glow);
      words(ctx, this.round > 1 ? 'is back, and stronger!' : 'is attacking! Fight, hero!', W / 2, H * 0.38, H * 0.06);
    } else if (this.ready()) {
      const s = 1 + Math.sin(this.t * 9) * 0.05;
      words(ctx, this.finalReady() ? 'FINISHING MOVE!' : 'POWER UP!', W / 2, H * 0.24, H * 0.11 * s, '#ffd60a');
      words(ctx, 'Clap, or put both hands up!', W / 2, H * 0.33, H * 0.055);
    }
  },

  drawBoss(ctx) {
    const b = this.b, R = this.R(), L = this.look, anger = this.anger();
    for (const side of [-1, 1]) this.drawFist(ctx, side);

    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(Math.sin(this.t * 1.3) * 0.05 + (anger > 0.7 ? Math.sin(this.t * 30) * 0.012 : 0));
    const sq = clamp(b.sq * 0.12, -0.25, 0.25);
    ctx.scale(1 + sq, 1 - sq);
    ctx.lineJoin = 'round';

    // Swirling storm tail instead of legs
    for (let i = 0; i < 4; i++) {
      const w = R * (0.72 - i * 0.16);
      ctx.fillStyle = i % 2 ? L.dark : L.rock;
      ctx.beginPath();
      ctx.ellipse(Math.sin(this.t * 5 + i) * R * 0.09 * i, R * (0.85 + i * 0.22), w, R * 0.17, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crown of crystal spikes, each a different height
    [[-0.72, 0.5], [-0.38, 0.85], [0, 0.62], [0.38, 0.95], [0.72, 0.45]].forEach(([px, h], i) => {
      const y0 = -R * (0.92 - Math.abs(px) * 0.45);
      poly(ctx, [[px * R - R * 0.17, y0 + R * 0.2], [px * R * 1.15, y0 - R * h], [px * R + R * 0.17, y0 + R * 0.2]]);
      ctx.fillStyle = i % 2 ? L.light : L.glow;
      ctx.fill();
      ctx.lineWidth = R * 0.045; ctx.strokeStyle = L.dark; ctx.stroke();
    });

    // Lumpy crystal body with lighter facets
    poly(ctx, BODY.map(([x, y]) => [x * R, y * R]));
    ctx.fillStyle = L.rock; ctx.fill();
    ctx.lineWidth = R * 0.07; ctx.strokeStyle = L.dark; ctx.stroke();
    for (const [f, light] of FACETS) {
      poly(ctx, f.map(([x, y]) => [x * R, y * R]));
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = light ? L.light : L.dark;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Glowing cracks spread as he loses health
    ctx.strokeStyle = L.glow;
    ctx.lineWidth = R * 0.045;
    CRACKS.forEach((c, i) => {
      if (anger * CRACKS.length <= i) return;
      ctx.beginPath();
      c.forEach(([x, y], j) => (j ? ctx.lineTo(x * R, y * R) : ctx.moveTo(x * R, y * R)));
      ctx.stroke();
    });

    this.drawFace(ctx, R, L, anger);
    if (b.flash > 0) {
      ctx.globalAlpha = b.flash * 0.55;
      ctx.fillStyle = '#fff';
      poly(ctx, BODY.map(([x, y]) => [x * R, y * R]));
      ctx.fill();
    }
    ctx.restore();
  },

  drawFace(ctx, R, L, anger) {
    const b = this.b, pl = this.target(), ey = -R * 0.2, er = R * 0.4;
    let lx = 0, ly = 0;
    if (pl) {
      const dx = pl.nose[0] - b.x, dy = pl.nose[1] - b.y - ey, d = Math.hypot(dx, dy) || 1;
      lx = (dx / d) * er * 0.4; ly = (dy / d) * er * 0.4;
    }
    if (b.flash > 0.3 || b.blink < 0) { // squeezed shut
      ctx.strokeStyle = L.dark; ctx.lineWidth = R * 0.09; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-er, ey - R * 0.08); ctx.lineTo(0, ey + R * 0.08); ctx.lineTo(er, ey - R * 0.08); ctx.stroke();
    } else {
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(0, ey, er, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = R * 0.06; ctx.strokeStyle = L.dark; ctx.stroke();
      ctx.fillStyle = L.glow;
      ctx.beginPath(); ctx.arc(lx, ey + ly, er * 0.55, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#160a24';
      ctx.beginPath(); ctx.arc(lx * 1.15, ey + ly * 1.15, er * 0.28, 0, Math.PI * 2); ctx.fill();
      // Heavy eyelid: droops more the crosser he gets
      ctx.save();
      ctx.beginPath(); ctx.arc(0, ey, er * 1.05, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = L.dark;
      ctx.fillRect(-er * 1.1, ey - er * 1.1, er * 2.2, er * (0.35 + anger * 0.35));
      ctx.restore();
    }
    // Wide zigzag grin that opens to roar when he winds up
    const open = R * (0.1 + Math.min(1, b.wind) * 0.22 + (this.state === 'intro' && this.roared ? 0.15 : 0));
    const my = R * 0.42, mw = R * 0.5, n = 6;
    ctx.fillStyle = '#160a24';
    ctx.beginPath();
    ctx.moveTo(-mw, my - R * 0.06);
    for (let i = 1; i <= n; i++) ctx.lineTo(-mw + (i / n) * mw * 2, my + (i % 2 ? R * 0.05 : -R * 0.04));
    for (let i = n; i >= 0; i--) ctx.lineTo((-mw + (i / n) * mw * 2) * 0.9, my + open + (i % 2 ? R * 0.1 : 0));
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = L.glow; ctx.lineWidth = R * 0.035; ctx.stroke();
  },

  drawFist(ctx, side) {
    const b = this.b, R = this.R(), L = this.look, [x, y] = this.fistPos(side), r = R * 0.36;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(side, 1);
    ctx.fillStyle = L.rock; ctx.strokeStyle = L.dark; ctx.lineWidth = R * 0.055; ctx.lineJoin = 'round';
    poly(ctx, [[-0.9, -0.6], [-0.2, -1], [0.7, -0.8], [1, 0], [0.7, 0.8], [-0.4, 0.95], [-1, 0.3]].map(([a, c]) => [a * r, c * r]));
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = L.light;
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(r * 0.6, r * (-0.5 + i * 0.5), r * 0.2, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
    if (side === -b.side && b.wind > 0) this.drawOrb(ctx, x, y, this.app.H * 0.045 * Math.min(1, b.wind) * 1.3);
  },

  drawOrb(ctx, x, y, r) {
    if (r < 1) return;
    ctx.save();
    ctx.translate(x, y);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 2);
    g.addColorStop(0, '#fff'); g.addColorStop(0.4, this.look.glow); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r * 2, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = r * 0.14;
    for (let i = 0; i < 5; i++) {
      const a = i * 1.257 + this.t * 3;
      const bolt = () => {
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5);
        ctx.lineTo(Math.cos(a + 0.3) * r * 1.1, Math.sin(a + 0.3) * r * 1.1);
        ctx.lineTo(Math.cos(a - 0.1) * r * rand(1.4, 1.9), Math.sin(a - 0.1) * r * rand(1.4, 1.9));
        ctx.stroke();
      };
      ctx.strokeStyle = i % 2 ? '#fff' : this.look.glow;
      bolt();
    }
    ctx.restore();
  },

  drawBeam(ctx) {
    const { H } = this.app, b = this.b, [x0, y0] = this.blast.from, t = this.stateT;
    ctx.save();
    ctx.lineCap = 'round';
    if (t < 0.45) { // gathering power
      const k = t / 0.45;
      HERO.forEach((c, i) => {
        ctx.strokeStyle = c; ctx.lineWidth = H * 0.012;
        ctx.beginPath(); ctx.arc(x0, y0, H * (0.3 * (1 - k) + 0.03 * (i + 1)), t * 9 + i, t * 9 + i + 4); ctx.stroke();
      });
    } else {
      const k = Math.min(1, (t - 0.45) / 0.12), fade = clamp((1.5 - t) / 0.2, 0, 1);
      const x1 = x0 + (b.x - x0) * k, y1 = y0 + (b.y - y0) * k;
      [['#ff4d6d', 0.15], ['#ffd60a', 0.11], ['#4cc9f0', 0.075], ['#fff', 0.04]].forEach(([c, w], i) => {
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = c;
        ctx.lineWidth = Math.max(1, H * w * fade * (1 + Math.sin(this.t * 35 + i) * 0.12));
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      });
    }
    ctx.restore();
  },

  // Power gloves: a glowing ring and star on every hand, brighter as power builds.
  drawGloves(ctx) {
    const { H, body } = this.app, full = this.power >= 1;
    for (const h of body.hands) {
      const r = H * (0.024 + this.power * 0.014) * (full ? 1 + Math.sin(this.t * 12) * 0.12 : 1);
      ctx.save();
      ctx.translate(h.x, h.y);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 2);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.45, full ? 'rgba(255,214,10,0.8)' : 'rgba(50,165,255,0.7)');
      g.addColorStop(1, 'rgba(50,165,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, r * 2, 0, Math.PI * 2); ctx.fill();
      ctx.rotate(this.t * 2);
      star(ctx, r * 0.8);
      ctx.fillStyle = full ? '#fff' : '#ffd60a'; ctx.fill();
      ctx.lineWidth = r * 0.12; ctx.strokeStyle = 'rgba(20,14,50,0.7)'; ctx.stroke();
      ctx.restore();
    }
  },

  drawHealth(ctx) {
    const { W, H } = this.app, w = Math.min(W * 0.5, H * 0.9);
    bar(ctx, (W - w) / 2, H * 0.065, w, H * 0.04, this.shownHp / this.maxHp, this.look.glow, H);
    words(ctx, `King Krackle${this.round > 1 ? `  •  round ${this.round}` : ''}`, W / 2, H * 0.04, H * 0.038);
  },

  drawPower(ctx) {
    const { W, H } = this.app, w = Math.min(W * 0.4, H * 0.7);
    const full = this.power >= 1;
    bar(ctx, (W - w) / 2, H * 0.945, w, H * 0.035, this.power, full && Math.sin(this.t * 14) > 0 ? '#fff' : '#ffd60a', H);
    words(ctx, '⚡ Hero power', W / 2, H * 0.92, H * 0.034);
  },

  drawWin(ctx) {
    const { W, H, fx } = this.app, t = this.stateT;
    const pop = t < 0.3 ? 0.4 + t * 2.6 : 1 + Math.sin(this.t * 4) * 0.03;
    words(ctx, 'YOU SAVED THE WORLD!', W / 2, H * 0.24, H * 0.12 * pop, '#ffd60a');
    if (t > 1.2) words(ctx, 'Do your best hero pose!', W / 2, H * 0.35, H * 0.06);
    if (t > 5) words(ctx, `Uh oh... he's coming back in ${Math.max(1, Math.ceil(8 - t))}`, W / 2, H * 0.9, H * 0.055, this.look.glow);
    if (t < 5 && Math.random() < 0.06) {
      fx.burst(rand(W * 0.1, W * 0.9), rand(H * 0.1, H * 0.5), { count: 40, speed: 600, size: 6, gravity: 300, life: 1.1 });
      this.app.sfx.pop(1.4);
    }
  },
};

// ---------------------------------------------------------------------------
// King Krackle's shape, in units of his radius.

const BODY = [[-0.45, -0.95], [0.1, -1.02], [0.6, -0.85], [0.98, -0.35], [1.05, 0.2], [0.75, 0.72], [0.25, 1], [-0.35, 0.96], [-0.85, 0.62], [-1.06, 0.08], [-0.92, -0.5]];
const FACETS = [
  [[[-0.45, -0.95], [0.1, -1.02], [-0.2, -0.62], [-0.92, -0.5]], true],
  [[[-0.92, -0.5], [-1.06, 0.08], [-0.6, 0.1], [-0.55, -0.35]], true],
  [[[0.98, -0.35], [1.05, 0.2], [0.75, 0.72], [0.6, 0.15]], false],
  [[[0.75, 0.72], [0.25, 1], [-0.35, 0.96], [0.1, 0.78]], false],
];
const CRACKS = [
  [[0.98, -0.35], [0.7, -0.2], [0.75, 0], [0.55, 0.12]],
  [[-0.85, 0.62], [-0.62, 0.45], [-0.68, 0.28], [-0.5, 0.15]],
  [[-0.45, -0.95], [-0.38, -0.78], [-0.5, -0.68]],
  [[0.25, 1], [0.2, 0.85], [0.38, 0.8], [0.62, 0.6]],
  [[0.6, -0.85], [0.45, -0.7], [0.55, -0.55]],
  [[-1.06, 0.08], [-0.85, 0], [-0.8, -0.2], [-0.62, -0.25]],
];

function poly(ctx, pts) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function star(ctx, r) {
  poly(ctx, Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2, d = i % 2 ? r * 0.45 : r;
    return [Math.cos(a) * d, Math.sin(a) * d];
  }));
}

function bar(ctx, x, y, w, h, k, color, H) {
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2);
  ctx.fillStyle = 'rgba(20,14,50,0.75)'; ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w * clamp(k, 0, 1), h);
  ctx.restore();
  ctx.lineWidth = H * 0.005; ctx.strokeStyle = '#fff'; ctx.stroke();
  ctx.restore();
}

function words(ctx, text, x, y, size, color = '#fff') {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.font = `800 ${size}px "Baloo 2", system-ui, sans-serif`;
  ctx.lineWidth = size * 0.2;
  ctx.strokeStyle = 'rgba(20,10,40,0.85)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}
