// Galaxy swirl: a spiral of stars that bursts outwards on each bass hit and
// twinkles with the high notes.

import { shade } from './shade.js';

export function makeGalaxy() {
  return {
    id: 'galaxy',
    title: 'Galaxy swirl',
    init() {
      this.t = 0;
      this.spin = 0;
      this.burst = 0;
      this.stars = [];
      const ARMS = 4;
      for (let i = 0; i < 2200; i++) {
        const d = Math.pow(Math.random(), 0.7);
        const arm = i % ARMS;
        this.stars.push({
          d, a: (arm / ARMS) * Math.PI * 2 + d * 5 + (Math.random() - 0.5) * (0.6 - d * 0.3),
          z: (Math.random() - 0.5) * 0.08, s: 0.9 + Math.random() * 2,
          hue: (200 + d * 140 + Math.random() * 30) % 360, tw: Math.random() * 6,
        });
      }
    },
    update(dt, m) {
      this.t += dt;
      this.spin += dt * (0.12 + m.mid * 0.3 + m.dropGlow * 1.2);
      if (m.beat) this.burst = Math.min(1.6, this.burst + 0.35 + m.beatStrength * 0.5);
      if (m.drop) this.burst = 2.5;
      this.burst *= Math.exp(-dt * 3.2);
    },
    draw(ctx, W, H, m) {
      ctx.fillStyle = '#03020a';
      ctx.fillRect(0, 0, W, H);
      const cx = W / 2, cy = H / 2, R = Math.min(W * 0.36, H * 0.75) * (1 + m.tension * 0.15);
      const tilt = 0.55 + Math.sin(this.t * 0.07) * 0.1;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // core glow
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * (0.35 + m.bass * 0.15));
      core.addColorStop(0, `rgba(255,230,255,${0.45 + m.pulse * 0.4})`);
      core.addColorStop(0.3, 'rgba(180,120,255,0.18)');
      core.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = core;
      ctx.fillRect(0, 0, W, H);
      const unit = H / 700;
      for (const s of this.stars) {
        // inner stars orbit faster; each beat pushes everything out
        const a = s.a + this.spin * (1.6 - s.d);
        const r = R * s.d * (1 + this.burst * (0.25 + s.d * 0.35));
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * tilt + s.z * R;
        const tw = 0.55 + 0.45 * Math.sin(this.t * (4 + m.high * 14) + s.tw) * Math.min(1, m.high * 1.5 + 0.2);
        const size = s.s * unit * (1 + this.burst * 0.6);
        ctx.fillStyle = shade((s.hue + this.t * 10) % 360, 90, 60 + tw * 25);
        ctx.globalAlpha = 0.35 + tw * 0.6;
        ctx.fillRect(x - size, y - size, size * 2, size * 2);
      }
      ctx.restore();
    },
  };
}
