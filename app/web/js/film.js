import { $, el, reveal, arrowKeyWalk } from './util.js';

/** The strip shown when there is more than one photo. */
export class Film {
  #nodes = new Map();

  constructor({ pick }) {
    this.pick = pick;
    this.node = $('#film');
    this.strip = $('#film-strip');
    arrowKeyWalk(this.strip, 'button');
  }

  /** uploads: [{name, progress}] files still on their way to the server. */
  draw(photos, active, uploads) {
    this.node.hidden = photos.length + uploads.length < 2;
    const needed = new Set([...photos.map((f) => f.id), ...uploads]);
    for (const [k, node] of this.#nodes) if (!needed.has(k)) { node.remove(); this.#nodes.delete(k); }

    const order = [
      ...uploads.map((y) => {
        const node = this.#get(y, () => el('div', { class: 'film-frame uploading', role: 'progressbar', 'aria-label': `${y.name} is uploading` }, el('i')));
        node.style.setProperty('--done', y.progress);
        return node;
      }),
      ...photos.map((f) => {
        const node = this.#get(f.id, () => el('button', { type: 'button', class: 'film-frame', 'aria-label': f.name, title: f.name, onclick: () => this.pick(f.id) },
          el('img', { src: f.thumb, alt: '', loading: 'lazy', decoding: 'async' })));
        const selected = f.id === active;
        node.setAttribute('aria-current', selected);
        node.tabIndex = selected ? 0 : -1;
        return node;
      }),
    ];
    order.forEach((node, i) => { if (this.strip.children[i] !== node) this.strip.insertBefore(node, this.strip.children[i] ?? null); });
    if (active === null) this.strip.querySelector('button')?.setAttribute('tabindex', 0);
    if (this.lastActive !== active) reveal(this.strip, this.#nodes.get(active));
    this.lastActive = active;
  }

  #get(key, make) {
    if (!this.#nodes.has(key)) this.#nodes.set(key, make());
    return this.#nodes.get(key);
  }
}
