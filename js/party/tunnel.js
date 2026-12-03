// Neon tunnel: an endless flight through glowing rings that pulse with the
// bass and speed up with the tempo. Drops kick it into hyperspeed.

export function makeTunnel() {
  const FAR = 14;
  return {
    id: 'tunnel',
    title: 'Neon tunnel',
    init(W, H) {
      this.rings = [];
      this.stars = [];
      this.t = 0;
      this.hue = 280;
      this.boost = 0;
      this.flash = 0;
      this.shape = 0;   // 0 circle, else number of sides
      for (let z = 0.6; z < FAR; z += 0.8) this.rings.push(this.ring(z));
      for (let i = 0; i < 160; i++) this.stars.push(this.star(Math.random() * FAR));
    },
    ring(z) {
      return { z, hue: this.hue, sides: this.shape, rot: this.t * 0.3, lit: 0 };
    },
    star(z) {
      const a = Math.random() * Math.PI * 2, r = 0.3 + Math.random() * 1.6;
      return { z, x: Math.cos(a) * r, y: Math.sin(a) * r };
    },
    update(dt, m) {
      this.t += dt;
      if (m.drop) { this.boost = 1; this.flash = 1; this.shape = [0, 3, 4, 6, 8][(Math.random() * 5) | 0]; }
      if (m.beat && m.beatCount % 32 === 0) this.shape = [0, 6, 4, 0, 8][(m.beatCount / 32) % 5 | 0];
      this.boost = Math.max(0, this.boost - dt * 0.35);
      this.flash = Math.max(0, this.flash - dt * 2.5);
      this.hue = (this.hue + dt * (8 + m.high * 25 + this.boost * 60)) % 360;
      const speed = (m.bpm / 120) * (1.6 + m.volume * 1.6 + m.pulse * 1.5 + m.tension * 2.5) + this.boost * 9;
      for (const r of this.rings) r.z -= speed * dt;
      for (const s of this.stars) s.z -= speed * dt * 1.4;
      this.rings = this.rings.filter((r) => r.z > 0.15);
      let far = this.rings.length ? this.rings[this.rings.length - 1].z : 0;
      while (far < FAR) { far += 0.8; this.rings.push(this.ring(far)); }
      if (m.beat) {
        // light up the next few rings coming towards us
        let n = 0;
        for (const r of this.rings) if (r.z > 2 && n < 3) { r.lit = 1; n++; }
      }
      for (const r of this.rings) r.lit = Math.max(0, r.lit - dt * 1.5);
      for (const s of this.stars) if (s.z < 0.1) Object.assign(s, this.star(FAR));
    },
    draw(ctx, W, H, m) {
      const t = this.t;
      // centre of the tunnel drifts gently, more when the music is busy
      const sway = 0.06 + m.mid * 0.05;
      const cx = W / 2 + Math.sin(t * 0.37) * W * sway;
      const cy = H / 2 + Math.cos(t * 0.29) * H * sway;
      const focal = Math.min(W, H) * 0.55;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.7);
      g.addColorStop(0, `hsl(${this.hue},70%,${8 + m.pulse * 8}%)`);
      g.addColorStop(1, '#05030c');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // star streaks
      for (const s of this.stars) {
        const k1 = focal / s.z, k2 = focal / (s.z + 0.25 + this.boost * 1.5);
        const a = Math.min(1, (FAR - s.z) / 4) * 0.8;
        ctx.strokeStyle = `rgba(200,230,255,${a})`;
        ctx.lineWidth = Math.max(1, 2.5 / s.z);
        ctx.beginPath();
        ctx.moveTo(cx + s.x * k2, cy + s.y * k2);
        ctx.lineTo(cx + s.x * k1, cy + s.y * k1);
        ctx.stroke();
      }
      // rings, far to near
      const bassPush = 1 + m.bass * 0.18 + m.pulse * 0.12;
      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        const k = focal / r.z;
        const R = k * bassPush;
        const fade = Math.min(1, (FAR - r.z) / 5) * Math.min(1, r.z / 0.6);
        const hue = (r.hue + r.z * 12) % 360;
        const light = 55 + r.lit * 35;
        const lw = Math.max(1, (6 + r.lit * 8) / r.z * (H / 700));
        ctx.lineJoin = 'round';
        // wide soft glow, then the bright core
        ctx.strokeStyle = `hsla(${hue},100%,${light}%,${0.18 * fade})`;
        ctx.lineWidth = lw * 4;
        shape(ctx, cx, cy, R, r.sides, r.rot + t * 0.2);
        ctx.stroke();
        ctx.strokeStyle = `hsla(${hue},100%,${light + 10}%,${0.85 * fade})`;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
      ctx.restore();
      if (this.flash > 0) {
        ctx.fillStyle = `rgba(255,255,255,${this.flash * 0.6})`;
        ctx.fillRect(0, 0, W, H);
      }
    },
  };
}

function shape(ctx, cx, cy, r, sides, rot) {
  ctx.beginPath();
  if (!sides) { ctx.arc(cx, cy, r, 0, Math.PI * 2); return; }
  for (let i = 0; i <= sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
}
