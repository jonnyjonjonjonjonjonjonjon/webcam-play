// Picture: makes the most of the camera image before anything draws it.
//
// For each new camera frame, on the graphics chip:
//  1. noise clean-up: blend with the previous frame wherever nothing is moving
//  2. automatic brightness and contrast, judged mostly by the people in view
//  3. gentle sharpening that leaves noise and strong edges alone
// It is off to begin with (B switches it on, for dim rooms): the camera's own picture is
// usually the better one. The tracker always sees the untouched camera. Without WebGL (or if it is lost)
// everything simply draws the camera as it is.

const MAX_GAIN = 1.8;     // most contrast stretch: more than this shows up camera noise
const MAX_BLACK = 0.12;   // most haze taken off the shadows
const MIN_GAMMA = 0.62;   // most brightening of the mid-tones
const WHITE = 0.95, MIDDLE = 0.45; // where the highlights and the people should sit
const SETTLE = 1.2;       // seconds to ease into a change of light
const MEASURE_MS = 200;
const STEADY = 0.6;       // how much of the last frame to keep where nothing moves
const SHARPEN = 0.9;

const FORCE = new URLSearchParams(location.search).has('cpu'); // testing without a graphics chip
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const VERT = `attribute vec2 p; varying vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

// Blurring the difference first tells movement (a whole patch changes) from noise (single dots do).
const CLEAN = `precision mediump float; varying highp vec2 uv;
uniform sampler2D cam, last; uniform highp vec2 px; uniform float keep;
vec3 d(vec2 o) { highp vec2 q = uv + o * px; return texture2D(cam, q).rgb - texture2D(last, q).rgb; }
void main() {
  vec3 now = texture2D(cam, uv).rgb;
  vec3 diff = d(vec2(0.0)) * 0.2 + (d(vec2(1.5, 0.5)) + d(vec2(-1.5, -0.5)) + d(vec2(-0.5, 1.5)) + d(vec2(0.5, -1.5))) * 0.2;
  float moved = max(max(abs(diff.r), abs(diff.g)), abs(diff.b));
  float k = keep * (1.0 - smoothstep(0.015, 0.05, moved));
  gl_FragColor = vec4(mix(now, texture2D(last, uv).rgb, k), 1.0);
}`;

const FINISH = `precision mediump float; varying highp vec2 uv;
uniform sampler2D img; uniform highp vec2 px; uniform float black, gain, gamma, sharp;
const vec3 L = vec3(0.2126, 0.7152, 0.0722);
float y(vec2 o) { return dot(texture2D(img, uv + o * px).rgb, L); }
void main() {
  vec3 c = texture2D(img, uv).rgb;
  float l = dot(c, L);
  float soft = (y(vec2(1.0, 0.0)) + y(vec2(-1.0, 0.0)) + y(vec2(0.0, 1.0)) + y(vec2(0.0, -1.0))) * 0.25;
  float edge = l - soft;
  edge *= smoothstep(0.004, 0.02, abs(edge));
  float crisp = max(0.0, l + clamp(edge * sharp, -0.06, 0.06));
  float tone = pow(clamp((crisp - black) * gain, 0.0, 1.0), gamma);
  // Scale the colour with the brightness, so faces keep their own colour.
  vec3 o = c * (tone / max(l, 0.02));
  float top = max(max(o.r, o.g), o.b);
  if (top > 1.0) o = mix(o / top, vec3(tone), clamp((top - 1.0) * 0.5, 0.0, 0.5));
  gl_FragColor = vec4(o, 1.0);
}`;

export class Picture {
  constructor(video) {
    this.video = video;
    this.auto = false;        // off: show exactly what the camera sends
    this.black = 0; this.gain = 1; this.gamma = 1;
    this.light = 0;           // average brightness of the untouched camera image, 0-1
    this.hist = new Uint32Array(256);
    this.histPeople = new Uint32Array(256);
    this.measured = 0;
    this.frameId = 0;         // set by the tracker: changes with each new camera picture
    this.frameTime = -1;
    this.gl = null;
    this.broken = false;
  }

  // px: RGBA pixels of a small copy of the camera frame. mask: who is a person, at half that size.
  measure(px, now, mask, gw) {
    if (now - this.measured < MEASURE_MS) return;
    const h = this.hist.fill(0), hp = this.histPeople.fill(0), n = px.length / 4, w = gw * 2;
    let sum = 0, people = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 4, y = (px[k] * 54 + px[k + 1] * 183 + px[k + 2] * 19) >> 8;
      h[y]++; sum += y;
      if (mask && mask[((i / w) >> 1) * gw + ((i % w) >> 1)] > 0.6) { hp[y]++; people++; }
    }
    const at = (hist, total, part) => { let c = 0; for (let i = 0; i < 256; i++) { c += hist[i]; if (c >= total * part) return i / 255; } return 1; };
    this.light = sum / n / 255;
    const black = Math.min(MAX_BLACK, at(h, n, 0.02) * 0.6);
    const gain = clamp(WHITE / Math.max(0.05, at(h, n, 0.98) - black), 1, MAX_GAIN);
    // Half the people, half the room: a backlit player gets help, dark clothes don't bleach the scene.
    const mid = at(h, n, 0.5), body = people > n * 0.02 ? at(hp, people, 0.5) : mid;
    const m = clamp(((mid + body) / 2 - black) * gain, 0.03, 0.97);
    const gamma = clamp(Math.log(MIDDLE) / Math.log(m), MIN_GAMMA, 1);
    const k = this.measured ? 1 - Math.exp(-Math.min(0.5, (now - this.measured) / 1000) / SETTLE) : 1;
    this.measured = now;
    this.black += (black - this.black) * k;
    this.gain += (gain - this.gain) * k;
    this.gamma += (gamma - this.gamma) * k;
  }

  // What to draw: the improved picture, or the camera itself if that isn't possible.
  source() {
    const v = this.video;
    if (!this.auto || this.broken || !v.videoWidth || v.readyState < 2) return v;
    if (!this.gl && !this.setup()) return v;
    if (this.frameId !== this.frameTime || this.w !== v.videoWidth || this.h !== v.videoHeight) {
      try { this.render(v); } catch (e) { console.warn('picture clean-up failed', e); this.broken = true; return v; }
      this.frameTime = this.frameId;
    }
    return this.gl.isContextLost() ? v : this.canvas;
  }

  setup() {
    const c = document.createElement('canvas');
    // preserveDrawingBuffer: the screen can redraw several times per camera frame.
    const gl = c.getContext('webgl', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: !FORCE });
    if (!gl) { this.broken = true; return false; }
    c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.broken = true; });
    c.addEventListener('webglcontextrestored', () => { this.gl = null; this.broken = false; });
    const program = (frag) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'p');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('shader: ' + gl.getProgramInfoLog(p));
      return { p, at: (name) => gl.getUniformLocation(p, name) };
    };
    try {
      const a = program(CLEAN), b = program(FINISH);
      this.clean = { p: a.p, cam: a.at('cam'), last: a.at('last'), px: a.at('px'), keep: a.at('keep') };
      this.finish = { p: b.p, img: b.at('img'), px: b.at('px'), black: b.at('black'), gain: b.at('gain'), gamma: b.at('gamma'), sharp: b.at('sharp') };
    } catch (e) { console.warn('picture clean-up failed', e); this.broken = true; return false; }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    this.gl = gl; this.canvas = c; this.w = this.h = 0;
    return true;
  }

  texture() {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }

  size(w, h) {
    const gl = this.gl;
    for (const s of this.steps || []) { gl.deleteTexture(s.tex); gl.deleteFramebuffer(s.fb); }
    if (this.cam) gl.deleteTexture(this.cam);
    this.canvas.width = w; this.canvas.height = h;
    this.cam = this.texture();
    this.steps = [0, 1].map(() => {
      const tex = this.texture(), fb = gl.createFramebuffer();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fb };
    });
    gl.viewport(0, 0, w, h);
    this.w = w; this.h = h; this.turn = 0; this.fresh = true;
  }

  render(v) {
    const gl = this.gl;
    if (this.w !== v.videoWidth || this.h !== v.videoHeight) this.size(v.videoWidth, v.videoHeight);
    const last = this.steps[this.turn], next = this.steps[this.turn ^= 1];
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.cam);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, v);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, last.tex);
    const a = this.clean, b = this.finish;
    gl.useProgram(a.p);
    gl.uniform1i(a.cam, 0); gl.uniform1i(a.last, 1);
    gl.uniform2f(a.px, 1 / this.w, 1 / this.h);
    gl.uniform1f(a.keep, this.fresh ? 0 : STEADY);
    this.fresh = false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, next.fb);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, next.tex);
    gl.useProgram(b.p);
    gl.uniform1i(b.img, 0);
    gl.uniform2f(b.px, 1 / this.w, 1 / this.h);
    gl.uniform1f(b.black, this.black);
    gl.uniform1f(b.gain, this.gain);
    gl.uniform1f(b.gamma, this.gamma);
    gl.uniform1f(b.sharp, SHARPEN);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
