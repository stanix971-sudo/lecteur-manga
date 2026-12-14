/* Source Anime-Sama (section Scans, en français). Pas d'API : lecture des pages du site.
   L'adresse du site change parfois : elle est modifiable dans Réglages.
   13/12/2026 : anime-sama.to a déménagé sur anime-sama.tv (l'ancienne adresse renvoie vers /transfert/). */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  const DEFAULT_BASE = 'https://anime-sama.tv';
  // Anciennes adresses connues : remplacées par la nouvelle, même si elles ont été saisies dans Réglages.
  const OLD_HOSTS = /^https?:\/\/(www\.)?anime-sama\.(to|fr|org|si|eu)\/*$/i;
  const base = () => {
    const u = ((MR.settings.get().sourceUrls || {}).animesama || '').trim().replace(/\/+$/, '');
    return !u || OLD_HOSTS.test(u) ? DEFAULT_BASE : u;
  };
  const headers = () => ({ Referer: base() + '/' });

  const abs = (href) => {
    try { return new URL(href, base() + '/').href; } catch (e) { return href; }
  };
  const slugFromUrl = (href) => {
    const m = /\/catalogue\/([^/?#]+)/.exec(href || '');
    return m ? decodeURIComponent(m[1]) : null;
  };

  async function page(url) {
    const r = await MR.net.text(url, { headers: headers() });
    // Page de déménagement du site : l'adresse dans Réglages n'est plus la bonne.
    if (/\/transfert\/?(\?|#|$)/.test(r.url || '') || /<title>[^<]*transfert vers/i.test(r.text || '')) {
      throw new Error("Anime-Sama a changé d'adresse : mets la nouvelle dans Réglages › Sources");
    }
    return MR.net.html(r.text, r.url || url);
  }

  // Le site prend le plus grand numéro de dossier (il peut manquer des chapitres), pas le nombre de dossiers.
  const lastIndex = (counts) => Object.keys(counts || {}).reduce((m, k) => Math.max(m, parseInt(k, 10) || 0), 0);

  function parseCards(doc, selector) {
    return Array.from(doc.querySelectorAll(selector)).map((el) => {
      const a = el.querySelector('a');
      const t = el.querySelector('.as-carte-titre');
      const img = el.querySelector('img');
      const id = a && slugFromUrl(a.getAttribute('href'));
      if (!id || !t) return null;
      return {
        source: 'animesama',
        id,
        key: MR.key('animesama', id),
        title: t.textContent.trim(),
        cover: img ? abs(img.getAttribute('src') || img.getAttribute('data-src') || '') : '',
      };
    }).filter(Boolean).filter((x, i, arr) => arr.findIndex((y) => y.id === x.id) === i);
  }

  function workTitle(doc) {
    const h = doc.querySelector('#titreOeuvre');
    if (!h) return '';
    const tn = Array.from(h.childNodes).find((n) => n.nodeType === 3 && n.textContent.trim());
    return (tn ? tn.textContent : h.textContent).trim();
  }

  function scanPanels(doc) {
    const out = [];
    const re = /panneauScan\("(.+?)",\s*"(.+?)"\)/g;
    for (const s of doc.querySelectorAll('script')) {
      const txt = s.textContent;
      if (!txt.includes('panneauScan(')) continue;
      // Ignore les lignes commentées (modèle d'exemple dans le code du site)
      const clean = txt.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      let m;
      while ((m = re.exec(clean))) {
        if (m[1] === 'nom' && m[2] === 'url') continue;
        if (/(^|\/)va(\/|$)/.test(m[2])) continue; // version anglaise exclue
        out.push({ name: m[1], path: m[2].replace(/^\/+|\/+$/g, '') });
      }
    }
    return out;
  }

  const mangaUrl = (id) => `${base()}/catalogue/${encodeURIComponent(id)}/`;

  async function scanChapters(id, panel, mainTitle) {
    const sub = await page(mangaUrl(id) + panel.path + '/');
    let title = '';
    const link = sub.querySelector('a #imgOeuvre.grayscale');
    const href = link && link.closest('a') && link.closest('a').getAttribute('href');
    if (href) {
      try { title = workTitle(await page(abs(href))); } catch (e) { /* ignoré */ }
    }
    if (!title) title = workTitle(sub) || mainTitle;
    if (!title) return [];

    let counts = {};
    try {
      counts = await MR.net.json(`${base()}/s2/scans/get_nb_chap_et_img.php?oeuvre=${encodeURIComponent(title)}`, {
        headers: Object.assign({ 'User-Agent': navigator.userAgent, 'X-Requested-With': 'XMLHttpRequest' }, headers()),
      }) || {};
    } catch (e) { counts = {}; }

    const names = [];
    let delay = 0;
    const html = sub.documentElement.innerHTML;
    if (html.includes('resetListe()')) {
      for (const cmd of html.split(';')) {
        const cl = /creerListe\((\d+),\s*(\d+)\)/.exec(cmd);
        if (cl) {
          for (let i = +cl[1]; i <= +cl[2]; i++) names.push(String(i));
          continue;
        }
        const sp = /newSP\((\d+(?:\.\d+)?|"(.*?)")\)/.exec(cmd);
        if (sp) {
          names.push(sp[2] != null ? sp[2] : sp[1]);
          delay++;
        }
      }
    }
    const total = lastIndex(counts);
    while (names.length < total) names.push(String(names.length + 1 - delay));

    const group = panel.name.replace(/Scans|\(|\)/g, '').trim() || 'Anime-Sama';
    return names.map((name, i) => {
      const n = parseFloat(name);
      const index = i + 1;
      return {
        id: `${title}|${index}`,
        num: isNaN(n) ? null : String(n),
        n: isNaN(n) ? null : n,
        index,
        title: isNaN(n) ? name : '',
        label: isNaN(n) ? name : 'Chapitre ' + name,
        shortLabel: isNaN(n) ? name : 'Ch. ' + name,
        lang: 'fr',
        pages: counts[index] || null,
        group,
        groupId: 'as-' + panel.path,
        publishAt: null,
      };
    });
  }

  const source = {
    id: 'animesama',
    name: 'Anime-Sama',
    langs: ['fr'],
    hasTypes: false,
    kinds: [['popular', 'Catalogue'], ['latest', 'Derniers ajouts']],
    imageHeaders: headers,
    coverHeaders: headers,

    async search(query, { offset = 0 } = {}) {
      const p = Math.floor(offset / 48) + 1;
      const doc = await page(`${base()}/catalogue?type[]=Scans&search=${encodeURIComponent(query)}&page=${p}`);
      const items = parseCards(doc, '#list_catalog > div');
      return { items, total: doc.querySelector('#list_pagination .pagi-actuelle + a') ? offset + items.length + 1 : offset + items.length, pageSize: items.length };
    },

    async list(kind, { offset = 0 } = {}) {
      if (kind === 'latest') {
        const doc = await page(base() + '/');
        const items = parseCards(doc, '#containerAjoutsScans > div');
        return { items, total: items.length };
      }
      const p = Math.floor(offset / 48) + 1;
      const doc = await page(`${base()}/catalogue?type[]=Scans&page=${p}`);
      const items = parseCards(doc, '#list_catalog > div');
      return { items, total: doc.querySelector('#list_pagination .pagi-actuelle + a') ? offset + items.length + 1 : offset + items.length };
    },

    async manga(id) {
      const doc = await page(mangaUrl(id));
      const dl = {};
      doc.querySelectorAll('dl.oe-infos dt').forEach((dt) => {
        const dd = dt.nextElementSibling;
        if (dd) dl[dt.textContent.trim().toLowerCase()] = dd.textContent.trim();
      });
      const img = doc.querySelector('.oe-affiche img') || doc.querySelector('#coverOeuvre');
      const statut = (Object.entries(dl).find(([k]) => k.startsWith('statut')) || [])[1] || '';
      const genres = Array.from(doc.querySelectorAll('.genre-pill')).map((x) => x.textContent.trim());
      const isWebtoon = genres.some((x) => /manhwa|webtoon|manhua/i.test(x));
      const cover = img ? abs(img.getAttribute('src') || '') : '';
      return {
        source: 'animesama',
        id,
        key: MR.key('animesama', id),
        title: workTitle(doc) || id,
        description: (doc.querySelector('#synopsisText') || {}).textContent || '',
        cover,
        coverLarge: cover,
        status: /en cours/i.test(statut) ? 'ongoing' : /termin/i.test(statut) ? 'completed' : null,
        year: null,
        origLang: isWebtoon ? 'ko' : 'ja',
        tags: genres,
        authors: (Object.entries(dl).find(([k]) => k.startsWith('auteur')) || [])[1] ? [(Object.entries(dl).find(([k]) => k.startsWith('auteur')))[1]] : [],
        url: mangaUrl(id),
      };
    },

    async chapters(id) {
      const doc = await page(mangaUrl(id));
      const mainTitle = workTitle(doc);
      const panels = scanPanels(doc);
      const lists = await Promise.all(panels.map((p) => scanChapters(id, p, mainTitle).catch(() => [])));
      return lists.flat();
    },

    async pages(chapterId) {
      const sep = chapterId.lastIndexOf('|');
      const title = chapterId.slice(0, sep);
      const index = chapterId.slice(sep + 1);
      const counts = await MR.net.json(`${base()}/s2/scans/get_nb_chap_et_img.php?oeuvre=${encodeURIComponent(title)}`, {
        headers: Object.assign({ 'User-Agent': navigator.userAgent, 'X-Requested-With': 'XMLHttpRequest' }, headers()),
      });
      const n = (counts && counts[index]) || 0;
      if (!n) throw new Error('Chapitre vide');
      const urls = Array.from({ length: n }, (_, i) => `${base()}/s2/scans/${encodeURIComponent(title)}/${index}/${i + 1}.jpg`);
      return { urls, expires: Infinity };
    },

    chapterUrl: (chapterId, mangaId) => mangaUrl(mangaId),
  };

  MR.sources = MR.sources || {};
  MR.sources.animesama = source;
})(self);
