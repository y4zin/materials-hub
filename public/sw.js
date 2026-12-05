const CACHE_NAME = 'engineering-materials-v4';
const SCOPE_URL = new URL(self.registration.scope);
const APP_SHELL_URL = SCOPE_URL.href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.add(APP_SHELL_URL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

function isStaticAsset(url) {
  if (url.origin !== SCOPE_URL.origin || !url.pathname.startsWith(SCOPE_URL.pathname)) return false;
  const relativePath = url.pathname.slice(SCOPE_URL.pathname.length);
  return /^assets\/.+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/i.test(relativePath)
    || /^portal\/.+\.(?:avif|webp|jpe?g|png|svg)$/i.test(relativePath);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Authorization')) return;

  const url = new URL(request.url);
  if (url.origin !== SCOPE_URL.origin || /\/api(?:\/|$)/i.test(url.pathname)) return;

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok && response.type === 'basic') {
          const store = caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
          event.waitUntil(store.catch(() => undefined));
        }
        return response;
      })),
    );
    return;
  }

  if (request.mode !== 'navigate') return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === 'basic') {
          const store = caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
          event.waitUntil(store.catch(() => undefined));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match(APP_SHELL_URL))),
  );
});
