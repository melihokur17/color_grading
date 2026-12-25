import { $, wait, touch, el, icon } from './util.js';
import { api, connection, ServerDown, ServerError } from './api.js';
import { notify } from './notice.js';
import { deliver } from './save.js';

const KEY = 'video-job';
const remember = (job) => { try { job ? sessionStorage.setItem(KEY, job) : sessionStorage.removeItem(KEY); } catch { /* not important */ } };
const left = (s) => (s === null ? '' : s < 60 ? ', less than a minute left' : `, about ${Math.round(s / 60)} ${Math.round(s / 60) === 1 ? 'minute' : 'minutes'} left`);

/** Saving a video takes a while: it runs in the background, the button and the dialog show how far it is. */
export class VideoSave {
  #job = null;

  constructor(button) {
    this.button = button;
    this.node = $('#batch-dialog');
    let job = null;
    try { job = sessionStorage.getItem(KEY); } catch { /* not important */ }
    if (job) this.#follow(job); // the page was reloaded meanwhile
  }

  get running() { return this.#job !== null; }

  #build(title, ...body) {
    this.node.replaceChildren(
      el('header', {}, el('h2', { id: 'batch-title' }, title),
        el('button', { type: 'button', class: 'round', 'aria-label': 'Close', onclick: () => this.node.close() }, icon('cross'))),
      ...body.filter(Boolean));
  }

  async start(video, look, recipe) {
    if (this.running) return this.node.showModal();
    this.#job = '';
    this.#progress();
    this.node.showModal();
    try {
      const { job } = await api.saveVideo(video, look, recipe);
      remember(job);
      this.#follow(job);
    } catch (e) { this.#failed(e.message); }
  }

  #progress() {
    this.status = el('p', { class: 'batch-count', role: 'status' }, 'Starting');
    this.bar = el('progress', { max: 1, value: 0, 'aria-label': 'Progress' });
    this.#build('Saving the video', this.status, this.bar,
      el('p', { class: 'description' }, 'You can close this window and keep working. I will tell you when it is done.'),
      el('footer', {}, el('button', { type: 'button', class: 'secondary', onclick: () => { this.node.close(); if (this.#job) api.stopJob(this.#job).catch(() => {}); } }, 'Stop saving')));
    this.button.textContent = 'Saving';
  }

  async #follow(job) {
    this.#job = job;
    if (!this.node.open) this.#progress();
    try {
      for (;;) {
        let d;
        try { d = await api.job(job); } catch (e) {
          if (e instanceof ServerDown) { await connection.whenUp(); continue; }
          if (e instanceof ServerError) throw new Error('Saving stopped because the app was closed.');
          throw e;
        }
        if (d.status === 'error') throw new Error(d.error);
        if (d.status === 'stopped') { this.#end(); return notify('Saving was stopped.'); }
        if (d.status === 'done') return this.#done(d.results[0]);
        const percent = `${Math.floor(d.progress * 100)}%`;
        this.bar.value = d.progress;
        this.status.textContent = percent + left(d.left);
        this.button.textContent = `Saving ${percent}`;
        await wait(500);
      }
    } catch (e) { this.#failed(e.message); }
  }

  #end() {
    this.#job = null;
    remember(null);
    this.button.textContent = 'Save';
  }

  #failed(text) {
    this.#end();
    this.#build('Could not save', el('p', { class: 'description' }, text),
      el('footer', {}, el('button', { type: 'button', class: 'primary', onclick: () => this.node.close() }, 'Close')));
    if (!this.node.open) notify(text, { duration: 8000 });
  }

  /** On a computer the download starts by itself; a phone wants a tap first. */
  #done(saved) {
    this.#end();
    this.node.close();
    if (touch.matches) notify('The video is ready.', { duration: 0, action: { name: 'Save to phone', run: () => deliver(saved) } });
    else deliver(saved);
  }
}
