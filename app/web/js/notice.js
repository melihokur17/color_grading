import { $, el } from './util.js';

let timer = 0;
let onClose = null;

/**
 * One line of news under the photo. Only one at a time.
 * action: {name, run}. onEnd: runs if the notice goes away without the action being pressed.
 */
export function notify(text, { action, duration = 4500, onEnd } = {}) {
  close();
  onClose = onEnd;
  const box = $('#notice');
  box.replaceChildren(el('span', {}, text));
  if (action) {
    box.append(el('button', { type: 'button', onclick: () => { onClose = null; close(); action.run(); } }, action.name));
  }
  box.classList.add('open');
  if (duration) timer = setTimeout(close, duration);
}

export function close() {
  clearTimeout(timer);
  $('#notice').classList.remove('open');
  const task = onClose;
  onClose = null;
  task?.();
}

/** An old reply must not stay when you move to another photo; a notice with a button, like undo, stays. */
export function clearReply() {
  if (!$('#notice button')) close();
}

export const notifyError = (e, action) => notify(e.message, { duration: 8000, action });
addEventListener('pagehide', () => { const task = onClose; onClose = null; task?.(); });
