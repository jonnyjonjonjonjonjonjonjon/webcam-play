// Music listening: microphone (or a built-in demo beat) -> levels, spectrum,
// beats, tempo, build-up tension, drops and song changes.
//
// Reusable by any mode. Typical use:
//   const music = getMusic(app);        // shared instance, starts the mic once
//   music.update(dt);                   // once per frame (safe to call twice: it ignores repeats)
//   if (music.beat) ...; music.pulse, music.bass, music.bands, music.drop ...
//
// Everything is normalised to 0..1 against the recent loudest level, so it
// works the same whether the music is quiet or loud.

const NBANDS = 48;

export class Music {
  constructor(sfx) {
    this.sfx = sfx;                // shared app audio (for its AudioContext and mute flag)
    this.status = 'off';           // off | asking | mic | demo | error
    this.bands = new Float32Array(NBANDS);   // smoothed spectrum, bass left -> treble right
    this.peaks = new Float32Array(NBANDS);   // falling peak caps for bar visuals
    this.wave = new Float32Array(512);       // waveform, -1..1 (normalised)
    this.bass = 0; this.mid = 0; this.high = 0; this.volume = 0;
    this.beat = false;     // true on the frame a beat lands
    this.beatStrength = 0; // 0..1 how hard that beat was
    this.beatCount = 0;
    this.pulse = 0;        // 1 on a beat, decays to 0 by the next one
    this.bpm = 120;
    this.tension = 0;      // 0..1 rises through a build-up / breakdown
    this.drop = false;     // true on the frame a drop hits
    this.dropGlow = 0;     // 1 at a drop, decays over a few seconds
    this.songStart = false;// true on the frame music comes back after a silence
    this.quiet = 0;        // seconds of near silence
    this.listeners = { beat: [], drop: [], song: [] };
    this.lastFrame = -1;
    this._t = 0;
  }

  on(ev, fn) { this.listeners[ev].push(fn); return () => { this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn); }; }
  emit(ev, a) { for (const f of this.listeners[ev]) f(a); }

  get ctx() {
    if (!this.sfx.ctx) this.sfx.unlock();
    return this.sfx.ctx;
  }

  setupAnalyser() {
    if (this.analyser) return;
    const c = this.ctx;
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0;
    this.analyser.minDecibels = -95;
    this.analyser.maxDecibels = -20;
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    this.prevFreq = new Float32Array(this.analyser.frequencyBinCount);
    this.time = new Float32Array(this.analyser.fftSize);
    // log-spaced band edges, 30 Hz .. 14 kHz
    const binHz = c.sampleRate / this.analyser.fftSize;
    this.edges = [];
    for (let i = 0; i <= NBANDS; i++) {
      const f = 30 * Math.pow(14000 / 30, i / NBANDS);
      this.edges.push(Math.max(1, Math.round(f / binHz)));
    }
    for (let i = 1; i <= NBANDS; i++) if (this.edges[i] <= this.edges[i - 1]) this.edges[i] = this.edges[i - 1] + 1;
    this.bassBins = [1, Math.round(150 / binHz)];
    this.midBins = [Math.round(150 / binHz) + 1, Math.round(2000 / binHz)];
    this.highBins = [Math.round(2000 / binHz) + 1, Math.round(12000 / binHz)];
    this.kickBin = Math.max(2, Math.round(110 / binHz));
    this.rawBands = new Float32Array(NBANDS);
    this.bandMax = new Float32Array(NBANDS).fill(0.3);
    this.max = { bass: 0.3, mid: 0.3, high: 0.3, vol: 0.05, flux: 0.02 };
    this.fluxHist = [];
    this.onsets = [];
    this.lastBeatT = -1;
    this.slow = { bass: 0, vol: 0 };     // ~10 s averages
    this.fast = { bass: 0, vol: 0, high: 0 }; // ~0.3 s averages
    this.breakdown = 0;                  // seconds the bass has been missing
    this.preBass = 0;
    this.lastDropT = -99;
  }

  // Ask for the microphone. Falls back to the demo beat if refused or missing.
  async start({ demo = false } = {}) {
    this.wanted = true;
    if (this.status === 'mic' || this.status === 'demo' || this.status === 'asking') return;
    this.setupAnalyser();
    if (demo) { this.startDemo(); return; }
    this.status = 'asking';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (!this.wanted) { stream.getTracks().forEach((t) => t.stop()); this.status = 'off'; return; }
      this.stream = stream;
      this.src = this.ctx.createMediaStreamSource(stream);
      this.src.connect(this.analyser);
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this.status = 'mic';
    } catch (e) {
      console.warn('Microphone unavailable, using demo beat', e);
      this.micError = e && e.name;
      this.status = 'off';
      if (this.wanted) this.startDemo();
    }
  }

  // Stop listening (mic light goes off). start() picks it up again.
  stop() {
    this.wanted = false;
    this.stopDemo();
    if (this.src) { this.src.disconnect(); this.src = null; }
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
    if (this.status !== 'asking') this.status = 'off';
  }

  stopDemo() {
    if (!this.demo) return;
    clearInterval(this.demo.timer);
    this.demo.out.disconnect();
    this.demo = null;
  }

  // Swap between microphone and demo beat (keyboard B).
  async toggleDemo() {
    if (this.status === 'demo') {
      this.stopDemo();
      this.status = 'off';
      await this.start();
    } else {
      if (this.src) { this.src.disconnect(); this.stream.getTracks().forEach((t) => t.stop()); this.src = null; }
      this.startDemo();
    }
  }

  // Pause the audible demo while not in a music mode.
  setDemoAudible(on) {
    if (this.demo) this.demo.speaker.gain.value = on ? 0.35 : 0;
  }

  // ---------------------------------------------------------------- analysis
  update(dt, frameId) {
    if (frameId !== undefined) { if (frameId === this.lastFrame) return; this.lastFrame = frameId; }
    this.beat = false; this.drop = false; this.songStart = false;
    this._t += dt;
    const t = this._t;
    this.pulse = Math.max(0, this.pulse - dt / (60 / this.bpm));
    this.dropGlow = Math.max(0, this.dropGlow - dt / 3);
    if (this.demo) { this.setDemoAudible(!this.sfx.muted); }
    if (!this.analyser || (this.status !== 'mic' && this.status !== 'demo')) return;

    const a = this.analyser;
    a.getByteFrequencyData(this.freq);
    a.getFloatTimeDomainData(this.time);
    const f = this.freq, n = f.length;

    // band energies + spectral flux in the low end (kick drums) and overall
    let fluxLow = 0, fluxAll = 0;
    const avg = (lo, hi) => { let s = 0; for (let i = lo; i <= hi; i++) s += f[i]; return s / ((hi - lo + 1) * 255); };
    for (let i = 1; i < n; i++) {
      const v = f[i] / 255;
      const d = v - this.prevFreq[i];
      if (d > 0) { if (i <= this.kickBin) fluxLow += d; else if (i < this.highBins[1]) fluxAll += d * 0.04; }
      this.prevFreq[i] = v;
    }
    const flux = fluxLow + fluxAll;
    const rb = avg(...this.bassBins), rm = avg(...this.midBins), rh = avg(...this.highBins);
    let rms = 0;
    for (let i = 0; i < this.time.length; i++) rms += this.time[i] * this.time[i];
    rms = Math.sqrt(rms / this.time.length);

    // running maxima, slowly decaying (so the scale adapts to the room)
    const decay = Math.pow(0.5, dt / 8);
    const m = this.max;
    m.bass = Math.max(rb, m.bass * decay, 0.08);
    m.mid = Math.max(rm, m.mid * decay, 0.06);
    m.high = Math.max(rh, m.high * decay, 0.04);
    m.vol = Math.max(rms, m.vol * decay, 0.004);
    const ease = (cur, v, up, down) => cur + (v - cur) * Math.min(1, (v > cur ? up : down) * dt);
    this.bass = ease(this.bass, rb / m.bass, 30, 6);
    this.mid = ease(this.mid, rm / m.mid, 25, 6);
    this.high = ease(this.high, rh / m.high, 30, 8);
    this.volume = ease(this.volume, Math.min(1, rms / m.vol), 25, 5);

    // spectrum bands for visuals
    for (let b = 0; b < NBANDS; b++) {
      const lo = this.edges[b], hi = Math.min(n - 1, this.edges[b + 1] - 1);
      let s = 0; for (let i = lo; i <= hi; i++) s = Math.max(s, f[i]);
      const v = s / 255;
      this.bandMax[b] = Math.max(v, this.bandMax[b] * decay, 0.25);
      const norm = Math.min(1, Math.pow(v / this.bandMax[b], 1.6));
      this.bands[b] = ease(this.bands[b], norm, 35, 9);
      this.peaks[b] = Math.max(this.bands[b], this.peaks[b] - dt * 0.6);
    }
    // waveform (downsampled, normalised)
    const step = this.time.length / this.wave.length;
    const g = 0.3 / Math.max(0.004, this.slow.vol);
    for (let i = 0; i < this.wave.length; i++) this.wave[i] = Math.max(-1, Math.min(1, this.time[(i * step) | 0] * g));

    // silence and song changes
    const silent = rms < Math.max(0.0025, m.vol * 0.02);
    if (silent) this.quiet += dt;
    else {
      if (this.quiet > 1.5 && t > 5) { this.songStart = true; this.emit('song'); }
      this.quiet = 0;
    }

    // ---- beat detection: kick-drum flux above an adaptive threshold
    m.flux = Math.max(flux, m.flux * decay, 0.02);
    // A beat is a local peak in the flux (so we judge the previous frame) that
    // stands out from the last ~0.75 s.
    const h = this.fluxHist;
    h.push(flux); if (h.length > 45) h.shift();
    let mean = 0; for (const x of h) mean += x; mean /= h.length;
    let sd = 0; for (const x of h) sd += (x - mean) ** 2; sd = Math.sqrt(sd / h.length);
    const L = h.length, cand = L > 3 ? h[L - 2] : 0;
    const isPeak = L > 3 && cand >= h[L - 3] && cand > flux;
    const minGap = Math.max(0.27, (60 / this.bpm) * (this.onsets.length > 8 ? 0.7 : 0.55));
    const since = t - this.lastBeatT;
    if (!silent && isPeak && cand > mean + sd * 1.2 && cand > m.flux * 0.3 && rb > m.bass * 0.35 && since > minGap) {
      this.lastBeatT = t;
      this.beat = true;
      this.beatCount++;
      this.beatStrength = Math.min(1, cand / m.flux);
      this.pulse = 1;
      this.onsets.push(t); if (this.onsets.length > 24) this.onsets.shift();
      this.estimateTempo();
      this.emit('beat', this.beatStrength);
    }

    // ---- build-ups and drops: bass disappears for a while, then slams back
    const k = (tau) => 1 - Math.exp(-dt / tau);
    this.slow.bass += (rb - this.slow.bass) * k(10);
    this.fast.bass += (rb - this.fast.bass) * k(0.35);
    this.fast.high += (rh - this.fast.high) * k(0.5);
    const ref = this.breakdown > 0 ? this.preBass : this.slow.bass;
    const missing = this.fast.bass < ref * 0.6 && this.quiet < 1.5;
    if (missing) {
      if (this.breakdown === 0) this.preBass = this.slow.bass;
      this.breakdown += dt;
      if (this.breakdown > 2 && this.onsets.length) this.onsets.length = 0; // build-up hits would confuse the tempo
    } else if (this.breakdown > 0) {
      if (this.fast.bass > this.preBass * 0.8) {
        if (this.breakdown > 2.5 && t - this.lastDropT > 12) this.fireDrop(t);
        this.breakdown = 0;
      } else if (this.quiet >= 1.5) {
        this.breakdown = 0;
      }
    }
    // a sudden jump in loudness after a quieter patch also counts
    this.slow.vol += (rms - this.slow.vol) * k(6);
    this.fast.vol += (rms - this.fast.vol) * k(0.3);
    if (this.fast.vol > this.slow.vol * 2.2 && this.slow.vol > 0.002 && t - this.lastDropT > 12 && t > 8) this.fireDrop(t);
    const want = this.breakdown > 1 ? Math.min(1, (this.breakdown - 1) / 8) * (0.6 + 0.4 * Math.min(1, this.high)) : 0;
    this.tension += (want - this.tension) * Math.min(1, dt * (want > this.tension ? 1.5 : 4));
  }

  fireDrop(t) {
    this.lastDropT = t;
    this.drop = true;
    this.dropGlow = 1;
    this.tension = 0;
    this.emit('drop');
  }

  // Tempo from the spacing of recent beats, folded into 80-170 BPM.
  estimateTempo() {
    const o = this.onsets;
    if (o.length < 6 || this.breakdown > 1) return;
    const votes = new Map();
    for (let i = 1; i < o.length; i++) {
      for (let j = 1; j <= 3 && i - j >= 0; j++) {
        let iv = (o[i] - o[i - j]) / j;
        if (iv < 0.25 || iv > 2) continue;
        while (iv < 60 / 170) iv *= 2;
        while (iv > 60 / 80) iv /= 2;
        const bpm = Math.round(60 / iv);
        for (let d = -2; d <= 2; d++) votes.set(bpm + d, (votes.get(bpm + d) || 0) + (d === 0 ? 2 : 1) / j);
      }
    }
    let best = 0, bestV = 0;
    for (const [b, v] of votes) if (v > bestV) { bestV = v; best = b; }
    if (best) this.bpm += (best - this.bpm) * 0.3;
  }

  // ---------------------------------------------------------------- demo beat
  // A little synthesised dance loop with a breakdown, riser and drop, so the
  // visuals have something to react to without a microphone.
  startDemo() {
    this.setupAnalyser();
    const c = this.ctx;
    const out = c.createGain(); out.gain.value = 1;
    const speaker = c.createGain(); speaker.gain.value = 0.35;
    out.connect(this.analyser);
    out.connect(speaker).connect(c.destination);
    const noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const nd = noise.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const bpm = 124, sixteenth = 60 / bpm / 4;
    const demo = { out, speaker, step: 0, next: c.currentTime + 0.1 };
    const bassNotes = [41.2, 41.2, 49, 55, 41.2, 41.2, 61.7, 55];
    const env = (g, t, v, dur) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); };
    const kick = (t) => {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      env(g, t, 1, 0.35); o.connect(g).connect(out); o.start(t); o.stop(t + 0.4);
    };
    const hat = (t, v = 0.15, len = 0.05) => {
      const s = c.createBufferSource(); s.buffer = noise;
      const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
      const g = c.createGain(); env(g, t, v, len);
      s.connect(f).connect(g).connect(out); s.start(t, Math.random() * 0.5); s.stop(t + len + 0.02);
    };
    const clap = (t, v = 0.35) => {
      const s = c.createBufferSource(); s.buffer = noise;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.8;
      const g = c.createGain(); env(g, t, v, 0.18);
      s.connect(f).connect(g).connect(out); s.start(t, Math.random() * 0.5); s.stop(t + 0.2);
    };
    const bass = (t, hz) => {
      const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
      o.type = 'sawtooth'; o.frequency.value = hz * 2;
      f.type = 'lowpass'; f.frequency.value = 420;
      env(g, t, 0.28, sixteenth * 1.8); o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + sixteenth * 2);
    };
    const chord = (t, len, v = 0.06) => {
      [261.6, 311.1, 392].forEach((hz) => {
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'triangle'; o.frequency.value = hz;
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.05); g.gain.linearRampToValueAtTime(0.0001, t + len);
        o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.05);
      });
    };
    // Song: 16 bars groove, 8 bars breakdown with riser, then the drop.
    const BAR = 16, SONG = 24 * BAR;
    const tick = () => {
      while (demo.next < c.currentTime + 0.2) {
        const t = demo.next, s = demo.step % SONG, bar = Math.floor(s / BAR), i = s % 16;
        const breakdown = bar >= 16;
        if (!breakdown) {
          if (i % 4 === 0) kick(t);
          if (i % 4 === 2) hat(t, 0.2, 0.08);
          if (i % 2 === 1) hat(t, 0.08);
          if (i === 4 || i === 12) clap(t);
          if (i % 2 === 0) bass(t, bassNotes[(i / 2) | 0]);
          if (i === 0 && bar % 2 === 0) chord(t, sixteenth * 30, 0.04);
        } else {
          const p = (bar - 16 + i / 16) / 8; // 0..1 through the build
          if (i === 0) chord(t, sixteenth * 15, 0.07);
          const every = p < 0.5 ? 4 : p < 0.75 ? 2 : 1;
          if (i % every === 0) clap(t, 0.12 + p * 0.3);
          hat(t, 0.03 + p * 0.2, 0.04 + p * 0.08);
        }
        demo.next += sixteenth;
        demo.step++;
      }
    };
    demo.timer = setInterval(tick, 25);
    tick();
    this.demo = demo;
    this.status = 'demo';
    if (c.state === 'suspended') c.resume();
  }
}

// One shared listener for the whole app, so the mic is only asked for once.
let shared = null;
export function getMusic(app) {
  if (!shared) shared = new Music(app.sfx);
  return shared;
}
