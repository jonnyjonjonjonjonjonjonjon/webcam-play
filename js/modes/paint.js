// Light painting: all movement leaves a coloured trail. The colour slowly cycles
// through the rainbow, so going over the same space later leaves a different
// colour. A clap wipes it.

export const paint = {
  id: 'paint',
  title: 'Light painting',
  icon: '🌈',
  color: '#b5179e',
  hint: 'Move to paint with light. Clap to wipe it clean!',
  handLights: true,
  videoDim: 0.75,

  init(app) {
    this.app = app;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.motionCanvas = document.createElement('canvas');
    this.mctx = this.motionCanvas.getContext('2d');
    this.t = 0;
    this.wipe = 0;
    this.prevHands = new Map();
    this.resize(app.W, app.H);
  },

  resize(W, H) {
    const old = this.canvas.width ? this.canvas : null;
    let copy = null;
    if (old) { copy = document.createElement('canvas'); copy.width = old.width; copy.height = old.height; copy.getContext('2d').drawImage(old, 0, 0); }
    this.canvas.width = W; this.canvas.height = H;
    if (copy) this.ctx.drawImage(copy, 0, 0, W, H);
  },

  update(dt, app) {
    const { body } = app;
    this.t += dt;
    const hue = (this.t * 25) % 360;
    const ctx = this.ctx;

    if (this.wipe > 0) {
      this.wipe -= dt;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.globalCompositeOperation = 'source-over';
      if (this.wipe <= 0) ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }

    // Body movement: paint where the silhouette changed.
    const tr = app.tracker;
    if (tr.ready) {
      const gw = tr.gw, gh = tr.gh;
      if (this.motionCanvas.width !== gw) { this.motionCanvas.width = gw; this.motionCanvas.height = gh; this.img = this.mctx.createImageData(gw, gh); }
      const d = this.img.data;
      const [r, g, b] = hsl(hue);
      for (let i = 0; i < gw * gh; i++) {
        const m = tr.motion[i] * tr.mask[i];
        const a = m > 0.25 ? Math.min(1, (m - 0.25) * 2.5) : 0;
        d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = a * 200;
      }
      this.mctx.putImageData(this.img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.motionCanvas, body.ox, body.oy, body.dw, body.dh);
    }

    // Hands leave bright strokes.
    ctx.lineCap = 'round';
    const seen = new Set();
    for (const h of body.hands) {
      seen.add(h.id);
      const p = this.prevHands.get(h.id);
      if (p && Math.hypot(h.x - p.x, h.y - p.y) < app.H * 0.25) {
        const w = app.H * (0.012 + Math.min(0.025, h.speed / 60000));
        ctx.strokeStyle = `hsla(${hue},100%,60%,0.9)`;
        ctx.lineWidth = w;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(h.x, h.y); ctx.stroke();
        ctx.strokeStyle = `hsla(${hue},100%,90%,0.9)`;
        ctx.lineWidth = w * 0.35;
        ctx.stroke();
      }
      this.prevHands.set(h.id, { x: h.x, y: h.y });
    }
    for (const k of [...this.prevHands.keys()]) if (!seen.has(k)) this.prevHands.delete(k);
  },

  onShockwave() { this.wipe = 0.5; },

  draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(this.canvas, 0, 0);
    ctx.restore();
  },
};

function hsl(h) {
  const f = (n) => { const k = (n + h / 30) % 12; return 255 * (0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return [f(0) | 0, f(8) | 0, f(4) | 0];
}
