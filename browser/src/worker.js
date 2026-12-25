/** Does the work of app/server.py inside the browser. Two of these run side by side: one for the long jobs (opening and saving photos), one for everything that must answer at once. */
import { Engine, getLut, lutBytes, makeRecipe, render } from './engine.js';
import { median, shrink, toBytes } from './color.js';
import { autoName, describe, optionNames } from './describe.js';
import { cropBorder } from './example.js';
import { parse } from './phrases.js';
import { Refused, develop, exifOf, jpeg, largest, open, reader, small, withExif, zip } from './pictures.js';
import * as store from './store.js';
import { VERSION } from './version.js';

const id = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
const cleanName = (a, y = '') => (typeof a === 'string' ? a.replace(/\s+/g, ' ').trim().slice(0, 40) : '') || y;
let engine, presets, tell = () => {};

// ---- photos
const photoOut = (p) => ({ id: p.id, name: p.name, width: p.width, height: p.height, faces: p.analysis.faces, rev: p.version, raw: p.raw, corrected: p.corrected, thumb: p.thumb });
async function prepare(p) {
  const im = await open(p.file), h = small(im, 1600), analysis = engine.analyze(h), c = { data: toBytes(engine.corrected(h.data, analysis, h)), width: h.width, height: h.height };
  Object.assign(p, { width: im.width, height: im.height, analysis, version: VERSION }); im.close();
  [p.raw, p.corrected, p.thumb] = await Promise.all([jpeg(h, .94), jpeg(c, .94), jpeg(shrink(c, 420), .86)]);
  return p;
}
/** After an update of the app old photos are studied again. */
async function photo(k) {
  const p = await store.get('photos', k); if (!p) throw new Refused('Photo not found.');
  if (p.version !== VERSION) await store.put('photos', await prepare(p));
  return p;
}
// ---- looks
const HINTS = ['Your examples look quite different from each other. Keep the ones with the same mood for a better result.', 'With 3-5 examples of the same mood I can catch the look much better.'];
const lookOut = (t) => ({ id: t.id, name: t.name, preset: false, rev: t.rev, examples: t.examples.map(({ n, image }) => ({ n, url: image })), cover: t.examples[0].image, hint: t.hint, description: t.description });
const presetOut = (b) => ({ id: b.id, name: b.name, preset: true, rev: '', cover: b.cover, examples: [], hint: null, description: b.description });
async function study(t) {
  const L = []; for (const { image } of t.examples) { const im = await open(image); L.push(small(im, 900)); im.close(); }
  const { residual, spread } = engine.extractLook(L), n = L.length;
  return Object.assign(t, { residual, version: VERSION, rev: id().slice(0, 6), hint: n > 1 && spread > .066 ? HINTS[0] : n < 3 ? HINTS[1] : null, description: describe(residual[0]) });
}
async function takeExamples(t, files) {
  if (t.examples.length + files.length > 20) throw new Refused('A look can have at most 20 examples.');
  for (const f of files) { const im = await open(await develop(f)), x = small(im, 1600); im.close(); t.examples.push({ n: ++t.counter, image: await jpeg(shrink(cropBorder(x), 900), .92) }); }
}
async function look(k) {
  const t = await store.get('looks', k); if (!t) throw new Refused('Look not found.');
  if (t.version !== VERSION) await store.put('looks', await study(t));
  return t;
}
async function residualOf(k) { return k === null || k === undefined ? null : presets.some((b) => b.id === k) ? engine.presetLook(k) : (await look(k)).residual; }
const pick = (A, r) => (A ? A[Math.min(r.option, A.length - 1)] : null);
const recent = new Map(); // the last photos and looks: moving a slider must not read them again
async function keep(key, read) { let v = recent.get(key); if (v) recent.delete(key); else v = await read(); recent.set(key, v); if (recent.size > 12) recent.delete(recent.keys().next().value); return v; }
const analysisOf = (k) => keep(`photo ${k}`, async () => (await photo(k)).analysis), looksOf = (k) => (k ? keep(`look ${k}`, () => residualOf(k)) : null);

// ---- taste: average of the last saved settings, kept close to zero when there is little data
const TASTE = ['strength', 'warmth', 'tint', 'brightness', 'contrast', 'vibrance', 'fade', 'grain', 'vignette'];
async function taste(k) {
  const r = makeRecipe(); if (!k) return r;
  const z = (await store.all('taste')).filter((x) => x.look === k).sort((a, b) => a.time - b.time).slice(-8); if (new Set(z.map((x) => x.photo)).size < 3) return r;
  for (const f of TASTE) r[f] = Math.round((r[f] + z.length / (z.length + 3) * (median(z.map((x) => x.recipe[f])) - r[f])) * 100) / 100;
  return r;
}
// ---- saving
async function save(k, t, recipe, progress = tell) {
  const p = await photo(k), r = makeRecipe(recipe), A = pick(await residualOf(t), r), name = t ? presets.find((b) => b.id === t)?.name ?? (await look(t)).name : 'corrected';
  let im = await open(p.file); const [c, x, s] = largest(im.width, im.height);
  if (s < 1) { const y = await createImageBitmap(im, { resizeWidth: c.width, resizeHeight: c.height, resizeQuality: 'high' }); im.close(); im = y; }
  const { width, height } = c, rows = reader(im);
  await engine.process({ width, height, rows, progress, put: (y, data) => x.putImageData(new ImageData(data, width, data.length / width / 4), 0, y) }, p.analysis, A, r, parseInt(k.slice(0, 8), 16)); im.close();
  const blob = await withExif(await c.convertToBlob({ type: 'image/jpeg', quality: .95 }), await exifOf(p.file)); c.width = c.height = 1;
  await store.put('taste', { id: `${t} ${k}`, look: t, photo: k, recipe: r, time: Date.now() });
  return { url: blob, name: `${p.name} - ${name}`.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().slice(0, 120) + '.jpg', size: blob.size };
}

const own = async (k) => { if (presets.some((b) => b.id === k)) throw new Refused('Built-in looks cannot be changed.'); return look(k); };
const DO = {
  async start({ models, list }) { presets = list; engine = new Engine(models); },
  async photos() { return (await store.all('photos')).sort((a, b) => b.time - a.time).map(photoOut); },
  async uploadPhoto(file) {
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
    const known = await store.get('photos', hash); if (known) return [photoOut(known)]; // the same file added twice
    const p = await prepare({ id: hash, name: file.name.replace(/\.[^.]*$/, '').slice(0, 80) || 'photo', time: Date.now(), file: await develop(file) }); await store.put('photos', p); return [photoOut(p)];
  },
  async deletePhoto(k) { recent.delete(`photo ${k}`); await store.remove('photos', k); return {}; },
  async looks() { return [...(await store.all('looks')).sort((a, b) => b.time - a.time).map(lookOut), ...presets.map(presetOut)]; },
  async createLook(name, files) {
    const t = { id: id(), name: cleanName(name), examples: [], counter: 0, time: Date.now() }; await takeExamples(t, files); await study(t);
    t.name ||= autoName(t.description, new Set((await store.all('looks')).map((x) => x.name))); await store.put('looks', t); return lookOut(t);
  },
  async addExample(k, files) { const t = await own(k); await takeExamples(t, files); await study(t); await store.put('looks', t); return lookOut(t); },
  async deleteExample(k, n) {
    const t = await own(k), left = t.examples.filter((e) => e.n !== n); if (left.length === t.examples.length) throw new Refused('Example not found.'); if (!left.length) throw new Refused('A look needs at least one example.');
    t.examples = left; await study(t); await store.put('looks', t); return lookOut(t);
  },
  async renameLook(k, name) { const t = await own(k); t.name = cleanName(name, t.name); await store.put('looks', t); return lookOut(t); },
  async deleteLook(k) { await own(k); recent.delete(`look ${k}`); await store.remove('looks', k); return {}; },
  async options(k, t) {
    const [p, A, r] = [await photo(k), await residualOf(t), await taste(t)]; if (!A) return { options: [], recipe: makeRecipe() };
    const x = await open(p.corrected), im = small(x, 640), names = optionNames(A), options = []; x.close();
    for (const [i, a] of A.entries()) options.push({ option: i, name: names[i], description: describe(a), url: await jpeg(render(im, getLut(a, { ...r, option: i }, p.analysis)), .88) });
    return { options, recipe: r };
  },
  /** Small version of the photo in every look: you choose a look by its result, not by its name. */
  async covers(k) {
    const p = await photo(k), x = await open(p.thumb), im = small(x, 210), covers = {}, r = makeRecipe(); x.close();
    for (const t of [...(await store.all('looks')).map((q) => q.id), ...presets.map((b) => b.id)]) covers[t] = await jpeg(render(im, getLut((await residualOf(t))[0], r, p.analysis)), .88);
    return { covers };
  },
  async lut(k, t, recipe) { const r = makeRecipe(recipe); return lutBytes(getLut(pick(await looksOf(t), r), r, await analysisOf(k))); },
  async say(recipe, text) { const [r, reply, understood] = parse(String(text ?? ''), makeRecipe(recipe)); return { recipe: r, reply, understood }; },
  save,
  /** One photo after the other; tell() reports how far it is. */
  async batch(photos, t, recipe) {
    const results = [], files = [], seen = new Map(); let completed = 0;
    for (const k of photos) {
      try { const s = await save(k, t, recipe, null), n = (seen.get(s.name) ?? 0) + 1; seen.set(s.name, n); results.push({ photo: k, url: s.url, name: s.name }); files.push({ name: n === 1 ? s.name : `${s.name.slice(0, -4)} (${n}).jpg`, blob: s.url }); } catch (e) { console.warn('batch', e); }
      tell({ completed: ++completed });
    }
    if (!files.length) throw new Refused('No photo could be processed.');
    return { results, zip: await zip(files) };
  },
};

let line = Promise.resolve(); // one job after the other
onmessage = ({ data: { no, name, args } }) => {
  line = line.then(async () => {
    tell = (progress) => postMessage({ no, progress });
    if (/^(create|add|delete|rename)/.test(name)) recent.clear();
    try { const value = await DO[name](...args); postMessage({ no, value }, value instanceof Uint8Array ? [value.buffer] : []); } catch (e) {
      if (!(e instanceof Refused)) console.error(name, e);
      postMessage({ no, error: e instanceof Refused || e.constructor === Error ? e.message : 'Something unexpected happened. Try again.' });
    }
  });
};
