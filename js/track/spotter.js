// The spotter: a second opinion on who is a person.
//
// The body outline model (selfie segmenter) was made for video calls and expects
// somebody in the picture, so in an empty room it happily outlines a sofa or a cat.
// The skeleton model sometimes sees a person in a chair too. So a third model, a
// general object finder that knows people from sofas, looks at the picture a few times
// a second and draws a box around each person. Only what it agrees with counts:
//  - a skeleton counts while the spotter sees a person there,
//  - the outline only counts in and around the spotter's boxes and those skeletons.
//
// If the spotter can't run, everything counts, as it did before there was one.
// Positions are 0..1 across the picture, mirrored like everything else.

const EVERY = 150;        // ms between looks, at least; a slow computer rests as long as a look takes
const LOOK_W = 480;       // width of the picture it looks at
const STALE = 4000;       // ms without an answer before we carry on without it

// How sure it has to be. Measured on photos of rooms: furniture seldom gets above 0.4,
// people nearly always do, but not in every pose, so somebody already seen is kept for less.
const SURE = 0.5;         // a person at first sight
const LIKELY = 0.42;      // a person when seen twice running
const MAYBE = 0.2;        // enough to keep a known person, or to back up a skeleton
export const SPOT_MIN = MAYBE;
const KEEP_BOX = 1000;    // ms a person's box stays after the spotter last saw them
const KEEP_BODY = 2500;   // ms a skeleton keeps counting after the spotter last agreed

export const BONES = [[0, 0], [11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [15, 19], [12, 14], [14, 16], [16, 20], [23, 25], [25, 27], [27, 31], [24, 26], [26, 28], [28, 32]];

const overlap = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h / (a.w * a.h + b.w * b.h - w * h) : 0;
};

export class Spotter {
  // look(picture, now) -> promise of [{x, y, w, h, score}] (0..1, not mirrored)
  constructor(look, makeCanvas) {
    this.look = look;
    this.canvas = makeCanvas(LOOK_W, 270);
    this.ctx = this.canvas.getContext('2d');
    this.boxes = [];        // [{x, y, w, h, score, person, lastSeen}]
    this.busy = false;
    this.nextLook = 0;
    this.lastAnswer = 0;
    this.askedAt = 0;
    this.ms = 0;
    this.failed = false;
  }

  // Is there a usable opinion? If not, everything counts.
  working(now) { return !this.failed && !(this.busy && now - this.askedAt > STALE); }

  // Start a look at this frame if it's time for one. The answer comes in later.
  offer(frame, vw, vh, now) {
    if (this.busy || this.failed || now < this.nextLook) return;
    const h = Math.round(LOOK_W * vh / vw);
    if (this.canvas.height !== h) this.canvas.height = h;
    this.ctx.drawImage(frame, 0, 0, LOOK_W, h);
    this.busy = true;
    this.askedAt = now;
    const t0 = performance.now();
    this.look(this.canvas, now).then((found) => {
      this.ms = performance.now() - t0;
      this.take(found.map((b) => ({ ...b, x: 1 - b.x - b.w })), now);
      this.nextLook = now + Math.max(EVERY, this.ms * 2);
    }).catch((e) => {
      console.warn('person finder stopped, carrying on without it', e);
      this.failed = true;
    }).finally(() => { this.busy = false; });
  }

  take(found, now) {
    const old = this.boxes.filter((b) => now - b.lastSeen < KEEP_BOX);
    this.boxes = [];
    for (const f of found.sort((a, b) => b.score - a.score)) {
      let was = null, best = 0.3;
      for (const o of old) { const k = o.taken ? 0 : overlap(o, f); if (k > best) { best = k; was = o; } }
      if (was) was.taken = true;
      const person = f.score >= SURE || (was && (was.person || (f.score >= LIKELY && was.score >= LIKELY)));
      this.boxes.push({ ...f, person: !!person, lastSeen: now });
    }
    for (const o of old) if (!o.taken && o.person) this.boxes.push(o);
  }

  // Does this skeleton (mirrored points) belong to a person? Remembers the answer for a while.
  agrees(person, now) {
    if (!this.working(now)) return true;
    const P = person.pts, x = (P[11].x + P[12].x) / 2, y = (P[11].y + P[12].y) / 2;
    for (const b of this.boxes) {
      if (x < b.x - 0.03 || x > b.x + b.w + 0.03 || y < b.y - 0.05 || y > b.y + b.h + 0.05) continue;
      b.person = true; // two models see somebody here
      person.agreedAt = now;
      break;
    }
    return now - (person.agreedAt ?? -Infinity) < KEEP_BODY;
  }

  // Fill gate (gw x gh, 0 or 1) with where bodies can be: around every box and skeleton.
  fillGate(gate, gw, gh, persons, aspect, now) {
    if (!this.working(now)) { gate.fill(1); return; }
    gate.fill(0);
    const open = (x0, y0, x1, y1) => {
      const a = Math.max(0, Math.floor(x0 * gw)), b = Math.min(gw, Math.ceil(x1 * gw));
      for (let y = Math.max(0, Math.floor(y0 * gh)), e = Math.min(gh, Math.ceil(y1 * gh)); y < e; y++) if (b > a) gate.fill(1, y * gw + a, y * gw + b);
    };
    for (const b of this.boxes) {
      if (!b.person) continue;
      // Room for the way someone can move before the next look.
      const m = 0.2 * Math.max(b.w, b.h / aspect / 2);
      open(b.x - m, b.y - b.h * 0.12, b.x + b.w + m, b.y + b.h * 1.12);
    }
    // Skeletons are newer than the boxes, so they cover fast arms and legs.
    for (const { pts: P } of persons) {
      const wide = Math.hypot(P[11].x - P[12].x, (P[11].y - P[12].y) / aspect);
      const tall = Math.hypot((P[11].x + P[12].x - P[23].x - P[24].x) / 2, (P[11].y + P[12].y - P[23].y - P[24].y) / 2 / aspect);
      const size = Math.max(0.03, wide, tall * 0.6);
      for (const [a, b] of BONES) {
        const p = P[a], q = P[b];
        if (p.vis < 0.3 || q.vis < 0.3) continue;
        const m = size * (a === 0 ? 0.9 : 0.4);
        open(Math.min(p.x, q.x) - m, Math.min(p.y, q.y) - m * aspect, Math.max(p.x, q.x) + m, Math.max(p.y, q.y) + m * aspect);
      }
    }
  }
}
