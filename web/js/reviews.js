/* Avis publics : une note sur 5 et un commentaire par personne et par série, visibles par tous.
   Stockés dans Firestore (Firebase), sans serveur à entretenir. Les droits sont vérifiés par Google
   d'après firebase/firestore.rules : ce fichier-ci ne fait que les respecter.
   Les messages privés au créateur (MR.contact, en bas) passent par la même base et la même identité.
   L'auteur est un compte anonyme créé à son premier avis : ni nom, ni e-mail, seulement un pseudo. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});

  // Projet Firebase (public, pas un secret). Vide = avis masqués partout.
  const CONFIG = MR.firebase || { project: 'lecteur-manga', key: 'AIzaSyC9EZo3OHcUZFW4PAXfakkqMsqhnb8rOOQ' };

  const DOCS = `projects/${CONFIG.project}/databases/(default)/documents`;
  const API = 'https://firestore.googleapis.com/v1/';
  const HIDE_AT = 3; // signalements avant qu'un avis soit masqué, en attendant la modération
  const PAGE = 30;
  const LIMITS = { name: 20, text: 1000 };

  class ReviewError extends Error {}

  // ---------- Identité anonyme ----------
  // { ids: { uid: { token, at } }, name, nameAt }. Synchronisée avec le reste (sync.js), pour pouvoir
  // modifier ses avis depuis un autre appareil. Deux appareils ont pu en créer chacun une : on garde les deux.
  const who = async () => Object.assign({ ids: {}, name: '', nameAt: 0 }, await MR.kv.get('who'));
  const saveWho = (fn) => MR.kv.atomic((map) => {
    const w = Object.assign({ ids: {}, name: '', nameAt: 0 }, map.get('who'));
    fn(w);
    return { puts: { who: w } };
  }).then(() => { if (MR.onDataChange) MR.onDataChange(); });
  const mainId = (w) => Object.keys(w.ids).sort((a, b) => w.ids[a].at - w.ids[b].at || (a < b ? -1 : 1))[0] || '';

  async function request(url, opts) {
    let res;
    try {
      res = await fetch(url, Object.assign({ cache: 'no-store', signal: AbortSignal.timeout(20000) }, opts));
    } catch (e) {
      throw new ReviewError(navigator.onLine ? 'Le service est injoignable. Réessaie plus tard.' : 'Pas de connexion internet.');
    }
    if (res.ok) return res.json();
    if (res.status === 429) throw new ReviewError("La limite du jour est atteinte. Réessaie demain.");
    throw Object.assign(new ReviewError(`Le service ne répond pas (${res.status}). Réessaie plus tard.`), { status: res.status });
  }
  const post = (url, body, token) => request(url, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, token && { Authorization: 'Bearer ' + token }),
    body: JSON.stringify(body),
  });

  const tokens = new Map(); // uid → jeton valable 1 h
  const remember = (uid, token, seconds) => { tokens.set(uid, { token, exp: Date.now() + (seconds - 60) * 1000 }); return token; };
  async function tokenOf(uid) {
    const t = tokens.get(uid);
    if (t && Date.now() < t.exp) return t.token;
    const r = await post(`https://securetoken.googleapis.com/v1/token?key=${CONFIG.key}`, { grant_type: 'refresh_token', refresh_token: (await who()).ids[uid].token });
    return remember(uid, r.id_token, +r.expires_in);
  }
  let creating = null;
  async function ensureId() {
    const uid = mainId(await who());
    if (uid) return uid;
    if (!creating) {
      creating = (async () => {
        const r = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${CONFIG.key}`, { returnSecureToken: true });
        remember(r.localId, r.idToken, +r.expiresIn);
        await saveWho((w) => { w.ids[r.localId] = { token: r.refreshToken, at: Date.now() }; });
        return r.localId;
      })().finally(() => { creating = null; });
    }
    return creating;
  }

  // ---------- Firestore ----------
  const mangaId = (key) => encodeURIComponent(key); // un identifiant de document ne peut pas contenir « / »
  const reviewPath = (key, uid) => `${DOCS}/mangas/${mangaId(key)}/reviews/${uid}`;
  const reportPath = (key, author, by) => `${DOCS}/reports/${mangaId(key)}~${author}~${by}`;
  const url = (path) => API + path.split('/').map(encodeURIComponent).join('/');

  const toFields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v }]));
  function fromDoc(d) {
    const o = { path: d.name, uid: d.name.split('/').pop() };
    for (const [k, v] of Object.entries(d.fields || {})) o[k] = 'integerValue' in v ? +v.integerValue : 'timestampValue' in v ? v.timestampValue : v.stringValue;
    if (o.score === 0 && !o.text) o.withdrawn = true; // avis retiré par son auteur, voir remove()
    return o;
  }
  const now = (fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' });
  // Chaque écriture date aussi users/{uid} et y nomme ce qu'elle envoie : les règles s'en servent pour imposer
  // un seul envoi à la fois, et un délai entre deux.
  const throttle = (uid, target) => ({ update: { name: `${DOCS}/users/${uid}`, fields: toFields({ target }) }, updateTransforms: [now('lastAt')] });
  async function commit(uid, writes, refusal = 'Envoi refusé. Attends quelques secondes, puis réessaie.') {
    try {
      return await post(`${API}${DOCS}:commit`, { writes }, await tokenOf(uid));
    } catch (e) {
      if (e.status === 403) throw new ReviewError(refusal);
      throw e;
    }
  }
  const query = async (parent, structuredQuery, token) =>
    (await post(`${url(parent)}:runQuery`, { structuredQuery }, token)).filter((r) => r.document).map((r) => fromDoc(r.document));
  const newest = (from, field, limit) => ({ from: [{ collectionId: from }], orderBy: [{ field: { fieldPath: field }, direction: 'DESCENDING' }], limit });

  // Celle de mes identités qui a les droits de modération, ou ''.
  async function adminId() {
    for (const uid of Object.keys((await who()).ids)) {
      try {
        await request(url(`${DOCS}/admins/${uid}`), { headers: { Authorization: 'Bearer ' + (await tokenOf(uid)) } });
        return uid;
      } catch (e) { if (e.status !== 404 && e.status !== 403) throw e; }
    }
    return '';
  }
  const adminCommit = async (writes) => commit(await adminId(), writes);

  MR.reviews = {
    enabled: !!(CONFIG.project && CONFIG.key),
    LIMITS,
    HIDE_AT,
    PAGE,

    // Moyenne et nombre de notes.
    async summary(key) {
      const r = await post(`${url(`${DOCS}/mangas/${mangaId(key)}`)}:runAggregationQuery`, {
        structuredAggregationQuery: {
          structuredQuery: { from: [{ collectionId: 'reviews' }], where: { fieldFilter: { field: { fieldPath: 'score' }, op: 'GREATER_THAN', value: { integerValue: '0' } } } },
          aggregations: [{ alias: 'n', count: {} }, { alias: 'avg', avg: { field: { fieldPath: 'score' } } }],
        },
      });
      const f = r[0].result.aggregateFields;
      return { count: +f.n.integerValue, avg: Number(f.avg.doubleValue ?? f.avg.integerValue ?? 0) };
    },
    // Avis les plus récents, à partir de `after` (date du dernier affiché).
    list(key, after) {
      const q = newest('reviews', 'updatedAt', PAGE);
      if (after) q.startAt = { values: [{ timestampValue: after }], before: false };
      return query(`${DOCS}/mangas/${mangaId(key)}`, q);
    },
    // Mon avis sur cette série, ou null.
    async mine(key) {
      const ids = Object.keys((await who()).ids);
      if (!ids.length) return null;
      const r = await post(`${API}${DOCS}:batchGet`, { documents: ids.map((uid) => reviewPath(key, uid)) });
      const found = r.filter((x) => x.found).map((x) => fromDoc(x.found));
      return found[0] || null;
    },
    myIds: async () => Object.keys((await who()).ids),
    name: async () => (await who()).name,

    // Renvoie un message si l'avis ne peut pas être publié (mêmes règles que firestore.rules).
    check({ name, score, text }) {
      if (name.length < 2) return 'Choisis un pseudo de 2 lettres au moins.';
      if (/[@/<>]/.test(name)) return 'Le pseudo ne peut pas contenir @, /, < ou >.';
      if (!score && !text) return 'Mets une note ou un commentaire.';
      if (/https?:|www\./i.test(name + ' ' + text)) return 'Les liens ne sont pas autorisés.';
      return '';
    },
    async publish(key, { name, score, text }, mine) {
      const uid = mine ? mine.uid : await ensureId();
      const fields = { name, score, text };
      await commit(uid, [
        mine
          ? { update: { name: mine.path, fields: toFields(fields) }, updateMask: { fieldPaths: Object.keys(fields) }, updateTransforms: [now('updatedAt')], currentDocument: { exists: true } }
          : { update: { name: reviewPath(key, uid), fields: toFields(Object.assign({ reports: 0 }, fields)) }, updateTransforms: [now('createdAt'), now('updatedAt')], currentDocument: { exists: false } },
        throttle(uid, `${mangaId(key)}~${uid}`),
      ]);
      await saveWho((w) => { if (w.name !== name) Object.assign(w, { name, nameAt: Date.now() }); });
    },
    // Un avis signalé est vidé au lieu d'être effacé : sinon, le republier remettrait ses signalements à zéro.
    async remove(mine) {
      const [r] = await post(`${API}${DOCS}:batchGet`, { documents: [mine.path] });
      if (!r.found) return;
      if (!fromDoc(r.found).reports) return void await commit(mine.uid, [{ delete: mine.path }]);
      const fields = { name: '', score: 0, text: '' };
      await commit(mine.uid, [
        { update: { name: mine.path, fields: toFields(fields) }, updateMask: { fieldPaths: Object.keys(fields) }, updateTransforms: [now('updatedAt')], currentDocument: { exists: true } },
        throttle(mine.uid, mine.path.split('/').slice(-3).filter((x) => x !== 'reviews').join('~')),
      ]);
    },

    // Avis que j'ai signalés : ils ne s'affichent plus chez moi.
    reported: async () => (await MR.kv.get('reported')) || [],
    async report(key, title, r, reason) {
      const uid = await ensureId();
      await commit(uid, [
        { update: { name: reportPath(key, r.uid, uid), fields: toFields({ manga: key, title: title.slice(0, 200), author: r.uid, name: r.name, score: r.score, text: r.text, reason }) }, updateTransforms: [now('at')], currentDocument: { exists: false } },
        { transform: { document: r.path, fieldTransforms: [{ fieldPath: 'reports', increment: { integerValue: '1' } }] }, currentDocument: { exists: true } },
        throttle(uid, reportPath(key, r.uid, uid).split('/').pop()),
      ]);
      await MR.kv.set('reported', [...(await this.reported()), r.path].slice(-500));
    },

    // ---------- Modération (créateur de l'app) ----------
    isAdmin: async () => !!(await adminId()),
    id: ensureId,
    // Signalements regroupés par avis.
    async reports() {
      const list = await query(DOCS, newest('reports', 'at', 200), await tokenOf(await adminId()));
      const byReview = new Map();
      for (const r of list) {
        // L'avis visé est celui de l'identifiant, vérifié par les règles ; le champ « manga » est libre.
        const [manga, author] = r.uid.split('~');
        const k = `${DOCS}/mangas/${manga}/reviews/${author}`;
        if (!byReview.has(k)) byReview.set(k, Object.assign({}, r, { review: k, reasons: [], paths: [] }));
        byReview.get(k).reasons.push(r.reason);
        byReview.get(k).paths.push(r.path);
      }
      return [...byReview.values()];
    },
    async moderate(item, action) {
      const writes = item.paths.map((p) => ({ delete: p }));
      if (action === 'keep') {
        // Si l'auteur a supprimé son avis entre-temps, il ne reste que les signalements à effacer.
        const [r] = await post(`${API}${DOCS}:batchGet`, { documents: [item.review] });
        if (r.found && fromDoc(r.found).withdrawn) writes.push({ delete: item.review }); // retiré par son auteur
        else if (r.found) writes.push({ update: { name: item.review, fields: toFields({ reports: 0 }) }, updateMask: { fieldPaths: ['reports'] }, currentDocument: { exists: true } });
      } else writes.push({ delete: item.review });
      if (action === 'ban') writes.push({ update: { name: `${DOCS}/bans/${item.author}`, fields: {} }, updateTransforms: [now('at')] });
      return adminCommit(writes);
    },
  };

  // ---------- Messages privés au créateur ----------
  const messagePath = (id) => `${DOCS}/messages/${id}`;
  MR.contact = {
    enabled: MR.reviews.enabled,
    LIMITS: { text: 1500, reply: 100 },
    TOPICS: { probleme: 'Un problème', idee: 'Une idée', question: 'Une question', autre: 'Autre' },

    async send({ topic, text, reply, version }) {
      const uid = await ensureId();
      const id = crypto.randomUUID();
      await commit(uid, [
        { update: { name: messagePath(id), fields: toFields({ author: uid, topic, text, reply, version }) }, updateTransforms: [now('at')], currentDocument: { exists: false } },
        { update: { name: `${DOCS}/contacts/${uid}`, fields: toFields({ message: id }) }, updateTransforms: [now('lastAt')] },
        throttle(uid, id),
      ], 'Envoi refusé. Tu peux envoyer un message toutes les 5 minutes.');
    },

    // Réservé au créateur : les 200 derniers messages, ou null si cet appareil n'a pas les droits.
    async list() {
      const uid = await adminId();
      return uid ? query(DOCS, newest('messages', 'at', 200), await tokenOf(uid)) : null;
    },
    remove: (m, ban) => adminCommit([{ delete: m.path }].concat(ban ? { update: { name: `${DOCS}/bans/${m.author}`, fields: {} }, updateTransforms: [now('at')] } : [])),
  };
})(self);
