// Tiny synth for hit sounds. No audio files needed.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.recent = 0;
    this.windowStart = 0;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      // shared noise buffer
      const len = this.ctx.sampleRate * 0.5;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  // Limit how many sounds start at once so piles of hits don't get noisy.
  allow(max = 10) {
    if (!this.ctx || this.muted) return false;
    const now = this.ctx.currentTime;
    if (now - this.windowStart > 0.08) { this.windowStart = now; this.recent = 0; }
    return ++this.recent <= max;
  }

  tone(type, f0, f1, dur, vol, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  noiseBurst(dur, vol, freq = 2000, q = 1, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 0.3);
    s.stop(t + dur + 0.02);
  }

  // Balloon bonk: bigger = lower. strength 0..1
  boing(size = 1, strength = 0.5) {
    if (!this.allow(6)) return;
    const f = 420 / size * (0.9 + Math.random() * 0.2);
    const v = 0.08 + strength * 0.25;
    this.tone('sine', f * 1.6, f * 0.7, 0.22, v);
    this.tone('triangle', f * 2.2, f, 0.12, v * 0.4);
  }

  pop(size = 1) {
    if (!this.allow(8)) return;
    this.noiseBurst(0.12, 0.6, 1800 / size, 0.8);
    this.tone('square', 900 / size, 120, 0.08, 0.12);
  }

  bubble() {
    if (!this.allow(8)) return;
    const f = 600 + Math.random() * 700;
    this.tone('sine', f, f * 2.5, 0.09, 0.18);
  }

  tick(strength = 0.3) {
    if (!this.allow(4)) return;
    this.noiseBurst(0.05, 0.05 + strength * 0.15, 5000 + Math.random() * 3000, 2);
  }

  whoosh() {
    if (!this.allow(12)) return;
    this.noiseBurst(0.6, 0.5, 500, 0.6);
    this.tone('sine', 180, 40, 0.5, 0.5);
  }

  chime() {
    if (!this.allow(12)) return;
    [0, 4, 7, 12].forEach((s, i) => this.tone('triangle', 523 * 2 ** (s / 12), 523 * 2 ** (s / 12), 0.35, 0.12, i * 0.06));
  }

  select() {
    if (!this.allow(12)) return;
    this.tone('triangle', 660, 990, 0.15, 0.2);
    this.tone('triangle', 990, 1320, 0.2, 0.15, 0.08);
  }
}
