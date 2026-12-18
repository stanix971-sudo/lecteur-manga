/* Sources supplémentaires : Ninko Comics (pages HTML), Mangas Kaï (ex-Mangas-Origines) et MangaBuddy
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
        // Le site est passé de « images » (liste d'adresses) à « pages » (objets { url, width, height }).
        const ch = p.initialChapter || {};
        const urls = (ch.pages || ch.images || []).map((x) => (typeof x === 'string' ? x : x && x.url)).filter(Boolean);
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

  // ---------- Mangas Kaï (ex-Mangas-Origines, site Nuxt) ----------
  // Tout le catalogue tient dans un JSON (/wp/oeuvres) ; fiches et chapitres sont dans
  // les données Nuxt de la page (__NUXT_DATA__). Les identifiants restent ceux de
  // Mangas-Origines (« slug » et « slug/chapitre-12 ») : la bibliothèque continue de marcher.
  function nuxtData(text) {
    const m = /<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(text);
    if (!m) return null;
    const a = JSON.parse(m[1]);
    const memo = new Map();
    const SPECIAL = /^(Reactive|ShallowReactive|Ref|ShallowRef|EmptyRef|EmptyShallowRef|NuxtError|Date|Set|Map|Object)$/;
    const h = (i) => {
      if (typeof i !== 'number' || i < 0) return undefined;
      if (memo.has(i)) return memo.get(i);
      const v = a[i];
      if (v === null || typeof v !== 'object') { memo.set(i, v); return v; }
      if (Array.isArray(v)) {
        if (typeof v[0] === 'string' && SPECIAL.test(v[0])) {
          const t = v[0];
          let r;
          if (t === 'Date') r = new Date(v[1]);
          else if (t === 'Set') r = v.slice(1).map(h);
          else if (t === 'Map') { r = {}; for (let k = 1; k < v.length; k += 2) r[h(v[k])] = h(v[k + 1]); }
          else if (/^Empty/.test(t)) r = undefined;
          else r = h(v[1]);
          memo.set(i, r);
          return r;
        }
        const r = [];
        memo.set(i, r);
        v.forEach((x) => r.push(h(x)));
        return r;
      }
      const r = {};
      memo.set(i, r);
      for (const k of Object.keys(v)) r[k] = h(v[k]);
      return r;
    };
    const root = h(1) || {};
    return root.data || {};
  }
  const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  function kai(cfg) {
    const site = makeSite(cfg);
    const PER = 30;
    const TYPES = ['manhwa', 'manhua', 'manga', 'webnovel'];
    const LANG = { manhwa: 'ko', manhua: 'zh', manga: 'ja' };
    let catCache = null;
    // Ligne du catalogue : [id, titre, slug, couverture, grande couverture, type, genres, abonnés, vues, note, ?, nb chapitres, mise à jour, autre titre, …]
    async function catalogue() {
      if (catCache && Date.now() - catCache.at < 10 * 60000) return catCache.rows;
      const r = await MR.net.text(site.abs('/wp/oeuvres'), { headers: Object.assign(site.headers(), { Accept: 'application/json, */*' }) });
      let j;
      try { j = JSON.parse(r.text); } catch (e) {
        if (/challenge-platform|Just a moment/.test(r.text.slice(0, 4000))) throw new Error(cfg.name + ' demande une vérification anti-robot : ouvre le site une fois dans le navigateur.');
        throw new Error('Catalogue illisible');
      }
      // Les romans (webnovels) n'ont pas d'images : on les écarte.
      const rows = (j.s || []).filter((x) => Array.isArray(x) && x[2] && TYPES[x[5]] !== 'webnovel');
      catCache = { rows, at: Date.now() };
      return rows;
    }
    const toCard = (x) => {
      const m = site.card(x[2], x[1], x[3] ? site.abs(x[3]) : '');
      if (x[4]) m.coverLarge = site.abs(x[4]);
      m.url = `${site.base()}/manga/${x[2]}/`;
      if (LANG[TYPES[x[5]]]) m.origLang = LANG[TYPES[x[5]]];
      return m;
    };
    const page = (rows, offset) => paged(rows.slice(offset || 0, (offset || 0) + PER).map(toCard), offset || 0, (offset || 0) + PER < rows.length);
    const cache = new Map();
    async function data(path, prefix) {
      const c = cache.get(path);
      if (c && Date.now() - c.at < 60000) return c.v;
      const r = await MR.net.text(site.abs(path), { headers: site.headers() });
      const d = nuxtData(r.text);
      if (!d) {
        if (/challenge-platform|Just a moment/.test(r.text.slice(0, 4000))) throw new Error(cfg.name + ' demande une vérification anti-robot : ouvre le site une fois dans le navigateur.');
        throw new Error('Données de la page introuvables');
      }
      const k = Object.keys(d).find((x) => x.startsWith(prefix));
      const v = k && d[k];
      if (!v) throw new Error(prefix === 'fiche-' ? 'Série introuvable' : 'Chapitre introuvable');
      cache.set(path, { v, at: Date.now() });
      return v;
    }
    const fiche = async (id) => (await data(`/manga/${id}/`, 'fiche-')).s || {};
    register(cfg, {
      kinds: [['latest', 'Mis à jour'], ['popular', 'Populaires'], ['follows', 'Les plus suivis']],
      async list(kind, opts = {}) {
        const col = kind === 'popular' ? 8 : kind === 'follows' ? 7 : 12;
        const rows = (await catalogue()).slice().sort((a, b) => (b[col] || 0) - (a[col] || 0));
        return page(rows, opts.offset);
      },
      async search(q, opts = {}) {
        const words = fold(q).split(/\s+/).filter(Boolean);
        const rows = (await catalogue()).filter((x) => {
          const t = fold(x[1] + ' ' + (x[13] || '') + ' ' + x[2].replace(/-/g, ' '));
          return words.every((w) => t.includes(w));
        });
        return page(rows, opts.offset);
      },
      mangaUrl: (id) => `${site.base()}/manga/${id}/`,
      chapterUrl: (chapterId) => `${site.base()}/manga/${chapterId}/`,
      async manga(id) {
        const f = await fiche(id);
        const m = site.card(id, f.t || id, f.couv ? site.abs(f.couv) : '');
        m.url = `${site.base()}/manga/${id}/`;
        m.description = String(f.synopsis || '').replace(/<[^>]+>/g, '').trim();
        m.tags = (f.genres || []).map((x) => x && x.nom).filter(Boolean);
        m.authors = [...new Set([...(f.auteurs || []), ...(f.artistes || [])])].filter((x) => typeof x === 'string');
        m.status = /going|cours/i.test(f.statut || '') ? 'ongoing' : /termin|complet|fini/i.test(f.statut || '') ? 'completed' : null;
        if (LANG[f.type]) m.origLang = LANG[f.type];
        return m;
      },
      async chapters(id) {
        const f = await fiche(id);
        return (f.chapitres || []).filter((c) => c && c.slug).map((c) => makeChapter(
          `${id}/${c.slug}`,
          (c.nom || c.slug) + (c.ext ? ' – ' + c.ext : ''),
          cfg.lang, cfg.name,
          c.date ? new Date(c.date * 1000).toISOString() : null));
      },
      async pages(chapterId) {
        const v = await data(`/manga/${chapterId}/`, 'chapitre-');
        // Les très longues images sont aussi proposées découpées en tranches (« t ») : plus légères à afficher.
        const urls = [];
        (v.pages || []).forEach((p) => {
          if (!p) return;
          if (Array.isArray(p.t) && p.t.length) p.t.forEach((x) => x && x.u && urls.push(site.abs(x.u)));
          else if (p.u || p.o) urls.push(site.abs(p.u || p.o));
        });
        if (!urls.length) throw new Error(v.texte ? 'Ce chapitre est un roman (texte sans images)' : 'Chapitre verrouillé ou pages introuvables');
        return { urls, expires: Infinity };
      },
    }, site);
  }

  ninko({ id: 'ninkocomics', name: 'Ninko Comics', base: 'https://ninkocomics.com', lang: 'en', origLang: 'ko' });
  kai({ id: 'mangasorigines', name: 'Mangas Kaï', base: 'https://mangaskai.com', oldBase: /mangas-origines\./i, lang: 'fr', origLang: 'ko' });
  mangak({ id: 'mangabuddy', name: 'MangaBuddy', base: 'https://mangak.io', lang: 'en', origLang: 'ko' });
})(self);
