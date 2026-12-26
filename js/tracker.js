// Camera + body tracking, as the rest of the app sees it.
//
// Tracker looks after the camera (and gets it back if it's unplugged, asleep or
// busy) and hands frames to the tracking engine (js/track/engine.js). The engine
// runs in a background worker, so a slow tracking frame never makes the picture
// stutter. If the engine crashes or hangs it is restarted; if the worker can't be
// used at all, the same engine runs on the page instead.
//
// Everything is stored in *mirrored* space, so it lines up with the mirrored
// video the players see.

import { Picture } from './picture.js';

const KEY_POINTS = [0, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28]; // nose, shoulders, elbows, wrists, hands, hips, knees, ankles
const LIMB_POINTS = new Set([13, 14, 15, 16, 19, 20, 25, 26, 27, 28]); // parts that swing and hit things
const QS = new URLSearchParams(location.search);
const MAX_LEAD = 0.1;    // seconds we predict ahead to hide tracking lag

// Full HD where the camera has it; a lesser camera gives its nearest size.
const CAMERA = {
  video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, facingMode: 'user' },
  audio: false,
};
const CAMERA_STALL = 4;      // seconds without a new camera picture before reopening it
const LOAD_LIMIT = 60;       // seconds the engine may take to load
const FIRST_LIMIT = 20;      // ...and to answer its first frame
const ANSWER_LIMIT = 4;      // ...and any later frame
const HEALTHY_AFTER = 60;    // seconds of good tracking after which old crashes are forgiven

export class Tracker {
  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.ready = false;      // models + camera have been running
    this.cameraOn = false;   // there is a live picture to draw
    this.status = 'idle';
    this.error = null;

    // Latest results. A new result brings new arrays, so "mask !== the one I saw" means news.
    this.gw = 160; this.gh = 90;
    this.clearResults();
    this.wantFaces = false;  // set by face filters, see engine.js
    this.wantMesh = false;
    this.wantAll = false;    // set by games that must know everybody in view (slower with several people)
    this.wantSnap = false;   // keep the exact picture each result was measured on
    this.snap = null;        // the (cleaned-up, unmirrored) picture the latest results were measured on
    this.nextSnap = null;    // ...and the one being measured now
    this.picture = new Picture(this.video);
    this.meshReady = false;

    this.frameId = 0;        // changes when the camera delivers a new picture
    this.trackedFrame = -1;
    this.lastResult = 0;
    this.trackFps = 0;
    this.poseMs = 0;
    this.trackCost = 0;
    this.numPoses = 0;
    this.group = QS.has('group');
    this.nextId = 1;

    this.engine = null;      // {kind:'worker'|'page', ...}
    this.engineReady = false;
    this.crashes = 0;
    this.restarts = 0;       // total, for the debug line
    this.busy = false;       // a frame is being tracked
    this.waited = 0;         // seconds waiting for the engine's answer
    this.healthy = 0;
    this.wanted = false;     // the player asked for the camera
    this.opening = false;
    this.retryIn = 0;
    this.retryGap = 1;
    this.stalled = 0;
    this.lastUpdate = 0;
    this.onStatus = () => {};
  }

  clearResults() {
    const n = this.gw * this.gh;
    this.mask = new Float32Array(n);
    this.motion = new Float32Array(n);
    this.fineMask = null;    // the mask at frameW x frameH, 0..255, for cut-outs
    this.framePx = null;     // small mirrored copy of the camera frame (RGBA, frameW x frameH)
    this.frameW = 0; this.frameH = 0;
    this.persons = [];       // [{id, pts:[{x,y,vx,vy,vis}] (normalized mirrored), lastSeen}]
    this.claps = [];         // clap events since last read: {u, v}
    this.faces = [];
    this.meshes = [];
    this.spots = [];         // the person finder's boxes, for the debug view: {x, y, w, h, score, person}
  }

  setStatus(s) {
    if (s === this.status) return;
    this.status = s;
    this.onStatus(s);
  }

  // Load the models before Start is pressed, so play begins right after it.
  preload() { if (!this.engine) this.startEngine(); }

  async start(onStatus = () => {}) {
    this.onStatus = onStatus;
    this.wanted = true;
    this.preload();
    if (navigator.mediaDevices && !this.watching) {
      this.watching = true;
      // A camera was plugged in or came back: try straight away.
      navigator.mediaDevices.addEventListener?.('devicechange', () => { if (this.wanted && !this.cameraOn) this.retryIn = Math.min(this.retryIn, 0.5); });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden || !this.wanted) return;
        if (this.cameraOn) this.video.play().catch(() => {});
        else this.retryIn = 0;
      });
      // Permission given later in the browser's address bar: carry on without a reload.
      try {
        const p = await navigator.permissions.query({ name: 'camera' });
        p.addEventListener('change', () => { if (p.state === 'granted' && !this.cameraOn) this.retryIn = 0; });
      } catch (_) { /* not every browser can tell */ }
    }
    this.setStatus('Asking for the camera…');
    await this.openCamera();
  }

  // ---------------------------------------------------------------- camera
  async openCamera() {
    if (this.opening) return;
    this.opening = true;
    this.stopStream();
    try {
      if (!navigator.mediaDevices) throw new DOMException('no camera support', 'NotFoundError');
      const stream = await navigator.mediaDevices.getUserMedia(CAMERA);
      this.stream = stream;
      this.video.srcObject = stream;
      const track = stream.getVideoTracks()[0];
      track.addEventListener('ended', () => { if (this.stream === stream) this.cameraLost('Camera stopped, trying to get it back…'); });
      await this.video.play();
      this.cameraOn = true;
      this.error = null;
      this.stalled = 0;
      this.retryGap = 1;
      this.opens = (this.opens || 0) + 1;
      this.setStatus(this.engineReady ? 'ready' : 'Waking up the magic…');
      if (this.engineReady) this.ready = true;
    } catch (err) {
      console.warn('camera', err);
      this.error = err;
      this.cameraLost({
        NotAllowedError: 'Camera was blocked: allow it with the camera icon in the address bar',
        NotFoundError: 'No camera found: plug one in',
        NotReadableError: 'Another app is using the camera: close it to play here',
      }[err && err.name] || 'Camera not available, trying again…');
      // Asking again by ourselves can't undo a "no", so wait for the permission to change.
      if (err && err.name === 'NotAllowedError') this.retryIn = Infinity;
    }
    this.opening = false;
  }

  stopStream() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
  }

  cameraLost(status) {
    this.cameraOn = false;
    this.stopStream();
    this.clearResults();      // no ghosts of people left to bump into
    this.retryIn = this.retryGap;
    this.retryGap = Math.min(10, this.retryGap * 2);
    this.setStatus(status);
  }

  // ---------------------------------------------------------------- engine
  // First the worker; after two crashes the worker without the graphics chip;
  // after three, on the page itself.
  startEngine() {
    this.engineReady = false;
    this.busy = false;
    this.waited = 0;
    this.healthy = 0;
    this.answered = false;
    const people = Math.max(1, Math.min(10, +QS.get('people') || 8));
    const opts = { group: this.group, people, pose: QS.get('pose'), cpu: QS.has('cpu') || this.crashes === 2, nospot: QS.has('nospot'), firstId: this.nextId };
    const onPage = this.crashes >= 3 || QS.has('noworker') || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined';
    if (onPage) this.startOnPage(opts); else this.startWorker(opts);
  }

  startWorker(opts) {
    let worker;
    try { worker = new Worker(new URL('./track/worker.js', import.meta.url)); } catch (e) { this.crashes = 3; this.startOnPage(opts); return; }
    const engine = {
      kind: 'worker',
      track: async (now) => {
        const [frame] = await Promise.all([createImageBitmap(this.video), this.takeSnap()]);
        if (this.engine !== engine) { frame.close(); return; }
        worker.postMessage({ type: 'frame', frame, now, wants: { faces: this.wantFaces, mesh: this.wantMesh, all: this.wantAll } }, [frame]);
      },
      group: (on) => worker.postMessage({ type: 'group', on }),
      close: () => worker.terminate(),
    };
    this.engine = engine;
    worker.onmessage = ({ data }) => {
      if (this.engine !== engine) return;
      if (data.type === 'loaded') this.engineLoaded();
      else if (data.type === 'result') this.takeResult(data.r);
      else if (data.type === 'broken') this.engineBroken(data.reason);
    };
    worker.onerror = (e) => { if (this.engine === engine) this.engineBroken(e.message || 'worker failed'); };
    worker.postMessage({ type: 'load', opts });
  }

  async startOnPage(opts) {
    const engine = { kind: 'page', track: async () => {}, group: () => {}, close: () => {} };
    this.engine = engine;
    try {
      const { TrackEngine } = await import('./track/engine.js');
      const e = new TrackEngine(opts, (reason) => { if (this.engine === engine) this.engineBroken(reason); });
      engine.close = () => e.close();
      engine.group = (on) => e.setGroupMode(on);
      engine.track = async (now) => {
        e.wantFaces = this.wantFaces; e.wantMesh = this.wantMesh; e.wantAll = this.wantAll;
        await this.takeSnap();
        if (this.engine !== engine) return;
        const r = await e.process(this.video, now);
        if (this.engine === engine) this.takeResult(r);
      };
      await e.load();
      if (this.engine === engine) this.engineLoaded();
    } catch (err) {
      if (this.engine === engine) this.engineBroken((err && err.message) || err);
    }
  }

  engineLoaded() {
    this.engineReady = true;
    this.waited = 0;
    if (!this.cameraOn) return;
    this.ready = true;
    this.setStatus('ready');
  }

  // Tracking crashed or hung: start a fresh engine, a safer kind each time.
  engineBroken(reason) {
    console.warn('tracking restarts:', reason);
    this.engine.close();
    this.engine = null;
    this.engineReady = false;
    this.busy = false;
    this.clearResults();
    this.lastBreak = String(reason);
    this.crashes++;
    this.restarts++;
    if (this.crashes > 5) { // give up on tracking; the mouse still works
      this.error = new Error(this.lastBreak);
      this.setStatus('Body tracking stopped working: reload the page to try again');
      return;
    }
    if (this.wanted && this.cameraOn) this.setStatus('Restarting body tracking…');
    this.startEngine();
  }

  // Face swap and Magic places cut people out of the very picture they were measured
  // on, so nothing lags behind. Keep a copy of it until the answer comes back.
  async takeSnap() {
    if (!this.wantSnap) return;
    const snap = await createImageBitmap(this.picture.source());
    if (this.nextSnap) this.nextSnap.close();
    this.nextSnap = snap;
  }

  takeResult(r) {
    this.busy = false;
    this.waited = 0;
    this.answered = true;
    if (!this.cameraOn) return; // a late answer after the camera went
    this.gw = r.gw; this.gh = r.gh;
    this.mask = r.mask; this.motion = r.motion;
    this.fineMask = r.fineMask; this.framePx = r.framePx;
    this.frameW = r.frameW; this.frameH = r.frameH;
    this.persons = r.persons.map(unpackPerson);
    this.claps.push(...r.claps);
    this.faces = r.faces;
    this.meshes = r.meshes;
    this.spots = r.spots;
    if (this.nextSnap) {
      if (this.snap) this.snap.close();
      this.snap = this.nextSnap;
      this.nextSnap = null;
    }
    this.picture.measure(r.framePx, r.now, r.mask, r.gw);
    this.nextId = r.nextId;
    Object.assign(this, { poseModel: r.info.poseModel, grid: r.info.grid, numPoses: r.info.numPoses, poseMs: r.info.poseMs, delegate: r.info.delegate, meshReady: r.info.meshReady, trackCost: r.info.cost, spotMs: r.info.spotMs, closeUps: r.info.closeUps });
    if (this.lastResult) this.trackFps = this.trackFps * 0.9 + (1000 / Math.max(1, r.now - this.lastResult)) * 0.1;
    this.lastResult = r.now;
  }

  // Switch between normal play (one fast view) and big group mode (tiles, up to 8 people).
  setGroupMode(on) {
    this.group = on;
    if (this.engine && this.engineReady) this.engine.group(on);
  }

  // Call once per animation frame: looks after the camera and sends new frames for tracking.
  update(now) {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastUpdate) / 1000)); // a hidden tab doesn't count
    this.lastUpdate = now;
    if (!this.wanted) return;

    if (!this.cameraOn) {
      if (!this.opening && (this.retryIn -= dt) <= 0) this.openCamera();
    } else {
      // Count real pictures: the video's own clock keeps running even when none arrive.
      const q = this.video.getVideoPlaybackQuality && this.video.getVideoPlaybackQuality();
      const id = this.opens * 1e9 + (q ? q.totalVideoFrames : this.video.currentTime);
      this.stalled = id === this.frameId ? this.stalled + dt : 0;
      this.frameId = this.picture.frameId = id;
      if (this.stalled > CAMERA_STALL) { this.stalled = 0; this.cameraLost('Camera stopped, trying to get it back…'); return; }
    }
    if (!this.engine) return;

    if (!this.engineReady || this.busy) {
      this.waited += dt;
      const limit = !this.engineReady ? LOAD_LIMIT : this.answered ? ANSWER_LIMIT : FIRST_LIMIT;
      if (this.waited > limit) this.engineBroken('no answer for ' + limit + ' s');
      return;
    }
    if (!this.cameraOn) return;
    if ((this.healthy += dt) > HEALTHY_AFTER) this.crashes = 0;

    const v = this.video;
    if (v.readyState < 2 || !v.videoWidth || this.frameId === this.trackedFrame) return;
    // On the page itself, leave a little time between runs so drawing stays smooth.
    if (this.engine.kind === 'page' && now - this.lastResult < this.trackCost * 1.4) return;
    this.trackedFrame = this.frameId;
    this.busy = true;
    this.waited = 0;
    const engine = this.engine;
    engine.track(now).catch((e) => {
      // The camera can vanish between the check and the copy; just try the next frame.
      if (this.engine === engine) { this.busy = false; console.warn('frame skipped', e); }
    });
  }

  takeClaps() {
    const c = this.claps;
    this.claps = [];
    return c;
  }
}

function unpackPerson({ id, lastSeen, d }) {
  const pts = [];
  for (let i = 0; i < d.length; i += 5) pts.push({ x: d[i], y: d[i + 1], vx: d[i + 2], vy: d[i + 3], vis: d[i + 4] });
  return { id, lastSeen, pts };
}

// ---------------------------------------------------------------------------
// Body: the tracker's data mapped to screen pixels, plus a mouse "body" for
// playing without a camera. This is what game modes talk to.

export class Body {
  constructor(tracker) {
    this.t = tracker;
    this.W = 1; this.H = 1;
    this.ox = 0; this.oy = 0; this.dw = 1; this.dh = 1;
    this.mouse = { x: -1, y: -1, vx: 0, vy: 0, active: false, lastMove: 0, r: 60 };
    this.hands = [];          // [{x, y, vx, vy, speed, id}]
    this.points = [];         // key landmarks in px with velocity
    this.engulfDt = 1 / 30;
    this.peopleCount = 0;
  }

  layout(W, H) {
    this.W = W; this.H = H;
    const v = this.t.video;
    const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
    const s = Math.max(W / vw, H / vh);
    this.dw = vw * s; this.dh = vh * s;
    this.ox = (W - this.dw) / 2; this.oy = (H - this.dh) / 2;
    this.mouse.r = Math.max(40, H * 0.07);
  }

  // normalized mirrored camera coords -> screen px
  toScreen(u, v) { return [this.ox + u * this.dw, this.oy + v * this.dh]; }

  // Call once per frame after tracker.update
  refresh(now) {
    const t = this.t;
    this.hands.length = 0;
    this.points.length = 0;
    const sx = this.dw, sy = this.dh;
    let people = 0;
    for (const p of t.persons) {
      if (now - p.lastSeen > 700) continue;
      people++;
      // Tracking runs slower than the screen and the video keeps moving in between,
      // so push each point forward along its velocity for the time since it was measured.
      const lead = Math.min(MAX_LEAD, Math.max(0, (now - p.lastSeen) / 1000));
      const at = (pt) => [pt.x + pt.vx * lead, pt.y + pt.vy * lead];
      for (const i of KEY_POINTS) {
        const pt = p.pts[i];
        if (pt.vis < 0.3) continue;
        const [x, y] = this.toScreen(...at(pt));
        this.points.push({ x, y, vx: pt.vx * sx, vy: pt.vy * sy, limb: LIMB_POINTS.has(i) });
      }
      for (const [w, pinky, index] of [[15, 17, 19], [16, 18, 20]]) {
        const a = p.pts[w], b = p.pts[pinky], c = p.pts[index];
        if (a.vis < 0.4) continue;
        // Hand centre: middle of the knuckles (pinky + index), which is steadier than either alone.
        const [ax, ay] = at(a);
        let u = ax, v = ay;
        if (b.vis > 0.2 && c.vis > 0.2) {
          const [bx, by] = at(b), [cx, cy] = at(c);
          u = (bx + cx) / 2; v = (by + cy) / 2;
          // Ignore a knuckle estimate that has wandered off from the wrist.
          const fore = Math.hypot(a.x - p.pts[w - 2].x, a.y - p.pts[w - 2].y) || 0.1;
          if (Math.hypot(u - ax, v - ay) > fore * 0.8) { u = ax; v = ay; }
        }
        const [x, y] = this.toScreen(u, v);
        const vx = a.vx * sx, vy = a.vy * sy;
        this.hands.push({ x, y, vx, vy, speed: Math.hypot(vx, vy), id: p.id * 10 + w });
      }
    }
    this.peopleCount = people;
    const m = this.mouse;
    m.active = m.x >= 0 && now - m.lastMove < 4000;
    if (m.active) {
      this.points.push({ x: m.x, y: m.y, vx: m.vx, vy: m.vy, limb: true });
      this.hands.push({ x: m.x, y: m.y, vx: m.vx, vy: m.vy, speed: Math.hypot(m.vx, m.vy), id: -1, mouse: true });
    }
    m.vx *= 0.8; m.vy *= 0.8;
  }

  // Person-ness at a screen point, 0..1 (bilinear). Includes the mouse blob.
  sample(x, y) {
    let val = 0;
    const t = this.t;
    if (t.ready) {
      const gx = ((x - this.ox) / this.dw) * t.gw - 0.5;
      const gy = ((y - this.oy) / this.dh) * t.gh - 0.5;
      if (gx >= 0 && gy >= 0 && gx < t.gw - 1 && gy < t.gh - 1) {
        const ix = gx | 0, iy = gy | 0, fx = gx - ix, fy = gy - iy;
        const i = iy * t.gw + ix, m = t.mask;
        val = (m[i] * (1 - fx) + m[i + 1] * fx) * (1 - fy) + (m[i + t.gw] * (1 - fx) + m[i + t.gw + 1] * fx) * fy;
      }
    }
    const mo = this.mouse;
    if (mo.active) {
      const d = Math.hypot(x - mo.x, y - mo.y);
      if (d < mo.r) val = Math.max(val, Math.min(1, (mo.r - d) / (mo.r * 0.3)));
    }
    return val;
  }

  inside(x, y) { return this.sample(x, y) > 0.5; }

  // How much the body changed around a point recently (0..1).
  motionAt(x, y) {
    const t = this.t;
    let val = 0;
    if (t.ready) {
      const gx = Math.floor(((x - this.ox) / this.dw) * t.gw);
      const gy = Math.floor(((y - this.oy) / this.dh) * t.gh);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = gx + dx, Y = gy + dy;
        if (X >= 0 && Y >= 0 && X < t.gw && Y < t.gh) val = Math.max(val, t.motion[Y * t.gw + X]);
      }
    }
    const mo = this.mouse;
    if (mo.active && Math.hypot(x - mo.x, y - mo.y) < mo.r * 1.5) val = Math.max(val, Math.min(1, Math.hypot(mo.vx, mo.vy) / 1500));
    return val;
  }

  // Velocity of the body near a point, from nearby tracked points (px/s).
  velocityAt(x, y, radius = this.H * 0.18, limbsOnly = false) {
    let sx = 0, sy = 0, sw = 0;
    for (const p of this.points) {
      if (limbsOnly && !p.limb) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d > radius) continue;
      const w = 1 - d / radius;
      sx += p.vx * w; sy += p.vy * w; sw += w;
    }
    return sw > 0 ? [sx / sw, sy / sw] : [0, 0];
  }

  // Find the shortest way out of the body from (x,y). Returns [nx, ny, dist] or null.
  escape(x, y, maxDist = this.H * 0.3) {
    const step = Math.max(3, this.H / 150);
    let best = null;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const nx = Math.cos(a), ny = Math.sin(a);
      for (let d = step; d <= maxDist; d += step) {
        if (best && d >= best[2]) break;
        if (!this.inside(x + nx * d, y + ny * d)) { best = [nx, ny, d]; break; }
      }
    }
    return best;
  }

  // Bounce a round object off the body. obj: {x,y,vx,vy}. Returns hit info or null.
  // bounce: restitution. Hit strength follows how fast the body was moving.
  collide(obj, r = 0, bounce = 0.6) {
    // Probe the centre and points around the rim.
    let ix = 0, iy = 0, n = 0;
    const probes = r > 4 ? 8 : 0;
    if (this.inside(obj.x, obj.y)) { n++; }
    for (let k = 0; k < probes; k++) {
      const a = (k / probes) * Math.PI * 2;
      const px = obj.x + Math.cos(a) * r, py = obj.y + Math.sin(a) * r;
      if (this.inside(px, py)) { ix += Math.cos(a); iy += Math.sin(a); n++; }
    }
    if (!n) return null;

    let nx, ny, depth;
    const esc = this.escape(obj.x, obj.y);
    if (esc && (!probes || this.inside(obj.x, obj.y))) {
      [nx, ny, depth] = esc;
      depth += r;
    } else if (probes && (ix || iy)) {
      const l = Math.hypot(ix, iy);
      nx = -ix / l; ny = -iy / l;
      depth = r * 0.5;
      // nudge out until rim is clear
      for (let s = 0; s < 12; s++) {
        let any = false;
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          if (this.inside(obj.x + nx * depth + Math.cos(a) * r, obj.y + ny * depth + Math.sin(a) * r)) { any = true; break; }
        }
        if (!any) break;
        depth += r * 0.25;
      }
    } else {
      nx = 0; ny = -1; depth = r + 4;
    }
    obj.x += nx * depth;
    obj.y += ny * depth;

    // Body velocity: tracked limbs nearby, plus how far the edge moved into us this frame.
    let [bvx, bvy] = this.velocityAt(obj.x, obj.y);
    const pushSpeed = Math.min(1600, (depth / this.engulfDt) * 0.5);
    const bn = bvx * nx + bvy * ny;
    if (bn < pushSpeed) { bvx += nx * (pushSpeed - bn) * 0.5; bvy += ny * (pushSpeed - bn) * 0.5; }

    const rvx = obj.vx - bvx, rvy = obj.vy - bvy;
    const vn = rvx * nx + rvy * ny;
    let impact = 0;
    if (vn < 0) {
      obj.vx -= (1 + bounce) * vn * nx;
      obj.vy -= (1 + bounce) * vn * ny;
      impact = -vn;
    }
    // Moving limbs carry objects with them.
    const bnn = bvx * nx + bvy * ny;
    if (obj.vx * nx + obj.vy * ny < bnn) {
      obj.vx += nx * (bnn - (obj.vx * nx + obj.vy * ny));
      obj.vy += ny * (bnn - (obj.vx * nx + obj.vy * ny));
    }
    impact = Math.max(impact, Math.hypot(bvx, bvy));
    return { nx, ny, impact };
  }
}
