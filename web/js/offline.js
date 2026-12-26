/* Chapitres téléchargés, pour lire sans connexion. MangaDex uniquement (API officielle).
   Base séparée de core.js : les images ne partent ni dans la sauvegarde, ni dans la synchronisation. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  const SOURCE = 'mangadex';
  const CHAPTERS = 'chapters'; // { id, key, chapter, total, bytes, at, saver, state: queued | done | error }
  const PAGES = 'pages'; // [chapitre, numéro de page] → image
  const SERIES = 'series'; // { key, manga, chapters }

  let dbp = null;
  function openDB() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const r = indexedDB.open('lecteur-manga-offline', 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore(CHAPTERS, { keyPath: 'id' });
          r.result.createObjectStore(SERIES, { keyPath: 'key' });
          r.result.createObjectStore(PAGES);
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => { dbp = null; reject(r.error); };
      });
    }
    return dbp;
  }
  async function tx(stores, mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      const req = fn(...[].concat(stores).map((s) => t.objectStore(s)));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = t.onabort = () => reject(t.error);
    });
  }
  const pagesOf = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

  const items = new Map(); // copie en mémoire des chapitres, pour l'affichage
  const progress = new Map(); // chapitre en cours → pages reçues
  const ready = tx(CHAPTERS, 'readonly', (s) => s.getAll())
    .then((l) => l.forEach((c) => items.set(c.id, c)))
    .catch((e) => console.warn('téléchargements illisibles', e));
  const notify = (id) => { if (MR.offline.onChange) MR.offline.onChange(id); };
  const put = (c) => tx(CHAPTERS, 'readwrite', (s) => { s.put(c); });

  // ---------- Téléchargement : un chapitre à la fois, les pages lues à l'écran restent prioritaires ----------
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      await ready;
      for (let c; (c = [...items.values()].filter((x) => x.state === 'queued').sort((a, b) => a.at - b.at)[0]);) {
        try {
          await download(c);
        } catch (e) {
          if (!items.has(c.id)) continue; // supprimé pendant le téléchargement
          c.state = 'error';
          c.error = e && e.name === 'QuotaExceededError' ? 'Plus assez de place sur le téléphone' : 'Téléchargement interrompu';
          await put(c).catch(() => {});
          // Sans réseau ou sans place, les suivants échoueraient aussi : ils restent en attente.
          if (!e || !e.status || e.status === 429) break;
        } finally {
          progress.delete(c.id);
          notify(c.id);
        }
      }
    } finally {
      running = false;
    }
  }

  async function download(c) {
    const src = MR.sources[SOURCE];
    let pages = await src.pages(c.id, c.saver);
    const have = new Set((await tx(PAGES, 'readonly', (s) => s.getAllKeys(pagesOf(c.id)))).map((k) => k[1]));
    c.total = pages.urls.length;
    if (!c.total) throw new Error('chapitre vide');
    progress.set(c.id, have.size);
    notify(c.id);
    for (let i = 0; i < c.total; i++) {
      if (have.has(i)) continue;
      let r;
      for (let attempt = 0; !r; attempt++) {
        if (Date.now() > pages.expires) pages = await src.pages(c.id, c.saver);
        const url = pages.urls[i];
        try {
          r = await MR.net.enqueue(() => MR.net.fetchImageBlob(url));
          src.report(url, true, r);
        } catch (e) {
          src.report(url, false, { ms: 0 });
          if (attempt >= 2) throw e;
          await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
          pages = await src.pages(c.id, c.saver); // autre serveur d'images
        }
      }
      if (!items.has(c.id)) return tx(PAGES, 'readwrite', (s) => { s.delete(pagesOf(c.id)); });
      await tx(PAGES, 'readwrite', (s) => { s.put(r.blob, [c.id, i]); });
      c.bytes = (c.bytes || 0) + r.blob.size;
      progress.set(c.id, (progress.get(c.id) || 0) + 1);
      notify(c.id);
    }
    if (!items.has(c.id)) return tx(PAGES, 'readwrite', (s) => { s.delete(pagesOf(c.id)); });
    c.state = 'done';
    delete c.error;
    await put(c);
  }

  MR.offline = {
    ready,
    onChange: null,
    // Dans un navigateur, MangaDex refuse la lecture : rien à télécharger.
    supports: (srcId) => srcId === SOURCE && MR.net.native,
    has: (id) => (items.get(id) || {}).state === 'done',
    // null, ou { state, done, total, error }
    status(id) {
      const c = items.get(id);
      return c ? { state: progress.has(id) ? 'running' : c.state, done: progress.get(id) || 0, total: c.total || 0, error: c.error } : null;
    },
    list: () => [...items.values()],
    async chapter(id) {
      await ready;
      return this.has(id) ? items.get(id) : null;
    },
    pages: (c) => ({ offline: true, urls: Array.from({ length: c.total }, (_, i) => `offline:${c.id}/${i}`), expires: Infinity }),
    async page(id, i) {
      const b = await tx(PAGES, 'readonly', (s) => s.get([id, i]));
      if (!b) throw new Error('page absente');
      return b;
    },
    series: (key) => tx(SERIES, 'readonly', (s) => s.get(key)).catch(() => null),
    async add(manga, chapters, wanted) {
      await ready;
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      await tx(SERIES, 'readwrite', (s) => { s.put({ key: manga.key, manga, chapters }); });
      MR.net.cover(manga.cover).catch(() => {});
      const saver = !!MR.settings.get().dataSaver;
      let at = Date.now();
      for (const chapter of wanted) {
        const old = items.get(chapter.id);
        if (old && old.state !== 'error') continue;
        const c = Object.assign({ bytes: 0, saver }, old, { id: chapter.id, key: manga.key, chapter, at: at++, state: 'queued' });
        items.set(c.id, c);
        await put(c);
        notify(c.id);
      }
      run();
    },
    async remove(ids) {
      await ready;
      const keys = new Set();
      for (const id of ids) {
        const c = items.get(id);
        if (!c) continue;
        keys.add(c.key);
        items.delete(id);
        await tx([CHAPTERS, PAGES], 'readwrite', (s, p) => { s.delete(id); p.delete(pagesOf(id)); });
      }
      for (const key of keys) {
        if (![...items.values()].some((c) => c.key === key)) await tx(SERIES, 'readwrite', (s) => { s.delete(key); });
      }
      notify();
    },
    // Garde la liste des chapitres à jour pour les séries téléchargées.
    async refresh(manga, chapters) {
      await ready;
      if ([...items.values()].some((c) => c.key === manga.key)) await tx(SERIES, 'readwrite', (s) => { s.put({ key: manga.key, manga, chapters }); });
    },
    // Reprend ce qui a été interrompu (app fermée, réseau perdu).
    async resume() {
      await ready;
      for (const c of items.values()) if (c.state === 'error') c.state = 'queued';
      return run();
    },
  };
})(self);
