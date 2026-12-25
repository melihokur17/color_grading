import { $, el } from './util.js';

/** The three suggestions for this photo. While they are prepared, a dimmed copy of the photo takes their place. */
export class Suggestions {
  /** pick(option). stale(): the small images are gone from the server, the suggestions must be requested again. */
  constructor({ pick, stale }) {
    Object.assign(this, { pick, stale });
    this.node = $('#suggestions');
  }

  preparing(photo) {
    this.node.hidden = false;
    this.node.setAttribute('aria-busy', 'true');
    this.node.replaceChildren(...[0, 1, 2].map(() => el('div', { class: 'suggestion waiting' },
      el('span', { class: 'suggestion-photo' }, photo && el('img', { src: photo.thumb, alt: '' })), el('span', { class: 'suggestion-name' }, '\u00a0'))));
  }

  failed(text, retry) {
    this.node.hidden = false;
    this.node.removeAttribute('aria-busy');
    this.node.replaceChildren(el('p', { class: 'suggestion-error' }, text, el('button', { type: 'button', class: 'secondary', onclick: retry }, 'Try again')));
  }

  draw(options) {
    this.node.removeAttribute('aria-busy');
    this.node.hidden = options.length < 2;
    this.node.replaceChildren(...options.map((s) => el('button',
      { type: 'button', class: 'suggestion', role: 'radio', 'data-option': s.option, 'aria-label': `${s.name}. ${s.description ?? ''}`, title: s.description, onclick: () => this.pick(s.option) },
      el('span', { class: 'suggestion-photo' }, el('img', { src: s.url, alt: '', draggable: 'false', onerror: () => this.stale() })),
      el('span', { class: 'suggestion-name' }, s.name),
      el('span', { class: 'suggestion-description' }, s.description ?? ''))));
  }

  mark(option) {
    for (const d of this.node.querySelectorAll('[role=radio]')) {
      const selected = +d.dataset.option === option;
      d.setAttribute('aria-checked', selected);
      d.tabIndex = selected ? 0 : -1;
    }
  }

  /** Left/right arrow: previous or next suggestion. */
  move(direction) {
    const all = [...this.node.querySelectorAll('[role=radio]')];
    if (!all.length) return;
    const i = all.findIndex((d) => d.getAttribute('aria-checked') === 'true');
    const target = all[(i + direction + all.length) % all.length];
    if (this.node.contains(document.activeElement)) target.focus();
    this.pick(+target.dataset.option);
  }
}
