/* Synchronisation entre appareils via le compte Google.
   Les données (historique, progression, séries suivies, identité anonyme des avis) sont dans un fichier du Google Drive
   de l'utilisateur, dans l'espace réservé à l'app (appDataFolder) : aucun serveur intermédiaire.
   Chaque appareil fusionne le fichier avec ses données, élément par élément : le plus récent gagne. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});

  // Identifiant client OAuth « Application Web » (public, pas un secret). Vide = connexion désactivée sur le site.
  // L'APK n'en a pas besoin : Google le reconnaît à son nom de paquet et à sa signature.
  const WEB_CLIENT_ID = '';

  const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
  const DRIVE = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const FILE = 'lecteur-manga-sync.json';
  const FORMAT = 1;
  const HISTORY_MAX = 60;
  const TOMB_TTL = 180 * 86400000;
  const PUSH_DELAY = 10000; // envoi après une page lue
  const POLL = 60000; // app ouverte : regarde si un autre appareil a avancé, et réessaie après une panne

  // ---------- Fusion ----------
  const newer = (a, b, at) => {
    if (!a || !b) return a || b;
    const d = at(a) - at(b);
    if (d) return d > 0 ? a : b;
    return stable(a) > stable(b) ? a : b; // égalité : même choix sur tous les appareils
  };
  const pick = (o, fields) => {
    const r = {};
    for (const f of fields) if (o[f] !== undefined && o[f] !== null) r[f] = o[f];
    return r;
  };
  // JSON à clés triées, pour comparer deux états.
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  }
  const mergeMaps = (a = {}, b = {}, fn) => {
    const r = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) r[k] = fn(a[k], b[k]);
    return r;
  };

  // La position et l'état « lu » ont chacun leur date : relire un chapitre ailleurs ne le remet pas en « non lu ».
  function mergeChapter(a, b) {
    if (!a || !b) return pick(a || b, ['page', 'total', 'at', 'read', 'readAt']);
    const pos = newer(a, b, (c) => c.at || 0);
    const readTime = (c) => c.readAt || (c.read ? c.at || 1 : 0);
    const ra = readTime(a);
    const rb = readTime(b);
    const rd = ra === rb ? (a.read ? a : b) : ra > rb ? a : b;
    return Object.assign(pick(pos, ['page', 'total', 'at']), pick(rd, ['read', 'readAt']));
  }
  const mergeProg = (a, b) => ({
    chapters: mergeMaps((a || {}).chapters, (b || {}).chapters, mergeChapter),
    last: newer((a || {}).last, (b || {}).last, (l) => l.at || 0) || null,
  });

  const LIB_FIELDS = ['key', 'source', 'id', 'title', 'cover', 'origLang', 'addedAt', 'lastRead', 'lastReadAt', 'seenAt', 'shelf', 'shelfAt'];
  function mergeLib(a, b) {
    if (!a || !b) return pick(a || b, LIB_FIELDS);
    const top = newer(a, b, (e) => e.lastReadAt || e.addedAt || 0);
    const r = Object.assign({}, pick(top === a ? b : a, LIB_FIELDS), pick(top, LIB_FIELDS));
    r.addedAt = Math.max(a.addedAt || 0, b.addedAt || 0);
    const seen = Math.max(a.seenAt || 0, b.seenAt || 0);
    if (seen) r.seenAt = seen;
    const shelf = newer(a, b, (e) => e.shelfAt || 0);
    if (shelf.shelfAt) Object.assign(r, pick(shelf, ['shelf', 'shelfAt']));
    return r;
  }

  // Identité anonyme des avis publics (reviews.js) : on garde toutes celles créées, et le dernier pseudo choisi.
  const mergeWho = (a = {}, b = {}) => Object.assign(
    { ids: mergeMaps(a.ids, b.ids, (x, y) => newer(x, y, (i) => i.at || 0)) },
    pick(newer(a, b, (w) => w.nameAt || 0), ['name', 'nameAt']),
  );

  function merge(a, b, now = Date.now()) {
    const tombs = {};
    for (const kind of ['lib', 'hist']) {
      tombs[kind] = {};
      const all = mergeMaps((a.tombs || {})[kind], (b.tombs || {})[kind], (x, y) => Math.max(x || 0, y || 0));
      for (const [k, at] of Object.entries(all)) if (now - at < TOMB_TTL) tombs[kind][k] = at;
    }
    const lib = mergeMaps(a.lib, b.lib, mergeLib);
    for (const k of Object.keys(lib)) if ((tombs.lib[k] || 0) >= (lib[k].addedAt || 0) && tombs.lib[k]) delete lib[k];
    const all = mergeMaps(a.hist, b.hist, (x, y) => newer(x, y, (h) => h.at || 0));
    const hist = {};
    Object.values(all)
      .filter((h) => !(tombs.hist[h.key] >= (h.at || 0)))
      .sort((x, y) => (y.at || 0) - (x.at || 0) || (x.key < y.key ? -1 : 1))
      .slice(0, HISTORY_MAX)
      .forEach((h) => { hist[h.key] = h; });
    return { v: FORMAT, lib, hist, prog: mergeMaps(a.prog, b.prog, mergeProg), who: mergeWho(a.who, b.who), tombs };
  }

  // Données locales (IndexedDB) → document synchronisé.
  function toDoc(map) {
    const doc = { v: FORMAT, lib: map.get('library') || {}, hist: {}, prog: {}, who: map.get('who'), tombs: map.get('tombs') || {} };
    for (const h of map.get('history') || []) doc.hist[h.key] = h;
    for (const [k, v] of map) if (String(k).startsWith('prog:')) doc.prog[k.slice(5)] = v;
    return merge(doc, {}); // normalise les champs
  }

  // Fusionne les documents distants dans les données locales. Renvoie le résultat et ce qui a changé ici.
  const applyRemote = (docs) => MR.kv.atomic((map) => {
    const local = toDoc(map);
    const merged = docs.reduce((acc, d) => merge(acc, d), local);
    const puts = {};
    if (stable(merged) !== stable(local)) {
      const cur = map.get('library') || {};
      const lib = {};
      for (const [k, e] of Object.entries(merged.lib)) {
        // Le compteur de nouveaux chapitres reste propre à l'appareil, mais s'efface si la série a été ouverte ailleurs.
        const old = cur[k] || {};
        const opened = Math.max(e.seenAt || 0, e.lastReadAt || 0);
        lib[k] = Object.assign({ newCount: 0 }, old, e);
        if (opened > Math.max(old.seenAt || 0, old.lastUpdate || 0)) lib[k].newCount = 0;
      }
      puts.library = lib;
      puts.history = Object.values(merged.hist).sort((x, y) => (y.at || 0) - (x.at || 0));
      puts.tombs = merged.tombs;
      puts.who = merged.who;
      for (const [k, p] of Object.entries(merged.prog)) if (stable(p) !== stable(local.prog[k])) puts['prog:' + k] = p;
    }
    // Séries dont la dernière lecture vient d'un autre appareil.
    const moved = Object.keys(merged.prog).filter((k) => stable(merged.prog[k].last) !== stable((local.prog[k] || {}).last || null));
    return { puts, merged, moved, changed: Object.keys(puts).length > 0 };
  });

  // ---------- Compte ----------
  const load = () => { try { return JSON.parse(localStorage.getItem('sync')) || {}; } catch (e) { return {}; } };
  let acc = load(); // { connected, email, lastSync, needsLogin, token, exp }
  const save = (patch) => { acc = Object.assign({}, acc, patch); localStorage.setItem('sync', JSON.stringify(acc)); };
  const native = () => MR.net.native;
  let error = '';
  let hooks = {};
  let running = null;
  let signing = false;
  let dirty = true; // des données d'ici n'ont pas encore été envoyées
  let seen = null; // dernier fichier connu { id, version, doc }, pour ne pas le retélécharger s'il n'a pas changé
  let session = 0; // change à la déconnexion : une synchro en cours ne doit plus rien écrire
  const notify = () => { if (hooks.onStatus) hooks.onStatus(); };

  class SyncError extends Error {
    constructor(msg, extra) { super(msg); Object.assign(this, extra); }
  }
  const needsLogin = () => new SyncError('Google demande de confirmer ta connexion.', { needsLogin: true });

  function nativeError(e) {
    const code = String((e && e.code) || '');
    if (code === 'NEEDS_LOGIN') return needsLogin();
    if (code === 'CANCELLED') return new SyncError('Connexion annulée.');
    if (code === 'NOT_CONFIGURED') return new SyncError("La connexion Google n'est pas encore configurée pour cette application (console Google Cloud).");
    if (code === 'NETWORK') return new SyncError('Pas de connexion internet.');
    return new SyncError('Connexion Google impossible' + (e && e.message ? ' (' + e.message + ')' : '') + '.');
  }

  // Site web : bibliothèque officielle Google Identity Services (fenêtre de connexion, jeton valable 1 h).
  let gis = null;
  function loadGis() {
    if (!gis) {
      gis = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.onload = resolve;
        s.onerror = () => { gis = null; s.remove(); reject(new SyncError('Connexion à Google impossible.')); };
        document.head.appendChild(s);
      });
    }
    return gis;
  }
  async function webSignIn() {
    await loadGis();
    // Le site masque sa provenance aux hébergeurs d'images, mais Google doit connaître le site qui se connecte.
    const ref = document.querySelector('meta[name=referrer]');
    const old = ref && ref.content;
    if (ref) ref.content = 'strict-origin-when-cross-origin';
    try {
      const r = await new Promise((resolve, reject) => {
        g.google.accounts.oauth2.initTokenClient({
          client_id: WEB_CLIENT_ID,
          scope: SCOPE,
          login_hint: acc.email || undefined,
          prompt: acc.connected ? '' : 'select_account',
          callback: (x) => (x.error ? reject(new SyncError(x.error === 'access_denied' ? 'Connexion annulée.' : 'Connexion Google refusée (' + x.error + ').')) : resolve(x)),
          error_callback: (x) => reject(new SyncError(x.type === 'popup_failed_to_open' ? 'Autorise les fenêtres pop-up pour te connecter.' : 'Connexion annulée.')),
        }).requestAccessToken();
      });
      if (!g.google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) throw new SyncError("Coche l'accès aux données de l'app pour activer la synchronisation.");
      save({ token: r.access_token, exp: Date.now() + (r.expires_in - 60) * 1000 });
    } finally {
      if (ref) ref.content = old;
    }
  }

  async function getToken() {
    if (native()) {
      if (!MR.native.hasGoogleAuth()) throw new SyncError("Mets l'application à jour pour synchroniser.");
      try { return (await MR.native.googleToken()).token; } catch (e) { throw nativeError(e); }
    }
    if (!acc.token || Date.now() > acc.exp) throw needsLogin();
    return acc.token;
  }
  async function dropToken(token) {
    if (native()) await MR.native.googleClearToken(token).catch(() => {});
    else save({ token: null });
  }

  // ---------- Google Drive ----------
  async function drive(url, opts = {}, retry = true) {
    const token = await getToken();
    let res;
    try {
      res = await fetch(url, Object.assign({}, opts, { cache: 'no-store', signal: AbortSignal.timeout(30000), headers: Object.assign({ Authorization: 'Bearer ' + token }, opts.headers) }));
    } catch (e) {
      throw new SyncError('Google Drive est injoignable. Nouvel essai plus tard.');
    }
    if (res.status === 401) {
      await dropToken(token);
      if (retry) return drive(url, opts, false);
      throw needsLogin();
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      if (/accessNotConfigured|SERVICE_DISABLED/.test(body)) throw new SyncError("L'API Google Drive n'est pas activée dans la console Google Cloud.");
      if (/insufficient/i.test(body)) {
        await dropToken(token);
        throw needsLogin();
      }
      if (/storageQuotaExceeded/.test(body)) throw new SyncError('Ton espace Google Drive est plein.');
      throw new SyncError('Erreur Google Drive (' + res.status + '). Nouvel essai plus tard.', { status: res.status });
    }
    return res;
  }
  const listFiles = async () => {
    const q = new URLSearchParams({ spaces: 'appDataFolder', q: `name='${FILE}'`, orderBy: 'createdTime', fields: 'files(id,version)', pageSize: '20' });
    return (await (await drive(`${DRIVE}/files?${q}`)).json()).files || [];
  };
  async function readFile(id) {
    const text = await (await drive(`${DRIVE}/files/${id}?alt=media`)).text();
    let doc;
    try { doc = JSON.parse(text); } catch (e) { return {}; } // fichier vide ou abîmé : réécrit à partir de cet appareil
    if (doc && doc.v > FORMAT) throw new SyncError("Mets l'application à jour pour synchroniser.");
    return doc || {};
  }
  function writeFile(id, doc) {
    const body = JSON.stringify(doc);
    if (id) return drive(`${UPLOAD}/${id}?uploadType=media&fields=id,version`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    const b = 'lecteur-manga-' + Math.random().toString(36).slice(2);
    const meta = JSON.stringify({ name: FILE, parents: ['appDataFolder'], mimeType: 'application/json' });
    return drive(`${UPLOAD}?uploadType=multipart&fields=id,version`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/related; boundary=' + b },
      body: `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`,
    });
  }

  async function run() {
    const mine = session;
    const alive = () => { if (mine !== session) throw new SyncError('', { stopped: true }); };
    const files = await listFiles();
    alive();
    const known = files.length === 1 && seen && seen.id === files[0].id && seen.version === files[0].version;
    if (known && !dirty) return;
    const docs = known ? [seen.doc] : await Promise.all(files.map((f) => readFile(f.id)));
    alive();
    dirty = false;
    const r = await applyRemote(docs);
    if (r.changed && hooks.onSynced) hooks.onSynced(r.moved);
    if (!files.length || files.length > 1 || stable(r.merged) !== stable(docs[0])) {
      alive();
      const f = await (await writeFile(files.length ? files[0].id : null, r.merged)).json();
      alive();
      seen = { id: f.id, version: f.version, doc: r.merged };
      // Deux appareils connectés en même temps ont pu créer chacun un fichier : on n'en garde qu'un.
      for (const f of files.slice(1)) await drive(`${DRIVE}/files/${f.id}`, { method: 'DELETE' }).catch(() => {});
    } else seen = { id: files[0].id, version: files[0].version, doc: docs[0] };
    alive();
    if (!acc.email) {
      const u = await drive(`${DRIVE}/about?fields=user(emailAddress)`).then((x) => x.json()).catch(() => null);
      alive();
      if (u && u.user) save({ email: u.user.emailAddress });
    }
  }

  let timer = null;
  let timerAt = 0;
  function soon(ms = PUSH_DELAY) {
    if (!acc.connected || acc.needsLogin) return;
    if (document.hidden) ms = Math.min(ms, 200); // l'app peut être fermée d'un instant à l'autre
    const at = Date.now() + ms;
    if (timer && timerAt <= at) return; // déjà prévu plus tôt
    clearTimeout(timer);
    timerAt = at;
    timer = setTimeout(() => { timer = null; now(); }, ms);
  }

  function now() {
    if (!acc.connected) return Promise.resolve();
    if (running) { soon(1000); return running; }
    clearTimeout(timer);
    timer = null;
    const mine = session;
    running = run()
      .then(() => { error = ''; save({ lastSync: Date.now(), needsLogin: false }); })
      .catch((e) => {
        if (e.stopped || mine !== session) return;
        dirty = true;
        if (!(e instanceof SyncError)) console.error('sync', e);
        error = e instanceof SyncError ? e.message : 'Synchronisation impossible.';
        if (e.needsLogin) save({ needsLogin: true });
      })
      .finally(() => { running = null; notify(); });
    notify();
    return running;
  }

  MR.sync = {
    merge,
    stable,
    state: () => ({
      available: native() ? MR.native.hasGoogleAuth() : !!WEB_CLIENT_ID,
      connected: !!acc.connected,
      email: acc.email || '',
      lastSync: acc.lastSync || 0,
      needsLogin: !!(acc.connected && acc.needsLogin),
      busy: signing || !!running,
      error,
    }),
    now,
    soon,
    // Laisse une synchro en cours se terminer, sans bloquer la lecture si le réseau est lent.
    settle: (ms) => (running ? Promise.race([running, new Promise((r) => setTimeout(r, ms))]) : Promise.resolve()),
    async signIn() {
      if (signing) return;
      signing = true;
      error = '';
      notify();
      try {
        if (native()) {
          const r = await MR.native.googleSignIn().catch((e) => { throw nativeError(e); });
          save({ email: r.email || '' });
        } else await webSignIn();
        save({ connected: true, needsLogin: false });
      } catch (e) {
        error = e instanceof SyncError ? e.message : 'Connexion Google impossible.';
        MR.toast(error);
        return;
      } finally {
        signing = false;
        notify();
      }
      await now();
      if (!error) MR.toast('Lecture synchronisée.');
      if (MR.route().name === 'library') MR.rerender();
    },
    async signOut() {
      session++;
      dirty = true;
      seen = null;
      clearTimeout(timer);
      timer = null;
      error = '';
      acc = {};
      localStorage.removeItem('sync');
      if (native() && MR.native.hasGoogleAuth()) await MR.native.googleSignOut().catch(() => {});
      notify();
    },
    start(h) {
      hooks = h;
      MR.onDataChange = () => { dirty = true; soon(); };
      now();
      // Retour dans l'app : récupère ce qui a été lu ailleurs. Mise en arrière-plan : envoie tout de suite.
      let lastResume = 0;
      MR.native.onResume(() => {
        if (acc.needsLogin || Date.now() - lastResume < 3000) return;
        lastResume = Date.now();
        now();
      });
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) return;
        MR.reader.flush();
        if (dirty && !acc.needsLogin) now();
      });
      g.addEventListener('online', () => { if (!acc.needsLogin) now(); });
      setInterval(() => { if (!document.hidden && navigator.onLine && !acc.needsLogin && !running) now(); }, POLL);
      // Site : prépare la connexion, pour que la fenêtre Google s'ouvre dès le toucher.
      if (!native() && WEB_CLIENT_ID && (!acc.connected || acc.needsLogin)) loadGis().catch(() => {});
    },
  };
})(self);
