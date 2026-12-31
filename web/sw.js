/* Service worker : réseau d'abord (l'app se met à jour dès qu'une version est publiée),
   avec repli sur la copie enregistrée pour s'ouvrir sans connexion. */
const VERSION = '__BUILD__';
const CACHE = 'shell-' + VERSION;
const SHELL = ['./', 'css/app.css', 'js/version.js', 'js/core.js', 'js/groups.js', 'js/net.js', 'js/source-mangadex.js', 'js/source-animesama.js', 'js/source-fmteam.js', 'js/source-asura.js', 'js/source-wp.js', 'js/source-more.js', 'js/native.js', 'js/offline.js', 'js/sync.js', 'js/reviews.js', 'js/reader.js', 'js/app.js', 'manifest.webmanifest', 'icons/icon-192.png'];
const OLD = new URL('avant/', self.registration.scope).href; // version précédente : jamais mélangée à celle-ci
const NAV_TIMEOUT = 6000; // réseau présent mais trop lent : on ouvre la copie

// Copie complète ou rien : en cas d'échec, l'ancienne copie reste en place.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'no-cache' })))));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const saved = (req) => caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true }));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin || req.url.startsWith(OLD)) return;
  const page = req.mode === 'navigate';
  const net = fetch(req);
  const slow = page ? new Promise((_, no) => setTimeout(() => no(new Error('réseau trop lent')), NAV_TIMEOUT)) : new Promise(() => {});
  e.respondWith(Promise.race([net, slow]).catch(() => saved(req).then((r) => r || net)));
});
