import { reducedMotion } from './util.js';

const N = 33;

const CORNER = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
  uv = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// The order and the numbers of the steps come from API.md, "How is the preview drawn?".
const PAINT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
uniform sampler2D raw, corrected;
uniform sampler3D prevLut, nextLut;
uniform float transition, correction, vignette, grain, divider, frame;
uniform vec2 ratio;
in vec2 uv;
out vec4 color;

float noise(vec2 loc) {
  uvec2 v = uvec2(ivec2(loc) + 4096) * 1664525u + 1013904223u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> 16u;
  vec2 r = (vec2(v) + 1.0) / 4294967296.0;
  return sqrt(-2.0 * log(r.x)) * cos(6.2831853 * r.y);
}

void main() {
  vec3 a = texture(raw, uv, -0.6).rgb;
  vec3 b = texture(corrected, uv, -0.6).rgb;
  vec3 k = mix(a, b, correction) * (32.0 / 33.0) + 0.5 / 33.0;
  vec3 c = mix(texture(prevLut, k).rgb, texture(nextLut, k).rgb, transition);
  float d = length((uv - 0.5) * ratio) / 0.7071;
  c *= 1.0 - 0.55 * vignette * smoothstep(0.35, 1.05, d);
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c += noise(floor(uv * ratio * 1400.0) + frame * vec2(1613.0, 2789.0)) * 0.09 * grain * (1.0 - abs(2.0 * L - 1.0) * 0.6);
  color = vec4(uv.x < divider ? a : clamp(c, 0.0, 1.0), 1.0);
}`;

export function identityLut() {
  const lut = new Uint8Array(N ** 3 * 4);
  for (let i = 0; i < N ** 3; i++) {
    lut.set([i % N, Math.floor(i / N) % N, Math.floor(i / N / N)].map((v) => Math.round(v * 255 / (N - 1))), i * 4);
    lut[i * 4 + 3] = 255;
  }
  return lut;
}

const ORIGINAL = { correction: 0, grain: 0, vignette: 0 };

export class Renderer {
  divider = 0; // 0: always the result, 1: always the original photo, between: original on the left
  #images = null;
  #prev = { lut: identityLut(), ...ORIGINAL };
  #next = this.#prev;
  #transition = 1;
  #start = 0;
  #duration = 0;
  #frame = 0;
  #loss = false;
  #size = null;
  #count = 0; // number of the video frame: the grain moves with it

  /** Throws if there is no WebGL2. onState('lost' | 'restored') tells when the graphics card lets go. */
  constructor(canvas, onState = () => {}) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!this.gl) throw new Error('no WebGL2');
    this.#setup();
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.#loss = true;
      cancelAnimationFrame(this.#frame);
      this.#frame = 0;
      onState('lost');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.#loss = false;
      this.#setup();
      if (this.#images) this.#uploadImages();
      this.#uploadLuts();
      this.draw();
      onState('restored');
    });
  }

  #setup() {
    const gl = this.gl;
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, CORNER], [gl.FRAGMENT_SHADER, PAINT]]) {
      const s = gl.createShader(kind);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindVertexArray(gl.createVertexArray());
    this.loc = Object.fromEntries(['transition', 'correction', 'vignette', 'grain', 'divider', 'ratio', 'frame'].map((a) => [a, gl.getUniformLocation(program, a)]));
    ['raw', 'corrected', 'prevLut', 'nextLut'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(program, name), i));

    // The browser must not touch the colors: what you see and what you save must be equal.
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    for (const i of [0, 1]) this.#texture(i, gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR);
    for (const i of [2, 3]) {
      this.#texture(i, gl.TEXTURE_3D, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA8, N, N, N);
    }
    this.#uploadLuts();
  }

  #texture(unit, kind, minify) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(kind, gl.createTexture());
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, minify);
    gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(kind, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(kind, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  #uploadImages() {
    const gl = this.gl;
    this.#images.forEach((g, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, g);
      gl.generateMipmap(gl.TEXTURE_2D);
    });
  }

  #uploadLuts() {
    const gl = this.gl;
    [this.#prev, this.#next].forEach((g, i) => {
      gl.activeTexture(gl.TEXTURE2 + i);
      gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, N, N, N, gl.RGBA, gl.UNSIGNED_BYTE, g.lut);
    });
  }

  /** raw and corrected are loaded <img> elements of the same size. Without a view the original photo is drawn. */
  putPhoto(raw, corrected, view) {
    this.#images = [raw, corrected];
    this.#size = { width: raw.naturalWidth, height: raw.naturalHeight };
    this.#count = 0;
    if (!this.#loss) this.#uploadImages();
    this.show(view ?? { lut: identityLut(), ...ORIGINAL }, 0);
  }

  /** The current picture of a video takes the place of the photo; size and view stay. */
  putFrame(video) {
    this.#images = [video];
    if (this.#loss) return;
    this.#count = (this.#count + 1) % 997;
    this.#uploadImages();
    this.#paint();
  }

  get size() { return this.#size; }
  get lut() { return this.#next.lut; }

  /** view: {lut, correction, grain, vignette}. If the LUT changed, it blends from the old one to the new one during the given time. */
  show(view, duration = 120) {
    if (view.lut === this.#next.lut && this.#transition >= 1) duration = 0;
    this.#prev = duration ? this.#instant() : view;
    this.#next = view;
    this.#duration = reducedMotion.matches ? 0 : duration;
    this.#transition = this.#duration ? 0 : 1;
    this.#start = performance.now();
    if (!this.#loss) this.#uploadLuts();
    this.draw();
  }

  /** If a transition is interrupted, it continues from what is on the screen at that moment. */
  #instant() {
    const t = this.#transition;
    if (t >= 1) return this.#next;
    const mix = (a, b) => a + (b - a) * t;
    const lut = new Uint8Array(this.#next.lut.length);
    for (let i = 0; i < lut.length; i++) lut[i] = mix(this.#prev.lut[i], this.#next.lut[i]) + 0.5;
    return { lut, correction: mix(this.#prev.correction, this.#next.correction), grain: mix(this.#prev.grain, this.#next.grain), vignette: mix(this.#prev.vignette, this.#next.vignette) };
  }

  resize(width, height) {
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.#paint(); // the canvas empties when its size changes; without redrawing in the same frame it would flicker
  }

  draw() { this.#frame ||= requestAnimationFrame((now) => this.#paint(now)); }

  #paint(now = performance.now()) {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    if (this.#loss || !this.#images) return;
    const { gl, loc } = this;
    if (this.#duration) this.#transition = Math.min(1, Math.max(0, (now - this.#start) / this.#duration));
    const t = this.#transition;
    const { width, height } = this.size;
    const long = Math.max(width, height);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform1f(loc.transition, t);
    // Grain size is 1/1400 of the long edge. On a smaller canvas the grains overlap, and the saved photo looks the same at that size.
    const thinning = { grain: Math.min(1, Math.max(this.canvas.width, this.canvas.height) / 1400) };
    for (const a of ['correction', 'grain', 'vignette']) gl.uniform1f(loc[a], (this.#prev[a] + (this.#next[a] - this.#prev[a]) * t) * (thinning[a] ?? 1));
    gl.uniform1f(loc.divider, this.divider);
    gl.uniform1f(loc.frame, this.#count);
    gl.uniform2f(loc.ratio, width / long, height / long);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (t < 1) this.draw();
  }
}
