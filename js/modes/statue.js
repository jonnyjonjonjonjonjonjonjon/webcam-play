// Statue challenge: everyone strikes a pose and freezes. Feathers tickle noses,
// a fly lands on someone, silly noises go off. A wobble meter over each head
// shows who's cracking; the last statue standing wins. Anyone who cracks
// becomes a Tickler and can wave feathers at the statues still left.

import { rand, pick } from '../fx.js';
import { People, drawVirtualPlayer, bigText, silly, EMOJI_FONT } from './stillness.js';

const POSE_TIME = 4;      // countdown to strike a pose
const GRACE = 1;          // seconds after "FREEZE" before wobbling counts
const ROUND_TIME = 30;
const END_TIME = 6;
const WOBBLE_FREE = 0.6;  // wobble below this never fills the meter (tracking jitter, breathing)
const FILL_RATE = 0.45;   // meter filled per second per unit of wobble above WOBBLE_FREE

const NOISES = [
  { text: 'PFFFRT!', color: '#a3e635', play: (s) => silly.fart(s) },
  { text: 'QUACK!', color: '#ffd60a', play: (s) => silly.quack(s) },
  { text: 'HONK!', color: '#ff9f1c', play: (s) => silly.honk(s) },
  { text: 'BOING!', color: '#4cc9f0', play: (s) => s.boing(1.4, 0.9) },
  { text: 'WHEEE!', color: '#ff8fab', play: (s) => silly.slideUp(s) },
];

export const statue = {
  id: 'statue',
  title: 'Statue challenge',
  icon: '🗿',
  color: '#c9ada7',
  hint: 'Strike a pose and freeze! Last statue standing wins.',
  videoDim: 0.12,

  init(app) {
    this.app = app;
    this.people = new People();
    this.round = 0;
    this.best = 0;
    this.startPose();
  },

  resize() {},

  startPose() {
    this.phase = 'pose';
    this.t = 0;
    this.things = [];   // feathers, flies
    this.pops = [];     // comic words
    this.nextThing = 2;
    this.result = null;
    this.lastTick = 0;
    for (const pl of this.people.players.values()) pl.data = {};
  },

  startFreeze() {
    this.phase = 'freeze';
    this.t = 0;
    this.round++;
    this.roundTime = this.round === 1 ? 25 : ROUND_TIME;
    this.startCount = this.people.list.length;
    for (const pl of this.people.list) pl.data = { meter: 0, cracked: false, inRound: true };
    this.app.sfx.chime();
  },

  endRound(reason) {
    const { fx, W, H, sfx } = this.app;
    this.phase = 'end';
    this.t = 0;
    const players = this.people.list.filter((p) => p.data.inRound);
    const standing = players.filter((p) => !p.data.cracked);
    const solo = this.startCount <= 1;
    if (solo) {
      const pl = players[0];
      const lasted = pl ? (pl.data.cracked ? pl.data.lasted : this.roundTime) : 0;
      const isBest = lasted > this.best + 0.05;
      this.best = Math.max(this.best, lasted);
      if (pl && !pl.data.cracked) this.result = { big: 'STATUE MASTER!', small: `You stayed still for all ${this.roundTime} seconds!`, winners: [pl] };
      else this.result = { big: `${lasted.toFixed(1)} seconds!`, small: isBest ? 'A new best! Can you beat it?' : `Your best is ${this.best.toFixed(1)} s. Try again!`, winners: [] };
    } else if (standing.length) {
      this.result = { big: standing.length === 1 ? 'CHAMPION STATUE!' : 'STATUE SQUAD!', small: standing.length === 1 ? 'The last one still wins the crown' : `${standing.length} statues made it all the way`, winners: standing };
    } else {
      this.result = { big: 'EVERYONE WOBBLED!', small: 'Jelly people! One more go?', winners: [] };
    }
    if (this.result.winners.length) {
      silly.fanfare(sfx);
      for (const w of this.result.winners) fx.burst(w.head[0], w.head[1], { count: 60, speed: 700, size: 7, shape: 'rect', gravity: 500 });
    } else {
      sfx.boing(1.6, 0.8);
    }
    fx.burst(W / 2, H * 0.3, { count: 40, speed: 600, size: 6, shape: 'rect', gravity: 400 });
  },

  crack(pl) {
    const { fx, sfx } = this.app;
    pl.data.cracked = true;
    pl.data.lasted = this.t - GRACE;
    pl.data.crackT = 0;
    silly.slideDown(sfx);
    fx.burst(pl.head[0], pl.head[1], { count: 40, speed: 550, size: 6, gravity: 700 });
    this.pops.push({ text: pick(['WOBBLE!', 'CRACK!', 'WIBBLE!', 'OOPS!']), color: '#ff4d6d', x: pl.head[0], y: pl.head[1] - pl.sw * 0.9, t: 0, size: this.app.H * 0.08, rot: rand(-0.2, 0.2) });
  },

  update(dt, app) {
    const { H, W, sfx } = app;
    const list = this.people.update(app, dt, WOBBLE_FREE);
    this.t += dt;

    for (const p of this.pops) p.t += dt;
    this.pops = this.pops.filter((p) => p.t < 1.4);

    if (this.phase === 'pose') {
      // Wait for somebody to be in view, then count down.
      if (!list.length) { this.t = 0; return; }
      const left = Math.ceil(POSE_TIME - this.t);
      if (left !== this.lastTick && left <= 3 && left > 0) { this.lastTick = left; silly.tick(sfx); }
      if (this.t >= POSE_TIME) this.startFreeze();
    } else if (this.phase === 'freeze') {
      const counting = this.t > GRACE;
      for (const pl of list) {
        const d = pl.data;
        if (!d.inRound) { d.inRound = true; d.meter = 0; d.cracked = this.t > GRACE + 3; d.late = d.cracked; d.lasted = 0; d.crackT = 2; }
        if (d.cracked) { d.crackT += dt; this.tickler(pl, dt); continue; }
        const over = Math.max(0, pl.wobble - WOBBLE_FREE);
        d.rising = counting && over > 0.05;
        if (counting) d.meter = over > 0 ? d.meter + over * FILL_RATE * dt : Math.max(0, d.meter - 0.04 * dt);
        if (d.meter >= 1) this.crack(pl);
      }
      const inRound = list.filter((p) => p.data.inRound && !p.data.late);
      const standing = inRound.filter((p) => !p.data.cracked);
      this.emptyT = list.length ? 0 : (this.emptyT || 0) + dt;
      if (this.emptyT > 2.5) this.startPose();
      else if (!list.length) { /* tracking blip: wait */ }
      else if (this.startCount <= 1 && !standing.length) this.endRound();
      else if (this.startCount > 1 && standing.length <= 1 && inRound.length > 1) this.endRound();
      else if (this.t - GRACE >= this.roundTime) this.endRound();
      else this.director(dt, standing);
    } else if (this.phase === 'end') {
      if (this.t > END_TIME) this.startPose();
    }

    this.updateThings(dt, list);
  },

  // Sends in the next distraction every few seconds, faster as the round goes on.
  director(dt, standing) {
    if (this.t < GRACE + 1.5 || !standing.length) return;
    this.nextThing -= dt;
    if (this.nextThing > 0) return;
    const progress = (this.t - GRACE) / this.roundTime;
    this.nextThing = rand(2.2, 3.8) * (1 - progress * 0.45);
    const { W, H } = this.app;
    const target = pick(standing);
    const flies = this.things.filter((t) => t.kind === 'fly').length;
    const feathers = this.things.filter((t) => t.kind === 'feather').length;
    const r = Math.random();
    if (r < 0.38 && feathers < 3) {
      const fromLeft = Math.random() < 0.5;
      this.things.push({ kind: 'feather', x: fromLeft ? -40 : W + 40, y: rand(0.1, 0.5) * H, vx: 0, vy: 0, target: target.id, phase: 'go', t: 0, rot: 0, hue: pick(['#ff8fab', '#80ffdb', '#ffd60a', '#b388ff', '#fff']) });
    } else if (r < 0.65 && !flies) {
      this.things.push({ kind: 'fly', x: rand(0.2, 0.8) * W, y: -30, vx: 0, vy: 0, target: target.id, phase: 'buzz', t: 0, buzzT: 0, seed: Math.random() * 10 });
    } else {
      const n = pick(NOISES);
      n.play(this.app.sfx);
      this.pops.push({ text: n.text, color: n.color, x: rand(0.2, 0.8) * W, y: rand(0.2, 0.7) * H, t: 0, size: H * rand(0.09, 0.13), rot: rand(-0.3, 0.3) });
    }
  },

  // Players who cracked can wave their hands to throw feathers at the statues.
  tickler(pl, dt) {
    if (pl.data.crackT < 1.2 || this.phase !== 'freeze') return;
    pl.data.throwCool = (pl.data.throwCool || 0) - dt;
    if (pl.data.throwCool > 0 || pl.wobble < 1.5) return;
    const statues = this.people.list.filter((p) => p.data.inRound && !p.data.cracked);
    if (!statues.length || this.things.length > 8) return;
    const from = pick(pl.hands.length ? pl.hands : [pl.head]);
    const target = pick(statues);
    pl.data.throwCool = 0.9;
    this.things.push({ kind: 'feather', x: from[0], y: from[1], vx: 0, vy: -200, target: target.id, phase: 'go', t: 0, rot: 0, hue: pl.color, thrown: true });
  },

  updateThings(dt, list) {
    const { H, W, sfx } = this.app;
    const byId = new Map(list.map((p) => [p.id, p]));
    for (const th of this.things) {
      th.t += dt;
      let tgt = byId.get(th.target);
      if (tgt && (tgt.data.cracked || this.phase !== 'freeze') && th.phase !== 'leave') th.phase = 'leave';
      if (!tgt && th.phase !== 'leave') th.phase = 'leave';
      const nose = tgt ? tgt.nose : null;

      if (th.kind === 'feather') {
        if (th.phase === 'go') {
          const tx = nose[0] + tgt.sw * 0.35, ty = nose[1] + tgt.sw * 0.05;
          const dx = tx - th.x, dy = ty - th.y, d = Math.hypot(dx, dy);
          const sp = Math.min(H * 0.45, d * 2.2);
          th.vx += ((dx / (d || 1)) * sp - th.vx) * Math.min(1, dt * 3);
          th.vy += ((dy / (d || 1)) * sp - th.vy) * Math.min(1, dt * 3);
          th.x += th.vx * dt + Math.sin(th.t * 3) * H * 0.08 * dt;
          th.y += th.vy * dt;
          th.rot = Math.sin(th.t * 2.5) * 0.6;
          if (d < tgt.sw * 0.15) { th.phase = 'tickle'; th.t = 0; }
        } else if (th.phase === 'tickle') {
          th.x = nose[0] + tgt.sw * 0.3 + Math.sin(th.t * 18) * tgt.sw * 0.12;
          th.y = nose[1] + Math.cos(th.t * 9) * tgt.sw * 0.05;
          th.rot = -0.9 + Math.sin(th.t * 18) * 0.4;
          if ((th.t * 2.5 | 0) !== (th.lastTk | 0)) {
            th.lastTk = th.t * 2.5;
            silly.tickle(sfx);
            this.pops.push({ text: 'tickle!', color: '#ff8fab', x: nose[0] + rand(-1, 1) * tgt.sw, y: nose[1] - tgt.sw * rand(0.4, 0.9), t: 0.4, size: H * 0.045, rot: rand(-0.4, 0.4) });
          }
          if (th.t > 2.6) th.phase = 'leave';
        } else {
          th.vy += (-H * 0.25 - th.vy) * dt;
          th.vx += ((th.x < W / 2 ? -1 : 1) * H * 0.2 - th.vx) * dt;
          th.x += th.vx * dt + Math.sin(th.t * 3) * H * 0.1 * dt;
          th.y += th.vy * dt;
          th.rot = Math.sin(th.t * 2.5) * 0.6;
        }
      } else if (th.kind === 'fly') {
        th.buzzT -= dt;
        if (th.phase !== 'land' && th.buzzT <= 0) { th.buzzT = 0.11; silly.buzz(sfx, th.phase === 'buzz' ? 0.06 : 0.03); }
        if (th.phase === 'buzz') {
          // Loop-the-loops around the target's head, getting closer.
          const k = Math.max(0.12, 1 - th.t / 3.5);
          const a = th.t * 5 + th.seed;
          const tx = nose[0] + Math.cos(a) * tgt.sw * 1.6 * k + Math.sin(th.t * 13) * tgt.sw * 0.15;
          const ty = nose[1] + Math.sin(a * 1.3) * tgt.sw * 1.1 * k;
          th.vx = (tx - th.x) * 6; th.vy = (ty - th.y) * 6;
          th.x += th.vx * dt; th.y += th.vy * dt;
          if (th.t > 3.5) { th.phase = 'land'; th.t = 0; this.pops.push({ text: 'bzz…', color: '#fff', x: nose[0], y: nose[1] - tgt.sw * 0.7, t: 0.3, size: H * 0.04, rot: 0 }); }
        } else if (th.phase === 'land') {
          th.x = nose[0] + Math.sin(th.t * 1.7) * tgt.sw * 0.04;
          th.y = nose[1] - tgt.sw * 0.02;
          if (th.t > 2.8) { th.phase = 'leave'; th.t = 0; }
        } else {
          th.vx += (Math.sin(th.t * 9) * H * 1.2) * dt;
          th.vy += -H * 1.2 * dt;
          th.x += th.vx * dt; th.y += th.vy * dt;
        }
      }
    }
    this.things = this.things.filter((th) => th.y > -H * 0.3 && th.y < H * 1.3 && th.x > -W * 0.3 && th.x < W * 1.3 && th.t < 20);
  },

  onShockwave() {},

  draw(ctx, app) {
    const { W, H } = app;
    const list = this.people.list || [];
    for (const pl of list) if (pl.virtual) drawVirtualPlayer(ctx, pl);

    // Per-player meters, crowns and silly faces.
    for (const pl of list) this.drawPlayer(ctx, pl);

    for (const th of this.things) {
      if (th.kind === 'feather') drawFeather(ctx, th.x, th.y, H * 0.11, th.rot, th.hue);
      else drawFly(ctx, th, H * 0.022);
    }

    for (const p of this.pops) {
      const k = Math.min(1, p.t * 6);
      const s = (0.5 + 0.5 * k) * (1 + Math.sin(p.t * 20) * 0.04 * (1 - k * 0.5));
      bigText(ctx, p.text, p.x, p.y - p.t * H * 0.04, p.size, p.color, { rot: p.rot, alpha: Math.min(1, (1.4 - p.t) * 2), scale: s });
    }

    // Phase banners.
    if (this.phase === 'pose') {
      if (!list.length) bigText(ctx, 'Step into view to play!', W / 2, H * 0.2, H * 0.07);
      else {
        const left = Math.ceil(POSE_TIME - this.t);
        bigText(ctx, 'Strike a funny pose!', W / 2, H * 0.17, H * 0.075, '#ffd60a');
        if (left <= 3) bigText(ctx, String(left), W / 2, H * 0.5, H * 0.3, '#fff', { scale: 1 + (Math.ceil(POSE_TIME - this.t) - (POSE_TIME - this.t)) * 0.4, alpha: 0.9 });
      }
    } else if (this.phase === 'freeze') {
      if (this.t < GRACE + 0.6) bigText(ctx, 'FREEZE!', W / 2, H * 0.45, H * 0.22, '#4cc9f0', { scale: 1 + Math.max(0, 0.3 - this.t) * 2, alpha: Math.min(1, (GRACE + 0.6 - this.t) * 2) });
      const left = Math.max(0, this.roundTime - Math.max(0, this.t - GRACE));
      this.drawClock(ctx, W / 2, H * 0.91, H * 0.055, left / this.roundTime, Math.ceil(left));
    } else if (this.phase === 'end' && this.result) {
      const k = Math.min(1, this.t * 3);
      bigText(ctx, this.result.big, W / 2, H * 0.62, H * 0.1, '#ffd60a', { scale: 0.6 + 0.4 * k + Math.sin(this.t * 6) * 0.02 });
      bigText(ctx, this.result.small, W / 2, H * 0.73, H * 0.045, '#fff', { alpha: k });
      if (this.t > END_TIME - 2.5) bigText(ctx, 'Next round coming…', W / 2, H * 0.84, H * 0.045, '#fff', { alpha: 0.8 });
    }
  },

  drawPlayer(ctx, pl) {
    const { H } = this.app;
    const d = pl.data;
    const [hx, hy] = pl.head;
    const sw = pl.sw;
    const crowned = this.phase === 'end' && this.result && this.result.winners.includes(pl);

    if (crowned) {
      ctx.save();
      ctx.font = `${sw * 0.9}px ${EMOJI_FONT}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.translate(hx, hy - sw * 0.1 + Math.sin(this.t * 4) * sw * 0.05);
      ctx.rotate(Math.sin(this.t * 3) * 0.12);
      ctx.fillText('👑', 0, 0);
      ctx.restore();
      return;
    }

    if (d.cracked) {
      // Wobbling jelly face and a Tickler badge.
      ctx.save();
      ctx.font = `${sw * 0.8}px ${EMOJI_FONT}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.translate(hx, hy - sw * 0.2);
      const j = Math.sin(this.t * 14) * Math.max(0.15, 1 - (d.crackT || 0) * 0.5);
      ctx.scale(1 + j * 0.15, 1 - j * 0.15);
      ctx.fillText('🤪', 0, 0);
      ctx.restore();
      if (this.phase === 'freeze' && d.crackT > 1.2) bigText(ctx, '🪶 Tickler! Wave at them', hx, Math.max(H * 0.04, hy - sw * 0.85), Math.max(H * 0.028, sw * 0.17), pl.color);
      return;
    }

    if (this.phase !== 'freeze' && this.phase !== 'pose') return;
    // Wobble meter: a bar over the head that fills green -> yellow -> red.
    const m = Math.min(1, d.meter || 0);
    const w = Math.max(H * 0.12, sw * 1.3), h = Math.max(H * 0.022, sw * 0.16);
    const shake = d.rising ? Math.sin(this.t * 60) * h * 0.25 : 0;
    const x = hx - w / 2 + shake, y = Math.max(H * 0.02, hy - sw * 0.35 - h);
    ctx.save();
    ctx.fillStyle = 'rgba(20,10,50,0.75)';
    rr(ctx, x - 3, y - 3, w + 6, h + 6, h * 0.6); ctx.fill();
    if (m > 0) {
      ctx.fillStyle = m < 0.5 ? '#06d6a0' : m < 0.8 ? '#ffd60a' : '#ff4d6d';
      rr(ctx, x, y, Math.max(h, w * m), h, h * 0.5); ctx.fill();
    }
    ctx.strokeStyle = pl.color;
    ctx.lineWidth = 3;
    rr(ctx, x - 3, y - 3, w + 6, h + 6, h * 0.6); ctx.stroke();
    ctx.font = `${h * 1.6}px ${EMOJI_FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(m < 0.5 ? '🗿' : m < 0.8 ? '😬' : '😱', x + w + h * 1.4, y + h / 2);
    ctx.restore();
    if (this.app.debug) bigText(ctx, pl.wobble.toFixed(2), hx, y - h * 1.5, h * 1.4, '#fff');
  },

  drawClock(ctx, x, y, r, frac, n) {
    ctx.save();
    ctx.fillStyle = 'rgba(20,10,50,0.75)';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = n <= 5 ? '#ff4d6d' : '#4cc9f0';
    ctx.lineWidth = r * 0.18;
    ctx.beginPath(); ctx.arc(x, y, r * 0.86, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2); ctx.stroke();
    ctx.restore();
    bigText(ctx, String(n), x, y + r * 0.05, r * 0.95);
  },
};

function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawFeather(ctx, x, y, len, rot, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  // vane
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.92;
  ctx.beginPath();
  ctx.moveTo(0, -len * 0.5);
  ctx.bezierCurveTo(len * 0.22, -len * 0.3, len * 0.2, len * 0.2, 0, len * 0.32);
  ctx.bezierCurveTo(-len * 0.2, len * 0.2, -len * 0.22, -len * 0.3, 0, -len * 0.5);
  ctx.fill();
  // barbs
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1.2;
  for (let i = -3; i <= 2; i++) {
    const yy = i * len * 0.1;
    ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(len * 0.14, yy - len * 0.06); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(-len * 0.14, yy - len * 0.06); ctx.stroke();
  }
  // quill
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#f5f0e6';
  ctx.lineWidth = Math.max(1.5, len * 0.025);
  ctx.beginPath(); ctx.moveTo(0, -len * 0.5); ctx.lineTo(0, len * 0.5); ctx.stroke();
  ctx.restore();
}

function drawFly(ctx, f, s) {
  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(Math.atan2(f.vy, f.vx) * (f.phase === 'land' ? 0 : 0.3));
  const flap = f.phase === 'land' ? 0.2 : Math.abs(Math.sin(f.t * 60));
  ctx.fillStyle = 'rgba(220,240,255,0.6)';
  ctx.beginPath(); ctx.ellipse(-s * 0.4, -s * 0.7 * flap - s * 0.2, s * 0.6, s * 0.35, -0.5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(s * 0.4, -s * 0.7 * flap - s * 0.2, s * 0.6, s * 0.35, 0.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#1b1b1b';
  ctx.beginPath(); ctx.ellipse(0, 0, s * 0.55, s * 0.75, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#d00000';
  ctx.beginPath(); ctx.arc(-s * 0.25, -s * 0.55, s * 0.2, 0, Math.PI * 2); ctx.arc(s * 0.25, -s * 0.55, s * 0.2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
