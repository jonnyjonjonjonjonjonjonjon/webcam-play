// Close-ups: find the people the skeleton tracker misses.
//
// Looking at the whole picture, the skeleton tracker often finds only one or two of the
// people in it. The person finder (spotter.js) sees the others, so each of them gets a
// skeleton tracker of their own that looks at just their part of the picture. It runs in
// a helper worker, only for games that need to know everybody (wantAll), and does
// nothing while the normal tracker finds everyone.
//
// Positions are 0..1 across the picture, not mirrored.

export const CLOSE_UPS = 3;  // most people it can follow at once
const SIZE = 384;            // pixels, square
const ROOM = 1.35;           // how much bigger than the person the square is
const GIVE_UP = 1500;        // ms without finding anybody in a close-up
const DOUBLE = 12;           // frames the normal tracker must have the person too before letting go
const PATIENCE = 1500;       // ms to wait for an answer

const chest = (P) => [(P[11].x + P[12].x) / 2, (P[11].y + P[12].y) / 2];
const holds = (b, [x, y], m = 0.02) => x > b.x - m && x < b.x + b.w + m && y > b.y - m && y < b.y + b.h + m;

// Two skeletons of the same body?
export function sameBody(P, K) {
  const sw = Math.max(0.02, Math.hypot(P[11].x - P[12].x, P[11].y - P[12].y));
  const d = (i) => Math.hypot(P[i].x - K[i].x, P[i].y - K[i].y);
  return (d(0) + d(11) + d(12)) / 3 < sw * 0.6;
}

export class CloseUps {
  // helper: detect(slot, picture, now) -> promise of skeletons
  constructor(helper, makeCanvas) {
    this.helper = helper;
    this.failed = false;
    this.slots = Array.from({ length: CLOSE_UPS }, () => {
      const canvas = makeCanvas(SIZE, SIZE);
      return { canvas, ctx: canvas.getContext('2d'), box: null, seen: 0, double: 0, found: null };
    });
  }

  // Skeletons found in the close-ups of this frame.
  async look(frame, vw, vh, now) {
    const used = this.slots.filter((s) => s.box);
    if (!used.length || this.failed) return [];
    const asks = used.map((s) => {
      const b = s.box, side = Math.max(b.w * vw, b.h * vh) * ROOM;
      const x = (b.x + b.w / 2) * vw - side / 2, y = (b.y + b.h / 2) * vh - side / 2;
      s.ctx.fillRect(0, 0, SIZE, SIZE); // black where the square sticks out of the picture
      s.ctx.drawImage(frame, x, y, side, side, 0, 0, SIZE, SIZE);
      return this.helper.detect(this.slots.indexOf(s), s.canvas.transferToImageBitmap(), now).then((list) => list.map((lms) => (
        lms.map((l) => ({ x: (x + l.x * side) / vw, y: (y + l.y * side) / vh, visibility: l.visibility })))));
    });
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('close-ups too slow')), PATIENCE); });
    try {
      const answers = await Promise.race([Promise.all(asks), late]);
      used.forEach((s, i) => {
        // A close-up can show somebody else as well: take the one in the middle of it.
        const [cx, cy] = [s.box.x + s.box.w / 2, s.box.y + s.box.h / 2];
        const off = (P) => { const [x, y] = chest(P); return Math.hypot(x - cx, (y - cy) * vh / vw); };
        s.found = answers[i].filter((P) => (P[0].visibility + P[11].visibility + P[12].visibility) / 3 > 0.35 && holds(s.box, chest(P), 0.03))
          .sort((a, b) => off(a) - off(b))[0] || null;
        if (s.found) s.seen = now;
      });
      return used.map((s) => s.found).filter(Boolean);
    } catch (e) {
      console.warn('close-ups stopped, carrying on without them', e);
      this.failed = true;
      return [];
    } finally { clearTimeout(timer); }
  }

  // After a frame: who needs a close-up next time? main: skeletons from the normal tracker;
  // boxes: the person finder's people.
  plan(main, boxes, now) {
    for (const s of this.slots) {
      if (!s.box) continue;
      s.double = s.found && main.some((P) => sameBody(P, s.found)) ? s.double + 1 : 0;
      const twice = s.found && this.slots.some((o) => o !== s && o.box && o.found && this.slots.indexOf(o) < this.slots.indexOf(s) && sameBody(o.found, s.found));
      if (s.double > DOUBLE || twice || now - s.seen > GIVE_UP) { s.box = s.found = null; continue; }
      if (s.found) {
        // Follow the skeleton: it is newer than the finder's box.
        const P = s.found.filter((p) => p.visibility > 0.3);
        const x0 = Math.min(...P.map((p) => p.x)), x1 = Math.max(...P.map((p) => p.x)), y0 = Math.min(...P.map((p) => p.y)), y1 = Math.max(...P.map((p) => p.y));
        const goal = { x: x0, y: y0 - (y1 - y0) * 0.1, w: x1 - x0, h: (y1 - y0) * 1.1 };
        for (const k of ['x', 'y', 'w', 'h']) s.box[k] += (goal[k] - s.box[k]) * 0.4;
      }
    }
    const have = [...main, ...this.slots.map((s) => s.found).filter(Boolean)].map(chest);
    for (const b of boxes) {
      if (have.some((c) => holds(b, c))) continue;
      const near = this.slots.find((s) => s.box && holds(s.box, [b.x + b.w / 2, b.y + b.h / 2]));
      if (near) { if (!near.found) near.box = { ...b }; continue; }
      const free = this.slots.find((s) => !s.box);
      if (free) Object.assign(free, { box: { ...b }, seen: now, double: 0, found: null });
    }
  }

  close() { this.helper.close(); }
}
