/** Cleaning an example photo: borders, black bars and screenshot edges are removed so that they do not spoil the look. Same as engine/example.py. */
import { median, shrink } from './color.js';

/** e: how much of each row equals the background color -> [start, end] */
function axis(e, full = .985, az = .6) {
  const n = e.length; if (e.filter((v) => v > full).length < .03 * n) return [0, n];
  const r = Math.max(3, Math.floor(n / 40)) | 1, k = r >> 1, spread = (x, f) => x.map((_, i) => f(...x.slice(Math.max(0, i - k), i + k + 1)));
  const inner = spread(spread(e.map((v) => (v < az ? 1 : 0)), Math.max), Math.min); let best = null;
  for (let i = 0; i < n; i++) if (inner[i]) { let j = i; while (j < n && inner[j]) j++; if (!best || j - i > best[1] - best[0]) best = [i, j]; i = j; }
  return best && best[1] - best[0] > .2 * n ? best : [0, n];
}
/** Removes plain borders and the interface rows of a screenshot; when unsure it leaves the image alone. */
export function cropBorder(im) {
  const { width: w, height: h } = im, s = Math.min(1, 500 / Math.max(h, w)), k = shrink(im, 500), a = [0, k.height, 0, k.width], at = (y, x) => (y * k.width + x) * 3;
  for (let round = 0; round < 2; round++) for (const ax of [0, 1]) {
    const [y0, y1, x0, x1] = a, rows = ax === 0 ? y1 - y0 : x1 - x0, cols = ax === 0 ? x1 - x0 : y1 - y0, px = (r, c) => (ax === 0 ? at(y0 + r, x0 + c) : at(y0 + c, x0 + r));
    for (const edge of [0, rows - 1]) {
      const z = [0, 1, 2].map((c) => median(Array.from({ length: cols }, (_, i) => k.data[px(edge, i) + c]))), near = (r, c) => { const p = px(r, c); return Math.abs(k.data[p] - z[0]) <= 6 && Math.abs(k.data[p + 1] - z[1]) <= 6 && Math.abs(k.data[p + 2] - z[2]) <= 6; };
      const share = (r) => { let n = 0; for (let c = 0; c < cols; c++) if (near(r, c)) n++; return n / cols; };
      if (share(edge) < .97) continue;
      const [b, c] = axis(Array.from({ length: rows }, (_, r) => share(r))), i = ax * 2; a[i + 1] = a[i] + c; a[i] += b; break;
    }
  }
  let [y0, y1, x0, x1] = a.map((v) => Math.round(v / s)); if ((y1 - y0) * (x1 - x0) > .985 * h * w || y1 - y0 < 40 || x1 - x0 < 40) return im;
  const e = s < 1 ? 2 : 0; y1 = Math.min(h, Math.max(y0 + 41, y1 - e)); x1 = Math.min(w, Math.max(x0 + 41, x1 - e)); y0 += e; x0 += e;
  const data = new Uint8ClampedArray((y1 - y0) * (x1 - x0) * 3); for (let y = y0; y < y1; y++) data.set(im.data.subarray((y * w + x0) * 3, (y * w + x1) * 3), (y - y0) * (x1 - x0) * 3);
  return { data, width: x1 - x0, height: y1 - y0 };
}
