/* Source FMTeam (team française, API JSON « PizzaReader »). */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  const DEFAULT_BASE = 'https://fmteam.fr';
  const base = () => ((MR.settings.get().sourceUrls || {}).fmteam || DEFAULT_BASE).replace(/\/+$/, '');
  const api = (path) => MR.net.json(base() + '/api' + path, { headers: { 'User-Agent': navigator.userAgent } });
  const slugOf = (url) => String(url || '').replace(/\/+$/, '').split('/').pop();

  function mapComic(c) {
    const id = slugOf(c.url);
    return {
      source: 'fmteam',
      id,
      key: MR.key('fmteam', id),
      title: c.title,
      cover: c.thumbnail || '',
      coverLarge: c.thumbnail || '',
      description: c.description || '',
      status: /cours|going/i.test(c.status || '') ? 'ongoing' : /termin|complet|conclu/i.test(c.status || '') ? 'completed' : null,
      tags: (c.genres || []).map((x) => x.name),
      authors: [...new Set([c.author, c.artist].filter(Boolean))],
      origLang: /manhwa|webtoon/i.test((c.genres || []).map((x) => x.name).join(' ')) ? 'ko' : 'ja',
      url: base() + '/comics/' + id,
      lastAt: c.last_chapter ? Date.parse(c.last_chapter.published_on) : 0,
    };
  }

  function mapChapter(ch) {
    const n = ch.chapter != null ? ch.chapter + (ch.subchapter ? parseFloat('0.' + ch.subchapter) : 0) : null;
    const num = n != null ? String(n) : null;
    return {
      id: ch.url,
      num,
      n,
      title: ch.title || '',
      label: ch.full_title || (num ? 'Chapitre ' + num : 'One-shot'),
      shortLabel: num ? 'Ch. ' + num : ch.full_title || 'One-shot',
      lang: ch.language || 'fr',
      group: (ch.teams || []).filter(Boolean).map((t) => t.name).join(' & ') || 'FMTeam',
      groupId: 'fmteam',
      publishAt: ch.published_on || null,
    };
  }

  let allCache = null;
  async function all() {
    if (allCache && Date.now() - allCache.at < 5 * 60 * 1000) return allCache.list;
    const r = await api('/comics');
    allCache = { list: (r.comics || []).map(mapComic), at: Date.now() };
    return allCache.list;
  }

  const source = {
    id: 'fmteam',
    name: 'FMTeam',
    langs: ['fr'],
    hasTypes: false,
    kinds: [['latest', 'Mis à jour'], ['popular', 'Tout le catalogue']],

    async search(query) {
      const r = await api('/search/' + encodeURIComponent(query));
      const items = (r.comics || []).map(mapComic);
      return { items, total: items.length };
    },
    async list(kind) {
      let items = (await all()).slice();
      if (kind === 'latest') items.sort((a, b) => b.lastAt - a.lastAt);
      else items.sort((a, b) => a.title.localeCompare(b.title, 'fr'));
      return { items, total: items.length };
    },
    async manga(id) {
      const r = await api('/comics/' + encodeURIComponent(id));
      return mapComic(r.comic);
    },
    async chapters(id) {
      const r = await api('/comics/' + encodeURIComponent(id));
      return ((r.comic && r.comic.chapters) || []).map(mapChapter);
    },
    async pages(chapterId) {
      const r = await api(chapterId);
      return { urls: (r.chapter && r.chapter.pages) || [], expires: Infinity };
    },
    chapterUrl: (chapterId) => base() + chapterId,
  };

  MR.sources = MR.sources || {};
  MR.sources.fmteam = source;
})(self);
