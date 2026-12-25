/**
 * So that our own screen opens instead of the browser's error page when the app is closed.
 * Every request goes to the server first (also skipping the browser cache); the stored copy is used only when the server cannot be reached.
 */
const STORE = 'app-shell';

const SHELL = ['/', '/video', '/style.css', '/manifest.webmanifest', '/icon.svg',
  ...['main', 'api', 'notice', 'renderer', 'history', 'files', 'film', 'save', 'slider', 'lut', 'suggestions', 'examples', 'recipe', 'stage', 'looks', 'batch', 'util', 'media', 'player', 'export', 'where', 'raw'].map((a) => `/js/${a}.js`)];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(STORE).then((store) => Promise.all(SHELL.map(async (path) => {
    const y = await fetch(path, { cache: 'no-cache' });
    if (y.ok) await store.put(path, y);
  }))));
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== STORE) await caches.delete(name);
  await self.clients.claim();
})()));

const fromShell = (path) => path === '/' || path === '/video' || /^\/(js\/[\w-]+\.js|[\w-]+\.(css|html|svg|png|webmanifest))$/.test(path);

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !fromShell(url.pathname)) return;
  e.respondWith((async () => {
    const store = await caches.open(STORE);
    try {
      const y = await fetch(e.request.mode === 'navigate' ? e.request.url : e.request, { cache: 'no-cache' });
      if (y.ok) e.waitUntil(store.put(url.pathname, y.clone()));
      return y;
    } catch (error) {
      const stored = await store.match(url.pathname);
      if (stored) return stored;
      throw error;
    }
  })());
});
