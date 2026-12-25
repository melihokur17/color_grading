/** Does the browser version give the same result as the Python engine? First dump.py, then: node compare.mjs folder models.bin */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Engine, getLut, makeRecipe } from '../src/engine.js';
import { shrink, toBytes, toFloats } from '../src/color.js';
import { yunet } from '../src/nets.js';
import { describe, optionNames } from '../src/describe.js';
import { cropBorder } from '../src/example.js';
import { parse } from '../src/phrases.js';

const [folder, models] = process.argv.slice(2), J = JSON.parse(readFileSync(join(folder, 'answers.json')));
const raw = (n) => { const b = readFileSync(join(folder, n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }, f4 = (n) => new Float32Array(raw(n)), u1 = (n) => new Uint8ClampedArray(raw(n));
let failed = 0; const show = (n) => (Math.abs(n) < .001 ? n.toExponential(1) : n.toFixed(4));
const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`  ${ok ? 'ok ' : 'FAILED'} ${name} ${extra}`); };
const diff = (a, b) => { let m = 0, s = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); s += d; if (d > m) m = d; } return a.length === b.length ? [m, s / a.length] : [Infinity, Infinity]; };
const close = (name, a, b, max, mean, unit = '') => { const [m, s] = diff(a, b); check(name, m <= max && s <= mean, `largest ${show(m)} mean ${show(s)}${unit}`); };
const time = (f) => { const t = performance.now(), y = f(); return [y, Math.round(performance.now() - t)]; };

const b = readFileSync(models), [M, tm] = time(() => new Engine(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))); console.log('models read in', tm, 'ms');
const IM = J.photos.map((p, i) => ({ data: u1(`${i}.rgb`), width: p.width, height: p.height }));
const [three, t3] = time(() => M.extractLook(IM.slice(0, 3).map((x) => shrink(x, 900)))), one = M.extractLook([shrink(IM[0], 900)]), flat = (A) => Float32Array.from(A.flatMap((a) => [...a]));
console.log('look from 3 examples', t3, 'ms'); close('look, 3 examples', flat(three.residual), f4('look3.f4'), .004, .0004); close('look, 1 example', flat(one.residual), f4('look1.f4'), .004, .0004);
check('distance of the examples', Math.abs(three.spread - J.spread) < .001, `${show(three.spread)} ${show(J.spread)}`);
const same = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a) === JSON.stringify(b) ? '' : `${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);
same('descriptions', [...three.residual, ...one.residual].map(describe), [...J.describe, ...J.describe1]); same('names', [optionNames(three.residual), optionNames(one.residual)], [J.names, J.names1]);
const whole = f4('look3.f4'), A = [0, 1, 2].map((i) => whole.slice(i * whole.length / 3, (i + 1) * whole.length / 3));
for (const [i, p] of J.photos.entries()) {
  const im = IM[i], k = shrink(im, 1280), [faces, tf] = time(() => yunet(M.faces, k)), [c, ta] = time(() => M.analyze(im)); console.log(`photo ${i} ${im.width} x ${im.height}: faces ${tf} ms, everything ${ta} ms`);
  const by = (a, q) => a[0] - q[0]; let off = 0; if (faces.length === p.faces.length) { const [F, G] = [[...faces].sort(by), [...p.faces].sort(by)]; F.forEach((f, j) => f.slice(0, 4).forEach((v, q) => { off = Math.max(off, Math.abs(v - G[j][q])); })); }
  if (!i) { const slow = yunet(M.faces, k, .72, .3, true); check('the same faces without WebAssembly', slow.length === faces.length && slow.every((f, j) => f.every((v, q) => Math.abs(v - faces[j][q]) < .05))); }
  check('faces', faces.length === p.faces.length && off < 3, `${faces.length} of ${p.faces.length}, off by ${off.toFixed(1)} px`); close('light', c.light, p.light, .01, .004); check('shadows', Math.abs(c.shadow - p.shadow) < .04, `${show(c.shadow)} ${show(p.shadow)}`);
  const h = shrink(im, 1000), t = M.corrected(h.data, c, { width: h.width, height: h.height }), [m, s] = diff(t, f4(`${i}.corrected.f4`)); check('corrected photo', s * 255 < 1, `mean ${(s * 255).toFixed(2)}/255 largest ${(m * 255).toFixed(1)}`);
  let tl = 0; const L = J.recipes.map((r, j) => { const q = makeRecipe(r), [l, z] = time(() => getLut(A[q.option], q, c)); tl += z; return diff(l, f4(`${i}.lut${j}.f4`)); }); check('tables', L.every(([, v]) => v * 255 < 1), `mean ${L.map(([, v]) => (v * 255).toFixed(2)).join(' ')} /255, ${Math.round(tl / L.length)} ms each`);
  const out = new Uint8Array(im.width * im.height * 3), t0 = performance.now();
  await M.process({ width: im.width, height: im.height, rows: (y0, y1) => { const o = new Uint8ClampedArray((y1 - y0) * im.width * 4); for (let q = y0 * im.width * 3, z = 0; z < o.length; z += 4, q += 3) { o[z] = im.data[q]; o[z + 1] = im.data[q + 1]; o[z + 2] = im.data[q + 2]; } return o; }, put: (y, d) => { for (let q = y * im.width * 3, z = 0; z < d.length; z += 4, q += 3) { out[q] = d[z]; out[q + 1] = d[z + 1]; out[q + 2] = d[z + 2]; } } }, c, A[0], makeRecipe(J.recipes[5]));
  const [mo, so] = diff(out, u1(`${i}.out.rgb`)); check('saved photo', so < 1.2, `mean ${so.toFixed(2)}/255 largest ${mo}, ${Math.round(performance.now() - t0)} ms`);
  const s2 = { data: u1(`${i}.screen.rgb`), width: p.screen[0], height: p.screen[1] }, d = cropBorder(s2), n = cropBorder(im); check('screenshot edges', Math.abs(d.width - p.crop[0]) < 4 && Math.abs(d.height - p.crop[1]) < 4 && (n === im) === p.same, `${d.width} x ${d.height} instead of ${p.crop.join(' x ')}`);
}
let bad = 0; for (const [text, r, y, reply, ok] of J.say) { const [a, s, k] = parse(text, r); if (JSON.stringify(a) !== JSON.stringify(y) || s !== reply || k !== ok) { if (bad++ < 5) console.log(text, JSON.stringify(r), '\n ', s, JSON.stringify(a), '\n ', reply, JSON.stringify(y)); } } check('typed wishes', bad === 0, `${J.say.length - bad} of ${J.say.length}`);
console.log(failed ? `${failed} failed` : 'All good'); process.exit(failed ? 1 : 0);
