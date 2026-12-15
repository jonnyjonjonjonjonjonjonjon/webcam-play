// Shared helpers for the Stillness games: who is in view, where their head,
// shoulders and hands are on screen, and how still each of them is.
//
// "Wobble" is how fast someone's body is moving, measured in shoulder-widths
// per second so it means the same thing near and far from the camera.
// Standing still reads about 0.1–0.3 (tracking jitter); a gentle sway about
// 0.5–1; a wave or a step 2 and up.

const WOBBLE_POINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24];
export const PLAYER_COLORS = ['#ffd60a', '#4cc9f0', '#ff4d6d', '#06d6a0', '#b388ff', '#ff9f1c', '#f15bb5', '#a7f070'];

export class People {
  constructor() {
    this.players = new Map(); // id -> player
    this.lost = [];           // recently vanished players, so a tracking blip keeps their state
    this.colorIdx = 0;
  }

  reset() { this.players.clear(); this.lost.length = 0; this.colorIdx = 0; }

  // Returns the list of players in view this frame.
  update(app, dt, stillBelow = 0.6) {
    const now = performance.now();
    const { tracker, body } = app;
    const seen = new Set();
    const list = [];

    const persons = tracker.ready ? tracker.persons.filter((p) => now - p.lastSeen < 700) : [];
    for (const p of persons) {
      const P = p.pts;
      if (P[0].vis < 0.3 && P[11].vis < 0.3 && P[12].vis < 0.3) continue;
      let pl = this.players.get(p.id);
      const [hx, hy] = body.toScreen(P[0].x, P[0].y);
      if (!pl) pl = this.adopt(p.id, hx, hy, now);
      seen.add(p.id);

      const [lsx, lsy] = body.toScreen(P[11].x, P[11].y);
      const [rsx, rsy] = body.toScreen(P[12].x, P[12].y);
      const swPx = Math.max(app.H * 0.05, Math.hypot(lsx - rsx, lsy - rsy));
      const swN = Math.max(0.02, Math.hypot(P[11].x - P[12].x, P[11].y - P[12].y));

      // Wobble: average speed of the visible key points, in shoulder widths per second.
      let sum = 0, n = 0;
      for (const i of WOBBLE_POINTS) {
        const pt = P[i];
        if (pt.vis < 0.5) continue;
        sum += Math.hypot(pt.vx, pt.vy) / swN;
        n++;
      }
      const raw = n ? sum / n : 0;
      this.setWobble(pl, raw, dt, stillBelow);

      const at = (i) => (P[i].vis > 0.35 ? body.toScreen(P[i].x, P[i].y) : null);
      const hand = (w, idx) => {
        const a = P[w], b = P[idx];
        if (a.vis < 0.35) return null;
        return body.toScreen(a.x + (b.x - a.x) * 1.2, a.y + (b.y - a.y) * 1.2);
      };
      pl.sw = swPx;
      pl.nose = [hx, hy];
      pl.head = [hx, hy - swPx * 0.75];
      pl.spots = {
        nose: P[0].vis > 0.35 ? [hx, hy] : null,
        head: P[0].vis > 0.35 ? [hx, hy - swPx * 0.72] : null,
        lsh: at(11) && [lsx, lsy - swPx * 0.08],
        rsh: at(12) && [rsx, rsy - swPx * 0.08],
        lel: at(13), rel: at(14),
        lha: hand(15, 19), rha: hand(16, 20),
      };
      pl.hands = [pl.spots.lha, pl.spots.rha].filter(Boolean);
      pl.lastSeen = now;
      list.push(pl);
    }

    // Playing with the mouse: one pretend player in the middle; moving the mouse is wobbling.
    if (!tracker.ready) {
      let pl = this.players.get('mouse') || this.adopt('mouse', 0, 0, now);
      seen.add('mouse');
      const { W, H } = app;
      const sw = H * 0.2, cx = W / 2, cy = H * 0.42;
      const m = body.mouse;
      this.setWobble(pl, m.active ? Math.hypot(m.vx, m.vy) / sw : 0, dt, stillBelow);
      pl.virtual = true;
      pl.sw = sw;
      pl.nose = [cx, cy];
      pl.head = [cx, cy - sw * 0.75];
      pl.spots = {
        nose: [cx, cy], head: [cx, cy - sw * 0.72],
        lsh: [cx - sw / 2, cy + sw * 0.55], rsh: [cx + sw / 2, cy + sw * 0.55],
        lel: [cx - sw * 0.95, cy + sw * 0.9], rel: [cx + sw * 0.95, cy + sw * 0.9],
        lha: [cx - sw * 1.45, cy + sw * 0.75], rha: [cx + sw * 1.45, cy + sw * 0.75],
      };
      pl.hands = [pl.spots.lha, pl.spots.rha];
      pl.lastSeen = now;
      list.push(pl);
    }

    for (const [id, pl] of this.players) {
      if (!seen.has(id)) { this.players.delete(id); this.lost.push(pl); }
    }
    this.lost = this.lost.filter((pl) => now - pl.lastSeen < 3000);
    this.list = list;
    return list;
  }

  setWobble(pl, raw, dt, stillBelow) {
    pl.wobble += (raw - pl.wobble) * Math.min(1, dt * 8);
    pl.still = pl.wobble < stillBelow ? pl.still + dt : 0;
  }

  // New tracking id: if someone vanished nearby a moment ago, it's probably them again.
  adopt(id, x, y, now) {
    let best = null, bestD = Infinity;
    for (const pl of this.lost) {
      if (!pl.nose) continue;
      const d = Math.hypot(pl.nose[0] - x, pl.nose[1] - y);
      if (d < pl.sw * 2.5 && d < bestD) { best = pl; bestD = d; }
    }
    let pl;
    if (best) {
      this.lost.splice(this.lost.indexOf(best), 1);
      pl = best;
      pl.id = id;
    } else {
      pl = { id, color: PLAYER_COLORS[this.colorIdx++ % PLAYER_COLORS.length], wobble: 0, still: 0, data: {}, born: now };
    }
    this.players.set(id, pl);
    return pl;
  }
}

// A friendly ghost figure for the pretend mouse player, so there's something to land on.
export function drawVirtualPlayer(ctx, pl) {
  const s = pl.spots, sw = pl.sw;
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.strokeStyle = '#cfe8ff';
  ctx.fillStyle = '#cfe8ff';
  ctx.lineCap = 'round';
  ctx.lineWidth = sw * 0.28;
  ctx.beginPath();
  ctx.moveTo(s.lha[0], s.lha[1]); ctx.lineTo(s.lel[0], s.lel[1]); ctx.lineTo(s.lsh[0], s.lsh[1]);
  ctx.lineTo(s.rsh[0], s.rsh[1]); ctx.lineTo(s.rel[0], s.rel[1]); ctx.lineTo(s.rha[0], s.rha[1]);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(pl.nose[0], pl.nose[1] - sw * 0.1, sw * 0.42, sw * 0.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(s.lsh[0], s.lsh[1]);
  ctx.lineTo(s.rsh[0], s.rsh[1]);
  ctx.lineTo(s.rsh[0] - sw * 0.1, s.rsh[1] + sw * 1.8);
  ctx.lineTo(s.lsh[0] + sw * 0.1, s.lsh[1] + sw * 1.8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Big outlined cartoon text.
export function bigText(ctx, text, x, y, size, color = '#fff', { rot = 0, alpha = 1, scale = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${size}px "Baloo 2", system-ui, sans-serif`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.16;
  ctx.strokeStyle = 'rgba(20,10,50,0.9)';
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

export const EMOJI_FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';

// Extra silly sounds, built on the shared synth without changing it.
export const silly = {
  ok(sfx) { return sfx.ctx && sfx.allow(12); },

  fart(sfx) {
    if (!this.ok(sfx)) return;
    const c = sfx.ctx, t = c.currentTime, dur = 0.55 + Math.random() * 0.4;
    const o = c.createOscillator(), lfo = c.createOscillator(), lg = c.createGain(), g = c.createGain(), f = c.createBiquadFilter();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(95, t);
    o.frequency.linearRampToValueAtTime(65, t + dur);
    lfo.frequency.value = 22 + Math.random() * 10; lg.gain.value = 25;
    lfo.connect(lg).connect(o.frequency);
    f.type = 'lowpass'; f.frequency.value = 600;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.04);
    g.gain.setValueAtTime(0.5, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(sfx.master);
    o.start(t); lfo.start(t); o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
  },

  quack(sfx) {
    if (!this.ok(sfx)) return;
    for (const d of [0, 0.22]) {
      sfx.tone('sawtooth', 620, 380, 0.16, 0.18, d);
      sfx.noiseBurst(0.12, 0.25, 1100, 3, d);
    }
  },

  honk(sfx) {
    if (!this.ok(sfx)) return;
    sfx.tone('square', 330, 300, 0.35, 0.16);
    sfx.tone('square', 415, 380, 0.35, 0.1);
  },

  slideUp(sfx) {
    if (!this.ok(sfx)) return;
    sfx.tone('sine', 380, 1700, 0.6, 0.3);
  },

  slideDown(sfx) {
    if (!this.ok(sfx)) return;
    sfx.tone('sine', 1500, 220, 0.7, 0.3);
    sfx.tone('triangle', 200, 90, 0.3, 0.25, 0.7);
  },

  buzz(sfx, vol = 0.05) {
    if (!this.ok(sfx)) return;
    const f = 190 + Math.random() * 60;
    sfx.tone('sawtooth', f, f * 1.08, 0.12, vol);
  },

  tickle(sfx) {
    if (!this.ok(sfx)) return;
    for (let i = 0; i < 4; i++) sfx.tone('sine', 1400 + i * 200, 2200 + i * 150, 0.07, 0.08, i * 0.08);
  },

  tweet(sfx) {
    if (!this.ok(sfx)) return;
    for (let i = 0; i < 3; i++) sfx.tone('sine', 2400, 3600, 0.07, 0.12, i * 0.1);
  },

  flutter(sfx) {
    if (!this.ok(sfx)) return;
    for (let i = 0; i < 5; i++) sfx.noiseBurst(0.04, 0.12, 2500 + Math.random() * 2000, 1.5, i * 0.035);
  },

  land(sfx) {
    if (!this.ok(sfx)) return;
    const f = 900 + Math.random() * 500;
    sfx.tone('sine', f, f * 1.3, 0.1, 0.07);
  },

  fanfare(sfx) {
    if (!this.ok(sfx)) return;
    [0, 4, 7, 12, 7, 12].forEach((s, i) => sfx.tone('triangle', 523 * 2 ** (s / 12), 523 * 2 ** (s / 12), i === 5 ? 0.6 : 0.18, 0.14, i * 0.13));
  },

  tick(sfx, hi = false) {
    if (!this.ok(sfx)) return;
    sfx.tone('square', hi ? 1320 : 880, hi ? 1320 : 880, 0.08, 0.1);
  },
};
