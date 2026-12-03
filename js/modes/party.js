// Party visuals: hands-free scenes that react to the music the microphone hears.
// Scenes change by themselves every few minutes, or when the song changes.

import { getMusic } from '../beat.js';
import { makeTunnel } from '../party/tunnel.js';
import { makeFireworks } from '../party/fireworks.js';
import { makeLevels } from '../party/levels.js';
import { makeGalaxy } from '../party/galaxy.js';

const params = new URLSearchParams(location.search);
const CYCLE = Number(params.get('cycle')) || 150; // seconds per scene when auto-cycling

export const party = {
  id: 'party',
  title: 'Party visuals',
  icon: '🪩',
  color: '#f72585',
  hint: 'Play some music! ⏭️ changes the scene',
  videoDim: 1,

  init(app) {
    this.app = app;
    this.music = getMusic(app);
    this.music.start({ demo: params.has('demo') });
    if (!this.scenes) this.scenes = [makeTunnel(), makeFireworks(), makeLevels(), makeGalaxy()];
    this.ready = new Set();
    this.auto = true;
    this.frameNo = 0;
    this.show(this.index ?? 0, false);
  },

  exit() {
    this.music.stop();
  },

  resize(W, H) {
    for (const s of this.scenes) if (this.ready.has(s) && s.resize) s.resize(W, H);
  },

  show(i, announce = true) {
    const n = this.scenes.length;
    this.index = ((i % n) + n) % n;
    this.scene = this.scenes[this.index];
    if (!this.ready.has(this.scene)) { this.scene.init(this.app.W, this.app.H); this.ready.add(this.scene); }
    this.elapsed = 0;
    this.pendingSwitch = false;
    this.fade = 1;
    if (announce) this.app.say(this.scene.title + (this.scene.subtitle ? ': ' + this.scene.subtitle : ''));
  },

  // ⏭️ corner button: next scene instead of the next game.
  next() { this.show(this.index + 1); return true; },

  key(k) {
    if (k === 'arrowright') this.show(this.index + 1);
    else if (k === 'arrowleft') this.show(this.index - 1);
    else if (k === 's' && this.scene.nextStyle) this.app.say(this.scene.nextStyle());
    else if (k === 'c') { this.auto = !this.auto; this.app.say(this.auto ? 'Auto-change scenes: on' : 'Auto-change scenes: off'); }
    else if (k === 'b') { this.music.toggleDemo(); this.app.say(this.music.status === 'demo' ? 'Demo beat' : 'Listening to the microphone'); }
    else return false;
    return true;
  },

  onShockwave() { this.music.pulse = 1; },

  update(dt, app) {
    const m = this.music;
    m.update(dt, ++this.frameNo);
    this.elapsed += dt;
    this.fade = Math.max(0, this.fade - dt * 1.5);

    // auto-cycling: on a new song, or every few minutes (on the next beat)
    if (this.auto) {
      if (m.songStart && this.elapsed > 20) this.show(this.index + 1);
      else if (this.elapsed > CYCLE) this.pendingSwitch = true;
      if (this.pendingSwitch && (m.beat || this.elapsed > CYCLE + 5)) this.show(this.index + 1);
    }
    this.scene.update(dt, m, app.W, app.H);
    if (this.scene.changed) { app.say(this.scene.changed); this.scene.changed = null; }
  },

  draw(ctx, app) {
    const { W, H } = app, m = this.music;
    this.scene.draw(ctx, W, H, m);
    if (this.fade > 0) { ctx.fillStyle = `rgba(3,2,10,${this.fade})`; ctx.fillRect(0, 0, W, H); }
    this.drawHud(ctx, W, H, m);
  },

  drawHud(ctx, W, H, m) {
    ctx.save();
    ctx.textBaseline = 'middle';
    const fs = H * 0.024;
    ctx.font = `600 ${fs}px "Baloo 2", system-ui, sans-serif`;
    let label;
    if (m.status === 'asking') label = '🎤 Click Allow so it can hear the music';
    else if (m.status === 'mic') label = `🎤 Listening${m.volume > 0.05 && m.quiet < 1 ? ` · ${Math.round(m.bpm)} BPM` : ''}`;
    else if (m.status === 'demo') label = `🥁 Demo beat${m.micError ? ' (no microphone)' : ''} · ${Math.round(m.bpm)} BPM`;
    else label = '';
    const x = H * 0.03, y = H - H * 0.04;
    ctx.globalAlpha = 0.75;
    // beat dot
    ctx.fillStyle = `hsl(${320 + m.pulse * 40},100%,${50 + m.pulse * 40}%)`;
    ctx.beginPath(); ctx.arc(x + fs * 0.4, y, fs * (0.25 + m.pulse * 0.2), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.fillText(label, x + fs * 1.2, y);
    // build-up meter
    if (m.tension > 0.05) {
      const w = H * 0.18, bx = x + fs * 1.2, by = y - fs * 1.4;
      ctx.fillStyle = 'rgba(255,255,255,0.2)'; ctx.fillRect(bx, by, w, fs * 0.35);
      ctx.fillStyle = '#ffd60a'; ctx.fillRect(bx, by, w * m.tension, fs * 0.35);
    }
    ctx.globalAlpha = 1;
    // nudge when it can't hear anything
    if (m.status === 'mic' && m.quiet > 4) {
      ctx.textAlign = 'center';
      ctx.font = `700 ${H * 0.05}px "Baloo 2", system-ui, sans-serif`;
      ctx.fillStyle = `rgba(255,255,255,${0.6 + 0.3 * Math.sin(performance.now() / 400)})`;
      ctx.fillText('🎶 Play some music near the laptop 🎶', W / 2, H * 0.5);
    }
    ctx.restore();
  },
};
