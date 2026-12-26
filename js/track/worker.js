// Runs the tracking engine in the background, so drawing never waits for it.
//
// This is a classic worker (not a module one) because MediaPipe loads its own
// code with importScripts, which module workers don't have.
//
// Messages in:  {type:'load', opts} {type:'frame', frame, now, wants} {type:'group', on} {type:'close'}
// Messages out: {type:'loaded'} {type:'result', r} {type:'broken', reason}
//
// In big group mode it starts helpers: this same file again, each tracking up to 4 tiles.
// Another helper runs the person finder (spotter.js), another the close-ups (closeup.js).
// Helper messages in: {type:'tiles', opts, kind, count, n} {type:'tile', slot, frame, now, n}
//                     {type:'spotter', n} {type:'spot', frame, now, n}
// and out: {n, answer} or {type:'broken', reason}

'use strict';

// The app promises that nothing leaves the computer. MediaPipe reports usage
// statistics to Google; keep every request on our own site instead.
const realFetch = self.fetch.bind(self);
self.fetch = (what, init) => {
  const url = new URL(typeof what === 'string' || what instanceof URL ? what : what.url, self.location.href);
  if (url.origin !== self.location.origin && url.protocol !== 'blob:' && url.protocol !== 'data:') {
    return Promise.reject(new TypeError('blocked: ' + url.origin));
  }
  return realFetch(what, init);
};

let engine = null;
const broken = (reason) => self.postMessage({ type: 'broken', reason: String(reason) });

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      const { TrackEngine } = await import('./engine.js');
      const e = new TrackEngine({ ...data.opts, helpers: true }, broken);
      await e.load();
      engine = e;
      self.postMessage({ type: 'loaded' });
    } else if (data.type === 'frame') {
      const { frame, now, wants } = data;
      engine.wantFaces = wants.faces;
      engine.wantMesh = wants.mesh;
      engine.wantAll = wants.all;
      const r = await engine.process(frame, now);
      const list = [r.mask.buffer, r.motion.buffer, r.fineMask.buffer, r.framePx.buffer, ...r.persons.map((p) => p.d.buffer)];
      frame.close();
      self.postMessage({ type: 'result', r }, list);
    } else if (data.type === 'group') {
      if (engine) await engine.setGroupMode(data.on);
    } else if (data.type === 'tiles') {
      const { TrackEngine } = await import('./engine.js');
      engine = new TrackEngine(data.opts, broken);
      self.postMessage({ n: data.n, answer: await engine.loadTiles(data.kind, data.count) });
    } else if (data.type === 'tile') {
      const res = engine.tiles[data.slot].lm.detectForVideo(data.frame, data.now);
      data.frame.close();
      self.postMessage({ n: data.n, answer: res.landmarks || [] });
    } else if (data.type === 'spotter') {
      const { TrackEngine } = await import('./engine.js');
      engine = new TrackEngine({}, broken);
      await engine.makeFinder();
      self.postMessage({ n: data.n, answer: true });
    } else if (data.type === 'spot') {
      const answer = engine.findPeople(data.frame, data.now);
      data.frame.close();
      self.postMessage({ n: data.n, answer });
    } else if (data.type === 'close') {
      if (engine) engine.close();
      self.close();
    }
  } catch (e) {
    broken((e && e.message) || e);
  }
};
