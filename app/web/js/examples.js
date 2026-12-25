import { $, el, icon } from './util.js';

const WIDE = matchMedia('(min-width: 1100px)');
const REMEMBER = 'examples-open';

/** Example photos of the selected look: a column at the far left on a laptop, a strip above the photo on a phone. Can be opened and closed; the last state is remembered. */
export class ExamplePanel {
  #drawn = null;
  #large = 0;

  /** add(look): opens the dialog that adds examples to that look */
  constructor({ add }) {
    this.add = add;
    this.node = $('#example-panel');
    this.title = el('h2', {});
    this.items = el('div', { class: 'example-list' });
    this.openButton = el('button', { type: 'button', class: 'examples-open', 'aria-label': 'Show examples', title: 'Show examples', onclick: () => this.show(true) }, icon('images'), el('span', {}, 'Examples'));
    this.closeButton = el('button', { type: 'button', class: 'round', 'aria-label': 'Hide examples', title: 'Hide examples', onclick: () => this.show(false) }, icon('left'));
    this.content = el('div', { class: 'example-content' }, el('header', {}, this.title, this.closeButton), this.items);
    this.node.append(this.openButton, this.content);

    this.large = $('#example-large');
    this.large.addEventListener('click', () => this.large.close());
    this.large.addEventListener('keydown', (e) => {
      const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (dir) this.#enlarge(this.#large + dir);
    });

    let last = null;
    try { last = localStorage.getItem(REMEMBER); } catch { /* not important */ }
    this.#write(last === null ? WIDE.matches : last === '1');
  }

  get open() { return this.node.classList.contains('open'); }

  #write(open) {
    this.node.classList.toggle('open', open);
    this.openButton.setAttribute('aria-expanded', open);
  }

  show(open) {
    this.#write(open);
    try { localStorage.setItem(REMEMBER, open ? '1' : '0'); } catch { /* not important */ }
    if (open) this.closeButton.focus({ preventScroll: true });
    else if (this.openButton.offsetParent) this.openButton.focus({ preventScroll: true });
  }

  /** look: the selected look, null for "Light only" */
  draw(look) {
    const key = JSON.stringify([look?.id, look?.name, look?.hint, look?.cover, look?.examples]);
    if (key === this.#drawn) return;
    this.#drawn = key;
    this.images = !look ? [] : look.preset ? [look.cover] : look.examples.map((o) => o.url);
    this.title.textContent = look?.name ?? 'Examples';
    this.title.title = this.title.textContent;
    const note = !look ? 'No look selected. Pick a look to see its examples here.' : look.preset ? 'This look came with the app. This is how it looks on a photo.' : look.hint;
    this.items.replaceChildren(
      ...this.images.filter(Boolean).map((url, i) => el('button', { type: 'button', class: 'example-image', 'aria-label': `Enlarge example ${i + 1}`, onclick: () => this.#enlarge(i) }, el('img', { src: url, alt: '', draggable: 'false' }))),
      ...(note ? [el('p', {}, note)] : []),
      ...(look && !look.preset ? [el('button', { type: 'button', class: 'secondary', onclick: () => this.add(look) }, icon('plus'), 'Add example')] : []));
    this.items.scrollTo(0, 0);
  }

  #enlarge(i) {
    if (i < 0 || i >= this.images.length) return;
    this.#large = i;
    this.large.replaceChildren(el('img', { src: this.images[i], alt: `Example ${i + 1}` }), el('button', { type: 'button', class: 'round', 'aria-label': 'Close' }, icon('cross')));
    if (!this.large.open) this.large.showModal();
  }
}
