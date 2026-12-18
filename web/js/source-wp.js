/* Sources des sites de teams construits sur WordPress (thèmes « MangaThemesia »,
   « Madara » et « Origines ») et Poseidon Scans (Next.js).
   Logique reprise des extensions Mihon (keiyoushi/extensions-source).
   L'identifiant d'une série ou d'un chapitre est le chemin de son adresse sur le site. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  MR.sources = MR.sources || {};

  // ---------- Outils communs ----------
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const pathOf = (href, base) => {
    try {
      const u = new URL(href, base + '/');
      return u.pathname + u.search;
    } catch (e) {
      return href;
    }
  };
  function imgSrc(el) {
    if (!el) return '';
    for (const a of ['data-lazy-src', 'data-src', 'data-lzl-src', 'data-cfsrc', 'data-manga-src', 'src']) {
      const v = (el.getAttribute(a) || '').trim();
      if (v && !v.startsWith('data:')) {
        try { return new URL(v, el.ownerDocument.baseURI).href; } catch (e) { return v; }
      }
    }
    const ss = el.getAttribute('srcset') || el.getAttribute('data-srcset');
    if (ss) {
      const last = ss.split(',').map((x) => x.trim().split(/\s+/)[0]).filter(Boolean).pop();
      if (last) try { return new URL(last, el.ownerDocument.baseURI).href; } catch (e) { return last; }
    }
    return '';
  }
  const statusOf = (s) => (/cours|ongoing|en ligne|publishing/i.test(s || '') ? 'ongoing' : /termin|complet|fini|ended/i.test(s || '') ? 'completed' : null);
  function numOf(label) {
    const m = /(?:chap(?:itre|ter)?\.?|ch\.?|épisode|episode|#)\s*(\d+(?:[.,]\d+)?)/i.exec(label || '') || /(\d+(?:[.,]\d+)?)/.exec(label || '');
    return m ? parseFloat(m[1].replace(',', '.')) : null;
  }
  const MONTHS = ['jan', 'f', 'mar', 'avr', 'mai', 'juin', 'juil', 'ao', 'sep', 'oct', 'nov', 'd'];
  function parseDate(s) {
    if (!s) return null;
    const t = Date.parse(s);
    if (!isNaN(t)) return new Date(t).toISOString();
    const m = /(\d{1,2})\s+([\p{L}.]+)\s*,?\s*(\d{4})?/u.exec(s);
    if (m) {
      const name = m[2].toLowerCase();
      let mi = -1;
      if (name.startsWith('juil')) mi = 6;
      else if (name.startsWith('juin')) mi = 5;
      else if (name.startsWith('mar')) mi = 2;
      else if (name.startsWith('mai')) mi = 4;
      else mi = MONTHS.findIndex((p) => name.startsWith(p));
      if (mi >= 0) return new Date(Date.UTC(+(m[3] || new Date().getFullYear()), mi, +m[1])).toISOString();
    }
    const rel = /(\d+)\s*(min|heure|hour|jour|day|semaine|week|mois|month|an|year)/i.exec(s);
    if (rel) {
      const k = rel[2].toLowerCase();
      const unit = k.startsWith('min') ? 6e4 : /^(heure|hour)/.test(k) ? 36e5 : /^(jour|day)/.test(k) ? 864e5 : /^(semaine|week)/.test(k) ? 6048e5 : /^(mois|month)/.test(k) ? 2592e6 : 31536e6;
      return new Date(Date.now() - +rel[1] * unit).toISOString();
    }
    return null;
  }

  function makeChapter(id, label, lang, group, date) {
    const n = numOf(label);
    const num = n != null ? String(n) : null;
    return {
      id,
      num,
      n,
      title: '',
      label: label || (num ? 'Chapitre ' + num : 'Chapitre'),
      shortLabel: num ? 'Ch. ' + num : label || 'Chapitre',
      lang,
      group,
      groupId: group,
      publishAt: date || null,
    };
  }

  // Base commune : adresse modifiable dans Réglages, pages HTML, en-têtes Referer.
  function makeSite(cfg) {
    const base = () => {
      const b = ((MR.settings.get().sourceUrls || {})[cfg.id] || cfg.base).replace(/\/+$/, '');
      // Ancienne adresse gardée dans les réglages après un déménagement du site : on prend la nouvelle.
      return cfg.oldBase && cfg.oldBase.test(b) ? cfg.base : b;
    };
    const headers = () => ({ Referer: base() + '/' });
    const abs = (p) => (/^https?:/.test(p) ? p : base() + (p.startsWith('/') ? '' : '/') + p);
    async function doc(url, opts = {}) {
      const r = await MR.net.text(abs(url), Object.assign({}, opts, { headers: Object.assign(headers(), opts.headers || {}) }));
      if (/cf-browser-verification|challenge-platform|Just a moment\.\.\./.test(r.text.slice(0, 4000))) {
        throw new Error(cfg.name + ' demande une vérification anti-robot : ouvre le site une fois dans le navigateur.');
      }
      return MR.net.html(r.text, r.url || abs(url));
    }
    const card = (id, title, cover) => ({
      source: cfg.id,
      id,
      key: MR.key(cfg.id, id),
      title,
      cover: cover || '',
      coverLarge: cover || '',
      description: '',
      status: null,
      tags: [],
      authors: [],
      origLang: cfg.origLang || 'ko',
      url: abs(id),
    });
    return { base, headers, abs, doc, card };
  }

  function register(cfg, impl, site) {
    MR.sources[cfg.id] = Object.assign({
      id: cfg.id,
      name: cfg.name,
      langs: [cfg.lang],
      hasTypes: false,
      defaultBase: cfg.base,
      kinds: [['latest', 'Mis à jour'], ['popular', 'Populaires']],
      imageHeaders: site.headers,
      coverHeaders: site.headers,
      chapterUrl: (chapterId) => site.abs(chapterId),
      mangaUrl: (id) => site.abs(id),
    }, impl);
  }

  // Résultat paginé : si la page est pleine, on suppose qu'il y en a une suivante.
  const paged = (items, offset, more) => ({ items, total: offset + items.length + (more ? 1 : 0) });

  // ---------- Thème MangaThemesia (Sushi-Scan, King of Shojo…) ----------
  function themesia(cfg) {
    const site = makeSite(cfg);
    const dir = cfg.dir || '/manga';
    // Certains sites (Thunder Scans) ajoutent un préfixe numérique qui change dans l'adresse
    // des séries (« /comics/123456-titre/ ») : on garde l'adresse sans préfixe comme identifiant
    // et on retrouve l'adresse du moment dans la liste complète du site.
    const permaId = (p) => {
      if (!cfg.randomSlug) return p;
      const slug = p.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop().replace(/^\d+-/, '');
      return `${dir}/${slug}/`;
    };
    let slugMap = null;
    async function realPath(id) {
      if (!cfg.randomSlug) return id;
      const slug = id.replace(/\/+$/, '').split('/').pop();
      if (!slugMap || Date.now() - slugMap.at > 3600000 || !slugMap.map.has(slug)) {
        try {
          const d = await site.doc(`${dir}/list-mode/`);
          const map = new Map();
          d.querySelectorAll('div.soralist ul li a.series, .soralist a.series').forEach((a) => {
            const s = pathOf(a.getAttribute('href'), site.base()).replace(/\/+$/, '').split('/').pop();
            map.set(s.replace(/^\d+-/, ''), s);
          });
          slugMap = { map, at: Date.now() };
        } catch (e) { /* on tente l'adresse sans préfixe */ }
      }
      const real = slugMap && slugMap.map.get(slug);
      return real ? `${dir}/${real}/` : id;
    }
    const cards = (d) => Array.from(d.querySelectorAll('.listupd .bs .bsx, .utao .uta .imgu, .listo .bs .bsx')).map((el) => {
      const a = el.querySelector('a');
      if (!a) return null;
      const title = (cfg.ttTitle && txt(el.querySelector('.bigor .tt, h3 a'))) || a.getAttribute('title') || txt(el.querySelector('.tt')) || txt(a);
      return site.card(permaId(pathOf(a.getAttribute('href'), site.base())), title.trim(), imgSrc(el.querySelector('img')));
    }).filter((x) => x && x.title);
    const hasNext = (d) => !!d.querySelector('div.pagination .next, div.hpage .r');
    async function listing(params, offset) {
      const pg = Math.floor((offset || 0) / 20) + 1;
      const d = await site.doc(`${dir}/?${params}&page=${pg}`);
      const items = cards(d);
      return paged(items, offset || 0, hasNext(d));
    }
    function detailsFrom(d, id) {
      const box = d.querySelector('div.bigcontent, div.animefull, div.main-info, div.postbody') || d;
      const m = site.card(id, txt(box.querySelector('.entry-title, .ts-breadcrumb li:last-child span')), imgSrc(box.querySelector('.infomanga > div[itemprop=image] img, .thumb img')));
      m.description = txt(box.querySelector('.entry-content[itemprop=description], .desc'));
      m.tags = Array.from(box.querySelectorAll('div.gnr a, .mgen a, .seriestugenre a')).map(txt).filter(Boolean);
      const info = Array.from(box.querySelectorAll('.imptdt, .tsinfo .imptdt, .infotable tr, .fmed')).map(txt).join(' | ');
      m.status = statusOf((/(?:statut|status)\s*:?\s*([^|]+)/i.exec(info) || [])[1]);
      const author = (/(?:auteur|author)\s*:?\s*([^|]+)/i.exec(info) || [])[1];
      if (author && !/^[-\s]*$/.test(author)) m.authors = [author.trim()];
      if (/manga/i.test(info) && !/manhwa|manhua/i.test(info)) m.origLang = 'ja';
      if (/manhua/i.test(info)) m.origLang = 'zh';
      return m;
    }
    function chaptersFrom(d) {
      return Array.from(d.querySelectorAll('#chapterlist li, div.bxcl li, div.cl li')).map((li) => {
        const a = li.querySelector('a');
        if (!a) return null;
        // Chapitres payants (accès anticipé) : pas d'adresse ou fenêtre « verrouillé ».
        if (!(a.getAttribute('href') || '').trim() || li.querySelector("[data-bs-target='#lockedChapterModal']")) return null;
        const label = txt(li.querySelector('.chapternum, .lch a')) || txt(a);
        const ch = makeChapter(pathOf(a.getAttribute('href'), site.base()), label, cfg.lang, cfg.name, parseDate(txt(li.querySelector('.chapterdate'))));
        const dn = parseFloat(li.getAttribute('data-num'));
        if (!isNaN(dn)) { ch.n = dn; ch.num = String(dn); ch.shortLabel = 'Ch. ' + dn; }
        return ch;
      }).filter(Boolean);
    }
    const cache = new Map();
    async function seriesDoc(id) {
      const c = cache.get(id);
      if (c && Date.now() - c.at < 60000) return c.d;
      const d = await site.doc(await realPath(id));
      cache.set(id, { d, at: Date.now() });
      return d;
    }
    register(cfg, {
      list: (kind, opts = {}) => listing(`order=${kind === 'popular' ? 'popular' : 'update'}`, opts.offset),
      async search(q, opts = {}) {
        if (cfg.searchS) {
          const d = await site.doc(`/page/${Math.floor((opts.offset || 0) / 20) + 1}/?s=${encodeURIComponent(q)}`);
          return paged(cards(d), opts.offset || 0, hasNext(d));
        }
        return listing(`title=${encodeURIComponent(q)}`, opts.offset);
      },
      async manga(id) { return detailsFrom(await seriesDoc(id), id); },
      async chapters(id) { return chaptersFrom(await seriesDoc(id)); },
      async pages(chapterId) {
        const d = await site.doc(chapterId);
        let urls = Array.from(d.querySelectorAll('div#readerarea img')).map(imgSrc).filter(Boolean);
        if (!urls.length) {
          // Pages chargées par script : « ts_reader.run({ … "images": [ … ] }) », parfois en base64.
          let src = '';
          const s64 = d.querySelector('script[src^="data:text/javascript;base64,dHNfcmVhZGVyLnJ1bih7"]');
          if (s64) { try { src = atob(s64.getAttribute('src').split('base64,')[1]); } catch (e) { /* */ } }
          if (!src) src = Array.from(d.scripts).map((s) => s.textContent).find((t) => /ts_reader\.run|"images"/.test(t)) || '';
          const m = /["']?(?:images|imageUrls)["']?\s*[:=]\s*(\[.*?\])/s.exec(src);
          if (m) { try { urls = JSON.parse(m[1]).map((u) => site.abs(String(u))); } catch (e) { /* */ } }
        }
        if (!urls.length) throw new Error('Aucune page trouvée pour ce chapitre');
        return { urls, expires: Infinity };
      },
    }, site);
  }

  // ---------- Thème Madara (Manga-Scantrad…) ----------
  function madara(cfg) {
    const site = makeSite(cfg);
    function cards(d) {
      return Array.from(d.querySelectorAll('.c-tabs-item__content, div.page-item-detail, .manga__item')).map((el) => {
        const a = el.querySelector('.post-title a, h3 a, h4 a') || el.querySelector('a');
        if (!a) return null;
        return site.card(pathOf(a.getAttribute('href'), site.base()), txt(a), imgSrc(el.querySelector('img')));
      }).filter((x) => x && x.title);
    }
    async function listing(q, order, offset) {
      const pg = Math.floor((offset || 0) / 10) + 1;
      const d = await site.doc(`/${pg > 1 ? 'page/' + pg + '/' : ''}?s=${encodeURIComponent(q)}&post_type=wp-manga${order ? '&m_orderby=' + order : ''}`);
      const items = cards(d);
      return paged(items, offset || 0, !!d.querySelector('.nav-previous a, a.nextpostslink, .wp-pagenavi .nextpostslink, .pagination .next'));
    }
    register(cfg, {
      list: (kind, opts = {}) => listing('', kind === 'popular' ? 'views' : 'latest', opts.offset),
      search: (q, opts = {}) => listing(q, '', opts.offset),
      async manga(id) {
        const d = await site.doc(id);
        const m = site.card(id, txt(d.querySelector('.post-title h1, #manga-title > h1, .post-title h3')), imgSrc(d.querySelector('.summary_image img')));
        m.description = txt(d.querySelector('.description-summary .summary__content, .summary__content, .manga-excerpt, .description-summary'));
        m.tags = Array.from(d.querySelectorAll('.genres-content a')).map(txt);
        m.status = statusOf(txt(d.querySelector('.post-status .summary-content, .post-content_item:last-child .summary-content')));
        const au = txt(d.querySelector('.author-content'));
        if (au) m.authors = [au];
        return m;
      },
      async chapters(id) {
        const path = id.replace(/\?.*$/, '').replace(/\/?$/, '/');
        let d;
        try {
          d = await site.doc(path + 'ajax/chapters/', { method: 'POST', form: {}, headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        } catch (e) {
          d = null;
        }
        if (!d || !d.querySelector('li.wp-manga-chapter')) d = await site.doc(path);
        return Array.from(d.querySelectorAll('li.wp-manga-chapter')).map((li) => {
          const a = li.querySelector('a');
          if (!a) return null;
          const date = li.querySelector('span.chapter-release-date a[title]');
          return makeChapter(pathOf(a.getAttribute('href'), site.base()), txt(a), cfg.lang, cfg.name, parseDate(date ? date.getAttribute('title') : txt(li.querySelector('span.chapter-release-date'))));
        }).filter(Boolean);
      },
      async pages(chapterId) {
        const d = await site.doc(chapterId + (chapterId.includes('?') ? '&' : '?') + 'style=list');
        if (d.querySelector('#chapter-protector-data')) throw new Error('Chapitre protégé : ouvre-le sur le site');
        const urls = Array.from(d.querySelectorAll('div.page-break img, li.blocks-gallery-item img, .reading-content img')).map(imgSrc).filter(Boolean);
        if (!urls.length) throw new Error('Aucune page trouvée pour ce chapitre');
        return { urls: [...new Set(urls)], expires: Infinity };
      },
    }, site);
  }

  // ---------- Thème Origines (Mangas-Origines) ----------
  function origines(cfg) {
    const site = makeSite(cfg);
    const P = cfg.path || 'oeuvre';
    const segs = (href) => pathOf(href, site.base()).replace(/[?#].*$/, '').split('/').filter((x) => x && x !== P && x !== 'catalogues');
    async function catalogue(q, sort, offset) {
      const pg = Math.floor((offset || 0) / 20) + 1;
      const r = await MR.net.text(site.base() + '/wp-admin/admin-ajax.php', {
        method: 'POST',
        headers: Object.assign(site.headers(), { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, */*' }),
        form: { action: 'madara_child_catalogue', s: q, genres: '', statut: 'tous', note: '0', origine: '', tri: sort, chmin: '0', chmax: '0', page: String(pg), auteur: '', artiste: '', annee: '' },
      });
      const data = (JSON.parse(r.text) || {}).data || {};
      const d = MR.net.html(data.html || '', site.base() + '/');
      const items = Array.from(d.querySelectorAll('a.ori-card')).map((a) => {
        const t = a.querySelector('span.ori-card-title');
        if (!t) return null;
        return site.card(segs(a.getAttribute('href'))[0], txt(t), imgSrc(a.querySelector('img')));
      }).filter(Boolean);
      items.forEach((m) => (m.url = `${site.base()}/${P}/${m.id}/`));
      return paged(items, offset || 0, !!data.more);
    }
    register(cfg, {
      list: (kind, opts = {}) => catalogue('', kind === 'popular' ? 'populaire' : 'recents', opts.offset),
      search: (q, opts = {}) => catalogue(q, 'recents', opts.offset),
      mangaUrl: (id) => `${site.base()}/${P}/${id}/`,
      chapterUrl: (chapterId) => `${site.base()}/${P}/${chapterId}/`,
      async manga(id) {
        const d = await site.doc(`/${P}/${id}/`);
        const m = site.card(id, txt(d.querySelector('h1.ori-sr-title')), imgSrc(d.querySelector('div.ori-sr-cover img')));
        m.url = `${site.base()}/${P}/${id}/`;
        const infos = {};
        d.querySelectorAll('div.ori-sr-infos dt').forEach((dt) => (infos[txt(dt).toLowerCase()] = txt(dt.nextElementSibling)));
        m.description = Array.from(d.querySelectorAll('div.ori-sr-syn-texte p')).map(txt).join('\n');
        m.tags = Array.from(d.querySelectorAll('div.ori-sr-genres a.ori-sr-genre')).map(txt);
        m.status = statusOf(infos.statut);
        m.authors = [infos.auteur || infos['scénario'], infos.artiste || infos.dessin].filter(Boolean);
        if (/manga/i.test(infos.type || '')) m.origLang = 'ja';
        if (/manhua/i.test(infos.type || '')) m.origLang = 'zh';
        return m;
      },
      async chapters(id) {
        const d = await site.doc(`/${P}/${id}/ajax/chapters/`, { method: 'POST', form: {}, headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        return Array.from(d.querySelectorAll('div.ori-chl-row')).map((row) => {
          const a = row.querySelector('a.ori-chl-corps');
          if (!a) return null;
          const s = segs(a.getAttribute('href')).slice(0, 2).join('/');
          const date = row.querySelector('span.ori-chl-date');
          return makeChapter(s, txt(row.querySelector('span.ori-chl-nom')) || txt(a), cfg.lang, cfg.name, parseDate(date && date.getAttribute('title')));
        }).filter(Boolean);
      },
      async pages(chapterId) {
        const d = await site.doc(`/${P}/${chapterId}/?style=list`);
        const urls = Array.from(d.querySelectorAll('div.reading-content img.wp-manga-chapter-img, div.reading-content img')).map(imgSrc).filter(Boolean);
        if (!urls.length) throw new Error('Aucune page trouvée pour ce chapitre');
        return { urls: [...new Set(urls)], expires: Infinity };
      },
    }, site);
  }

  // ---------- Poseidon Scans (Next.js) ----------
  // Cherche dans un flux Next.js le premier objet JSON qui contient la clé demandée.
  function findObject(text, key, test) {
    const needle = `"${key}":`;
    let from = 0;
    for (let tries = 0; tries < 40; tries++) {
      const at = text.indexOf(needle, from);
      if (at < 0) return null;
      from = at + needle.length;
      // Remonte vers les accolades ouvrantes possibles, de la plus proche à la plus lointaine.
      let start = at;
      for (let k = 0; k < 12; k++) {
        start = text.lastIndexOf('{', start - 1);
        if (start < 0) break;
        const end = matchBrace(text, start);
        if (end < at) continue;
        try {
          const obj = JSON.parse(text.slice(start, end + 1));
          if (obj && obj[key] !== undefined && (!test || test(obj))) return obj;
        } catch (e) { /* pas un objet complet */ }
      }
    }
    return null;
  }
  function matchBrace(s, i) {
    let depth = 0;
    let str = false;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (str) {
        if (c === '\\') j++;
        else if (c === '"') str = false;
      } else if (c === '"') str = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return j;
    }
    return -1;
  }

  function poseidon(cfg) {
    const site = makeSite(cfg);
    const cover = (slug) => `${site.base()}/api/covers/${slug}.webp`;
    const rsc = async (path) => (await MR.net.text(site.abs(path), { headers: Object.assign(site.headers(), { RSC: '1', Accept: '*/*' }) })).text;
    const toCard = (slug, title) => Object.assign(site.card(slug, title, cover(slug)), { url: `${site.base()}/serie/${slug}` });
    async function seriesPage(q, offset) {
      const pg = Math.floor((offset || 0) / 20) + 1;
      const d = await site.doc(`/series?${q ? 'search=' + encodeURIComponent(q) + '&' : ''}page=${pg}`);
      const items = Array.from(d.querySelectorAll('div.grid a.block.group, a[href^="/serie/"]')).map((a) => {
        const slug = (/\/serie\/([^/?#]+)/.exec(a.getAttribute('href') || '') || [])[1];
        const title = txt(a.querySelector('h2, h3')) || a.getAttribute('title');
        return slug && title ? toCard(slug, title) : null;
      }).filter(Boolean);
      const uniq = [...new Map(items.map((m) => [m.id, m])).values()];
      return paged(uniq, offset || 0, !!d.querySelector('nav[aria-label=Pagination] a[rel=next], nav[aria-label=Pagination] a:last-child'));
    }
    const detailCache = new Map();
    async function details(slug) {
      const c = detailCache.get(slug);
      if (c && Date.now() - c.at < 60000) return c.v;
      const t = await rsc(`/serie/${slug}`);
      const v = findObject(t, 'chapters', (o) => o.slug === slug || o.title) || findObject(t, 'manga', (o) => o.manga && o.manga.chapters);
      const manga = v && v.manga ? v.manga : v;
      if (!manga) throw new Error('Données de la série introuvables');
      detailCache.set(slug, { v: manga, at: Date.now() });
      return manga;
    }
    register(cfg, {
      async list(kind, opts = {}) {
        if (kind === 'popular') return seriesPage('', opts.offset);
        const pg = Math.floor((opts.offset || 0) / 16) + 1;
        const r = await MR.net.json(`${site.base()}/api/manga/lastchapters?limit=16&page=${pg}`, { headers: Object.assign(site.headers(), { 'User-Agent': navigator.userAgent }) });
        const items = (r.data || []).map((m) => toCard(m.slug, m.title));
        return paged(items, opts.offset || 0, items.length === 16);
      },
      search: (q, opts = {}) => seriesPage(q, opts.offset),
      mangaUrl: (id) => `${site.base()}/serie/${id}`,
      async manga(id) {
        const m0 = await details(id);
        const m = toCard(id, m0.title);
        m.description = (m0.description || '').trim();
        m.status = statusOf(m0.status);
        m.tags = (m0.categories || []).map((c) => c.name).filter(Boolean);
        m.authors = [...new Set([m0.author, m0.artist].filter(Boolean))];
        return m;
      },
      async chapters(id) {
        const m0 = await details(id);
        const now = Date.now();
        return (m0.chapters || [])
          .filter((c) => !(c.isPremium && (!c.premiumUntil || Date.parse(c.premiumUntil) > now)))
          .map((c) => {
            const num = String(c.number).replace(/\.0$/, '');
            const ch = makeChapter(`/serie/${id}/chapter/${num}`, (c.isVolume ? 'Volume ' : 'Chapitre ') + num + (c.title ? ' - ' + c.title : ''), cfg.lang, cfg.name, c.createdAt || null);
            ch.n = +c.number;
            ch.num = num;
            ch.shortLabel = 'Ch. ' + num;
            return ch;
          })
          .sort((a, b) => b.n - a.n);
      },
      async pages(chapterId) {
        const t = await rsc(chapterId);
        const o = findObject(t, 'images', (x) => Array.isArray(x.images) && x.images.length && x.images[0].originalUrl);
        if (!o) throw new Error('Pages introuvables (chapitre peut-être réservé aux abonnés)');
        const urls = o.images.slice().sort((a, b) => a.order - b.order).map((p) => site.abs(p.originalUrl));
        return { urls, expires: Infinity };
      },
    }, site);
  }

  // Outils partagés avec les autres sources HTML (source-more.js).
  MR.wp = { txt, pathOf, imgSrc, statusOf, numOf, parseDate, makeChapter, makeSite, register, paged, findObject };

  // ---------- Sites ----------
  themesia({ id: 'sushiscan', name: 'Sushi-Scan', base: 'https://sushiscan.net', lang: 'fr', dir: '/catalogue', searchS: true, origLang: 'ja' });
  themesia({ id: 'kingofshojo', name: 'King of Shojo', base: 'https://kingofshojo.com', lang: 'en', origLang: 'ko' });
  madara({ id: 'mangascantrad', name: 'Manga-Scantrad', base: 'https://manga-scantrad.io', lang: 'fr', origLang: 'ja' });
  // Mangas-Origines est devenu Mangas Kaï (mangaskai.com) en décembre 2026 : voir source-more.js.
  themesia({ id: 'thunderscans', name: 'Thunder Scans', base: 'https://en-thunderscans.com', lang: 'en', dir: '/comics', randomSlug: true, ttTitle: true, origLang: 'ko' });
  poseidon({ id: 'poseidon', name: 'Poseidon Scans', base: 'https://poseidon-scans.net', lang: 'fr', origLang: 'ko' });
})(self);
