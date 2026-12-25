/**
 * Undo/redo history of every photo and its last setting per look.
 * A step: {look, recipe}. After a reload the last state is remembered during the session.
 */
const KEY = 'history';
const MERGE_MS = 900;
const MAX_STEPS = 200;

export class History {
  #records = new Map();

  constructor() {
    try {
      for (const [photo, k] of JSON.parse(sessionStorage.getItem(KEY) ?? '[]')) {
        this.#records.set(photo, { steps: [k.now], position: 0, recipes: new Map(k.recipes) });
      }
    } catch { /* starts empty if it cannot be read */ }
  }

  #entry(photo) {
    if (!this.#records.has(photo)) this.#records.set(photo, { steps: [], position: -1, recipes: new Map() });
    return this.#records.get(photo);
  }

  now(photo) {
    const k = this.#records.get(photo);
    return k?.steps[k.position] ?? null;
  }

  recipe(photo, look) { return this.#records.get(photo)?.recipes.get(look) ?? null; }

  /** Consecutive steps with the same label (like a slider moved by keyboard) count as one step. */
  write(photo, step, label = null) {
    const k = this.#entry(photo);
    const last = k.steps[k.position];
    k.steps.length = k.position + 1;
    const next = { ...step, label, at: Date.now() };
    if (label && last?.label === label && next.at - last.at < MERGE_MS) k.steps[k.position] = next;
    else k.steps.push(next);
    if (k.steps.length > MAX_STEPS) k.steps.shift();
    k.position = k.steps.length - 1;
    k.recipes.set(step.look, step.recipe);
    this.#store();
  }

  canUndo(photo) { return (this.#records.get(photo)?.position ?? 0) > 0; }

  canRedo(photo) {
    const k = this.#records.get(photo);
    return !!k && k.position < k.steps.length - 1;
  }

  undo(photo) { return this.canUndo(photo) && this.#go(photo, -1); }
  redo(photo) { return this.canRedo(photo) && this.#go(photo, 1); }

  #go(photo, direction) {
    const k = this.#entry(photo);
    k.position += direction;
    const { look, recipe } = k.steps[k.position];
    k.recipes.set(look, recipe);
    this.#store();
    return true;
  }

  forgetPhoto(photo) {
    this.#records.delete(photo);
    this.#store();
  }

  forgetLook(look) {
    for (const [photo, k] of this.#records) {
      const now = k.steps[k.position];
      k.recipes.delete(look);
      k.steps = k.steps.filter((a) => a.look !== look);
      k.position = k.steps.includes(now) ? k.steps.indexOf(now) : k.steps.length - 1;
      if (!k.steps.length) this.#records.delete(photo);
    }
    this.#store();
  }

  #store() {
    const summary = [...this.#records].filter(([, k]) => k.position >= 0).map(([photo, k]) => [photo, { now: k.steps[k.position], recipes: [...k.recipes] }]);
    try { sessionStorage.setItem(KEY, JSON.stringify(summary)); } catch { /* without room it only stays in memory */ }
  }
}
