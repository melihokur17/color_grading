export const $ = (selector, root = document) => root.querySelector(selector);
export const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const touch = matchMedia('(pointer: coarse)');
/** The same page serves two addresses: / for photos, /video for videos. */
export const isVideo = /^\/video\/?$/.test(location.pathname);
export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** el('button', {class: 'x', onclick: f, 'aria-label': '...'}, 'text', anotherElement) */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name in node && typeof value === 'boolean') node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  undo: '<path d="M9 7 4.5 11.5 9 16"/><path d="M5 11.5h9.5a5 5 0 0 1 0 10H12"/>',
  redo: '<path d="m15 7 4.5 4.5L15 16"/><path d="M19 11.5H9.5a5 5 0 0 0 0 10H12"/>',
  compare: '<rect x="3.5" y="5" width="17" height="14" rx="1"/><path d="M12 3v18"/><path d="M12 5h8.5v14H12z" fill="currentColor" stroke="none"/>',
  send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  cross: '<path d="m7 7 10 10M17 7 7 17"/>',
  pencil: '<path d="m4.5 19.5 1-4L16 5l3 3L8.5 18.500z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3.500v2M12 18.500v2M3.5 12h2M18.5 12h2M6 6l1.4 1.400M16.6 16.6 18 18M6 18l1.4-1.400M16.6 7.4 18 6"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  left: '<path d="m14 7-5 5 5 5"/>',
  images: '<rect x="7.5" y="4" width="13" height="11" rx="1"/><path d="M4 8.500V18a1 1 0 0 0 1 1h12"/><path d="m8 13 3.5-3.5 3 3 2-2 3.5 3.5"/>',
  play: '<path d="M8 5.500v13l10.500-6.500z" fill="currentColor"/>',
  pause: '<path d="M8.500 6v12M15.500 6v12" stroke-width="3"/>',
  sound: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z"/><path d="M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11"/>',
  muted: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z"/><path d="m16 9.500 5 5M21 9.500l-5 5"/>',
  photo: '<rect x="3.500" y="5" width="17" height="14" rx="1"/><path d="m4 16 4.500-4.500 4 4 2.500-2.500 5 5"/><circle cx="15.500" cy="9" r="1.200"/>',
  film: '<rect x="3.500" y="5" width="17" height="14" rx="1"/><path d="M7.500 5v14M16.500 5v14M3.500 9.700h4M3.500 14.300h4M16.500 9.700h4M16.500 14.300h4"/>',
  arrows: '<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>',
};

export function icon(name) {
  const box = document.createElement('template');
  box.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return box.content.firstChild;
}

/** Brings the selected item of a horizontal strip into view; does not scroll the page itself. */
export function reveal(strip, node) {
  if (!node) return;
  const s = strip.getBoundingClientRect();
  const o = node.getBoundingClientRect();
  const behavior = reducedMotion.matches ? 'auto' : 'smooth';
  strip.scrollBy({ left: o.left - s.left - (s.width - o.width) / 2, top: o.top - s.top - (s.height - o.height) / 2, behavior });
}

/** Arrow keys inside a strip: the tab key enters the strip once. */
export function arrowKeyWalk(strip, selector) {
  strip.addEventListener('keydown', (e) => {
    const dir = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!dir) return;
    const nodes = [...strip.querySelectorAll(selector)];
    const i = nodes.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const target = nodes[clamp(i + dir, 0, nodes.length - 1)];
    target.focus({ preventScroll: true });
    reveal(strip, target);
  });
}

export function download(url, name) {
  const link = el('a', { href: url, download: name ?? '' });
  document.body.append(link);
  link.click();
  link.remove();
}
