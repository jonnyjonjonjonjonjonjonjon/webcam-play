// The tracking engine: runs the MediaPipe models on camera frames and turns the
// answers into people, claps, faces and the body mask. It never touches the page,
// so it can run in a background worker (js/track/worker.js, the normal way) or, if
// that fails, on the page itself. js/tracker.js feeds it frames and reads results.
//
// Two MediaPipe models run on every frame, and a third checks on them:
//  - Selfie segmenter: a person/not-person mask for everyone in view. This is the
//    "body as collider": particles and balloons bounce off it.
//  - Pose landmarker: skeleton points for up to 8 people. Used for hands (menu
//    hovering, swats), body velocity (hit strength) and clap detection.
//  - Person finder, a few times a second: keeps furniture and pets from counting as
//    people. See spotter.js.
//
// Everything that comes out is in *mirrored* space, so it lines up with the
// mirrored video the players see.

import { FilesetResolver, ImageSegmenter, PoseLandmarker, FaceDetector, FaceLandmarker, ObjectDetector } from '../../vendor/mediapipe/vision_bundle.mjs';
import { Spotter, SPOT_MIN } from './spotter.js';
import { CloseUps, CLOSE_UPS, sameBody } from './closeup.js';

const GRID_W = 160; // collision grid resolution (height follows camera aspect)
const POSE_MODELS = { full: 'models/pose_landmarker_full.task', lite: 'models/pose_landmarker_lite.task' };
const SLOW_POSE_MS = 40; // pose tracking slower than this per frame: step down the ladder below
const BROKEN_AFTER = 12; // failed frames in a row before asking for a restart

// Every model holds a graphics context, and browsers only allow a few per thread: Chrome
// and Edge stop at 4 in a worker (16 on the page) and then kill the oldest one, which would
// be a model still in use. So: count them, free old ones at once, and give the tiles of
// big group mode to helper workers of their own.
const MAX_IN_WORKER = 4, MAX_ON_PAGE = 12; // the page needs some for drawing
const TILES_PER_HELPER = 4;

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

function makeCanvas(w = 1, h = 1) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export class TrackEngine {
  // opts: { group, people, pose, cpu } from the page address and the G key;
  // helpers: true in a worker, where contexts are scarce (see MAX_IN_WORKER).
  // onBroken(reason) is called when tracking can't carry on and needs a fresh engine.
  constructor(opts = {}, onBroken = () => {}) {
    this.opts = opts;
    this.onBroken = onBroken;
    this.maxPeople = opts.people || 8;
    this.delegate = '';
    this.closed = false;
    this.failures = 0;
    this.live = 0;           // graphics contexts in use on this thread

    this.vw = 1280; this.vh = 720; // camera frame size
    this.gw = GRID_W;
    this.gh = 90;
    this.segCanvas = makeCanvas(GRID_W * 2, 180);
    this.segCtx = this.segCanvas.getContext('2d', { willReadFrequently: true });
    this.sizeGrid();

    this.persons = [];       // [{id, pts:[{x,y,vx,vy,vis}] (normalized mirrored), lastSeen}]
    this.claps = [];         // clap events since last read: {u, v}
    // Face finder: only runs while a face filter wants it (wantFaces). The pose
    // tracker often misses a second person sitting close by; this finds every face.
    this.wantFaces = false;
    this.faces = [];         // [{id, x, y, w, h, kp:[6 x {x,y}], lastSeen}] normalized, mirrored
    this.nextFaceId = 1;
    this.faceMs = 0;
    this.tileHit = [];       // when each face tile last found a face
    // Face mesh (face swap): 478 points per face, tracked on the same camera frame
    // the page then draws (snap), so the picture and the faces always line up.
    this.wantMesh = false;
    this.wantAll = false;    // give everybody a skeleton, also those the normal tracker misses (closeup.js)
    this.meshes = [];        // [{id, pts: Float32Array(x,y,...) normalized mirrored, cx, cy, w, lastSeen}]
    this.nextMeshId = 1;
    this.meshFrame = 0;
    this.meshMs = 0;
    this.coldTile = 0;
    this.lastTrackTime = 0;
    this.nextPersonId = opts.firstId || 1;
    this.numPoses = this.maxPeople;
  }

  sizeGrid() {
    this.gh = Math.round(GRID_W * this.vh / this.vw);
    const n = this.gw * this.gh;
    this.mask = new Float32Array(n);
    this.prevMask = new Float32Array(n);
    this.motion = new Float32Array(n);
    this.segCanvas.width = this.gw * 2;
    this.segCanvas.height = this.gh * 2;
    this.fineMask = new Uint8Array(n * 4);
    this.rawMask = new Float32Array(n * 4); // the outline before the spotter's check
    this.gate = new Uint8Array(n).fill(1);  // where bodies can be
  }

  // Load the models and run each once on a blank picture, so the slow first run
  // (compiling for the graphics chip) is over before anyone starts playing.
  async load() {
    this.base = new URL('../../', import.meta.url).href;
    this.fileset = await FilesetResolver.forVisionTasks(this.base + 'vendor/mediapipe/wasm');
    this.segmenter = await this.create((delegate, canvas) => ImageSegmenter.createFromOptions(this.fileset, {
      canvas,
      baseOptions: { modelAssetPath: this.base + 'models/selfie_segmenter.tflite', delegate },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    }));
    await Promise.all([this.setGroupMode(!!this.opts.group), this.loadSpotter()]);
    if (!this.tiles || !this.tiles.length) throw new Error('no body tracker could be loaded');
    const blank = makeCanvas(this.vw, this.vh);
    blank.getContext('2d').fillRect(0, 0, this.vw, this.vh);
    this.segmenter.segmentForVideo(this.segCanvas, 1, () => {});
    await this.detectPoses(blank, 1);
  }

  // The person finder gets a helper worker of its own, on the processor, so it takes no time
  // from the other models. Without workers it runs right here.
  async loadSpotter() {
    if (this.opts.nospot) return;
    let look;
    try {
      if (this.opts.helpers) {
        const helper = new Helper((why) => { if (this.spotter) this.spotter.failed = true; console.warn('person finder:', why); });
        this.spotHelper = helper;
        await helper.start({ type: 'spotter' });
        look = (canvas, now) => { const pic = canvas.transferToImageBitmap(); return helper.ask({ type: 'spot', frame: pic, now }, [pic]); };
      } else {
        await this.makeFinder();
        look = async (canvas, now) => this.findPeople(canvas, now);
      }
      if (this.closed) { if (this.spotHelper) this.spotHelper.close(); return; }
      this.spotter = new Spotter(look, makeCanvas);
    } catch (e) {
      console.warn('person finder failed to load, carrying on without it', e);
      if (this.spotHelper) this.spotHelper.close();
    }
  }

  // In the spotter's helper worker (or on the page): the person finder itself.
  async makeFinder() {
    this.base = new URL('../../', import.meta.url).href;
    this.fileset = this.fileset || await FilesetResolver.forVisionTasks(this.base + 'vendor/mediapipe/wasm');
    this.finder = await ObjectDetector.createFromOptions(this.fileset, {
      baseOptions: { modelAssetPath: this.base + 'models/person_finder.tflite', delegate: 'CPU' },
      runningMode: 'VIDEO',
      categoryAllowlist: ['person'],
      scoreThreshold: SPOT_MIN,
      maxResults: 12,
    });
    this.finder.detectForVideo(makeCanvas(480, 270).getContext('2d').canvas, 1);
  }

  findPeople(pic, now) {
    const { width: w, height: h } = pic;
    return this.finder.detectForVideo(pic, now).detections.map(({ boundingBox: b, categories }) => (
      { x: b.originX / w, y: b.originY / h, w: b.width / w, h: b.height / h, score: categories[0].score }));
  }

  // Make a model on the graphics chip, or on the processor if that doesn't work.
  async create(make) {
    const on = async (kind) => {
      const canvas = makeCanvas();
      // The graphics chip was reset (laptop slept, driver restarted): every model on it is dead.
      canvas.addEventListener('webglcontextlost', () => { if (!this.closed && !canvas.retired) this.onBroken('graphics reset'); });
      this.live++;
      try {
        const model = await make(kind, canvas);
        model.canvasUsed = canvas;
        return model;
      } catch (e) { this.freeContext(canvas); throw e; }
    };
    if (this.opts.cpu) { this.delegate = 'cpu'; return on('CPU'); }
    try {
      const r = await on('GPU');
      this.delegate = this.delegate === 'cpu' ? 'mixed' : 'gpu';
      return r;
    } catch (e) {
      console.warn('GPU delegate failed, using CPU', e);
      this.delegate = 'cpu';
      return await on('CPU');
    }
  }

  // Close a model and hand its graphics context back now, not whenever memory is tidied up.
  retire(model) {
    if (!model) return;
    try { model.close(); } catch (_) { /* already gone */ }
    this.freeContext(model.canvasUsed);
  }

  freeContext(canvas) {
    if (canvas.retired) return;
    canvas.retired = true;
    this.live--;
    try {
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      const x = gl && gl.getExtension('WEBGL_lose_context');
      if (x) x.loseContext();
    } catch (_) { /* never had one */ }
  }

  closeTiles(tiles) {
    for (const t of tiles) if (t.lm) this.retire(t.lm);
    for (const h of new Set(tiles.map((t) => t.helper))) if (h) h.close();
  }

  close() {
    this.closed = true;
    for (const m of [this.segmenter, this.faceDet, this.mesher]) this.retire(m);
    this.closeTiles(this.tiles || []);
    if (this.spotHelper) this.spotHelper.close();
    if (this.closeUps) this.closeUps.close();
    if (this.finder) this.finder.close();
  }

  makePose(kind, numPoses) {
    return this.create((delegate, canvas) => PoseLandmarker.createFromOptions(this.fileset, {
      canvas,
      baseOptions: { modelAssetPath: this.base + POSE_MODELS[kind], delegate },
      runningMode: 'VIDEO',
      numPoses,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    }));
  }

  // In a helper worker: only the trackers for some tiles, nothing else.
  async loadTiles(kind, count) {
    this.base = new URL('../../', import.meta.url).href;
    this.fileset = await FilesetResolver.forVisionTasks(this.base + 'vendor/mediapipe/wasm');
    this.tiles = [];
    for (let i = 0; i < count; i++) this.tiles.push({ lm: await this.makePose(kind, 2) });
    return this.delegate;
  }

  // Switch between normal play (one fast view) and big group mode (tiles, up to 8 people).
  async setGroupMode(on) {
    this.wantGroup = on;
    if (this.switching) return; // nextStep picks it up when it's done
    this.group = on;
    const forced = this.opts.pose;
    if (!on) {
      this.ladder = NORMAL_LADDER.filter((c) => !forced || c.model === forced);
    } else {
      const want = this.maxPeople > 6 ? 8 : this.maxPeople > 4 ? 6 : this.maxPeople > 2 ? 4 : this.maxPeople > 1 ? 2 : 1;
      this.ladder = LADDER.filter((c) => c.cols * c.rows <= want)
        .map((c) => (forced ? { ...c, model: forced } : c));
    }
    if (!this.ladder.length) this.ladder = [NORMAL_LADDER[NORMAL_LADDER.length - 1]];
    this.step = -1;
    await this.nextStep();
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
    const tiles = [], helpers = [];
    const helped = !one && !!this.opts.helpers;
    // No room for the new trackers next to the old ones: let the old ones go first.
    if (!helped && this.live + cols * rows > (this.opts.helpers ? MAX_IN_WORKER : MAX_ON_PAGE)) {
      this.closeTiles(this.tiles || []);
      this.tiles = [];
    }
    try {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = Math.max(0, Math.min(1 - tw, (c + 0.5) / cols - tw / 2));
        const y = Math.max(0, Math.min(1 - th, (r + 0.5) / rows - th / 2));
        const canvas = makeCanvas(Math.round(tw * this.vw), Math.round(th * this.vh));
        const tile = { x, y, w: tw, h: th, canvas, ctx: canvas.getContext('2d') };
        if (helped) {
          let h = helpers[helpers.length - 1];
          if (!h || h.count >= TILES_PER_HELPER) helpers.push(h = new TileHelper((why) => { if (!this.closed) this.onBroken(why); }));
          tile.helper = h;
          tile.slot = h.count++;
        } else tile.lm = await this.makePose(cfg.model, one ? this.maxPeople : 2);
        tiles.push(tile);
      }
      const kinds = await Promise.all(helpers.map((h) => h.load(this.opts, cfg.model)));
      if (kinds.length) this.delegate = kinds.includes('cpu') ? (this.delegate === 'gpu' ? 'mixed' : this.delegate) : this.delegate;
    } catch (e) {
      console.warn('pose tracker setup failed', e);
      this.closeTiles(tiles);
      for (const h of helpers) h.close();
      this.switching = false;
      if (this.closed) return false;
      if (this.step < this.ladder.length - 1) return this.nextStep();
      if (this.tiles && !this.tiles.length) this.onBroken('no body tracker could be loaded');
      return false;
    }
    if (this.closed) { this.closeTiles(tiles); return false; }
    const old = this.tiles || [];
    this.tiles = tiles;
    this.closeTiles(old);
    this.poseModel = cfg.model;
    this.grid = one ? '1' : `${cols}x${rows}`;
    this.numPoses = Math.min(this.maxPeople, one ? this.maxPeople : cols * rows);
    this.poseMs = 0; this.poseSamples = 0;
    this.switching = false;
    if (this.wantGroup !== this.group) await this.setGroupMode(this.wantGroup); // changed while loading
    return true;
  }

  // The camera picture changed size: resize the tiles' canvases to match.
  sizeTiles() {
    for (const t of this.tiles || []) { t.canvas.width = Math.round(t.w * this.vw); t.canvas.height = Math.round(t.h * this.vh); }
  }

  // Run every tile's tracker on this frame and merge them into one list (camera coords).
  async detectPoses(v, now) {
    const { vw, vh, tiles } = this;
    const found = [], p0 = performance.now();
    const answers = tiles.map((t) => {
      let src = v;
      if (t.w < 1 || t.h < 1) {
        t.ctx.drawImage(v, t.x * vw, t.y * vh, t.w * vw, t.h * vh, 0, 0, t.canvas.width, t.canvas.height);
        src = t.canvas;
      }
      return t.helper ? t.helper.detect(t.slot, src.transferToImageBitmap(), now) : t.lm.detectForVideo(src, now).landmarks || [];
    });
    let ms = performance.now() - p0;
    const people = await Promise.all(answers);
    if (tiles.some((t) => t.helper)) ms = performance.now() - p0;
    this.lookMs = ms;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      for (const lms of people[i]) {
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
    if (tiles.length === 1) return found.map((f) => f.pts);
    // The same person seen by two overlapping tiles: keep one.
    found.sort((a, b) => b.central - a.central);
    const keep = [];
    for (const f of found) {
      const P = f.pts;
      const dup = keep.some((k) => sameBody(P, k.pts));
      if (!dup) keep.push(f);
    }
    return keep.slice(0, this.maxPeople).map((f) => f.pts);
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

  // Run the models on one camera frame. now is the page's clock (ms).
  // Returns everything the page needs, in arrays of its own that it may keep.
  async process(frame, now) {
    const vw = frame.videoWidth || frame.width, vh = frame.videoHeight || frame.height;
    if (vw !== this.vw || vh !== this.vh) { this.vw = vw; this.vh = vh; this.sizeGrid(); this.sizeTiles(); }
    const t0 = performance.now();
    const dt = this.lastTrackTime ? Math.min(0.2, Math.max(0.001, (now - this.lastTrackTime) / 1000)) : 1 / 30;
    this.lastTrackTime = now;
    let failed = null, outlined = false;
    if (this.spotter) this.spotter.offer(frame, vw, vh, now);

    // Pose. In big group mode the helpers work on it while the rest carries on here.
    const looking = this.detectPoses(frame, now).then((list) => ({ list }), (error) => ({ error }));
    const closer = this.lookCloser(frame, now);

    // Segmentation on a small mirrored copy of the frame.
    const c = this.segCtx, cw = this.segCanvas.width, ch = this.segCanvas.height;
    c.save();
    c.translate(cw, 0);
    c.scale(-1, 1);
    c.drawImage(frame, 0, 0, cw, ch);
    c.restore();
    this.framePx = c.getImageData(0, 0, cw, ch).data;
    try {
      this.segmenter.segmentForVideo(this.segCanvas, now, (res) => {
        const m = res.confidenceMasks && res.confidenceMasks[0];
        if (m) { this.rawMask.set(m.getAsFloat32Array()); outlined = true; }
      });
    } catch (e) { failed = e; }

    if (this.wantFaces) {
      // With the mesh following faces, the face finder only needs to look for new ones now and then.
      const busy = this.wantMesh && this.meshes.length && this.meshFrame++ % 3;
      if (!busy) try { this.detectFaces(frame, now); } catch (e) { failed = e; }
    }
    if (this.wantMesh) {
      try { this.trackMeshes(frame, now); } catch (e) { failed = e; }
    }

    try {
      const { list, error } = await looking;
      if (error) throw error;
      this.checkPoseSpeed(this.lookMs);
      const all = [...list];
      for (const P of await closer) if (!all.some((K) => sameBody(P, K))) all.push(P);
      if (this.closeUps) this.closeUps.plan(list, this.finderBoxes(now), now);
      this.ingestPoses(all.slice(0, Math.max(this.maxPeople, list.length)), dt, now);
    } catch (e) { failed = e; }

    // With the newest skeletons known, keep only the parts of the outline that are people.
    const people = this.persons.filter((p) => p.real);
    if (this.spotter) this.spotter.fillGate(this.gate, this.gw, this.gh, people.filter((p) => now - p.lastSeen < 700), vw / vh, now);
    if (outlined) this.ingestMask(this.rawMask, cw, ch);

    if (failed) {
      if (!this.failures) console.warn('tracking failed on a frame', failed);
      if (++this.failures === BROKEN_AFTER) this.onBroken(String(failed && failed.message || failed));
    } else this.failures = 0;

    return {
      now, gw: this.gw, gh: this.gh, frameW: cw, frameH: ch,
      mask: this.mask.slice(), motion: this.motion.slice(), fineMask: this.fineMask.slice(), framePx: this.framePx,
      persons: people.map(packPerson),
      claps: this.claps.splice(0),
      faces: this.wantFaces ? this.faces : [],
      meshes: this.wantMesh ? this.meshes : [],
      nextId: this.nextPersonId,
      spots: this.spotter ? this.spotter.boxes.map(({ x, y, w, h, score, person }) => ({ x, y, w, h, score, person })) : [],
      info: {
        poseModel: this.poseModel, grid: this.grid, numPoses: this.numPoses, poseMs: this.poseMs || 0,
        delegate: this.delegate, closeUps: this.closeUps ? this.closeUps.slots.filter((s) => s.found).length : 0, meshReady: !!this.mesher, spotMs: this.spotter && this.spotter.working(now) ? this.spotter.ms : -1, cost: performance.now() - t0,
      },
    };
  }

  // Skeletons of people the normal tracker misses. Starts its helper when first wanted.
  async lookCloser(frame, now) {
    const wanted = this.wantAll && this.opts.helpers && this.spotter && !this.group;
    if (!wanted) {
      if (this.closeUps) { this.closeUps.close(); this.closeUps = null; }
      return [];
    }
    if (this.closeUps) return this.closeUps.look(frame, this.vw, this.vh, now);
    if (this.closeUpsLoading || this.closeUpsFailed) return [];
    this.closeUpsLoading = true;
    const helper = new TileHelper((why) => { if (this.closeUps) this.closeUps.failed = true; console.warn('close-ups:', why); });
    helper.count = CLOSE_UPS;
    helper.load(this.opts, 'lite').then(() => {
      if (this.closed) helper.close(); else this.closeUps = new CloseUps(helper, makeCanvas);
    }).catch((e) => {
      console.warn('close-ups failed to load, carrying on without them', e);
      helper.close();
      this.closeUpsFailed = true;
    }).finally(() => { this.closeUpsLoading = false; });
    return [];
  }

  // The person finder's people, unmirrored.
  finderBoxes(now) {
    if (!this.spotter.working(now)) return [];
    return this.spotter.boxes.filter((b) => b.person).map(({ x, y, w, h }) => ({ x: 1 - x - w, y, w, h }));
  }

  ingestMask(data, cw, ch) {
    const { gw, gh } = this;
    const tmp = this.prevMask;
    this.prevMask = this.mask;
    this.mask = tmp;
    const m = this.mask, p = this.prevMask, mo = this.motion, fine = this.fineMask, gate = this.gate;
    for (let gy = 0; gy < gh; gy++) {
      const sy = gy * 2;
      for (let gx = 0; gx < gw; gx++) {
        const sx = gx * 2;
        const i0 = sy * cw + sx;
        const i = gy * gw + gx, on = gate[i];
        const val = on * (data[i0] + data[i0 + 1] + data[i0 + cw] + data[i0 + cw + 1]) * 0.25;
        // full detail, for cut-outs
        fine[i0] = on * data[i0] * 255; fine[i0 + 1] = on * data[i0 + 1] * 255;
        fine[i0 + cw] = on * data[i0 + cw] * 255; fine[i0 + cw + 1] = on * data[i0 + cw + 1] * 255;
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
      person.real = !this.spotter || this.spotter.agrees(person, now);
      if (person.real) this.detectClap(person, now);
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
      this.faceDet = await this.create((delegate, canvas) => FaceDetector.createFromOptions(this.fileset, {
        canvas,
        baseOptions: { modelAssetPath: this.base + 'models/blaze_face_short_range.tflite', delegate },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.5,
      }));
    } catch (e) { console.warn('face finder failed to load', e); }
    this.faceLoading = false;
  }

  async loadMesh() {
    if (this.mesher || this.meshLoading) return;
    this.meshLoading = true;
    try {
      this.mesher = await this.create((delegate, canvas) => FaceLandmarker.createFromOptions(this.fileset, {
        canvas,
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
  // square around it out of the frame and run the face mesh on just that, so
  // small faces far from the camera still get a detailed mesh.
  trackMeshes(snap, now) {
    if (!this.mesher) { if (!this.switching) this.loadMesh(); return; }
    const t0 = performance.now();
    const { vw, vh } = this;
    if (!this.meshCanvas) { this.meshCanvas = makeCanvas(256, 256); this.meshCtx = this.meshCanvas.getContext('2d'); }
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
      const m = { id: r.id, pts, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, lastSeen: now };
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
    if (!this.faceDet) { if (!this.switching) this.loadFaces(); return; }
    const t0 = performance.now();
    const { vw, vh } = this;
    if (!this.faceCanvas) { this.faceCanvas = makeCanvas(); this.faceCtx = this.faceCanvas.getContext('2d'); }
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
}

// A helper worker (js/track/worker.js again) that answers questions one by one.
class Helper {
  constructor(onBroken) {
    this.waiting = new Map(); // question number -> its promise
    this.asked = 0;
    this.worker = new Worker(new URL('./worker.js', import.meta.url));
    const broken = (why) => {
      for (const w of this.waiting.values()) w.fail(new Error(why));
      this.waiting.clear();
      if (this.up) onBroken(why); // while still loading, start() failing is enough
    };
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'broken') { broken(data.reason); return; }
      const w = this.waiting.get(data.n);
      this.waiting.delete(data.n);
      if (w) w.done(data.answer);
    };
    this.worker.onerror = (e) => broken(e.message || 'helper failed');
  }

  ask(msg, move = []) {
    return new Promise((done, fail) => {
      const n = ++this.asked;
      this.waiting.set(n, { done, fail });
      this.worker.postMessage({ ...msg, n }, move);
    });
  }

  async start(msg) {
    const answer = await this.ask(msg);
    this.up = true;
    return answer;
  }

  close() {
    this.up = false;
    this.worker.terminate();
    for (const w of this.waiting.values()) w.done([]); // nobody will answer these any more
    this.waiting.clear();
  }
}

// Runs the skeleton trackers of up to 4 tiles.
class TileHelper extends Helper {
  constructor(onBroken) { super(onBroken); this.count = 0; }
  load(opts, kind) { return this.start({ type: 'tiles', opts, kind, count: this.count }); }
  detect(slot, frame, now) { return this.ask({ type: 'tile', slot, frame, now }, [frame]); }
}

// People travel between the worker and the page as plain numbers: x, y, vx, vy, vis per point.
function packPerson(p) {
  const d = new Float32Array(p.pts.length * 5);
  p.pts.forEach((q, i) => { d[i * 5] = q.x; d[i * 5 + 1] = q.y; d[i * 5 + 2] = q.vx; d[i * 5 + 3] = q.vy; d[i * 5 + 4] = q.vis; });
  return { id: p.id, lastSeen: p.lastSeen, d };
}
