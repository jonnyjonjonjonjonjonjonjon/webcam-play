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
  out.sort((a, b) => a.pts[0].x - b.pts[0].x);
  return out;
}

// A face from the pose points: centre between the eyes, head width, tilt.
// Landmarks: 0 nose, 2/5 eyes, 7/8 ears, 9/10 mouth corners.
export function faceOf(P) {
  const n = P[0], le = P[2], re = P[5];
  if (n.vis < 0.5 || le.vis < 0.3 || re.vis < 0.3) return null;
  // Screen is mirrored, so the person's right eye (5) is on the left.
  const ex = (le.x + re.x) / 2, ey = (le.y + re.y) / 2;
  const eyeD = Math.hypot(le.x - re.x, le.y - re.y);
  const earD = P[7].vis > 0.3 && P[8].vis > 0.3 ? Math.hypot(P[7].x - P[8].x, P[7].y - P[8].y) : 0;
  // Head width: ear to ear, but never less than the eyes suggest (turned heads).
  const size = Math.max(earD, eyeD * 2.6, 20);
  let angle = Math.atan2(le.y - re.y, le.x - re.x);
  if (Math.abs(angle) > 1.2) angle = 0; // eyes swapped by a bad frame: keep upright
  // Unit vectors across (right on screen) and down the face.
  const ax = Math.cos(angle), ay = Math.sin(angle);
  const dx = -ay, dy = ax;
  // Head centre sits a little below the eyes.
  const cx = ex + dx * size * 0.12, cy = ey + dy * size * 0.12;
  const mouth = P[9].vis > 0.3 && P[10].vis > 0.3 ? { x: (P[9].x + P[10].x) / 2, y: (P[9].y + P[10].y) / 2 } : { x: n.x + dx * size * 0.2, y: n.y + dy * size * 0.2 };
  return { ex, ey, cx, cy, size, angle, ax, ay, dx, dy, nose: n, le, re, mouth };
}

// Draw the mirrored camera picture in screen pixels, under whatever transform/clip is set.
export function drawVideo(ctx, app) {
  const { body, tracker } = app;
  ctx.save();
  ctx.translate(body.ox + body.dw, body.oy);
  ctx.scale(-1, 1);
  ctx.drawImage(tracker.video, 0, 0, body.dw, body.dh);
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
    small.ctx.drawImage(v, 0, 0, w, h);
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
