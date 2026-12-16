// Service worker: makes the app open with no network, and installable.
//
// Files are answered from the cache straight away and refreshed from the
// network in the background, so the app starts instantly whatever the
// connection is like, and an update shows up the next time it is opened.
//
// ASSETS must list every file the app loads; test/assets.test.mjs checks it
// against what is on disk. Change CACHE when a file is removed or renamed, to
// drop the old copies.

const CACHE = 'todo-alternative-v2';

const ASSETS = [
  './',
  'manifest.webmanifest',
  'favicon.ico',
  'css/style.css',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'js/detail.js',
  'js/dnd.js',
  'js/dom.js',
  'js/format.js',
  'js/groups.js',
  'js/icons.js',
  'js/main.js',
  'js/msimport.js',
  'js/prefs.js',
  'js/qr.js',
  'js/routes.js',
  'js/scopelog.js',
  'js/shell.js',
  'js/sidebar.js',
  'js/suggestions.js',
  'js/summary.js',
  'js/sync.js',
  'js/syncscope.js',
  'js/tasklist.js',
  'js/views.js',
  'vendor/store-js/backends/indexeddb.js',
  'vendor/store-js/backends/memory.js',
  'vendor/store-js/dates.js',
  'vendor/store-js/hlc.js',
  'vendor/store-js/ids.js',
  'vendor/store-js/import/html.js',
  'vendor/store-js/import/mstodo.js',
  'vendor/store-js/index.js',
  'vendor/store-js/order.js',
  'vendor/store-js/record.js',
  'vendor/store-js/repeat.js',
  'vendor/store-js/replica.js',
  'vendor/store-js/sha256.js',
  'vendor/store-js/todo.js',
  'vendor/sync-s3-js/auto.js',
  'vendor/sync-s3-js/bytes.js',
  'vendor/sync-s3-js/config.js',
  'vendor/sync-s3-js/crypto.js',
  'vendor/sync-s3-js/device-sync.js',
  'vendor/sync-s3-js/engine.js',
  'vendor/sync-s3-js/epochs.js',
  'vendor/sync-s3-js/index.js',
  'vendor/sync-s3-js/keys.js',
  'vendor/sync-s3-js/memory-store.js',
  'vendor/sync-s3-js/s3.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  // The page is the same whatever its query string; cache it once.
  const key = request.mode === 'navigate' ? new URL('./', self.registration.scope).href : request;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(key);
    // 'no-cache': always check with the server, rather than let the browser's
    // own cache answer with a copy it has guessed is still fresh. Static hosts
    // often send no caching headers, and a mix of old and new files after an
    // update would be worse than a slow one.
    const fresh = fetch(request, { cache: 'no-cache' }).then((response) => {
      if (response.ok) cache.put(key, response.clone());
      return response;
    });
    if (!cached) return fresh;
    event.waitUntil(fresh.catch(() => {}));
    return cached;
  }));
});

// The daily summary (js/summary.js) was clicked: show Planned, in a window
// that is open already if there is one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const { scope } = self.registration;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find((c) => c.url.startsWith(scope));
    if (!client) return self.clients.openWindow(new URL('./#/v/planned', scope).href);
    client.postMessage({ type: 'open-planned' });
    return client.focus();
  })());
});
