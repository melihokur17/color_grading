import { DEFAULT } from './recipe.js';
import { el, clamp } from './util.js';

const DOUBLE_TAP_MS = 350;
const THRESHOLD = 5;

/**
 * A real <input type="range"> for the keyboard and screen readers, relative dragging for the finger:
 * the value does not jump wherever the finger lands, and it does not change by accident while scrolling the list.
 * changed(value, done): done=false while dragging, true on release.
 */
export class Slider {
  constructor({ field, name, min, max, fill, ends, describe }, { changed, resetValue }) {
    Object.assign(this, { min, max, fill, describe, changed, resetValue });
    this.input = el('input', { type: 'range', id: `slider-${field}`, min, max, step: 0.01 });
    this.output = el('output', { for: `slider-${field}` });
    this.track = el('div', { class: 'slider-track' }, el('i', { class: 'slider-fill' }), el('i', { class: 'slider-knob' }), this.input);
    this.node = el('div', { class: fill === min ? 'slider from-start' : 'slider', title: 'Double-click to reset' },
      el('div', { class: 'slider-head' }, el('label', { for: `slider-${field}` }, name), this.output),
      this.track,
      ends && el('div', { class: 'slider-ends', 'aria-hidden': 'true' }, el('span', {}, ends[0]), el('span', {}, ends[1])));
    this.put(DEFAULT[field]);

    this.input.addEventListener('input', () => this.#set(+this.input.value, true));
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' || e.key === 'Delete') this.reset();
      if (e.key.startsWith('Arrow')) e.stopPropagation();
    });
    this.node.addEventListener('pointerdown', (e) => this.#begin(e));
  }

  get value() { return +this.input.value; }

  put(v) {
    this.input.value = v;
    const percent = (x) => `${((x - this.min) / (this.max - this.min)) * 100}%`;
    this.node.style.setProperty('--pos', percent(v));
    this.node.style.setProperty('--left', percent(Math.min(v, this.fill)));
    this.node.style.setProperty('--right', percent(Math.max(v, this.fill)));
    const text = this.describe(v);
    this.output.textContent = text;
    this.input.setAttribute('aria-valuetext', text);
  }

  disable(disabled) {
    this.input.disabled = disabled;
    this.node.classList.toggle('disabled', disabled);
  }

  reset() { this.#set(this.resetValue(), true); }

  #set(v, done) {
    v = Math.round(clamp(v, this.min, this.max) * 100) / 100;
    if (Math.abs(v - this.fill) < 0.03 && !done) v = this.fill;
    this.put(v);
    this.changed(v, done);
  }

  #begin(e) {
    if (e.button || this.input.disabled || !e.isPrimary) return;
    const mouse = e.pointerType === 'mouse';
    if (mouse && !this.track.contains(e.target)) return;
    if (mouse) e.preventDefault();
    this.input.focus({ preventScroll: true, focusVisible: false });
    const box = this.track.getBoundingClientRect();
    const valueAt = (x) => this.min + ((x - box.left) / box.width) * (this.max - this.min);
    const startX = e.clientX;
    let startValue = this.value;
    let dragging = false;

    const isDouble = e.timeStamp - (this.lastTap ?? -1e9) < DOUBLE_TAP_MS && Math.abs(startX - this.lastX) < 30;

    const moved = (o) => {
      if (o.pointerId !== e.pointerId) return;
      if (!dragging) {
        if (Math.abs(o.clientX - startX) < (mouse ? 2 : THRESHOLD)) return;
        dragging = true;
        this.node.setPointerCapture(e.pointerId);
        this.node.classList.add('held');
        // If the mouse was pressed outside the knob, the knob moves under the cursor.
        if (mouse && Math.abs(valueAt(startX) - startValue) / (this.max - this.min) * box.width > 14) startValue = valueAt(startX);
      }
      this.#set(startValue + ((o.clientX - startX) / box.width) * (this.max - this.min), false);
    };
    const done = (o) => {
      if (o.pointerId !== e.pointerId) return;
      for (const [name, f] of [['pointermove', moved], ['pointerup', done], ['pointercancel', done]]) this.node.removeEventListener(name, f);
      this.node.classList.remove('held');
      if (dragging) return this.#set(this.value, true);
      if (o.type === 'pointercancel') return;
      this.lastTap = isDouble ? -1e9 : e.timeStamp;
      this.lastX = startX;
      if (isDouble) this.reset();
      else if (this.track.contains(e.target)) this.#set(valueAt(startX), true);
    };
    this.node.addEventListener('pointermove', moved);
    this.node.addEventListener('pointerup', done);
    this.node.addEventListener('pointercancel', done);
  }
}
