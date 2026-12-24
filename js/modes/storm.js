// Snow and confetti storm: particles fall, bounce off bodies and pile up on
// heads and outstretched arms until a shake sends them flying.

import { PARTY, rand, pick } from '../fx.js';

const FALLING = 0, SETTLED = 1;

export function makeStorm(kind) {
  const snow = kind === 'snow';
  return {
    id: snow ? 'snow' : 'confetti',
    title: snow ? 'Snowstorm' : 'Confetti storm',
    icon: snow ? '❄️' : '🎉',
    color: snow ? '#4cc9f0' : '#ff4d6d',
    hint: snow ? 'Catch the snow on your head and arms, then shake it off!' : 'Catch the confetti, then shake it off!',

    init(app) {
      this.app = app;
      this.p = [];
      this.t = 0;
      this.spawnAcc = 0;
      this.resize(app.W, app.H);
      this.sprite = makeFlake();
    },

    resize(W, H) {
      this.c = Math.max(6, Math.round(H / 95));
      this.cols = Math.ceil(W / this.c);
      this.rows = Math.ceil(H / this.c);
      this.occ = new Uint8Array(this.cols * this.rows);
      for (const p of this.p || []) p.state = FALLING;
      this.max = Math.round(1700 * Math.min(1.5, (W * H) / (1280 * 720)));
    },

    cellOf(x, y) {
      const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.c)));
      const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.c)));
      return [cx, cy];
    },

    spawn(y) {
      const { W, H } = this.app;
      const s = this.c;
      this.p.push({
        x: Math.random() * W, y: y ?? rand(-H * 0.2, -10),
        vx: rand(-20, 20), vy: rand(30, 90),
        r: snow ? rand(0.35, 0.75) * s : s * 0.55,
        color: snow ? '#fff' : pick(PARTY),
        rot: Math.random() * 6, vr: rand(-6, 6), phase: Math.random() * 6.28,
        state: FALLING, age: 0, settleAge: 0, cell: -1, alpha: 1,
      });
    },

    settle(p, cx, cy) {
      const i = cy * this.cols + cx;
      if (this.occ[i]) return false;
      this.occ[i] = 1;
      p.state = SETTLED;
      p.cell = i;
      p.x = (cx + 0.5) * this.c + rand(-1, 1);
      p.y = (cy + 0.5) * this.c;
      p.vx = p.vy = 0;
      p.settleAge = 0;
      return true;
    },

    unsettle(p, vx = 0, vy = 0) {
      if (p.state === SETTLED) this.occ[p.cell] = 0;
      p.state = FALLING;
      p.cell = -1;
      p.vx = vx; p.vy = vy;
    },

    update(dt, app) {
      const { W, H, body, fx } = app;
      this.t += dt;
      const c = this.c, cols = this.cols, rows = this.rows, occ = this.occ;

      // Keep it snowing.
      this.spawnAcc += dt * (snow ? 260 : 200);
      while (this.spawnAcc > 1) {
        this.spawnAcc--;
        if (this.p.length < this.max) this.spawn();
      }

      const g = snow ? 140 : 200;
      const term = snow ? 110 : 150;
      let ticks = 0;
      const ps = this.p;
      for (let k = ps.length - 1; k >= 0; k--) {
        const p = ps[k];
        p.age += dt;

        if (p.state === SETTLED) {
          p.settleAge += dt;
          const cx = p.cell % cols, cy = (p.cell / cols) | 0;
          const onFloor = cy >= rows - 1;
          // Melt old snow so there's always room for more.
          const life = onFloor ? 4 : 45;
          if (p.settleAge > life) {
            p.alpha -= dt * 0.8;
            if (p.alpha <= 0) { this.occ[p.cell] = 0; ps.splice(k, 1); continue; }
          }
          if (fx.push(p, 0.6)) { const vx = p.vx, vy = p.vy; this.unsettle(p, vx, vy); continue; }
          if (body.inside(p.x, p.y)) { this.unsettle(p, 0, 0); }
          else if (!onFloor) {
            const below = (cy + 1) * cols + cx;
            const supported = occ[below] || body.inside(p.x, p.y + c * 0.9);
            if (!supported) { this.unsettle(p, 0, 20); continue; }
            // A shake sends it flying.
            const m = body.motionAt(p.x, p.y + c);
            if (m > 0.45 && body.inside(p.x, p.y + c * 1.5)) {
              const [bvx, bvy] = body.velocityAt(p.x, p.y);
              this.unsettle(p, bvx * 0.8 + rand(-150, 150), Math.min(bvy, 0) * 0.8 - rand(150, 400) * m);
              continue;
            }
            // Slide off the top of a pile now and then, so piles slope.
            if (occ[below] && Math.random() < dt * 3) {
              const dir = Math.random() < 0.5 ? -1 : 1, nx = cx + dir;
              if (nx >= 0 && nx < cols && !occ[cy * cols + nx] && !occ[below + dir] && !body.inside(p.x + dir * c, p.y + c)) {
                this.unsettle(p, dir * 40, 10);
              }
            }
            continue;
          } else continue;
        }

        // Falling.
        p.vy += g * dt;
        p.vx += Math.sin(this.t * 1.7 + p.phase) * (snow ? 40 : 90) * dt;
        const drag = 1 - Math.min(1, 1.6 * dt);
        p.vx *= drag;
        if (p.vy > term) p.vy += (term - p.vy) * Math.min(1, 3 * dt);
        fx.push(p, 0.6);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt * (snow ? 0.3 : 1);
        if (p.x < 0) p.x += W; else if (p.x >= W) p.x -= W;
        if (p.y < -H) p.y = -H;

        const hit = body.collide(p, 0, 0.25);
        if (hit) {
          if (hit.impact > 500 && ticks++ < 3) app.sfx.tick(Math.min(1, hit.impact / 1500));
          if (hit.ny < -0.35 && hit.impact < 280) {
            const [cx, cy] = this.cellOf(p.x, p.y);
            if (cy >= 0) this.settle(p, cx, cy);
          }
          continue;
        }
        if (p.y < 0) continue;
        let [cx, cy] = this.cellOf(p.x, p.y);
        if (p.y >= H - c * 0.5) {
          // Floor: a thin layer that melts quickly; extra flakes just melt away.
          if (!this.settle(p, cx, rows - 1)) { p.alpha = 0; this.p.splice(k, 1); }
          continue;
        }
        if (p.vy > 0 && cy + 1 < rows) {
          if (occ[cy * cols + cx]) {
            // Fell into a pile: sit one cell higher if there's room, else keep tumbling.
            if (cy > 0 && !occ[(cy - 1) * cols + cx]) { cy--; p.y = (cy + 0.5) * c; } else continue;
          }
          const blocked = (x, y) => x < 0 || x >= cols || occ[y * cols + x] || body.inside((x + 0.5) * c, (y + 0.5) * c);
          if (body.inside(p.x, p.y + c * 0.9)) {
            if (p.vy < 400) this.settle(p, cx, cy);
          } else if (occ[(cy + 1) * cols + cx]) {
            // Landing on a pile: roll off to a lower side if there is one, so piles slope.
            const l = !blocked(cx - 1, cy + 1) && !blocked(cx - 1, cy);
            const r = !blocked(cx + 1, cy + 1) && !blocked(cx + 1, cy);
            // Piles on people stay a handful deep so faces stay visible.
            let deep = true;
            for (let k = 1; k <= 7 && deep; k++) {
              const y2 = cy + k;
              if (y2 >= rows || body.inside(p.x, (y2 + 0.5) * c)) deep = false;
              else if (!occ[y2 * cols + cx]) break;
            }
            if (deep && cy + 8 < rows && !(l || r)) { p.vx = (Math.random() < 0.5 ? -1 : 1) * 60; continue; }
            if (l || r) {
              const dir = l && r ? (Math.random() < 0.5 ? -1 : 1) : (l ? -1 : 1);
              p.x += dir * c; p.vx = dir * 30; p.vy = Math.min(p.vy, 60);
            } else this.settle(p, cx, cy);
          }
        }
      }
    },

    onShockwave() {},

    draw(ctx) {
      const s = this.sprite;
      if (snow) {
        for (const p of this.p) {
          const d = p.r * 3.2;
          ctx.globalAlpha = p.alpha;
          ctx.drawImage(s, p.x - d / 2, p.y - d / 2, d, d);
        }
      } else {
        const at = ctx.getTransform(), z = at.a; // the canvas may be scaled
        for (const p of this.p) {
          ctx.globalAlpha = p.alpha;
          ctx.fillStyle = p.color;
          const flat = p.state === SETTLED;
          const w = p.r * 1.8, h = p.r * (flat ? 0.6 : 1.1 * Math.abs(Math.cos(p.rot * 1.3)) + 0.2);
          const a = flat ? p.phase * 0.2 - 0.6 : p.rot, c = Math.cos(a) * z, s2 = Math.sin(a) * z;
          ctx.setTransform(c, s2, -s2, c, p.x * z, p.y * z);
          ctx.fillRect(-w / 2, -h / 2, w, h);
        }
        ctx.setTransform(at);
      }
      ctx.globalAlpha = 1;
    },
  };
}

function makeFlake() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.95)');
  grd.addColorStop(0.6, 'rgba(200,230,255,0.35)');
  grd.addColorStop(1, 'rgba(200,230,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 32, 32);
  return c;
}
