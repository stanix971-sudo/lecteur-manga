/* Source Asura Scans (anglais, manhwas). Liste via leur API, chapitres et pages
   depuis le site. Certaines pages sont découpées en tuiles mélangées : on les remet en ordre. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  const DEFAULT_BASE = 'https://asurascans.com';
  const API = 'https://api.asurascans.com/api';
  const base = () => ((MR.settings.get().sourceUrls || {}).asura || DEFAULT_BASE).replace(/\/+$/, '');
  const headers = () => ({ Referer: base() + '/', 'User-Agent': navigator.userAgent });
  const RANDOM_PART = /-[a-z0-9]{8}$/;

  // Les composants Astro stockent leurs données en JSON « enveloppé » : [type, valeur].
  function unwrap(v) {
    if (Array.isArray(v)) {
      if (!v.length) return null;
      if (v.length === 1 && typeof v[0] === 'number') return null;
      if (v.length === 2 && typeof v[0] === 'number') return unwrap(v[1]);
      return v.map(unwrap);
    }
    if (v && typeof v === 'object') {
      const o = {};
      for (const k of Object.keys(v)) o[k] = unwrap(v[k]);
      return o;
    }
    return v;
  }
  function astro(doc, ...keys) {
    const sel = keys.map((k) => `[props*="${k}"]`).join('');
    const el = doc.querySelector(sel);
    if (!el) throw new Error('Données introuvables (' + keys.join(', ') + ')');
    return unwrap(JSON.parse(el.getAttribute('props')));
  }

  async function page(url) {
    const r = await MR.net.text(url, { headers: headers() });
    return { doc: MR.net.html(r.text, r.url || url), url: r.url || url };
  }

  const slugMap = {}; // slug de base -> slug public (avec suffixe aléatoire)

  function mapList(m) {
    const pub = String(m.public_url || '').replace(/\/+$/, '').split('/').pop();
    if (pub) slugMap[m.slug] = pub;
    return {
      source: 'asura',
      id: m.slug,
      key: MR.key('asura', m.slug),
      title: m.title,
      cover: m.cover || m.coverUrl || '',
      origLang: 'ko',
    };
  }

  async function seriesPage(id) {
    const candidates = [slugMap[id], id].filter(Boolean);
    let last;
    for (const s of candidates) {
      try {
        return await page(`${base()}/comics/${s}`);
      } catch (e) { last = e; }
    }
    throw last;
  }

  function stripHtml(s) {
    // DOMParser n'exécute rien (contrairement à innerHTML, où <img onerror> s'exécuterait).
    return (new DOMParser().parseFromString(String(s || ''), 'text/html').body.textContent || '').trim();
  }

  async function unscramble(blob, meta) {
    const bmp = await createImageBitmap(blob);
    const cols = meta.cols;
    const rows = meta.rows;
    const tw = Math.floor(bmp.width / cols);
    const th = Math.floor(bmp.height / rows);
    const c = document.createElement('canvas');
    c.width = tw * cols;
    c.height = th * rows;
    const ctx = c.getContext('2d');
    meta.tiles.forEach((j, w) => {
      const sx = (w % cols) * tw;
      const sy = Math.floor(w / cols) * th;
      const dx = (j % cols) * tw;
      const dy = Math.floor(j / cols) * th;
      ctx.drawImage(bmp, sx, sy, tw, th, dx, dy, tw, th);
    });
    bmp.close && bmp.close();
    return new Promise((res) => c.toBlob((b) => res(b || blob), 'image/webp', 0.95));
  }

  const source = {
    id: 'asura',
    name: 'Asura Scans',
    langs: ['en'],
    hasTypes: true,
    kinds: [['popular', 'Populaires'], ['latest', 'Mis à jour'], ['rating', 'Mieux notés'], ['update', 'Nouveaux']],
    imageHeaders: headers,
    coverHeaders: headers,

    async search(query, opts = {}) {
      return this._list({ search: query }, opts);
    },
    async list(kind, opts = {}) {
      return this._list({ sort: kind, order: 'desc' }, opts);
    },
    async _list(params, { offset = 0, type = '' } = {}) {
      const q = new URLSearchParams(Object.assign({ offset, limit: 20 }, params));
      if (type) q.set('type', type);
      const r = await MR.net.json(`${API}/series?${q}`, { headers: headers() });
      const items = (r.data || []).map(mapList);
      return { items, total: r.meta && r.meta.has_more ? offset + items.length + 1 : offset + items.length };
    },

    async manga(id) {
      const { doc } = await seriesPage(id);
      const d = astro(doc, 'title', 'description');
      let pub = slugMap[id];
      try {
        const u = astro(doc, 'publicUrl');
        pub = String(u.publicUrl).replace(/\/+$/, '').split('/').pop();
        slugMap[id] = pub;
      } catch (e) { /* ignoré */ }
      return {
        source: 'asura',
        id,
        key: MR.key('asura', id),
        title: d.title,
        description: stripHtml(d.description),
        cover: d.coverUrl,
        coverLarge: d.coverUrl,
        status: (d.status || '').toLowerCase() === 'ongoing' ? 'ongoing' : (d.status || '').toLowerCase() === 'completed' ? 'completed' : (d.status || '').toLowerCase() === 'hiatus' ? 'hiatus' : null,
        tags: [d.type, ...((d.genres || []).map((x) => x.name))].filter(Boolean),
        authors: [...new Set([d.author, d.artist].filter(Boolean))],
        origLang: /manhua/i.test(d.type || '') ? 'zh' : 'ko',
        url: `${base()}/comics/${pub || id}`,
      };
    },

    async chapters(id) {
      const { doc, url } = await seriesPage(id);
      const pub = String(url).replace(/\/+$/, '').split('/comics/')[1] || slugMap[id] || id;
      slugMap[id] = pub.split('/')[0];
      const list = (astro(doc, 'chapters').chapters || []);
      const now = Date.now();
      return list
        .filter((c) => !(c.is_premium || c.is_locked) && !(c.early_access_until && Date.parse(c.early_access_until) > now))
        .map((c) => {
          const num = String(c.number).replace(/\.0$/, '');
          return {
            id: `${slugMap[id]}/${num}`,
            num,
            n: parseFloat(num),
            title: c.title || '',
            label: 'Chapter ' + num + (c.title ? ' – ' + c.title : ''),
            shortLabel: 'Ch. ' + num,
            lang: 'en',
            group: 'Asura Scans',
            groupId: 'asura',
            publishAt: c.created_at || null,
          };
        });
    },

    async pages(chapterId) {
      const [slug, num] = chapterId.split('/');
      let res;
      try {
        res = await page(`${base()}/comics/${slug}/chapter/${num}`);
      } catch (e) {
        res = await page(`${base()}/comics/${slug.replace(RANDOM_PART, '')}/chapter/${num}`);
      }
      const pages = astro(res.doc, 'pages').pages || [];
      if (!pages.length) throw new Error('Chapitre réservé aux abonnés');
      return {
        urls: pages.map((p) => p.url),
        meta: pages.map((p) => (p.tiles && p.tiles.length ? { tiles: p.tiles, cols: p.tile_cols || 4, rows: p.tile_rows || 5 } : null)),
        expires: Infinity,
      };
    },

    transform(meta) {
      return meta ? (blob) => unscramble(blob, meta) : null;
    },

    chapterUrl: (chapterId) => {
      const [slug, num] = chapterId.split('/');
      return `${base()}/comics/${slug}/chapter/${num}`;
    },
  };

  MR.sources = MR.sources || {};
  MR.sources.asura = source;
})(self);
