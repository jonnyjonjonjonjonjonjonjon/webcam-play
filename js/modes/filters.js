// Filters: a menu of camera filters (faces, bodies, and whole-picture looks).
// Opens on its own picker; ⏭️ goes to the next filter and 🏠 back to the picker.

import { people } from '../filters/util.js';
import { makeAnimals, makeFunhouse, makeFaceSwap } from '../filters/faces.js';
import { makeSkeleton, makeElements } from '../filters/bodies.js';
import { makeHeat, makeComic, makeKaleido, makeMirror, makeBackdrop } from '../filters/looks.js';

const params = new URLSearchParams(location.search);

export const filters = {
  id: 'filters',
  title: 'Filters',
  menuTitle: 'Filters',
  icon: '🎭',
  color: '#ff9f1c',
  hint: 'Pick a filter!',

  init(app) {
    this.app = app;
    if (!this.list) {
      this.list = [makeAnimals(), makeFunhouse(), makeSkeleton(), makeElements(), makeHeat(), makeComic(),
        makeBackdrop(), makeKaleido(), makeMirror(), makeFaceSwap()];
    }
    this.ready = new Set();
    this.cur = null;
    this.ppl = [];
    const want = this.list.find((f) => f.id === params.get('filter'));
    if (want) this.show(want);
  },

  // Dim the camera picture behind the picker; filters choose their own.
  get videoDim() { return this.cur ? this.cur.videoDim ?? 0 : 0.22; },

  menu() { return this.cur ? null : this.list; },
  menuHint(app) {
    if (!app.tracker.cameraOn) return 'Filters need the camera: press Start and allow it';
    return 'Hold your hand over a filter to try it on';
  },

  pick(f) { this.show(f); },

  show(f) {
    if (!this.ready.has(f)) { f.init(this.app); this.ready.add(f); }
    this.cur = f;
    // The face finder costs a little, so it only runs for the face filters.
    this.app.tracker.wantFaces = !!f.faces;
    this.app.tracker.wantMesh = !!f.mesh;
    this.app.tracker.wantSnap = !!f.snap;
    this.app.fx.clear();
    this.app.say(f.hint);
    this.app.layoutTargets();
  },

  // 🏠 from a filter goes back to the filter picker; from the picker, home.
  home() {
    if (!this.cur) return false;
    this.cur = null;
    this.app.tracker.wantFaces = false;
    this.app.tracker.wantMesh = false;
    this.app.tracker.wantSnap = false;
    this.app.layoutTargets();
    return true;
  },

  next() {
    const i = this.cur ? this.list.indexOf(this.cur) : -1;
    this.show(this.list[(i + 1) % this.list.length]);
    return true;
  },

  // Style buttons for the current filter (shown along the bottom; keys 1-9 too).
  buttons() { return this.cur && this.cur.styles ? this.cur.styles : null; },
  buttonActive(i) { return this.cur && this.cur.styleIndex && this.cur.styleIndex() === i; },
  choose(i) {
    const f = this.cur;
    if (!f || !f.styles || !f.styles[i]) return false;
    f.setStyle(i);
    this.app.say(`${f.styles[i].icon} ${f.styles[i].label}`);
    return true;
  },

  key(k) {
    if (this.cur && /^[1-9]$/.test(k)) { this.choose(+k - 1); return true; } // not game keys while in a filter
    if (k === 'arrowright') this.next();
    else if (k === 'arrowleft') {
      const i = this.cur ? this.list.indexOf(this.cur) : 0;
      this.show(this.list[(i - 1 + this.list.length) % this.list.length]);
    } else return false;
    return true;
  },

  onShockwave(x, y) { if (this.cur && this.cur.onShockwave) this.cur.onShockwave(x, y); },

  exit(app) { app.tracker.wantFaces = app.tracker.wantMesh = app.tracker.wantSnap = false; },

  update(dt, app) {
    if (!this.cur) return;
    this.ppl = people(app);
    this.cur.update(dt, app, this.ppl);
  },

  draw(ctx, app) {
    if (!this.cur) return;
    ctx.save();
    this.cur.draw(ctx, app);
    ctx.restore();
    if (app.tracker.ready && !this.ppl.length && this.needsPeople()) {
      const { W, H } = app;
      ctx.save();
      ctx.font = `700 ${H * 0.045}px "Baloo 2", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(255,255,255,${0.6 + 0.3 * Math.sin(performance.now() / 400)})`;
      ctx.fillText('Step in front of the camera!', W / 2, H * 0.5);
      ctx.restore();
    }
  },

  needsPeople() { return ['animals', 'funhouse', 'skeleton', 'faceswap'].includes(this.cur.id); },
};
