/** Color math: the same steps as engine/core.py. Colors are sRGB 0..1 in Float32Array, three numbers per color. */
const M1 = [.4122214708, .5363325363, .0514459929, .2119034982, .6806995451, .1073969566, .0883024619, .2817188376, .6299787005];
const M2 = [.2104542553, .7936177850, -.0040720468, 1.9779984951, -2.4285922050, .4505937099, .0259040371, .7827717662, -.8086757660];
function inverse([a, b, c, d, e, f, g, h, i]) {
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / D);
}
const I1 = inverse(M1), I2 = inverse(M2);
export const LUMA = [.2126, .7152, .0722];
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const linear = (x) => (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
export const gamma = (x) => (x <= .0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - .055);
const LINEAR8 = Float32Array.from({ length: 256 }, (_, i) => linear(i / 255));

/** Linear light -> Oklab, written to o[at..at+2]. */
export function linearToOklab(r, g, b, o, at) {
  const l = Math.cbrt(M1[0] * r + M1[1] * g + M1[2] * b), m = Math.cbrt(M1[3] * r + M1[4] * g + M1[5] * b), s = Math.cbrt(M1[6] * r + M1[7] * g + M1[8] * b);
  o[at] = M2[0] * l + M2[1] * m + M2[2] * s; o[at + 1] = M2[3] * l + M2[4] * m + M2[5] * s; o[at + 2] = M2[6] * l + M2[7] * m + M2[8] * s;
}
export function oklabToLinear(L, a, b, o, at) {
  const l = (I2[0] * L + I2[1] * a + I2[2] * b) ** 3, m = (I2[3] * L + I2[4] * a + I2[5] * b) ** 3, s = (I2[6] * L + I2[7] * a + I2[8] * b) ** 3;
  o[at] = I1[0] * l + I1[1] * m + I1[2] * s; o[at + 1] = I1[3] * l + I1[4] * m + I1[5] * s; o[at + 2] = I1[6] * l + I1[7] * m + I1[8] * s;
}
export function oklab(x) {
  const o = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 3) linearToOklab(linear(x[i]), linear(x[i + 1]), linear(x[i + 2]), o, i);
  return o;
}
/** Oklab of 8-bit pixels; step: numbers per pixel (3 or 4). */
export function oklab8(x, step = 3) {
  const n = x.length / step, o = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) linearToOklab(LINEAR8[x[i * step]], LINEAR8[x[i * step + 1]], LINEAR8[x[i * step + 2]], o, i * 3);
  return o;
}
/** All colors of an n x n x n table, red is the slowest changing axis. */
export function grid(n) {
  const g = new Float32Array(n * n * n * 3); let i = 0;
  for (let r = 0; r < n; r++) for (let y = 0; y < n; y++) for (let b = 0; b < n; b++) { g[i++] = r / (n - 1); g[i++] = y / (n - 1); g[i++] = b / (n - 1); }
  return g;
}
export const GRID33 = grid(33), OK33 = oklab(GRID33), OK17 = oklab(grid(17));

/** Trilinear lookup. x: colors, step: numbers per pixel in x (3 or 4), scale: 1 for 0..1 values, 1/255 for bytes. */
export function applyLut(x, lut, { n = 33, step = 3, scale = 1, out = new Float32Array(x.length / step * 3) } = {}) {
  const top = n - 1, k = top * scale, X = n * n * 3, Y = n * 3;
  for (let i = 0, j = 0; i < x.length; i += step, j += 3) {
    let r = x[i] * k, g = x[i + 1] * k, b = x[i + 2] * k;
    r = r > 0 ? (r < top ? r : top) : 0; g = g > 0 ? (g < top ? g : top) : 0; b = b > 0 ? (b < top ? b : top) : 0;
    let r0 = r | 0, g0 = g | 0, b0 = b | 0; if (r0 === top) r0--; if (g0 === top) g0--; if (b0 === top) b0--;
    const fr = r - r0, fg = g - g0, fb = b - b0, p = r0 * X + g0 * Y + b0 * 3;
    const w000 = (1 - fr) * (1 - fg) * (1 - fb), w001 = (1 - fr) * (1 - fg) * fb, w010 = (1 - fr) * fg * (1 - fb), w011 = (1 - fr) * fg * fb;
    const w100 = fr * (1 - fg) * (1 - fb), w101 = fr * (1 - fg) * fb, w110 = fr * fg * (1 - fb), w111 = fr * fg * fb;
    for (let c = 0; c < 3; c++) {
      const q = p + c;
      out[j + c] = w000 * lut[q] + w001 * lut[q + 3] + w010 * lut[q + Y] + w011 * lut[q + Y + 3] + w100 * lut[q + X] + w101 * lut[q + X + 3] + w110 * lut[q + X + Y] + w111 * lut[q + X + Y + 3];
    }
  }
  return out;
}

/** Oklab -> sRGB. For colors the screen cannot show, lightness and hue are kept and only saturation is reduced. */
export function fitGamut(o) {
  const out = new Float32Array(o.length), t = [0, 0, 0], fits = () => t[0] >= -1e-4 && t[1] >= -1e-4 && t[2] >= -1e-4 && t[0] <= 1.0001 && t[1] <= 1.0001 && t[2] <= 1.0001;
  for (let i = 0; i < o.length; i += 3) {
    const L = clamp(o[i], 0, 1), a = o[i + 1], b = o[i + 2]; oklabToLinear(L, a, b, t, 0);
    if (!fits()) {
      let low = 0, high = 1;
      for (let k = 0; k < 9; k++) { const m = (low + high) / 2; oklabToLinear(L, a * m, b * m, t, 0); if (fits()) low = m; else high = m; }
      oklabToLinear(L, a * low, b * low, t, 0);
    }
    for (let c = 0; c < 3; c++) out[i + c] = clamp(gamma(clamp(t[c], 0, 1)), 0, 1);
  }
  return out;
}

/** Averages the pixels that fall on each new pixel, with exact shares at the edges. Same as INTER_AREA of OpenCV.
 *  x: pixels, step: numbers per pixel in x, from..to: only these rows; the result has 3 per pixel, on the scale of the input. */
export function shrinkTo(x, w, h, nw, nh, step = 3, [from, to] = [0, h]) {
  const parts = (n, m, first = 0, last = n) => {
    const s = (last - first) / m, L = [];
    for (let i = 0; i < m; i++) {
      const a = first + i * s, b = Math.min(n, a + s), p = [];
      for (let j = Math.floor(a + 1e-9); j < b - 1e-9; j++) { const u = Math.min(j + 1, b) - Math.max(j, a); if (u > 1e-3) p.push(j, u); }
      let t = 0; for (let j = 1; j < p.length; j += 2) t += p[j];
      for (let j = 1; j < p.length; j += 2) p[j] /= t;
      L.push(p);
    }
    return L;
  };
  const px = parts(w, nw), py = parts(h, nh, from, to), out = new Float32Array(nw * nh * 3), row = new Float32Array(nw * 3), cache = new Map();
  const start = new Int32Array(nw + 1), at = [], share = [];
  px.forEach((p, i) => { for (let j = 0; j < p.length; j += 2) { at.push(p[j] * step); share.push(p[j + 1]); } start[i + 1] = at.length; });
  const A = Int32Array.from(at), W = Float32Array.from(share);
  const squeeze = (y) => { // one row, already narrow
    if (cache.has(y)) return cache.get(y);
    const o = y * w * step, r = new Float32Array(nw * 3);
    for (let i = 0, j = 0; i < nw; i++, j += 3) {
      let a = 0, b = 0, c = 0;
      for (let k = start[i]; k < start[i + 1]; k++) { const q = o + A[k], s = W[k]; a += x[q] * s; b += x[q + 1] * s; c += x[q + 2] * s; }
      r[j] = a; r[j + 1] = b; r[j + 2] = c;
    }
    cache.set(y, r); if (cache.size > 2) cache.delete(cache.keys().next().value);
    return r;
  };
  py.forEach((p, i) => {
    row.fill(0);
    for (let j = 0; j < p.length; j += 2) { const r = squeeze(p[j]), s = p[j + 1]; for (let k = 0; k < row.length; k++) row[k] += r[k] * s; }
    out.set(row, i * nw * 3);
  });
  return out;
}
/** {data, width, height} -> the same at most `long` pixels wide or high. Bytes in, bytes out. */
export function shrink(im, long, step = im.data.length / (im.width * im.height)) {
  const s = long / Math.max(im.width, im.height);
  if (s >= 1 && step === 3) return im;
  const w = s >= 1 ? im.width : Math.max(1, roundEven(im.width * s)), h = s >= 1 ? im.height : Math.max(1, roundEven(im.height * s));
  return { data: bytes(shrinkTo(im.data, im.width, im.height, w, h, step)), width: w, height: h };
}
/** Rounds halves to the even neighbor, like Python. */
export const roundEven = (x) => { const r = Math.round(x); return Math.abs(x % 1) === .5 && r % 2 ? r - 1 : r; };
const bytes = (x) => { const o = new Uint8ClampedArray(x.length); for (let i = 0; i < x.length; i++) o[i] = x[i]; return o; }; // rounds and limits
export const toBytes = (x) => { const o = new Uint8ClampedArray(x.length); for (let i = 0; i < x.length; i++) o[i] = x[i] * 255; return o; };
export const toFloats = (x) => { const o = new Float32Array(x.length); for (let i = 0; i < x.length; i++) o[i] = x[i] / 255; return o; };

export function median(x) {
  const s = Float32Array.from(x).sort(), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function quantiles(sorted, q) { // linear between neighbors, like torch.quantile
  return q.map((v) => { const p = v * (sorted.length - 1), i = Math.floor(p), f = p - i; return i + 1 < sorted.length ? sorted[i] * (1 - f) + sorted[i + 1] * f : sorted[i]; });
}
