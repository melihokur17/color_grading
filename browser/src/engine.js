/** The engine in the browser: the same steps in the same order as engine/engine.py. Images are {data: RGB bytes, width, height}. */
import { GRID33, OK17, OK33, LUMA, applyLut, clamp, fitGamut, gamma, linear, linearToOklab, median, oklab, oklab8, oklabToLinear, shrink, shrinkTo, toBytes, toFloats } from './color.js';
import { lightNet, lookNet, part, readExample, readWeights, yunet } from './nets.js';

const N33 = 33 ** 3, luma = (x, i) => LUMA[0] * x[i] + LUMA[1] * x[i + 1] + LUMA[2] * x[i + 2], smooth = (u) => u * u * (3 - 2 * u);
export const DEFAULT = { option: 0, strength: 1, correction: 1, warmth: 0, tint: 0, brightness: 0, contrast: 0, vibrance: 0, fade: 0, skin: 1, grain: 0, vignette: 0 };
const LIMIT = { strength: [0, 1.5], correction: [0, 1], skin: [0, 1], fade: [0, 1], grain: [0, 1], vignette: [0, 1] };
/** Cleans an incoming recipe: unknown fields are dropped, missing ones get the default, values are limited. */
export function makeRecipe(r = {}) {
  const c = { ...DEFAULT };
  for (const [k, v] of Object.entries(r ?? {})) if (k in c && typeof v === 'number' && Number.isFinite(v)) c[k] = k === 'option' ? clamp(Math.trunc(v), 0, 2) : clamp(v, ...(LIMIT[k] ?? [-1, 1]));
  return c;
}
const tiny = (im, n = 64) => oklab(toFloats(shrinkTo(im.data, im.width, im.height, n, n)));

/** Mean over r x r pixels; the image is mirrored at its edges. */
function blur(x, w, h, r) {
  const k = r >> 1, line = (n, get, put) => {
    const at = (i) => get(i < 0 ? -i - 1 : i >= n ? 2 * n - 1 - i : i); let s = 0;
    for (let i = -k; i <= k; i++) s += at(i);
    for (let i = 0; i < n; i++) { put(i, s / r); s += at(i + k + 1) - at(i - k); }
  };
  const y = new Float64Array(x.length), o = new Float32Array(x.length);
  for (let j = 0; j < h; j++) line(w, (i) => x[j * w + i], (i, v) => { y[j * w + i] = v; });
  for (let i = 0; i < w; i++) line(h, (j) => y[j * w + i], (j, v) => { o[j * w + i] = v; });
  return o;
}
/** Coefficients of edge-preserving smoothing (guided filter): base = a*g+b. */
function guided(g, w, h, r, eps) {
  const m = blur(g, w, h, r), v = blur(g.map((q) => q * q), w, h, r), a = v.map((q, i) => { const s = q - m[i] * m[i]; return s / (s + eps); });
  return [blur(a, w, h, r), blur(m.map((q, i) => q * (1 - a[i])), w, h, r)];
}
/** Local shadow lifting for one color; T: smoothed base lightness. Only dark areas are raised; detail and color ratios are kept. */
function lift(x, i, T, amount) {
  const u = clamp(T / .62, 0, 1), k = 1 + amount * (1 - smooth(u)) * Math.sqrt(clamp(T / .06, 0, 1));
  for (let c = i; c < i + 3; c++) { const r = x[c], y = r * k / (1 + (k - 1) * r * r); x[c] = clamp(y + .16 * amount * (y - .42) * 4 * y * (1 - y), 0, 1); }
}

// ---- skin
function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / D);
}
/** Skin color clusters from the faces: [[mean Oklab, inverse covariance]]. Uses the cheek and forehead area to leave out glasses, beard and hair, then the pixels near the median. */
function skinClusters(im, faces, limit = 12) {
  const K = [], int = Math.trunc;
  for (const [x, y, w, h] of [...faces].sort((a, b) => b[2] * b[3] - a[2] * a[3]).slice(0, limit)) {
    if (Math.min(w, h) < .012 * Math.max(im.width, im.height)) continue;
    const y0 = Math.max(0, int(y + .12 * h)), y1 = Math.min(im.height, int(y + .8 * h)), x0 = Math.max(0, int(x + .18 * w)), x1 = Math.min(im.width, int(x + .82 * w)), n = Math.max(0, y1 - y0) * Math.max(0, x1 - x0);
    if (n < 100) continue;
    const every = Math.max(1, Math.floor(n / 4000)), px = [];
    for (let i = 0; i < n; i += every) { const p = ((y0 + Math.floor(i / (x1 - x0))) * im.width + x0 + i % (x1 - x0)) * 3; px.push(im.data[p], im.data[p + 1], im.data[p + 2]); }
    const o = oklab8(px); let L = [];
    for (let i = 0; i < o.length; i += 3) { const t = Math.atan2(o[i + 2], o[i + 1]), c = Math.hypot(o[i + 1], o[i + 2]); if (t > -.25 && t < 1.75 && c > .012 && o[i] > .15) L.push([o[i], o[i + 1], o[i + 2]]); }
    if (L.length < 60) continue;
    const m0 = [0, 1, 2].map((c) => median(L.map((p) => p[c]))), d0 = [0, 1, 2].map((c) => 2.5 * 1.48 * median(L.map((p) => Math.abs(p[c] - m0[c]))) + .01);
    L = L.filter((p) => p.every((v, c) => Math.abs(v - m0[c]) < d0[c])); if (L.length < 40) continue;
    const m = [0, 1, 2].map((c) => L.reduce((s, p) => s + p[c], 0) / L.length);
    if (Math.hypot(m[1], m[2]) / m[0] > .27) continue; // colored light on the face (tail light, neon): this color is not skin
    const S = invert3([0, 1, 2].flatMap((a) => [0, 1, 2].map((b) => L.reduce((s, p) => s + (p[a] - m[a]) * (p[b] - m[b]), 0) / (L.length - 1) + (a === b ? [.07 ** 2, .018 ** 2, .018 ** 2][a] : 0))));
    K.push([m, S], [[m[0] - .07, m[1] + .038, m[2] - .004], S]); // second cluster: lips, darker and redder than skin
  }
  return K;
}
function skinWeight(o, K) {
  const w = new Float32Array(o.length / 3);
  for (const [m, S] of K) for (let i = 0, j = 0; j < w.length; i += 3, j++) {
    const a = o[i] - m[0], b = o[i + 1] - m[1], c = o[i + 2] - m[2];
    const v = Math.exp(-.5 * Math.max(a * (S[0] * a + S[1] * b + S[2] * c) + b * (S[3] * a + S[4] * b + S[5] * c) + c * (S[6] * a + S[7] * b + S[8] * c) - 1.5, 0) / 1.6); if (v > w[j]) w[j] = v;
  }
  return w;
}

// ---- light
/** Raises or lowers linear light by a factor k; black stays black, white stays white, the sky does not clip, snow does not turn gray. */
const push = (l, k) => (k > 1 ? l * k / (1 + (k - 1) * l ** 1.5) : l * k / (1 + (k - 1) * l ** 3));
export function lightLut([ev, warm, tint, ga, con, black, sat]) {
  const k = [ev * .6931 + warm * .5 + tint * .5, ev * .6931 - tint * .5, ev * .6931 - warm * .5 + tint * .5].map(Math.exp), o = new Float32Array(N33 * 3), s = Math.exp(sat), p = Math.exp(-ga);
  for (let i = 0; i < o.length; i += 3) {
    linearToOklab(push(linear(GRID33[i]), k[0]), push(linear(GRID33[i + 1]), k[1]), push(linear(GRID33[i + 2]), k[2]), o, i);
    let L = clamp(o[i], 1e-4, 1); L = Math.max(1e-4, (L - black) / (1 - black)) ** p; o[i] = clamp(L + con * (L - .5) * 4 * L * (1 - L) * .9, 0, 1); o[i + 1] *= s; o[i + 2] *= s;
  }
  return fitGamut(o);
}

/** Shapes the look found by the model so that it is pleasing: a weak look gets a bit stronger, extreme darkening and tinting of bright whites are limited. */
function settle(A) {
  let sid = 0; for (let i = 0; i < A[0].length; i += 3) sid += Math.hypot(A[0][i], A[0][i + 1], A[0][i + 2]); sid /= A[0].length / 3;
  const k = sid <= .06 ? 1.4 : sid <= .12 ? 1.4 + (1.12 - 1.4) * (sid - .06) / .06 : sid <= .20 ? 1.12 + (1 - 1.12) * (sid - .12) / .08 : 1, ss = (a, b, x) => smooth(clamp((x - a) / (b - a), 0, 1));
  for (const d of A) for (let i = 0; i < d.length; i += 3) {
    const L = OK17[i], C = Math.hypot(OK17[i + 1], OK17[i + 2]), white = ss(.62, 1, L) * Math.exp(-((C / .05) ** 2)); let l = d[i] * k; if (l < 0) l = -.13 * Math.tanh(-l / .13);
    d[i] = l * (1 - .55 * ss(.88, 1, L)); d[i + 1] *= k * (1 - .5 * white); d[i + 2] *= k * (1 - .5 * white);
  }
  return A;
}
function enlargeLook(d) { // 17 -> 33 colors per side
  const o = new Float32Array(N33 * 3); let q = 0;
  for (let r = 0; r < 33; r++) for (let g = 0; g < 33; g++) for (let b = 0; b < 33; b++) {
    const R = r >> 1, G = g >> 1, B = b >> 1, dr = r & 1, dg = g & 1, db = b & 1, n = (1 + dr) * (1 + dg) * (1 + db);
    for (let c = 0; c < 3; c++) { let s = 0; for (let i = 0; i <= dr; i++) for (let j = 0; j <= dg; j++) for (let k = 0; k <= db; k++) s += d[(((R + i) * 17 + G + j) * 17 + B + k) * 3 + c]; o[q++] = s / n; }
  }
  return o;
}

const SKIN_CAP = .19;
/** Reduces the recipe to a single table of 33 x 33 x 33 colors. residual: Oklab difference of 17 x 17 x 17 colors or null; c: result of analyze or null. */
export function getLut(residual, r, c = null) {
  const o = OK33.slice(), K = c?.skin ?? [], tw = skinWeight(OK33, K), n = o.length;
  if (residual && r.strength > 0) {
    const d = enlargeLook(residual); for (let i = 0; i < n; i++) d[i] *= r.strength;
    if (r.skin > 0 && K.length) {
      // Skin: hue and saturation changes are reduced, lightness changes a little. For a black and white look protection turns off, otherwise faces would stay in color.
      let s0 = 0, s1 = 0; for (let i = 0; i < n; i += 3) { const c0 = Math.hypot(OK33[i + 1], OK33[i + 2]); if (c0 > .06) { s0 += c0; s1 += Math.hypot(OK33[i + 1] + d[i + 1], OK33[i + 2] + d[i + 2]); } }
      const on = clamp((s1 / s0 - .22) / .25, 0, 1);
      for (let i = 0, j = 0; i < n; i += 3, j++) {
        const p = tw[j] * r.skin * on; if (p < 1e-7) continue;
        d[i] *= 1 - p * (d[i] < 0 ? .5 : .25); d[i + 1] *= 1 - p * .74; d[i + 2] *= 1 - p * .74;
        // Skin that gets darker with the same amount of color looks more orange: saturation must not grow because of darkening. Skin that is already very orange calms down a bit; very saturated colors like the red of a flag do not count as skin.
        const y1 = o[i + 1] + d[i + 1], y2 = o[i + 2] + d[i + 2], L0 = Math.max(o[i], .05), L1 = Math.max(o[i] + d[i], .05), S0 = Math.hypot(o[i + 1], o[i + 2]) / L0, S1 = Math.max(Math.hypot(y1, y2) / L1, 1e-4);
        let S2 = Math.max(Math.min(S1, S0), S1 * Math.min(1, L1 / L0)); S2 -= Math.max(S2 - SKIN_CAP, 0) * .55 * clamp((.36 - S2) / .10, 0, 1); d[i + 1] += y1 * p * (S2 / S1 - 1); d[i + 2] += y2 * p * (S2 / S1 - 1);
      }
    }
    for (let i = 0; i < n; i++) o[i] += d[i];
  }
  const t = [0, 0, 0], a = .30 * r.warmth, g = .16 * r.tint, gain = [a + g * .6, -g, -a + g * .6].map(Math.exp), up = r.vibrance > 0;
  for (let i = 0, j = 0; i < n; i += 3, j++) {
    if (r.warmth || r.tint) {
      o[i] = clamp(o[i], 0, 1.05); oklabToLinear(o[i], o[i + 1], o[i + 2], t, 0); linearToOklab(Math.max(t[0], 0) * gain[0], Math.max(t[1], 0) * gain[1], Math.max(t[2], 0) * gain[2], t, 0);
      const k = o[i] / Math.max(t[0], 1e-3); o[i + 1] = t[1] * k; o[i + 2] = t[2] * k;
    }
    let L = clamp(o[i], 0, 1.05);
    if (r.brightness) L = Math.max(L, 1e-5) ** Math.exp(-.62 * r.brightness);
    if (r.contrast) { const q = clamp(L, 0, 1); L += (r.contrast > 0 ? .85 : .55) * r.contrast * (L - .52) * 4 * q * (1 - q); }
    if (r.fade) { L = .20 * r.fade + (1 - .23 * r.fade) * L; o[i + 1] *= 1 - .18 * r.fade; o[i + 2] *= 1 - .18 * r.fade; }
    if (r.vibrance) { const C = Math.hypot(o[i + 1], o[i + 2]), k = Math.exp((up ? .75 : 1.3) * r.vibrance * (up ? (1 - .55 * clamp(C / .22, 0, 1)) * (1 - .45 * tw[j]) : 1)); o[i + 1] *= k; o[i + 2] *= k; }
    if (r.vibrance <= -.97) o[i + 1] = o[i + 2] = 0;
    o[i] = L;
  }
  return fitGamut(o);
}

/** Random numbers that are the same every time for the same seed. */
function random(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export class Engine {
  constructor(weights) { const all = readWeights(weights); this.light = part(all, 'light'); this.look = part(all, 'look'); this.faces = part(all, 'yunet'); this.presets = part(all, 'preset'); }

  /** Three suggestions of a built-in look. */
  presetLook(name) { const x = this.presets[name], n = 17 ** 3 * 3; return Array.from({ length: x.length / n }, (_, i) => x.subarray(i * n, (i + 1) * n)); }

  /** Studies the photo once: light setting, local shadow map, skin clusters. The result can be stored. */
  analyze(im) {
    const k = shrink(im, 1280), faces = yunet(this.faces, k), skin = skinClusters(k, faces), z = tiny(k), flipped = new Float32Array(z.length);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) for (let c = 0; c < 3; c++) flipped[(y * 64 + x) * 3 + c] = z[(y * 64 + 63 - x) * 3 + c];
    const a1 = lightNet(this.light, z), a2 = lightNet(this.light, flipped), t = Array.from(a1, (v, i) => (v + a2[i]) / 2); let color = 0; for (let i = 0; i < z.length; i += 3) color += Math.hypot(z[i + 1], z[i + 2]) / 4096;
    // A black and white photo does not get colored; warm light (sunset, lamp) is usually wanted, so it is cooled only a little.
    const colored = clamp((color - .004) / .006, 0, 1); t[1] *= (t[1] > 0 ? .75 : .5) * colored; t[2] *= colored;
    const small = shrink(im, 512), { width: w, height: h } = small, r = applyLut(small.data, lightLut(t), { scale: 1 / 255 }), y = new Float32Array(w * h); for (let i = 0; i < y.length; i++) y[i] = clamp(luma(r, i * 3), 0, 1);
    const [a, b] = guided(y, w, h, Math.max(9, Math.trunc(Math.max(w, h) * .07) | 1), .006), base = a.map((v, i) => v * y[i] + b[i]);
    // How much to lift the shadows? A bit if dark and bright are together (backlight); if a face is dark, until the face is bright enough to read.
    let dark = 0, bright = 0, mean = 0; for (let i = 0; i < y.length; i++) { if (base[i] < .30) dark++; if (base[i] > .62) bright++; mean += y[i]; } dark /= y.length; bright /= y.length; mean /= y.length;
    let shadow = .45 * Math.min(1, dark / .35) * Math.min(1, bright / .25); const o = h / k.height, whole = k.width * k.height, int = Math.trunc;
    const by = skin.length ? faces.filter((f) => f[2] * f[3] > .0008 * whole).map((f) => ({ area: f[2] * f[3], y0: Math.max(0, int((f[1] + .15 * f[3]) * o)), y1: Math.min(h, int((f[1] + .8 * f[3]) * o) + 1), x0: Math.max(0, int((f[0] + .2 * f[2]) * o)), x1: Math.min(w, int((f[0] + .8 * f[2]) * o) + 1) })).filter((q) => q.y1 > q.y0 && q.x1 > q.x0) : [];
    if (by.length) {
      const share = by.map((q) => Math.sqrt(q.area)), total = share.reduce((s, v) => s + v, 0), p = [0, 0, 0];
      const measure = (u) => by.reduce((s, q, i) => { const v = []; for (let j = q.y0; j < q.y1; j++) for (let x = q.x0; x < q.x1; x++) { const e = j * w + x; p[0] = r[e * 3]; p[1] = r[e * 3 + 1]; p[2] = r[e * 3 + 2]; lift(p, 0, base[e], u); v.push(luma(p, 0)); } return s + median(v) * share[i] / total; }, 0);
      const night = clamp((.34 - mean) / .16, 0, 1), target = .47 - .13 * night, yb = clamp((Math.max(...by.map((q) => q.area)) / whole - .001) / .012, 0, 1), top = (.55 + .8 * yb) * (1 - .5 * night);
      for (let u = shadow, i = 0; u < top + .01; u = shadow + .15 * ++i) { if (measure(u) >= target || u + .15 >= top + .01) { shadow = u; break; } }
    }
    return { light: t, a, b, w, h, shadow, skin, faces: faces.length };
  }

  /** Light correction of rows y0..y1 of a photo of width x height. data: bytes, step: numbers per pixel. */
  corrected(data, c, { width, height, y0 = 0, y1 = height, step = 3, lut = lightLut(c.light) }) {
    const r = applyLut(data, lut, { step, scale: 1 / 255 }); if (c.shadow < .02) return r;
    const near = (v, n) => { const p = clamp(v, 0, n - 1), i = Math.min(Math.floor(p), n - 2); return n < 2 ? [0, 0, 0] : [i, i + 1, p - i]; }, X = Array.from({ length: width }, (_, x) => near((x + .5) * c.w / width - .5, c.w));
    for (let y = y0, i = 0; y < y1; y++) {
      const [r0, r1, fy] = near((y + .5) * c.h / height - .5, c.h), p = r0 * c.w, q = r1 * c.w;
      for (let x = 0; x < width; x++, i += 3) {
        const [x0, x1, fx] = X[x], w0 = (1 - fy) * (1 - fx), w1 = (1 - fy) * fx, w2 = fy * (1 - fx), w3 = fy * fx;
        const a = c.a[p + x0] * w0 + c.a[p + x1] * w1 + c.a[q + x0] * w2 + c.a[q + x1] * w3, b = c.b[p + x0] * w0 + c.b[p + x1] * w1 + c.b[q + x0] * w2 + c.b[q + x1] * w3; lift(r, i, clamp(a * luma(r, i) + b, 0, 1), c.shadow);
      }
    }
    return r;
  }

  /** examples: images -> {residual: three looks, spread: distance of the examples from each other} */
  extractLook(examples) {
    const Z = examples.map((x) => readExample(this.look, tiny(shrink(x, 1280)))), A = settle(lookNet(this.look, Z)); let spread = 0;
    if (Z.length > 1) {
      const T = Z.map((z) => lookNet(this.look, [z])[0]), n = T[0].length, m = new Float32Array(n); for (const t of T) for (let i = 0; i < n; i++) m[i] += t[i] / T.length;
      for (const t of T) for (let i = 0; i < n; i += 3) spread += Math.hypot(t[i] - m[i], t[i + 1] - m[i + 1], t[i + 2] - m[i + 2]); spread /= T.length * n / 3;
    }
    return { residual: A, spread };
  }

  /** Full-size saving, strip by strip. rows(y0, y1) gives RGBA bytes of the original, put(y0, RGBA bytes) takes the result. */
  async process({ width, height, rows, put, progress }, c, residual, r, seed = 1) {
    const light = lightLut(c.light), L = getLut(residual, r, c), long = Math.max(width, height), high = Math.max(64, Math.floor(1e6 / width)), k = r.correction, dice = random(seed); let grain = null;
    if (r.grain > 0) grain = makeGrain(width, height, seed);
    for (let y0 = 0; y0 < height; y0 += high) {
      const y1 = Math.min(height, y0 + high), data = await rows(y0, y1); let x;
      if (k > 0) { x = this.corrected(data, c, { width, height, y0, y1, step: 4, lut: light }); if (k < 1) for (let i = 0, j = 0; i < x.length; i++) { x[i] = x[i] * k + data[j] / 255 * (1 - k); j += i % 3 === 2 ? 2 : 1; } } else { x = new Float32Array((y1 - y0) * width * 3); for (let i = 0, j = 0; i < x.length; i++) { x[i] = data[j] / 255; j += i % 3 === 2 ? 2 : 1; } }
      applyLut(x, L, { out: x });
      for (let y = y0, i = 0, j = 0; y < y1; y++) for (let q = 0; q < width; q++, i += 3, j += 4) {
        let f = 1, s = 0;
        if (r.vignette > 0) { const u = clamp((Math.hypot(((q + .5) / width - .5) * width / long, ((y + .5) / height - .5) * height / long) / .7071 - .35) / .7, 0, 1); f = 1 - .55 * r.vignette * smooth(u); }
        if (grain) s = grain(q, y) * .09 * r.grain * (1 - Math.abs(2 * luma(x, i) * f - 1) * .6);
        for (let e = 0; e < 3; e++) data[j + e] = clamp(Math.floor((x[i + e] * f + s) * 255 + dice()), 0, 255); // rounding with fine noise: no banding in the sky
        data[j + 3] = 255;
      }
      await put(y0, data); progress?.(y1 / height);
    }
  }
}
function makeGrain(width, height, seed) {
  const s = Math.min(1, 1400 / Math.max(width, height)), w = Math.max(2, Math.round(width * s)), h = Math.max(2, Math.round(height * s)), G = new Float32Array(w * h), d = random(seed ^ 0x5bd1e995);
  for (let i = 0; i < G.length; i += 2) { const a = Math.sqrt(-2 * Math.log(1 - d())), b = 2 * Math.PI * d(); G[i] = a * Math.cos(b); if (i + 1 < G.length) G[i + 1] = a * Math.sin(b); }
  if (s === 1) return (x, y) => G[y * w + x];
  // Cubic enlarging, as in OpenCV; afterwards the spread is brought back to 1.
  const cubic = (f) => { const A = -.75, w0 = ((A * (f + 1) - 5 * A) * (f + 1) + 8 * A) * (f + 1) - 4 * A, w1 = ((A + 2) * f - (A + 3)) * f * f + 1, g = 1 - f, w2 = ((A + 2) * g - (A + 3)) * g * g + 1; return [w0, w1, w2, 1 - w0 - w1 - w2]; };
  const axis = (n, m) => Array.from({ length: n }, (_, i) => { const p = (i + .5) * m / n - .5, f = Math.floor(p); return [[-1, 0, 1, 2].map((k) => clamp(f + k, 0, m - 1)), cubic(p - f)]; }), X = axis(width, w), Y = axis(height, h);
  const at = (x, y) => { const [ix, wx] = X[x], [iy, wy] = Y[y]; let t = 0; for (let j = 0; j < 4; j++) { const p = iy[j] * w; t += wy[j] * (wx[0] * G[p + ix[0]] + wx[1] * G[p + ix[1]] + wx[2] * G[p + ix[2]] + wx[3] * G[p + ix[3]]); } return t; };
  let v = 0; for (let i = 0; i < 20000; i++) v += at(Math.floor(d() * width), Math.floor(d() * height)) ** 2; const g = 1 / Math.sqrt(v / 20000); return (x, y) => at(x, y) * g;
}

/** Colors of a small image (bytes or 0..1 numbers) after the table. */
export const render = (im, lut) => ({ data: toBytes(applyLut(im.data, lut, { scale: 1 / 255 })), width: im.width, height: im.height });
/** The table as the drawing code wants it: RGBA bytes, red changes fastest. */
export function lutBytes(L) {
  const x = new Uint8Array(N33 * 4).fill(255); let q = 0;
  for (let b = 0; b < 33; b++) for (let g = 0; g < 33; g++) for (let r = 0; r < 33; r++, q += 4) { const p = ((r * 33 + g) * 33 + b) * 3; for (let c = 0; c < 3; c++) x[q + c] = L[p + c] * 255 + .5; }
  return x;
}
