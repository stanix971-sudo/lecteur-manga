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
    const since = new Date((st.lastCheck || now) - 3600 * 1000).toISOString().slice(0, 19);
    const notified = kvGet('notified', []);
    const known = new Set(notified);
    const byId = {};
    st.series.forEach((s) => (byId[s.id] = s));
    const fresh = [];

    for (let i = 0; i < st.series.length; i += 100) {
      const ids = st.series.slice(i, i + 100).map((s) => s.id);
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
        fresh.push({
          mangaId: m.id,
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
