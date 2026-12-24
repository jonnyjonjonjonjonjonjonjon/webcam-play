// Levels and waveforms: the classic visualiser, in switchable styles.
// Bars (bass left, treble right), mirrored bars, a ring of bars, a glowing
// waveform line, and layered waves for bass, mids and highs.

const STYLES = ['bars', 'mirror', 'ring', 'wave', 'layers'];
const NAMES = { bars: 'Equaliser bars', mirror: 'Mirrored bars', ring: 'Ring of bars', wave: 'Waveform', layers: 'Bass, mids and highs' };

export function makeLevels() {
  return {
    id: 'levels',
    title: 'Levels and waveforms',
    get subtitle() { return NAMES[STYLES[this.style]]; },
    init() {
      this.style = 0;
      this.t = 0;
      this.hue = 200;
      this.trail = [];   // recent waveforms for the ghosting effect
      this.phase = [0, 0, 0];
      this.sinceSwitch = 0;
    },
    nextStyle() { this.style = (this.style + 1) % STYLES.length; this.sinceSwitch = 0; this.trail = []; return NAMES[STYLES[this.style]]; },
    update(dt, m) {
      this.t += dt;
      this.sinceSwitch += dt;
      this.hue = (this.hue + dt * (6 + m.pulse * 30)) % 360;
      // change style every 32 beats, or on a drop
      if ((m.beat && m.beatCount % 32 === 0 && this.sinceSwitch > 12) || m.drop) this.changed = this.nextStyle();
      const speeds = [1.2 + m.bass * 2, 2.5 + m.mid * 4, 5 + m.high * 8];
      for (let i = 0; i < 3; i++) this.phase[i] += speeds[i] * dt;
      this.trail.unshift(Float32Array.from(m.wave));
      if (this.trail.length > 6) this.trail.pop();
    },
    draw(ctx, W, H, m) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#07051a');
      g.addColorStop(1, `hsl(${this.hue},60%,${6 + m.pulse * 6 + m.dropGlow * 20}%)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      if (STYLES[this.style] !== 'layers') ctx.globalCompositeOperation = 'lighter';
      this[STYLES[this.style]](ctx, W, H, m);
      ctx.restore();
    },

    bars(ctx, W, H, m) {
      const n = m.bands.length, pad = W * 0.05, gap = W * 0.004;
      const bw = (W - pad * 2 - gap * (n - 1)) / n, base = H * 0.88, maxH = H * 0.72;
      for (let i = 0; i < n; i++) {
        const x = pad + i * (bw + gap), h = Math.max(H * 0.01, m.bands[i] * maxH);
        const hue = (this.hue + (i / n) * 200) % 360;
        const gr = ctx.createLinearGradient(0, base - h, 0, base);
        gr.addColorStop(0, `hsl(${hue},100%,70%)`);
        gr.addColorStop(1, `hsl(${hue},100%,35%)`);
        ctx.fillStyle = gr;
        ctx.fillRect(x, base - h, bw, h);
        // reflection
        ctx.fillStyle = `hsla(${hue},100%,50%,0.15)`;
        ctx.fillRect(x, base + H * 0.01, bw, h * 0.18);
        // falling peak cap
        ctx.fillStyle = '#fff';
        ctx.fillRect(x, base - m.peaks[i] * maxH - H * 0.012, bw, H * 0.008);
      }
    },

    mirror(ctx, W, H, m) {
      const n = m.bands.length, cy = H / 2, maxH = H * 0.42;
      // bass in the middle, treble at both edges
      const half = W / 2, bw = half / n;
      for (let i = 0; i < n; i++) {
        const h = Math.max(H * 0.006, m.bands[i] * maxH);
        const hue = (this.hue + (i / n) * 160) % 360;
        ctx.fillStyle = `hsla(${hue},100%,60%,0.9)`;
        for (const x of [half + i * bw, half - (i + 1) * bw]) {
          ctx.fillRect(x + 1, cy - h, bw - 2, h * 2);
        }
      }
      ctx.fillStyle = `rgba(255,255,255,${0.3 + m.pulse * 0.5})`;
      ctx.fillRect(0, cy - 1, W, 2);
    },

    ring(ctx, W, H, m) {
      const n = m.bands.length * 2, cx = W / 2, cy = H / 2;
      const r0 = Math.min(W, H) * (0.18 + m.bass * 0.05 + m.pulse * 0.03);
      const maxL = Math.min(W, H) * 0.3;
      const rot = this.t * 0.15;
      ctx.lineCap = 'round';
      for (let i = 0; i < n; i++) {
        const b = i < n / 2 ? i : n - 1 - i;       // symmetric around the circle
        const v = m.bands[b];
        const a = rot + (i / n) * Math.PI * 2;
        const hue = (this.hue + (b / (n / 2)) * 180) % 360;
        ctx.strokeStyle = `hsla(${hue},100%,62%,0.9)`;
        ctx.lineWidth = Math.max(2, (Math.PI * 2 * r0) / n * 0.55);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx.lineTo(cx + Math.cos(a) * (r0 + H * 0.01 + v * maxL), cy + Math.sin(a) * (r0 + H * 0.01 + v * maxL));
        ctx.stroke();
      }
      const gl = ctx.createRadialGradient(cx, cy, 0, cx, cy, r0 * 0.95);
      gl.addColorStop(0, `hsla(${this.hue},100%,70%,${0.25 + m.pulse * 0.5})`);
      gl.addColorStop(1, 'hsla(0,0%,0%,0)');
      ctx.fillStyle = gl;
      ctx.beginPath(); ctx.arc(cx, cy, r0 * 0.95, 0, Math.PI * 2); ctx.fill();
    },

    wave(ctx, W, H, m) {
      const cy = H / 2, amp = H * 0.32;
      ctx.lineJoin = 'round';
      for (let k = this.trail.length - 1; k >= 0; k--) {
        const w = this.trail[k], n = w.length;
        const fade = 1 - k / this.trail.length;
        const hue = (this.hue + k * 25) % 360;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1)) * W, y = cy + w[i] * amp * (1 + k * 0.08);
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        ctx.strokeStyle = `hsla(${hue},100%,60%,${0.12 * fade})`;
        ctx.lineWidth = H * 0.03;
        ctx.stroke();
        ctx.strokeStyle = `hsla(${hue},100%,${k ? 60 : 85}%,${(k ? 0.35 : 1) * fade})`;
        ctx.lineWidth = H * (k ? 0.004 : 0.007);
        ctx.stroke();
      }
    },

    layers(ctx, W, H, m) {
      // highs at the back, bass at the front
      const layers = [
        { v: m.high, hue: 200, freq: 5.5, amp: 0.14, y: 0.42, p: this.phase[2] },
        { v: m.mid, hue: 140, freq: 2.6, amp: 0.2, y: 0.58, p: this.phase[1] },
        { v: m.bass, hue: 330, freq: 1.3, amp: 0.28, y: 0.76, p: this.phase[0] },
      ];
      for (const L of layers) {
        const a = H * L.amp * (0.15 + L.v * 0.85);
        ctx.beginPath();
        ctx.moveTo(0, H);
        for (let x = 0; x <= W; x += W / 120) {
          const u = x / W;
          const y = H * L.y - a * (0.6 * Math.sin(u * Math.PI * 2 * L.freq + L.p) + 0.4 * Math.sin(u * Math.PI * 2 * L.freq * 2.3 - L.p * 1.7));
          ctx.lineTo(x, y);
        }
        ctx.lineTo(W, H);
        ctx.closePath();
        const gr = ctx.createLinearGradient(0, H * (L.y - L.amp), 0, H);
        gr.addColorStop(0, `hsla(${L.hue},100%,${55 + L.v * 15}%,0.85)`);
        gr.addColorStop(1, `hsla(${L.hue},90%,18%,0.9)`);
        ctx.fillStyle = gr;
        ctx.fill();
        // glowing crest: soft wide lines (a real blur this wide is very slow)
        ctx.lineJoin = 'round';
        for (const k of [1, 0.45, 0.12]) {
          ctx.strokeStyle = `hsla(${L.hue},100%,${70 - k * 15}%,${0.16 + (1 - k) * 0.3})`;
          ctx.lineWidth = H * 0.035 * (0.3 + L.v) * k;
          ctx.stroke();
        }
      }
    },
  };
}
