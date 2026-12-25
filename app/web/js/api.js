/** The server could not be reached at all. */
export class ServerDown extends Error {
  constructor() { super('The app cannot be reached.'); }
}

/** The server answered but could not do the request. message is shown to the user as it is. */
export class ServerError extends Error {}

/** Watches the connection; retries by itself when it is lost. Events: 'down', 'starting', 'up'. */
class Connection extends EventTarget {
  status = 'unknown';
  #retrying = false;

  down() { this.#set('down'); }

  #set(next) {
    if (this.status === next) return;
    this.status = next;
    this.dispatchEvent(new Event(next));
    if (next !== 'up') this.#retry();
  }

  async #retry() {
    if (this.#retrying) return;
    this.#retrying = true;
    for (let delay = 700; this.status !== 'up'; delay = Math.min(delay * 1.4, 4000)) {
      await new Promise((r) => setTimeout(r, delay));
      await this.poll();
    }
    this.#retrying = false;
  }

  async poll() {
    try {
      const y = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (!y.ok) throw new Error();
      const { ready } = await y.json();
      this.#set(ready ? 'up' : 'starting');
    } catch {
      this.#set('down');
    }
  }

  whenUp() {
    if (this.status === 'up') return Promise.resolve();
    return new Promise((r) => this.addEventListener('up', r, { once: true }));
  }
}

export const connection = new Connection();

const UNKNOWN = 'Something went wrong. Try again.';

function errorText(body) {
  try { return JSON.parse(body).error || UNKNOWN; } catch { return UNKNOWN; }
}

async function request(path, { body, method = body ? 'POST' : 'GET', signal, binary = false, live = false } = {}) {
  let y;
  try {
    y = await fetch(`/api/${path}`, {
      method: method, signal: signal, cache: 'no-store', keepalive: live,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (y.ok) return binary ? new Uint8Array(await y.arrayBuffer()) : await y.json();
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    connection.down();
    throw new ServerDown();
  }
  throw new ServerError(errorText(await y.text().catch(() => '')));
}

/** XMLHttpRequest is needed to show progress while uploading. */
function load(path, files, fields, progress, signal) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields ?? {})) form.append(name, value);
  for (const d of files) form.append('files', d, d.name || 'photo.jpg');
  return post(path, form, progress, signal);
}

function post(path, body, progress, signal) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/${path}`);
    x.upload.onprogress = (e) => e.lengthComputable && progress?.(e.loaded / e.total);
    x.onerror = () => { connection.down(); reject(new ServerDown()); };
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) {
        try { resolve(JSON.parse(x.responseText)); } catch { reject(new ServerError(UNKNOWN)); }
      } else reject(new ServerError(errorText(x.responseText)));
    };
    x.onabort = () => reject(new DOMException('Canceled', 'AbortError'));
    signal?.addEventListener('abort', () => x.abort());
    x.send(body);
  });
}

/** A video goes over as it is, without a form around it. Whether there is room is asked first: a refusal in the middle of a large upload does not reach the browser. */
async function loadVideo(path, file, progress, signal) {
  await request(`room?size=${file.size}`, { signal });
  return post(`${path}?name=${encodeURIComponent(file.name)}`, file, progress, signal);
}

function toFile(base64, name) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new File([bytes], name, { type: 'image/jpeg' });
}

export const api = {
  looks: () => request('looks'),
  createLook: (name, files, progress, signal) => load('looks', files, { name }, progress, signal),
  addExample: (id, files, progress, signal) => load(`looks/${id}/examples`, files, null, progress, signal),
  deleteExample: (id, n) => request(`looks/${id}/examples/${n}`, { method: 'DELETE' }),
  renameLook: (id, name) => request(`looks/${id}`, { method: 'PATCH', body: { name } }),
  deleteLook: (id) => request(`looks/${id}`, { method: 'DELETE' }),
  photos: () => request('photos'),
  uploadPhoto: (file, progress) => load('photos', [file], null, progress),
  deletePhoto: (id) => request(`photos/${id}`, { method: 'DELETE', live: true }),
  videos: () => request('videos'),
  video: (id) => request(`videos/${id}`),
  retryVideo: (id) => request(`videos/${id}`, { method: 'POST' }),
  uploadVideo: async (file, progress) => [await loadVideo('videos', file, progress)],
  deleteVideo: (id) => request(`videos/${id}`, { method: 'DELETE', live: true }),
  saveVideo: (photo, look, recipe) => request('save-video', { body: { photo, look, recipe } }),
  /** Pictures out of an example video, as files. */
  frames: async (file, progress, signal) => (await loadVideo('frames', file, progress, signal)).frames.map((x, i) => toFile(x, `${file.name} ${i + 1}.jpg`)),
  options: (photo, look) => request('options', { body: { photo, look } }),
  covers: (photo) => request('covers', { body: { photo } }),
  lut: (photo, look, recipe, signal) => request('lut', { body: { photo, look, recipe }, binary: true, signal }),
  say: (recipe, text) => request('say', { body: { recipe, text } }),
  save: (photo, look, recipe) => request('save', { body: { photo, look, recipe } }),
  batch: (photos, look, recipe) => request('batch', { body: { photos, look, recipe } }),
  job: (id) => request(`job/${id}`),
  stopJob: (id) => request(`job/${id}`, { method: 'DELETE' }),
};
