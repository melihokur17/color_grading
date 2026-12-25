import { api, connection, ServerError } from './api.js';
import { lutKey } from './recipe.js';

const BYTES = 33 ** 3 * 4;
const KEPT = 60;
const MAX_IN_FLIGHT = 2;

/**
 * Dragging a slider creates dozens of requests. Only the newest matters here:
 * at most two requests are in flight, the ones in between are never sent, late old answers are dropped.
 */
export class LutSource {
  #cache = new Map();
  #inFlight = new Map(); // seq -> AbortController
  #counter = 0;
  #shown = 0;
  #wanted = null;
  #epoch = 0;

  /** onLut(lut, request): new LUT to show. onError(text): the server could not do this request. */
  constructor(onLut, onError) {
    this.onLut = onLut;
    this.onError = onError;
  }

  want(photo, look, recipe) {
    const scope = `${photo}|${look}`;
    const key = lutKey(photo, look, recipe);
    const previous = this.#wanted;
    if (previous?.key === key && (previous.seq === this.#shown || this.#inFlight.has(previous.seq))) return;
    if (this.#wanted && this.#wanted.scope !== scope) this.#dropAll();
    this.#wanted = { photo, look, recipe, scope, key, seq: ++this.#counter, sent: false };
    const cache = this.#cache.get(this.#wanted.key);
    if (cache) this.#show(cache, this.#wanted);
    else this.#send();
  }

  /** Repeats the last request when the connection returns. */
  retry() {
    if (!this.#wanted || this.#wanted.seq === this.#shown) return;
    this.#wanted.sent = false;
    this.#send();
  }

  /** Fetches ahead so that it is ready before the user picks it. */
  async prefetch(photo, look, recipe) {
    const key = lutKey(photo, look, recipe);
    if (this.#cache.has(key)) return;
    const epoch = this.#epoch;
    try { const lut = await api.lut(photo, look, recipe); if (epoch === this.#epoch) this.#store(key, lut); } catch { /* it is requested again when picked */ }
  }

  /** When the examples of a look change, the old LUTs are invalid. */
  forget() {
    this.#epoch++;
    this.#dropAll();
    this.#cache.clear();
    this.#wanted = null;
  }

  async #send() {
    const i = this.#wanted;
    if (!i || i.sent || this.#inFlight.size >= MAX_IN_FLIGHT || connection.status === 'down') return;
    i.sent = true;
    const aborter = new AbortController();
    this.#inFlight.set(i.seq, aborter);
    try {
      const lut = await api.lut(i.photo, i.look, i.recipe, aborter.signal);
      if (lut.length !== BYTES) throw new ServerError('The preview could not be prepared. Try again.');
      this.#store(i.key, lut);
      if (i.scope === this.#wanted?.scope && i.seq > this.#shown) this.#show(lut, i);
    } catch (e) {
      if (e instanceof ServerError && i === this.#wanted) this.onError(e.message);
    } finally {
      this.#inFlight.delete(i.seq);
      this.#send();
    }
  }

  #show(lut, i) {
    this.#shown = i.seq;
    // Answers older than this one that are still in flight are no longer needed.
    for (const [seq, aborter] of this.#inFlight) if (seq < i.seq) aborter.abort();
    this.onLut(lut, i);
  }

  #store(key, lut) {
    this.#cache.delete(key);
    this.#cache.set(key, lut);
    if (this.#cache.size > KEPT) this.#cache.delete(this.#cache.keys().next().value);
  }

  #dropAll() {
    for (const aborter of this.#inFlight.values()) aborter.abort();
    this.#inFlight.clear();
  }
}
