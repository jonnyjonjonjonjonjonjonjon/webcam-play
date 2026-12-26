// Danger Zone: red shapes appear over the camera picture. When 3, 2, 1 runs out
// the app takes a photo; if any part of anybody is in the red, the whole group loses.
// Clear goes up a level, caught goes down one, and it never ends.
//
// First everyone who wants to play holds a hand up. Anybody else in the room counts as
// furniture (see roster.js).
//
// Each level starts by choosing a safe spot for every player, sized to that player,
// and only then fills the rest with shapes. So there is always a way through, and
// "harder" mostly means that the safe spots get tighter.
//
// The photo and the body mask that judges it come from the very same camera frame
// (tracker.snap), so what the photo shows is exactly what counted.

import { rand, pick } from '../fx.js';
import { People, bigText, silly, EMOJI_FONT } from './stillness.js';
import { Roster } from './roster.js';

const RED = '#ff1f3d';
const PERSON = 0.6 * 255;   // body mask above this is surely a person
const MIN_CELLS = 6;        // smallest solid patch of body that counts (about two fingers)
const LIMBS = [[11, 13], [13, 15], [15, 19], [12, 14], [14, 16], [16, 20], [23, 25], [25, 27], [24, 26], [26, 28],
  [7, 8], [11, 12], [23, 24], [11, 23], [12, 24]]; // arms, hands, legs, then head and trunk
const NOBODY = 0.004;       // less of the picture than this is a person: nobody is there
const PHOTO_LIMIT = 1.5;    // seconds to wait for the photo before trying the level again
const SUSPENSE = 1.1;       // photo on show before the verdict
const CLEAR_TIME = 4.2, CAUGHT_TIME = 6.5;
const MENU_TIME = 15;       // an untouched menu closes by itself
const LAST_CALL = 5;        // seconds after the last player joined before the game starts
const AWAY = 15;            // seconds without any player before asking who's playing again
const TOP_LEVEL = 99;

const mix = (a, b, k) => a + (b - a) * Math.max(0, Math.min(1, k));

// How hard a level is. Level 9 should be quite difficult but just about doable;
// after that it keeps creeping up.
export function difficulty(level) {
  const k = (level - 1) / 8, beyond = Math.max(0, level - 9);
  return {
    level,
    count: Math.min(12, 3 + Math.floor((level - 1) / 2)),  // shapes
    cover: Math.min(0.62, mix(0.15, 0.46, k) + beyond * 0.015), // part of the screen they aim to fill
    room: Math.max(0.85, mix(1.75, 1.08, k) - beyond * 0.02), // safe spot width: 1 = arms by your sides
    look: Math.max(0.3, mix(4, 0.8, k) - beyond * 0.1),    // seconds before the 3
    beat: Math.max(0.6, mix(1, 0.85, k) - beyond * 0.02),  // seconds per number
    duck: mix(0, 0.6, (level - 3) / 5),                    // chance that a safe spot needs ducking
    pulse: level >= 4 ? mix(0.12, 0.3, (level - 4) / 6) : 0,  // growing and shrinking
    spin: level >= 5 ? mix(0.3, 0.9, (level - 5) / 6) : 0,    // turning, radians
    drift: level >= 6 ? mix(0.05, 0.14, (level - 6) / 6) : 0, // sliding, part of the screen height
  };
}

export const dangerzone = {
  id: 'dangerzone',
  title: 'Danger Zone',
  icon: '⚠️',
  color: RED,
  hint: 'Stay out of the danger zones when the countdown ends!',
  hasMenu: true, // main.js shows the ⚙️ button
  best: 0,

  get videoDim() { return this.phase === 'photo' ? 1 : 0; }, // the photo covers the screen
  get hideHands() { return this.phase === 'photo'; },

  init(app) {
    this.app = app;
    this.people = new People();
    this.roster = new Roster(this.people);
    this.menuOpen = false;
    this.warned = false;
    this.saved = '';
    this.seenMask = null;
    this.touching = [];
    this.bodyPart = 0;
    this.photo = this.photo || document.createElement('canvas');
    this.glow = this.glow || document.createElement('canvas');
    this.stripes = null;
    app.tracker.wantAll = true; // everybody needs a skeleton, to join and to be followed
    this.level = 1;
    this.change = 0;     // +1 or -1: which way the level last went, for the counter
    this.changedAt = 0;
    this.wait();
  },

  exit(app) { app.tracker.wantSnap = app.tracker.wantAll = false; },

  resize() {
    // Shapes were fitted to the old screen. A photo just stretches (see draw).
    if (this.phase === 'count') this.startLevel();
  },

  // ------------------------------------------------------------------ menu
  buttons() {
    return this.menuOpen ? [
      { icon: '▶️', label: 'Carry on' },
      { icon: '🐢', label: 'Easier' },
      { icon: '🐇', label: 'Harder' },
      { icon: '🔄', label: 'Start over' },
      { icon: '📁', label: this.app.photos.state === 'on' ? 'Stop saving' : 'Save photos' },
      { icon: '🙋', label: 'Who plays' },
    ] : null;
  },

  buttonActive(i) { return i === 4 && this.app.photos.state === 'on'; },

  // Browsers only open the folder window after a real click or key press, not a hand wave.
  async togglePhotos(app) {
    const { photos } = app;
    if (photos.busy) return;
    if (photos.state === 'on') { await photos.forget(); app.say('Photos are no longer saved'); }
    else if (!photos.possible) app.say('Saving photos needs Chrome or Edge on a computer');
    else if (!navigator.userActivation?.isActive) app.say('Click Save photos with the mouse, to choose a folder');
    else if (await photos.reopen()) app.say('Photos will be saved again');
    else if (navigator.userActivation.isActive && await photos.choose()) app.say(`Every photo will be saved in “${photos.dir.name}”`);
    this.menuT = 0;
    this.warned = false;
    if (app.mode === this) app.layoutTargets();
  },

  toggleMenu(app) {
    this.menuOpen = !this.menuOpen;
    this.menuT = 0;
    this.wait(); // the level starts afresh when the menu closes
    app.layoutTargets();
  },

  choose(i, app) {
    this.menuT = 0;
    if (i === 1) this.setLevel(this.level - 1);
    else if (i === 2) this.setLevel(this.level + 1);
    else if (i === 4) this.togglePhotos(app);
    else {
      if (i === 3) { this.setLevel(1); this.best = 0; }
      if (i === 5) this.roster.open();
      this.toggleMenu(app);
    }
  },

  key(k, app) {
    if (k === 'o') { this.toggleMenu(app); return true; }
    if (this.menuOpen && /^[1-6]$/.test(k)) { this.choose(+k - 1, app); return true; }
    return false;
  },

  // ---------------------------------------------------------------- phases
  wait() {
    this.phase = 'wait';
    this.t = 0;
    this.shapes = [];
    this.app.tracker.wantSnap = false;
  },

  // "Who's playing?": hold up a hand to join. Nobody has to when playing with the mouse.
  lobby(dt) {
    const { sfx, fx } = this.app, { roster } = this;
    for (const pl of roster.welcome(this.app, dt)) {
      sfx.chime();
      fx.burst(pl.head[0], pl.head[1], { count: 30, speed: 450, size: 6 });
    }
    if (!roster.players.length) return;
    const left = Math.ceil(LAST_CALL - roster.sinceJoin);
    if (left !== this.lastTick && left <= 3 && left > 0) silly.tick(sfx);
    this.lastTick = left;
    if (left <= 0) { roster.done = true; this.wait(); }
  },

  startLevel() {
    const { W, H } = this.app;
    this.d = difficulty(this.level);
    this.phase = 'count';
    this.t = 0;
    this.total = this.d.look + this.d.beat * 3;
    this.lastTick = 4;
    this.zeroAt = 0;
    this.emptyT = 0;
    this.told = false;
    this.shapes = layOut(W, H, this.d, this.measurePlayers(), this.total);
    this.touching = this.shapes.map(() => 0);
  },

  // Where everyone is and how big they look: { x, w, top }.
  measurePlayers() {
    const { H, body, tracker } = this.app;
    if (!tracker.ready) {
      const r = body.mouse.r;
      return [{ x: body.mouse.x, w: r * 2.6, blob: { y: body.mouse.y, r } }];
    }
    return this.roster.visible.map((pl) => ({ x: pl.nose[0], w: pl.data.sw * 1.7, top: pl.data.top, sw: pl.data.sw, floor: H }));
  },

  update(dt, app) {
    const { tracker, sfx, H } = app;
    // Remember each player's full size: turned sideways or crouching they look smaller.
    for (const pl of this.people.update(app, dt)) {
      const d = pl.data, fade = 1 - 0.04 * dt;
      d.sw = Math.min(H * 0.35, Math.max(pl.sw, (d.sw || 0) * fade));
      const top = pl.nose[1] - pl.sw * 0.75;
      d.top = Math.max(0, Math.min(top, (d.top ?? top) + H * 0.02 * dt));
    }
    if (this.menuOpen) {
      if (!app.photos.busy && (this.menuT += dt) > MENU_TIME) this.toggleMenu(app);
      return;
    }
    this.t += dt;
    const news = this.refreshMask();
    if (tracker.ready) {
      this.roster.follow(app);
      if (!this.roster.done && this.phase !== 'lobby') { this.wait(); this.phase = 'lobby'; }
    }

    if (this.phase === 'lobby') this.lobby(dt);
    else if (this.phase === 'wait') {
      this.awayT = this.someone() ? 0 : (this.awayT || 0) + dt;
      if (tracker.ready && this.awayT > AWAY) { this.awayT = 0; this.roster.open(); }
      else if (!this.someone()) this.t = 0;
      else if (this.t > 0.6) this.startLevel();
    } else if (this.phase === 'count') {
      if (news) this.touching = this.judge();
      this.emptyT = this.someone() ? 0 : this.emptyT + dt;
      if (this.emptyT > 2) { this.wait(); return; }
      const left = this.total - this.t;
      const n = Math.ceil(left / this.d.beat);
      if (n < this.lastTick && n > 0) { this.lastTick = n; silly.tick(sfx, n === 1); }
      if (left < 1) tracker.wantSnap = tracker.ready;
      if (left <= 0) { this.phase = 'shoot'; this.t = 0; this.zeroAt = performance.now(); }
    }
    if (this.phase === 'shoot') {
      // The first camera frame looked at after the countdown ended is the photo.
      if (!tracker.ready || (tracker.lastResult >= this.zeroAt && tracker.snap)) this.takePhoto();
      else if (this.t > PHOTO_LIMIT) { app.say('The camera blinked! Same level again'); this.wait(); }
    } else if (this.phase === 'photo') {
      if (!this.told && this.t > SUSPENSE) { this.told = true; this.tell(); }
      if (this.t > (this.caught ? CAUGHT_TIME : CLEAR_TIME)) this.startNext();
    }
  },

  // A photo shows where people were; they need to be there again for the next level.
  startNext() {
    if (this.someone()) this.startLevel(); else this.wait();
  },

  // Is a player there? The mask alone will do if there's nobody else it could be.
  someone() {
    const { tracker, body } = this.app;
    if (!tracker.ready) return body.mouse.x >= 0;
    return this.roster.anyone || (this.bodyPart > 0.02 && !this.roster.owner(tracker));
  },

  // -------------------------------------------------------------- judging
  // No player in the newest frame? The skeleton decides; without one, a mask that can only be theirs.
  nobodyThere() {
    const { tracker: t } = this.app;
    if (!t.ready) return this.bodyPart < NOBODY;
    const playing = new Set(this.roster.visible.map((pl) => pl.id));
    if (t.persons.some((p) => playing.has(p.id) && p.lastSeen > t.lastResult - 300)) return false;
    return this.bodyPart < NOBODY || !!this.roster.owner(t);
  },

  // The newest body mask, 0..255 per cell over the whole camera picture. Without
  // a camera, the mouse is a round player.
  refreshMask() {
    const { tracker: t, body } = this.app;
    if (t.ready) {
      const m = t.fineMask;
      if (!m || m === this.seenMask) return false;
      this.seenMask = m;
      this.mask = m; this.mw = t.frameW; this.mh = t.frameH;
    } else {
      if (!this.mouseMask) this.mouseMask = new Uint8Array(320 * 180);
      const m = this.mask = this.mouseMask;
      this.mw = 320; this.mh = 180;
      m.fill(0);
      const { x, y, r } = body.mouse, k = body.dw / 320;
      if (x >= 0) for (let i = 0; i < m.length; i++) {
        if (Math.hypot(body.ox + (i % 320 + 0.5) * k - x, body.oy + ((i / 320 | 0) + 0.5) * k - y) < r) m[i] = 255;
      }
    }
    let n = 0;
    for (let i = 0; i < this.mask.length; i++) if (this.mask[i] > PERSON) n++;
    this.bodyPart = n / this.mask.length;
    return true;
  },

  // The mask can miss a thin arm, or somebody far from the camera altogether, so also
  // take points along each part of the body that the body tracker is sure of: { x, y, slack }. Its points trail
  // fast movement a little; slack is how far off one could be.
  limbPoints() {
    const { tracker: t, body, H } = this.app, out = [];
    if (!t.ready) return out;
    const playing = new Set(this.roster.visible.map((pl) => pl.id));
    for (const { id, pts, lastSeen } of t.persons) {
      if (lastSeen < t.lastResult || !playing.has(id)) continue; // not seen in the newest frame, or not playing
      for (const [a, b] of LIMBS) {
        const p = pts[a], q = pts[b];
        if (p.vis < 0.6 || q.vis < 0.6) continue;
        for (let k = 0.2; k <= 1.01; k += 0.2) {
          const u = p.x + (q.x - p.x) * k, v = p.y + (q.y - p.y) * k;
          if (u < 0 || v < 0 || u > 1 || v > 1) continue;
          const [x, y] = body.toScreen(u, v);
          const speed = Math.hypot((p.vx + (q.vx - p.vx) * k) * body.dw, (p.vy + (q.vy - p.vy) * k) * body.dh);
          out.push({ x, y, slack: H * 0.012 + speed * 0.07 });
        }
      }
    }
    return out;
  },

  // How much of anybody is inside each shape. paint(cell) hears about every such cell.
  judge(paint) {
    const { body } = this.app, { mask: m, mw, mh } = this;
    const sx = mw / body.dw, sy = mh / body.dh;
    // With bystanders in view, only the players' part of the mask counts.
    const ours = this.app.tracker.ready ? this.roster.owner(this.app.tracker) : null;
    const limbs = this.limbPoints(), dot = Math.max(2, Math.round(this.app.H * 0.018 * sy));
    return this.shapes.map((s) => {
      // The mask's edge is a little soft, so a hair's breadth over the line is forgiven.
      const poly = outline(s, this.left(), -this.app.H * 0.008).map(([x, y]) => [(x - body.ox) * sx - 0.5, (y - body.oy) * sy - 0.5]);
      const ys = poly.map((p) => p[1]);
      let n = 0;
      const y1 = Math.min(mh - 2, Math.floor(Math.max(...ys)));
      for (let y = Math.max(1, Math.ceil(Math.min(...ys))); y <= y1; y++) {
        const cross = crossings(poly, y);
        for (let c = 0; c + 1 < cross.length; c += 2) {
          const x1 = Math.min(mw - 2, Math.floor(cross[c + 1]));
          for (let x = Math.max(1, Math.ceil(cross[c])); x <= x1; x++) {
            const i = y * mw + x;
            if (m[i] <= PERSON || (ours && !ours((x + 0.5) / mw, (y + 0.5) / mh))) continue;
            if (paint) paint(i);
            // Only cells with body all around count, so stray specks don't.
            if (m[i - 1] > PERSON && m[i + 1] > PERSON && m[i - mw] > PERSON && m[i + mw] > PERSON) n++;
          }
        }
      }
      if (n < MIN_CELLS) n = 0;
      for (const l of limbs) {
        if (!contains(outline(s, this.left(), -l.slack), l.x, l.y)) continue;
        n++;
        if (paint) {
          const cx = Math.round((l.x - body.ox) * sx), cy = Math.round((l.y - body.oy) * sy);
          for (let y = -dot; y <= dot; y++) for (let x = -dot; x <= dot; x++) {
            if (x * x + y * y <= dot * dot && cx + x >= 0 && cx + x < mw && cy + y >= 0 && cy + y < mh) paint((cy + y) * mw + cx + x);
          }
        }
      }
      return n;
    });
  },

  left() { return this.phase === 'count' ? Math.max(0, this.total - this.t) : 0; },

  takePhoto() {
    const { app } = this, { W, H, body, tracker, sfx } = app;
    if (sfx.allow(12)) { sfx.noiseBurst(0.05, 0.7, 4000, 0.8); sfx.noiseBurst(0.09, 0.6, 2200, 0.8, 0.09); }
    this.refreshMask();
    if (this.nobodyThere()) { app.say('No players in the photo! Everyone has to be in view'); this.wait(); return; }

    const p = this.photo, g = p.getContext('2d');
    p.width = W; p.height = H;
    if (tracker.ready) {
      g.translate(body.ox + body.dw, body.oy);
      g.scale(-1, 1);
      g.imageSmoothingQuality = 'high';
      g.drawImage(tracker.snap, 0, 0, body.dw, body.dh);
    } else {
      g.fillStyle = '#241a55'; g.fillRect(0, 0, W, H);
      this.drawMousePlayer(g);
    }
    tracker.wantSnap = false;

    // Body parts in the red, as a picture to flash on top.
    const q = this.glow;
    q.width = this.mw; q.height = this.mh;
    const qg = q.getContext('2d'), img = qg.createImageData(this.mw, this.mh);
    this.touching = this.judge((i) => img.data.set([255, 230, 0, 255], i * 4));
    this.caught = this.touching.some((h) => h);
    qg.putImageData(img, 0, 0);
    this.glowAt = [body.ox, body.oy, body.dw, body.dh];

    this.photoW = W; this.photoH = H;
    this.played = this.level;
    this.phase = 'photo';
    this.t = 0;
    this.told = false;
    this.saved = '';
  },

  tell() {
    const { sfx, fx, W, H } = this.app;
    if (this.caught) {
      this.setLevel(this.level - 1);
      silly.honk(sfx);
    } else {
      this.isBest = this.level > this.best;
      this.best = Math.max(this.best, this.level);
      this.setLevel(this.level + 1);
      if (this.played % 5 === 0) silly.fanfare(sfx); else sfx.chime();
      for (const x of [0.2, 0.5, 0.8]) fx.burst(W * x, H * 0.3, { count: 40, speed: 650, size: 7, shape: 'rect', gravity: 500 });
    }
    this.savePhoto();
  },

  // Keeps the photo as shown: shapes, whoever was in them, level and result.
  async savePhoto() {
    const { photos } = this.app;
    if (photos.state === 'off') return;
    try {
      if (photos.state !== 'on') throw new Error('the browser wants a new OK for the folder');
      const W = this.photoW, H = this.photoH, c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = W; c.height = H;
      g.drawImage(this.photo, 0, 0);
      this.shapes.forEach((s, i) => this.drawShape(g, s, this.touching[i] ? 'caught' : 'safe', true));
      if (this.caught) { g.globalAlpha = 0.75; g.drawImage(this.glow, ...this.glowAt); g.globalAlpha = 1; }
      const result = this.caught ? 'caught' : 'all clear';
      bigText(g, `Level ${this.played}: ${result}!`, W / 2, H * 0.95, H * 0.055, this.caught ? '#ff5c72' : '#3dffa2');
      const d = new Date(), two = (n) => String(n).padStart(2, '0');
      const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
      await photos.save(c, `Danger Zone ${when} level ${this.played} ${result}.jpg`);
      this.saved = '📁 Photo saved';
    } catch (e) {
      console.warn('photo not saved', e);
      this.saved = '📁 Not saved';
      if (!this.warned) this.app.say('Photo not saved: click ⚙️, then Save photos');
      this.warned = true;
    }
  },

  // --------------------------------------------------------------- drawing
  draw(ctx, app) {
    const { W, H } = app;
    if (this.phase === 'photo') { this.drawPhoto(ctx); }
    else {
      if (!app.tracker.ready && !app.tracker.cameraOn) this.drawMousePlayer(ctx);
      this.shapes.forEach((s, i) => this.drawShape(ctx, s, this.touching[i] ? 'touched' : 'live'));
      if (!this.menuOpen) {
        if (app.tracker.ready) this.drawPlayers(ctx);
        this.drawCountdown(ctx);
      }
    }
    if (this.menuOpen) {
      bigText(ctx, 'Paused', W / 2, H * 0.36, H * 0.09);
      bigText(ctx, 'Hold a hand over a button, or click it', W / 2, H * 0.48, H * 0.045);
    }
    this.drawLevel(ctx);
  },

  // A coloured arrow over everyone who's playing; in the waiting room also who isn't yet.
  drawPlayers(ctx) {
    const { H } = this.app, lobby = this.phase === 'lobby';
    for (const pl of this.people.list) {
      const [x] = pl.head, size = Math.max(H * 0.035, Math.min(H * 0.06, pl.sw * 0.3));
      const y = Math.max(H * (lobby ? 0.33 : 0.04), pl.head[1] - size * 0.6);
      if (pl.data.player) {
        ctx.fillStyle = pl.color;
        ctx.strokeStyle = 'rgba(20,10,50,0.9)';
        ctx.lineWidth = H * 0.006;
        ctx.beginPath(); ctx.moveTo(x - size * 0.5, y); ctx.lineTo(x + size * 0.5, y); ctx.lineTo(x, y + size * 0.6); ctx.closePath();
        ctx.stroke(); ctx.fill();
        if (lobby) bigText(ctx, `Player ${pl.data.player} ✓`, x, y - size * 0.7, size, pl.color);
      } else if (lobby) {
        const r = size * 0.9;
        ctx.fillStyle = 'rgba(20,14,50,0.75)';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        if (pl.data.raise > 0) {
          ctx.strokeStyle = '#3dffa2'; ctx.lineWidth = r * 0.25;
          ctx.beginPath(); ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + pl.data.raise * Math.PI * 2); ctx.stroke();
        }
        ctx.font = `${r}px ${EMOJI_FONT}`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff';
        ctx.fillText('✋', x, y + r * 0.06);
      }
    }
  },

  drawCountdown(ctx) {
    const { W, H } = this.app;
    if (this.phase === 'lobby') {
      const n = this.roster.players.length, left = Math.ceil(LAST_CALL - this.roster.sinceJoin);
      bigText(ctx, "Who's playing?", W / 2, H * 0.15, H * 0.09, '#ffd60a');
      bigText(ctx, n ? `${n} ${n === 1 ? 'player' : 'players'}  •  anyone else? Starting in ${Math.max(1, left)}` : 'Hold a hand up high to join', W / 2, H * 0.24, H * 0.05);
      return;
    }
    if (this.phase === 'wait') {
      if (!this.someone()) bigText(ctx, this.app.tracker.ready ? 'Players, step into view!' : 'Move the mouse to play!', W / 2, H * 0.2, H * 0.07);
      return;
    }
    if (this.phase !== 'count') return;
    const beats = this.left() / this.d.beat, n = Math.ceil(beats);
    if (n > 3) bigText(ctx, 'Get out of the danger zone!', W / 2, H * 0.18, H * 0.09);
    else if (n > 0) bigText(ctx, String(n), W / 2, H * 0.25, H * 0.24, n === 1 ? '#ffd60a' : '#fff', { scale: 1 + (beats - n + 1) * 0.35 });
  },

  // The level counter, always at the top. A change shows as an arrow, green for up, red for down.
  drawLevel(ctx) {
    const { W, H } = this.app;
    const since = (performance.now() - this.changedAt) / 1000, news = this.change && since < 3.5;
    const color = !news ? '#ffd60a' : this.change > 0 ? '#3dffa2' : '#ff5c72';
    const pop = news ? 1 + 0.6 * Math.max(0, 1 - since / 0.5) : 1;
    ctx.save();
    ctx.translate(W / 2, H * 0.05);
    ctx.scale(pop, pop);
    ctx.font = `800 ${H * 0.055}px "Baloo 2", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = `${news ? (this.change > 0 ? '▲ ' : '▼ ') : ''}LEVEL ${this.level}`;
    const w = ctx.measureText(text).width + H * 0.06;
    ctx.beginPath(); ctx.roundRect(-w / 2, -H * 0.038, w, H * 0.076, H * 0.038);
    ctx.fillStyle = 'rgba(20,14,50,0.85)'; ctx.fill();
    ctx.lineWidth = H * 0.005; ctx.strokeStyle = color; ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(text, 0, H * 0.004);
    ctx.restore();
  },

  setLevel(level) {
    level = Math.max(1, Math.min(TOP_LEVEL, level));
    this.change = Math.sign(level - this.level);
    this.changedAt = performance.now();
    this.level = level;
  },

  drawPhoto(ctx) {
    const { W, H } = this.app, t = this.t;
    // Snaps from full screen to a framed photo.
    const k = 1 - (1 - Math.min(1, t / 0.45)) ** 3;
    const size = 1 - 0.24 * k, border = H * 0.014 * k;
    ctx.save();
    ctx.translate(W / 2, H * (0.5 - 0.025 * k));
    ctx.rotate(-0.012 * k);
    ctx.scale(size, size);
    ctx.fillStyle = '#fff';
    ctx.fillRect(-W / 2 - border, -H / 2 - border, W + border * 2, H + border * 2);
    ctx.beginPath(); ctx.rect(-W / 2, -H / 2, W, H); ctx.clip();
    ctx.scale(W / this.photoW, H / this.photoH);
    ctx.translate(-this.photoW / 2, -this.photoH / 2);
    ctx.drawImage(this.photo, 0, 0);
    this.shapes.forEach((s, i) => this.drawShape(ctx, s, !this.told ? 'live' : this.touching[i] ? 'caught' : 'safe'));
    if (this.told && this.caught) {
      ctx.globalAlpha = 0.6 + 0.35 * Math.sin(t * 9);
      ctx.drawImage(this.glow, ...this.glowAt);
    }
    ctx.restore();

    if (t < 0.35) { ctx.fillStyle = `rgba(255,255,255,${1 - t / 0.35})`; ctx.fillRect(0, 0, W, H); }
    if (!this.told) { bigText(ctx, 'Did everyone make it?', W / 2, H * 0.93, H * 0.07); return; }
    if (this.saved) bigText(ctx, this.saved, W * 0.89, H * 0.965, H * 0.032);
    const pop = 1 + Math.max(0, 0.25 - (t - SUSPENSE)) * 2;
    if (this.caught) {
      bigText(ctx, 'CAUGHT IN THE DANGER ZONE!', W / 2, H * 0.9, H * 0.09, '#ff5c72', { scale: pop });
      bigText(ctx, this.played > 1 ? `Down to level ${this.level}` : 'Level 1 again, you can do it!', W / 2, H * 0.968, H * 0.042);
    } else {
      bigText(ctx, 'ALL CLEAR!', W / 2, H * 0.9, H * 0.09, '#3dffa2', { scale: pop });
      bigText(ctx, `Up to level ${this.level}${this.isBest && this.played > 1 ? '  •  your best yet!' : ''}`, W / 2, H * 0.968, H * 0.042);
    }
  },

  drawMousePlayer(ctx) {
    const { x, y, r } = this.app.body.mouse;
    if (x < 0) return;
    ctx.fillStyle = '#9be7ff';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  },

  // Red with warning stripes, see-through enough to spot your own arm behind it.
  drawShape(ctx, s, look, still = false) {
    const { H } = this.app;
    if (!this.stripes) this.stripes = ctx.createPattern(stripeTile(Math.round(H * 0.06)), 'repeat');
    const pts = outline(s, this.left());
    const on = still || Math.sin(performance.now() / 70) > 0; // blinks, except in a saved photo
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const [x, y] of pts) ctx.lineTo(x, y);
    ctx.closePath();
    const appear = this.phase === 'count' ? Math.min(1, this.t / 0.3) : 1;
    ctx.globalAlpha = appear * (look === 'safe' ? 0.28 : look === 'caught' ? 0.4 : 0.5);
    ctx.fillStyle = RED; ctx.fill();
    ctx.globalAlpha *= 0.55;
    ctx.fillStyle = this.stripes; ctx.fill();
    ctx.globalAlpha = appear * (look === 'safe' ? 0.6 : 1);
    ctx.lineWidth = H * 0.014;
    ctx.strokeStyle = look === 'touched' || look === 'caught' ? (on ? '#ffe600' : RED) : '#fff';
    ctx.stroke();
    ctx.lineWidth = H * 0.007;
    ctx.strokeStyle = RED;
    ctx.stroke();
    ctx.restore();
  },
};

// ---------------------------------------------------------------------- shapes
// A shape: unit outline (area 1) around (0,0), its place, size and rotation when the
// countdown ends, and how it moves before that.

const ngon = (n, turn = 0) => Array.from({ length: n }, (_, i) => [Math.cos(turn + i / n * Math.PI * 2), Math.sin(turn + i / n * Math.PI * 2)]);
const box = (w) => [[-w, -1], [w, -1], [w, 1], [-w, 1]];
const star = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.55 : 1, a = (i / 10 - 0.25) * Math.PI * 2; return [r * Math.cos(a), r * Math.sin(a)]; });
const KINDS = [
  { from: 1, make: () => box(rand(0.7, 1.5)) },
  { from: 2, make: () => ngon(28) },
  { from: 3, make: () => ngon(3, -Math.PI / 2) },
  { from: 3, make: () => box(pick([0.3, 3.4])) }, // tall and wide bars
  { from: 4, make: () => ngon(6) },
  { from: 5, make: () => star },
];

function unitArea(pts) {
  let a = 0;
  pts.forEach(([x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; a += x * v - u * y; });
  const k = 1 / Math.sqrt(Math.abs(a) / 2);
  return pts.map(([x, y]) => [x * k, y * k]);
}

// The outline in screen pixels, `left` seconds before the end. Every movement dies
// down to nothing at zero, so shapes end exactly where layOut checked them.
export function outline(s, left = 0, grow = 0) {
  const calm = Math.min(1, left / 1.5), wave = Math.sin(left * s.speed) * calm;
  const size = Math.max(0, s.size * (1 + s.pulse * wave) + grow * 2);
  const a = s.rot + s.spin * wave, c = Math.cos(a) * size, n = Math.sin(a) * size;
  const x0 = s.x + s.dx * wave, y0 = s.y + s.dy * wave;
  return s.pts.map(([x, y]) => [x0 + x * c - y * n, y0 + x * n + y * c]);
}

// Where a closed outline crosses the horizontal line at y, left to right.
function crossings(poly, y) {
  const xs = [];
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % poly.length];
    if ((y0 <= y) !== (y1 <= y)) xs.push(x0 + (y - y0) / (y1 - y0) * (x1 - x0));
  }
  return xs.sort((a, b) => a - b);
}

function contains(poly, x, y) {
  return crossings(poly, y).filter((c) => c < x).length % 2 === 1;
}

// Does an outline reach into a rectangle {x0,y0,x1,y1}?
export function overlaps(poly, r) {
  const step = (r.y1 - r.y0) / 40;
  for (let y = r.y0; y <= r.y1; y += step) {
    const xs = crossings(poly, y);
    for (let c = 0; c + 1 < xs.length; c += 2) if (xs[c + 1] > r.x0 && xs[c] < r.x1) return true;
  }
  // Something thinner than the steps between the lines.
  return poly.some(([x, y]) => x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1);
}

// One safe spot per player: within reach, side by side, and not where they already are.
export function safeSpots(W, H, d, players, time) {
  // Close to the camera a roomy spot would push all the red to one side, so it gets
  // snugger there, but never narrower than the player.
  const wide = (p) => (p.blob ? p.w * d.room : Math.min(p.w * d.room, Math.max(p.sw * 1.45, W * 0.3)));
  const total = players.reduce((s, p) => s + wide(p), 0);
  // A crowd has to huddle up, some behind others, or there'd be no room for red.
  const squeeze = Math.min(1, W * (players.length > 1 ? 0.55 : 0.75) / total);
  const order = [...players].sort((a, b) => a.x - b.x);
  let best = null, bestCost = Infinity;
  for (let k = 0; k < 30; k++) {
    // Three or more gather in two bunches, which leaves gaps worth filling.
    const places = [Math.random(), Math.random()];
    const cuts = order.map(() => (order.length > 2 ? pick(places) : Math.random())).sort((a, b) => a - b);
    const free = W - total * squeeze;
    let used = 0, cost = Math.random();
    const spots = order.map((p, i) => {
      const w = wide(p) * squeeze, x = cuts[i] * free + used + w / 2;
      used += w;
      const move = Math.abs(x - p.x);
      const reach = p.w * 1.6 * Math.max(1, time - 1.5); // a brisk sideways walk
      cost += Math.max(0, move - reach) / p.w * 5 + Math.max(0, 1 - move / (w * 0.5));
      // any real step will do: always going furthest would empty the same side every time
      return { p, x, w };
    });
    if (cost < bestCost) { best = spots; bestCost = cost; }
  }
  return best.flatMap(({ p, x, w }) => {
    if (p.blob) {
      const y = rand(w / 2 + H * 0.2, H - w / 2);
      return [{ x0: x - w / 2, x1: x + w / 2, y0: y - w / 2, y1: y + w / 2 }];
    }
    // Ducking is wider than standing, and only fair if the head stays well in view.
    const ducked = p.top + p.sw * 1.3;
    const duck = Math.random() < d.duck && ducked < H * 0.5;
    const half = w / 2 * (duck ? 1.2 : 1);
    // A narrow part for the head on a wide one for the body: red fits beside the head.
    const y0 = Math.max(0, duck ? ducked : p.top - p.sw * 0.15), neck = y0 + p.sw * 1.1;
    const head = Math.min(half, p.sw * 0.5 * Math.max(1, d.room));
    return [{ x0: x - head, x1: x + head, y0, y1: neck }, { x0: x - half, x1: x + half, y0: neck, y1: p.floor }];
  });
}

export function layOut(W, H, d, players, time) {
  const spots = players.length ? safeSpots(W, H, d, players, time) : [];
  const corner = Math.max(70, H * 0.13);
  const keepOut = [...spots, { x0: 0, y0: 0, x1: corner * 2, y1: corner }, { x0: W - corner, y0: 0, x1: W, y1: corner }];
  // Some shapes land on people, so standing still is rarely an option.
  const aims = players.map((p) => [p.x, p.blob ? p.blob.y : rand(p.top + p.sw, H * 0.85)]).sort(() => Math.random() - 0.5);
  const kinds = KINDS.filter((k) => d.level >= k.from);
  const shapes = [];
  // Every shape goes to the part of the screen with the least red so far (left, middle
  // or right, starting anywhere), so the whole screen is in play.
  const red = [0, 1, 2].map(() => Math.random() * 0.01);
  for (let i = 0; i < d.count; i++) {
    const size0 = Math.sqrt(d.cover * W * H / d.count * rand(0.7, 1.4));
    const aim = i < Math.floor(d.count / 3) ? aims[i] : null;
    const part = red.indexOf(Math.min(...red));
    const pts = unitArea(pick(kinds).make());
    for (let k = 0; k < 120; k++) {
      const size = Math.max(H * 0.11, size0 * 0.985 ** k);
      const near = aim && k < 25;
      const s = {
        pts, size,
        x: near ? aim[0] + rand(-1, 1) * size * 0.6 : k < 80 ? (part + rand(0.05, 0.95)) / 3 * W : rand(0.02, 0.98) * W,
        y: near ? aim[1] + rand(-1, 1) * size * 0.6 : rand(0.08, 0.95) * H,
        rot: d.spin ? rand(-0.5, 0.5) : 0,
        speed: rand(1.6, 2.6) * pick([-1, 1]),
        pulse: d.pulse * Math.random(), spin: d.spin * rand(-1, 1),
        dx: d.drift * H * rand(-1, 1), dy: d.drift * H * rand(-1, 1),
      };
      if (shapes.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < (o.size + s.size) * 0.55)) continue;
      const poly = outline(s);
      if (keepOut.some((r) => overlaps(poly, r))) continue;
      shapes.push(s);
      red[Math.max(0, Math.min(2, Math.floor(s.x / W * 3)))] += size * size;
      break;
    }
  }
  shapes.spots = spots; // for the tests
  return shapes;
}

function stripeTile(px) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  g.strokeStyle = '#5a0010';
  g.lineWidth = px * 0.36;
  for (const o of [-px, 0, px]) { g.beginPath(); g.moveTo(o - px * 0.2, px * 1.2); g.lineTo(o + px * 1.2, -px * 0.2); g.stroke(); }
  return c;
}
