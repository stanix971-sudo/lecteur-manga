/* Service worker : l'app se met à jour dès qu'une nouvelle version est publiée
   (réseau d'abord), avec repli sur le cache hors connexion. */
const VERSION = '__BUILD__';
const CACHE = 'shell-' + VERSION;
const SHELL = ['./', 'index.html', 'css/app.css', 'js/core.js', 'js/net.js', 'js/source-mangadex.js', 'js/source-animesama.js', 'js/source-fmteam.js', 'js/source-asura.js', 'js/source-wp.js', 'js/source-more.js', 'js/native.js', 'js/sync.js', 'js/reviews.js', 'js/reader.js', 'js/app.js', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
