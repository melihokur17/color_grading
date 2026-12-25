import { $, wait, touch, el, download, icon } from './util.js';
import { api, connection, ServerDown } from './api.js';
import { notify } from './notice.js';
import { share, canShare } from './save.js';

const SHARE_LIMIT = 10;
const count = (n) => `${n} ${n === 1 ? 'photo' : 'photos'}`;

/** Applies the same view to all photos and returns them as a zip. */
export class Batch {
  constructor() {
    this.node = $('#batch-dialog');
  }

  #build(title, ...body) {
    this.node.replaceChildren(
      el('header', {}, el('h2', { id: 'batch-title' }, title),
        el('button', { type: 'button', class: 'round', 'aria-label': 'Close', onclick: () => this.node.close() }, icon('cross'))),
      ...body.filter(Boolean));
  }

  /** started(): the user confirmed, the other photos should change too. */
  ask(photos, look, recipe, started) {
    if (this.running) return this.node.showModal();
    this.#build('Apply to all',
      el('p', { class: 'description' }, `This view will be applied to all ${photos.length} photos. When it is done you can download them together.`),
      el('footer', {}, el('button', { type: 'button', class: 'secondary', onclick: () => this.node.close() }, 'Cancel'),
        el('button', { type: 'button', class: 'primary', onclick: () => { started(); this.#start(photos, look, recipe); } }, 'Apply')));
    this.node.showModal();
  }

  async #start(photos, look, recipe) {
    this.running = true;
    const status = el('p', { class: 'batch-count', role: 'status' });
    const bar = el('progress', { max: photos.length, value: 0, 'aria-label': 'Progress' });
    const write = (done) => { bar.value = done; status.textContent = `${done} of ${photos.length} ready`; };
    write(0);
    this.#build('Applying', status, bar, el('p', { class: 'description' }, 'You can close this window, I will tell you when it is done.'));
    try {
      const { job } = await api.batch(photos.map((f) => f.id), look, recipe);
      let d;
      do {
        await wait(500);
        try { d = await api.job(job); } catch (e) {
          if (!(e instanceof ServerDown)) throw e;
          await connection.whenUp();
          continue;
        }
        write(d.completed);
        if (d.status === 'error') throw new Error(d.error || 'The photos could not be prepared.');
      } while (d?.status !== 'done');
      this.#finished(d, photos);
    } catch (e) {
      this.#build('Could not finish', el('p', { class: 'description' }, e.message),
        el('footer', {}, el('button', { type: 'button', class: 'primary', onclick: () => this.#start(photos, look, recipe) }, 'Try again')));
      if (!this.node.open) notify(e.message, { duration: 8000 });
    } finally {
      this.running = false;
    }
  }

  #finished(d, photos) {
    const missing = photos.length - d.results.length;
    const downloadZip = () => { download(d.zip, 'photos.zip'); this.node.close(); };
    const names = new Map(photos.map((f) => [f.id, f.name]));
    const shareable = touch.matches && canShare() && d.results.length <= SHARE_LIMIT;
    this.#build(`${count(d.results.length)} ready`,
      missing > 0 && el('p', { class: 'description' }, `${count(missing)} could not be prepared.`),
      el('p', { class: 'description' }, 'Downloads as a single zip file.'),
      el('footer', {},
        shareable && el('button', { type: 'button', class: 'secondary', onclick: () => share(d.results.map((s) => ({ url: s.url, name: s.name ?? names.get(s.photo) }))) }, 'Send to Photos'),
        el('button', { type: 'button', class: 'primary', onclick: downloadZip }, 'Download all')));
    if (!this.node.open) notify(`${count(d.results.length)} ready.`, { duration: 0, action: { name: 'Download all', run: downloadZip } });
  }
}
