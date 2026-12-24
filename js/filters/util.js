// Shared helpers for the camera filters: people's landmarks in screen pixels,
// face boxes, the mirrored video, and the body mask as an image.

const LEAD = 0.1; // seconds of prediction to hide tracking lag (same as the games)

// Everyone the tracker can see, with all 33 pose points in screen pixels.
export function people(app) {
  const now = performance.now();
  const { body, tracker } = app;
  const out = [];
  for (const p of tracker.persons) {
    if (now - p.lastSeen > 700) continue;
    const lead = Math.min(LEAD, Math.max(0, (now - p.lastSeen) / 1000));
    const pts = p.pts.map((pt) => {
      const [x, y] = body.toScreen(pt.x + pt.vx * lead, pt.y + pt.vy * lead);
      return { x, y, vis: pt.vis, vx: pt.vx * body.dw, vy: pt.vy * body.dh };
    });
    const person = { id: p.id, pts, face: faceOf(pts) };
    out.push(person);
  }
  // Faces from the face finder (when a face filter asked for it). They are better
  // than the pose tracker's head points, and find people the pose tracker missed.
  if (tracker.wantFaces) {
    for (const d of tracker.faces) {
      if (now - d.lastSeen > 400) continue;
      const k = d.kp.map((q) => { const [x, y] = body.toScreen(q.x, q.y); return { x, y, vis: 1 }; });
      // keypoints: 0/1 eyes, 2 nose tip, 3 mouth, 4/5 ears
      const [bx0, by0] = body.toScreen(d.x, d.y);
      const f = makeFace(k[0], k[1], k[2], k[3], k[4], k[5], (d.w * body.dw));
      if (!f) continue;
      // Same person as a pose skeleton? Then give that skeleton this better face.
      let owner = null, bd = f.size * 0.8;
      for (const p of out) {
        if (!p.pts) continue;
        const n = p.pts[0];
        if (n.vis < 0.3) continue;
        const dd = Math.hypot(n.x - f.nose.x, n.y - f.nose.y);
        if (dd < bd && !p.faceFromFinder) { bd = dd; owner = p; }
      }
      if (owner) { owner.face = f; owner.faceFromFinder = true; }
      else out.push({ id: 1000 + d.id, pts: null, face: f, faceFromFinder: true });
    }
  }
  const xOf = (p) => (p.face ? p.face.cx : p.pts[0].x);
  out.sort((a, b) => xOf(a) - xOf(b));
  return out;
}

// A face from the pose points: centre between the eyes, head width, tilt.
// Landmarks: 0 nose, 2/5 eyes, 7/8 ears, 9/10 mouth corners.
export function faceOf(P) {
  if (P[0].vis < 0.5 || P[2].vis < 0.3 || P[5].vis < 0.3) return null;
  const mouth = P[9].vis > 0.3 && P[10].vis > 0.3 ? { x: (P[9].x + P[10].x) / 2, y: (P[9].y + P[10].y) / 2 } : null;
  return makeFace(P[2], P[5], P[0], mouth, P[7], P[8], 0);
}

// Build a face from two eyes, nose, mouth (or null) and two ears (vis < 0.3 = unseen).
export function makeFace(eyeA, eyeB, n, mouthPt, earA, earB, minSize) {
  // le = the eye on the right of the screen, re = on the left
  const [re, le] = eyeA.x < eyeB.x ? [eyeA, eyeB] : [eyeB, eyeA];
  const ex = (le.x + re.x) / 2, ey = (le.y + re.y) / 2;
  const eyeD = Math.hypot(le.x - re.x, le.y - re.y);
  const earD = earA.vis > 0.3 && earB.vis > 0.3 ? Math.hypot(earA.x - earB.x, earA.y - earB.y) : 0;
  // Head width: ear to ear, but never less than the eyes suggest (turned heads).
  const size = Math.max(earD, eyeD * 2.6, minSize, 20);
  let angle = Math.atan2(le.y - re.y, le.x - re.x);
  if (Math.abs(angle) > 1.0) angle = 0; // a bad frame: keep upright
  // Unit vectors across (right on screen) and down the face.
  const ax = Math.cos(angle), ay = Math.sin(angle);
  const dx = -ay, dy = ax;
  // Head centre sits a little below the eyes.
  const cx = ex + dx * size * 0.12, cy = ey + dy * size * 0.12;
  const mouth = mouthPt || { x: n.x + dx * size * 0.2, y: n.y + dy * size * 0.2 };
  return { ex, ey, cx, cy, size, angle, ax, ay, dx, dy, nose: n, le, re, mouth };
}

// Draw the mirrored camera picture in screen pixels, under whatever transform/clip is set.
export function drawVideo(ctx, app) {
  const { body, tracker } = app;
  ctx.save();
  ctx.translate(body.ox + body.dw, body.oy);
  ctx.scale(-1, 1);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(tracker.picture.source(), 0, 0, body.dw, body.dh);
  ctx.restore();
}

// A small mirrored copy of the camera picture, redrawn at most once per screen frame.
const small = { canvas: null, ctx: null, frame: -1 };
export function smallVideo(app, w) {
  const v = app.tracker.video;
  const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
  const h = Math.round(w * vh / vw);
  if (!small.canvas) { small.canvas = document.createElement('canvas'); small.ctx = small.canvas.getContext('2d', { willReadFrequently: true }); }
  const c = small.canvas;
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; small.frame = -1; }
  if (small.frame !== app.frameNo) {
    small.frame = app.frameNo;
    small.ctx.save();
    small.ctx.translate(w, 0);
    small.ctx.scale(-1, 1);
    small.ctx.drawImage(app.tracker.picture.source(), 0, 0, w, h);
    small.ctx.restore();
  }
  return small;
}

// The body mask (who is a person) as an image with alpha, soft edges.
const maskImg = { canvas: null, ctx: null, img: null, src: null };
export function maskCanvas(app, lo = 0.3, hi = 0.7) {
  const t = app.tracker;
  if (!maskImg.canvas) { maskImg.canvas = document.createElement('canvas'); maskImg.ctx = maskImg.canvas.getContext('2d'); }
  const c = maskImg.canvas;
  if (c.width !== t.gw || c.height !== t.gh) { c.width = t.gw; c.height = t.gh; maskImg.img = maskImg.ctx.createImageData(t.gw, t.gh); maskImg.src = null; }
  if (maskImg.src !== t.mask) {
    // tracker swaps mask arrays on each new result, so a new array means new data
    maskImg.src = t.mask;
    const d = maskImg.img.data, m = t.mask, k = 255 / (hi - lo);
    for (let i = 0; i < m.length; i++) {
      const a = (m[i] - lo) * k;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255;
      d[i * 4 + 3] = a < 0 ? 0 : a > 255 ? 255 : a;
    }
    maskImg.ctx.putImageData(maskImg.img, 0, 0);
  }
  return c;
}

// Cells on the edge of a body (person inside, not-person next to it), in screen px.
export function bodyEdges(app, step = 1) {
  const t = app.tracker, b = app.body, m = t.mask, gw = t.gw, gh = t.gh;
  const out = [];
  const sx = b.dw / gw, sy = b.dh / gh;
  for (let y = 1; y < gh - 1; y += step) {
    for (let x = 1; x < gw - 1; x += step) {
      const i = y * gw + x;
      if (m[i] < 0.5) continue;
      if (m[i - 1] < 0.5 || m[i + 1] < 0.5 || m[i - gw] < 0.5 || m[i + gw] < 0.5) {
        out.push({ x: b.ox + (x + 0.5) * sx, y: b.oy + (y + 0.5) * sy, motion: t.motion[i], nx: m[i - 1] - m[i + 1], ny: m[i - gw] - m[i + gw] });
      }
    }
  }
  return out;
}

export function ellipse(ctx, x, y, rx, ry, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, Math.PI * 2);
}

export function say(ctx, text, x, y, size, color = '#fff') {
  ctx.save();
  ctx.font = `800 ${size}px "Baloo 2", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.18;
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

export const EMOJI_FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
