/** The same functions as app/web/js/api.js, but the work is done by two workers in this browser. Images arrive as blobs and get an address here. */
import { VERSION } from '../engine/version.js';

/** The part that does the work could not be started. */
export class ServerDown extends Error {
  constructor() { super('The app could not be loaded. Check your internet connection.'); }
}
/** The request could not be done. message is shown to the user as it is. */
export class ServerError extends Error {}

class Helper {
  #waiting = new Map();
  #no = 0;
  constructor() {
    this.worker = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      const w = this.#waiting.get(data.no);
      if (!w) return;
      if ('progress' in data) return w.progress?.(data.progress);
      this.#waiting.delete(data.no);
      if (data.error) w.reject(new ServerError(data.error)); else w.resolve(data.value);
    };
    this.worker.onerror = () => { for (const w of this.#waiting.values()) w.reject(new ServerDown()); this.#waiting.clear(); };
  }
  call(name, args, { progress, signal } = {}) {
    return new Promise((resolve, reject) => {
      const no = ++this.#no;
      const drop = () => { this.#waiting.delete(no); reject(new DOMException('Canceled', 'AbortError')); };
      if (signal?.aborted) return drop();
      signal?.addEventListener('abort', drop, { once: true });
      this.#waiting.set(no, { resolve, reject, progress });
      this.worker.postMessage({ no, name, args });
    });
  }
}

/** 'starting' while the models are loaded, then 'up'. 'down' if they cannot be reached; tries again by itself. */
class Connection extends EventTarget {
  status = 'unknown';
  #set(next) { if (this.status !== next) { this.status = next; this.dispatchEvent(new Event(next)); } }
  down() {}
  poll() { return this.loading ??= this.#load(); }
  async #load() {
    for (let delay = 1000; ; delay = Math.min(delay * 1.5, 8000)) {
      this.#set('starting');
      try {
        const get = async (path, kind) => { const y = await fetch(new URL(`../${path}?${VERSION}`, import.meta.url)); if (!y.ok) throw new Error(path); return y[kind](); };
        const [models, list] = await Promise.all([get('models.bin', 'arrayBuffer'), get('looks.json', 'json')]);
        for (const b of list) b.cover = new URL(`../looks/${b.id}.jpg`, import.meta.url).href;
        quick = new Helper(); heavy = new Helper();
        await Promise.all([quick, heavy].map((h) => h.call('start', [{ models, list }])));
        return this.#set('up');
      } catch (e) { console.error(e); quick?.worker.terminate(); heavy?.worker.terminate(); this.#set('down'); }
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  whenUp() { return this.status === 'up' ? Promise.resolve() : new Promise((r) => this.addEventListener('up', r, { once: true })); }
}
let quick, heavy;
export const connection = new Connection();

// Addresses for blobs. The same picture keeps its address: the page compares lists to see what changed.
const addresses = new Map();
function address(key, blob) {
  if (typeof blob === 'string') return blob;
  if (!addresses.has(key)) addresses.set(key, URL.createObjectURL(blob));
  return addresses.get(key);
}
function forget(prefix) { for (const [k, url] of addresses) if (k.startsWith(prefix)) { addresses.delete(k); setTimeout(() => URL.revokeObjectURL(url), 60000); } }
const photoOf = ({ rev, ...p }) => { for (const k of ['raw', 'corrected', 'thumb']) p[k] = address(`photo ${p.id} ${rev} ${k}`, p[k]); return p; };
const lookOf = (t) => (t.preset ? t : { ...t, examples: t.examples.map((e) => ({ n: e.n, url: address(`look ${t.id} ${e.n}`, e.url) })), cover: address(`look ${t.id} ${t.examples[0].n}`, t.cover) });
const once = (blob, ms = 15 * 60000) => { const url = URL.createObjectURL(blob); setTimeout(() => URL.revokeObjectURL(url), ms); return url; };
let small = []; // suggestions and covers: only the newest are needed
const preview = (blob) => { const url = URL.createObjectURL(blob); small.push(url); if (small.length > 200) for (const u of small.splice(0, 80)) URL.revokeObjectURL(u); return url; };

/** Asks the browser not to clear the photos when space gets short. */
let asked = false;
const stay = () => { if (!asked) { asked = true; navigator.storage?.persist?.().catch(() => {}); } };

/** Pictures out of an example video, spread over its length; near repeats and black ones are left out. */
async function frames(file, progress, signal) {
  const v = document.createElement('video'), url = URL.createObjectURL(file), until = (event) => new Promise((y, n) => { v.addEventListener(event, y, { once: true }); v.addEventListener('error', n, { once: true }); setTimeout(n, 15000); });
  v.muted = v.playsInline = true; v.preload = 'auto';
  try {
    const ready = until('loadeddata'); v.src = url; await ready;
    const s = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas'), t = document.createElement('canvas'), out = [], seen = []; c.width = v.videoWidth * s; c.height = v.videoHeight * s; t.width = t.height = 12;
    for (let i = 0; i < 12 && out.length < 8; i++) {
      signal?.throwIfAborted(); const moved = until('seeked'); v.currentTime = v.duration * (i + .5) / 12; await moved; progress?.((i + 1) / 12);
      const x = t.getContext('2d', { willReadFrequently: true }); x.drawImage(v, 0, 0, 12, 12); const p = x.getImageData(0, 0, 12, 12).data, far = (q) => p.reduce((a, b, j) => a + Math.abs(b - q[j]), 0) / p.length;
      if (Math.max(...p.filter((_, j) => j % 4 < 3)) < 24 || seen.some((q) => far(q) < 4)) continue;
      seen.push(p); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); out.push(new File([await new Promise((r) => c.toBlob(r, 'image/jpeg', .92))], `${file.name} ${out.length + 1}.jpg`, { type: 'image/jpeg' }));
    }
    if (out.length) return out; throw new Error('empty');
  } catch (e) { if (e?.name === 'AbortError') throw e; throw new ServerError('This video could not be read.'); } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}

const jobs = new Map();
export const api = {
  looks: async () => (await quick.call('looks', [])).map(lookOf),
  createLook: async (name, files, progress, signal) => { stay(); return lookOf(await quick.call('createLook', [name, files], { signal })); },
  addExample: async (id, files, progress, signal) => lookOf(await quick.call('addExample', [id, files], { signal })),
  deleteExample: async (id, n) => lookOf(await quick.call('deleteExample', [id, n])),
  renameLook: async (id, name) => lookOf(await quick.call('renameLook', [id, name])),
  deleteLook: async (id) => { await quick.call('deleteLook', [id]); forget(`look ${id} `); return {}; },
  photos: async () => (await quick.call('photos', [])).map(photoOf),
  uploadPhoto: async (file, progress) => { stay(); progress?.(1); return (await heavy.call('uploadPhoto', [file])).map(photoOf); },
  deletePhoto: async (id) => { await quick.call('deletePhoto', [id]); forget(`photo ${id} `); return {}; },
  frames,
  options: async (photo, look) => { const y = await quick.call('options', [photo, look]); for (const o of y.options) o.url = preview(o.url); return y; },
  covers: async (photo) => { const { covers } = await quick.call('covers', [photo]); return { covers: Object.fromEntries(Object.entries(covers).map(([k, v]) => [k, preview(v)])) }; },
  lut: (photo, look, recipe, signal) => quick.call('lut', [photo, look, recipe], { signal }),
  say: (recipe, text) => quick.call('say', [recipe, text]),
  save: async (photo, look, recipe) => { const y = await heavy.call('save', [photo, look, recipe]); return { ...y, url: once(y.url) }; },
  batch: async (photos, look, recipe) => {
    const job = crypto.randomUUID(), d = { status: 'running', completed: 0, total: photos.length, results: [], zip: null, error: null }; jobs.set(job, d);
    heavy.call('batch', [photos, look, recipe], { progress: (p) => Object.assign(d, p) }).then(({ results, zip }) => Object.assign(d, { status: 'done', results: results.map((r) => ({ ...r, url: once(r.url) })), zip: once(zip) }), (e) => Object.assign(d, { status: 'error', error: e.message }));
    return { job };
  },
  job: async (id) => ({ ...jobs.get(id) }),
};
