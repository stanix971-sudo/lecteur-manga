/* Source MangaDex (API officielle : https://api.mangadex.org/docs/).
   Chaque source expose la même interface, pour pouvoir en ajouter d'autres. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  const API = 'https://api.mangadex.org';
  const UPLOADS = 'https://uploads.mangadex.org';
  const ALL_RATINGS = ['safe', 'suggestive', 'erotica', 'pornographic'];

  function qs(params) {
    const out = [];
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v)) v.forEach((x) => out.push(encodeURIComponent(k + '[]') + '=' + encodeURIComponent(x)));
      else out.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    }
    return out.join('&');
  }
  const get = (path, params) => MR.net.json(API + path + (params ? '?' + qs(params) : ''));

  function pickLang(obj, langs) {
    if (!obj) return '';
    for (const l of langs) if (obj[l]) return obj[l];
    return obj.en || obj['ja-ro'] || obj['ko-ro'] || obj['zh-ro'] || Object.values(obj)[0] || '';
  }

  function mapManga(m) {
    const a = m.attributes || {};
    const langs = MR.settings.get().langs;
    let title = '';
    // Titre en français s'il existe, sinon le titre principal.
    for (const l of langs) {
      if (a.title && a.title[l]) { title = a.title[l]; break; }
      const alt = (a.altTitles || []).find((t) => t[l]);
      if (alt) { title = alt[l]; break; }
    }
    if (!title) title = pickLang(a.title, langs);
    const coverRel = (m.relationships || []).find((r) => r.type === 'cover_art');
    const file = coverRel && coverRel.attributes && coverRel.attributes.fileName;
    const people = (type) =>
      (m.relationships || []).filter((r) => r.type === type && r.attributes).map((r) => r.attributes.name);
    return {
      source: 'mangadex',
      id: m.id,
      key: MR.key('mangadex', m.id),
      title,
      // Autres titres : servent à retrouver la même série sur les autres sources.
      altTitles: [...Object.values(a.title || {}), ...['en', 'fr', 'ja-ro', 'ko-ro', 'zh-ro'].flatMap((l) => (a.altTitles || []).map((t) => t[l])), ...(a.altTitles || []).flatMap((t) => Object.values(t))]
        .filter((t, i, all) => t && t !== title && all.indexOf(t) === i),
      description: pickLang(a.description, langs),
      cover: file ? `${UPLOADS}/covers/${m.id}/${file}.256.jpg` : '',
      coverLarge: file ? `${UPLOADS}/covers/${m.id}/${file}.512.jpg` : '',
      status: a.status,
      year: a.year,
      origLang: a.originalLanguage,
      contentRating: a.contentRating,
      tags: (a.tags || []).map((t) => pickLang(t.attributes && t.attributes.name, langs)).filter(Boolean),
      authors: [...new Set(people('author').concat(people('artist')))],
      availableLangs: a.availableTranslatedLanguages || [],
      url: 'https://mangadex.org/title/' + m.id,
    };
  }

  function mapChapter(c) {
    const a = c.attributes || {};
    const group = (c.relationships || []).find((r) => r.type === 'scanlation_group');
    const num = a.chapter;
    let label = num ? 'Ch. ' + num : a.title ? '' : 'One-shot';
    if (a.title) label = label ? label + ' – ' + a.title : a.title;
    return {
      id: c.id,
      num,
      n: num != null && num !== '' ? parseFloat(num) : null,
      vol: a.volume,
      title: a.title,
      label,
      shortLabel: num ? 'Ch. ' + num : a.title || 'One-shot',
      lang: a.translatedLanguage,
      pages: a.pages,
      group: group && group.attributes ? group.attributes.name : '',
      groupId: group ? group.id : '',
      publishAt: a.publishAt,
      external: a.externalUrl || null,
    };
  }

  const baseListParams = (extra) => {
    const s = MR.settings.get();
    return Object.assign(
      {
        limit: 30,
        includes: ['cover_art'],
        contentRating: s.contentRating,
        hasAvailableChapters: 'true',
        availableTranslatedLanguage: s.langs,
      },
      extra
    );
  };

  const source = {
    id: 'mangadex',
    name: 'MangaDex',
    langs: null, // selon les réglages
    hasTypes: true,
    kinds: [['popular', 'Populaires'], ['latest', 'Mis à jour'], ['new', 'Nouveaux'], ['rating', 'Mieux notés']],

    async search(query, { offset = 0, type = '', anyLang = false } = {}) {
      const orig = { manga: ['ja'], manhwa: ['ko'], manhua: ['zh', 'zh-hk'] }[type];
      const any = anyLang ? { hasAvailableChapters: undefined, availableTranslatedLanguage: undefined } : {};
      const r = await get('/manga', baseListParams(Object.assign({ title: query, offset, originalLanguage: orig, 'order[relevance]': 'desc' }, any)));
      return { items: r.data.map(mapManga), total: r.total };
    },

    async list(kind, { offset = 0, type = '' } = {}) {
      const orig = { manga: ['ja'], manhwa: ['ko'], manhua: ['zh', 'zh-hk'] }[type];
      const order = {
        popular: { 'order[followedCount]': 'desc' },
        latest: { 'order[latestUploadedChapter]': 'desc' },
        new: { 'order[createdAt]': 'desc' },
        rating: { 'order[rating]': 'desc' },
      }[kind];
      const r = await get('/manga', baseListParams(Object.assign({ offset, originalLanguage: orig }, order)));
      return { items: r.data.map(mapManga), total: r.total };
    },

    async manga(id) {
      const r = await get('/manga/' + id, { includes: ['cover_art', 'author', 'artist'] });
      return mapManga(r.data);
    },

    // langs : langues demandées pour cette série (sinon celles des réglages).
    async chapters(id, langs) {
      const out = [];
      let offset = 0;
      let total = Infinity;
      while (offset < total && offset < 9500) {
        const r = await get('/manga/' + id + '/feed', {
          limit: 500,
          offset,
          translatedLanguage: langs || MR.settings.get().langs,
          includes: ['scanlation_group'],
          contentRating: ALL_RATINGS,
          includeExternalUrl: 0,
          includeEmptyPages: 0,
          includeFuturePublishAt: 0,
          'order[volume]': 'desc',
          'order[chapter]': 'desc',
        });
        out.push(...r.data.map(mapChapter));
        total = r.total;
        offset += 500;
        if (!r.data.length) break;
      }
      return out;
    },

    async pages(chapterId, dataSaver) {
      const r = await get('/at-home/server/' + chapterId);
      const quality = dataSaver ? 'data-saver' : 'data';
      const files = dataSaver ? r.chapter.dataSaver : r.chapter.data;
      return {
        baseUrl: r.baseUrl,
        urls: files.map((f) => `${r.baseUrl}/${quality}/${r.chapter.hash}/${f}`),
        expires: Date.now() + 14 * 60 * 1000,
      };
    },

    // Rapport demandé par MangaDex pour les serveurs MangaDex@Home.
    report(url, ok, info) {
      if (!MR.net.native || /mangadex\.org/.test(new URL(url).host)) return;
      MR.net
        .json('https://api.mangadex.network/report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: {
            url,
            success: !!ok,
            cached: !!(info && info.cache && String(info.cache).startsWith('HIT')),
            bytes: (info && info.blob && info.blob.size) || 0,
            duration: (info && info.ms) || 0,
          },
        })
        .catch(() => {});
    },

    // Nouveaux chapitres des séries suivies depuis une date.
    async newChapters(ids, sinceMs, langs) {
      const since = new Date(sinceMs).toISOString().slice(0, 19);
      const out = [];
      for (let i = 0; i < ids.length; i += 100) {
        const r = await get('/chapter', {
          manga: ids.slice(i, i + 100),
          translatedLanguage: langs || MR.settings.get().langs,
          publishAtSince: since,
          contentRating: ALL_RATINGS,
          includes: ['scanlation_group'],
          includeExternalUrl: 0,
          'order[publishAt]': 'desc',
          limit: 100,
        });
        for (const c of r.data) {
          const m = (c.relationships || []).find((x) => x.type === 'manga');
          out.push(Object.assign(mapChapter(c), { mangaId: m && m.id }));
        }
      }
      return out;
    },

    chapterUrl: (id) => 'https://mangadex.org/chapter/' + id,
    mangaUrl: (id) => 'https://mangadex.org/title/' + id,
  };

  MR.sources = MR.sources || {};
  MR.sources.mangadex = source;
})(self);
