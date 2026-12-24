// Butterfly landing: stand still and butterflies (and the odd bird) land on
// your head, nose, shoulders and hands. Stay still and they glow and fly to
// the jar to be collected. Move and they all flutter off in a fright.

import { rand, pick } from '../fx.js';
import { People, drawVirtualPlayer, bigText, silly, EMOJI_FONT } from './stillness.js';

const STILL_BELOW = 0.7;   // wobble under this counts as still
const SCARE_ABOVE = 1.5;   // wobble over this scares everything off you
const LAND_AFTER = 0.7;    // seconds of stillness before anything comes to land
const SIT_TIME = 4;        // seconds sitting before a butterfly is collected
const BIRD_SIT = 3.5;

const WINGS = [
  ['#ff9f1c', '#ffbf69'], ['#4cc9f0', '#a2e8ff'], ['#ff4d6d', '#ffb3c1'], ['#b388ff', '#e0ccff'],
  ['#ffd60a', '#fff3b0'], ['#06d6a0', '#a7f3d0'], ['#f72585', '#ffc8dd'],
];
const BUTTERFLY_SPOTS = ['nose', 'head', 'lsh', 'rsh', 'lel', 'rel', 'lha', 'rha'];
const BIRD_SPOTS = ['head', 'lha', 'rha', 'lsh', 'rsh'];

export const butterflies = {
  id: 'butterflies',
  title: 'Butterfly landing',
  icon: '🦋',
  color: '#06d6a0',
  hint: 'Stand very still and the butterflies will land on you!',
  videoDim: 0.15,

  init(app) {
    this.app = app;
    this.people = new People();
    this.b = [];
    this.t = 0;
    this.score = 0;
    this.bestAtOnce = 0;
    this.jarBounce = 0;
    this.birdTimer = 12;
    this.pops = [];
    for (let i = 0; i < 6; i++) this.spawn(false, true);
  },

  resize() {},

  jarPos() { const { W, H } = this.app; return [W / 2, H * 0.9]; },

  spawn(bird = false, anywhere = false) {
    const { W, H } = this.app;
    const side = Math.random() < 0.5 ? -1 : 1;
    const x = anywhere ? rand(0.1, 0.9) * W : side < 0 ? -40 : W + 40;
    const y = anywhere ? rand(0.1, 0.6) * H : rand(0.1, 0.5) * H;
    this.b.push({
      bird, x, y, vx: -side * H * 0.1, vy: 0,
      wings: pick(WINGS), size: H * (bird ? 0.075 : rand(0.032, 0.045)),
      ang: rand(0, Math.PI * 2), flap: Math.random() * 6,
      state: 'wander', target: null, sit: 0, scare: 0, t: 0, faceL: side > 0,
    });
  },

  update(dt, app) {
    const { W, H, sfx, fx } = app;
    this.t += dt;
    this.jarBounce = Math.max(0, this.jarBounce - dt * 3);
    for (const p of this.pops) p.t += dt;
    this.pops = this.pops.filter((p) => p.t < 1.3);

    const list = this.people.update(app, dt, STILL_BELOW);
    const byId = new Map(list.map((p) => [p.id, p]));

    // Keep a good crowd of butterflies, more with more people.
    const want = Math.min(18, 6 + list.length * 3);
    const flying = this.b.filter((b) => !b.bird && b.state !== 'collect').length;
    if (flying < want && Math.random() < dt * 1.5) this.spawn(false);
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = rand(14, 22);
      if (this.b.filter((b) => b.bird).length < 2) { this.spawn(true); silly.tweet(sfx); }
    }

    // Anyone who moves sends everything on them flying.
    for (const pl of list) {
      if (pl.wobble < SCARE_ABOVE) { pl.scared = false; continue; }
      const mine = this.b.filter((b) => b.target && b.target.pid === pl.id && (b.state === 'landed' || b.state === 'approach'));
      const landed = mine.filter((b) => b.state === 'landed').length;
      for (const b of mine) this.scare(b, pl);
      if (landed && !pl.scared) {
        silly.flutter(sfx);
        if (landed >= 2) this.pops.push({ text: pick(['Eek!', 'Whoosh!', 'Flap flap!', 'Oh no!']), x: pl.head[0], y: pl.head[1] - pl.sw * 0.5, t: 0, color: '#fff' });
      }
      pl.scared = true;
    }

    let landedNow = 0;
    for (let i = this.b.length - 1; i >= 0; i--) {
      const b = this.b[i];
      b.t += dt;
      b.scare = Math.max(0, b.scare - dt);
      const tgt = b.target && byId.get(b.target.pid);
      const spot = tgt && tgt.spots[b.target.spot];

      if (b.state === 'wander') {
        this.wander(b, dt);
        if (b.scare <= 0 && b.t > 1 && Math.random() < dt * (b.bird ? 0.5 : 0.8)) this.pickSpot(b, list);
      } else if (b.state === 'approach') {
        if (!spot || tgt.still < LAND_AFTER * 0.5) { b.state = 'wander'; b.target = null; continue; }
        const [tx, ty] = this.offsetSpot(b, spot, tgt);
        const dx = tx - b.x, dy = ty - b.y, d = Math.hypot(dx, dy);
        const sp = Math.min(H * (b.bird ? 0.55 : 0.4), d * 2.5 + H * 0.05);
        b.vx += ((dx / (d || 1)) * sp - b.vx) * Math.min(1, dt * 4);
        b.vy += ((dy / (d || 1)) * sp - b.vy) * Math.min(1, dt * 4);
        b.x += b.vx * dt + Math.sin(b.t * 7) * H * 0.03 * dt * (b.bird ? 0 : 1);
        b.y += b.vy * dt;
        b.faceL = b.vx < 0;
        if (d < H * 0.015) { b.state = 'landed'; b.sit = 0; silly.land(sfx); if (b.bird) silly.tweet(sfx); }
      } else if (b.state === 'landed') {
        if (!spot) { this.scare(b, null); continue; }
        [b.x, b.y] = this.offsetSpot(b, spot, tgt);
        b.sit += dt;
        landedNow++;
        if (b.sit > (b.bird ? BIRD_SIT : SIT_TIME)) {
          b.state = 'collect'; b.t = 0;
          sfx.chime();
          fx.burst(b.x, b.y, { count: b.bird ? 30 : 16, speed: 300, size: 4, gravity: 0, life: 0.7, colors: [b.wings[0], b.wings[1], '#fff'] });
          this.pops.push({ text: b.bird ? '+3' : '+1', x: b.x, y: b.y - b.size, t: 0, color: '#ffd60a' });
          b.target = null;
        }
      } else if (b.state === 'flee') {
        b.vy -= H * 0.25 * dt;
        b.x += b.vx * dt; b.y += b.vy * dt;
        b.faceL = b.vx < 0;
        if (b.t > 1.2) { b.state = 'wander'; b.t = 0; }
      } else if (b.state === 'collect') {
        const [jx, jy] = this.jarPos();
        const dx = jx - b.x, dy = jy - b.y, d = Math.hypot(dx, dy);
        const sp = H * (0.6 + b.t * 1.5);
        b.vx += ((dx / (d || 1)) * sp - b.vx) * Math.min(1, dt * 5);
        b.vy += ((dy / (d || 1)) * sp - b.vy) * Math.min(1, dt * 5);
        b.x += b.vx * dt; b.y += b.vy * dt;
        b.faceL = b.vx < 0;
        if (d < H * 0.04) {
          this.score += b.bird ? 3 : 1;
          this.jarBounce = 1;
          fx.burst(jx, jy - H * 0.03, { count: 12, speed: 250, size: 4, gravity: 300, life: 0.6 });
          sfx.bubble();
          this.b.splice(i, 1);
          continue;
        }
      }
      b.flap += dt * (b.state === 'landed' ? 2.2 : b.bird ? 14 : 22);
      // Gone off screen for good.
      if (b.state !== 'collect' && (b.x < -W * 0.2 || b.x > W * 1.2 || b.y < -H * 0.4 || b.y > H * 1.2)) this.b.splice(i, 1);
    }
    this.landedNow = landedNow;
    this.bestAtOnce = Math.max(this.bestAtOnce, landedNow);
  },

  wander(b, dt) {
    const { W, H } = this.app;
    b.ang += rand(-3, 3) * dt;
    // Steer gently back towards the middle when near the edges.
    const cx = W / 2 - b.x, cy = H * 0.4 - b.y;
    if (Math.abs(cx) > W * 0.4 || Math.abs(cy) > H * 0.35) {
      const want = Math.atan2(cy, cx);
      let da = want - b.ang;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      b.ang += da * Math.min(1, dt * 2);
    }
    const sp = H * (b.bird ? 0.22 : 0.14);
    b.vx += (Math.cos(b.ang) * sp - b.vx) * Math.min(1, dt * 2);
    b.vy += (Math.sin(b.ang) * sp - b.vy) * Math.min(1, dt * 2);
    b.x += b.vx * dt;
    b.y += b.vy * dt + (b.bird ? 0 : Math.sin(b.t * 9 + b.flap * 0.1) * H * 0.05 * dt);
    b.faceL = b.vx < 0;
  },

  // Choose a free spot on someone who's been still long enough.
  pickSpot(b, list) {
    const free = [];
    for (const pl of list) {
      if (pl.still < LAND_AFTER) continue;
      for (const s of b.bird ? BIRD_SPOTS : BUTTERFLY_SPOTS) {
        if (!pl.spots[s]) continue;
        const taken = this.b.filter((o) => o !== b && o.target && o.target.pid === pl.id && o.target.spot === s);
        // Hands and heads can hold a couple of butterflies; noses just one. A bird needs the spot to itself.
        const cap = s === 'nose' ? 1 : b.bird ? 1 : 2;
        if (taken.length >= cap || taken.some((o) => o.bird)) continue;
        if (b.bird && taken.length) continue;
        free.push({ pid: pl.id, spot: s, slot: taken.length });
      }
    }
    if (!free.length) return;
    b.target = pick(free);
    b.target.dx = b.target.slot ? rand(-0.35, 0.35) : rand(-0.12, 0.12);
    b.target.dy = rand(-0.08, 0.04);
    b.state = 'approach';
    b.t = 0;
  },

  offsetSpot(b, spot, pl) {
    const s = pl.sw;
    const up = b.bird ? b.size * 0.45 : b.size * 0.35;
    return [spot[0] + b.target.dx * s, spot[1] + b.target.dy * s - up];
  },

  scare(b, pl) {
    const { H } = this.app;
    const [cx, cy] = pl ? pl.nose : [b.x, b.y + 1];
    let dx = b.x - cx, dy = b.y - cy;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    const sp = H * rand(0.7, 1.1);
    b.vx = dx * sp + rand(-0.2, 0.2) * H;
    b.vy = Math.min(dy * sp, -H * 0.2) - H * 0.25;
    b.state = 'flee';
    b.target = null;
    b.t = 0;
    b.scare = rand(1.8, 2.8);
  },

  onShockwave(x, y) {
    // A clap is movement too: everything nearby takes off.
    for (const b of this.b) if (b.state === 'landed' || b.state === 'approach') this.scare(b, null);
  },

  draw(ctx, app) {
    const { W, H } = app;
    const list = this.people.list || [];
    for (const pl of list) if (pl.virtual) drawVirtualPlayer(ctx, pl);

    // Soft glow around still players so they can see it's working.
    for (const pl of list) {
      const k = Math.min(1, pl.still / LAND_AFTER);
      if (k <= 0) continue;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const r = pl.sw * 1.6;
      const g = ctx.createRadialGradient(pl.nose[0], pl.nose[1], 0, pl.nose[0], pl.nose[1], r);
      g.addColorStop(0, `rgba(160,255,200,${0.16 * k})`);
      g.addColorStop(1, 'rgba(160,255,200,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(pl.nose[0], pl.nose[1], r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      if (app.debug) bigText(ctx, pl.wobble.toFixed(2), pl.head[0], pl.head[1] - pl.sw * 0.6, H * 0.03);
    }

    this.drawJar(ctx);

    for (const b of this.b) {
      if (b.bird) drawBird(ctx, b);
      else drawButterfly(ctx, b);
      if (b.state === 'landed') {
        // A little ring fills up while it sits.
        const f = Math.min(1, b.sit / (b.bird ? BIRD_SIT : SIT_TIME));
        ctx.save();
        ctx.strokeStyle = `rgba(255,214,10,${0.35 + f * 0.5})`;
        ctx.lineWidth = Math.max(2, b.size * 0.08);
        ctx.beginPath(); ctx.arc(b.x, b.y, b.size * 0.75, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }

    for (const p of this.pops) {
      bigText(ctx, p.text, p.x, p.y - p.t * H * 0.06, H * 0.05, p.color, { alpha: Math.min(1, (1.3 - p.t) * 2), scale: 0.6 + Math.min(1, p.t * 6) * 0.4 });
    }

    if (!list.length && this.t > 1) bigText(ctx, 'Step into view, then stand very still…', W / 2, H * 0.2, H * 0.055);
    else if (this.t < 6) bigText(ctx, 'Stand very still…', W / 2, H * 0.2, H * 0.06, '#a7f3d0', { alpha: Math.min(1, 6 - this.t) });
  },

  drawJar(ctx) {
    const { H } = this.app;
    const [x, y] = this.jarPos();
    const s = H * 0.07 * (1 + this.jarBounce * 0.15 * Math.sin(this.jarBounce * 12));
    ctx.save();
    ctx.translate(x, y);
    // glass
    ctx.fillStyle = 'rgba(200,240,255,0.18)';
    ctx.strokeStyle = 'rgba(220,250,255,0.75)';
    ctx.lineWidth = Math.max(2, s * 0.06);
    ctx.beginPath();
    ctx.moveTo(-s * 0.55, -s * 0.55);
    ctx.lineTo(-s * 0.6, s * 0.45);
    ctx.quadraticCurveTo(-s * 0.6, s * 0.6, -s * 0.45, s * 0.6);
    ctx.lineTo(s * 0.45, s * 0.6);
    ctx.quadraticCurveTo(s * 0.6, s * 0.6, s * 0.6, s * 0.45);
    ctx.lineTo(s * 0.55, -s * 0.55);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    // lid
    ctx.fillStyle = '#c98b4b';
    ctx.fillRect(-s * 0.62, -s * 0.72, s * 1.24, s * 0.2);
    // glowing fill
    const level = Math.min(1, this.score / 60);
    if (level > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgba(255,214,10,0.35)';
      ctx.fillRect(-s * 0.55, s * 0.58 - s * 1.1 * level, s * 1.1, s * 1.1 * level);
    }
    ctx.restore();
    bigText(ctx, `🦋 ${this.score}`, x + s * 1.9, y, H * 0.06, '#ffd60a');
    const line = this.bestAtOnce > 0 ? `On you now: ${this.landedNow || 0}  •  Most at once: ${this.bestAtOnce}` : '';
    if (line) bigText(ctx, line, x, y - s * 1.15, H * 0.03, '#fff', { alpha: 0.85 });
  },
};

function drawButterfly(ctx, b) {
  const s = b.size;
  // Wings beat by squashing horizontally; when sitting they open and close slowly.
  const open = b.state === 'landed' ? 0.35 + 0.65 * Math.abs(Math.sin(b.flap)) : 0.15 + 0.85 * Math.abs(Math.sin(b.flap));
  ctx.save();
  ctx.translate(b.x, b.y);
  const tilt = b.state === 'landed' ? 0 : Math.max(-0.5, Math.min(0.5, b.vx / (s * 40)));
  ctx.rotate(tilt);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side * open, 1);
    ctx.fillStyle = b.wings[0];
    ctx.beginPath();
    ctx.ellipse(s * 0.5, -s * 0.28, s * 0.55, s * 0.42, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = b.wings[1];
    ctx.beginPath();
    ctx.ellipse(s * 0.38, s * 0.3, s * 0.36, s * 0.3, 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath(); ctx.arc(s * 0.62, -s * 0.36, s * 0.1, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#2b2118';
  ctx.beginPath(); ctx.ellipse(0, 0, s * 0.09, s * 0.42, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#2b2118';
  ctx.lineWidth = Math.max(1, s * 0.04);
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.38); ctx.quadraticCurveTo(-s * 0.1, -s * 0.6, -s * 0.22, -s * 0.66);
  ctx.moveTo(0, -s * 0.38); ctx.quadraticCurveTo(s * 0.1, -s * 0.6, s * 0.22, -s * 0.66);
  ctx.stroke();
  if (b.state === 'collect') {
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(255,230,120,0.5)';
    ctx.beginPath(); ctx.arc(0, 0, s * 0.9, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawBird(ctx, b) {
  const s = b.size;
  ctx.save();
  ctx.translate(b.x, b.y + (b.state === 'landed' ? 0 : Math.sin(b.flap) * s * 0.12));
  // The emoji bird faces left; flip it to face where it's going.
  if (!b.faceL) ctx.scale(-1, 1);
  if (b.state === 'landed') {
    // little head-bob
    ctx.rotate(Math.sin(b.t * 3) > 0.7 ? 0.15 : 0);
  }
  ctx.font = `${s}px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('🐦', 0, 0);
  if (b.state === 'collect') {
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(255,230,120,0.45)';
    ctx.beginPath(); ctx.arc(0, 0, s * 0.7, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
