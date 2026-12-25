import { $, el, reveal, arrowKeyWalk, icon } from './util.js';
import { api, connection, ServerDown } from './api.js';
import { alsoRaw, splitExamples, thumbnail } from './files.js';

const MAX_EXAMPLES = 20;
const crop = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/** Own looks first, then the built-in ones. */
export const sortLooks = (looks) => [...looks.filter((t) => !t.preset), ...looks.filter((t) => t.preset)];

export class LookStrip {
  photo = null; // which photo is shown in the small images
  covers = {}; // look -> small version of that photo in this look

  constructor({ pick, create, edit, examples }) {
    Object.assign(this, { pick, create, edit, examples });
    this.node = $('#look-strip');
    arrowKeyWalk(this.node, 'button');
    // The mouse wheel is vertical, the strip is horizontal.
    this.node.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || this.node.scrollWidth <= this.node.clientWidth) return;
      e.preventDefault();
      this.node.scrollLeft += e.deltaY;
    }, { passive: false });
  }

  /** Shows the user's own photo in the small image of every look. If it does not arrive, the look keeps its own cover. */
  async preview(photo, refresh = false) {
    if (this.photo?.id === photo?.id && !refresh) return;
    this.photo = photo;
    const y = photo ? await api.covers(photo.id).catch(() => null) : null;
    if (this.photo?.id !== photo?.id) return;
    this.covers = y?.covers ?? {};
    for (const d of this.node.querySelectorAll('[data-id]')) {
      const cover = this.#cover(d.dataset.id);
      if (cover) d.firstElementChild.replaceWith(el('img', { src: cover, alt: '', draggable: 'false' }));
      else if (!d.dataset.id) d.firstElementChild.replaceWith(el('span', { class: 'look-icon' }, icon('sun')));
    }
  }

  #cover(id) {
    return id ? this.covers[id] ?? this.looks.find((t) => t.id === id)?.cover : this.photo?.thumb;
  }

  draw(looks, selected) {
    this.looks = looks;
    const button = (id, name, image) => el('button', { type: 'button', class: 'look', 'data-id': id ?? '', 'aria-pressed': 'false', onclick: () => this.pick(id) },
      image, el('span', {}, name));
    this.node.replaceChildren(
      el('button', { type: 'button', class: 'look create', onclick: this.create }, el('span', { class: 'look-icon' }, icon('plus')), el('span', {}, 'New look')),
      ...sortLooks(looks).map((t) => button(t.id, t.name, el('img', { src: this.#cover(t.id), alt: '', draggable: 'false' }))),
      button(null, 'Light only', this.photo ? el('img', { src: this.photo.thumb, alt: '', draggable: 'false' }) : el('span', { class: 'look-icon' }, icon('sun'))),
    );
    this.mark(selected, true);
  }

  mark(selected, force = false) {
    if (!force && selected === this.selected) return;
    this.selected = selected;
    for (const d of this.node.querySelectorAll('.edit-look, .look-examples')) d.remove();
    for (const d of this.node.querySelectorAll('[data-id]')) {
      const isThis = selected !== undefined && d.dataset.id === (selected ?? '');
      d.setAttribute('aria-pressed', isThis);
      if (!isThis) continue;
      const look = this.looks.find((t) => t.id === selected);
      if (look && !look.preset) {
        d.after(el('button', { type: 'button', class: 'round edit-look', 'aria-label': `Edit “${look.name}”`, title: 'Edit', onclick: () => this.edit(look) }, icon('pencil')),
          el('button', { type: 'button', class: 'round look-examples', 'aria-label': `Examples of “${look.name}”`, title: 'Examples', onclick: this.examples }, icon('images')));
      }
      requestAnimationFrame(() => reveal(this.node, d));
    }
  }
}

/** One dialog, two jobs: creating a new look and editing an existing one. */
export class LookDialog {
  #chosen = []; // for a new look: {file, node}
  #aborter = null;

  /** created(look), changed(look, examples: bool), deleted(look) */
  constructor({ created, changed, deleted }) {
    Object.assign(this, { created, changed, deleted });
    this.node = $('#look-dialog');
    this.file = $('#example-file');
    alsoRaw(this.file);
    this.file.addEventListener('change', () => { this.takeFiles(this.file.files); this.file.value = ''; });
    this.node.addEventListener('close', () => { this.#aborter?.abort(); this.#aborter = null; });
  }

  get open() { return this.node.open; }

  #build(title, ...body) {
    this.node.replaceChildren(
      el('header', {}, el('h2', { id: 'look-title' }, title),
        el('button', { type: 'button', class: 'round', 'aria-label': 'Close', onclick: () => this.node.close() }, icon('cross'))),
      ...body.filter(Boolean));
    if (!this.node.open) this.node.showModal();
  }

  #addButton(name) {
    return el('button', { type: 'button', class: 'add-example', onclick: () => this.file.click() }, icon('plus'), el('span', {}, name));
  }

  #dropHint() { return el('p', { class: 'drop-hint with-mouse' }, 'You can also drag photos and videos here, or paste them.'); }

  #example(image, name, remove) {
    return el('div', { class: 'example' }, image, remove && el('button', { type: 'button', class: 'example-delete', 'aria-label': `Remove ${name}`, onclick: remove }, el('span', {}, icon('cross'))));
  }

  #say(text, ratio = null) {
    this.warning.textContent = text ?? '';
    this.warning.classList.toggle('progressing', ratio !== null);
    this.warning.style.setProperty('--done', ratio ?? 0);
  }

  async takeFiles(files) {
    if (this.#aborter) return; // an upload is running
    const { suitable, videos, warning } = splitExamples(files);
    this.#say(warning);
    const frames = videos.length ? await this.#readVideos(videos) : [];
    if (!suitable.length && !frames.length) return;
    if (this.look) await this.#sendExamples([...suitable, ...frames]);
    else this.#pickExamples([...suitable, ...frames]);
    if (frames.length) this.#say(`I took ${frames.length} ${frames.length === 1 ? 'picture' : 'pictures'} from the video. Remove the ones that do not have the mood you want.`);
  }

  /** An example video is only looked at: a few pictures of it become the examples. */
  async #readVideos(videos) {
    const frames = await this.#load(async (progress, signal) => {
      const all = [];
      for (const v of videos) all.push(...await api.frames(v, progress, signal));
      return all;
    }, 'Looking at the video');
    if (!this.look) this.#syncButton();
    return frames ?? [];
  }

  // --- new look

  create(files = []) {
    this.look = null;
    this.#chosen = [];
    this.name = el('input', { type: 'text', id: 'look-name', maxlength: 40, autocomplete: 'off', placeholder: 'Leave empty and I will name it' });
    this.warning = el('p', { class: 'dialog-warning', role: 'status' });
    this.examples = el('div', { class: 'examples' }, this.#addButton('Add example'));
    this.submitButton = el('button', { type: 'submit', class: 'primary' }, 'Create look');
    this.#build('New look',
      el('p', { class: 'description' }, 'Add photos or a video whose mood you like. Five or more similar photos give the best result.'),
      this.examples, this.#dropHint(),
      el('form', { onsubmit: (e) => { e.preventDefault(); this.#submit(); } },
        el('label', { for: 'look-name' }, 'Name'), this.name,
        el('footer', {}, this.warning, this.submitButton)));
    this.#syncButton();
    if (files.length) this.takeFiles(files);
  }

  #syncButton() {
    this.submitButton.disabled = !this.#chosen.length || !!this.#aborter;
  }

  async #pickExamples(files) {
    const room = MAX_EXAMPLES - this.#chosen.length;
    if (files.length > room) this.#say(`At most ${MAX_EXAMPLES} examples are possible. I skipped the rest.`);
    const added = files.slice(0, room).map((file) => {
      const entry = { file };
      entry.node = this.#example(el('span', { class: 'example-empty' }, crop(file.name, 18)), file.name, () => {
        this.#chosen = this.#chosen.filter((k) => k !== entry);
        entry.node.remove();
        this.#say(null);
        this.#syncButton();
      });
      return entry;
    });
    this.#chosen.push(...added);
    this.examples.append(...added.map((k) => k.node));
    this.#syncButton();
    for (const k of added) {
      const image = await thumbnail(k.file);
      if (image) k.node.querySelector('.example-empty')?.replaceWith(image);
    }
  }

  async #submit() {
    const look = await this.#load((progress, signal) => api.createLook(this.name.value.trim(), this.#chosen.map((k) => k.file), progress, signal));
    if (!look) return this.#syncButton();
    this.node.close();
    this.created(look);
  }

  /** While uploading the buttons in the dialog are off; closing the dialog stops the upload. */
  async #load(task, studying = 'Studying the examples') {
    const aborter = new AbortController();
    this.#aborter = aborter;
    this.node.classList.add('busy');
    this.#disableButtons(true);
    this.#say('Uploading', 0);
    try {
      return await task((ratio) => this.#say(ratio < 1 ? 'Uploading' : studying, ratio), aborter.signal);
    } catch (e) {
      if (e.name !== 'AbortError') this.#say(e.message);
      if (e instanceof ServerDown) connection.whenUp().then(() => this.node.open && this.#say('The connection is back. You can try again.'));
      return null;
    } finally {
      if (this.#aborter === aborter) this.#aborter = null;
      this.node.classList.remove('busy');
      this.#disableButtons(false);
    }
  }

  #disableButtons(closed) {
    for (const d of this.node.querySelectorAll('.example-delete, .add-example, input, .danger, button[type=submit]')) d.disabled = closed;
  }

  // --- editing

  edit(look) {
    this.look = look;
    const name = el('input', { type: 'text', id: 'look-name', maxlength: 40, autocomplete: 'off', value: look.name, onchange: () => this.#rename(name) });
    this.warning = el('p', { class: 'dialog-warning', role: 'status' });
    this.examples = el('div', { class: 'examples' });
    this.hint = el('p', { class: 'hint' });
    this.remove = el('div', { class: 'delete' });
    this.#build('Edit look',
      el('form', { onsubmit: (e) => { e.preventDefault(); name.blur(); } }, el('label', { for: 'look-name' }, 'Name'), name),
      this.hint, this.examples, this.#dropHint(),
      el('footer', {}, this.warning, this.remove));
    this.#askDelete(false);
    this.#drawExamples();
  }

  #drawExamples() {
    const { examples, hint } = this.look;
    this.hint.textContent = hint ?? '';
    this.hint.hidden = !hint;
    this.examples.replaceChildren(
      ...(examples.length < MAX_EXAMPLES ? [this.#addButton('Add example')] : []),
      ...examples.map((o, i) => this.#example(el('img', { src: o.url, alt: `Example ${i + 1}`, loading: 'lazy' }), `example ${i + 1}`, examples.length > 1 && (() => this.#deleteExample(o.n)))));
  }

  #update(look, examplesChanged) {
    this.look = look;
    this.#drawExamples();
    this.changed(look, examplesChanged);
  }

  async #rename(input) {
    const name = input.value.trim();
    if (!name) input.value = this.look.name;
    if (!name || name === this.look.name) return;
    try {
      this.#update(await api.renameLook(this.look.id, name), false);
      this.#say('Name changed.');
    } catch (e) { this.#say(e.message); }
  }

  async #sendExamples(files) {
    const room = MAX_EXAMPLES - this.look.examples.length;
    const look = await this.#load((progress, signal) => api.addExample(this.look.id, files.slice(0, room), progress, signal));
    if (!look) return;
    this.#update(look, true);
    this.#say(files.length > room ? `At most ${MAX_EXAMPLES} examples are possible. I skipped the rest.` : 'Examples added.');
  }

  async #deleteExample(n) {
    this.#disableButtons(true);
    try {
      this.#update(await api.deleteExample(this.look.id, n), true);
      this.#say('Example removed.');
    } catch (e) { this.#say(e.message); }
    this.#disableButtons(false);
  }

  #askDelete(asking) {
    const button = (cls, name, onclick) => el('button', { type: 'button', class: cls, onclick }, name);
    this.remove.replaceChildren(...(asking
      ? [el('span', {}, 'Delete this look?'), button('secondary', 'Cancel', () => this.#askDelete(false)), button('secondary danger', 'Delete', () => this.#removeLook())]
      : [button('link', 'Delete look', () => this.#askDelete(true))]));
    if (asking) this.remove.querySelector('button').focus();
  }

  async #removeLook() {
    try {
      await api.deleteLook(this.look.id);
      this.node.close();
      this.deleted(this.look);
    } catch (e) { this.#say(e.message); }
  }
}
