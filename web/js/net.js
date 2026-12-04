/* Réseau : dans l'app Android, les requêtes passent par le client HTTP natif
   (pas de CORS, pas de blocage des images). Dans un navigateur, un proxy
   peut être configuré dans les réglages. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  const Cap = g.Capacitor;
  const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const Http = native ? Cap.Plugins.CapacitorHttp : null;
  const UA = 'LecteurManga/1.0 (Android; app perso)';

  // Limite le débit vers l'API (MangaDex : ~5 requêtes / seconde).
  let lastCall = 0;
  async function throttle() {
    const wait = lastCall + 250 - Date.now();
    lastCall = Math.max(Date.now(), lastCall + 250);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }

  function proxied(url) {
    const p = (MR.settings && MR.settings.get().proxy) || '';
    if (!p) return url;
    return p.includes('{url}') ? p.replace('{url}', encodeURIComponent(url)) : p + encodeURIComponent(url);
  }

  class HttpError extends Error {
    constructor(status, msg) {
      super(msg || 'Erreur HTTP ' + status);
      this.status = status;
    }
  }

  async function json(url, opts = {}) {
    await throttle();
    if (native) {
      const r = await Http.request({
        url,
        method: opts.method || 'GET',
        headers: Object.assign({ Accept: 'application/json', 'User-Agent': UA }, opts.headers || {}),
        data: opts.body,
        connectTimeout: 15000,
        readTimeout: 20000,
      });
      if (r.status >= 400) throw new HttpError(r.status);
      return typeof r.data === 'string' ? JSON.parse(r.data || 'null') : r.data;
    }
    let res;
    try {
      res = await fetch(proxied(url), {
        method: opts.method || 'GET',
        headers: Object.assign({ Accept: 'application/json' }, opts.headers || {}),
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
    } catch (e) {
      const err = new HttpError(0, 'Connexion impossible');
      err.cors = !MR.settings.get().proxy;
      throw err;
    }
    if (!res.ok) throw new HttpError(res.status);
    return res.json();
  }

  // Page HTML (sources sans API). Renvoie { text, url } (url finale après redirections).
  async function text(url, opts = {}) {
    await throttle();
    const headers = Object.assign({ Accept: 'text/html,application/xhtml+xml,*/*', 'User-Agent': navigator.userAgent, 'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8' }, opts.headers || {});
    if (native) {
      const req = { url, method: opts.method || 'GET', headers, responseType: 'text', connectTimeout: 15000, readTimeout: 25000 };
      if (opts.form) {
        req.headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
        req.data = opts.form;
      }
      const r = await Http.request(req);
      if (r.status >= 400) throw new HttpError(r.status);
      return { text: typeof r.data === 'string' ? r.data : JSON.stringify(r.data), url: r.url || url };
    }
    let res;
    try {
      res = await fetch(proxied(url), opts.form ? { method: opts.method || 'POST', body: new URLSearchParams(opts.form) } : undefined);
    } catch (e) {
      const err = new HttpError(0, 'Connexion impossible');
      err.cors = !MR.settings.get().proxy;
      throw err;
    }
    if (!res.ok) throw new HttpError(res.status);
    return { text: await res.text(), url };
  }
  function html(str, baseUrl) {
    const doc = new DOMParser().parseFromString(str, 'text/html');
    if (baseUrl) {
      const b = doc.createElement('base');
      b.href = baseUrl;
      doc.head.prepend(b);
    }
    return doc;
  }

  function b64ToBlob(b64, type) {
    const bin = atob(b64);
    const len = bin.length;
    const buf = new Uint8Array(len);
    for (let i = 0; i < len; i++) buf[i] = bin.charCodeAt(i);
    return new Blob([buf], { type: type || 'image/jpeg' });
  }

  // File d'attente pour les images (4 en parallèle).
  const queue = [];
  let active = 0;
  function runQueue() {
    while (active < 4 && queue.length) {
      const job = queue.shift();
      if (job.cancelled) continue;
      active++;
      job.fn().then(job.resolve, job.reject).finally(() => {
        active--;
        runQueue();
      });
    }
  }
  function enqueue(fn, priority) {
    return new Promise((resolve, reject) => {
      const job = { fn, resolve, reject };
      if (priority) queue.unshift(job);
      else queue.push(job);
      runQueue();
    });
  }

  async function fetchImageBlob(url, extraHeaders) {
    const t0 = Date.now();
    if (native) {
      const r = await Http.request({
        url,
        method: 'GET',
        headers: Object.assign({ 'User-Agent': UA, Accept: 'image/*' }, extraHeaders || {}),
        responseType: 'blob',
        connectTimeout: 15000,
        readTimeout: 30000,
      });
      if (r.status >= 400) throw new HttpError(r.status);
      const type = (r.headers && (r.headers['Content-Type'] || r.headers['content-type'])) || 'image/jpeg';
      const blob = b64ToBlob(r.data, type);
      return { blob, ms: Date.now() - t0, cache: r.headers && (r.headers['X-Cache'] || r.headers['x-cache']) };
    }
    const res = await fetch(proxied(url));
    if (!res.ok) throw new HttpError(res.status);
    return { blob: await res.blob(), ms: Date.now() - t0, cache: res.headers.get('X-Cache') };
  }

  // Renvoie une URL utilisable dans <img>.
  async function image(url, opts = {}) {
    if (!native && !MR.settings.get().proxy) return url;
    if (!native && !opts.transform) return proxied(url);
    const r = await enqueue(() => fetchImageBlob(url, opts.headers), opts.priority);
    if (opts.onReport) opts.onReport(r);
    const blob = opts.transform ? await opts.transform(r.blob) : r.blob;
    return URL.createObjectURL(blob);
  }

  // Couvertures : mises en cache (Cache Storage) pour éviter de les retélécharger.
  const coverMem = new Map();
  async function cover(url, headers) {
    if (!url) return '';
    if (coverMem.has(url)) return coverMem.get(url);
    const p = (async () => {
      if (!native) return image(url);
      try {
        const cache = await caches.open('covers-v1');
        const hit = await cache.match(url);
        if (hit) return URL.createObjectURL(await hit.blob());
        const r = await enqueue(() => fetchImageBlob(url, headers));
        cache.put(url, new Response(r.blob, { headers: { 'Content-Type': r.blob.type } })).catch(() => {});
        return URL.createObjectURL(r.blob);
      } catch (e) {
        coverMem.delete(url);
        throw e;
      }
    })();
    coverMem.set(url, p);
    return p;
  }

  MR.net = { native, json, text, html, image, cover, HttpError, enqueue, fetchImageBlob, UA };
})(self);
