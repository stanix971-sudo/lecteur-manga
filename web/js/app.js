/* Interface principale : bibliothèque, nouveautés, explorer, historique, réglages, fiche série. */
(function (g) {
  'use strict';
  const MR = g.MR;
  const SOURCE_ORDER = ['mangadex', 'animesama', 'fmteam', 'asura', 'sushiscan', 'mangascantrad', 'mangasorigines', 'poseidon', 'kingofshojo', 'thunderscans', 'ninkocomics', 'mangabuddy'];
  const getSrc = (id) => MR.sources[id] || MR.sources.mangadex;
  const enc = encodeURIComponent;
  const splitKey = (key) => { const i = key.indexOf(':'); return [key.slice(0, i), key.slice(i + 1)]; };
  MR.link = {
    manga: (srcId, id) => `#/manga/${enc(srcId)}/${enc(id)}`,
    read: (key, chapterId, q = '') => { const [s, id] = splitKey(key); return `#/lire/${enc(s)}/${enc(id)}/${enc(chapterId)}${q}`; },
  };
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const view = $('#view');
  const topbar = $('#topbar');

  // ---------- Utilitaires ----------
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  MR.esc = esc;

  let toastTimer;
  function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), ms);
  }
  MR.toast = toast;

  function ago(ts) {
    const d = (Date.now() - ts) / 1000;
    if (d < 60) return "à l'instant";
    if (d < 3600) return 'il y a ' + Math.floor(d / 60) + ' min';
    if (d < 86400) return 'il y a ' + Math.floor(d / 3600) + ' h';
    if (d < 86400 * 30) return 'il y a ' + Math.floor(d / 86400) + ' j';
    return new Date(ts).toLocaleDateString('fr-FR');
  }
  const FLAGS = { fr: '🇫🇷', en: '🇬🇧', es: '🇪🇸', 'es-la': '🇲🇽', 'pt-br': '🇧🇷', it: '🇮🇹', de: '🇩🇪', ja: '🇯🇵', ko: '🇰🇷', zh: '🇨🇳' };
  const LANG_NAMES = { fr: 'Français', en: 'Anglais', es: 'Espagnol', 'es-la': 'Espagnol (Am. latine)', 'pt-br': 'Portugais (Brésil)', it: 'Italien', de: 'Allemand' };
  const STATUS = { ongoing: 'En cours', completed: 'Terminé', hiatus: 'En pause', cancelled: 'Abandonné' };
  const flag = (l) => FLAGS[l] || esc(l); // la langue vient du site source
  function langName(l) {
    if (LANG_NAMES[l]) return LANG_NAMES[l];
    try {
      const n = new Intl.DisplayNames(['fr'], { type: 'language' }).of(l);
      return n[0].toUpperCase() + n.slice(1);
    } catch (e) { return l; }
  }

  function errorBox(e, retry) {
    let msg = 'Impossible de charger les données.';
    if (e && e.cors) {
      msg = "Dans un navigateur, MangaDex bloque l'accès direct. Utilise l'application Android (ou configure un proxy dans Réglages).";
    } else if (e && e.status === 429) msg = 'Trop de requêtes, réessaie dans quelques secondes.';
    else if (e && e.status === 404) msg = 'Introuvable.';
    else if (!navigator.onLine) msg = 'Pas de connexion internet.';
    const div = document.createElement('div');
    div.className = 'empty';
    div.innerHTML = `<p>${esc(msg)}</p>${retry ? '<button class="btn">Réessayer</button>' : ''}`;
    if (retry) div.querySelector('button').onclick = retry;
    return div;
  }

  // Couvertures chargées à l'affichage.
  const coverObserver =
    'IntersectionObserver' in g
      ? new IntersectionObserver(
          (entries) => {
            for (const en of entries) {
              if (!en.isIntersecting) continue;
              coverObserver.unobserve(en.target);
              loadCover(en.target);
            }
          },
          { rootMargin: '300px' }
        )
      : null;
  function loadCover(img) {
    const u = img.dataset.src;
    if (!u) return;
    const so = MR.sources[img.dataset.s || (img.dataset.key || '').split(':')[0]];
    MR.net
      .cover(u, so && so.coverHeaders ? so.coverHeaders() : undefined)
      .then((url) => {
        img.src = url;
        img.classList.add('ok');
      })
      .catch(() => img.classList.add('err'));
  }
  function hydrate(root = view) {
    $$('img[data-src]:not([src])', root).forEach((img) => (coverObserver ? coverObserver.observe(img) : loadCover(img)));
  }
  MR.hydrate = hydrate;

  // Chaque nouvel écran incrémente ce compteur : un écran plus lent qui finit après coup ne doit rien écraser.
  let viewGen = 0;
  function setTop(title, actions = '', back = false) {
    viewGen++;
    topbar.innerHTML = `
      ${back ? '<button class="icon-btn" id="tb-back" aria-label="Retour"><svg viewBox="0 0 24 24"><path d="M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z"/></svg></button>' : ''}
      <h1>${esc(title)}</h1><div class="tb-actions">${actions}</div>`;
    if (back) $('#tb-back').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
    return viewGen;
  }

  const ICON = {
    refresh: '<svg viewBox="0 0 24 24"><path d="M17.7 6.3A8 8 0 1 0 20 12h-2a6 6 0 1 1-1.8-4.2L13 11h7V4z"/></svg>',
    sort: '<svg viewBox="0 0 24 24"><path d="M3 18h6v-2H3zM3 6v2h18V6zm0 7h12v-2H3z"/></svg>',
    web: '<svg viewBox="0 0 24 24"><path d="M14 3v2h3.6l-9.8 9.8 1.4 1.4L19 6.4V10h2V3zm5 16H5V5h7V3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2v-7h-2z"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>',
    star: '<svg viewBox="0 0 24 24"><path d="M12 17.3 18.2 21l-1.6-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.4 14l-1.6 7z"/></svg>',
    flag: '<svg viewBox="0 0 24 24"><path d="M14.4 6 14 4H5v17h2v-7h5.6l.4 2h7V6z"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7zM5 18v2h14v-2z"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z"/></svg>',
  };

  function card(m, extra = '') {
    return `<a class="card" href="${MR.link.manga(m.source, m.id)}">
      <div class="cover"><img data-src="${esc(m.cover)}" data-s="${esc(m.source)}" alt="" loading="lazy">${extra}</div>
      <div class="card-title">${esc(m.title)}</div></a>`;
  }

  // Caches mémoire
  const mangaCache = new Map();
  const chapterCache = new Map();
  MR.cacheManga = (m) => mangaCache.set(m.key, Object.assign({}, mangaCache.get(m.key) || {}, m));

  async function getManga(srcId, id) {
    const key = MR.key(srcId, id);
    if (mangaCache.has(key) && mangaCache.get(key).description !== undefined) return mangaCache.get(key);
    try {
      const m = await getSrc(srcId).manga(id);
      mangaCache.set(key, m);
      return m;
    } catch (e) {
      const s = await MR.offline.series(key); // sans connexion : fiche enregistrée avec les chapitres téléchargés
      if (s) return s.manga;
      throw e;
    }
  }
  async function getChapters(srcId, id, force) {
    const key = MR.key(srcId, id);
    const c = chapterCache.get(key);
    if (c && !force && Date.now() - c.at < 10 * 60 * 1000) return c.list;
    let list;
    try {
      // Langue choisie sur la fiche mais absente des réglages : demandée en plus.
      const { lang } = (await MR.kv.get('prefs:' + key)) || {};
      const { langs } = MR.settings.get();
      list = await getSrc(srcId).chapters(id, lang && !langs.includes(lang) ? [lang, ...langs] : langs);
    } catch (e) {
      const s = !force && (await MR.offline.series(key));
      if (s) return s.chapters;
      throw e;
    }
    chapterCache.set(key, { list, at: Date.now() });
    MR.groups.remember(key, list).catch(() => {});
    if (mangaCache.has(key)) MR.offline.refresh(mangaCache.get(key), list).catch(() => {});
    return list;
  }
  MR.getManga = getManga;
  MR.getChapters = getChapters;

  // Garde un seul chapitre par numéro (langue préférée, puis le plus récent).
  function dedupe(chapters, langs) {
    const best = new Map();
    const rest = [];
    for (const c of chapters) {
      if (c.n == null) { rest.push(c); continue; }
      const k = c.n;
      const cur = best.get(k);
      const rank = (x) => { const i = langs.indexOf(x.lang); return i < 0 ? 99 : i; };
      if (!cur || rank(c) < rank(cur) || (rank(c) === rank(cur) && String(c.publishAt || '') > String(cur.publishAt || ''))) best.set(k, c);
    }
    return [...best.values(), ...rest];
  }
  MR.dedupe = dedupe;

  // ---------- Vérification des nouveaux chapitres ----------
  let checking = null;
  async function checkNewChapters({ manual = false } = {}) {
    if (checking) return checking;
    checking = (async () => {
      await MR.groups.ready;
      const libAll = Object.values(await MR.library.all());
      await MR.native.pullBackground(); // déjà notifiés par Android : retrouvés ci-dessous, sur toutes les sources
      if (!libAll.length) return 0;
      const now = Date.now();
      let freshCount = 0;
      let failures = 0;
      let searches = 5; // séries dont on cherche les autres sources, par vérification

      // Un manga = la série suivie et ses équivalents sur les autres sources.
      const mangas = [];
      for (const [e] of MR.groups.cluster(libAll)) {
        if (searches && MR.groups.stale(e.key)) {
          searches--;
          await MR.groups.find(await getManga(e.source, e.id).catch(() => e)).catch(() => {});
        }
        const group = MR.groups.members(e.key);
        mangas.push({ e, members: group.length ? group : [e] });
      }

      // MangaDex : une seule requête pour toutes les séries déjà connues.
      let recent = null;
      const mdCheck = await MR.kv.get('mdCheck');
      const md = mangas.flatMap((x) => x.members).filter((m) => m.source === 'mangadex');
      const { langs } = MR.settings.get();
      const chosen = async (key) => ((await MR.kv.get('prefs:' + key)) || {}).lang;
      if (md.length && mdCheck && now - mdCheck < 3 * 86400000) {
        try {
          const own = (await Promise.all(mangas.map((x) => chosen(x.e.key)))).filter(Boolean);
          recent = await MR.sources.mangadex.newChapters(md.map((m) => m.id), mdCheck - 3600 * 1000, [...new Set([...langs, ...own])]);
        } catch (err) { /* on relit les listes complètes */ }
      }
      let mdOk = true;

      for (const { e, members } of mangas) {
        const seen = await seenChapters(members);
        const lists = [];
        for (const m of members.filter((x) => MR.sources[x.source])) {
          try {
            const isMd = m.source === 'mangadex';
            const list = isMd && recent && seen.src.has(m.key) ? recent.filter((c) => c.mangaId === m.id) : await getChapters(m.source, m.id, true);
            if (!isMd) await MR.kv.set('known:' + m.key, list.map((c) => c.id)); // lu par la tâche de fond
            lists.push({ m, list });
          } catch (err) { if (m.source === 'mangadex') mdOk = false; }
        }
        if (!lists.length) { failures++; continue; }
        const lang = await chosen(e.key);
        const allowed = lang ? [lang] : [...langs, ...((MR.sources[e.source] || {}).langs || [])];
        freshCount += await registerNew(e, lists, seen, allowed, now);
      }
      if (mdOk) await MR.kv.set('mdCheck', now);
      await MR.kv.set('lastCheck', now);
      MR.native.syncBackground();
      if (failures && manual) toast(failures + ' série(s) non vérifiée(s) (site indisponible).');
      return freshCount;
    })();
    try {
      const n = await checking;
      if (manual) toast(n ? n + ' nouveau(x) chapitre(s) !' : 'Aucun nouveau chapitre.');
      else if (n) toast(n + ' nouveau(x) chapitre(s) !');
      refreshDot();
      return n;
    } catch (e) {
      if (manual) toast(e.cors ? 'Accès bloqué dans le navigateur.' : 'Vérification impossible.');
      return 0;
    } finally {
      checking = null;
    }
  }
  MR.checkNewChapters = checkNewChapters;

  // Chapitres déjà vus d'un manga (numéros, ou identifiants pour les chapitres sans numéro) et sources déjà lues.
  async function seenChapters(members) {
    const all = (await Promise.all(members.map((m) => MR.kv.get('seen:' + m.key)))).filter(Boolean);
    return { nums: new Set(all.flatMap((x) => x.nums)), src: new Set(all.flatMap((x) => x.src)) };
  }
  // Annonce une seule fois chaque numéro au-delà du dernier chapitre lu, quelle que soit la source.
  const MAX_ALERTS = 5; // par manga et par vérification : une source qui rattrape son retard n'inonde pas la liste
  async function registerNew(e, lists, seen, allowed, now) {
    const reached = await MR.groups.reached(e.key);
    const fresh = new Map();
    const nums = new Set(seen.nums);
    // La source suivie d'abord : c'est elle qui s'ouvre quand plusieurs ont le chapitre.
    for (const { m, list } of lists.sort((a, b) => (b.m.key === e.key) - (a.m.key === e.key))) {
      for (const c of dedupe(list.filter((x) => allowed.includes(x.lang)), allowed)) {
        const id = c.n != null ? c.n : c.id;
        nums.add(id);
        if (seen.nums.has(id) || fresh.has(id)) continue;
        // Source lue pour la première fois : sans numéro plus grand que l'historique, rien n'est nouveau.
        const isNew = c.n != null && reached != null ? c.n > reached : seen.src.has(m.key) && (c.n != null || m.key === e.key);
        if (isNew) fresh.set(id, { key: m.key, chapterId: c.id, label: c.label, shortLabel: c.shortLabel, lang: c.lang, group: c.group, num: c.num, n: c.n,
          at: c.publishAt ? Math.min(Date.parse(c.publishAt) || now, now) : now, title: e.title, cover: m.cover || e.cover, seen: false });
      }
    }
    const items = [...fresh.values()].sort((a, b) => (b.n ?? 0) - (a.n ?? 0)).slice(0, MAX_ALERTS);
    const added = await MR.updates.add(items);
    await MR.kv.set('seen:' + e.key, { nums: [...nums], src: [...new Set([...seen.src, ...lists.map((x) => x.m.key)])] });
    if (added.length) {
      const cur = (await MR.library.get(e.key)) || {};
      await MR.library.update(e.key, { newCount: (cur.newCount || 0) + added.length, lastUpdate: Date.now() });
    }
    return added.length;
  }

  async function refreshDot() {
    const lib = await MR.library.all();
    const n = Object.values(lib).reduce((a, x) => a + (x.newCount || 0), 0);
    const dot = $('#upd-dot');
    dot.hidden = !n;
    dot.textContent = n > 99 ? '99+' : n;
  }

  // ---------- Vues ----------
  function browserBanner() {
    if (MR.net.native || MR.settings.get().proxy) return '';
    return `<div class="banner">
      <strong>Installe l'application Android</strong>
      <p>MangaDex bloque la lecture depuis un site web. L'application Android lit tout directement et se met à jour toute seule.</p>
      <a class="btn primary" href="${MR.native.apkUrl}">Télécharger l'APK</a>
    </div>`;
  }

  let libSort = localStorage.getItem('libSort') || 'recent';
  let libFilter = localStorage.getItem('libFilter') || '';
  let libQuery = '';
  const LIB_FILTERS = [['', 'Toutes'], ['new', 'Du nouveau'], ...MR.SHELVES];
  const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  async function viewLibrary() {
    const g = setTop('Bibliothèque', `${MR.offline.supports('mangadex') ? `<a class="icon-btn" href="#/telechargements" aria-label="Téléchargements">${ICON.download}</a>` : ''}<button class="icon-btn" id="btn-sort" aria-label="Trier">${ICON.sort}</button><button class="icon-btn" id="btn-check" aria-label="Vérifier">${ICON.refresh}</button>`);
    const [lib, hist] = await Promise.all([MR.library.all(), MR.history.all(), MR.groups.ready]);
    if (g !== viewGen) return;
    let items = Object.values(lib);
    const sorters = {
      recent: (a, b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt),
      updates: (a, b) => (b.newCount || 0) - (a.newCount || 0) || (b.lastUpdate || 0) - (a.lastUpdate || 0),
      alpha: (a, b) => a.title.localeCompare(b.title, 'fr'),
      added: (a, b) => b.addedAt - a.addedAt,
    };
    // Un manga suivi sur plusieurs sources : une seule carte, celle lue en dernier.
    items.sort(sorters.recent);
    items = MR.groups.cluster(items).map((c) => (c.length > 1 ? Object.assign({}, c[0], { newCount: Math.max(...c.map((x) => x.newCount || 0)) }) : c[0]));
    items.sort(sorters[libSort] || sorters.recent);
    const cont = MR.groups.cluster(hist).map((c) => c[0]).slice(0, 12);
    view.innerHTML = `${browserBanner()}
      ${MR.sync.state().needsLogin ? `<div class="banner"><strong>Synchronisation en pause</strong><p>Google demande de confirmer ta connexion pour continuer.</p><button class="btn primary" id="btn-relogin">Reprendre</button></div>` : ''}
      ${MR.apkUpdate ? `<div class="banner"><strong>Mise à jour de l'app disponible (${esc(MR.apkUpdate.latest)})</strong><p>Installe-la pour profiter des dernières nouveautés.</p><button class="btn primary" id="btn-apk-upd">Mettre à jour</button></div>` : ''}
      ${cont.length ? `<section><h2 class="sec">Reprendre la lecture</h2><div class="hscroll">
        ${cont.map((h) => `<a class="resume" href="${MR.link.read(h.key, h.chapterId)}">
          <div class="cover"><img data-src="${esc(h.cover)}" data-key="${esc(h.key)}" alt=""></div>
          <div class="card-title">${esc(h.title)}</div><div class="card-sub">${esc(h.label || '')}</div></a>`).join('')}
      </div></section>` : ''}
      <section><h2 class="sec">Mes séries <span class="muted">${items.length}</span></h2>
      ${items.length ? `<div class="search lib-tools"><input id="lib-q" type="search" placeholder="Chercher dans mes séries…" value="${esc(libQuery)}" enterkeyhint="search" autocomplete="off"></div>
        <div class="chips" id="lib-filters"></div><div id="lib-grid"></div>`
        : `<div class="empty"><p>Ta bibliothèque est vide.</p><p class="muted">Va dans <b>Explorer</b>, ouvre une série et appuie sur <b>Suivre</b> pour être prévenu des nouveaux chapitres.</p><a class="btn primary" href="#/explorer">Explorer</a></div>`}
      </section>`;
    const inFilter = (m, k) => (k === 'new' ? m.newCount > 0 : !k || MR.shelfOf(m) === k);
    const paintGrid = () => {
      const q = plain(libQuery.trim());
      const found = items.filter((m) => plain(m.title).includes(q));
      const shown = found.filter((m) => inFilter(m, libFilter));
      $('#lib-filters').innerHTML = LIB_FILTERS.map(([k, l]) => `<button class="chip ${libFilter === k ? 'on' : ''}" data-f="${k}">${l} <b>${found.filter((m) => inFilter(m, k)).length}</b></button>`).join('');
      $('#lib-grid').innerHTML = shown.length
        ? `<div class="grid">${shown.map((m) => card(m, `${m.newCount ? `<b class="badge">${esc(m.newCount)}</b>` : ''}${m.lastRead ? `<span class="cover-sub">${esc(m.lastRead)}</span>` : ''}`)).join('')}</div>`
        : '<div class="empty"><p>Aucune série ici.</p></div>';
      $$('#lib-filters .chip').forEach((b) => (b.onclick = () => { libFilter = b.dataset.f; localStorage.setItem('libFilter', libFilter); paintGrid(); }));
      hydrate($('#lib-grid'));
    };
    if (items.length) {
      paintGrid();
      $('#lib-q').oninput = (e) => { libQuery = e.target.value; paintGrid(); };
      $('#lib-q').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };
    }
    hydrate();
    const relogin = $('#btn-relogin');
    if (relogin) relogin.onclick = () => MR.sync.signIn();
    const upd = $('#btn-apk-upd');
    if (upd) upd.onclick = () => showApkUpdate(MR.apkUpdate);
    $('#btn-check').onclick = async (e) => {
      e.currentTarget.classList.add('spin');
      await checkNewChapters({ manual: true });
      if (route().name === 'library') viewLibrary();
    };
    $('#btn-sort').onclick = () =>
      sheet('Trier par', [
        ['recent', 'Lu récemment'], ['updates', 'Nouveaux chapitres'], ['alpha', 'Titre (A→Z)'], ['added', "Date d'ajout"],
      ].map(([k, l]) => ({ label: l, active: libSort === k, onClick: () => { libSort = k; localStorage.setItem('libSort', k); viewLibrary(); } })));
  }

  async function viewUpdates() {
    const g = setTop('Nouveautés', `<button class="icon-btn" id="btn-check" aria-label="Vérifier">${ICON.refresh}</button>`);
    const ups = await MR.updates.all();
    if (g !== viewGen) return;
    if (!ups.length) {
      const lib = await MR.library.all();
      if (g !== viewGen) return;
      view.innerHTML = `${browserBanner()}<div class="empty"><p>Aucun nouveau chapitre pour l'instant.</p><p class="muted">${Object.keys(lib).length ? "L'app vérifie automatiquement les séries que tu suis." : 'Suis des séries pour recevoir les nouveaux chapitres ici.'}</p></div>`;
    } else {
      const groups = {};
      for (const u of ups) {
        const d = new Date(u.at);
        const today = new Date();
        const yest = new Date(Date.now() - 86400000);
        const k = d.toDateString() === today.toDateString() ? "Aujourd'hui" : d.toDateString() === yest.toDateString() ? 'Hier' : d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
        (groups[k] = groups[k] || []).push(u);
      }
      view.innerHTML = `<div class="row-actions"><button class="btn small" id="btn-clear">Vider la liste</button></div>` +
        Object.entries(groups).map(([day, list]) => `<h2 class="sec">${esc(day)}</h2><div class="list">
          ${list.map((u) => `<a class="item ${u.seen ? 'seen' : ''}" href="${MR.link.read(u.key, u.chapterId)}">
            <img class="thumb" data-src="${esc(u.cover)}" data-key="${esc(u.key)}" alt="">
            <div class="item-body"><div class="item-title">${esc(u.title)}</div>
            <div class="item-sub">${flag(u.lang)} ${esc(u.label)}${MR.sources[u.key.split(':')[0]] && u.key.split(':')[0] !== 'mangadex' ? ' · ' + esc(MR.sources[u.key.split(':')[0]].name) : ''}${u.group ? ' · ' + esc(u.group) : ''}</div></div>
            <span class="muted small">${new Date(u.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span></a>`).join('')}
          </div>`).join('');
      $('#btn-clear').onclick = async () => { await MR.updates.clear(); viewUpdates(); };
    }
    hydrate();
    $('#btn-check').onclick = async (e) => {
      e.currentTarget.classList.add('spin');
      await checkNewChapters({ manual: true });
      if (route().name === 'updates') viewUpdates();
    };
  }

  // Pseudo-source « Toutes » : nouveautés mélangées et recherche sur tous les sites.
  const ALL = {
    id: 'all',
    name: 'Toutes',
    hasTypes: false,
    kinds: [['latest', 'Nouveautés'], ['popular', 'Populaires']],
  };
  function interleave(lists) {
    const out = [];
    const max = Math.max(0, ...lists.map((l) => l.length));
    for (let i = 0; i < max; i++) for (const l of lists) if (l[i]) out.push(l[i]);
    return out;
  }

  // Carte d'un manga trouvé sur plusieurs sources : on ouvre celle qui a la langue préférée.
  function bestOf(cluster) {
    const langs = MR.settings.get().langs;
    const rank = (m) => Math.min(99, ...MR.groups.langsOf(m).map((l) => langs.indexOf(l)).filter((i) => i >= 0));
    return cluster.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  }

  const exploreState = { source: localStorage.getItem('exploreSource') || 'all', q: '', type: '', kind: 'latest', items: [], total: 0, scroll: 0 };
  async function viewExplore() {
    setTop('Explorer');
    const st = exploreState;
    if (st.source !== 'all' && !MR.sources[st.source]) st.source = 'all';
    const isAll = st.source === 'all';
    const so = isAll ? ALL : getSrc(st.source);
    if (!so.kinds.some(([k]) => k === st.kind)) st.kind = so.kinds[0][0];
    const srcIds = SOURCE_ORDER.filter((k) => MR.sources[k]);
    view.innerHTML = `${browserBanner()}
      <div class="chips" id="sources"><button class="chip ${isAll ? 'on' : ''}" data-k="all">Toutes</button>${srcIds.map((k) => `<button class="chip ${st.source === k ? 'on' : ''}" data-k="${k}">${esc(MR.sources[k].name)}${MR.sources[k].langs ? ' ' + MR.sources[k].langs.map(flag).join('') : ''}</button>`).join('')}</div>
      <div class="search"><input id="q" type="search" placeholder="${isAll ? 'Rechercher sur toutes les sources…' : 'Rechercher sur ' + esc(so.name) + '…'}" value="${esc(st.q)}" enterkeyhint="search" autocomplete="off"></div>
      ${so.hasTypes ? `<div class="chips" id="types">${[['', 'Tous'], ['manga', 'Manga'], ['manhwa', 'Manhwa'], ['manhua', 'Manhua']].map(([k, l]) => `<button class="chip ${st.type === k ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>` : ''}
      <div class="chips" id="kinds" ${st.q ? 'hidden' : ''}>${so.kinds.map(([k, l]) => `<button class="chip ${st.kind === k ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
      <div id="results"></div>`;
    const results = $('#results');
    let reqId = 0;

    async function loadAll() {
      const my = ++reqId;
      st.items = [];
      results.innerHTML = '<div class="spinner"></div>';
      const settled = await Promise.allSettled(srcIds.map((k) => {
        const s2 = MR.sources[k];
        if (st.q) return s2.search(st.q, { offset: 0 });
        const kind = s2.kinds.some(([x]) => x === st.kind) ? st.kind : s2.kinds[0][0];
        return s2.list(kind, { offset: 0 });
      }));
      if (my !== reqId) return;
      const lists = settled.map((r) => (r.status === 'fulfilled' ? r.value.items.slice(0, 30) : []));
      lists.flat().forEach(MR.cacheManga);
      const failed = srcIds.filter((k, i) => settled[i].status !== 'fulfilled').map((k) => MR.sources[k].name);
      await MR.groups.ready;
      if (my !== reqId) return;
      st.items = MR.groups.cluster(interleave(lists)).map((c) => {
        MR.groups.hint(c);
        return Object.assign({}, bestOf(c), { also: c.length - 1 });
      });
      st.failed = failed;
      if (!lists.flat().length && settled.every((r) => r.status !== 'fulfilled')) {
        results.innerHTML = '';
        results.appendChild(errorBox(settled[0].reason, () => loadAll()));
        return;
      }
      render();
    }

    async function load(reset) {
      if (isAll) return loadAll();
      const my = ++reqId;
      if (reset) {
        st.items = [];
        st.total = 0;
        results.innerHTML = '<div class="spinner"></div>';
      }
      try {
        const opts = { offset: st.items.length, type: st.type };
        const r = st.q ? await so.search(st.q, opts) : await so.list(st.kind, opts);
        if (my !== reqId) return;
        r.items.forEach(MR.cacheManga);
        st.items = st.items.concat(r.items);
        st.total = r.total;
        render();
      } catch (e) {
        if (my !== reqId) return;
        results.innerHTML = '';
        results.appendChild(errorBox(e, () => load(true)));
      }
    }
    const badge = (m) => (isAll ? `<span class="src-badge">${esc(getSrc(m.source).name)}${m.also ? ` +${m.also}` : ''}</span>` : '');
    function render() {
      const warn = isAll && st.failed && st.failed.length ? `<p class="muted small">Indisponible pour l'instant : ${esc(st.failed.join(', '))}</p>` : '';
      results.innerHTML = warn + (st.items.length
        ? `<div class="grid">${st.items.map((m) => card(m, badge(m))).join('')}</div>${!isAll && st.items.length < Math.min(st.total, 9900) ? '<button class="btn block" id="more">Charger plus</button>' : ''}`
        : '<div class="empty"><p>Aucun résultat.</p></div>');
      hydrate(results);
      const more = $('#more');
      if (more) more.onclick = () => { more.disabled = true; more.textContent = 'Chargement…'; load(false); };
    }

    let deb;
    $('#q').addEventListener('input', (e) => {
      clearTimeout(deb);
      deb = setTimeout(() => {
        st.q = e.target.value.trim();
        $('#kinds').hidden = !!st.q;
        load(true);
      }, 450);
    });
    $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
    $$('#types .chip').forEach((b) => (b.onclick = () => { st.type = b.dataset.k; $$('#types .chip').forEach((x) => x.classList.toggle('on', x === b)); load(true); }));
    $$('#sources .chip').forEach((b) => (b.onclick = () => {
      if (st.source === b.dataset.k) return;
      st.source = b.dataset.k;
      localStorage.setItem('exploreSource', st.source);
      st.items = [];
      st.type = '';
      viewExplore();
    }));
    $$('#kinds .chip').forEach((b) => (b.onclick = () => { st.kind = b.dataset.k; $$('#kinds .chip').forEach((x) => x.classList.toggle('on', x === b)); load(true); }));

    if (st.items.length) {
      render();
      requestAnimationFrame(() => (view.scrollTop = st.scroll));
    } else load(true);
  }

  async function viewHistory() {
    const g = setTop('Historique');
    const [all] = await Promise.all([MR.history.all(), MR.groups.ready]);
    if (g !== viewGen) return;
    const same = MR.groups.cluster(all);
    const hist = same.map((c) => c[0]);
    view.innerHTML = hist.length
      ? `<div class="list">${hist.map((h) => `<div class="item">
          <a class="item-link" href="${MR.link.read(h.key, h.chapterId)}">
            <img class="thumb" data-src="${esc(h.cover)}" data-key="${esc(h.key)}" alt="">
            <div class="item-body"><div class="item-title">${esc(h.title)}</div>
            <div class="item-sub">${esc(h.label || '')}${h.page != null && h.total ? ` · page ${esc(h.page + 1)}/${esc(h.total)}` : ''}</div>
            <div class="item-sub muted">${ago(h.at)}</div></div></a>
          <button class="icon-btn" data-del="${esc(h.key)}" aria-label="Supprimer">${ICON.trash}</button></div>`).join('')}</div>`
      : '<div class="empty"><p>Aucune lecture récente.</p></div>';
    hydrate();
    $$('[data-del]').forEach((b) => (b.onclick = async () => {
      for (const h of same.find((c) => c[0].key === b.dataset.del)) await MR.history.remove(h.key);
      viewHistory();
    }));
  }

  async function viewSettings() {
    const g = setTop('Réglages');
    const s = await MR.settings.load();
    const LANGS = ['fr', 'en', 'es', 'es-la', 'pt-br', 'it', 'de'];
    const sel = (name, opts, cur) =>
      `<select data-set="${name}">${opts.map(([v, l]) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const tog = (name, label, sub = '') =>
      `<label class="set-row"><span>${label}${sub ? `<small>${sub}</small>` : ''}</span><input type="checkbox" class="switch" data-set="${name}" ${s[name] ? 'checked' : ''}></label>`;
    const info = await MR.native.appInfo();
    if (g !== viewGen) return;
    view.innerHTML = `
      <h2 class="sec">Compte et synchronisation</h2>
      <div class="card-box" id="sync-box"></div>

      <h2 class="sec">Langues des chapitres</h2>
      <div class="card-box"><p class="muted small">Dans l'ordre de préférence : la première langue cochée est prioritaire.</p>
        <div class="chips wrap" id="langs">${LANGS.map((l) => `<button class="chip ${s.langs.includes(l) ? 'on' : ''}" data-l="${l}">${flag(l)} ${LANG_NAMES[l]}${s.langs.includes(l) ? ` <b>${s.langs.indexOf(l) + 1}</b>` : ''}</button>`).join('')}</div></div>

      <h2 class="sec">Sources</h2>
      <div class="card-box"><p class="muted small">Les langues ci-dessus concernent MangaDex. Si un site change d'adresse, corrige-la ici.</p>
        ${[['animesama', 'Anime-Sama', 'https://anime-sama.tv'], ['fmteam', 'FMTeam', 'https://fmteam.fr'], ['asura', 'Asura Scans', 'https://asurascans.com'], ...SOURCE_ORDER.filter((k) => MR.sources[k] && MR.sources[k].defaultBase).map((k) => [k, MR.sources[k].name, MR.sources[k].defaultBase])].map(([k, l, d]) =>
          `<label class="set-col"><span>${l}</span><input type="url" data-srcurl="${k}" value="${esc((s.sourceUrls || {})[k] || '')}" placeholder="${d}"></label>`).join('')}
      </div>

      <h2 class="sec">Lecteur (par défaut)</h2>
      <div class="card-box">
        <div class="set-row"><span>Mode de lecture<small>« Auto » : webtoon pour les manhwa/manhua, droite→gauche pour les mangas</small></span>${sel('defaultMode', [['auto', 'Auto'], ['webtoon', 'Webtoon (défilement)'], ['rtl', 'Page par page ←'], ['ltr', 'Page par page →'], ['vertical', 'Page par page ↓']], s.defaultMode)}</div>
        <div class="set-row"><span>Ajustement des pages</span>${sel('fit', [['screen', "Tenir dans l'écran"], ['width', 'Largeur'], ['height', 'Hauteur']], s.fit)}</div>
        <div class="set-row"><span>Fond</span>${sel('bg', [['black', 'Noir'], ['gray', 'Gris'], ['white', 'Blanc']], s.bg)}</div>
        ${tog('trim', 'Couper les marges blanches', 'En mode page par page')}
        ${tog('splitWide', 'Couper les doubles pages en deux', "En mode page par page, téléphone à la verticale")}
        ${MR.native.hasVolumeKeys() ? tog('volumeKeys', 'Tourner les pages avec le volume', 'Bas : avancer, haut : reculer') : ''}
        ${tog('tapZones', 'Zones de tapotement', 'Taper à gauche/droite pour changer de page')}
        ${tog('autoNext', 'Chapitre suivant automatique', 'Enchaîne à la fin du chapitre')}
        ${tog('keepAwake', "Garder l'écran allumé")}
        ${tog('showPageNum', 'Afficher le numéro de page')}
        ${tog('dataSaver', 'Économie de données', 'Images compressées, plus légères')}
      </div>

      <h2 class="sec">Traduction</h2>
      <div class="card-box">
        ${MR.native.canTranslate()
          ? tog('translate', 'Traduction automatique', "Traduit en français le texte des bulles des chapitres en anglais, directement sur le téléphone. Le premier usage télécharge environ 30 Mo.") +
            `<div class="set-row"><span>Modèle de traduction<small id="tr-status">À télécharger une fois (environ 30 Mo, de préférence en Wi-Fi)</small></span><button class="btn small" id="btn-tr-dl">Télécharger</button></div>`
          : `<p class="muted small">La traduction automatique est disponible dans l'application Android (version 1.0.6 ou plus récente).</p>`}
      </div>

      <h2 class="sec">Contenu</h2>
      <div class="card-box">
        ${tog('rating_suggestive', 'Contenu suggestif')}
        ${tog('rating_erotica', 'Contenu érotique (+18)')}
      </div>

      <h2 class="sec">Nouveaux chapitres</h2>
      <div class="card-box">
        ${tog('notifications', 'Notifications', MR.net.native ? "Vérifie en arrière-plan, même quand l'app est fermée" : "Vérifie à l'ouverture de l'app")}
        <button class="btn block" id="btn-check-now">Vérifier maintenant</button>
      </div>

      ${MR.contact.enabled ? '<h2 class="sec">Contacter le créateur</h2><div class="card-box" id="contact-box"></div>' : ''}

      <h2 class="sec">Application</h2>
      <div class="card-box">
        ${info ? `<div class="set-row"><span>Version installée</span><span class="muted">${esc(info.version)} (${esc(info.build)})</span></div>
          ${MR.native.hasUpdater() ? tog('autoUpdate', 'Mises à jour automatiques', "Télécharge seule la nouvelle version ; tu confirmes ensuite l'installation") : ''}
          <button class="btn block" id="btn-apk">Rechercher une mise à jour de l'app</button>`
          : `<a class="btn block primary" href="${MR.native.apkUrl}">Télécharger l'application Android (APK)</a>
          <label class="set-col"><span>Proxy (navigateur uniquement, avancé)<small>Ex. https://mon-proxy.exemple/?url={url}</small></span><input type="url" data-set="proxy" value="${esc(s.proxy)}" placeholder="Aucun"></label>`}
        <button class="btn block" id="btn-backup">Sauvegarder / restaurer mes données</button>
        ${MR.offline.supports('mangadex') ? '<a class="btn block" href="#/telechargements">Chapitres téléchargés</a>' : ''}
        <button class="btn block" id="btn-cache">Vider le cache des images</button>
        <button class="btn block" id="btn-old">Revenir à la version précédente</button>
        ${MR.reviews.enabled ? '<a class="btn block" href="#/moderation">Modération des avis</a>' : ''}
        <p class="muted small center">Contenus fournis par MangaDex. Le site se met à jour automatiquement depuis GitHub.</p>
      </div>`;

    paintSync();
    paintContact(info);
    $$('[data-set]').forEach((el) => {
      const name = el.dataset.set;
      if (name.startsWith('rating_')) {
        el.checked = s.contentRating.includes(name.slice(7));
        el.onchange = () => {
          const set = new Set(MR.settings.get().contentRating);
          el.checked ? set.add(name.slice(7)) : set.delete(name.slice(7));
          set.add('safe');
          MR.settings.set({ contentRating: [...set] });
          exploreState.items = [];
        };
        return;
      }
      el.onchange = async () => {
        const v = el.type === 'checkbox' ? el.checked : el.value;
        await MR.settings.set({ [name]: v });
        if (name === 'notifications' && v) MR.native.requestNotifications();
        if (name === 'notifications') MR.native.syncBackground();
      };
    });
    const trBtn = $('#btn-tr-dl');
    if (trBtn) trBtn.onclick = async () => {
      const st = $('#tr-status');
      trBtn.disabled = true;
      st.textContent = 'Téléchargement en cours… (jusqu’à quelques minutes)';
      try {
        await MR.native.prepareTranslation('en', 'fr');
        st.textContent = 'Prêt : la traduction marche maintenant sans connexion.';
        trBtn.textContent = 'OK';
      } catch (e) {
        st.textContent = (e && e.message) || 'Échec du téléchargement';
        trBtn.disabled = false;
        trBtn.textContent = 'Réessayer';
      }
    };
    $$('[data-srcurl]').forEach((el) => (el.onchange = async () => {
      const urls = Object.assign({}, MR.settings.get().sourceUrls || {});
      const v = el.value.trim().replace(/\/+$/, '');
      if (v) urls[el.dataset.srcurl] = v;
      else delete urls[el.dataset.srcurl];
      await MR.settings.set({ sourceUrls: urls });
      chapterCache.clear();
      exploreState.items = [];
      toast('Adresse enregistrée.');
    }));
    $$('#langs .chip').forEach((b) => (b.onclick = async () => {
      let langs = MR.settings.get().langs.slice();
      const l = b.dataset.l;
      langs = langs.includes(l) ? langs.filter((x) => x !== l) : langs.concat(l);
      if (!langs.length) return toast('Garde au moins une langue.');
      await MR.settings.set({ langs });
      chapterCache.clear();
      exploreState.items = [];
      MR.native.syncBackground();
      viewSettings();
    }));
    $('#btn-check-now').onclick = () => checkNewChapters({ manual: true });
    $('#btn-cache').onclick = async () => {
      await caches.delete('covers-v1').catch(() => {});
      toast('Cache vidé.');
    };
    $('#btn-backup').onclick = backupDialog;
    $('#btn-old').onclick = () => sheet("Revenir à la version d'avant ? Tes séries et ta lecture sont gardées.", [
      { label: 'Ouvrir la version précédente', onClick: () => window.MRVersion.goOld() },
      { label: 'Annuler', onClick: () => {} },
    ]);
    const apk = $('#btn-apk');
    if (apk) apk.onclick = async () => {
      apk.disabled = true;
      try {
        const u = await MR.native.checkApkUpdate();
        if (u && u.available) showApkUpdate(u);
        else toast("L'application est à jour.");
      } catch (e) { toast('Vérification impossible.'); }
      apk.disabled = false;
    };
  }

  // ---------- Contacter le créateur ----------
  const contactDraft = { topic: 'probleme', text: '', reply: '' }; // gardé si l'écran se redessine
  function paintContact(info) {
    const box = $('#contact-box');
    if (!box) return;
    box.innerHTML = `
      <div id="contact-inbox"></div>
      <div class="set-row"><span>Sujet</span><select id="contact-topic" aria-label="Sujet">${Object.entries(MR.contact.TOPICS).map(([k, l]) => `<option value="${k}" ${k === contactDraft.topic ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <label class="rv-field">Ton message<textarea id="contact-text" rows="5" maxlength="${MR.contact.LIMITS.text}">${esc(contactDraft.text)}</textarea></label>
      <label class="rv-field">E-mail pour recevoir une réponse<input type="email" id="contact-reply" maxlength="${MR.contact.LIMITS.reply}" autocomplete="email" placeholder="Facultatif" value="${esc(contactDraft.reply)}"></label>
      <p class="muted small">Ton message est privé : seul le créateur de l'app peut le lire. La version de l'app y est jointe. <a href="confidentialite.html#contact"><u>Confidentialité</u></a></p>
      <button class="btn block primary" id="btn-contact">Envoyer</button>`;
    $('#contact-topic').onchange = (e) => (contactDraft.topic = e.target.value);
    $('#contact-text').oninput = (e) => (contactDraft.text = e.target.value);
    $('#contact-reply').oninput = (e) => (contactDraft.reply = e.target.value);
    // Garde le clavier ouvert pendant l'appui : s'il se fermait, la page bougerait sous le doigt et l'appui serait perdu.
    $('#btn-contact').onmousedown = (e) => e.preventDefault();
    $('#btn-contact').onclick = async (e) => {
      const btn = e.currentTarget;
      const text = contactDraft.text.trim();
      const reply = contactDraft.reply.trim();
      if (!text) return toast("Écris d'abord ton message.");
      if (reply && !$('#contact-reply').checkValidity()) return toast("L'adresse e-mail n'est pas valide.");
      btn.disabled = true;
      try {
        await MR.contact.send({ topic: contactDraft.topic, text, reply, version: info ? `Android ${info.version} (${info.build})` : 'Site web' });
        contactDraft.text = '';
        toast('Message envoyé. Merci !');
        paintContact(info);
      } catch (err) { toast(reviewError(err), 4000); btn.disabled = false; }
    };
    // Sur l'appareil du créateur seulement : accès aux messages reçus.
    MR.contact.list().then((list) => {
      const el = $('#contact-inbox');
      if (el && list) el.innerHTML = `<a class="btn block" href="#/messages">Messages reçus (${list.length})</a>`;
    }).catch(() => {});
  }

  // Messages reçus, pour le créateur de l'app.
  async function viewMessages() {
    const g = setTop('Messages reçus', '', true);
    view.innerHTML = '<div class="spinner"></div>';
    let items;
    try { items = await MR.contact.list(); } catch (e) {
      if (g === viewGen) view.innerHTML = `<div class="empty"><p>${esc(reviewError(e))}</p></div>`;
      return;
    }
    if (g !== viewGen) return;
    if (!items) {
      view.innerHTML = '<div class="empty"><p>Réservé au créateur de l\'app.</p></div>';
      return;
    }
    view.innerHTML = items.length
      ? `<div class="list">${items.map((m, i) => `<div class="rv">
          <div class="rv-head"><b>${esc(MR.contact.TOPICS[m.topic] || m.topic)}</b><span class="muted small">${ago(Date.parse(m.at))}</span></div>
          <p class="rv-text">${esc(m.text)}</p>
          ${m.reply ? `<p class="small">Répondre à : <b class="rv-text">${esc(m.reply)}</b></p>` : ''}
          <span class="muted small">${esc(m.version)}</span>
          <div class="row-actions"><button class="btn small" data-msg="${i}">Supprimer</button><button class="btn small" data-msg="${i}" data-ban="1">Supprimer et bloquer</button></div></div>`).join('')}</div>`
      : '<div class="empty"><p>Aucun message.</p></div>';
    $$('[data-msg]').forEach((b) => (b.onclick = () => {
      const ban = !!b.dataset.ban;
      sheet(ban ? 'Supprimer ce message et bloquer son auteur ?' : 'Supprimer ce message ?', [
        { label: 'Supprimer', onClick: async () => {
          try {
            await MR.contact.remove(items[b.dataset.msg], ban);
            toast(ban ? 'Message supprimé, auteur bloqué.' : 'Message supprimé.');
            if (g === viewGen) viewMessages();
          } catch (e) { toast(reviewError(e)); }
        } },
        { label: 'Annuler', onClick: () => {} },
      ]);
    }));
  }

  // ---------- Compte Google et synchronisation ----------
  function paintSync() {
    const box = $('#sync-box');
    if (!box) return;
    const st = MR.sync.state();
    if (!st.connected) {
      box.innerHTML = `<p class="muted small">Connecte ton compte Google pour retrouver ton historique, tes séries suivies et ta page en cours sur tes autres appareils. Les données restent dans ton propre Google Drive, dans un espace réservé à l'app.</p>
        ${st.available
          ? `<button class="btn block primary" id="btn-gsign" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Connexion…' : 'Se connecter avec Google'}</button>`
          : `<p class="muted small">${MR.net.native ? "Mets d'abord l'application à jour (plus bas, « Rechercher une mise à jour de l'app »)." : "La connexion Google n'est pas encore activée sur le site. Utilise l'application Android."}</p>`}
        ${st.error ? `<p class="small sync-err">${esc(st.error)}</p>` : ''}`;
    } else {
      const when = st.busy ? 'Synchronisation en cours…' : st.lastSync ? 'Synchronisation automatique · ' + ago(st.lastSync) : 'Pas encore synchronisé';
      box.innerHTML = `<div class="set-row"><span>${esc(st.email || 'Compte Google connecté')}<small>${when}</small></span>
          <button class="btn small" id="btn-gout">Déconnecter</button></div>
        ${st.error ? `<p class="small sync-err">${esc(st.error)}</p>` : ''}
        ${st.needsLogin ? '<button class="btn block primary" id="btn-gsync">Reprendre la synchronisation</button>'
          : st.error ? `<button class="btn block" id="btn-gsync" ${st.busy ? 'disabled' : ''}>Réessayer</button>` : ''}`;
    }
    const on = (sel, fn) => { const b = $(sel); if (b) b.onclick = fn; };
    on('#btn-gsign', () => MR.sync.signIn());
    on('#btn-gsync', () => (MR.sync.state().needsLogin ? MR.sync.signIn() : MR.sync.now()));
    on('#btn-gout', () => sheet('Déconnecter ce compte ?', [
      { label: 'Déconnecter (les données restent sur cet appareil)', onClick: () => MR.sync.signOut() },
      { label: 'Annuler', onClick: () => {} },
    ]));
  }

  // Des données d'un autre appareil viennent d'arriver.
  async function onSynced(moved) {
    refreshDot();
    MR.native.syncBackground();
    const cur = MR.reader.current();
    if (MR.reader.isOpen()) {
      if (!cur || !moved.includes(cur.key)) return;
      const last = (await MR.progress.get(cur.key)).last;
      if (!last || (last.chapterId === cur.chapterId && last.page === cur.page)) return;
      const old = document.querySelector('.sheet-wrap');
      if (old && !old.dataset.resume) return;
      if (old) old.remove(); // l'autre appareil a encore avancé
      const same = last.chapterId === cur.chapterId;
      sheet('Tu as continué sur un autre appareil', [
        { label: `Reprendre : ${same ? '' : (last.label || 'autre chapitre') + ', '}page ${last.page + 1}`, active: true, onClick: () => {
          if (same) MR.reader.goTo(last.page);
          else location.replace(MR.link.read(cur.key, last.chapterId, '?p=' + last.page));
        } },
        { label: 'Rester ici', onClick: () => {} },
      ]);
      document.querySelector('.sheet-wrap').dataset.resume = '1';
      return;
    }
    if ((document.activeElement || {}).id === 'lib-q') return; // recherche en cours : l'écran ne doit pas se redessiner
    if (['library', 'history', 'manga'].includes(route().name) && !document.querySelector('.sheet-wrap')) render();
  }

  async function backupDialog() {
    const keys = await MR.kv.keys();
    const data = {};
    for (const k of keys) data[k] = await MR.kv.get(k);
    const json = JSON.stringify({ app: 'lecteur-manga', v: 1, data });
    modal(`<h3>Sauvegarde</h3>
      <p class="muted small">Copie ce texte et garde-le (notes, mail…), sans le partager : il permet de modifier tes avis. Pour restaurer, colle une sauvegarde puis appuie sur Restaurer.</p>
      <textarea id="bk" rows="8">${esc(json)}</textarea>
      <div class="row-actions"><button class="btn" id="bk-copy">Copier</button><button class="btn primary" id="bk-restore">Restaurer</button></div>`);
    $('#bk-copy').onclick = async () => {
      try { await navigator.clipboard.writeText($('#bk').value); toast('Copié !'); } catch (e) { $('#bk').select(); document.execCommand('copy'); toast('Copié !'); }
    };
    $('#bk-restore').onclick = async () => {
      try {
        const obj = JSON.parse($('#bk').value);
        if (!obj || obj.app !== 'lecteur-manga') throw new Error();
        for (const [k, v] of Object.entries(obj.data)) await MR.kv.set(k, v);
        toast('Données restaurées.');
        setTimeout(() => location.reload(), 600);
      } catch (e) { toast('Sauvegarde invalide.'); }
    };
  }

  // ---------- Fiche série ----------
  async function viewManga(srcId, id) {
    const key = MR.key(srcId, id);
    const g = setTop('', `<button class="icon-btn" id="btn-web" aria-label="Ouvrir sur le site">${ICON.web}</button>`, true);
    if (moving !== key) moving = null;
    const cached = mangaCache.get(key) || (await MR.library.get(key)) || (await knownSeries(srcId, id));
    if (g !== viewGen) return;
    view.innerHTML = '<div class="spinner"></div>';
    if (cached) renderHead(cached, null);
    let m;
    try {
      m = await getManga(srcId, id);
    } catch (e) {
      if (g !== viewGen) return;
      if (!cached) {
        view.innerHTML = '';
        view.appendChild(errorBox(e, () => viewManga(srcId, id)));
        return;
      }
      // Site indisponible : la fiche connue reste affichée, avec ses autres sources.
      m = Object.assign({ source: srcId, id, key }, cached);
    }
    if (g !== viewGen) return;
    // Met à jour la bibliothèque et efface le badge « nouveau ».
    if (await MR.library.has(key)) {
      await MR.library.update(key, { title: m.title, cover: m.cover, origLang: m.origLang });
    }
    for (const k of await MR.groups.followed(key)) await MR.library.update(k, { newCount: 0, seenAt: Date.now() });
    refreshDot();
    if (g !== viewGen) return;
    renderHead(m, true);
    const url = m.url || (getSrc(srcId).mangaUrl && getSrc(srcId).mangaUrl(id));
    $('#btn-web').onclick = () => url && MR.native.openExternal(url);
    await MR.groups.open(m);
    if (g !== viewGen) return;
    await paintSources(m);
    loadChapters(m).then(() => { if (g === viewGen) findSources(m); });
  }

  // Titre et couverture d'une série dont le site ne répond pas : historique, ou groupe de sources.
  async function knownSeries(srcId, id) {
    const key = MR.key(srcId, id);
    await MR.groups.ready;
    const h = (await MR.history.all()).find((x) => x.key === key) || MR.groups.members(key).find((x) => x.key === key);
    return h ? { source: srcId, id, key, title: h.title, cover: h.cover } : null;
  }
  const onFiche = (m) => { const r = route(); return r.name === 'manga' && r.src === m.source && r.id === m.id; };

  // ---------- Sources et langues d'un même manga ----------
  let moving = null; // source choisie à la main : le suivi la rejoint une fois ses chapitres chargés
  function switchTo(m, to) {
    moving = to.key;
    location.replace(MR.link.manga(to.source, to.id));
  }
  const canSearch = () => MR.net.native || !!MR.settings.get().proxy;
  async function findSources(m, force) {
    if (!canSearch()) return;
    const refresh = () => { if (onFiche(m)) paintSources(m); };
    const p = MR.groups.find(m, { force, onFound: refresh });
    refresh();
    await p.catch(() => {});
    const c = chapterCache.get(m.key);
    if (c) MR.groups.remember(m.key, c.list).catch(() => {});
    refresh();
  }
  async function paintSources(m) {
    const prefs = (await MR.kv.get('prefs:' + m.key)) || {};
    const box = $('#sources-box');
    if (!box || !onFiche(m)) return;
    const mine = MR.settings.get().langs;
    const all = MR.groups.members(m.key);
    const cur = all.find((x) => x.key === m.key);
    if (!cur) return;
    const rank = (l) => (mine.includes(l) ? mine.indexOf(l) : 99);
    const flags = (langs) => {
      const known = langs.filter((l) => mine.includes(l) || l === prefs.lang).sort((a, b) => rank(a) - rank(b));
      const rest = langs.length - known.length;
      return known.map(flag).join(' ') + (rest ? ` +${rest}` : '');
    };
    const langs = [...new Set(all.flatMap((x) => x.langs))].sort((a, b) => rank(a) - rank(b) || langName(a).localeCompare(langName(b), 'fr'));
    const lang = prefs.lang || (cur.langs.length === 1 ? cur.langs[0] : '');
    const busy = MR.groups.searching(m.key);
    box.innerHTML = `
      <button class="pick" id="pick-source"><small>Source${all.length > 1 ? ` · ${all.length} disponibles` : busy ? ' · recherche…' : ''}</small><span>${esc(getSrc(m.source).name)}</span></button>
      <button class="pick" id="pick-lang"><small>Langue${langs.length > 1 ? ` · ${langs.length} disponibles` : ''}</small><span>${lang ? `${flag(lang)} ${esc(langName(lang))}` : 'Toutes mes langues'}</span></button>`;
    offerSwitch(m);
    $('#pick-source').onclick = () => sheet('Lire sur', all.map((x) => ({
      label: `${getSrc(x.source).name}  ${flags(x.langs)}`,
      active: x.key === m.key,
      onClick: () => { if (x.key !== m.key) switchTo(m, x); },
    })).concat(
      canSearch() ? { label: busy ? 'Recherche en cours…' : 'Chercher sur les autres sources', onClick: () => { if (!busy) findSources(m, true).then(() => { if (onFiche(m)) toast(sourceCount(m)); }); } } : [],
      all.length > 1 ? { label: "Une source n'est pas le bon manga", onClick: () => sheet('Laquelle retirer ?', all.filter((x) => x.key !== m.key).map((x) => ({
        label: `${getSrc(x.source).name} : ${x.title}`,
        onClick: async () => { await MR.groups.split(x.key); toast('Source retirée.'); if (onFiche(m)) paintSources(m); },
      }))) } : [],
    ));
    $('#pick-lang').onclick = () => {
      if (!langs.length) return toast('Langues inconnues pour cette série.');
      const where = (l) => all.filter((x) => x.langs.includes(l));
      const several = cur.langs.length > 1;
      sheet('Langue des chapitres', (several ? [{ label: 'Toutes mes langues', active: !lang, onClick: () => pickLang(m, '') }] : []).concat(langs.map((l) => ({
        label: `${FLAGS[l] ? FLAGS[l] + ' ' : ''}${langName(l)}  ·  ${where(l).map((x) => getSrc(x.source).name).join(', ')}`,
        active: l === lang,
        onClick: () => pickLang(m, l, where(l)),
      }))));
    };
  }
  // Chapitres impossibles à charger alors que le manga existe ailleurs.
  function offerSwitch(m) {
    const err = $('#ch-error');
    if (!err || $('#ch-switch') || MR.groups.members(m.key).length < 2) return;
    err.insertAdjacentHTML('beforeend', ' <button class="btn primary" id="ch-switch">Changer de source</button>');
    $('#ch-switch').onclick = () => $('#pick-source').click();
  }
  const sourceCount = (m) => { const n = MR.groups.members(m.key).length; return n > 1 ? `Disponible sur ${n} sources.` : 'Aucune autre source trouvée.'; };
  // Garde la source affichée si elle a cette langue, sinon passe à la première qui l'a.
  async function pickLang(m, lang, where = []) {
    const to = !lang || where.some((x) => x.key === m.key) ? m : where[0];
    const prefs = (await MR.kv.get('prefs:' + to.key)) || {};
    await MR.kv.set('prefs:' + to.key, Object.assign(prefs, { lang }));
    chapterCache.delete(to.key);
    if (to !== m) return switchTo(m, to);
    if (!onFiche(m)) return;
    $('#chapters').innerHTML = '<div class="spinner"></div>';
    $('#btn-read').disabled = true;
    paintSources(m);
    loadChapters(m);
  }
  // Le manga reste suivi une seule fois : sur la source choisie, qui donne aussi les alertes.
  async function moveFollow(m, list) {
    const old = await MR.groups.followed(m.key);
    if (!old.length || (old.length === 1 && old[0] === m.key)) return;
    const lib = await MR.library.all();
    const last = old.map((k) => lib[k]).sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0))[0];
    const entry = { key: m.key, source: m.source, id: m.id, title: m.title, cover: m.cover, origLang: m.origLang, seenAt: Date.now() };
    for (const f of ['lastRead', 'lastReadAt', 'shelf', 'shelfAt']) if (last[f] !== undefined) entry[f] = last[f];
    await MR.kv.set('known:' + m.key, list.map((c) => c.id)); // seuls les chapitres à venir sont annoncés
    await MR.library.add(entry);
    for (const k of old) if (k !== m.key) await MR.library.remove(k);
    MR.native.syncBackground();
    toast(`Suivi et alertes : maintenant sur ${getSrc(m.source).name}.`);
  }

  function renderHead(m, full) {
    view.innerHTML = `
      <div class="hero"><div class="hero-bg"><img data-src="${esc(m.cover)}" data-s="${esc(m.source)}" alt=""></div>
        <div class="hero-in"><div class="cover big"><img data-src="${esc(m.coverLarge || m.cover)}" data-s="${esc(m.source)}" alt=""></div>
        <div class="hero-meta"><h2>${esc(m.title)}</h2>
          ${m.authors && m.authors.length ? `<p class="muted">${esc(m.authors.join(', '))}</p>` : ''}
          <p class="muted small">${[getSrc(m.source).name, m.status && STATUS[m.status], m.year, { ja: 'Manga', ko: 'Manhwa', zh: 'Manhua', 'zh-hk': 'Manhua' }[m.origLang]].filter(Boolean).map(esc).join(' · ')}</p>
        </div></div></div>
      <div class="actions">
        <button class="btn" id="btn-follow" disabled>…</button>
        <button class="btn primary" id="btn-read" disabled>Lire</button>
      </div>
      <div class="chips shelf" id="shelf" hidden></div>
      <div class="picks" id="sources-box"></div>
      ${MR.reviews.enabled ? `<a class="rv-link" href="#/avis/${enc(m.source)}/${enc(m.id)}"><span id="rv-sum">Avis</span><span class="muted">Voir les avis</span></a>` : ''}
      ${m.tags && m.tags.length ? `<div class="chips wrap tags">${m.tags.slice(0, 12).map((t) => `<span class="chip sm">${esc(t)}</span>`).join('')}</div>` : ''}
      ${m.description ? `<div class="desc clamp" id="desc">${esc(m.description).replace(/\n/g, '<br>')}</div>` : ''}
      <div id="chapters">${full ? '<div class="spinner"></div>' : ''}</div>`;
    hydrate();
    const d = $('#desc');
    if (d) d.onclick = () => d.classList.toggle('clamp');
    if (full) {
      setupFollow(m);
      if (MR.reviews.enabled) MR.reviews.summary(m.key).then((s) => {
        const el = $('#rv-sum');
        if (el && onFiche(m)) el.innerHTML = s.count ? rating(s) : 'Pas encore de note';
      }).catch(() => {});
    }
  }

  async function setupFollow(m) {
    const btn = $('#btn-follow');
    const paint = (on) => {
      btn.disabled = false;
      btn.classList.toggle('on', on);
      btn.innerHTML = on ? `${ICON.check} Suivi` : '+ Suivre';
      paintShelf();
    };
    const paintShelf = async () => {
      const [k0] = await MR.groups.followed(m.key);
      const e = k0 && (await MR.library.get(k0));
      const box = $('#shelf');
      if (!box || !onFiche(m)) return;
      box.hidden = !e;
      if (!e) return;
      box.innerHTML = MR.SHELVES.map(([k, l]) => `<button class="chip ${MR.shelfOf(e) === k ? 'on' : ''}" data-shelf="${k}">${l}</button>`).join('');
      $$('[data-shelf]', box).forEach((b) => (b.onclick = async () => {
        await MR.library.update(k0, { shelf: b.dataset.shelf, shelfAt: Date.now() });
        paintShelf();
      }));
    };
    paint((await MR.groups.followed(m.key)).length > 0);
    btn.onclick = async () => {
      const on = await MR.groups.followed(m.key);
      if (on.length) {
        for (const k of on) await MR.library.remove(k);
        paint(false);
        toast('Retiré de la bibliothèque');
      } else {
        await MR.library.add({ key: m.key, source: m.source, id: m.id, title: m.title, cover: m.cover, origLang: m.origLang });
        paint(true);
        toast('Ajouté ! Tu seras prévenu des nouveaux chapitres.');
        if (MR.settings.get().notifications) MR.native.requestNotifications();
      }
      MR.native.syncBackground();
      refreshDot();
    };
  }

  const chapterUi = { sortAsc: false, dedupe: true };
  async function loadChapters(m) {
    const box = $('#chapters');
    let all; // toutes les langues demandées
    try {
      all = await getChapters(m.source, m.id);
    } catch (e) {
      if (!box.isConnected) return;
      const err = errorBox(e, () => { box.innerHTML = '<div class="spinner"></div>'; loadChapters(m); });
      err.id = 'ch-error';
      box.innerHTML = '';
      box.appendChild(err);
      offerSwitch(m);
      return;
    }
    const [prog, other, prefs] = await Promise.all([MR.progress.get(m.key), MR.groups.elsewhere(m.key), MR.kv.get('prefs:' + m.key)]);
    if (!onFiche(m) || !box.isConnected) return;
    if (moving === m.key && all.length) {
      moving = null;
      moveFollow(m, all).catch((e) => console.error('suivi', e));
    }
    const lang = (prefs || {}).lang;
    const list = lang ? all.filter((c) => c.lang === lang) : all;
    // Lu ici, ou sur une autre source (même numéro de chapitre).
    const isRead = (c) => {
      const own = prog.chapters[c.id] || {};
      return !!own.read || (!own.readAt && c.n != null && other.read.has(c.n)); // readAt sans read : remis en « non lu » ici
    };
    const langs = MR.settings.get().langs;
    const readBtn = $('#btn-read');

    // Bouton Lire / Continuer
    const sortedAsc = (arr) => arr.slice().sort((a, b) => (a.n ?? 1e9) - (b.n ?? 1e9) || String(a.publishAt || '').localeCompare(String(b.publishAt || '')) || (a.index || 0) - (b.index || 0));
    const dd = sortedAsc(dedupe(list, langs));
    let target = null;
    let label = 'Lire';
    const from = other.last && other.last.at > ((prog.last || {}).at || 0) ? other.last : null;
    const resume = from && (dd.find((c) => c.n != null && (from.done ? c.n > from.n : c.n >= from.n)) || dd.filter((c) => c.n === from.n)[0]);
    if (resume) {
      target = resume;
      label = (from.done && resume.n === from.n ? 'Relire · ' : 'Continuer · ') + target.shortLabel;
    } else if (prog.last && list.find((c) => c.id === prog.last.chapterId)) {
      const lastCh = list.find((c) => c.id === prog.last.chapterId);
      const st = prog.chapters[lastCh.id] || {};
      if (st.read) {
        const next = MR.reader.neighbor(list, lastCh, 1, langs);
        target = next || lastCh;
        label = next ? 'Continuer · ' + next.shortLabel : 'Relire · ' + lastCh.shortLabel;
      } else {
        target = lastCh;
        label = 'Continuer · ' + lastCh.shortLabel;
      }
    } else if (dd.length) {
      target = dd[0];
      label = 'Commencer · ' + target.shortLabel;
    }
    if (target) {
      readBtn.disabled = false;
      readBtn.textContent = label;
      readBtn.onclick = () => { MR.native.enterFullscreen(); location.hash = MR.link.read(m.key, target.id); };
    } else readBtn.textContent = 'Aucun chapitre';

    let shown = 120;
    const canDl = MR.offline.supports(m.source);
    if (canDl) await MR.offline.ready;
    if (!onFiche(m) || !box.isConnected) return;
    const dlIcon = (id) => {
      const s = MR.offline.status(id);
      if (!s) return ['', ICON.download, 'Télécharger'];
      if (s.state === 'done') return ['done', ICON.download, 'Téléchargé'];
      if (s.state === 'error') return ['error', '!', s.error || 'Échec du téléchargement'];
      return ['', s.state === 'running' && s.total ? Math.round((s.done / s.total) * 100) + '%' : '…', 'Téléchargement en cours'];
    };
    const paintDl = (b) => {
      const [cls, html, label] = dlIcon(b.dataset.dl);
      b.className = 'icon-btn ch-dl ' + cls;
      b.innerHTML = html;
      b.setAttribute('aria-label', label);
    };
    MR.offline.onChange = (id) => $$('[data-dl]', box).forEach((b) => { if (!id || b.dataset.dl === id) paintDl(b); });
    const download = (wanted) => MR.offline.add(m, all, wanted).catch(() => toast('Téléchargement impossible.'));
    // Prochains chapitres non lus, dans l'ordre où le lecteur les enchaîne.
    const nextUnread = (n) => {
      const out = [];
      for (let c = target; c && out.length < n; c = MR.reader.neighbor(list, c, 1, langs)) {
        if (!isRead(c) && !MR.offline.status(c.id)) out.push(c);
      }
      return out;
    };
    const downloadSheet = () => {
      const max = nextUnread(25).length;
      if (!max) return toast('Aucun autre chapitre non lu à télécharger.');
      const n = [5, 10, 25].filter((x, i, a) => !i || max > a[i - 1]).map((x) => Math.min(x, max));
      sheet('Télécharger pour lire sans connexion', n.map((x) => ({
        label: x > 1 ? `Les ${x} prochains chapitres non lus` : 'Le prochain chapitre non lu',
        onClick: () => { download(nextUnread(x)); toast("Téléchargement lancé. Garde l'app ouverte."); },
      })).concat({ label: 'Voir mes téléchargements', onClick: () => (location.hash = '#/telechargements') }));
    };

    function render() {
      const arr = sortedAsc(chapterUi.dedupe ? dedupe(list, langs) : list);
      if (!chapterUi.sortAsc) arr.reverse();
      const readCount = arr.filter(isRead).length;
      box.innerHTML = `
        <div class="ch-head"><h2 class="sec">${arr.length} chapitre${arr.length > 1 ? 's' : ''} <span class="muted small">${readCount} lu${readCount > 1 ? 's' : ''}</span></h2>
          ${canDl && target ? `<button class="btn small" id="ch-dl-all">${ICON.download} Télécharger</button>` : ''}
          <button class="icon-btn" id="ch-sort" aria-label="Inverser l'ordre">${chapterUi.sortAsc ? '↑' : '↓'}</button></div>
        <div class="chips wrap">
          <button class="chip ${chapterUi.dedupe ? 'on' : ''}" id="ch-dd">1 version par chapitre</button>
        </div>
        ${arr.length ? '' : m.source === 'mangadex' ? `<div class="empty"><p>Aucun chapitre disponible ${lang ? 'dans cette langue' : `dans tes langues (${langs.map(flag).join(' ')})`}.</p><p class="muted small">Choisis une autre langue ou une autre source plus haut.</p></div>` : '<div class="empty"><p>Aucun chapitre trouvé.</p></div>'}
        <div class="list ch-list">${arr.slice(0, shown).map((c) => {
          const st = prog.chapters[c.id] || {};
          const read = isRead(c);
          const isNew = !read && !st.page && c.publishAt && Date.now() - Date.parse(c.publishAt) < 3 * 86400000;
          return `<div class="ch ${read ? 'read' : ''}">
            <a class="ch-link" href="${MR.link.read(m.key, c.id)}" data-fs>
              <div class="ch-title">${isNew ? '<b class="new">NEW</b> ' : ''}${esc(c.label)}</div>
              <div class="ch-sub">${flag(c.lang)} ${c.group ? esc(c.group) : ''}${c.publishAt ? (c.group ? ' · ' : '') + new Date(c.publishAt).toLocaleDateString('fr-FR') : ''}${!read && st.page ? ` · page ${esc(st.page + 1)}/${esc(st.total)}` : ''}</div>
            </a>
            ${canDl ? `<button class="icon-btn ch-dl" data-dl="${esc(c.id)}"></button>` : ''}
            <button class="icon-btn ch-mark" data-id="${esc(c.id)}" aria-label="Marquer comme lu">${ICON.check}</button></div>`;
        }).join('')}</div>
        ${arr.length > shown ? '<button class="btn block" id="ch-more">Afficher plus</button>' : ''}`;
      $$('[data-dl]', box).forEach((b) => {
        paintDl(b);
        b.onclick = () => {
          const c = list.find((x) => x.id === b.dataset.dl);
          const s = MR.offline.status(c.id);
          if (!s || s.state === 'error') return download([c]);
          sheet(c.label, [
            { label: s.state === 'done' ? 'Supprimer le téléchargement' : 'Annuler le téléchargement', onClick: () => MR.offline.remove([c.id]) },
            { label: 'Fermer', onClick: () => {} },
          ]);
        };
      });
      const dlAll = $('#ch-dl-all');
      if (dlAll) dlAll.onclick = downloadSheet;
      $('#ch-sort').onclick = () => { chapterUi.sortAsc = !chapterUi.sortAsc; render(); };
      const ddb = $('#ch-dd');
      if (ddb) ddb.onclick = () => { chapterUi.dedupe = !chapterUi.dedupe; render(); };
      const more = $('#ch-more');
      if (more) more.onclick = () => { shown += 300; render(); };
      $$('.ch-mark', box).forEach((b) => (b.onclick = () => {
        const c = list.find((x) => x.id === b.dataset.id);
        const read = isRead(c);
        sheet(c.label, [
          { label: read ? 'Marquer comme non lu' : 'Marquer comme lu', onClick: async () => { Object.assign(prog, await MR.progress.setRead(m.key, [c.id], !read)); render(); } },
          { label: 'Marquer ce chapitre et les précédents comme lus', onClick: async () => {
            const ids = list.filter((x) => c.n != null && x.n != null && x.n <= c.n).map((x) => x.id);
            Object.assign(prog, await MR.progress.setRead(m.key, ids, true));
            render();
          } },
        ]);
      }));
    }
    render();
  }

  // ---------- Chapitres téléchargés ----------
  const size = (b) => (b / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: b < 1e7 ? 1 : 0 }) + ' Mo';
  async function viewDownloads() {
    const g = setTop('Téléchargements', '', true);
    await MR.offline.ready;
    const all = MR.offline.list();
    const keys = [...new Set(all.map((c) => c.key))];
    const series = await Promise.all(keys.map((k) => MR.offline.series(k)));
    if (g !== viewGen) return;
    const total = all.reduce((a, c) => a + (c.bytes || 0), 0);
    view.innerHTML = all.length
      ? `<p class="muted small">${size(total)} sur ce téléphone. Les téléchargements avancent quand l'app est ouverte.</p>` + keys.map((k, i) => {
        const chs = all.filter((c) => c.key === k).sort((a, b) => (a.chapter.n ?? 1e9) - (b.chapter.n ?? 1e9));
        const m = (series[i] || {}).manga || { title: '' };
        const [src, id] = splitKey(k);
        return `<h2 class="sec"><a href="${MR.link.manga(src, id)}">${esc(m.title)}</a> <span class="muted small">${size(chs.reduce((a, c) => a + (c.bytes || 0), 0))}</span></h2>
          <div class="list">${chs.map((c) => {
            const s = MR.offline.status(c.id);
            const sub = s.state === 'done' ? `${esc(s.total)} pages · ${size(c.bytes || 0)}` : s.state === 'error' ? esc(s.error) : s.state === 'running' ? `page ${esc(s.done)}/${esc(s.total)}` : 'En attente';
            return `<div class="ch"><a class="ch-link" href="${MR.link.read(k, c.id)}" data-fs><div class="ch-title">${esc(c.chapter.label)}</div><div class="ch-sub">${c.chapter.group ? esc(c.chapter.group) + ' · ' : ''}<span data-dls="${esc(c.id)}">${sub}</span></div></a>
              <button class="icon-btn" data-rm="${esc(c.id)}" aria-label="Supprimer">${ICON.trash}</button></div>`;
          }).join('')}</div>
          <div class="row-actions">${chs.some((c) => c.state === 'error') ? '<button class="btn small" data-again>Réessayer</button>' : ''}<button class="btn small" data-rmall="${esc(k)}">Tout supprimer</button></div>`;
      }).join('')
      : '<div class="empty"><p>Aucun chapitre téléchargé.</p><p class="muted">Ouvre une série MangaDex et touche « Télécharger » pour la lire sans connexion.</p></div>';
    let state = JSON.stringify(all.map((c) => MR.offline.status(c.id).state));
    MR.offline.onChange = (id) => {
      if (g !== viewGen) return;
      const now = JSON.stringify(MR.offline.list().map((c) => MR.offline.status(c.id).state));
      if (now !== state) { state = now; if (!document.querySelector('.sheet-wrap')) return viewDownloads(); }
      const s = id && MR.offline.status(id);
      const el = s && s.state === 'running' && $$('[data-dls]').find((x) => x.dataset.dls === id);
      if (el) el.textContent = `page ${s.done}/${s.total}`;
    };
    $$('[data-rm]').forEach((b) => (b.onclick = () => MR.offline.remove([b.dataset.rm]).then(viewDownloads)));
    $$('[data-again]').forEach((b) => (b.onclick = () => { MR.offline.resume(); viewDownloads(); }));
    $$('[data-rmall]').forEach((b) => (b.onclick = () => sheet('Supprimer tous les chapitres téléchargés de cette série ?', [
      { label: 'Supprimer', onClick: () => MR.offline.remove(MR.offline.list().filter((c) => c.key === b.dataset.rmall).map((c) => c.id)).then(viewDownloads) },
      { label: 'Annuler', onClick: () => {} },
    ])));
  }

  // ---------- Avis publics ----------
  const rating = (s) => `<span class="rv-star">${ICON.star}</span> <b>${s.avg.toFixed(1).replace('.', ',')}</b> <span class="muted small">${s.count} note${s.count > 1 ? 's' : ''}</span>`;
  const stars = (n) => `<span class="rv-stars" role="img" aria-label="${n} sur 5">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? 'on' : ''}">${ICON.star}</i>`).join('')}</span>`;
  const reviewError = (e) => (e && e.message && e.constructor.name === 'ReviewError' ? e.message : (console.error('avis', e), 'Action impossible. Réessaie plus tard.'));

  async function viewReviews(srcId, id) {
    const key = MR.key(srcId, id);
    const g = setTop('Avis', '', true);
    view.innerHTML = '<div class="spinner"></div>';
    let title, sum, list, mine, myIds, reported;
    try {
      [title, sum, list, mine, myIds, reported] = await Promise.all([
        getManga(srcId, id).then((m) => m.title).catch(() => ''),
        MR.reviews.summary(key), MR.reviews.list(key), MR.reviews.mine(key), MR.reviews.myIds(), MR.reviews.reported(),
      ]);
    } catch (e) {
      if (g !== viewGen) return;
      view.innerHTML = `<div class="empty"><p>${esc(reviewError(e))}</p><button class="btn" id="rv-retry">Réessayer</button></div>`;
      $('#rv-retry').onclick = () => viewReviews(srcId, id);
      return;
    }
    if (g !== viewGen) return;
    const reload = () => { if (g === viewGen) viewReviews(srcId, id); };
    let more = list.length === MR.reviews.PAGE;

    function paint() {
      const shown = mine && !mine.withdrawn;
      const others = list.filter((r) => !r.withdrawn && !myIds.includes(r.uid) && !reported.includes(r.path) && r.reports < MR.reviews.HIDE_AT);
      view.innerHTML = `
        <h2 class="rv-title">${esc(title)}</h2>
        <p class="rv-sum">${sum.count ? rating(sum) : '<span class="muted">Pas encore de note</span>'}</p>
        ${shown
          ? `<div class="card-box rv-mine"><div class="rv-head"><b>Mon avis</b>${mine.score ? stars(mine.score) : ''}</div>
              ${mine.text ? `<p class="rv-text">${esc(mine.text)}</p>` : ''}
              ${mine.reports >= MR.reviews.HIDE_AT ? '<p class="muted small">Masqué après plusieurs signalements, en attente de vérification.</p>' : ''}
              <div class="row-actions"><button class="btn small" id="rv-del">Supprimer</button><button class="btn small" id="rv-edit">Modifier</button></div></div>`
          : '<button class="btn primary block" id="rv-edit">Donner mon avis</button>'}
        <div class="list">${others.map((r) => `<div class="rv">
            <div class="rv-head"><b>${esc(r.name)}</b>${r.score ? stars(r.score) : ''}
              <button class="icon-btn" data-report="${esc(r.uid)}" aria-label="Signaler l'avis de ${esc(r.name)}">${ICON.flag}</button></div>
            ${r.text ? `<p class="rv-text">${esc(r.text)}</p>` : ''}
            <span class="muted small">${ago(Date.parse(r.updatedAt))}</span></div>`).join('')}</div>
        ${!others.length && !more ? `<div class="empty"><p class="muted">${shown ? "Personne d'autre n'a donné son avis." : 'Sois le premier à donner ton avis.'}</p></div>` : ''}
        ${more ? '<button class="btn block" id="rv-more">Afficher plus</button>' : ''}`;
      $('#rv-edit').onclick = () => reviewDialog(key, mine, reload);
      if (shown) $('#rv-del').onclick = () => sheet('Supprimer mon avis ?', [
        { label: 'Supprimer', onClick: async () => { try { await MR.reviews.remove(mine); toast('Avis supprimé.'); reload(); } catch (e) { toast(reviewError(e)); } } },
        { label: 'Annuler', onClick: () => {} },
      ]);
      $$('[data-report]').forEach((b) => (b.onclick = () => {
        const r = list.find((x) => x.uid === b.dataset.report);
        const send = (reason) => async () => {
          try {
            await MR.reviews.report(key, title, r, reason);
            reported.push(r.path);
            toast('Merci, avis signalé.');
            if (g === viewGen) paint();
          } catch (e) { toast(reviewError(e)); }
        };
        sheet('Pourquoi signaler cet avis ?', Object.entries(REASONS).map(([k, label]) => ({ label, onClick: send(k) })));
      }));
      const btn = $('#rv-more');
      if (btn) btn.onclick = async () => {
        btn.disabled = true;
        try {
          const next = await MR.reviews.list(key, list[list.length - 1].updatedAt);
          if (g !== viewGen) return;
          list = list.concat(next);
          more = next.length === MR.reviews.PAGE;
          paint();
        } catch (e) { toast(reviewError(e)); btn.disabled = false; }
      };
    }
    paint();
  }
  const REASONS = { haine: 'Insulte ou haine', spam: 'Spam ou publicité', spoiler: 'Révèle l’histoire', illegal: 'Contenu illégal' };

  const reviewDrafts = new Map(); // avis en cours d'écriture, gardé si la fenêtre se ferme par erreur
  async function reviewDialog(key, mine, onDone) {
    const d = Object.assign({ name: await MR.reviews.name(), score: 0, text: '' }, mine && !mine.withdrawn && { name: mine.name, score: mine.score, text: mine.text }, reviewDrafts.get(key));
    modal(`<h3>Mon avis</h3>
      <div class="stars" role="group" aria-label="Ma note">${[1, 2, 3, 4, 5].map((n) => `<button data-score="${n}" aria-label="${n} sur 5">${ICON.star}</button>`).join('')}</div>
      <label class="rv-field">Pseudo<input type="text" id="rv-name" maxlength="${MR.reviews.LIMITS.name}" autocomplete="off" value="${esc(d.name)}"></label>
      <label class="rv-field">Commentaire<textarea id="rv-text" rows="5" maxlength="${MR.reviews.LIMITS.text}" placeholder="Facultatif">${esc(d.text)}</textarea></label>
      <p class="muted small">Ton pseudo, ta note et ton commentaire seront visibles par tous. Évite ton vrai nom.</p>
      <button class="btn primary block" id="rv-send">Publier</button>`, 'Annuler');
    const wrap = $('#rv-send').closest('.sheet-wrap');
    // Garde le clavier ouvert pendant l'appui sur un bouton : s'il se fermait, la fenêtre bougerait sous le doigt et l'appui serait perdu.
    wrap.onmousedown = (e) => { if (e.target.closest('button')) e.preventDefault(); };
    const keep = () => reviewDrafts.set(key, d);
    const paint = () => $$('[data-score]', wrap).forEach((b) => { b.classList.toggle('on', +b.dataset.score <= d.score); b.setAttribute('aria-pressed', +b.dataset.score === d.score); });
    paint();
    // Retoucher la note choisie la retire.
    $$('[data-score]', wrap).forEach((b) => (b.onclick = () => { const n = +b.dataset.score; d.score = n === d.score ? 0 : n; keep(); paint(); }));
    $('#rv-name').oninput = (e) => { d.name = e.target.value; keep(); };
    $('#rv-text').oninput = (e) => { d.text = e.target.value; keep(); };
    $('[data-close]', wrap).addEventListener('click', () => reviewDrafts.delete(key));
    $('#rv-send').onclick = async (e) => {
      const btn = e.currentTarget;
      const r = { name: d.name.trim(), score: d.score, text: d.text.trim() };
      const problem = MR.reviews.check(r);
      if (problem) return toast(problem);
      btn.disabled = true;
      try {
        await MR.reviews.publish(key, r, mine);
        reviewDrafts.delete(key);
        wrap.remove();
        toast('Avis publié.');
        onDone();
      } catch (err) { toast(reviewError(err)); btn.disabled = false; }
    };
  }

  // Avis signalés, pour le créateur de l'app.
  async function viewModeration() {
    const g = setTop('Avis signalés', '', true);
    view.innerHTML = '<div class="spinner"></div>';
    let items;
    try {
      const id = await MR.reviews.id();
      const admin = await MR.reviews.isAdmin();
      if (g !== viewGen) return;
      if (!admin) {
        view.innerHTML = `<div class="empty"><p>Réservé au créateur de l'app.</p><p class="muted small">Identifiant de cet appareil :<br><b id="rv-id">${esc(id)}</b></p><button class="btn" id="rv-copy">Copier</button></div>`;
        $('#rv-copy').onclick = async () => { try { await navigator.clipboard.writeText(id); toast('Copié !'); } catch (e) { toast('Copie impossible.'); } };
        return;
      }
      items = await MR.reviews.reports();
    } catch (e) {
      if (g === viewGen) view.innerHTML = `<div class="empty"><p>${esc(reviewError(e))}</p></div>`;
      return;
    }
    if (g !== viewGen) return;
    view.innerHTML = items.length
      ? `<div class="list">${items.map((r, i) => `<div class="rv">
          <div class="rv-head"><b>${esc(r.name)}</b>${r.score ? stars(r.score) : ''}</div>
          <span class="muted small">${esc(r.title)}</span>
          ${r.text ? `<p class="rv-text">${esc(r.text)}</p>` : ''}
          <p class="small sync-err">${r.reasons.length} signalement${r.reasons.length > 1 ? 's' : ''} : ${esc([...new Set(r.reasons)].map((x) => REASONS[x] || x).join(', '))}</p>
          <div class="row-actions"><button class="btn small" data-mod="keep" data-i="${i}">Garder</button><button class="btn small" data-mod="delete" data-i="${i}">Supprimer</button><button class="btn small" data-mod="ban" data-i="${i}">Supprimer et bloquer</button></div></div>`).join('')}</div>`
      : '<div class="empty"><p>Aucun avis signalé.</p></div>';
    $$('[data-mod]').forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      try {
        await MR.reviews.moderate(items[b.dataset.i], b.dataset.mod);
        toast({ keep: 'Avis gardé.', delete: 'Avis supprimé.', ban: 'Avis supprimé, auteur bloqué.' }[b.dataset.mod]);
        if (g === viewGen) viewModeration();
      } catch (e) { toast(reviewError(e)); b.disabled = false; }
    }));
  }

  // ---------- Feuilles / modales ----------
  function sheet(title, options) {
    const el = document.createElement('div');
    el.className = 'sheet-wrap';
    el.innerHTML = `<div class="sheet"><div class="sheet-title">${esc(title)}</div>${options.map((o, i) => `<button class="sheet-opt ${o.active ? 'on' : ''}" data-i="${i}">${esc(o.label)}</button>`).join('')}</div>`;
    const close = () => el.remove();
    el.onclick = (e) => { if (e.target === el) close(); };
    $$('.sheet-opt', el).forEach((b) => (b.onclick = () => { close(); options[b.dataset.i].onClick(); }));
    document.body.appendChild(el);
    MR.closeTop = close;
  }
  function modal(html, closeLabel = 'Fermer') {
    const el = document.createElement('div');
    el.className = 'sheet-wrap';
    el.innerHTML = `<div class="sheet modal">${html}<button class="btn block" data-close>${closeLabel}</button></div>`;
    el.onclick = (e) => { if (e.target === el || e.target.hasAttribute('data-close')) el.remove(); };
    document.body.appendChild(el);
  }
  MR.sheet = sheet;

  function showApkUpdate(u, ready) {
    if (MR.native.hasUpdater()) return showApkInstall(u, ready);
    modal(`<h3>Mise à jour disponible : ${esc(u.latest)}</h3>
      <p class="muted small">Tu as la version ${esc(u.current)}. Touche « Mettre à jour » : l'APK se télécharge, ouvre-le puis touche <b>Mettre à jour</b>. Tes séries et ta progression sont conservées.</p>
      <button class="btn primary block" id="apk-dl">Mettre à jour</button>`, 'Plus tard');
    $('#apk-dl').onclick = () => MR.native.openExternal(u.url);
  }
  MR.showApkUpdate = showApkUpdate;

  // Mise à jour : Android télécharge l'APK (notification « Lecteur Manga »), puis on le touche pour l'installer.
  function showApkInstall(u, state) {
    const ready = state === 'ready';
    const running = state === 'running';
    modal(`<h3>${ready ? 'Mise à jour prête' : 'Mise à jour disponible'} : ${esc(u.latest)}</h3>
      <p class="muted small" id="apk-msg">${ready
        ? 'Touche « Installer », puis « Lecteur-Manga-….apk » et confirme. Tes séries et ta progression sont conservées.'
        : running
          ? 'Téléchargement en cours (notification « Lecteur Manga »). Quand il est terminé, touche la notification pour installer.'
          : `Tu as la version ${esc(u.current)}. Touche « Télécharger » : la notification « Lecteur Manga » t'indiquera quand l'installer.`}</p>
      <button class="btn primary block" id="apk-go">${ready ? 'Installer' : running ? 'Voir les téléchargements' : 'Télécharger'}</button>`, 'Plus tard');
    const btn = $('#apk-go');
    const msg = $('#apk-msg');
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const st = await MR.native.updaterStatus(u.latestBuild);
        if (st.state === 'ready' || st.state === 'running') await MR.native.openDownloads();
        else {
          await MR.native.downloadUpdate(u.url, u.latestBuild);
          msg.textContent = 'Téléchargement lancé. Touche la notification « Lecteur Manga » quand il est terminé.';
          btn.textContent = 'Voir les téléchargements';
        }
      } catch (e) {
        msg.textContent = (e && e.message) || 'Mise à jour impossible.';
        btn.textContent = 'Réessayer';
      }
      btn.disabled = false;
    };
  }

  // ---------- Routeur ----------
  function route() {
    const h = location.hash.replace(/^#/, '') || '/';
    const [path, query] = h.split('?');
    const parts = path.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch (e) { return x; } });
    const params = new URLSearchParams(query || '');
    if (!parts.length) return { name: 'library' };
    switch (parts[0]) {
      case 'maj': return { name: 'updates' };
      case 'explorer': return { name: 'explore' };
      case 'historique': return { name: 'history' };
      case 'reglages': return { name: 'settings' };
      case 'manga': return { name: 'manga', src: parts[1], id: parts[2] };
      case 'telechargements': return { name: 'downloads' };
      case 'avis': return { name: MR.reviews.enabled ? 'reviews' : 'library', src: parts[1], id: parts[2] };
      case 'messages': return { name: MR.contact.enabled ? 'messages' : 'library' };
      case 'moderation': return { name: MR.reviews.enabled ? 'moderation' : 'library' };
      case 'lire': return { name: 'reader', src: parts[1], id: parts[2], chapterId: parts[3], page: params.get('p') };
      default: return { name: 'library' };
    }
  }
  MR.route = route;

  const scrollMemory = {};
  let lastKey = '';
  async function render() {
    const r = route();
    if (lastKey) scrollMemory[lastKey] = view.scrollTop;
    if (lastKey === '#/explorer') exploreState.scroll = view.scrollTop;
    document.querySelectorAll('.sheet-wrap').forEach((x) => x.remove());

    if (r.name === 'reader') {
      MR.reader.open(r);
      return;
    }
    if (MR.reader.isOpen()) {
      MR.reader.close();
      MR.native.syncBackground(); // le dernier chapitre lu a pu changer
      MR.sync.soon(1500);
    }
    const key = location.hash || '#/';
    lastKey = key;
    MR.offline.onChange = null;
    $$('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === r.name));
    document.body.dataset.view = r.name;
    view.scrollTop = 0;
    const fn = { library: viewLibrary, updates: viewUpdates, explore: viewExplore, history: viewHistory, settings: viewSettings, moderation: viewModeration, messages: viewMessages, downloads: viewDownloads }[r.name];
    if (fn) await fn();
    else if (r.name === 'manga') await viewManga(r.src, r.id);
    else if (r.name === 'reviews') await viewReviews(r.src, r.id);
    if (scrollMemory[key] && r.name !== 'explore') view.scrollTop = scrollMemory[key];
  }
  MR.rerender = render;

  // Plein écran au toucher d'un chapitre (le navigateur exige un geste).
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-fs]')) MR.native.enterFullscreen();
  });

  // Bouton retour Android
  MR.native.onBack(() => {
    const sh = document.querySelector('.sheet-wrap');
    if (sh) return sh.remove();
    if (MR.reader.isOpen() && MR.reader.handleBack()) return;
    const r = route();
    if (r.name === 'library') return MR.native.exitApp();
    if (history.length > 1) history.back();
    else location.hash = '#/';
  });

  // ---------- Démarrage ----------
  async function start() {
    await MR.settings.load();
    window.addEventListener('hashchange', render);
    await render();
    refreshDot();
    MR.onLibraryChange = () => refreshDot();
    MR.sync.start({ onStatus: paintSync, onSynced });

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || MR.net.native)) {
      navigator.serviceWorker.register('sw.js').catch(() => {}); // garde une copie de l'interface, pour s'ouvrir sans connexion
    }

    const canFetch = MR.net.native || MR.settings.get().proxy;
    if (canFetch) {
      setTimeout(() => checkNewChapters(), 1500);
      setInterval(() => { if (!document.hidden) checkNewChapters(); }, 30 * 60 * 1000);
      MR.native.onResume(() => {
        MR.kv.get('lastCheck').then((t) => { if (!t || Date.now() - t > 10 * 60 * 1000) checkNewChapters(); });
      });
      MR.native.syncBackground();
    }
    // Mise à jour de l'APK : vérifiée à chaque ouverture de l'app.
    if (MR.net.native) {
      MR.offline.resume();
      MR.native.onResume(() => MR.offline.resume());
      window.addEventListener('online', () => MR.offline.resume());
      checkApk();
      MR.native.onResume(() => checkApk());
    }
  }

  let apkChecking = false;
  let lastApkCheck = 0;
  let apkShownThisSession = '';
  async function checkApk() {
    if (apkChecking || Date.now() - lastApkCheck < 5 * 60 * 1000) return;
    apkChecking = true;
    lastApkCheck = Date.now();
    try {
      const u = await MR.native.checkApkUpdate();
      MR.apkUpdate = u && u.available ? u : null;
      if (MR.apkUpdate && apkShownThisSession !== u.latest) {
        let state = 'none';
        if (MR.native.hasUpdater()) {
          try {
            state = (await MR.native.updaterStatus(u.latestBuild)).state;
            // Mises à jour automatiques : Android télécharge la nouvelle version tout seul.
            if (state !== 'ready' && state !== 'running' && MR.settings.get().autoUpdate) state = (await MR.native.downloadUpdate(u.url, u.latestBuild)).state;
          } catch (e) { state = 'none'; }
        }
        if (!MR.reader.isOpen()) {
          apkShownThisSession = u.latest;
          showApkUpdate(u, state);
        }
      }
      if (route().name === 'library') viewLibrary();
    } catch (e) { /* hors ligne */ } finally {
      apkChecking = false;
    }
  }
  start();
})(self);
