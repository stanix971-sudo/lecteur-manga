/* Stockage local (IndexedDB), réglages, bibliothèque et progression. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});

  // ---------- IndexedDB clé/valeur ----------
  const DB_NAME = 'lecteur-manga';
  const STORE = 'kv';
  let dbp = null;
  function openDB() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    return dbp;
  }
  async function tx(mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  const kv = {
    get: (k) => tx('readonly', (s) => s.get(k)),
    set: (k, v) => tx('readwrite', (s) => s.put(v, k)),
    del: (k) => tx('readwrite', (s) => s.delete(k)),
    keys: () => tx('readonly', (s) => s.getAllKeys()),
    // Lit tout, puis écrit ce que renvoie fn, dans une seule transaction (rien ne peut s'intercaler).
    async atomic(fn) {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, 'readwrite');
        const s = t.objectStore(STORE);
        const keys = s.getAllKeys();
        const vals = s.getAll();
        let out;
        vals.onsuccess = () => {
          try {
            out = fn(new Map(keys.result.map((k, i) => [k, vals.result[i]])));
            for (const [k, v] of Object.entries(out.puts)) s.put(v, k);
          } catch (e) { reject(e); t.abort(); }
        };
        t.oncomplete = () => resolve(out);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      });
    },
  };
  MR.kv = kv;

  // Prévient la synchronisation qu'une donnée de lecture a changé.
  const changed = () => { if (MR.onDataChange) MR.onDataChange(); };
  // Suppressions datées, pour qu'un autre appareil ne fasse pas réapparaître l'élément.
  async function bury(kind, key) {
    const t = (await kv.get('tombs')) || {};
    t[kind] = Object.assign({}, t[kind], { [key]: Date.now() });
    await kv.set('tombs', t);
  }

  // ---------- Réglages ----------
  const DEFAULTS = {
    langs: ['fr', 'en'],
    contentRating: ['safe', 'suggestive'],
    defaultMode: 'auto', // auto | webtoon | ltr | rtl | vertical
    fit: 'screen', // screen | width | height
    bg: 'black', // black | gray | white
    brightness: 100,
    pageGap: 0,
    dataSaver: false,
    tapZones: true,
    keepAwake: true,
    autoNext: true,
    showPageNum: true,
    notifications: true,
    proxy: '',
    sourceUrls: {},
    translate: false,
    autoUpdate: true,
    trim: true, // coupe les marges blanches (page par page)
    splitWide: true, // double page en deux moitiés sur un écran vertical
    volumeKeys: true,
  };
  let settingsCache = null;
  MR.settings = {
    DEFAULTS,
    async load() {
      if (!settingsCache) settingsCache = Object.assign({}, DEFAULTS, (await kv.get('settings')) || {});
      return settingsCache;
    },
    get() {
      return settingsCache || Object.assign({}, DEFAULTS);
    },
    async set(patch) {
      const s = await this.load();
      Object.assign(s, patch);
      await kv.set('settings', s);
      if (MR.onSettingsChange) MR.onSettingsChange(s);
      return s;
    },
  };

  // ---------- Bibliothèque ----------
  MR.key = (source, id) => source + ':' + id;
  MR.library = {
    async all() {
      return (await kv.get('library')) || {};
    },
    async get(key) {
      return (await this.all())[key] || null;
    },
    async has(key) {
      return !!(await this.get(key));
    },
    async add(entry) {
      const lib = await this.all();
      lib[entry.key] = Object.assign({ addedAt: Date.now(), newCount: 0 }, lib[entry.key] || {}, entry);
      await kv.set('library', lib);
      if (MR.onLibraryChange) MR.onLibraryChange(lib);
      changed();
      return lib[entry.key];
    },
    async update(key, patch) {
      const lib = await this.all();
      if (!lib[key]) return null;
      Object.assign(lib[key], patch);
      await kv.set('library', lib);
      if (MR.onLibraryChange) MR.onLibraryChange(lib);
      if (patch.lastReadAt || patch.seenAt || patch.shelfAt) changed();
      return lib[key];
    },
    async remove(key) {
      const lib = await this.all();
      delete lib[key];
      await bury('lib', key);
      await kv.set('library', lib);
      if (MR.onLibraryChange) MR.onLibraryChange(lib);
      changed();
    },
  };

  // Rangement : le choix fait sur la fiche, sinon déduit de la lecture. Lire une série « À lire » la passe « En cours ».
  MR.SHELVES = [['reading', 'En cours'], ['todo', 'À lire'], ['done', 'Terminé']];
  MR.shelfOf = (e) => {
    if (e.shelf && !(e.shelf === 'todo' && (e.lastReadAt || 0) > (e.shelfAt || 0))) return e.shelf;
    return e.lastReadAt ? 'reading' : 'todo';
  };

  // ---------- Progression ----------
  MR.progress = {
    async get(key) {
      return (await kv.get('prog:' + key)) || { chapters: {}, last: null };
    },
    async savePage(key, chapter, page, total) {
      const p = await this.get(key);
      const c = p.chapters[chapter.id] || {};
      c.page = page;
      c.total = total;
      c.at = Date.now();
      if (total && page >= total - 1 && !c.read) {
        c.read = true;
        c.readAt = c.at;
      }
      p.chapters[chapter.id] = c;
      p.last = { chapterId: chapter.id, label: chapter.label, num: chapter.num, page, total, at: Date.now() };
      await kv.set('prog:' + key, p);
      changed();
      return p;
    },
    async setRead(key, chapterIds, read) {
      const p = await this.get(key);
      for (const id of chapterIds) {
        const c = p.chapters[id] || {};
        c.read = !!read;
        c.readAt = Date.now();
        if (!read) {
          c.page = 0;
          c.at = c.readAt;
        }
        p.chapters[id] = c;
      }
      await kv.set('prog:' + key, p);
      changed();
      return p;
    },
  };

  // ---------- Historique ----------
  MR.history = {
    async all() {
      return (await kv.get('history')) || [];
    },
    async push(item) {
      let h = await this.all();
      h = h.filter((x) => x.key !== item.key);
      h.unshift(Object.assign({ at: Date.now() }, item));
      await kv.set('history', h.slice(0, 60));
      changed();
    },
    async remove(key) {
      const h = (await this.all()).filter((x) => x.key !== key);
      await bury('hist', key);
      await kv.set('history', h);
      changed();
    },
  };

  // ---------- Nouveaux chapitres ----------
  MR.updates = {
    async all() {
      return (await kv.get('updates')) || [];
    },
    async add(items) {
      const cur = await this.all();
      const known = new Set(cur.map((x) => x.chapterId));
      const fresh = items.filter((x) => !known.has(x.chapterId));
      if (!fresh.length) return [];
      const merged = fresh.concat(cur).sort((a, b) => b.at - a.at).slice(0, 300);
      await kv.set('updates', merged);
      return fresh;
    },
    async clear() {
      await kv.set('updates', []);
    },
  };
})(self);
