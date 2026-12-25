/** The three small networks, written out by hand: light (engine/light_net.py), look (engine/look_net.py) and the face finder YuNet.
 *  They are small enough that nothing else has to be downloaded for them. */
import { OK17, quantiles } from './color.js';
import { KERNEL } from './kernel.js';

// ---- weights
const HALF = new Float32Array(65536);
for (let i = 0; i < 65536; i++) {
  const s = i & 32768 ? -1 : 1, e = (i >> 10) & 31, f = i & 1023;
  HALF[i] = e === 0 ? s * 2 ** -14 * f / 1024 : e === 31 ? (f ? NaN : s * Infinity) : s * 2 ** (e - 15) * (1 + f / 1024);
}
/** models.bin: length of the list (4 bytes), the list as JSON {name: [type, shape, place]}, then the numbers. */
export function readWeights(buffer) {
  const n = new DataView(buffer).getUint32(0, true), list = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, n))), base = 4 + n, out = {};
  for (const [name, [type, shape, at]] of Object.entries(list)) {
    const size = shape.reduce((a, b) => a * b, 1);
    if (type === 'f4') out[name] = new Float32Array(buffer.slice(base + at, base + at + size * 4));
    else { const h = new Uint16Array(buffer.slice(base + at, base + at + size * 2)), o = out[name] = new Float32Array(size); for (let i = 0; i < size; i++) o[i] = HALF[h[i]]; }
  }
  return out;
}
/** Weights of one network: part(all, 'look') gives names without the prefix. */
export const part = (all, prefix) => Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(prefix + '.')).map(([k, v]) => [k.slice(prefix.length + 1), v]));

// ---- layers. An image is {x: Float32Array, c, h, w}, channel after channel.
function erf(x) { // error below 1.2e-7
  const t = 1 / (1 + .5 * Math.abs(x));
  const y = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (.37409196 + t * (.09678418 + t * (-.18628806 + t * (.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-.82215223 + t * .17087277)))))))));
  return x >= 0 ? 1 - y : y - 1;
}
const gelu = (x) => { for (let i = 0; i < x.length; i++) x[i] *= .5 * (1 + erf(x[i] / Math.SQRT2)); return x; };
function linear(x, w, b) {
  const n = x.length, m = b.length, o = new Float32Array(m);
  for (let i = 0, p = 0; i < m; i++, p += n) { let s = b[i]; for (let j = 0; j < n; j++) s += w[p + j] * x[j]; o[i] = s; }
  return o;
}
function norm(x, w, b, from = 0, size = x.length, each = null) { // one group of numbers: mean 0, spread 1
  let m = 0, v = 0; const to = from + size;
  for (let i = from; i < to; i++) m += x[i]; m /= size;
  for (let i = from; i < to; i++) v += (x[i] - m) ** 2; const s = 1 / Math.sqrt(v / size + 1e-5);
  for (let i = from; i < to; i++) { const k = each ? Math.floor(i / each) : i; x[i] = (x[i] - m) * s * w[k] + b[k]; }
  return x;
}
const groupNorm = (t, w, b) => { const g = t.c / 8 * t.h * t.w; for (let i = 0; i < 8; i++) norm(t.x, w, b, i * g, g, t.h * t.w); return t; };
function conv3(t, w, b, stride, groups = 1) { // 3 x 3, zeros outside
  const c = b.length, h = Math.ceil(t.h / stride), W = Math.ceil(t.w / stride), x = new Float32Array(c * h * W), per = t.c / groups;
  for (let o = 0; o < c; o++) for (let q = 0; q < per; q++) {
    const src = (Math.floor(o * groups / c) * per + q) * t.h * t.w, k = (o * per + q) * 9;
    for (let y = 0; y < h; y++) for (let z = 0; z < W; z++) {
      let s = 0;
      for (let i = 0; i < 3; i++) { const yy = y * stride + i - 1; if (yy < 0 || yy >= t.h) continue; for (let j = 0; j < 3; j++) { const zz = z * stride + j - 1; if (zz >= 0 && zz < t.w) s += w[k + i * 3 + j] * t.x[src + yy * t.w + zz]; } }
      x[(o * h + y) * W + z] += s;
    }
  }
  for (let o = 0; o < c; o++) for (let i = o * h * W; i < (o + 1) * h * W; i++) x[i] += b[o];
  return { x, c, h, w: W };
}
function conv1(t, w, b) {
  const c = b.length, n = t.h * t.w, x = new Float32Array(c * n);
  for (let o = 0; o < c; o++) { x.fill(b[o], o * n, (o + 1) * n); for (let q = 0; q < t.c; q++) { const k = w[o * t.c + q]; for (let i = 0; i < n; i++) x[o * n + i] += k * t.x[q * n + i]; } }
  return { x, c, h: t.h, w: t.w };
}
const step = (t, n, k) => { const y = groupNorm(conv3(t, n[`${k}.0.weight`], n[`${k}.0.bias`], 2), n[`${k}.1.weight`], n[`${k}.1.bias`]); gelu(y.x); return y; };
function pool({ x, c, h, w }) { // mean of each channel, then the largest value of each
  const n = h * w, o = new Float32Array(2 * c);
  for (let i = 0; i < c; i++) { let s = 0, m = -Infinity; for (let j = i * n; j < (i + 1) * n; j++) { s += x[j]; if (x[j] > m) m = x[j]; } o[i] = s / n; o[c + i] = m; }
  return o;
}

/** Summary of an image by hand: lightness quantiles, mean and spread of color in 6 lightness zones. o: Oklab, 3 numbers per pixel. */
export function stats(o) {
  const n = o.length / 3, L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n), out = [];
  for (let i = 0; i < n; i++) { L[i] = o[i * 3]; A[i] = o[i * 3 + 1]; B[i] = o[i * 3 + 2]; }
  out.push(...quantiles(Float32Array.from(L).sort(), Array.from({ length: 16 }, (_, i) => .01 + .98 * i / 15)));
  const z = Array.from({ length: 6 }, (_, k) => {
    const m = .08 + .87 * k / 5; let s = 0, a = 0, b = 0, a2 = 0, b2 = 0;
    for (let i = 0; i < n; i++) { const w = Math.exp(-.5 * ((L[i] - m) / .1) ** 2) + 1e-5; s += w; a += w * A[i]; b += w * B[i]; a2 += w * A[i] * A[i]; b2 += w * B[i] * B[i]; }
    a /= s; b /= s; return { s, a, b, sa: Math.sqrt(Math.max(1e-8, a2 / s - a * a)), sb: Math.sqrt(Math.max(1e-8, b2 / s - b * b)) };
  });
  const total = z.reduce((t, q) => t + q.s, 0), q = [.02, .1, .5, .9, .98];
  out.push(...z.map((k) => k.s / total), ...z.flatMap((k) => [k.a * 8, k.b * 8]), ...z.flatMap((k) => [k.sa * 8, k.sb * 8]));
  const qa = quantiles(A.sort(), q), qb = quantiles(B.sort(), q); // order of the network: for every quantile first a, then b
  for (let i = 0; i < 5; i++) out.push(qa[i] * 6, qb[i] * 6);
  return out;
}
function image(o, n = 64) { // Oklab pixels -> input of the networks
  const x = new Float32Array(3 * n * n);
  for (let i = 0; i < n * n; i++) { x[i] = (o[i * 3] - .5) * 2; x[n * n + i] = o[i * 3 + 1] * 8; x[2 * n * n + i] = o[i * 3 + 2] * 8; }
  return { x, c: 3, h: n, w: n };
}

/** 64 x 64 Oklab -> 7 numbers for the light. */
const LIGHT_SCALE = [1.2, .30, .15, .45, .45, .10, .40];
export function lightNet(n, o) {
  let t = image(o); for (let i = 0; i < 4; i++) t = step(t, n, `enc.${i}`);
  let x = linear(Float32Array.from([...pool(t), ...stats(o)]), n['f.0.weight'], n['f.0.bias']); gelu(norm(x, n['f.1.weight'], n['f.1.bias']));
  x = gelu(linear(x, n['f.4.weight'], n['f.4.bias'])); return linear(x, n['f.6.weight'], n['f.6.bias']).map((v, i) => Math.tanh(v) * LIGHT_SCALE[i]);
}

/** One example (64 x 64 Oklab) -> 320 numbers that describe it. */
const residual = (n, k, x) => { const y = linear(gelu(linear(norm(Float32Array.from(x), n[`${k}.a.0.weight`], n[`${k}.a.0.bias`]), n[`${k}.a.1.weight`], n[`${k}.a.1.bias`])), n[`${k}.a.3.weight`], n[`${k}.a.3.bias`]); return x.map((v, i) => v + y[i]); };
export function readExample(n, o) {
  let t = step(step(image(o), n, 'enc.0'), n, 'enc.1'); t = conv3(t, n['enc.2.weight'], n['enc.2.bias'], 1, 64); t = conv1(t, n['enc.3.weight'], n['enc.3.bias']); gelu(t.x); t = step(step(t, n, 'enc.5'), n, 'enc.6');
  return residual(n, 'f1.1', residual(n, 'f1.0', linear(Float32Array.from([...pool(t), ...stats(o)]), n['inp.weight'], n['inp.bias'])));
}
/** Descriptions of all examples -> three looks, each an Oklab difference for 17 x 17 x 17 colors. */
export function lookNet(n, Z) {
  const d = Z[0].length, k = Z.length, mean = new Float32Array(d), sd = new Float32Array(d), S = Z.map((z) => linear(z, n['attn.weight'], n['attn.bias'])), at = new Float32Array(4 * d);
  for (let i = 0; i < d; i++) { let m = 0, v = 0; for (const z of Z) m += z[i]; m /= k; for (const z of Z) v += (z[i] - m) ** 2; mean[i] = m; sd[i] = Math.sqrt(v / k + 1e-6); }
  for (let q = 0; q < 4; q++) { const top = Math.max(...S.map((s) => s[q])), w = S.map((s) => Math.exp(s[q] - top)), t = w.reduce((a, b) => a + b, 0); Z.forEach((z, j) => { for (let i = 0; i < d; i++) at[q * d + i] += z[i] * w[j] / t; }); }
  let x = linear(Float32Array.from([...mean, ...sd, ...at, Math.log(k), 1 / k, Math.sqrt(k) / 3]), n['merge.weight'], n['merge.bias']); for (let i = 0; i < 3; i++) x = residual(n, `f2.${i}`, x);
  const c = linear(norm(x, n['n.weight'], n['n.bias']), n['out.weight'], n['out.bias']), size = OK17.length, K = n.basis.length / size;
  return Array.from({ length: c.length / K }, (_, h) => { const o = new Float32Array(size); for (let i = 0; i < K; i++) { const s = c[h * K + i], p = i * size; for (let j = 0; j < size; j++) o[j] += s * n.basis[p + j]; } return o; });
}

// ---- face finder. Pixel after pixel here, because most of its work is mixing the channels of one pixel.
function mix(x, inner, w, b, relu = false) { // 1 x 1
  const outer = b.length, n = x.length / inner, o = new Float32Array(n * outer);
  for (let i = 0, p = 0, q = 0; i < n; i++, p += inner, q += outer) for (let c = 0, k = 0; c < outer; c++, k += inner) {
    let s0 = b[c], s1 = 0, s2 = 0, s3 = 0, j = 0;
    for (; j + 3 < inner; j += 4) { s0 += w[k + j] * x[p + j]; s1 += w[k + j + 1] * x[p + j + 1]; s2 += w[k + j + 2] * x[p + j + 2]; s3 += w[k + j + 3] * x[p + j + 3]; }
    for (; j < inner; j++) s0 += w[k + j] * x[p + j];
    o[q + c] = s0 + s1 + s2 + s3;
  }
  return o;
}
function around(x, h, w, W, b, relu) { // 3 x 3 inside every channel
  const c = b.length, o = new Float32Array(x.length), row = w * c;
  for (let y = 0; y < h; y++) for (let z = 0; z < w; z++) {
    const p = y * row + z * c, up = y > 0, down = y < h - 1, left = z > 0, right = z < w - 1;
    for (let i = 0; i < c; i++) {
      const q = p + i, k = i * 9; let s = b[i] + W[k + 4] * x[q];
      if (left) s += W[k + 3] * x[q - c]; if (right) s += W[k + 5] * x[q + c];
      if (up) { s += W[k + 1] * x[q - row]; if (left) s += W[k] * x[q - row - c]; if (right) s += W[k + 2] * x[q - row + c]; }
      if (down) { s += W[k + 7] * x[q + row]; if (left) s += W[k + 6] * x[q + row - c]; if (right) s += W[k + 8] * x[q + row + c]; }
      o[q] = relu && s < 0 ? 0 : s;
    }
  }
  return o;
}
function halve(t) { // largest of 2 x 2
  const { x, h, w, c } = t, H = h >> 1, W = w >> 1, o = new Float32Array(H * W * c);
  for (let y = 0; y < H; y++) for (let z = 0; z < W; z++) for (let i = 0; i < c; i++) { const p = (y * 2 * w + z * 2) * c + i, q = p + w * c; o[(y * W + z) * c + i] = Math.max(x[p], x[p + c], x[q], x[q + c]); }
  return { x: o, h: H, w: W, c };
}
function addDouble(a, b) { // a + b enlarged two times
  const o = Float32Array.from(a.x);
  for (let y = 0; y < a.h; y++) for (let z = 0; z < a.w; z++) { const p = (y * a.w + z) * a.c, q = ((y >> 1) * b.w + (z >> 1)) * a.c; for (let i = 0; i < a.c; i++) o[p + i] += b.x[q + i]; }
  return { ...a, x: o };
}
const PLAIN = {
  first({ data, width, height }, h, w, w0, b0) { // 3 x 3 with step 2 on blue, green, red
    const x0 = new Float32Array(h * w * 16);
    for (let y = 0; y < h; y++) for (let z = 0; z < w; z++) {
      const o = (y * w + z) * 16; for (let i = 0; i < 16; i++) x0[o + i] = b0[i];
      for (let i = 0; i < 3; i++) { const yy = y * 2 + i - 1; if (yy < 0 || yy >= height) continue; for (let j = 0; j < 3; j++) { const zz = z * 2 + j - 1; if (zz < 0 || zz >= width) continue; const p = (yy * width + zz) * 3, R = data[p], G = data[p + 1], B = data[p + 2], k = i * 3 + j; for (let c = 0; c < 16; c++) { const q = c * 27 + k; x0[o + c] += w0[q] * B + w0[q + 9] * G + w0[q + 18] * R; } } }
      for (let i = 0; i < 16; i++) if (x0[o + i] < 0) x0[o + i] = 0;
    }
    return x0;
  },
  pair: (t, a, b, c, d, relu) => around(mix(t.x, t.c, a, b), t.h, t.w, c, d, relu),
};
/** The same two steps in WebAssembly (kernel.c), several times faster. null if this browser cannot do it. */
function fast() {
  let e; try { e = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(KERNEL), (c) => c.charCodeAt(0)))).exports; } catch { return null; }
  let at; const start = () => { at = 65536; };
  const room = (n) => { const p = at; at = Math.ceil((at + n * 4) / 16) * 16; const more = at - e.memory.buffer.byteLength; if (more > 0) e.memory.grow(Math.ceil(more / 65536)); return p; };
  const put = (x) => { const p = room(x.length); new Float32Array(e.memory.buffer, p, x.length).set(x); return p; };
  const read = (p, n) => new Float32Array(e.memory.buffer, p, n).slice(), four = (n) => Math.ceil(n / 4) * 4;
  const byFour = (w, inner, outer) => { const o = new Float32Array(four(outer) * inner); for (let c = 0; c < outer; c++) for (let j = 0; j < inner; j++) o[((c >> 2) * inner + j) * 4 + c % 4] = w[c * inner + j]; return o; };
  const bias = (b) => { const o = new Float32Array(four(b.length)); o.set(b); return o; };
  return {
    first({ data, width, height }, h, w, w0, b0) {
      start(); const m = put(byFour(w0, 27, 16)), b = put(b0), p = room(data.length / 4), o = room(h * w * 16); new Uint8Array(e.memory.buffer, p, data.length).set(data);
      e.first(p, height, width, h, w, m, b, 16, o); return read(o, h * w * 16);
    },
    pair(t, a, b, c, d, relu) {
      const n = d.length, out = four(n), W = new Float32Array(9 * out); for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) W[k * out + i] = c[i * 9 + k];
      start(); const m = put(byFour(a, t.c, n)), mb = put(bias(b)), q = put(W), qb = put(bias(d)), rows = room(4 * (t.w + 2) * out), x = put(t.x), size = t.h * t.w, o = room(size * out);
      e.pair(x, t.h, t.w, t.c, m, mb, out, q, qb, +relu, rows, o); const y = read(o, size * out); if (out === n) return y;
      const z = new Float32Array(size * n); for (let i = 0; i < size; i++) for (let k = 0; k < n; k++) z[i * n + k] = y[i * out + k]; return z;
    },
  };
}
let steps;
/** pixels: RGB bytes -> [[x, y, width, height, confidence]] */
export function yunet(n, im, threshold = .72, overlap = .3, plain = false) {
  steps ??= fast() ?? PLAIN; const s = plain ? PLAIN : steps, h = Math.ceil(im.height / 32) * 16, w = Math.ceil(im.width / 32) * 16; let id = 1;
  const pair = (t, relu = true) => { const a = n[`${id}.w`], b = n[`${id}.b`], c = n[`${id + 1}.w`], d = n[`${id + 1}.b`]; id += 2; return { x: s.pair(t, a, b, c, d, relu), h: t.h, w: t.w, c: d.length }; };
  const x0 = s.first(im, h, w, n['0.w'], n['0.b']);
  let t = halve(pair({ x: x0, h, w, c: 16 })); t = pair(pair(pair(pair(t)))); t = halve(t); const a8 = pair(pair(t)), a16 = pair(pair(halve(a8))), p32 = pair(pair(pair(halve(a16))));
  const p16 = pair(addDouble(a16, p32)), p8 = pair(addDouble(a8, p16)), P = [p8, p16, p32], head = () => P.map((p) => pair(p, false)), cls = head(), box = head(), obj = head(), found = [], sig = (v) => 1 / (1 + Math.exp(-v));
  P.forEach((p, i) => {
    const s = 8 << i;
    for (let r = 0; r < p.h; r++) for (let c = 0; c < p.w; c++) {
      const j = r * p.w + c, g = Math.sqrt(sig(cls[i].x[j]) * sig(obj[i].x[j])); if (g < threshold) continue;
      const b = box[i].x, k = j * 4, bw = Math.exp(b[k + 2]) * s, bh = Math.exp(b[k + 3]) * s; found.push([(c + b[k]) * s - bw / 2, (r + b[k + 1]) * s - bh / 2, bw, bh, g]);
    }
  });
  const keep = [];
  for (const f of found.sort((a, b) => b[4] - a[4])) if (keep.every((k) => { const u = Math.max(0, Math.min(f[0] + f[2], k[0] + k[2]) - Math.max(f[0], k[0])) * Math.max(0, Math.min(f[1] + f[3], k[1] + k[3]) - Math.max(f[1], k[1])); return u / (f[2] * f[3] + k[2] * k[3] - u) <= overlap; })) keep.push(f);
  return keep;
}
