/* Regroupe un même manga présent sur plusieurs sources, d'après son titre (et ses autres titres connus).
   Un groupe contient au plus une série par source. Il reste sur cet appareil : il se retrouve tout seul ailleurs. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  const DAY = 86400000;
  const MAX_GROUPS = 500;

  // Titres comparés sans accents, ponctuation ni majuscules.
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/\s*[([](manga|manhwa|manhua|webtoon|scan|vf)[)\]]\s*$/, '').replace(/[^\p{L}\p{N}]+/gu, '');
  const titlesOf = (m) => [m.title, ...(m.altTitles || [])].filter(Boolean);
  const namesOf = (m) => new Set(titlesOf(m).map(norm).filter(Boolean));
  const sourceOf = (key) => key.slice(0, key.indexOf(':'));
  const langsOf = (m) => m.availableLangs || (MR.sources[m.source] || {}).langs || m.langs || [];
  const member = (m) => ({ key: m.key, source: m.source, id: m.id, title: m.title, cover: m.cover || '', langs: langsOf(m) });
  // MangaDex garde la fiche de séries dont tous les chapitres ont été retirés.
  const readable = (m) => m.source !== 'mangadex' || langsOf(m).length > 0;

  let data = {}; // numéro du groupe → { members: { clé: série }, no: { clé écartée: 1 }, at, failed }
  let byKey = new Map();
  const index = () => {
    byKey = new Map();
    for (const [gid, gr] of Object.entries(data)) for (const k of Object.keys(gr.members)) byKey.set(k, gid);
  };
  const ready = MR.kv.get('groups').then((d) => { data = d || {}; index(); }).catch(() => {});
  function save() {
    const ids = Object.keys(data);
    if (ids.length > MAX_GROUPS) {
      ids.sort((a, b) => (data[a].used || 0) - (data[b].used || 0)).slice(0, ids.length - MAX_GROUPS).forEach((id) => delete data[id]);
      index();
    }
    return MR.kv.set('groups', data).catch(() => {});
  }

  const groupOf = (key) => data[byKey.get(key)] || null;
  const members = (key) => { const gr = groupOf(key); return gr ? Object.values(gr.members).filter((m) => MR.sources[m.source]) : []; };
  const excluded = (a, b) => !!(((groupOf(a) || {}).no || {})[b] || ((groupOf(b) || {}).no || {})[a]);

  // Ajoute la série m au groupe de la série key. Faux si elle ne peut pas y entrer.
  function join(key, m) {
    const gr = groupOf(key);
    if (!gr || !readable(m)) return false;
    if (gr.members[m.key]) return true;
    const other = groupOf(m.key);
    const added = other ? Object.values(other.members) : [member(m)];
    for (const a of added) {
      for (const b of Object.values(gr.members)) if (a.source === b.source || excluded(a.key, b.key)) return false;
    }
    if (other) {
      delete data[byKey.get(m.key)];
      gr.no = Object.assign({}, other.no, gr.no);
    }
    added.forEach((a) => (gr.members[a.key] = a));
    gr.members[m.key] = member(m);
    index();
    return true;
  }

  // Séries déjà rapprochées dans Explorer : leurs sources s'affichent sans nouvelle recherche.
  const hints = new Map();
  const hint = (cluster) => { if (cluster.length > 1) cluster.forEach((m) => hints.set(m.key, cluster)); };

  // Enregistre la série affichée et son groupe.
  async function open(m) {
    await ready;
    if (!groupOf(m.key)) {
      data[m.key + '#' + Date.now()] = { members: { [m.key]: member(m) }, at: 0 };
      index();
    }
    const gr = groupOf(m.key);
    gr.used = Date.now();
    const old = gr.members[m.key];
    gr.members[m.key] = member(m);
    if (!gr.members[m.key].langs.length) gr.members[m.key].langs = old.langs; // fiche incomplète : site indisponible
    (hints.get(m.key) || []).forEach((x) => join(m.key, x));
    await save();
    return members(m.key);
  }

  // Vrai si les autres sources n'ont pas été cherchées depuis longtemps.
  const stale = (key) => { const gr = groupOf(key); return !gr || Date.now() - (gr.at || 0) >= (gr.failed ? 1 : 7) * DAY; };

  // Cherche la série sur les autres sources. onFound est appelé à chaque source trouvée.
  const running = new Map();
  function find(m, { force = false, onFound = () => {} } = {}) {
    if (running.has(m.key)) return running.get(m.key);
    const p = search(m, force, onFound).finally(() => running.delete(m.key));
    running.set(m.key, p);
    return p;
  }
  async function search(m, force, onFound) {
    const before = await open(m);
    if (!force && !stale(m.key)) return;
    const names = namesOf(m);
    before.forEach((x) => names.add(norm(x.title)));
    const titles = titlesOf(m);
    const found = []; // résultats reçus de toutes les sources
    const failed = new Set();
    const asked = new Set();
    const missing = () => Object.keys(MR.sources).filter((id) => !failed.has(id) && !members(m.key).some((x) => x.source === id));

    // Une série trouvée peut apporter d'autres titres (japonais, français…) : on recompare alors tout.
    const matched = new Set();
    function match() {
      let more = true;
      while (more) {
        more = false;
        for (const x of found) {
          if (matched.has(x.key) || x.key === m.key || excluded(m.key, x.key) || ![...namesOf(x)].some((n) => names.has(n))) continue;
          matched.add(x.key);
          namesOf(x).forEach((n) => names.add(n));
          titles.push(...titlesOf(x));
          if (join(m.key, x)) onFound();
          more = true;
        }
      }
    }
    async function round(q) {
      asked.add(norm(q));
      await Promise.all(missing().map(async (id) => {
        try {
          const r = await MR.sources[id].search(q, { offset: 0, anyLang: true });
          found.push(...r.items.filter((x) => x && x.key));
          match();
        } catch (e) { failed.add(id); }
      }));
    }
    if (!norm(m.title)) return;
    await round(m.title.replace(/[’‘]/g, "'"));
    for (let i = 0; i < 2 && missing().length; i++) {
      const next = titles.find((t) => /[a-z]{3}/i.test(t) && !asked.has(norm(t)));
      if (!next) break;
      await round(next.replace(/[’‘]/g, "'"));
    }
    const gr = groupOf(m.key);
    if (!gr) return;
    gr.at = Date.now();
    gr.failed = failed.size;
    await save();
  }

  // « Ce n'est pas le même manga » : la série key quitte le groupe et n'y reviendra pas.
  async function split(key) {
    await ready;
    const gr = groupOf(key);
    if (!gr) return;
    const m = gr.members[key];
    delete gr.members[key];
    gr.no = Object.assign({}, gr.no, { [key]: 1 });
    data[key + '#' + Date.now()] = { members: { [key]: m }, no: Object.fromEntries(Object.keys(gr.members).map((k) => [k, 1])), at: 0 };
    hints.forEach((c, k) => { if (c.some((x) => x.key === key)) hints.delete(k); });
    index();
    await save();
  }

  // Range une liste de séries en paquets : un paquet par manga, dans l'ordre d'arrivée.
  function cluster(items) {
    const out = [];
    const at = new Map(); // titre ou groupe → paquets
    for (const m of items) {
      const src = m.source || sourceOf(m.key);
      const tags = [...namesOf(m)];
      if (byKey.has(m.key)) tags.push('#' + byKey.get(m.key));
      const fits = (c) => c.every((x) => (x.source || sourceOf(x.key)) !== src && !excluded(x.key, m.key));
      let c = tags.flatMap((t) => at.get(t) || []).find(fits);
      if (c) c.push(m);
      else out.push((c = [m]));
      for (const t of tags) {
        if (!at.has(t)) at.set(t, []);
        if (!at.get(t).includes(c)) at.get(t).push(c);
      }
    }
    return out;
  }

  // ---------- Suivi et progression communs au groupe ----------
  // Séries suivies de ce manga, celle demandée d'abord.
  async function followed(key) {
    await ready;
    const lib = await MR.library.all();
    return [key, ...members(key).map((m) => m.key).filter((k) => k !== key)].filter((k) => lib[k]);
  }
  // Numéros des chapitres : les identifiants changent d'une source à l'autre, pas les numéros.
  async function remember(key, list) {
    await ready;
    if (members(key).length < 2) return;
    await MR.kv.set('nums:' + key, Object.fromEntries(list.filter((c) => c.n != null).map((c) => [c.id, c.n])));
  }
  // Ce qui a été lu sur les autres sources : { read: numéros lus, last: { n, done, at } }.
  async function elsewhere(key) {
    await ready;
    const read = new Set();
    let last = null;
    for (const m of members(key)) {
      if (m.key === key) continue;
      const [prog, nums] = await Promise.all([MR.progress.get(m.key), MR.kv.get('nums:' + m.key)]);
      for (const [id, c] of Object.entries(prog.chapters)) if (c.read && nums && nums[id] != null) read.add(nums[id]);
      const l = prog.last;
      const n = l ? parseFloat(l.num) : NaN;
      if (isNaN(n)) continue;
      const done = !!(prog.chapters[l.chapterId] || {}).read;
      if (done) read.add(n);
      if (!last || l.at > last.at) last = { n, done, at: l.at };
    }
    return { read, last };
  }

  // Plus grand numéro lu, toutes sources confondues (null si le manga n'a jamais été lu).
  async function reached(key) {
    await ready;
    const nums = [];
    for (const k of new Set([key, ...members(key).map((m) => m.key)])) {
      const [prog, map] = await Promise.all([MR.progress.get(k), MR.kv.get('nums:' + k)]);
      if (prog.last) nums.push(parseFloat(prog.last.num));
      for (const [id, c] of Object.entries(prog.chapters)) if (c.read && map && map[id] != null) nums.push(map[id]);
    }
    const ok = nums.filter((n) => !isNaN(n));
    return ok.length ? Math.max(...ok) : null;
  }

  MR.groups = { ready, stale, reached, open, find, split, hint, cluster, members, followed, remember, elsewhere, langsOf, searching: (key) => running.has(key) };
})(self);
