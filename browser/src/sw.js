/** Keeps the whole app on the device, so that it opens without internet. The list and the version are written by build.py. */
const VERSION = '@VERSION@';
const FILES = '@FILES@';
const NAME = `color-grading-${VERSION}`;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const store = await caches.open(NAME);
    await Promise.all(FILES.map(async (path) => {
      // What has the version in its address may come from the browser's own cache: the page has just loaded it.
      const y = await fetch(path, { cache: path.includes('?') ? 'default' : 'no-cache' });
      if (!y.ok) throw new Error(path);
      await store.put(path, y);
    }));
  })());
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('color-grading-') && name !== NAME) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  e.respondWith((async () => {
    const stored = await (await caches.open(NAME)).match(e.request.mode === 'navigate' && url.pathname === scope.pathname ? './' : e.request);
    return stored ?? fetch(e.request);
  })());
});
