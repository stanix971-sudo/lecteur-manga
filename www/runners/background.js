// Tâche de fond Android (Capacitor Background Runner) :
// vérifie les nouveaux chapitres des séries suivies, même quand l'app est fermée.
const API = 'https://api.mangadex.org';
const UA = 'LecteurManga/1.0 (Android; app perso)';

function kvGet(key, def) {
  try {
    const r = CapacitorKV.get(key);
    const v = r && typeof r === 'object' ? r.value : r;
    return v ? JSON.parse(v) : def;
  } catch (e) {
    return def;
  }
}
function kvSet(key, val) {
  CapacitorKV.set(key, JSON.stringify(val));
}

// L'app envoie la liste des séries suivies et les langues.
addEventListener('syncState', (resolve, reject, args) => {
  try {
    const prev = kvGet('state', {});
    const st = Object.assign({}, prev, args || {});
    if (!prev.lastCheck && args && args.lastCheck) st.lastCheck = args.lastCheck;
    if (prev.lastCheck) st.lastCheck = Math.max(prev.lastCheck, (args && args.lastCheck) || 0);
    kvSet('state', st);
    resolve();
  } catch (e) {
    reject(e);
  }
});

// L'app récupère les chapitres trouvés en arrière-plan.
addEventListener('drainFound', (resolve) => {
  const found = kvGet('found', []);
  kvSet('found', []);
  resolve({ found });
});

addEventListener('checkUpdates', async (resolve, reject) => {
  try {
    const st = kvGet('state', null);
    if (!st || !st.enabled || !st.series || !st.series.length) return resolve();
    const now = Date.now();
    const urls = st.sourceUrls || {};
    const since = new Date((st.lastCheck || now) - 3600 * 1000).toISOString().slice(0, 19);
    const notified = kvGet('notified', []);
    const known = new Set(notified);
    const byId = {};
    const md = st.series.filter((s) => !s.source || s.source === 'mangadex');
    md.forEach((s) => (byId[s.id] = s));
    const fresh = [];
    // Un numéro n'est annoncé qu'une fois par manga, même s'il sort sur plusieurs sources, et seulement s'il dépasse le dernier lu.
    const isNew = (s, num) => {
      const n = parseFloat(num);
      if (isNaN(n)) return true;
      if (s.reached != null && n <= s.reached) return false;
      const k = (s.manga || s.key) + '#' + n;
      if (known.has(k)) return false;
      known.add(k);
      return true;
    };

    for (let i = 0; i < md.length; i += 100) {
      const ids = md.slice(i, i + 100).map((s) => s.id);
      const q = [];
      ids.forEach((id) => q.push('manga[]=' + id));
      (st.langs || ['fr', 'en']).forEach((l) => q.push('translatedLanguage[]=' + encodeURIComponent(l)));
      ['safe', 'suggestive', 'erotica', 'pornographic'].forEach((r) => q.push('contentRating[]=' + r));
      q.push('publishAtSince=' + since, 'order[publishAt]=desc', 'limit=100', 'includeExternalUrl=0', 'includes[]=scanlation_group');
      const res = await fetch(API + '/chapter?' + q.join('&'), { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      for (const c of data.data || []) {
        const m = (c.relationships || []).find((r) => r.type === 'manga');
        const g = (c.relationships || []).find((r) => r.type === 'scanlation_group');
        const s = m && byId[m.id];
        const at = Date.parse(c.attributes.publishAt);
        if (!s || known.has(c.id) || at <= (s.addedAt || 0)) continue;
        known.add(c.id);
        const num = c.attributes.chapter;
        if (!isNew(s, num)) continue;
        fresh.push({
          key: 'mangadex:' + m.id,
          mangaId: s.manga || s.key,
          chapterId: c.id,
          num,
          label: (num ? 'Ch. ' + num : 'One-shot') + (c.attributes.title ? ' – ' + c.attributes.title : ''),
          shortLabel: num ? 'Ch. ' + num : 'One-shot',
          lang: c.attributes.translatedLanguage,
          group: g && g.attributes ? g.attributes.name : '',
          at,
          title: s.title,
        });
      }
    }

    // FMTeam : liste des chapitres via l'API, comparée à la précédente.
    for (const s of st.series.filter((x) => x.source === 'fmteam')) {
      try {
        const base = (urls.fmteam || 'https://fmteam.fr').replace(/\/+$/, '');
        const res = await fetch(base + '/api/comics/' + encodeURIComponent(s.id), { headers: { Accept: 'application/json' } });
        if (!res.ok) continue;
        const data = await res.json();
        const chs = (data.comic && data.comic.chapters) || [];
        const kkey = 'bg-known:' + s.key;
        const prev = kvGet(kkey, null);
        if (prev) {
          const set = new Set(prev);
          chs.filter((c) => !set.has(c.url) && !known.has(c.url)).forEach((c) => {
            known.add(c.url);
            const num = c.chapter != null ? String(c.chapter + (c.subchapter ? parseFloat('0.' + c.subchapter) : 0)) : null;
            if (!isNew(s, num)) return;
            fresh.push({ key: s.key, chapterId: c.url, num, label: c.full_title || ('Chapitre ' + num), shortLabel: num ? 'Ch. ' + num : 'Nouveau', lang: 'fr', group: 'FMTeam', at: now, force: true, title: s.title, mangaId: s.manga || s.key });
          });
        }
        kvSet(kkey, chs.map((c) => c.url));
      } catch (e) { /* site indisponible */ }
    }

    // Anime-Sama : nombre de chapitres par œuvre.
    for (const s of st.series.filter((x) => x.source === 'animesama')) {
      for (const title of s.oeuvres || []) {
        try {
          let base = (urls.animesama || '').trim().replace(/\/+$/, '');
          // anime-sama.to a déménagé sur anime-sama.tv le 13/12/2026.
          if (!base || /^https?:\/\/(www\.)?anime-sama\.(to|fr|org|si|eu)$/i.test(base)) base = 'https://anime-sama.tv';
          const res = await fetch(base + '/s2/scans/get_nb_chap_et_img.php?oeuvre=' + encodeURIComponent(title), { headers: { Referer: base + '/', 'X-Requested-With': 'XMLHttpRequest' } });
          if (!res.ok) continue;
          const counts = await res.json();
          const total = Object.keys(counts || {}).length;
          const ckey = 'bg-count:' + s.key + ':' + title;
          const prev = kvGet(ckey, null);
          if (prev != null && total > prev) {
            for (let i = prev + 1; i <= total; i++) {
              const id = title + '|' + i;
              if (known.has(id)) continue;
              known.add(id);
              fresh.push({ key: s.key, chapterId: id, num: null, label: 'Nouveau chapitre', shortLabel: 'Nouveau chapitre', lang: 'fr', group: 'Anime-Sama', at: now, force: true, title: s.title, mangaId: s.manga || s.key });
            }
          }
          kvSet(ckey, total);
        } catch (e) { /* site indisponible */ }
      }
    }

    if (fresh.length) {
      // Une notification par série (un seul chapitre par numéro).
      const perSeries = {};
      fresh.forEach((f) => {
        const p = (perSeries[f.mangaId] = perSeries[f.mangaId] || { title: f.title, nums: [] });
        if (p.nums.indexOf(f.shortLabel) < 0) p.nums.push(f.shortLabel);
      });
      const notes = Object.keys(perSeries).map((id, i) => ({
        id: (now % 100000) * 10 + i,
        title: perSeries[id].title,
        body: 'Nouveau : ' + perSeries[id].nums.slice(0, 3).join(', ') + (perSeries[id].nums.length > 3 ? '…' : ''),
        scheduleAt: new Date(now + 1000),
      }));
      CapacitorNotifications.schedule(notes);
      kvSet('found', kvGet('found', []).concat(fresh).slice(-300));
      kvSet('notified', Array.from(known).slice(-2000));
    }
    st.lastCheck = now;
    kvSet('state', st);
    resolve();
  } catch (e) {
    console.error('checkUpdates', e);
    reject(e);
  }
});
