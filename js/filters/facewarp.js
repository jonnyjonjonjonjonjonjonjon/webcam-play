// Face warp for Face swap: draws one face's picture onto another face, triangle
// by triangle over the 468-point face mesh, using WebGL. Every mesh point of the
// source face lands exactly on the same point of the other face, so the face is
// the right size and shape. Each point also has a fade (0 at the outline and up
// the forehead) so no hair, ears or background come along, and the colour is
// nudged to match the skin tone underneath.

const N = 468; // mesh points used (the extra 10 iris points are left out)

// Face outline, in order round the face (MediaPipe face mesh indices).
export const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
  152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
// Skin points for matching skin tone: cheeks, nose, chin, middle of the forehead.
const SKIN = [50, 280, 101, 330, 205, 425, 4, 195, 199, 151, 9, 117, 346];

const VS = `
attribute vec2 p; attribute vec2 uv; attribute float a;
uniform vec2 res;
varying vec2 vUv; varying float vA;
void main() {
  vUv = uv; vA = a;
  gl_Position = vec4(p.x / res.x * 2.0 - 1.0, 1.0 - p.y / res.y * 2.0, 0.0, 1.0);
}`;
const FS = `
precision mediump float;
uniform sampler2D tex; uniform vec3 gain;
varying vec2 vUv; varying float vA;
void main() {
  vec3 c = texture2D(tex, vUv).rgb * gain;
  gl_FragColor = vec4(c * vA, vA);
}`;

export class FaceWarp {
  constructor() {
    this.canvas = document.createElement('canvas');
    const gl = this.canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.gl = gl;
    if (!gl) return;
    this.canvas.addEventListener('webglcontextlost', () => { this.lost = true; });
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { this.gl = null; return; }
    gl.useProgram(prog);
    this.loc = {
      p: gl.getAttribLocation(prog, 'p'), uv: gl.getAttribLocation(prog, 'uv'), a: gl.getAttribLocation(prog, 'a'),
      res: gl.getUniformLocation(prog, 'res'), gain: gl.getUniformLocation(prog, 'gain'),
    };
    this.bufP = gl.createBuffer(); this.bufUV = gl.createBuffer(); this.bufA = gl.createBuffer(); this.bufI = gl.createBuffer();
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.pos = new Float32Array(N * 2);
    this.uv = new Float32Array(N * 2);
    this.tiny = document.createElement('canvas');
    this.tiny.width = 160; this.tiny.height = 90;
    this.tinyCtx = this.tiny.getContext('2d', { willReadFrequently: true });
  }

  get ok() { return !!this.gl; }

  // The triangles and fades are worked out once, from the first face seen.
  setup(mesh) {
    const P = [];
    for (let i = 0; i < N; i++) P.push({ x: mesh[i * 2], y: mesh[i * 2 + 1] });
    // Turn the face upright (eyes level) so "up the forehead" means something.
    const re = P[33], le = P[263];
    const ang = Math.atan2(le.y - re.y, le.x - re.x), ca = Math.cos(-ang), sa = Math.sin(-ang);
    const U = P.map((q) => ({ x: q.x * ca - q.y * sa, y: q.x * sa + q.y * ca }));
    const tris = delaunay(U);
    this.count = tris.length;
    const gl = this.gl;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufI);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(tris), gl.STATIC_DRAW);
    // Fade: 1 in the middle of the face, 0 at the outline, and 0 above the forehead
    // (hairlines and fringes differ from person to person).
    let cx = 0, cy = 0;
    for (const q of U) { cx += q.x; cy += q.y; }
    cx /= N; cy /= N;
    const oval = OVAL.map((i) => ({ a: Math.atan2(U[i].y - cy, U[i].x - cx), r: Math.hypot(U[i].x - cx, U[i].y - cy) })).sort((p, q) => p.a - q.a);
    const ovalR = (a) => {
      for (let k = 0; k < oval.length; k++) {
        const p = oval[k], q = oval[(k + 1) % oval.length];
        const qa = k === oval.length - 1 ? q.a + Math.PI * 2 : q.a;
        let aa = a; if (aa < p.a) aa += Math.PI * 2;
        if (aa >= p.a && aa <= qa) return p.r + (q.r - p.r) * ((aa - p.a) / (qa - p.a || 1));
      }
      return oval[0].r;
    };
    const brow = (U[105].y + U[334].y) / 2, top = U[10].y;
    const cut = brow - (brow - top) * 0.45; // a little under half way up the forehead
    const band = (brow - top) * 0.3;
    const alpha = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const q = U[i];
      const r = Math.hypot(q.x - cx, q.y - cy) / ovalR(Math.atan2(q.y - cy, q.x - cx));
      let al = Math.max(0, Math.min(1, (0.9 - r) / 0.16));
      al *= Math.max(0, Math.min(1, (q.y - cut) / band));
      alpha[i] = al;
    }
    for (const i of OVAL) alpha[i] = 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufA);
    gl.bufferData(gl.ARRAY_BUFFER, alpha, gl.STATIC_DRAW);
    this.ready = true;
  }

  // Start a frame: size the canvas to the screen and upload the still camera frame.
  begin(W, H, snap) {
    const gl = this.gl, c = this.canvas;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, snap);
    gl.uniform2f(this.loc.res, W, H);
    this.tinyCtx.drawImage(snap, 0, 0, 160, 90);
    this.px = this.tinyCtx.getImageData(0, 0, 160, 90).data;
  }

  // Average skin colour of a mesh (normalized mirrored coordinates).
  skin(mesh) {
    let r = 0, g = 0, b = 0;
    for (const i of SKIN) {
      const x = Math.max(0, Math.min(159, ((1 - mesh[i * 2]) * 160) | 0));
      const y = Math.max(0, Math.min(89, (mesh[i * 2 + 1] * 90) | 0));
      const k = (y * 160 + x) * 4;
      r += this.px[k]; g += this.px[k + 1]; b += this.px[k + 2];
    }
    const n = SKIN.length;
    return [r / n + 1, g / n + 1, b / n + 1];
  }

  // Draw the src face (its own pixels) at the dst face's points.
  // toScreen maps normalized mirrored coords to screen px. flip: turn it upside down.
  face(src, dst, toScreen, flip = false) {
    const gl = this.gl, pos = this.pos, uv = this.uv;
    let fx = 0, fy = 0;
    if (flip) { const a = toScreen(dst[168 * 2], dst[168 * 2 + 1]), b = toScreen(dst[4 * 2], dst[4 * 2 + 1]); fx = a[0] + b[0]; fy = a[1] + b[1]; }
    for (let i = 0; i < N; i++) {
      const [x, y] = toScreen(dst[i * 2], dst[i * 2 + 1]);
      pos[i * 2] = flip ? fx - x : x; pos[i * 2 + 1] = flip ? fy - y : y;
      uv[i * 2] = 1 - src[i * 2]; uv[i * 2 + 1] = src[i * 2 + 1]; // the still frame is not mirrored
    }
    // match skin tone: the source face's colour, scaled toward the face it lands on
    const s = this.skin(src), d = flip ? s : this.skin(dst);
    const lim = (v) => Math.max(0.75, Math.min(1.35, v));
    gl.uniform3f(this.loc.gain, lim(d[0] / s[0]), lim(d[1] / s[1]), lim(d[2] / s[2]));
    const bind = (buf, loc, size, data) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      if (data) gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    bind(this.bufP, this.loc.p, 2, pos);
    bind(this.bufUV, this.loc.uv, 2, uv);
    bind(this.bufA, this.loc.a, 1, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufI);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0);
  }
}

// Delaunay triangulation (Bowyer-Watson). Returns a flat list of point indices.
function delaunay(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const d = Math.max(maxX - minX, maxY - minY) * 20, mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  const P = pts.concat([{ x: mx - d, y: my - d }, { x: mx + d, y: my - d }, { x: mx, y: my + d }]);
  const n = pts.length;
  const circ = (a, b, c) => {
    const A = P[a], B = P[b], C = P[c];
    const D = 2 * (A.x * (B.y - C.y) + B.x * (C.y - A.y) + C.x * (A.y - B.y)) || 1e-12;
    const ux = ((A.x * A.x + A.y * A.y) * (B.y - C.y) + (B.x * B.x + B.y * B.y) * (C.y - A.y) + (C.x * C.x + C.y * C.y) * (A.y - B.y)) / D;
    const uy = ((A.x * A.x + A.y * A.y) * (C.x - B.x) + (B.x * B.x + B.y * B.y) * (A.x - C.x) + (C.x * C.x + C.y * C.y) * (B.x - A.x)) / D;
    return { a, b, c, x: ux, y: uy, r2: (A.x - ux) ** 2 + (A.y - uy) ** 2 };
  };
  let tris = [circ(n, n + 1, n + 2)];
  for (let i = 0; i < n; i++) {
    const p = P[i];
    const bad = [], keep = [];
    for (const t of tris) ((p.x - t.x) ** 2 + (p.y - t.y) ** 2 < t.r2 ? bad : keep).push(t);
    const edges = new Map();
    for (const t of bad) for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
      const k = u < v ? u + ',' + v : v + ',' + u;
      edges.set(k, edges.has(k) ? null : [u, v]);
    }
    for (const e of edges.values()) if (e) keep.push(circ(e[0], e[1], i));
    tris = keep;
  }
  const out = [];
  for (const t of tris) if (t.a < n && t.b < n && t.c < n) out.push(t.a, t.b, t.c);
  return out;
}
