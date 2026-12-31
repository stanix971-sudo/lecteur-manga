/* Lecteur plein écran : webtoon (défilement vertical), page par page (← → ↓), zoom, progression. */
(function (g) {
  'use strict';
  const MR = g.MR;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const root = document.getElementById('reader');
  const esc = (s) => MR.esc(s);

  let S = null; // état du chapitre ouvert
  let openToken = 0;

  const MODES = [
    ['webtoon', 'Webtoon', 'Défilement vertical continu'],
    ['rtl', 'Manga ←', 'Page par page, droite → gauche'],
    ['ltr', 'BD →', 'Page par page, gauche → droite'],
    ['vertical', 'Vertical ↓', 'Page par page, de haut en bas'],
  ];

  // ---------- Chapitre voisin ----------
  function neighbor(list, cur, dir, langs) {
    if (!cur || cur.n == null) return null;
    const cands = list.filter((c) => c.n != null && (dir > 0 ? c.n > cur.n : c.n < cur.n));
    if (!cands.length) return null;
    const target = dir > 0 ? Math.min(...cands.map((c) => c.n)) : Math.max(...cands.map((c) => c.n));
    const rank = (c) => {
      const li = langs.indexOf(c.lang);
      return (MR.offline.has(c.id) ? 0 : 1000) + (c.groupId && c.groupId === cur.groupId ? 0 : 100) + (c.lang === cur.lang ? 0 : 10) + (li < 0 ? 9 : li);
    };
    return cands.filter((c) => c.n === target).sort((a, b) => rank(a) - rank(b))[0];
  }

  // Langue choisie sur la fiche : la suite se lit dans cette langue.
  const inLang = (list, cur, lang) => (lang && cur.lang === lang ? list.filter((c) => c.lang === lang) : list);

  async function seriesPrefs(key) {
    return (await MR.kv.get('prefs:' + key)) || {};
  }

  function autoMode(manga) {
    const s = MR.settings.get();
    if (s.defaultMode !== 'auto') return s.defaultMode;
    return ['ko', 'zh', 'zh-hk'].includes(manga && manga.origLang) ? 'webtoon' : 'rtl';
  }

  // ---------- Ouverture ----------
  async function open(r) {
    const token = ++openToken;
    const srcId = r.src || 'mangadex';
    const source = MR.sources[srcId] || MR.sources.mangadex;
    const key = MR.key(srcId, r.id);

    if (S && S.chapter && S.chapter.id === r.chapterId && S.key === key) return; // déjà ouvert
    // Chapitre suivant de la même série : la liste est déjà là, inutile de la redemander au site.
    const known = S && S.key === key && S.chapters.some((c) => c.id === r.chapterId) ? S.chapters : null;
    teardown();
    root.hidden = false;
    document.body.classList.add('reading');
    MR.native.enterFullscreen();
    root.innerHTML = '<div class="rd"><div class="rd-loading"><div class="spinner"></div><p>Chargement du chapitre…</p><button class="btn rd-slow" id="rd-series">Voir la fiche</button></div></div>';
    const toSeries = () => location.replace(MR.link.manga(srcId, r.id));
    $('#rd-series').onclick = toSeries; // site trop lent : la fiche reste accessible

    let manga, chapters, pages;
    try {
      const saved = await MR.offline.chapter(r.chapterId);
      if (saved) [manga, chapters] = await savedSeries(srcId, r.id, known);
      if (!manga) [manga, chapters] = await Promise.all([MR.getManga(srcId, r.id), known || MR.getChapters(srcId, r.id).catch(() => [])]);
      if (token !== openToken) return;
      let chapter = chapters.find((c) => c.id === r.chapterId) || { id: r.chapterId, label: '', shortLabel: '', n: null };
      const s = MR.settings.get();
      // Dernier chapitre de la liste déjà connue : un nouveau a pu sortir depuis.
      if (known && !saved && !neighbor(chapters, chapter, 1, s.langs)) chapters = await MR.getChapters(srcId, r.id).catch(() => chapters);
      if (token !== openToken) return;
      const prefs = await seriesPrefs(key);
      chapters = inLang(chapters, chapter, prefs.lang);
      if (token !== openToken) return;
      const pre = saved ? null : takePreload(key, r.chapterId, s.dataSaver);
      const early = pre && (await pre.ready);
      pages = saved ? MR.offline.pages(saved) : early ? pre.pages : await source.pages(r.chapterId, s.dataSaver);
      if (token !== openToken) { if (pre) drop(pre); return; }
      await MR.sync.settle(2500); // position venue d'un autre appareil
      if (token !== openToken) return;
      const prog = await MR.progress.get(key);
      const cp = prog.chapters[chapter.id] || {};
      let start = 0;
      if (r.page === 'last') start = pages.urls.length - 1;
      else if (r.page != null && !isNaN(+r.page)) start = Math.min(+r.page, pages.urls.length - 1);
      else if (cp.page && !cp.read) start = Math.min(cp.page, pages.urls.length - 1);

      S = {
        key, source, srcId, manga, chapters, chapter, pages, lang: prefs.lang,
        imgs: early ? pre.imgs : new Array(pages.urls.length), objectUrls: early ? pre.objectUrls : [],
        page: start, half: 0, fromEnd: r.page === 'last', mode: prefs.mode || autoMode(manga),
        zoom: 1, ui: true, token, cleanup: [], pre: early ? pre : null,
      };
      S.next = neighbor(chapters, chapter, 1, s.langs);
      S.prev = neighbor(chapters, chapter, -1, s.langs);
      build();
      MR.native.keepAwake(s.keepAwake);
      MR.native.volumeKeys(s.volumeKeys);
      // Historique & bibliothèque
      MR.history.push({ key, title: manga.title, cover: manga.cover, chapterId: chapter.id, label: chapter.label, page: start, total: pages.urls.length });
      const [followed] = await MR.groups.followed(key); // la série peut être suivie sur une autre source
      if (followed) MR.library.update(followed, { lastRead: chapter.shortLabel, lastReadAt: Date.now() });
      saveProgress(true);
      preloadNext();
    } catch (e) {
      if (token !== openToken) return;
      console.error(e);
      root.innerHTML = `<div class="rd"><div class="rd-loading">
        <p>${!navigator.onLine ? "Pas de connexion internet, et ce chapitre n'est pas téléchargé." : e && e.cors ? "MangaDex bloque la lecture dans un navigateur. Utilise l'application Android." : 'Impossible de charger ce chapitre.'}</p>
        <button class="btn" id="rd-retry">Réessayer</button>
        <button class="btn primary" id="rd-series">Voir la fiche</button>
        <button class="btn" id="rd-ext">Ouvrir sur ${esc(source.name)}</button>
        <button class="btn" id="rd-quit">Retour</button></div></div>`;
      $('#rd-retry').onclick = () => { S = null; open(r); };
      $('#rd-ext').onclick = () => MR.native.openExternal(source.chapterUrl(r.chapterId, r.id));
      $('#rd-series').onclick = toSeries;
      $('#rd-quit').onclick = quit;
    }
  }

  function quit() {
    if (history.length > 1) history.back();
    else location.hash = '#/';
  }

  // Fiche de la série (couverture, note, chapitres). « Retour » depuis la fiche revient à la même page du chapitre.
  function openSeries() {
    if (!S) return;
    const page = Math.min(S.page, S.pages.urls.length - 1);
    history.replaceState(history.state, '', MR.link.read(S.key, S.chapter.id, '?p=' + page));
    location.hash = MR.link.manga(S.srcId, S.manga.id);
  }

  function teardown() {
    if (!S) return;
    S.cleanup.forEach((f) => { try { f(); } catch (e) { /* */ } });
    drop(S);
    clearTimeout(S.autoTimer);
    clearTimeout(S.saveTimer);
    S = null;
  }

  function close() {
    openToken++;
    if (S) saveProgress(true);
    teardown();
    if (preload) drop(preload);
    preload = null;
    root.hidden = true;
    root.innerHTML = '';
    document.body.classList.remove('reading');
    MR.native.exitFullscreen();
    MR.native.keepAwake(false);
    MR.native.volumeKeys(false);
  }

  // ---------- Images ----------
  // st : chapitre ouvert, ou chapitre suivant en cours de préchargement.
  function loadPage(i, priority, st = S) {
    if (!st || i < 0 || i >= st.pages.urls.length) return Promise.resolve(null);
    if (st.imgs[i]) return st.imgs[i];
    const attempt = async (retry) => {
      if (Date.now() > st.pages.expires) await refreshPages(st);
      const url = st.pages.urls[i];
      if (st.pages.offline) {
        const u = URL.createObjectURL(await MR.offline.page(st.chapter.id, i));
        keepUrl(st, u);
        return u;
      }
      try {
        const meta = st.pages.meta && st.pages.meta[i];
        const load = (u0) => MR.net.image(u0, {
          priority,
          headers: st.source.imageHeaders ? st.source.imageHeaders() : undefined,
          transform: st.source.transform ? st.source.transform(meta) : null,
          onReport: (info) => st.source.report && st.source.report(u0, true, info),
        });
        // Adresses de secours proposées par la source (autre serveur d'images).
        const alts = st.source.imageFallbacks ? st.source.imageFallbacks(url) : [];
        let u;
        try {
          u = await load(url);
        } catch (e0) {
          if (!alts.length) throw e0;
          for (let k = 0; k < alts.length && !u; k++) {
            try { u = await load(alts[k]); } catch (e1) { if (k === alts.length - 1) throw e1; }
          }
        }
        keepUrl(st, u);
        return u;
      } catch (e) {
        st.source.report && st.source.report(url, false, { ms: 0 });
        if (retry) {
          await refreshPages(st, true);
          return attempt(false);
        }
        throw e;
      }
    };
    const p = attempt(true);
    st.imgs[i] = p;
    p.catch(() => { if (st.imgs[i] === p) st.imgs[i] = null; });
    return p;
  }

  function keepUrl(st, u) {
    if (!u.startsWith('blob:')) return;
    if (st.dead) URL.revokeObjectURL(u); // chapitre fermé entre-temps
    else st.objectUrls.push(u);
  }
  // Libère les images d'un chapitre qu'on ne lit plus.
  function drop(st) {
    st.dead = true;
    if (st.pre) st.pre.dead = true;
    st.objectUrls.forEach((u) => URL.revokeObjectURL(u));
  }

  // ---------- Préchargement du chapitre suivant ----------
  const PRELOAD_AT = 3; // pages restantes
  const PRELOAD_PAGES = 4;
  let preload = null;
  function preloadNext() {
    if (!S || !S.next || S.page < S.pages.urls.length - PRELOAD_AT) return;
    const { key, next: chapter, source } = S;
    const saver = MR.settings.get().dataSaver;
    if (preload && preload.key === key && preload.chapter.id === chapter.id && preload.saver === saver) return;
    if (preload) drop(preload);
    preload = null;
    if (MR.offline.has(chapter.id)) return;
    const p = (preload = { key, chapter, source, saver, pages: null, imgs: [], objectUrls: [] });
    p.ready = source.pages(chapter.id, saver).then((pages) => {
      p.pages = pages;
      p.imgs = new Array(pages.urls.length);
      if (!p.dead) for (let i = 0; i < PRELOAD_PAGES; i++) loadPage(i, false, p).catch(() => {});
      return true;
    }).catch(() => {
      if (preload === p) preload = null; // nouvel essai à la page suivante
      return false;
    });
  }
  function takePreload(key, chapterId, saver) {
    const p = preload;
    preload = null;
    if (!p) return null;
    if (p.key === key && p.chapter.id === chapterId && p.saver === saver) return p;
    drop(p);
    return null;
  }

  // Chapitre téléchargé : la fiche et la liste enregistrées suffisent, sans attendre le réseau.
  async function savedSeries(srcId, id, known) {
    const s = await MR.offline.series(MR.key(srcId, id));
    if (!s) return [];
    if (navigator.onLine) MR.getChapters(srcId, id).then((list) => {
      if (!S || S.key !== MR.key(srcId, id) || !list.length) return;
      const langs = MR.settings.get().langs;
      list = S.chapters = inLang(list, S.chapter, S.lang);
      S.next = neighbor(list, S.chapter, 1, langs);
      S.prev = neighbor(list, S.chapter, -1, langs);
      $('#rd-next', root).disabled = !S.next;
      $('#rd-prev', root).disabled = !S.prev;
    }).catch(() => {});
    return [s.manga, known || s.chapters];
  }

  let refreshing = null;
  let refreshingFor = null;
  async function refreshPages(st, force) {
    if (st.pages.offline) return;
    if (!force && Date.now() < st.pages.expires) return;
    if (!refreshing || refreshingFor !== st) {
      refreshingFor = st;
      const mine = refreshing = st.source.pages(st.chapter.id, MR.settings.get().dataSaver).then((p) => {
        if (p.urls.length === st.pages.urls.length) st.pages = p;
      }).finally(() => { if (refreshing === mine) refreshing = null; });
    }
    return refreshing;
  }

  function setImg(img, i, priority) {
    img.dataset.i = i;
    img.dataset.loading = '1';
    img.classList.remove('err');
    return loadPage(i, priority).then((u) => {
      if (u && img.dataset.i == i) img.src = u;
    }).catch(() => {
      if (img.dataset.i == i) {
        img.classList.add('err');
        img.removeAttribute('src');
      }
    }).finally(() => { if (img.dataset.i == i) delete img.dataset.loading; });
  }

  // ---------- Actualiser : relance les images qui n'ont pas chargé ----------
  async function reloadMissing() {
    if (!S) return;
    const st = S;
    const btn = $('#rd-reload', root);
    if (btn) { btn.classList.add('spin'); btn.disabled = true; }
    let count = 0;
    try {
      await refreshPages(st, true).catch(() => {}); // adresses neuves (certains serveurs les font expirer)
      if (S !== st) return;
      if (st.mode === 'webtoon') {
        const jobs = [];
        $$('.wt-page', st.stage).forEach((el) => {
          const img = $('img', el);
          const i = +el.dataset.i;
          if (el.classList.contains('ok') || img.dataset.loading) return;
          const tried = img.dataset.i != null || img.classList.contains('err') || el.classList.contains('err');
          if (!tried && Math.abs(i - st.page) > 3) return; // pas encore demandée : chargée au défilement
          st.imgs[i] = null;
          el.classList.remove('err');
          img.removeAttribute('src');
          count++;
          jobs.push(setImg(img, i, Math.abs(i - st.page) <= 2));
        });
        await Promise.all(jobs);
      } else if (st.page < st.pages.urls.length) {
        for (let k = 1; k <= 4; k++) loadPage(st.page + k).catch(() => {}); // préchargement raté : relancé
        if (!st.pg.img.complete || !st.pg.img.naturalWidth || !$('.pg-err', st.stage).hidden) {
          count++;
          showPaged(st.page, true);
        }
      }
    } finally {
      if (btn && btn.isConnected) { btn.classList.remove('spin'); btn.disabled = false; }
    }
    if (S !== st) return;
    if (!count) MR.toast('Toutes les images visibles sont chargées.');
    else {
      const failed = st.mode === 'webtoon' ? $$('.wt-page.err, .wt-page img.err', st.stage).length : 0;
      MR.toast(failed ? `${failed} image${failed > 1 ? 's' : ''} toujours indisponible${failed > 1 ? 's' : ''}.` : `${count} image${count > 1 ? 's' : ''} rechargée${count > 1 ? 's' : ''}.`);
    }
  }

  // ---------- Construction de l'interface ----------
  function build() {
    const s = MR.settings.get();
    const n = S.pages.urls.length;
    root.innerHTML = `
      <div class="rd bg-${esc(s.bg)}" data-mode="${esc(S.mode)}">
        <div class="rd-stage"></div>
        <div class="rd-dim" style="opacity:${(100 - s.brightness) / 100 * 0.85}"></div>
        <div class="rd-pnum" ${s.showPageNum ? '' : 'hidden'}></div>
        <div class="rd-top">
          <button class="icon-btn" id="rd-back" aria-label="Retour"><svg viewBox="0 0 24 24"><path d="M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z"/></svg></button>
          <div class="rd-titles" id="rd-titles"><div class="rd-t1">${esc(S.manga.title)}</div><div class="rd-t2">${esc(S.chapter.label || '')}</div></div>
          <button class="icon-btn" id="rd-info" aria-label="Fiche du manga"><svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm-1-9h2v6h-2zm0-4h2v2h-2z"/></svg></button>
          <button class="icon-btn" id="rd-reload" aria-label="Recharger les images manquantes"><svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z"/></svg></button>
          <button class="icon-btn" id="rd-chs" aria-label="Liste des chapitres"><svg viewBox="0 0 24 24"><path d="M3 13h2v-2H3zm0 4h2v-2H3zm0-8h2V7H3zm4 4h14v-2H7zm0 4h14v-2H7zM7 7v2h14V7z"/></svg></button>
          <button class="icon-btn" id="rd-set" aria-label="Réglages de lecture"><svg viewBox="0 0 24 24"><path d="M3 17v2h6v-2zM3 5v2h10V5zm10 16v-2h8v-2h-8v-2h-2v6zM7 9v2H3v2h4v2h2V9zm14 4v-2H11v2zm-6-4h2V7h4V5h-4V3h-2z"/></svg></button>
        </div>
        <div class="rd-bottom">
          <div class="rd-slider-row">
            <button class="icon-btn" id="rd-prev" ${S.prev ? '' : 'disabled'} aria-label="Chapitre précédent"><svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg></button>
            <span class="rd-count" id="rd-cur">1</span>
            <input type="range" id="rd-range" min="1" max="${n}" value="${S.page + 1}" ${S.mode === 'rtl' ? 'dir="rtl"' : ''}>
            <span class="rd-count">${n}</span>
            <button class="icon-btn" id="rd-next" ${S.next ? '' : 'disabled'} aria-label="Chapitre suivant"><svg viewBox="0 0 24 24"><path d="M6 18l8.5-6L6 6zM16 6v12h2V6z"/></svg></button>
          </div>
          <div class="rd-modes">${MODES.map(([k, l]) => `<button class="chip ${S.mode === k ? 'on' : ''}" data-mode="${k}">${l}</button>`).join('')}</div>
        </div>
        <div class="rd-drawer-wrap"><aside class="rd-drawer" aria-label="Chapitres"></aside></div>
      </div>`;
    S.el = $('.rd', root);
    S.stage = $('.rd-stage', root);
    $('#rd-back').onclick = quit;
    $('#rd-info').onclick = openSeries;
    $('#rd-titles').onclick = openSeries;
    $('#rd-set').onclick = openSettings;
    $('#rd-reload').onclick = reloadMissing;
    $('#rd-chs').onclick = openDrawer;
    wireDrawer();
    $('#rd-prev').onclick = () => goChapter(-1);
    $('#rd-next').onclick = () => goChapter(1);
    const range = $('#rd-range');
    range.oninput = () => { $('#rd-cur').textContent = range.value; };
    range.onchange = () => goTo(+range.value - 1, true);
    $$('.rd-modes .chip', root).forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));

    const onKey = (e) => {
      if (e.key === 'ArrowRight') step(S.mode === 'rtl' ? -1 : 1);
      else if (e.key === 'ArrowLeft') step(S.mode === 'rtl' ? 1 : -1);
      else if (e.key === 'ArrowDown' || e.key === ' ') { if (S.mode !== 'webtoon') { e.preventDefault(); step(1); } }
      else if (e.key === 'ArrowUp') { if (S.mode !== 'webtoon') step(-1); }
      else if (e.key === 'Escape') quit();
    };
    document.addEventListener('keydown', onKey);
    S.cleanup.push(() => document.removeEventListener('keydown', onKey));

    if (S.mode === 'webtoon') buildWebtoon();
    else buildPaged();
    setUi(true);
    clearTimeout(S.uiTimer);
    S.uiTimer = setTimeout(() => S && setUi(false), 2500);
    S.cleanup.push(() => clearTimeout(S && S.uiTimer));
    updateIndicators();
  }

  function setUi(on) {
    if (!S) return;
    S.ui = on;
    S.el.classList.toggle('ui-on', on);
  }
  function toggleUi() { setUi(!S.ui); }

  function updateIndicators() {
    if (!S) return;
    const n = S.pages.urls.length;
    const p = Math.min(S.page, n - 1);
    const pn = $('.rd-pnum', root);
    if (pn) pn.textContent = S.page >= n ? 'Fin' : `${p + 1} / ${n}${S.split ? ` (${S.half + 1}/2)` : ''}`;
    const r = $('#rd-range');
    if (r && document.activeElement !== r) r.value = p + 1;
    const c = $('#rd-cur');
    if (c) c.textContent = p + 1;
  }

  function saveProgress(now) {
    if (!S) return;
    const st = S;
    clearTimeout(st.saveTimer);
    const run = () => {
      const n = st.pages.urls.length;
      const page = Math.min(st.page, n - 1);
      // Sans changement de page, ne rien réécrire : un autre appareil a pu avancer entre-temps.
      if (st.savedPage === page) return;
      st.savedPage = page;
      MR.progress.savePage(st.key, st.chapter, page, n);
      MR.history.push({ key: st.key, title: st.manga.title, cover: st.manga.cover, chapterId: st.chapter.id, label: st.chapter.label, page, total: n });
    };
    if (now) run();
    else st.saveTimer = setTimeout(run, 700);
  }

  function setPage(i) {
    if (!S || i === S.page) return;
    S.page = i;
    updateIndicators();
    saveProgress();
    preloadNext();
    // En défilement : relance la traduction des pages proches qui avaient été sautées.
    if (S.mode === 'webtoon' && translateActive()) {
      $$('.wt-page.ok .tr-layer[data-skipped]', S.stage).forEach((l) => {
        const k = +l.parentElement.dataset.i;
        if (Math.abs(k - i) <= 2) translateInto(k, l);
      });
    }
  }

  async function setMode(mode) {
    if (!S || S.mode === mode) return;
    const page = Math.min(S.page, S.pages.urls.length - 1);
    S.cleanup.forEach((f) => { try { f(); } catch (e) { /* */ } });
    S.cleanup = [];
    S.mode = mode;
    S.page = page;
    S.zoom = 1;
    S.split = false;
    S.half = 0;
    S.fromEnd = false;
    const prefs = await seriesPrefs(S.key);
    prefs.mode = mode;
    await MR.kv.set('prefs:' + S.key, prefs);
    build();
    MR.toast(MODES.find((m) => m[0] === mode)[2]);
  }

  function goChapter(dir) {
    if (!S) return;
    const c = dir > 0 ? S.next : S.prev;
    if (!c) {
      MR.toast(dir > 0 ? 'Pas de chapitre suivant disponible.' : 'Pas de chapitre précédent.');
      return;
    }
    location.replace(MR.link.read(S.key, c.id, dir < 0 ? '?p=last' : ''));
  }

  function step(d) {
    if (!S) return;
    if (S.mode === 'webtoon') {
      S.stage.scrollBy({ top: d * S.stage.clientHeight * 0.8, behavior: 'smooth' });
      return;
    }
    // Double page coupée en deux : l'autre moitié d'abord.
    if (S.split && S.page < S.pages.urls.length && S.half + d >= 0 && S.half + d <= 1) {
      S.half += d;
      S.zoom = 1;
      sizePaged();
      scrollStart();
      updateIndicators();
      setUi(false);
      return;
    }
    goTo(S.page + d, false, d < 0);
  }

  function goTo(i, fromSlider, fromEnd) {
    if (!S) return;
    const n = S.pages.urls.length;
    if (S.mode === 'webtoon') {
      const el = $$('.wt-page', S.stage)[Math.max(0, Math.min(i, n - 1))];
      if (el) S.stage.scrollTop = el.offsetTop;
      return;
    }
    if (i < 0) return goChapter(-1);
    if (i > n) return S.next ? goChapter(1) : MR.toast('Dernier chapitre disponible.');
    showPaged(i, false, fromEnd);
    if (!fromSlider) setUi(false);
  }

  function endCard() {
    const nx = S.next;
    return `<div class="rd-end">
      <p class="muted">Fin de</p><h3>${esc(S.chapter.label || 'ce chapitre')}</h3>
      ${nx ? `<p class="muted">Suivant : ${esc(nx.label)}</p><button class="btn primary" data-go-next>Chapitre suivant</button>
        ${MR.settings.get().autoNext && S.mode === 'webtoon' ? '<p class="muted small rd-auto"></p>' : ''}`
        : '<p class="muted">Tu es à jour ! Tu seras prévenu du prochain chapitre si tu suis la série.</p>'}
      <button class="btn" data-quit>Retour à la série</button></div>`;
  }
  function wireEnd(el) {
    const b = $('[data-go-next]', el);
    if (b) b.onclick = (e) => { e.stopPropagation(); goChapter(1); };
    const q = $('[data-quit]', el);
    if (q) q.onclick = (e) => { e.stopPropagation(); location.replace(MR.link.manga(S.srcId, S.manga.id)); };
  }

  // ---------- Gestes communs (tap, double-tap, pincement) ----------
  // container : élément qui défile ; content : élément redimensionné par le zoom.
  function gestures(container, opts) {
    let pinch = null;
    let tap = null;
    let lastTap = 0;
    let singleTimer = null;
    let swipe = null;

    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    function onStart(e) {
      if (e.touches.length === 2) {
        clearTimeout(singleTimer);
        tap = null;
        swipe = null;
        const r = container.getBoundingClientRect();
        const fx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left;
        const fy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
        pinch = { d: dist(e.touches), z: S.zoom, fx, fy, sx: container.scrollLeft, sy: container.scrollTop };
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        tap = { x: t.clientX, y: t.clientY, t: Date.now(), moved: false };
        swipe = { x: t.clientX, y: t.clientY, t: Date.now(), sl: container.scrollLeft, st: container.scrollTop };
      }
    }
    function onMove(e) {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        const z = Math.max(1, Math.min(4, pinch.z * dist(e.touches) / pinch.d));
        applyZoom(z, pinch.fx, pinch.fy, pinch);
      } else if (tap && e.touches.length === 1) {
        const t = e.touches[0];
        if (Math.abs(t.clientX - tap.x) > 10 || Math.abs(t.clientY - tap.y) > 10) tap.moved = true;
      }
    }
    function onEnd(e) {
      if (pinch) {
        if (e.touches.length < 2) pinch = null;
        return;
      }
      const ct = e.changedTouches[0];
      if (swipe && opts.onSwipe && S.zoom <= 1.01) {
        const dx = ct.clientX - swipe.x;
        const dy = ct.clientY - swipe.y;
        const dt = Date.now() - swipe.t;
        const scrolledX = Math.abs(container.scrollLeft - swipe.sl) > 2;
        const scrolledY = Math.abs(container.scrollTop - swipe.st) > 2;
        if (dt < 600 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && !scrolledX) { opts.onSwipe(dx < 0 ? 'left' : 'right'); swipe = null; tap = null; return; }
        if (dt < 600 && Math.abs(dy) > 70 && Math.abs(dy) > Math.abs(dx) * 1.5 && !scrolledY) { opts.onSwipe(dy < 0 ? 'up' : 'down'); swipe = null; tap = null; return; }
      }
      swipe = null;
      if (!tap || tap.moved || Date.now() - tap.t > 400) { tap = null; return; }
      const x = ct.clientX;
      const y = ct.clientY;
      tap = null;
      const now = Date.now();
      if (now - lastTap < 280) {
        clearTimeout(singleTimer);
        lastTap = 0;
        const r = container.getBoundingClientRect();
        const target = S.zoom > 1.05 ? 1 : 2.2;
        applyZoom(target, x - r.left, y - r.top, { z: S.zoom, fx: x - r.left, fy: y - r.top, sx: container.scrollLeft, sy: container.scrollTop });
        e.preventDefault();
        return;
      }
      lastTap = now;
      clearTimeout(singleTimer);
      singleTimer = setTimeout(() => opts.onTap(x, y), 260);
    }
    function applyZoom(z, fx, fy, base) {
      const old = base.z;
      S.zoom = z;
      opts.resize();
      const ratio = z / old;
      container.scrollLeft = (base.sx + fx) * ratio - fx;
      container.scrollTop = (base.sy + fy) * ratio - fy;
    }
    // Souris (ordinateur) : clic simple.
    function onClick(e) {
      if (e.pointerType === 'touch' || e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return;
      if (e.target.closest('button')) return;
      opts.onTap(e.clientX, e.clientY);
    }
    function onWheel(e) {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = container.getBoundingClientRect();
      const z = Math.max(1, Math.min(4, S.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
      applyZoom(z, e.clientX - r.left, e.clientY - r.top, { z: S.zoom, fx: e.clientX - r.left, fy: e.clientY - r.top, sx: container.scrollLeft, sy: container.scrollTop });
    }
    let touched = false;
    const ts = (e) => { touched = true; onStart(e); };
    container.addEventListener('touchstart', ts, { passive: true });
    container.addEventListener('touchmove', onMove, { passive: false });
    container.addEventListener('touchend', onEnd, { passive: false });
    const ck = (e) => { if (!touched) onClick(e); };
    container.addEventListener('click', ck);
    container.addEventListener('wheel', onWheel, { passive: false });
    S.cleanup.push(() => {
      clearTimeout(singleTimer);
      container.removeEventListener('touchstart', ts);
      container.removeEventListener('touchmove', onMove);
      container.removeEventListener('touchend', onEnd);
      container.removeEventListener('click', ck);
      container.removeEventListener('wheel', onWheel);
    });
  }

  // ---------- Mode webtoon ----------
  function buildWebtoon() {
    const s = MR.settings.get();
    const n = S.pages.urls.length;
    S.stage.className = 'rd-stage wt-stage';
    S.stage.innerHTML = `<div class="wt" style="--gap:${+s.pageGap}px">${Array.from({ length: n }, (_, i) =>
      `<div class="wt-page" data-i="${i}"><img alt="Page ${i + 1}"><span class="wt-ph">${i + 1}</span><div class="tr-layer"></div></div>`).join('')}
      <div class="wt-endwrap">${endCard()}</div></div>`;
    const wt = $('.wt', S.stage);
    wireEnd(wt);
    const pagesEl = $$('.wt-page', wt);
    wt.style.width = S.zoom * 100 + '%';

    pagesEl.forEach((el) => {
      const img = $('img', el);
      img.onload = () => {
        el.classList.add('ok');
        translateInto(+el.dataset.i, $('.tr-layer', el));
      };
      img.onerror = () => el.classList.add('err');
      el.addEventListener('click', (e) => {
        if (el.classList.contains('err') || $('img', el).classList.contains('err')) {
          e.stopPropagation();
          el.classList.remove('err');
          setImg(img, +el.dataset.i, true);
        }
      });
    });

    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const el = en.target;
        const img = $('img', el);
        if (!img.src && !img.dataset.loading) setImg(img, +el.dataset.i);
      }
    }, { root: S.stage, rootMargin: '200% 0px' });
    pagesEl.forEach((el) => io.observe(el));

    // Fin du chapitre : marquer lu + chapitre suivant automatique
    const endEl = $('.wt-endwrap', wt);
    let autoTimer = null;
    const endIo = new IntersectionObserver((entries) => {
      const en = entries[0];
      if (!S) return;
      if (en.isIntersecting && en.intersectionRatio > 0.6) {
        S.page = n - 1;
        updateIndicators();
        saveProgress(true);
        if (s.autoNext && S.next && !autoTimer) {
          const lbl = $('.rd-auto', endEl);
          let left = 3;
          const tick = () => {
            if (!S) return;
            if (lbl) lbl.textContent = `Chapitre suivant dans ${left} s…`;
            if (left-- <= 0) return goChapter(1);
            autoTimer = setTimeout(tick, 1000);
          };
          tick();
        }
      } else if (autoTimer) {
        clearTimeout(autoTimer);
        autoTimer = null;
        const lbl = $('.rd-auto', endEl);
        if (lbl) lbl.textContent = '';
      }
    }, { root: S.stage, threshold: [0, 0.6, 1] });
    endIo.observe(endEl);

    // Page courante selon la position de défilement
    let raf = 0;
    let lastY = S.stage.scrollTop;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!S) return;
        const y = S.stage.scrollTop;
        if (Math.abs(y - lastY) > 30 && S.ui) setUi(false);
        lastY = y;
        const mid = y + S.stage.clientHeight * 0.35;
        let cur = 0;
        for (let i = 0; i < pagesEl.length; i++) {
          if (pagesEl[i].offsetTop <= mid) cur = i;
          else break;
        }
        if (S.page < n) setPage(cur);
      });
    };
    S.stage.addEventListener('scroll', onScroll, { passive: true });

    gestures(S.stage, {
      resize: () => (wt.style.width = S.zoom * 100 + '%'),
      onTap: (x, y) => {
        const h = S.stage.clientHeight;
        if (S.ui || !MR.settings.get().tapZones) return toggleUi();
        if (y < h * 0.25) step(-1);
        else if (y > h * 0.75) step(1);
        else toggleUi();
      },
    });

    S.cleanup.push(() => {
      io.disconnect();
      endIo.disconnect();
      clearTimeout(autoTimer);
      S && S.stage && S.stage.removeEventListener('scroll', onScroll);
    });

    // Reprise à la page enregistrée
    const start = Math.min(S.page, n - 1);
    if (start > 0) {
      const target = pagesEl[start];
      const imgsBefore = pagesEl.slice(Math.max(0, start - 2), start + 1).map((el) => setImg($('img', el), +el.dataset.i, true));
      S.stage.scrollTop = target.offsetTop;
      Promise.all(imgsBefore).then(() => requestAnimationFrame(() => { if (S && S.stage) S.stage.scrollTop = target.offsetTop; }));
    }
  }

  // ---------- Mode page par page ----------
  function buildPaged() {
    S.stage.className = 'rd-stage pg-stage';
    S.stage.innerHTML = `<div class="pg-view"><div class="pg-wrap"><div class="pg-in"><img class="pg-img" alt=""><div class="tr-layer"></div></div></div><div class="pg-spin spinner"></div><div class="pg-err" hidden><p>Image indisponible</p><button class="btn">Réessayer</button></div><div class="pg-end" hidden></div></div>`;
    const view = $('.pg-view', S.stage);
    const img = $('.pg-img', S.stage);
    const wrap = $('.pg-wrap', S.stage);
    const layer = $('.tr-layer', S.stage);
    S.pg = { view, img, wrap, layer, inner: $('.pg-in', S.stage) };
    img.onload = () => {
      $('.pg-spin', S.stage).hidden = true;
      S.pg.box = null;
      layout(S.fromEnd);
      scrollStart();
      translateInto(+img.dataset.i, layer);
    };
    $('.pg-err button', S.stage).onclick = (e) => { e.stopPropagation(); showPaged(S.page, true); };
    const onResize = () => layout(S.half === 1);
    window.addEventListener('resize', onResize);
    S.cleanup.push(() => window.removeEventListener('resize', onResize));

    gestures(view, {
      resize: sizePaged,
      onSwipe: (dir) => {
        if (S.mode === 'vertical') {
          if (dir === 'up') step(1);
          else if (dir === 'down') step(-1);
          return;
        }
        if (dir === 'left') step(S.mode === 'rtl' ? -1 : 1);
        else if (dir === 'right') step(S.mode === 'rtl' ? 1 : -1);
      },
      onTap: (x, y) => {
        const w = view.clientWidth;
        const h = view.clientHeight;
        if (S.ui || !MR.settings.get().tapZones || S.zoom > 1.01) return toggleUi();
        if (S.mode === 'vertical') {
          if (y < h * 0.3) return step(-1);
          if (y > h * 0.7) return step(1);
        }
        if (x < w * 0.33) step(S.mode === 'rtl' ? 1 : -1);
        else if (x > w * 0.67) step(S.mode === 'rtl' ? -1 : 1);
        else toggleUi();
      },
    });
    showPaged(S.page, false, S.fromEnd);
  }

  // Marges unies autour du dessin : renvoie la zone utile, en fractions de l'image.
  function contentBox(img) {
    const full = { x: 0, y: 0, w: 1, h: 1 };
    let data;
    const cw = 200;
    const ch = Math.max(1, Math.min(600, Math.round((img.naturalHeight / img.naturalWidth) * cw)));
    try {
      const c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, cw, ch);
      data = ctx.getImageData(0, 0, cw, ch).data;
    } catch (e) {
      return full; // image illisible par la page (navigateur sans proxy)
    }
    const lum = (x, y) => { const i = (y * cw + x) * 4; return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; };
    // Seules les marges blanches sont coupées ; une ligne compte dès qu'un trait dépasse 0,5 % de sa longueur.
    const blank = (n, at) => { let ink = 0; for (let k = 0; k < n; k++) if (at(k) < 225) ink++; return ink <= n * 0.005; };
    const row = (y) => blank(cw, (x) => lum(x, y));
    const col = (x) => blank(ch, (y) => lum(x, y));
    let t = 0, b = ch, l = 0, r = cw;
    while (t < b && row(t)) t++;
    if (t === b) return full; // page blanche
    while (b > t && row(b - 1)) b--;
    while (l < r && col(l)) l++;
    while (r > l && col(r - 1)) r--;
    if (r - l < cw * 0.4 || b - t < ch * 0.4) return full; // petit dessin isolé : la mise en page est voulue
    l = Math.max(0, l - 3); r = Math.min(cw, r + 3); t = Math.max(0, t - 3); b = Math.min(ch, b + 3);
    return { x: l / cw, y: t / ch, w: (r - l) / cw, h: (b - t) / ch };
  }

  // Une double page se coupe en deux sur un écran vertical. last : arriver sur la seconde moitié.
  function layout(last) {
    if (!S || !S.pg || !S.pg.img.naturalWidth) return;
    const { view, img } = S.pg;
    S.split = !!MR.settings.get().splitWide && view.clientWidth < view.clientHeight && img.naturalWidth > img.naturalHeight * 1.2;
    S.half = S.split && last ? 1 : 0;
    sizePaged();
    updateIndicators();
  }

  // Partie visible de l'image : marges coupées et moitié affichée.
  function region() {
    const { img } = S.pg;
    const box = MR.settings.get().trim ? S.pg.box || (S.pg.box = contentBox(img)) : { x: 0, y: 0, w: 1, h: 1 };
    if (!S.split) return box;
    const rtl = S.mode === 'rtl' || (S.mode === 'vertical' && S.manga.origLang === 'ja');
    const right = rtl ? S.half === 0 : S.half === 1;
    const x0 = right ? 0.5 : box.x;
    const x1 = right ? box.x + box.w : 0.5;
    return x1 - x0 > 0.1 ? { x: x0, y: box.y, w: x1 - x0, h: box.h } : { x: right ? 0.5 : 0, y: box.y, w: 0.5, h: box.h };
  }

  function scrollStart() {
    const { view } = S.pg;
    view.scrollTop = 0;
    view.scrollLeft = S.mode === 'rtl' ? view.scrollWidth : 0;
  }

  function sizePaged() {
    if (!S || !S.pg) return;
    const { view, img, wrap, inner } = S.pg;
    if (!img.naturalWidth) return;
    const z = region();
    const nw = img.naturalWidth * z.w;
    const nh = img.naturalHeight * z.h;
    const W = view.clientWidth;
    const H = view.clientHeight;
    const fit = MR.settings.get().fit;
    const sc = fit === 'width' ? W / nw : fit === 'height' ? H / nh : Math.min(W / nw, H / nh);
    const k = sc * S.zoom;
    wrap.style.width = Math.round(nw * k) + 'px';
    wrap.style.height = Math.round(nh * k) + 'px';
    inner.style.width = img.naturalWidth * k + 'px';
    inner.style.height = img.naturalHeight * k + 'px';
    inner.style.left = -z.x * img.naturalWidth * k + 'px';
    inner.style.top = -z.y * img.naturalHeight * k + 'px';
  }

  function showPaged(i, force, fromEnd) {
    if (!S || !S.pg) return;
    S.split = false;
    S.half = 0;
    S.fromEnd = !!fromEnd;
    const n = S.pages.urls.length;
    const { img, wrap, layer } = S.pg;
    const endEl = $('.pg-end', S.stage);
    layer.innerHTML = '';
    S.zoom = 1;
    if (i >= n) {
      // Écran de fin
      S.page = n;
      wrap.hidden = true;
      $('.pg-spin', S.stage).hidden = true;
      $('.pg-err', S.stage).hidden = true;
      endEl.hidden = false;
      endEl.innerHTML = endCard();
      wireEnd(endEl);
      updateIndicators();
      return;
    }
    endEl.hidden = true;
    wrap.hidden = false;
    $('.pg-err', S.stage).hidden = true;
    const changed = S.page !== i;
    S.page = i;
    if (changed || force) saveProgress();
    preloadNext();
    updateIndicators();
    $('.pg-spin', S.stage).hidden = false;
    img.removeAttribute('src');
    img.dataset.i = i;
    wrap.style.width = wrap.style.height = '';
    if (force) S.imgs[i] = null;
    loadPage(i, true)
      .then((u) => {
        if (!S || S.page !== i) return;
        img.src = u;
      })
      .catch(() => {
        if (!S || S.page !== i) return;
        $('.pg-spin', S.stage).hidden = true;
        $('.pg-err', S.stage).hidden = false;
      });
    // Préchargement des pages suivantes
    for (let k = 1; k <= 4; k++) loadPage(i + k).catch(() => {});
    if (i === n - 1) saveProgress(true);
  }

  // ---------- Traduction automatique ----------
  const trCache = new Map(); // url de la page -> promesse des blocs traduits
  let trChain = Promise.resolve();
  let trReady = null;

  function translateActive() {
    return !!(S && MR.settings.get().translate && MR.native.canTranslate() && S.chapter.lang !== 'fr');
  }

  function blobToBase64(blob) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result).split(',')[1] || '');
      fr.onerror = () => rej(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  // Langue du texte : celle du chapitre quand la source la donne, sinon détection automatique.
  function sourceLang() {
    const l = String((S && S.chapter && S.chapter.lang) || '').toLowerCase().split('-')[0];
    return /^[a-z]{2}$/.test(l) ? l : 'auto';
  }
  const trReadyFor = {};
  function ensureModel() {
    const from = sourceLang();
    if (from === 'auto') return Promise.resolve();
    trReady = trReadyFor[from];
    if (!trReady) {
      const t = setTimeout(() => MR.toast('Préparation de la traduction (téléchargement d’environ 30 Mo la première fois)…', 6000), 800);
      trReady = trReadyFor[from] = MR.native.prepareTranslation(from, 'fr')
        .finally(() => clearTimeout(t))
        .catch((e) => {
          delete trReadyFor[from];
          throw e;
        });
    }
    return trReady;
  }

  // Réduit la page avant l'analyse (moins de mémoire, envoi plus rapide vers le téléphone).
  async function shrinkForOcr(blob) {
    try {
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, 1080 / bmp.width, 14000 / bmp.height, Math.sqrt(1.2e7 / (bmp.width * bmp.height)));
      if (scale >= 1 && blob.type === 'image/jpeg' && blob.size < 3e6) {
        bmp.close && bmp.close();
        return blob;
      }
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * scale));
      c.height = Math.max(1, Math.round(bmp.height * scale));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close && bmp.close();
      const out = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
      c.width = c.height = 0;
      return out || blob;
    } catch (e) {
      return blob;
    }
  }

  const SKIP = new Error('skip');

  function translationFor(i) {
    const url = S.pages.urls[i];
    if (trCache.has(url)) return trCache.get(url);
    const st = S;
    const job = trChain.then(async () => {
      // Page dépassée entre-temps : on la saute pour traduire d'abord celle qu'on regarde.
      if (S !== st || Math.abs(i - S.page) > (S.mode === 'webtoon' ? 3 : 1)) throw SKIP;
      await ensureModel();
      const objUrl = await loadPage(i);
      if (!objUrl) return { blocks: [] };
      const blob = await shrinkForOcr(await (await fetch(objUrl)).blob());
      return MR.native.translateImage(await blobToBase64(blob), sourceLang(), 'fr');
    });
    trChain = job.catch(() => {});
    trCache.set(url, job);
    job.catch((e) => {
      trCache.delete(url);
      if (e === SKIP) return;
      if (S === st && !st.trErrorShown) {
        st.trErrorShown = true;
        MR.toast('Traduction impossible : ' + ((e && e.message) || 'erreur'));
      }
    });
    return job;
  }

  async function translateInto(i, layer) {
    if (!layer) return;
    layer.innerHTML = '';
    if (!translateActive() || isNaN(i)) return;
    layer.classList.add('busy');
    let res;
    try {
      res = await translationFor(i);
    } catch (e) {
      layer.classList.remove('busy');
      if (e === SKIP) layer.dataset.skipped = '1';
      return;
    }
    layer.classList.remove('busy');
    delete layer.dataset.skipped;
    if (!translateActive() || !layer.isConnected) return;
    if (layer.closest('.pg-wrap') && +S.pg.img.dataset.i !== i) return;
    const sampler = colorSampler(layer.parentElement && layer.parentElement.querySelector('img'));
    layer.innerHTML = (res.blocks || []).map((b) => {
      const padX = 0.015;
      const padY = 0.008;
      const x = Math.max(0, b.x - padX);
      const y = Math.max(0, b.y - padY);
      const w = Math.min(1 - x, b.w + padX * 2);
      const h = Math.min(1 - y, b.h + padY * 2);
      const c = sampler(x, y, w, h);
      return `<div class="tr-box" style="left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%;background:${c.bg};color:${c.fg}"><span>${esc(b.translated)}</span></div>`;
    }).join('');
    requestAnimationFrame(() => fitBoxes(layer));
  }

  // Couleur du fond autour du texte (la bulle), pour que la traduction s'y fonde sans cadre.
  function colorSampler(img) {
    const fallback = { bg: '#fff', fg: '#111' };
    if (!img || !img.naturalWidth) return () => fallback;
    let data, cw, ch;
    try {
      cw = 240;
      ch = Math.max(1, Math.min(4000, Math.round((img.naturalHeight / img.naturalWidth) * cw)));
      const c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, cw, ch);
      data = ctx.getImageData(0, 0, cw, ch).data;
    } catch (e) {
      return () => fallback;
    }
    return (x, y, w, h) => {
      const px = [];
      const add = (fx, fy) => {
        const i = (Math.min(ch - 1, Math.max(0, Math.round(fy * ch))) * cw + Math.min(cw - 1, Math.max(0, Math.round(fx * cw)))) * 4;
        px.push([data[i], data[i + 1], data[i + 2]]);
      };
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        add(x + w * t, y); add(x + w * t, y + h); add(x, y + h * t); add(x + w, y + h * t);
      }
      const med = [0, 1, 2].map((j) => px.map((p) => p[j]).sort((a, b) => a - b)[px.length >> 1]);
      const lum = 0.299 * med[0] + 0.587 * med[1] + 0.114 * med[2];
      return { bg: `rgb(${med.join(',')})`, fg: lum > 140 ? '#111' : '#fff' };
    };
  }

  // Ajuste la taille du texte pour qu'il tienne dans chaque bulle (en % de la largeur de la page).
  function fitBoxes(layer) {
    const lw = layer.clientWidth;
    if (!lw) return;
    for (const box of layer.querySelectorAll('.tr-box')) {
      let lo = 4;
      let hi = Math.max(6, Math.min(48, box.clientHeight));
      for (let k = 0; k < 7; k++) {
        const mid = (lo + hi) / 2;
        box.style.fontSize = mid + 'px';
        if (box.scrollHeight <= box.clientHeight + 1 && box.scrollWidth <= box.clientWidth + 1) lo = mid;
        else hi = mid;
      }
      box.style.fontSize = (lo / lw) * 100 + 'cqw';
    }
  }

  function refreshTranslations() {
    if (!S) return;
    $$('.tr-layer', root).forEach((l) => (l.innerHTML = ''));
    if (!translateActive()) return;
    if (S.mode === 'webtoon') {
      $$('.wt-page.ok', S.stage).forEach((el) => {
        const i = +el.dataset.i;
        if (Math.abs(i - S.page) <= 4) translateInto(i, $('.tr-layer', el));
      });
    } else if (S.pg && S.pg.img.src) {
      translateInto(+S.pg.img.dataset.i, S.pg.layer);
    }
  }

  // ---------- Panneau des chapitres (glisse depuis la droite) ----------
  // Un seul chapitre par numéro : celui de la même équipe / langue que le chapitre ouvert.
  function drawerChapters() {
    const langs = MR.settings.get().langs || [];
    const cur = S.chapter;
    const rank = (c) => {
      const li = langs.indexOf(c.lang);
      return (MR.offline.has(c.id) ? 0 : 1000) + (c.groupId && c.groupId === cur.groupId ? 0 : 100) + (c.lang === cur.lang ? 0 : 10) + (li < 0 ? 9 : li);
    };
    const best = new Map();
    const rest = [];
    for (const c of S.chapters) {
      if (c.n == null) { rest.push(c); continue; }
      const b = best.get(c.n);
      if (c.id === cur.id || (!b || (b.id !== cur.id && rank(c) < rank(b)))) best.set(c.n, c);
    }
    const list = [...best.values()].sort((a, b) => b.n - a.n).concat(rest);
    if (!list.some((c) => c.id === cur.id)) list.unshift(cur);
    return list;
  }

  async function fillDrawer() {
    const st = S;
    const box = $('.rd-drawer', root);
    const prog = await MR.progress.get(st.key).catch(() => ({ chapters: {} }));
    if (S !== st) return;
    const list = drawerChapters();
    box.innerHTML = `<div class="rd-dr-head"><div><div class="rd-t1">Chapitres</div><div class="rd-t2">${list.length} chapitre${list.length > 1 ? 's' : ''}</div></div>
        <button class="icon-btn" id="rd-dr-close" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg></button></div>
      <div class="rd-dr-list">${list.map((c) => {
        const p = (prog.chapters && prog.chapters[c.id]) || {};
        const on = c.id === st.chapter.id;
        const sub = [c.lang ? String(c.lang).toUpperCase() : '', c.group || '', c.publishAt ? new Date(c.publishAt).toLocaleDateString('fr-FR') : '',
          !p.read && p.page && !on ? `page ${p.page + 1}/${p.total}` : '', MR.offline.has(c.id) ? 'téléchargé' : ''].filter(Boolean).join(' · ');
        return `<button class="rd-dr-ch ${on ? 'on' : ''} ${p.read && !on ? 'read' : ''}" data-id="${esc(c.id)}">
          <span class="rd-dr-t">${esc(c.label || c.shortLabel || 'Chapitre')}</span>${sub ? `<span class="rd-dr-s">${esc(sub)}</span>` : ''}
          ${p.read ? '<span class="rd-dr-ok">✓</span>' : ''}</button>`;
      }).join('')}</div>`;
    $('#rd-dr-close', box).onclick = closeDrawer;
    $$('.rd-dr-ch', box).forEach((b) => (b.onclick = () => {
      if (b.dataset.id === st.chapter.id) return closeDrawer();
      saveProgress(true);
      location.replace(MR.link.read(st.key, b.dataset.id));
    }));
    const curEl = $('.rd-dr-ch.on', box);
    if (curEl) curEl.scrollIntoView({ block: 'center' });
  }

  function openDrawer() {
    if (!S) return;
    const wrap = $('.rd-drawer-wrap', root);
    if (!wrap || wrap.classList.contains('open')) return;
    wrap.classList.add('open');
    setUi(false);
    fillDrawer();
  }
  function closeDrawer() {
    const wrap = $('.rd-drawer-wrap', root);
    if (!wrap || !wrap.classList.contains('open')) return false;
    wrap.classList.remove('open');
    return true;
  }

  function wireDrawer() {
    const wrap = $('.rd-drawer-wrap', root);
    const drawer = $('.rd-drawer', root);
    wrap.onclick = (e) => { if (e.target === wrap) closeDrawer(); };
    // Glisser vers la droite sur le panneau : le ferme.
    let d = null;
    drawer.addEventListener('touchstart', (e) => { const t = e.touches[0]; d = { x: t.clientX, y: t.clientY, t: Date.now() }; }, { passive: true });
    drawer.addEventListener('touchend', (e) => {
      if (!d) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - d.x;
      if (dx > 60 && Math.abs(dx) > Math.abs(t.clientY - d.y) * 1.5 && Date.now() - d.t < 600) closeDrawer();
      d = null;
    });
    // Glisser depuis le bord droit de l'écran vers la gauche : l'ouvre.
    let edge = null;
    const onStart = (e) => {
      edge = null;
      if (e.touches.length !== 1 || wrap.classList.contains('open') || (S && S.zoom > 1.01)) return;
      const t = e.touches[0];
      if (t.clientX > window.innerWidth - 28) edge = { x: t.clientX, y: t.clientY, t: Date.now() };
    };
    const onEnd = (e) => {
      if (!edge) return;
      const t = e.changedTouches[0];
      const dx = edge.x - t.clientX;
      const ok = dx > 50 && dx > Math.abs(t.clientY - edge.y) * 1.5 && Date.now() - edge.t < 800;
      edge = null;
      if (ok) { e.stopPropagation(); openDrawer(); } // empêche le changement de page
    };
    const el = S.el;
    el.addEventListener('touchstart', onStart, { capture: true, passive: true });
    el.addEventListener('touchend', onEnd, { capture: true });
    S.cleanup.push(() => {
      el.removeEventListener('touchstart', onStart, { capture: true });
      el.removeEventListener('touchend', onEnd, { capture: true });
    });
  }

  // ---------- Réglages du lecteur ----------
  function openSettings() {
    const s = MR.settings.get();
    const seg = (name, opts, cur) =>
      `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button class="${String(cur) === String(v) ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>`;
    const tog = (name, label) => `<label class="set-row"><span>${label}</span><input type="checkbox" class="switch" data-tog="${name}" ${s[name] ? 'checked' : ''}></label>`;
    const el = document.createElement('div');
    el.className = 'sheet-wrap rd-sheet';
    el.innerHTML = `<div class="sheet">
      <div class="sheet-title">Mode de lecture <small class="muted">(pour cette série)</small></div>
      ${seg('mode', MODES.map((m) => [m[0], m[1]]), S.mode)}
      ${S.mode !== 'webtoon' ? `<div class="sheet-title">Ajustement</div>${seg('fit', [['screen', 'Écran'], ['width', 'Largeur'], ['height', 'Hauteur']], s.fit)}` : `<div class="sheet-title">Espace entre les pages</div>${seg('pageGap', [[0, 'Aucun'], [8, 'Petit'], [24, 'Grand']], s.pageGap)}`}
      <div class="sheet-title">Fond</div>
      ${seg('bg', [['black', 'Noir'], ['gray', 'Gris'], ['white', 'Blanc']], s.bg)}
      <div class="sheet-title">Luminosité</div>
      <input type="range" min="20" max="100" value="${esc(s.brightness)}" id="rd-bright" class="block-range">
      ${S.mode !== 'webtoon' ? tog('trim', 'Couper les marges blanches') + tog('splitWide', 'Couper les doubles pages en deux') : ''}
      ${tog('tapZones', 'Zones de tapotement')}
      ${MR.native.hasVolumeKeys() ? tog('volumeKeys', 'Tourner les pages avec le volume') : ''}
      ${tog('autoNext', 'Chapitre suivant automatique')}
      ${tog('showPageNum', 'Numéro de page')}
      ${tog('keepAwake', "Garder l'écran allumé")}
      ${tog('dataSaver', 'Économie de données')}
      ${MR.native.canTranslate() ? tog('translate', 'Traduction automatique (anglais → français)') : ''}
      <button class="btn block" id="rd-ext">Ouvrir ce chapitre sur ${esc(S.source.name)}</button>
    </div>`;
    const close = () => el.remove();
    el.onclick = (e) => { if (e.target === el) close(); };
    root.appendChild(el);

    $$('[data-seg]', el).forEach((segEl) => {
      $$('button', segEl).forEach((b) => (b.onclick = async () => {
        const name = segEl.dataset.seg;
        const v = b.dataset.v;
        $$('button', segEl).forEach((x) => x.classList.toggle('on', x === b));
        if (name === 'mode') { close(); return setMode(v); }
        await MR.settings.set({ [name]: name === 'pageGap' ? +v : v });
        if (name === 'bg') S.el.className = S.el.className.replace(/bg-\w+/, 'bg-' + v);
        if (name === 'fit') sizePaged();
        if (name === 'pageGap') { const wt = $('.wt', S.stage); if (wt) wt.style.setProperty('--gap', v + 'px'); }
      }));
    });
    $('#rd-bright', el).oninput = (e) => {
      $('.rd-dim', root).style.opacity = ((100 - e.target.value) / 100) * 0.85;
    };
    $('#rd-bright', el).onchange = (e) => MR.settings.set({ brightness: +e.target.value });
    $$('[data-tog]', el).forEach((t) => (t.onchange = async () => {
      const name = t.dataset.tog;
      await MR.settings.set({ [name]: t.checked });
      if (name === 'showPageNum') $('.rd-pnum', root).hidden = !t.checked;
      if (name === 'trim') sizePaged();
      if (name === 'splitWide') layout();
      if (name === 'volumeKeys') MR.native.volumeKeys(t.checked);
      if (name === 'keepAwake') MR.native.keepAwake(t.checked);
      if (name === 'translate') {
        refreshTranslations();
        if (t.checked && S.chapter.lang === 'fr') MR.toast('Ce chapitre est déjà en français.');
      }
      if (name === 'dataSaver') {
        close();
        const r = MR.route();
        const page = S.page;
        S = (teardown(), null);
        open(Object.assign({}, r, { page }));
      }
    }));
    $('#rd-ext', el).onclick = () => MR.native.openExternal(S.source.chapterUrl(S.chapter.id, S.manga.id));
  }

  // Boutons de volume : bas = avancer, haut = reculer. Sans effet si un panneau est ouvert.
  MR.native.onVolume((dir) => {
    if (!S || !S.el || root.querySelector('.sheet-wrap, .rd-drawer-wrap.open') || document.querySelector('body > .sheet-wrap')) return;
    step(dir === 'down' ? 1 : -1);
  });

  function handleBack() {
    const sh = root.querySelector('.sheet-wrap');
    if (sh) { sh.remove(); return true; }
    return closeDrawer();
  }

  MR.reader = {
    open,
    close,
    isOpen: () => !root.hidden,
    // Lecture en cours, pour proposer la position venue d'un autre appareil.
    current: () => (S ? { key: S.key, chapterId: S.chapter.id, page: Math.min(S.page, S.pages.urls.length - 1) } : null),
    goTo,
    flush: () => saveProgress(true),
    handleBack,
    neighbor,
  };
})(self);
