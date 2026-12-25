import { $, clamp } from './util.js';
import { Renderer } from './renderer.js';

const LABEL_SPACE = 76; // px: when the line comes closer than this to the edge, that side's label is hidden
const HOLD_MS = 200; // a shorter press on a video is a tap: play or pause
const MAX_ZOOM = 2; // small photos must not be enlarged until they are blurry

const imageCache = new Map();

/** Loads a photo as <img>; the same address is not requested twice. */
export function loadImage(url) {
  if (!imageCache.has(url)) {
    const im = new Image();
    im.src = url;
    const promise = im.decode().then(() => im, (e) => { imageCache.delete(url); throw e; });
    imageCache.set(url, promise);
    if (imageCache.size > 8) imageCache.delete(imageCache.keys().next().value);
  }
  return imageCache.get(url);
}

/** The area where the photo sits: fitting, showing the original on press and hold, the before/after line. */
export class Stage {
  #space = { width: 0, height: 0 };
  #width = 0; // of the frame, px
  #ratio = null; // {width, height}: own size of the image being shown
  #compare = false;
  #line = 0.5;
  #showingOriginal = false;

  /** onTap: what a short press does; without it the original is shown right away */
  constructor(onTap = null) {
    this.onTap = onTap;
    this.node = $('#stage');
    this.frame = $('#frame');
    this.pending = $('#pending');
    this.line = $('#line');
    this.renderer = new Renderer($('#canvas'), (d) => this.#gpuState(d));
    new ResizeObserver(([g]) => {
      this.#space = { width: g.contentRect.width, height: g.contentRect.height };
      this.#layout();
    }).observe(this.node);
    this.#listen();
  }

  // --- what to show

  /** Two textures and the view are set together; the previous photo stays on the screen until then. */
  putPhoto(raw, corrected, view) {
    this.original = raw;
    this.#removePending();
    this.renderer.putPhoto(raw, corrected, view);
    this.#setSize(this.renderer.size);
    this.node.classList.add('filled');
  }

  putFrame(video) { this.renderer.putFrame(video); }

  /** Shows the phone's own file while it uploads. If the browser cannot open it (HEIC for example), it moves on silently. */
  async showTemp(file) {
    const url = URL.createObjectURL(file);
    this.#removePending();
    this.tempUrl = url;
    this.pending.src = url;
    try {
      await this.pending.decode();
      if (this.tempUrl !== url) return;
      this.frame.classList.add('temp');
      this.#setSize({ width: this.pending.naturalWidth, height: this.pending.naturalHeight });
      this.node.classList.add('filled');
    } catch { if (this.tempUrl === url) this.#removePending(); }
  }

  #removePending() {
    this.frame.classList.remove('temp');
    this.pending.removeAttribute('src');
    if (this.tempUrl) URL.revokeObjectURL(this.tempUrl);
    this.tempUrl = null;
  }

  dropTemp() {
    this.#removePending();
    if (this.renderer.size) this.#setSize(this.renderer.size);
    else this.clear();
  }

  clear() {
    this.#removePending();
    this.node.classList.remove('filled');
    this.#ratio = null;
  }

  // When the graphics card lets go, the canvas turns black; meanwhile the photo itself is shown.
  #gpuState(status) {
    if (status === 'lost' && this.original) this.pending.src = this.original.src;
    this.frame.classList.toggle('temp', status === 'lost' && !!this.original);
  }

  // --- layout

  #setSize(size) {
    this.#ratio = size;
    document.documentElement.style.setProperty('--ratio', size.width / size.height);
    this.#layout();
  }

  #layout() {
    if (!this.#ratio || !this.#space.width || !this.#space.height) return;
    const { width, height } = this.#ratio;
    const dpr = devicePixelRatio || 1;
    const scale = Math.min(this.#space.width / width, this.#space.height / height, MAX_ZOOM / dpr);
    const g = Math.max(1, Math.round(width * scale));
    const y = Math.max(1, Math.round(height * scale));
    this.#width = g;
    this.frame.style.width = `${g}px`;
    this.frame.style.height = `${y}px`;
    const layer = Math.min(dpr, width / g);
    this.renderer.resize(Math.max(1, Math.round(g * layer)), Math.max(1, Math.round(y * layer)));
    this.#hideLabels();
  }

  // --- before / after

  get comparing() { return this.#compare; }

  compare(open) {
    this.#compare = open;
    this.frame.classList.toggle('compare', open);
    const atEdge = this.#line === 0 || this.#line === 1; // opening it again must show both sides
    this.#putLine(open && atEdge ? 0.5 : this.#line);
  }

  /** -1: line all the way to the left, only the result. 1: all the way to the right, only the original. */
  jump(direction) { this.#putLine(direction < 0 ? 0 : 1); }

  showOriginal(show) {
    if (this.#showingOriginal === show) return;
    this.#showingOriginal = show;
    this.frame.classList.toggle('showing-original', show);
    this.#putDivider();
  }

  #putLine(ratio) {
    this.#line = clamp(ratio, 0, 1);
    this.frame.style.setProperty('--divider', `${this.#line * 100}%`);
    this.line.setAttribute('aria-valuenow', Math.round(this.#line * 100));
    this.#hideLabels();
    this.#putDivider();
  }

  #hideLabels() {
    this.frame.classList.toggle('no-before', this.#line * this.#width < LABEL_SPACE);
    this.frame.classList.toggle('no-after', (1 - this.#line) * this.#width < LABEL_SPACE);
  }

  #putDivider() {
    this.renderer.divider = this.#showingOriginal ? 1 : this.#compare ? this.#line : 0;
    this.renderer.draw();
  }

  #listen() {
    let hold = 0;
    const drop = () => { clearTimeout(hold); hold = 0; this.showOriginal(false); };
    this.frame.addEventListener('pointerdown', (e) => {
      if (e.button || !e.isPrimary) return;
      this.frame.setPointerCapture(e.pointerId);
      if (this.#compare) this.#drag(e);
      else if (this.onTap) hold = setTimeout(() => { hold = 0; this.showOriginal(true); }, HOLD_MS);
      else this.showOriginal(true);
    });
    this.frame.addEventListener('pointerup', () => { if (hold) this.onTap(); });
    this.frame.addEventListener('pointermove', (e) => {
      if (this.#compare && this.frame.hasPointerCapture(e.pointerId)) this.#drag(e);
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) this.frame.addEventListener(name, drop);
    this.frame.addEventListener('contextmenu', (e) => e.preventDefault());
    this.frame.addEventListener('dragstart', (e) => e.preventDefault());
    addEventListener('blur', drop);
    this.line.addEventListener('keydown', (e) => {
      const step = { ArrowDown: -0.02, ArrowUp: 0.02 }[e.key];
      const tip = { Home: 0, End: 1 }[e.key];
      if (step === undefined && tip === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      this.#putLine(tip ?? this.#line + step);
    });
  }

  #drag(e) {
    const box = this.frame.getBoundingClientRect();
    this.#putLine((e.clientX - box.left) / box.width);
  }
}
