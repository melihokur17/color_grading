/** Describes a look in plain English: a name and a description from measurable features. Same as engine/describe.py. */
import { OK17 } from './color.js';

const N = 17 ** 3, C17 = Float32Array.from({ length: N }, (_, i) => Math.hypot(OK17[i * 3 + 1], OK17[i * 3 + 2]));
// How often colors occur in ordinary photos: medium lightness and low saturation are more common.
const WEIGHT = Float64Array.from({ length: N }, (_, i) => Math.exp(-.5 * ((OK17[i * 3] - .58) / .24) ** 2) * Math.exp(-.5 * (C17[i] / .07) ** 2));
{ const t = WEIGHT.reduce((a, b) => a + b, 0); for (let i = 0; i < N; i++) WEIGHT[i] /= t; }
const GRAY = Array.from({ length: 17 }, (_, i) => i * 17 * 17 + i * 17 + i);

export function feature(d) {
  const L = GRAY.map((g) => OK17[g * 3]), l = GRAY.map((g) => OK17[g * 3] + d[g * 3]);
  const at = (v) => { let i = 0; while (i < 15 && L[i + 1] < v) i++; return l[i] + (l[i + 1] - l[i]) * (v - L[i]) / (L[i + 1] - L[i]); };
  let light = 0, a = 0, b = 0, c1 = 0, c0 = 0, ws = 0, wh = 0; const shadow = [0, 0], highlight = [0, 0];
  for (let i = 0; i < N; i++) {
    const w = WEIGHT[i], d1 = d[i * 3 + 1], d2 = d[i * 3 + 2]; light += w * d[i * 3]; a += w * d1; b += w * d2;
    if (C17[i] > .05 && C17[i] < .16) { c0 += w * C17[i]; c1 += w * Math.hypot(OK17[i * 3 + 1] + d1, OK17[i * 3 + 2] + d2); }
    if (OK17[i * 3] < .42) { ws += w; shadow[0] += w * d1; shadow[1] += w * d2; } if (OK17[i * 3] > .75) { wh += w; highlight[0] += w * d1; highlight[1] += w * d2; }
  }
  return { warm: a * .35 + b * .94, pink: a, light, contrast: (at(.78) - at(.38)) / .40 - 1, black: at(.12) - .12, vivid: Math.log(c1 / c0 + 1e-6), shadow: shadow.map((v) => v / ws), highlight: highlight.map((v) => v / wh) };
}
function colorName([x, y]) {
  if (Math.hypot(x, y) < .013) return null;
  const a = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  return [[20, 'pink'], [50, 'red'], [80, 'orange'], [112, 'golden'], [165, 'green'], [225, 'teal'], [285, 'blue'], [325, 'purple'], [361, 'pink']].find(([s]) => a < s)[1];
}
export function describe(residual) {
  const f = feature(residual), s = [];
  if (f.vivid < -1.3) s.push([9, 'black and white']);
  else {
    if (Math.abs(f.warm) > .008) s.push([Math.abs(f.warm) / .012, f.warm > 0 ? 'warm' : 'cool']);
    const g = colorName(f.shadow), p = colorName(f.highlight);
    if (g && p && g !== p) s.push([2.2, `shadows ${g}, highlights ${p}`]);
    else if (g && Math.hypot(...f.shadow) > 1.6 * Math.hypot(...f.highlight)) s.push([1.6, `shadows ${g}`]);
    if (f.vivid < -.16) s.push([-f.vivid / .16, 'calm colors']);
    if (f.vivid > .12) s.push([f.vivid / .12, 'vivid colors']);
  }
  if (f.black > .045) s.push([f.black / .045, 'faded blacks']);
  if (f.contrast > .12) s.push([f.contrast / .12, 'punchy']);
  if (f.contrast < -.12) s.push([-f.contrast / .12, 'soft']);
  if (f.light > .035) s.push([f.light / .035, 'bright']);
  if (f.light < -.035) s.push([-f.light / .035, 'dark']);
  const t = s.sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, n]) => n).join(', ') || 'barely touches the photo';
  return t[0].toUpperCase() + t.slice(1);
}
const DIFF = [['warm', .010, 'Warmer', 'Cooler'], ['light', .030, 'Brighter', 'Darker'], ['contrast', .11, 'Punchier', 'Softer'], ['vivid', .15, 'More vivid', 'Calmer'], ['black', .035, 'More faded', 'Deeper'], ['pink', .011, 'Pinker', 'Greener']];
/** Names for the three suggestions: the first is 'Best match', the others are named after how they differ most from the first. */
export function optionNames(residuals) {
  const F = residuals.map(feature), A = ['Best match']; for (const f of F) f.vivid = Math.max(f.vivid, -1.4);
  for (const f of F.slice(1)) {
    if (f.vivid <= -1.3 && F[0].vivid > -1.3 && !A.includes('Black and white')) { A.push('Black and white'); continue; }
    const s = DIFF.map(([k, o, p, n]) => [Math.abs(f[k] - F[0][k]) / o, f[k] > F[0][k] ? p : n]).sort((a, b) => b[0] - a[0]);
    A.push(s.find(([, n]) => !A.includes(n))?.[1] ?? 'Another take');
  }
  return A;
}
/** A look without a typed name gets a short one from its appearance: 'Cool and dark'. If the name exists, a number is added. */
export function autoName(description, taken) {
  const b = [...new Set(description.split(', ').map((x) => x[0].toLowerCase() + x.slice(1)).filter((x) => !x.startsWith('highlights')).map((x) => x.replace(/^shadows | colors$| blacks$/g, '')))].slice(0, 2);
  const a = description.startsWith('Barely') ? 'Natural' : b.join(' and ')[0].toUpperCase() + b.join(' and ').slice(1);
  for (let i = 1; ; i++) { const n = i === 1 ? a : `${a} ${i}`; if (!taken.has(n)) return n; }
}
