// Piñata: a piñata swings across the top and cracks more with each hit until
// it bursts into sweets to catch.

import { PARTY, rand, pick } from '../fx.js';
import { sounds, Popups, drawBadge, Shake, emojiSprite } from './hitkit.js';

const SWEETS = ['🍬', '🍭', '🍫', '🍩', '🧁', '🍪', '⭐', '🍬', '🍭'];
const SHAPES = ['star', 'llama'];
const HP = 16;

export const pinata = {
  id: 'pinata',
  title: 'Piñata',
  icon: '🪅',
  color: '#ff4d6d',
  hint: 'Whack the piñata! Hit it hard to crack it open.',
  handLights: true,

  init(app) {
    this.app = app;
    this.t = 0;
    this.sweets = [];
    this.chunks = [];
    this.popups = new Popups();
    this.shake = new Shake();
    this.caught = 0;
    this.bump = 0;
    this.shapeIdx = -1;
    this.newPinata();
  },

  resize() {},

  newPinata() {
    const H = this.app.H;
    this.shapeIdx = (this.shapeIdx + 1) % SHAPES.length;
    const colors = [...PARTY].sort(() => Math.random() - 0.5).slice(0, 4);
    this.p = {
      shape: SHAPES[this.shapeIdx], colors,
      R: H * 0.1, len: 0, targetLen: H * 0.24,
      ang: 0.3, angV: 0, damage: 0, nextDrop: HP * 0.25,
      sq: 0, sqV: 0, sqAng: 0, flash: 0, cool: 0,
      cracks: makeCracks(),
      state: 'enter', stateT: 0,
    };
  },

  pos() {
    const { W } = this.app, p = this.p;
    const ax = W / 2 + Math.sin(this.t * 0.3) * W * 0.28;
    return { ax, ay: 0, x: ax + Math.sin(p.ang) * p.len, y: Math.cos(p.ang) * p.len + p.R * 0.9 };
  },

  update(dt, app) {
    const { W, H, body, fx, sfx } = app;
    this.t += dt;
    this.popups.update(dt);
    this.shake.update(dt);
    this.bump = Math.max(0, this.bump - dt * 4);
    const p = this.p;
    p.stateT += dt;
    p.cool = Math.max(0, p.cool - dt);
    p.flash = Math.max(0, p.flash - dt * 4);

    if (p.state === 'enter') {
      p.len += (p.targetLen - p.len) * Math.min(1, dt * 3);
      if (p.stateT > 1.2) { p.state = 'swing'; p.stateT = 0; }
    } else if (p.state === 'gone') {
      p.len += (0 - p.len) * Math.min(1, dt * 2);
      if (p.stateT > 7 || (p.stateT > 3 && this.sweets.length === 0)) this.newPinata();
    }

    // Pendulum swing, with a gentle push so it never quite stops.
    const g = H * 2.2;
    p.angV += (-(g / Math.max(p.len, H * 0.05)) * Math.sin(p.ang) - p.angV * 0.5) * dt;
    p.angV += Math.sin(this.t * 1.1) * 0.25 * dt;
    p.angV = Math.max(-6, Math.min(6, p.angV));
    p.ang += p.angV * dt;
    p.ang = Math.max(-1.3, Math.min(1.3, p.ang));
    p.sqV += (-p.sq * 220 - p.sqV * 9) * dt;
    p.sq += p.sqV * dt;

    if (p.state === 'swing') this.checkHits(dt);

    // Sweets: fall, bounce on the floor, get caught by any part of a body.
    const ss = this.sweets;
    for (let i = ss.length - 1; i >= 0; i--) {
      const s = ss[i];
      s.age += dt;
      s.vy += H * 1.1 * dt;
      s.vx *= 1 - Math.min(1, dt * 0.6);
      fx.push(s, 0.8);
      s.x += s.vx * dt; s.y += s.vy * dt;
      s.rot += s.vr * dt;
      if (s.x < s.r) { s.x = s.r; s.vx = Math.abs(s.vx) * 0.6; }
      if (s.x > W - s.r) { s.x = W - s.r; s.vx = -Math.abs(s.vx) * 0.6; }
      if (s.y > H - s.r) {
        s.y = H - s.r; s.vy = -Math.abs(s.vy) * 0.45; s.vx *= 0.8; s.vr *= 0.7;
        if (!s.landed) s.landed = s.age;
      }
      if (s.landed && s.age - s.landed > 6) { ss.splice(i, 1); continue; }
      if (s.age < 0.25) continue;
      let got = body.sample(s.x, s.y) > 0.5;
      if (!got) for (const h of body.hands) if (Math.hypot(h.x - s.x, h.y - s.y) < s.r + H * 0.035) { got = true; break; }
      if (got) {
        ss.splice(i, 1);
        this.caught++;
        this.bump = 1;
        sounds.catch(sfx, this.caught);
        fx.burst(s.x, s.y, { count: 12, speed: 300, size: 4, colors: ['#ffd60a', '#fff', '#ff8fab'], gravity: 0, life: 0.5 });
        if (this.caught % 10 === 0) this.popups.add(s.x, s.y - s.r, `${this.caught} sweets!`, { color: '#ffd60a' });
      }
    }

    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i];
      c.vy += H * 1.4 * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.rot += c.vr * dt; c.age += dt;
      if (c.y > H + c.s * 2 || c.age > 4) this.chunks.splice(i, 1);
    }
  },

  checkHits() {
    const { H, body, fx, sfx } = this.app;
    const p = this.p;
    if (p.cool > 0) return;
    const { x, y } = this.pos();
    const reach = p.R * (p.shape === 'star' ? 1.6 : 1.3); // generous, so the cones and legs count too
    let hit = null;
    for (const h of body.hands) {
      if (h.speed > H * 0.45 && Math.hypot(h.x - x, h.y - y) < reach + H * 0.03) { hit = { vx: h.vx, vy: h.vy }; break; }
    }
    if (!hit) {
      // Any fast-moving part of a body (a head, an elbow, a jump) counts too.
      let touching = 0;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const px = x + Math.cos(a) * reach * 0.8, py = y + Math.sin(a) * reach * 0.8;
        if (body.sample(px, py) > 0.5 && body.motionAt(px, py) > 0.3) touching++;
      }
      if (touching) {
        const [vx, vy] = body.velocityAt(x, y, H * 0.25);
        if (Math.hypot(vx, vy) > H * 0.4) hit = { vx, vy };
      }
    }
    if (!hit) return;

    const sp = Math.hypot(hit.vx, hit.vy);
    const s = Math.min(1, sp / (H * 3));
    // Push the swing along the way it was hit.
    const tang = hit.vx * Math.cos(p.ang) - hit.vy * Math.sin(p.ang);
    p.angV += (tang / p.len) * 0.35 + Math.sign(tang || 1) * 0.6;
    p.sqAng = Math.atan2(hit.vy, hit.vx);
    p.sqV += 2 + s * 4;
    p.flash = 1;
    p.cool = 0.22;
    p.damage += 1 + s * 2;
    this.shake.kick(H * 0.006 * (1 + s * 2));
    sounds.thwack(sfx, s);
    fx.burst(x, y, { count: 10 + (s * 18 | 0), speed: 300 + s * 500, size: 6, colors: p.colors, shape: 'rect', gravity: 700 });
    if (Math.random() < 0.35) this.popups.add(x + rand(-p.R, p.R), y - p.R * 1.3, pick(['Whack!', 'Bonk!', 'Thwack!', 'Pow!']), { color: pick(p.colors), size: 0.9 });

    if (p.damage >= HP) { this.burst(); return; }
    // A little treat falls out now and then as it cracks.
    if (p.damage >= p.nextDrop) {
      p.nextDrop += HP * 0.25;
      this.dropSweets(x, y + p.R * 0.6, 2, 200);
    }
  },

  burst() {
    const { H, fx, sfx } = this.app;
    const p = this.p;
    const { x, y } = this.pos();
    p.state = 'gone';
    p.stateT = 0;
    sounds.boom(sfx);
    sounds.fanfare(sfx);
    this.shake.kick(H * 0.03);
    fx.burst(x, y, { count: 120, speed: 1100, size: 8, shape: 'rect', gravity: 600, life: 1.4 });
    fx.burst(x, y, { count: 40, speed: 600, size: 6, colors: p.colors, shape: 'rect', gravity: 500, life: 1.2 });
    this.popups.add(x, Math.max(H * 0.2, y), 'Catch the sweets!', { color: '#ffd60a', size: 1.4 });
    this.dropSweets(x, y, 30, 700);
    for (let k = 0; k < 10; k++) {
      const a = rand(0, Math.PI * 2), sp = rand(200, 700);
      this.chunks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 300, rot: rand(0, 6), vr: rand(-8, 8), s: p.R * rand(0.25, 0.45), color: pick(p.colors), age: 0 });
    }
  },

  dropSweets(x, y, n, speed) {
    const H = this.app.H;
    for (let k = 0; k < n; k++) {
      const a = rand(-Math.PI, 0), sp = rand(0.3, 1) * speed;
      const ch = pick(SWEETS);
      this.sweets.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.6, r: H * rand(0.03, 0.04), ch, sprite: emojiSprite(ch, 96), rot: rand(0, 6), vr: rand(-5, 5), age: 0, landed: 0 });
    }
  },

  onShockwave() {},

  draw(ctx, app) {
    const { H } = app;
    ctx.save();
    this.shake.apply(ctx);
    const p = this.p;
    const { ax, ay, x, y } = this.pos();

    // Rope
    ctx.strokeStyle = '#e9d8a6';
    ctx.lineWidth = Math.max(2, H * 0.006);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    // Tie the rope to the top of the piñata, which leans with the swing.
    const tie = p.R * (p.shape === 'star' ? 0.95 : 0.3), lean = p.ang * 0.8;
    ctx.lineTo(x - Math.sin(lean) * tie, y - Math.cos(lean) * tie);
    ctx.stroke();

    if (p.state !== 'gone') {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-p.ang * 0.8);
      const sq = Math.max(-0.3, Math.min(0.3, p.sq * 0.12));
      ctx.rotate(p.sqAng);
      ctx.scale(1 - sq, 1 + sq);
      ctx.rotate(-p.sqAng);
      // Wobble harder as it gets more damaged.
      const dmg = p.damage / HP;
      ctx.rotate(Math.sin(this.t * 20) * dmg * 0.05);
      if (p.shape === 'star') drawStar(ctx, p, this.t);
      else drawLlama(ctx, p, this.t);
      drawCracks(ctx, p, dmg);
      if (p.flash > 0) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(255,255,255,${p.flash * 0.35})`;
        ctx.beginPath(); ctx.arc(0, 0, p.R * 1.3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    for (const c of this.chunks) {
      ctx.save();
      ctx.translate(c.x, c.y); ctx.rotate(c.rot);
      ctx.fillStyle = c.color;
      ctx.beginPath(); ctx.moveTo(-c.s, -c.s * 0.6); ctx.lineTo(c.s, -c.s * 0.3); ctx.lineTo(c.s * 0.4, c.s * 0.7); ctx.lineTo(-c.s * 0.7, c.s * 0.5); ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    for (const s of this.sweets) {
      const sz = s.r * 2.4;
      ctx.save();
      ctx.translate(s.x, s.y); ctx.rotate(s.rot);
      if (s.landed) ctx.globalAlpha = Math.max(0, Math.min(1, 6 - (s.age - s.landed)));
      ctx.drawImage(s.sprite, -sz / 2, -sz / 2, sz, sz);
      ctx.restore();
    }
    ctx.restore();

    this.popups.draw(ctx, H);
    drawBadge(ctx, app, '🍬', this.caught, this.bump);
  },
};

// ---------------------------------------------------------------------------
// Drawing the piñatas: shapes filled with bands of frilly tissue paper.

function frills(ctx, colors, R, top, bottom, width) {
  const band = R * 0.26;
  let i = 0;
  for (let y = top; y < bottom; y += band, i++) {
    ctx.fillStyle = colors[i % colors.length];
    ctx.beginPath();
    ctx.moveTo(-width, y);
    ctx.lineTo(width, y);
    ctx.lineTo(width, y + band);
    const teeth = 14;
    for (let k = teeth; k >= 0; k--) {
      const xx = -width + (k / teeth) * width * 2;
      ctx.lineTo(xx, y + band + (k % 2 ? band * 0.35 : 0));
    }
    ctx.closePath();
    ctx.fill();
  }
}

function drawStar(ctx, p, t) {
  const R = p.R;
  const n = 7;
  // Cones
  for (let k = 0; k < n; k++) {
    const a = -Math.PI / 2 + ((k + 0.5) / n) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const w = R * 0.42, tip = R * 1.95;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(ca * R * 0.8 - sa * w, sa * R * 0.8 + ca * w);
    ctx.lineTo(ca * tip, sa * tip);
    ctx.lineTo(ca * R * 0.8 + sa * w, sa * R * 0.8 - ca * w);
    ctx.closePath();
    ctx.fillStyle = p.colors[k % p.colors.length];
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = R * 0.05;
    for (let j = 1; j < 5; j++) {
      const d = R * 0.8 + (tip - R * 0.8) * (j / 5);
      ctx.beginPath(); ctx.moveTo(ca * d - sa * w, sa * d + ca * w); ctx.lineTo(ca * d + sa * w, sa * d - ca * w); ctx.stroke();
    }
    ctx.restore();
    // Tassels at the tip
    ctx.strokeStyle = p.colors[(k + 1) % p.colors.length];
    ctx.lineWidth = R * 0.04;
    for (let j = -2; j <= 2; j++) {
      const ta = a + j * 0.18 + Math.sin(t * 6 + k + j) * 0.12;
      ctx.beginPath();
      ctx.moveTo(ca * tip, sa * tip);
      ctx.lineTo(ca * tip + Math.cos(ta) * R * 0.35, sa * tip + Math.sin(ta) * R * 0.35);
      ctx.stroke();
    }
  }
  // Ball with frills
  ctx.save();
  ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.clip();
  frills(ctx, p.colors, R, -R, R, R);
  ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = R * 0.04;
  ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
}

function llamaPath(ctx, R) {
  ctx.beginPath();
  ctx.ellipse(0, R * 0.1, R * 1.15, R * 0.6, 0, 0, Math.PI * 2); // body
  ctx.rect(R * 0.55, -R * 1.1, R * 0.42, R * 1.1); // neck
  ctx.ellipse(R * 0.9, -R * 1.15, R * 0.42, R * 0.28, 0, 0, Math.PI * 2); // head
  for (const lx of [-0.8, -0.4, 0.35, 0.75]) ctx.rect(R * lx - R * 0.11, R * 0.4, R * 0.22, R * 0.75); // legs
  ctx.rect(R * 0.62, -R * 1.65, R * 0.12, R * 0.4); // ears
  ctx.rect(R * 0.82, -R * 1.65, R * 0.12, R * 0.4);
}

function drawLlama(ctx, p, t) {
  const R = p.R;
  ctx.save();
  ctx.translate(-R * 0.1, R * 0.25);
  ctx.save();
  llamaPath(ctx, R);
  ctx.clip('nonzero');
  frills(ctx, p.colors, R, -R * 1.7, R * 1.2, R * 1.4);
  ctx.restore();
  // Tail tassel, eye and saddle fringe
  ctx.strokeStyle = p.colors[0];
  ctx.lineWidth = R * 0.05;
  for (let j = -2; j <= 2; j++) {
    const ta = Math.PI + j * 0.2 + Math.sin(t * 5 + j) * 0.15;
    ctx.beginPath(); ctx.moveTo(-R * 1.1, 0); ctx.lineTo(-R * 1.1 + Math.cos(ta) * R * 0.4, Math.sin(ta) * R * 0.4); ctx.stroke();
  }
  ctx.fillStyle = '#1a1030';
  ctx.beginPath(); ctx.arc(R * 1.0, -R * 1.2, R * 0.06, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function makeCracks() {
  const cracks = [];
  for (let k = 0; k < 8; k++) {
    const a = rand(0, Math.PI * 2);
    const pts = [[Math.cos(a) * 0.15, Math.sin(a) * 0.15]];
    let ca = a, x = pts[0][0], y = pts[0][1];
    for (let j = 0; j < 4; j++) {
      ca += rand(-0.6, 0.6);
      x += Math.cos(ca) * 0.2; y += Math.sin(ca) * 0.2;
      pts.push([x, y]);
    }
    cracks.push(pts);
  }
  return cracks;
}

function drawCracks(ctx, p, dmg) {
  const shown = dmg * p.cracks.length;
  if (shown <= 0) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(30,10,30,0.85)';
  ctx.lineWidth = p.R * 0.045;
  ctx.lineJoin = 'round';
  for (let k = 0; k < p.cracks.length && k < shown; k++) {
    const c = p.cracks[k];
    const part = Math.min(1, shown - k);
    const n = Math.max(2, Math.ceil(c.length * part));
    ctx.beginPath();
    for (let j = 0; j < n; j++) {
      const [x, y] = c[j];
      j ? ctx.lineTo(x * p.R, y * p.R) : ctx.moveTo(x * p.R, y * p.R);
    }
    ctx.stroke();
  }
  ctx.restore();
}
