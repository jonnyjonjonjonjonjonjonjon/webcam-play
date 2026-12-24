// Camera + body tracking.
//
// Two MediaPipe models run on every new camera frame:
//  - Selfie segmenter: a person/not-person mask for everyone in view. This is the
//    "body as collider": particles and balloons bounce off it.
//  - Pose landmarker: skeleton points for up to 8 people. Used for hands (menu
//    hovering, swats), body velocity (hit strength) and clap detection.
//
// Everything is stored in *mirrored* space, so it lines up with the mirrored
// video the players see.

import { FilesetResolver, ImageSegmenter, PoseLandmarker, FaceDetector, FaceLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';
import { Picture } from './picture.js';

const GRID_W = 160; // collision grid resolution (height follows camera aspect)
const KEY_POINTS = [0, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28]; // nose, shoulders, elbows, wrists, hands, hips, knees, ankles
const LIMB_POINTS = new Set([13, 14, 15, 16, 19, 20, 25, 26, 27, 28]); // parts that swing and hit things
const POSE_MODELS = { full: 'models/pose_landmarker_full.task', lite: 'models/pose_landmarker_lite.task' };
const QS = new URLSearchParams(location.search);
const MAX_PEOPLE = Math.max(1, Math.min(10, +QS.get('people') || 8));
const SLOW_POSE_MS = 40; // pose tracking slower than this per frame: step down the ladder below

// MediaPipe's pose detector only finds 1-2 people in a whole wide frame, even when
// asked for more. So the frame is split into overlapping tiles, each with its own
// tracker, and the results are merged. More tiles find more people but cost more,
// so slow computers step down this ladder. With tiles the lite model is used:
// eight full-model trackers would be too slow. ?pose=full forces the full model.
// Normal play: one view of the whole frame (fast, best for 1-4 people).
const NORMAL_LADDER = [
  { cols: 1, rows: 1, model: 'full' },
  { cols: 1, rows: 1, model: 'lite' },
];
// Big group mode (G key, or ?group): tiles, to find up to 8 people. Costs much more.
const LADDER = [
  { cols: 4, rows: 2, model: 'lite' },
  { cols: 3, rows: 2, model: 'lite' },
  { cols: 2, rows: 2, model: 'lite' },
  { cols: 2, rows: 1, model: 'lite' },
  { cols: 1, rows: 1, model: 'lite' },
];
const KEEP_LOST = 4000;   // ms a person who drops out is remembered, so they get their id back
const TILE_OVERLAP = 0.3; // each tile is this much bigger than its share, so people on a seam are whole in one
const MAX_LEAD = 0.1;    // seconds we predict ahead to hide tracking lag

// One Euro filter: smooths jitter when still, but follows fast moves with little lag.
// (Casiez et al. 2012.) Works on normalised camera coordinates.
class OneEuro {
  constructor(minCutoff = 1.4, beta = 4, dCutoff = 1.2) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.x = null; this.dx = 0;
  }
  static alpha(cutoff, dt) { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); }
  filter(x, dt) {
    if (this.x === null) { this.x = x; this.dx = 0; return x; }
    const rawDx = (x - this.x) / dt;
    this.dx += (rawDx - this.dx) * OneEuro.alpha(this.dCutoff, dt);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += (x - this.x) * OneEuro.alpha(cutoff, dt);
    return this.x;
  }
}

export class Tracker {
  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.ready = false;      // models + camera running
    this.cameraOn = false;
    this.status = 'idle';
    this.error = null;

    this.gw = GRID_W;
    this.gh = 90;
    this.mask = new Float32Array(this.gw * this.gh);
    this.prevMask = new Float32Array(this.gw * this.gh);
    this.motion = new Float32Array(this.gw * this.gh);
    this.segCanvas = document.createElement('canvas');
    this.segCtx = this.segCanvas.getContext('2d', { willReadFrequently: true });

    this.persons = [];       // [{id, pts:[{x,y,vx,vy,vis}] (normalized mirrored), lastSeen}]
    this.claps = [];         // clap events since last read: {u, v}
    // Face finder: only runs while a face filter wants it (wantFaces). The pose
    // tracker often misses a second person sitting close by; this finds every face.
    this.wantFaces = false;
    this.faces = [];         // [{id, x, y, w, h, kp:[6 x {x,y}], lastSeen}] normalized, mirrored
    this.nextFaceId = 1;
    this.faceMs = 0;
    this.tileHit = [];       // when each face tile last found a face
    // Face mesh (face swap): 478 points per face, tracked on a still copy of the
    // camera frame (snap) so the picture and the faces always line up.
    this.wantMesh = false;
    this.meshes = [];        // [{id, pts: Float32Array(x,y,...) normalized mirrored, cx, cy, w, lastSeen}]
    this.nextMeshId = 1;
    this.meshFrame = 0;
    this.meshMs = 0;
    this.coldTile = 0;
    this.lastVideoTime = -1;
    this.lastTrackTime = 0;
    this.trackFps = 0;
    this.nextPersonId = 1;
    this.picture = new Picture(this.video);
    this.numPoses = MAX_PEOPLE;
    this.trackCost = 0;
    this.lastTrackEnd = 0;
  }

  async start(onStatus = () => {}) {
    const set = (s) => { this.status = s; onStatus(s); };
    try {
      set('Asking for the camera…');
      const stream = await navigator.mediaDevices.getUserMedia({
        // Full HD where the camera has it; a lesser camera gives its nearest size.
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, facingMode: 'user' },
        audio: false,
      });
      this.video.srcObject = stream;
      await this.video.play();
      this.cameraOn = true;
      const vw = this.video.videoWidth || 1280, vh = this.video.videoHeight || 720;
      this.gh = Math.round(GRID_W * vh / vw);
      this.mask = new Float32Array(this.gw * this.gh);
      this.prevMask = new Float32Array(this.gw * this.gh);
      this.motion = new Float32Array(this.gw * this.gh);
      this.segCanvas.width = this.gw * 2;
      this.segCanvas.height = this.gh * 2;

      set('Waking up the magic…');
      const base = new URL('../', import.meta.url).href;
      const fileset = await FilesetResolver.forVisionTasks(base + 'vendor/mediapipe/wasm');
      this.segmenter = await createWithFallback((delegate) => ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: base + 'models/selfie_segmenter.tflite', delegate },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      }));
      this.fileset = fileset;
      this.base = base;
      await this.setGroupMode(QS.has('group'));
      this.ready = true;
      set('ready');
    } catch (err) {
      console.error(err);
      this.error = err;
      set(err && err.name === 'NotAllowedError' ? 'Camera was blocked' : 'Camera not available');
    }
  }

  makePose(kind, numPoses) {
    return createWithFallback((delegate) => PoseLandmarker.createFromOptions(this.fileset, {
      baseOptions: { modelAssetPath: this.base + POSE_MODELS[kind], delegate },
      runningMode: 'VIDEO',
      numPoses,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    }));
  }

  // Switch between normal play (one fast view) and big group mode (tiles, up to 8 people).
  async setGroupMode(on) {
    if (this.switching) return this.group;
    this.group = on;
    const forced = QS.get('pose');
    if (!on) {
      this.ladder = NORMAL_LADDER.filter((c) => !forced || c.model === forced);
    } else {
      const want = MAX_PEOPLE > 6 ? 8 : MAX_PEOPLE > 4 ? 6 : MAX_PEOPLE > 2 ? 4 : MAX_PEOPLE > 1 ? 2 : 1;
      this.ladder = LADDER.filter((c) => c.cols * c.rows <= want)
        .map((c) => (forced ? { ...c, model: forced } : c));
    }
    if (!this.ladder.length) this.ladder = [NORMAL_LADDER[NORMAL_LADDER.length - 1]];
    this.step = -1;
    await this.nextStep();
    return on;
  }

  // Build the tiles (and their trackers) for the next step down the ladder.
  async nextStep(skip = 1) {
    if (this.step >= this.ladder.length - 1) return false;
    this.switching = true;
    this.step = Math.min(this.ladder.length - 1, this.step + skip);
    const cfg = this.ladder[this.step];
    const { cols, rows } = cfg;
    const one = cols * rows === 1;
    const tw = one ? 1 : Math.min(1, (1 / cols) * (1 + TILE_OVERLAP));
    const th = one ? 1 : Math.min(1, (1 / rows) * (1 + TILE_OVERLAP * 1.5));
    const vw = this.video.videoWidth || 1280, vh = this.video.videoHeight || 720;
    const tiles = [];
    try {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = Math.max(0, Math.min(1 - tw, (c + 0.5) / cols - tw / 2));
        const y = Math.max(0, Math.min(1 - th, (r + 0.5) / rows - th / 2));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(tw * vw); canvas.height = Math.round(th * vh);
        tiles.push({
          x, y, w: tw, h: th, canvas, ctx: canvas.getContext('2d'),
          lm: await this.makePose(cfg.model, one ? MAX_PEOPLE : 2),
        });
      }
    } catch (e) {
      console.warn('pose tracker setup failed', e);
      for (const t of tiles) try { t.lm.close(); } catch (_) { /* ignore */ }
      this.switching = false;
      return this.step < this.ladder.length - 1 ? this.nextStep() : false;
    }
    const old = this.tiles || [];
    this.tiles = tiles;
    for (const t of old) try { t.lm.close(); } catch (_) { /* ignore */ }
    this.poseModel = cfg.model;
    this.grid = one ? '1' : `${cols}x${rows}`;
    this.numPoses = Math.min(MAX_PEOPLE, one ? MAX_PEOPLE : cols * rows);
    this.poseMs = 0; this.poseSamples = 0;
    this.switching = false;
    return true;
  }

  // Run every tile's tracker on this frame and merge them into one list (camera coords).
  detectPoses(v, now) {
    const vw = v.videoWidth, vh = v.videoHeight;
    const found = [];
    for (const t of this.tiles) {
      let src = v;
      if (t.w < 1 || t.h < 1) {
        t.ctx.drawImage(v, t.x * vw, t.y * vh, t.w * vw, t.h * vh, 0, 0, t.canvas.width, t.canvas.height);
        src = t.canvas;
      }
      const res = t.lm.detectForVideo(src, now);
      for (const lms of res.landmarks || []) {
        const pts = lms.map((l) => ({ x: t.x + l.x * t.w, y: t.y + l.y * t.h, visibility: l.visibility }));
        // Drop tiny or doubtful skeletons (a sliver of someone at a tile edge, a poster).
        const sw = Math.hypot(pts[11].x - pts[12].x, (pts[11].y - pts[12].y) * vh / vw);
        const sure = (pts[0].visibility + pts[11].visibility + pts[12].visibility) / 3;
        if (sw < 0.008 || sure < 0.35) continue;
        // How well inside its tile this person is (0 = on the edge): duplicates keep the most central copy.
        const cx = (lms[11].x + lms[12].x) / 2, cy = (lms[11].y + lms[12].y + lms[23].y + lms[24].y) / 4;
        found.push({ pts, central: Math.min(cx, 1 - cx, cy, 1 - cy) });
      }
    }
    if (this.tiles.length === 1) return found.map((f) => f.pts);
    // The same person seen by two overlapping tiles: keep one.
    found.sort((a, b) => b.central - a.central);
    const keep = [];
    for (const f of found) {
      const P = f.pts;
      const sw = Math.max(0.02, Math.hypot(P[11].x - P[12].x, P[11].y - P[12].y));
      const dup = keep.some((k) => {
        const K = k.pts;
        const d = Math.hypot(P[0].x - K[0].x, P[0].y - K[0].y) + Math.hypot(P[11].x - K[11].x, P[11].y - K[11].y) + Math.hypot(P[12].x - K[12].x, P[12].y - K[12].y);
        return d / 3 < sw * 0.6;
      });
      if (!dup) keep.push(f);
    }
    return keep.slice(0, MAX_PEOPLE).map((f) => f.pts);
  }

  // If tracking is too slow on this computer, step down the ladder (in the background).
  checkPoseSpeed(ms) {
    this.poseSamples++;
    // Skip the first frames (models warming up), then react within about half a second.
    if (this.poseSamples <= 3) return;
    this.poseMs = this.poseSamples === 4 ? ms : this.poseMs * 0.8 + ms * 0.2;
    if (this.switching || this.poseSamples < 10 || this.poseMs <= SLOW_POSE_MS) return;
    // Much too slow: jump straight to a step with few enough tiles.
    const tiles = this.tiles.length, target = tiles * SLOW_POSE_MS / this.poseMs;
    let skip = 1;
    while (this.step + skip < this.ladder.length - 1) {
      const c = this.ladder[this.step + skip];
      if (c.cols * c.rows <= Math.max(1, target)) break;
      skip++;
    }
    this.nextStep(skip);
  }

  // Run the models if the camera has a new frame. Call once per animation frame.
  update(now) {
    if (!this.ready) return;
    const v = this.video;
    if (v.readyState < 2 || v.currentTime === this.lastVideoTime) return;
    // Track as often as possible, but leave a little time between runs so drawing stays smooth.
    if (now - this.lastTrackEnd < this.trackCost * 0.4) return;
    this.lastVideoTime = v.currentTime;
    const t0 = performance.now();
    const dt = this.lastTrackTime ? Math.min(0.2, (now - this.lastTrackTime) / 1000) : 1 / 30;
    this.lastTrackTime = now;
    this.trackFps = this.trackFps * 0.9 + (1 / Math.max(dt, 0.001)) * 0.1;

    // Segmentation on a small mirrored copy of the frame.
    const c = this.segCtx, cw = this.segCanvas.width, ch = this.segCanvas.height;
    c.save();
    c.translate(cw, 0);
    c.scale(-1, 1);
    c.drawImage(v, 0, 0, cw, ch);
    c.restore();
    try { this.framePx = c.getImageData(0, 0, cw, ch).data; } catch (e) { this.framePx = null; }
    if (this.framePx) this.picture.measure(this.framePx, now, this.mask, this.gw);
    try {
      this.segmenter.segmentForVideo(this.segCanvas, now, (res) => {
        const m = res.confidenceMasks && res.confidenceMasks[0];
        if (m) this.ingestMask(m.getAsFloat32Array(), cw, ch);
      });
    } catch (e) { console.warn('segment failed', e); }

    // Pose.
    try {
      const p0 = performance.now();
      const list = this.detectPoses(v, now);
      this.checkPoseSpeed(performance.now() - p0);
      this.ingestPoses(list, dt, now);
    } catch (e) { console.warn('pose failed', e); }
    if (this.wantMesh) this.snapshot(v, now);
    if (this.wantFaces) {
      // With the mesh following faces, the face finder only needs to look for new ones now and then.
      const busy = this.wantMesh && this.meshes.length && this.meshFrame++ % 3;
      if (!busy) try { this.detectFaces(v, now); } catch (e) { console.warn('faces failed', e); }
    }
    if (this.wantMesh) {
      try { this.trackMeshes(now); } catch (e) { console.warn('face mesh failed', e); }
    }
    const t1 = performance.now();
    this.trackCost = this.trackCost * 0.8 + (t1 - t0) * 0.2;
    this.lastTrackEnd = t1;
  }

  ingestMask(data, cw, ch) {
    const { gw, gh } = this;
    const tmp = this.prevMask;
    this.prevMask = this.mask;
    this.mask = tmp;
    const m = this.mask, p = this.prevMask, mo = this.motion;
    for (let gy = 0; gy < gh; gy++) {
      const sy = gy * 2;
      for (let gx = 0; gx < gw; gx++) {
        const sx = gx * 2;
        const i0 = sy * cw + sx;
        const val = (data[i0] + data[i0 + 1] + data[i0 + cw] + data[i0 + cw + 1]) * 0.25;
        const i = gy * gw + gx;
        m[i] = val;
        const d = Math.abs(val - p[i]);
        mo[i] = Math.max(d, mo[i] * 0.6);
      }
    }
  }

  // Average colour of a person's top half (from the small mirrored frame), for telling people apart.
  torsoColour(lms) {
    const px = this.framePx;
    if (!px) return null;
    const cw = this.segCanvas.width, ch = this.segCanvas.height;
    const ls = lms[11], rs = lms[12];
    const lh = lms[23].visibility > 0.3 ? lms[23] : { x: ls.x, y: ls.y + 0.25 };
    const rh = lms[24].visibility > 0.3 ? lms[24] : { x: rs.x, y: rs.y + 0.25 };
    let r = 0, g = 0, b = 0, n = 0;
    for (const a of [0.3, 0.5, 0.7]) for (const d of [0.25, 0.45, 0.65]) {
      // a: across the body, d: down from shoulders toward hips
      const x = (1 - ((ls.x * (1 - a) + rs.x * a) * (1 - d) + (lh.x * (1 - a) + rh.x * a) * d)) * cw;
      const y = ((ls.y * (1 - a) + rs.y * a) * (1 - d) + (lh.y * (1 - a) + rh.y * a) * d) * ch;
      const X = x | 0, Y = y | 0;
      if (X < 0 || Y < 0 || X >= cw || Y >= ch) continue;
      const k = (Y * cw + X) * 4;
      r += px[k]; g += px[k + 1]; b += px[k + 2]; n++;
    }
    return n >= 4 ? [r / n, g / n, b / n] : null;
  }

  ingestPoses(list, dt, now) {
    // Forget people who have been gone a while.
    const prev = this.persons.filter((p) => now - p.lastSeen < KEEP_LOST);
    const next = [];
    // Match each new skeleton to a known person so ids, colours and scores stay steady.
    // Cost = distance from where they were heading (scaled by body size) + clothing colour.
    // Cheapest pairs are matched first. People who dropped out for a moment can be picked
    // up further away if their colour matches.
    const centre = (P, mirror) => {
      const X = (q) => (mirror ? 1 - q.x : q.x);
      return [(X(P[0]) + X(P[11]) + X(P[12])) / 3, (P[0].y + P[11].y + P[12].y) / 3];
    };
    const cols = list.map((lms) => this.torsoColour(lms));
    const pairs = [];
    list.forEach((lms, li) => {
      const [cx, cy] = centre(lms, true);
      const sw = Math.hypot(lms[11].x - lms[12].x, lms[11].y - lms[12].y);
      const base = Math.min(0.15, Math.max(0.05, sw * 1.5));
      for (const p of prev) {
        const P = p.pts, gone = (now - p.lastSeen) / 1000;
        const [px, py] = centre(P, false);
        const lead = Math.min(gone, 0.3);
        const vx = (P[11].vx + P[12].vx) / 2, vy = (P[11].vy + P[12].vy) / 2;
        const d = Math.hypot(px + vx * lead - cx, py + vy * lead - cy);
        const maxD = Math.min(0.3, base * (1 + gone * 2.5));
        if (d >= maxD) continue;
        const cd = cols[li] && p.col ? Math.hypot(cols[li][0] - p.col[0], cols[li][1] - p.col[1], cols[li][2] - p.col[2]) / 441 : 0.1;
        // Further than usual: only if the clothes match.
        if (d > base && cd > 0.15) continue;
        pairs.push({ li, p, cost: d / base + cd * 3 });
      }
    });
    pairs.sort((a, b) => a.cost - b.cost);
    const matchOf = new Map();
    for (const pr of pairs) {
      if (matchOf.has(pr.li) || pr.p.taken) continue;
      pr.p.taken = true;
      matchOf.set(pr.li, pr.p);
    }
    for (let li = 0; li < list.length; li++) {
      const lms = list[li];
      const best = matchOf.get(li) || null;
      const person = best || {
        id: this.nextPersonId++,
        pts: lms.map(() => ({ x: 0, y: 0, vx: 0, vy: 0, vis: 0, fx: new OneEuro(), fy: new OneEuro() })),
        handHist: [], lastClap: 0, col: null,
      };
      const fresh = best && now - person.lastSeen < 250;
      for (let i = 0; i < lms.length; i++) {
        const l = lms[i], pt = person.pts[i];
        const x = 1 - l.x, y = l.y;
        if (fresh) {
          const fx = pt.fx.filter(x, dt), fy = pt.fy.filter(y, dt);
          // Velocity from the filter's own derivative estimate, lightly smoothed.
          pt.vx = pt.vx * 0.3 + pt.fx.dx * 0.7;
          pt.vy = pt.vy * 0.3 + pt.fy.dx * 0.7;
          pt.x = fx; pt.y = fy;
        } else {
          pt.fx = new OneEuro(); pt.fy = new OneEuro();
          pt.x = pt.fx.filter(x, dt); pt.y = pt.fy.filter(y, dt); pt.vx = 0; pt.vy = 0;
        }
        pt.vis = l.visibility ?? 1;
      }
      if (cols[li]) person.col = person.col ? person.col.map((c, k) => c * 0.9 + cols[li][k] * 0.1) : cols[li];
      person.lastSeen = now;
      this.detectClap(person, now);
      next.push(person);
    }
    // People not seen this frame stay for a moment (frozen, slowing down) so a one-frame
    // dropout doesn't turn them into a new player.
    for (const p of prev) {
      if (p.taken) { delete p.taken; continue; }
      for (const pt of p.pts) { pt.vx *= 0.5; pt.vy *= 0.5; }
      next.push(p);
    }
    this.persons = next;
  }

  async loadFaces() {
    if (this.faceDet || this.faceLoading) return;
    this.faceLoading = true;
    try {
      this.faceDet = await createWithFallback((delegate) => FaceDetector.createFromOptions(this.fileset, {
        baseOptions: { modelAssetPath: this.base + 'models/blaze_face_short_range.tflite', delegate },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.5,
      }));
    } catch (e) { console.warn('face finder failed to load', e); }
    this.faceLoading = false;
  }

  snapshot(v, now) {
    if (!this.snap) { this.snap = document.createElement('canvas'); this.snapCtx = this.snap.getContext('2d'); }
    const vw = v.videoWidth, vh = v.videoHeight;
    if (this.snap.width !== vw || this.snap.height !== vh) { this.snap.width = vw; this.snap.height = vh; }
    this.snapCtx.drawImage(this.picture.source(), 0, 0);
    this.snapTime = now;
  }

  async loadMesh() {
    if (this.mesher || this.meshLoading) return;
    this.meshLoading = true;
    try {
      this.mesher = await createWithFallback((delegate) => FaceLandmarker.createFromOptions(this.fileset, {
        baseOptions: { modelAssetPath: this.base + 'models/face_landmarker.task', delegate },
        runningMode: 'IMAGE',
        numFaces: 1,
        minFaceDetectionConfidence: 0.4,
        minFacePresenceConfidence: 0.4,
      }));
    } catch (e) { console.warn('face mesh failed to load', e); }
    this.meshLoading = false;
  }

  // For each face (followed from last time, or newly found by the face finder) cut a
  // square around it out of the still frame and run the face mesh on just that, so
  // small faces far from the camera still get a detailed mesh.
  trackMeshes(now) {
    if (!this.mesher) { this.loadMesh(); return; }
    const t0 = performance.now();
    const snap = this.snap, vw = snap.width, vh = snap.height;
    if (!this.meshCanvas) { this.meshCanvas = document.createElement('canvas'); this.meshCanvas.width = this.meshCanvas.height = 256; this.meshCtx = this.meshCanvas.getContext('2d'); }
    const c = this.meshCanvas, g = this.meshCtx;
    const regions = [];
    for (const m of this.meshes) if (now - m.lastSeen < 300) regions.push({ id: m.id, cx: m.cx, cy: m.cy, w: m.w });
    for (const f of this.faces) {
      if (now - f.lastSeen > 300) continue;
      const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
      if (regions.some((r) => Math.hypot((r.cx - cx) * vw, (r.cy - cy) * vh) < Math.max(r.w, f.w) * vw * 0.6)) continue;
      regions.push({ id: null, cx, cy, w: f.w * 1.1 });
    }
    const next = [];
    for (const r of regions) {
      const side = Math.max(48, r.w * vw * 2.2);
      const rx = (1 - r.cx) * vw - side / 2, ry = r.cy * vh - side / 2;
      g.clearRect(0, 0, 256, 256);
      g.drawImage(snap, rx, ry, side, side, 0, 0, 256, 256);
      const res = this.mesher.detect(c);
      const lm = res.faceLandmarks && res.faceLandmarks[0];
      if (!lm) { const old = this.meshes.find((m) => m.id === r.id); if (old) next.push(old); continue; }
      const pts = new Float32Array(lm.length * 2);
      let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
      for (let i = 0; i < lm.length; i++) {
        const u = 1 - (rx + lm[i].x * side) / vw, v = (ry + lm[i].y * side) / vh;
        pts[i * 2] = u; pts[i * 2 + 1] = v;
        if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v;
      }
      const m = { id: r.id, pts, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, lastSeen: now, frame: this.snapTime };
      // two regions that found the same face: keep one
      if (next.some((o) => o.lastSeen === now && Math.hypot((o.cx - m.cx) * vw, (o.cy - m.cy) * vh) < m.w * vw * 0.5)) continue;
      if (m.id === null) m.id = this.nextMeshId++;
      next.push(m);
    }
    this.meshes = next.filter((m) => now - m.lastSeen < 300);
    const ms = performance.now() - t0;
    this.meshMs = this.meshMs ? this.meshMs * 0.8 + ms * 0.2 : ms;
  }

  // The face model works on a small picture, so faces a couple of metres away are
  // too small in the whole frame (it finds none at 2 m). Look at overlapping squares
  // instead (3 across, 2 down), then merge. To keep it cheap, squares that found a face
  // recently are checked every time and one of the others is checked in turn.
  detectFaces(v, now) {
    if (!this.faceDet) { this.loadFaces(); return; }
    const t0 = performance.now();
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!this.faceCanvas) { this.faceCanvas = document.createElement('canvas'); this.faceCtx = this.faceCanvas.getContext('2d'); }
    const c = this.faceCanvas, g = this.faceCtx;
    const s = Math.round(vh * 0.62);
    const squares = [];
    for (const ty of [0, vh - s]) for (const tx of [0, (vw - s) / 2, vw - s]) squares.push([tx, ty, s, s]);
    const pickTiles = [];
    squares.forEach((_, i) => { if (now - (this.tileHit[i] || -1e9) < 600) pickTiles.push(i); });
    for (let k = 0; k < squares.length; k++) {
      const i = (this.coldTile + k) % squares.length;
      if (!pickTiles.includes(i)) { pickTiles.push(i); this.coldTile = i + 1; break; }
    }
    const found = [];
    for (const ti of pickTiles) {
      const [tx, ty, tw, th] = squares[ti];
      const cw = 256, ch = Math.round(256 * th / tw);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      g.drawImage(v, tx, ty, tw, th, 0, 0, cw, ch);
      const res = this.faceDet.detect(c);
      for (const d of res.detections || []) {
        const b = d.boundingBox, kp = d.keypoints || [];
        if (!b || kp.length < 6) continue;
        // to normalised, mirrored frame coordinates
        const X = (px) => 1 - (tx + px * tw) / vw, Y = (py) => (ty + py * th) / vh;
        const x0 = X((b.originX + b.width) / cw), y0 = Y(b.originY / ch);
        found.push({ ti,
          x: x0, y: y0, w: (b.width / cw) * tw / vw, h: (b.height / ch) * th / vh,
          kp: kp.map((k) => ({ x: X(k.x), y: Y(k.y) })),
          score: d.categories && d.categories[0] ? d.categories[0].score : 0.5,
        });
      }
    }
    const same = (a, b) => Math.abs(a.x + a.w / 2 - b.x - b.w / 2) < Math.max(a.w, b.w) * 0.5 && Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < Math.max(a.h, b.h) * 0.5;
    for (const f of found) this.tileHit[f.ti] = now; // check this square again next time
    // Merge the same face seen in several tiles: keep the best one.
    found.sort((a, b) => b.score - a.score);
    const merged = [];
    for (const f of found) {
      const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
      if (merged.some((m) => same(m, f))) continue;
      merged.push(f);
    }
    // Keep ids steady (nearest face last time) and smooth the jitter.
    const prev = this.faces.filter((f) => now - f.lastSeen < 400);
    const next = [];
    for (const f of merged) {
      const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
      let best = null, bd = Infinity;
      for (const p of prev) {
        if (p.taken) continue;
        const d = Math.hypot(p.x + p.w / 2 - cx, p.y + p.h / 2 - cy);
        if (d < Math.max(p.w, f.w) && d < bd) { bd = d; best = p; }
      }
      if (best) {
        best.taken = true;
        const k = now - best.lastSeen < 200 ? 0.45 : 0;
        const mix = (a, b) => a * k + b * (1 - k);
        best.x = mix(best.x, f.x); best.y = mix(best.y, f.y); best.w = mix(best.w, f.w); best.h = mix(best.h, f.h);
        best.kp.forEach((p, i) => { p.x = mix(p.x, f.kp[i].x); p.y = mix(p.y, f.kp[i].y); });
        best.lastSeen = now;
        next.push(best);
      } else {
        next.push({ id: this.nextFaceId++, x: f.x, y: f.y, w: f.w, h: f.h, kp: f.kp, lastSeen: now });
      }
    }
    for (const p of prev) { if (p.taken) delete p.taken; else next.push(p); }
    this.faces = next;
    const ms = performance.now() - t0;
    this.faceMs = this.faceMs ? this.faceMs * 0.8 + ms * 0.2 : ms;
  }

  detectClap(person, now) {
    const P = person.pts;
    const ls = P[11], rs = P[12], lw = P[15], rw = P[16];
    if (lw.vis < 0.4 || rw.vis < 0.4) return;
    const shoulder = Math.max(0.03, Math.hypot(ls.x - rs.x, ls.y - rs.y));
    const d = Math.hypot(lw.x - rw.x, lw.y - rw.y) / shoulder;
    const h = person.handHist;
    h.push({ t: now, d });
    while (h.length && now - h[0].t > 400) h.shift();
    if (d < 0.55 && now - person.lastClap > 500) {
      let maxD = 0;
      for (const e of h) maxD = Math.max(maxD, e.d);
      // Hands came together quickly from apart.
      if (maxD > 1.3) {
        person.lastClap = now;
        this.claps.push({ u: (lw.x + rw.x) / 2, v: (lw.y + rw.y) / 2 });
        h.length = 0;
      }
    }
  }

  takeClaps() {
    const c = this.claps;
    this.claps = [];
    return c;
  }
}

async function createWithFallback(make) {
  if (QS.get('cpu') !== null) { Tracker.delegate = 'cpu'; return make('CPU'); } // for testing without a GPU
  try {
    const r = await make('GPU');
    Tracker.delegate = Tracker.delegate === 'cpu' ? 'mixed' : 'gpu';
    return r;
  } catch (e) {
    console.warn('GPU delegate failed, using CPU', e);
    Tracker.delegate = 'cpu';
    return await make('CPU');
  }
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
