// Who is playing, when there are more people in the room than players.
//
// Players join by holding a hand up. Everybody else is a bystander: they are treated
// like furniture. The roster follows each player from then on, also when they drop out
// of view for a while, and tells which parts of the body mask belong to players.

import { BONES } from '../track/spotter.js';

const HOLD = 0.8;          // seconds a hand must be up to join
const FRESH = 700;         // ms a skeleton counts after it was last seen
const LOST = 3200;         // ms after which a missing player may come back as "somebody new" (longer than People remembers)
const SAME_CLOTHES = 0.2;  // most the clothes' colour may differ (0..1) for that
const NEAR_BOX = 0.35;     // how far (part of the picture) a player can be from where they were last seen

const middle = (P) => ({ x: (P[11].x + P[12].x + P[23].x + P[24].x) / 4, y: (P[11].y + P[12].y + P[23].y + P[24].y) / 4 });
const chest = (P) => ({ x: (P[11].x + P[12].x) / 2, y: (P[11].y + P[12].y) / 2 });
const inBox = (b, x, y, m = 0) => x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m;

export class Roster {
  constructor(people) {
    this.people = people;    // the People list of the game: one entry per person in view
    this.players = [];       // [{ n, pl, colour, at, lastSeen }]
    this.done = false;       // everybody has joined, the game is on
    this.sinceJoin = 0;
    this.raising = false;    // a hand is going up right now
  }

  // Forget who was playing and ask again.
  open() {
    for (const { pl } of this.players) pl.data.player = 0;
    for (const pl of this.people.players.values()) pl.data.raise = 0;
    this.players = [];
    this.done = false;
    this.sinceJoin = 0;
  }

  isPlayer(pl) { return !!pl.data.player; }
  get visible() { return this.people.list.filter((pl) => pl.data.player); }

  // The waiting room. Returns whoever joined just now.
  welcome(app, dt) {
    const joined = [];
    this.raising = false;
    for (const pl of this.people.list) {
      const d = pl.data, person = app.tracker.persons.find((p) => p.id === pl.id);
      if (!person || d.player) continue;
      const P = person.pts;
      const up = [15, 16].some((i) => P[i].vis > 0.5 && P[i].y < P[0].y && app.body.toScreen(0, P[i].y)[1] < pl.nose[1] - pl.sw * 0.1);
      d.raise = Math.max(0, Math.min(1, (d.raise || 0) + (up ? dt / HOLD : -dt * 2)));
      if (up) this.raising = true;
      if (d.raise < 1) continue;
      const n = this.players.length + 1;
      d.player = n;
      this.players.push({ n, pl, colour: null, at: middle(P), lastSeen: performance.now() });
      joined.push(pl);
    }
    this.sinceJoin = joined.length || this.raising ? 0 : this.sinceJoin + dt;
    return joined;
  }

  // Every frame: where the players are now, and is somebody new a player coming back?
  follow(app) {
    const { tracker } = app, now = performance.now();
    const list = this.people.list;
    for (const r of this.players) {
      if (!list.includes(r.pl)) continue;
      const person = tracker.persons.find((p) => p.id === r.pl.id);
      if (!person) continue;
      r.at = middle(person.pts);
      r.lastSeen = now;
      if (person.lastSeen === tracker.lastResult && r.measured !== tracker.lastResult) {
        r.measured = tracker.lastResult;
        const c = clothes(tracker, person.pts);
        if (c) r.colour = r.colour ? r.colour.map((v, i) => v * 0.95 + c[i] * 0.05) : c;
      }
    }
    // Only people who turned up after the player went can be that player.
    const pairs = [];
    for (const r of this.players) {
      if (now - r.lastSeen < LOST) continue;
      for (const pl of list) {
        if (pl.data.player || pl.born < r.lastSeen) continue;
        const person = tracker.persons.find((p) => p.id === pl.id);
        const c = person && clothes(tracker, person.pts);
        const differ = c && r.colour ? Math.hypot(...c.map((v, i) => v - r.colour[i])) / 441 : 0.1;
        if (differ < SAME_CLOTHES) pairs.push({ r, pl, differ });
      }
    }
    for (const { r, pl } of pairs.sort((a, b) => a.differ - b.differ)) {
      if (pl.data.player || now - r.lastSeen < LOST) continue;
      pl.data.player = r.n;
      r.pl = pl;
      r.lastSeen = now;
    }
  }

  // Which parts of the picture are players? Returns null if there is nobody else in
  // view (then the whole mask counts), or a test of a spot in the picture (0..1).
  owner(tracker) {
    const now = performance.now();
    const playing = new Set(this.visible.map((pl) => pl.id));
    const ours = [], others = [];
    for (const p of tracker.persons) if (now - p.lastSeen < FRESH) (playing.has(p.id) ? ours : others).push(p);

    // People the skeleton tracker misses can still have a box from the person finder.
    // It is a missing player if one was last seen around there, else a bystander.
    const mine = [], theirs = [];
    const missing = this.players.filter((r) => !playing.has(r.pl.id));
    for (const b of tracker.spots) {
      if (!b.person || [...ours, ...others].some(({ pts }) => { const c = chest(pts); return inBox(b, c.x, c.y, 0.03); })) continue;
      const far = (r) => Math.hypot(r.at.x - b.x - b.w / 2, r.at.y - b.y - b.h / 2);
      const r = missing.sort((x, y) => far(x) - far(y))[0];
      if (r && far(r) < NEAR_BOX) { mine.push(b); missing.shift(); } else theirs.push(b);
    }
    if (!others.length && !theirs.length) return null;

    const aspect = (tracker.video.videoWidth || 16) / (tracker.video.videoHeight || 9);
    const near = nearness(ours, aspect), nearOther = nearness(others, aspect);
    return (x, y) => {
      const d = near(x, y);
      if (d <= 1 && d <= nearOther(x, y)) return d < 0.6 || !theirs.some((b) => inBox(b, x, y));
      return d > 1 && mine.some((b) => inBox(b, x, y)) && nearOther(x, y) > 1 && !theirs.some((b) => inBox(b, x, y));
    };
  }

  // Is a player in view, as far as anyone can tell?
  get anyone() { return this.visible.length > 0; }
}

// How close a spot is to the nearest of these skeletons: up to 1 is on the body.
// Reach is wide around the head and trunk and narrower along arms and legs.
function nearness(persons, aspect) {
  const bones = [];
  for (const { pts: P } of persons) {
    const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, (ay - by) / aspect);
    const wide = dist(P[11].x, P[11].y, P[12].x, P[12].y), c = chest(P);
    const tall = dist(c.x, c.y, (P[23].x + P[24].x) / 2, (P[23].y + P[24].y) / 2);
    const size = Math.max(0.03, wide, tall * 0.6);
    for (const [a, b] of BONES) {
      if (P[a].vis < 0.3 || P[b].vis < 0.3) continue;
      const reach = size * (a === 0 ? 0.85 : a >= 11 && b <= 24 && (b === 12 || b >= 23) ? 0.6 : 0.4);
      const ax = P[a].x, ay = P[a].y / aspect;
      const dx = P[b].x - ax, dy = P[b].y / aspect - ay;
      bones.push({ ax, ay, dx, dy, l2: dx * dx + dy * dy || 1, k: 1 / (reach * reach) });
    }
  }
  return (x, y) => {
    let best = Infinity;
    y /= aspect;
    for (const b of bones) {
      const px = x - b.ax, py = y - b.ay;
      const t = Math.max(0, Math.min(1, (px * b.dx + py * b.dy) / b.l2));
      const ex = px - b.dx * t, ey = py - b.dy * t;
      const d = (ex * ex + ey * ey) * b.k;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
}

// Average colour of the chest, from the tracker's small copy of the picture.
function clothes(tracker, P) {
  const px = tracker.framePx, w = tracker.frameW, h = tracker.frameH;
  if (!px || P[11].vis < 0.5 || P[12].vis < 0.5) return null;
  const c = chest(P), drop = Math.hypot(P[11].x - P[12].x, 0) * w / h;
  let r = 0, g = 0, b = 0, n = 0;
  for (const a of [0.3, 0.5, 0.7]) for (const d of [0.3, 0.6, 0.9]) {
    const x = Math.round((P[11].x + (P[12].x - P[11].x) * a) * w), y = Math.round((c.y + drop * d) * h);
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const i = (y * w + x) * 4;
    r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
  }
  return n >= 3 ? [r / n, g / n, b / n] : null;
}
