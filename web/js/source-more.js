/* Sources anglaises supplémentaires : Ninko Comics (pages HTML) et MangaBuddy
   (le site redirige désormais vers MangaK : API JSON + pages Next.js).
   Logique reprise des extensions Mihon (keiyoushi/extensions-source).
   S'appuie sur les outils de source-wp.js (MR.wp). */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  const W = MR.wp;
  if (!W) return;
  const { txt, pathOf, makeChapter, makeSite, register, paged } = W;

  // ---------- Ninko Comics ----------
  // Tout le catalogue tient sur une page ; chaque chapitre charge ses images depuis un JSON.
  function ninko(cfg) {
    const site = makeSite(cfg);
    const posters = (d) => {
      const items = Array.from(d.querySelectorAll('a.rk-poster[href*="/comic/"]')).map((a) => {
        const id = pathOf(a.getAttribute('href'), site.base());
        const img = a.querySelector('img');
        const cover = img ? new URL(img.getAttribute('src') || img.getAttribute('data-src') || '', site.base() + '/').href : '';
        return site.card(id, txt(a.querySelector('span.line-clamp-2')) || (img && img.getAttribute('alt')) || '', cover);
      }).filter((m) => m.title);
      return [...new Map(items.map((m) => [m.id, m])).values()];
    };
    const cache = new Map();
    async function seriesDoc(id) {
      const c = cache.get(id);
      if (c && Date.now() - c.at < 60000) return c.d;
      const d = await site.doc(id);
      cache.set(id, { d, at: Date.now() });
      return d;
    }
    register(cfg, {
      kinds: [['latest', 'Mis à jour'], ['popular', 'Populaires'], ['new', 'Nouveaux']],
      async list(kind, opts = {}) {
        if (opts.offset) return paged([], opts.offset, false);
        const sort = kind === 'popular' ? 'popular' : kind === 'new' ? 'new' : 'latest';
        return paged(posters(await site.doc(`/comics/?sort=${sort}`)), 0, false);
      },
      async search(q, opts = {}) {
        if (opts.offset) return paged([], opts.offset, false);
        return paged(posters(await site.doc(`/search/?q=${encodeURIComponent(q.trim())}`)), 0, false);
      },
      async manga(id) {
        const d = await seriesDoc(id);
        let ld = {};
        for (const s of d.querySelectorAll('script[type="application/ld+json"]')) {
          if (!/ComicSeries/.test(s.textContent)) continue;
          try {
            const j = JSON.parse(s.textContent);
            ld = (Array.isArray(j) ? j : j['@graph'] || [j]).find((x) => x && /ComicSeries/.test(x['@type'])) || j;
          } catch (e) { /* JSON invalide */ }
          break;
        }
        const h1 = d.querySelector('h1');
        const m = site.card(id, ld.name || txt(h1), ld.image || '');
        const badges = h1 && h1.previousElementSibling ? Array.from(h1.previousElementSibling.children).map(txt) : [];
        m.status = badges.includes('Ongoing') ? 'ongoing' : badges.includes('Completed') ? 'completed' : null;
        m.description = txt(d.querySelector('[data-clamp]'));
        const sched = badges.find((b) => b.startsWith('New chapter'));
        if (sched) m.description = (sched + '\n\n' + m.description).trim();
        m.tags = Array.isArray(ld.genre) ? ld.genre : ld.genre ? [ld.genre] : [];
        if (ld.author && ld.author.name) m.authors = [ld.author.name];
        if (badges.some((b) => /^manga$/i.test(b))) m.origLang = 'ja';
        if (badges.some((b) => /^manhua$/i.test(b))) m.origLang = 'zh';
        return m;
      },
      async chapters(id) {
        const d = await seriesDoc(id);
        return Array.from(d.querySelectorAll('li[data-chapter-id] > a'))
          // Les chapitres en accès anticipé coûtent des pièces jusqu'à leur jour de sortie gratuite.
          .filter((a) => !a.hasAttribute('data-unlock'))
          .map((a) => {
            const label = txt(a.querySelector('span.min-w-0 > span')) || txt(a);
            const date = a.querySelector('[data-percent-label]');
            return makeChapter(pathOf(a.getAttribute('href'), site.base()), label, cfg.lang, cfg.name, W.parseDate(date && date.getAttribute('title')));
          });
      },
      async pages(chapterId) {
        const d = await site.doc(chapterId);
        const el = d.querySelector('[data-pages-url]');
        if (!el) throw new Error('Chapitre verrouillé ou pages introuvables');
        const url = new URL(el.getAttribute('data-pages-url'), site.abs(chapterId)).href;
        const r = await MR.net.text(url, { headers: { Referer: site.abs(chapterId), 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, */*' } });
        const urls = ((JSON.parse(r.text) || {}).pages || []).map((p) => new URL(p.url, site.base() + '/').href);
        if (!urls.length) throw new Error('Aucune page trouvée pour ce chapitre');
        return { urls, expires: Infinity };
      },
    }, site);
  }

  // ---------- MangaBuddy / MangaK ----------
  function mangak(cfg) {
    const site = makeSite(cfg);
    const api = () => 'https://api.' + new URL(site.base()).host;
    const apiGet = async (path) => {
      const r = await MR.net.text(api() + path, { headers: Object.assign(site.headers(), { Origin: site.base(), Accept: 'application/json, */*' }) });
      return JSON.parse(r.text);
    };
    const toCard = (x) => Object.assign(site.card('/' + x.slug, x.name, x.cover || ''), { apiId: x.id });
    // Le slug de l'id API est gardé en mémoire pour ne pas recharger la page de la série.
    const apiIds = new Map();
    async function searchApi(params, offset) {
      const pg = Math.floor((offset || 0) / 24) + 1;
      const j = await apiGet(`/titles/search?${params}${params ? '&' : ''}page=${pg}&limit=24`);
      const data = j.data || {};
      const items = (data.items || []).map(toCard);
      items.forEach((m) => apiIds.set(m.id, m.apiId));
      return paged(items, offset || 0, !!(data.pagination && data.pagination.has_next));
    }
    // Données Next.js de la page (props.pageProps).
    async function pageProps(path) {
      const r = await MR.net.text(site.abs(path), { headers: site.headers() });
      const d = MR.net.html(r.text, r.url || site.abs(path));
      const nd = d.querySelector('script#__NEXT_DATA__');
      if (nd) {
        try { return JSON.parse(nd.textContent).props.pageProps; } catch (e) { /* */ }
      }
      const o = W.findObject(r.text, 'pageProps');
      if (o) return o.pageProps;
      if (/cf-browser-verification|challenge-platform|Just a moment\.\.\./.test(r.text.slice(0, 4000))) {
        throw new Error(cfg.name + ' demande une vérification anti-robot : ouvre le site une fois dans le navigateur.');
      }
      throw new Error('Données de la page introuvables');
    }
    const titleCache = new Map();
    async function title(id) {
      const c = titleCache.get(id);
      if (c && Date.now() - c.at < 60000) return c.v;
      const v = (await pageProps(id)).initialManga;
      if (!v) throw new Error('Série introuvable');
      apiIds.set(id, v.id);
      titleCache.set(id, { v, at: Date.now() });
      return v;
    }
    const slugOf = (id) => id.replace(/[?#].*$/, '').split('/').filter(Boolean)[0];
    register(cfg, {
      hasTypes: false,
      kinds: [['latest', 'Mis à jour'], ['popular', 'Populaires'], ['newest', 'Nouveaux'], ['rating', 'Mieux notés']],
      list: (kind, opts = {}) => searchApi('sort=' + (kind === 'popular' ? 'views_today' : kind), opts.offset),
      search: (q, opts = {}) => searchApi('q=' + encodeURIComponent(q.trim().slice(0, 50)), opts.offset),
      async manga(id) {
        const t = await title(id);
        const m = site.card(id, t.name, t.cover || '');
        m.description = (t.summary || '').trim();
        const st = (t.status || '').toLowerCase();
        m.status = st === 'ongoing' ? 'ongoing' : st === 'completed' ? 'completed' : null;
        const names = (l) => (l || []).map((x) => x && x.name).filter(Boolean);
        m.tags = [...new Set([...names(t.demographics), ...names(t.formats), ...names(t.genres)])];
        m.authors = [...new Set([...names(t.authors), ...names(t.artists)])];
        const type = ((t.type && t.type.name) || '').toLowerCase();
        m.origLang = type === 'manga' ? 'ja' : type === 'manhua' ? 'zh' : 'ko';
        return m;
      },
      async chapters(id) {
        let apiId = apiIds.get(id);
        if (!apiId) apiId = (await title(id)).id;
        // La liste est mise en cache un jour par le CDN : paramètre « cv » pour avoir la dernière.
        const j = await apiGet(`/titles/${apiId}/chapters?cv=${Date.now()}`);
        const slug = slugOf(id);
        return ((j.data || {}).chapters || []).map((c) => makeChapter(`/${slug}/${c.slug}`, c.name, cfg.lang, cfg.name, c.updated_at || null));
      },
      async pages(chapterId) {
        const p = await pageProps(chapterId);
        const urls = (p.initialChapter && p.initialChapter.images) || [];
        if (!urls.length) throw new Error('Aucune page trouvée pour ce chapitre');
        return { urls, expires: Infinity };
      },
      // Images sur rx.qvzr?.org : réessayer avec ?v=1 puis sur le serveur de secours (comme le lecteur du site).
      imageFallbacks(url) {
        try {
          const u = new URL(url);
          if (!/^rx\.qvzr[a-z]\.org$/.test(u.host)) return [];
          const v1 = new URL(url); v1.searchParams.set('v', '1');
          const fb = new URL(url); fb.host = 'rx.rzyn.net';
          return [v1.href, fb.href];
        } catch (e) { return []; }
      },
    }, site);
  }

  ninko({ id: 'ninkocomics', name: 'Ninko Comics', base: 'https://ninkocomics.com', lang: 'en', origLang: 'ko' });
  mangak({ id: 'mangabuddy', name: 'MangaBuddy', base: 'https://mangak.io', lang: 'en', origLang: 'ko' });
})(self);
