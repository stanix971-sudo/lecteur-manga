/* Intégration avec l'application Android (Capacitor). Sans effet dans un navigateur. */
(function (g) {
  'use strict';
  const MR = (g.MR = g.MR || {});
  const REPO = 'stanix971-sudo/lecteur-manga';
  const RUNNER = 'com.lecteurmanga.check';
  const Cap = g.Capacitor;
  const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const P = (name) => (native && Cap.Plugins && Cap.Plugins[name]) || null;

  let wakeLock = null;

  MR.native = {
    isNative: native,
    REPO,
    apkUrl: `https://github.com/${REPO}/releases/latest/download/lecteur-manga.apk`,

    async enterFullscreen() {
      const im = P('Immersive');
      if (im) return im.enter().catch(() => {});
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        try { await el.requestFullscreen({ navigationUI: 'hide' }); } catch (e) { /* geste requis */ }
      }
    },
    async exitFullscreen() {
      const im = P('Immersive');
      if (im) return im.exit().catch(() => {});
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    },
    async keepAwake(on) {
      const im = P('Immersive');
      if (im) return im.keepAwake({ on: !!on }).catch(() => {});
      try {
        if (on && 'wakeLock' in navigator && !wakeLock) {
          wakeLock = await navigator.wakeLock.request('screen');
          wakeLock.addEventListener('release', () => (wakeLock = null));
        } else if (!on && wakeLock) {
          await wakeLock.release();
          wakeLock = null;
        }
      } catch (e) { /* non supporté */ }
    },

    // Boutons de volume pour tourner les pages (APK avec cette fonction seulement).
    hasVolumeKeys() {
      const h = native && (Cap.PluginHeaders || []).find((x) => x.name === 'Immersive');
      return !!(h && h.methods.some((m) => m.name === 'volumeKeys'));
    },
    volumeKeys(on) {
      if (this.hasVolumeKeys()) P('Immersive').volumeKeys({ on: !!on }).catch(() => {});
    },
    onVolume(handler) {
      if (this.hasVolumeKeys()) P('Immersive').addListener('volume', (e) => handler(e.dir));
    },

    openExternal(url) {
      if (!/^https?:\/\//i.test(url)) return; // l'adresse vient du site source
      const b = P('Browser');
      if (b) return b.open({ url });
      window.open(url, '_blank', 'noopener');
    },

    async appInfo() {
      const app = P('App');
      if (!app) return null;
      try { return await app.getInfo(); } catch (e) { return null; }
    },

    // Vérifie s'il existe un APK plus récent sur GitHub.
    // Mise à jour dans l'app (APK 1.0.12 et plus) : téléchargement en arrière-plan puis installation.
    hasUpdater: () => !!P('Updater'),
    async updaterStatus(build) {
      return P('Updater').status({ build });
    },
    // Lance le téléchargement par le gestionnaire de téléchargements d'Android.
    async downloadUpdate(url, build) {
      return P('Updater').download({ url, build });
    },
    // Ouvre les téléchargements d'Android, où l'on touche l'APK pour l'installer.
    async openDownloads() {
      return P('Updater').openDownloads();
    },

    async checkApkUpdate() {
      const info = await this.appInfo();
      if (!info) return null;
      const rel = await MR.net.json(`https://api.github.com/repos/${REPO}/releases/latest`);
      const m = /(\d+)$/.exec(rel.tag_name || '');
      const latest = m ? parseInt(m[1], 10) : 0;
      const current = parseInt(info.build, 10) || 0;
      const asset = (rel.assets || []).find((a) => /\.apk$/.test(a.name));
      return {
        current: info.version,
        currentBuild: current,
        latest: rel.tag_name,
        available: latest > current,
        latestBuild: latest,
        url: asset ? asset.browser_download_url : this.apkUrl,
        notes: rel.body || '',
      };
    },

    // Envoie la bibliothèque à la tâche de fond qui vérifie les nouveaux chapitres.
    async syncBackground() {
      const br = P('BackgroundRunner');
      if (!br) return;
      const s = MR.settings.get();
      await MR.groups.ready;
      const lib = await MR.library.all();
      const series = [];
      for (const [x] of MR.groups.cluster(Object.values(lib))) {
        // Le manga suivi, sur chacune des sources que la tâche de fond sait lire.
        const reached = await MR.groups.reached(x.key);
        const members = MR.groups.members(x.key);
        for (const m of members.length ? members : [x]) {
          if (!['mangadex', 'fmteam', 'animesama'].includes(m.source)) continue;
          const e = { source: m.source, key: m.key, id: m.id, manga: x.key, reached, title: x.title, addedAt: x.addedAt };
          if (m.source === 'animesama') {
            // Titres des « œuvres » (une par version de scan) déduits des chapitres connus.
            const known = (await MR.kv.get('known:' + m.key)) || [];
            e.oeuvres = [...new Set(known.map((id) => id.slice(0, id.lastIndexOf('|'))))].filter(Boolean);
          }
          series.push(e);
        }
      }
      const lastCheck = (await MR.kv.get('lastCheck')) || Date.now();
      try {
        await br.dispatchEvent({
          label: RUNNER,
          event: 'syncState',
          details: { series, langs: s.langs, enabled: !!s.notifications, lastCheck, sourceUrls: s.sourceUrls || {} },
        });
      } catch (e) { console.warn('syncBackground', e); }
    },

    // Récupère les chapitres trouvés par la tâche de fond pendant que l'app était fermée.
    async pullBackground() {
      const br = P('BackgroundRunner');
      if (!br) return [];
      try {
        const r = await br.dispatchEvent({ label: RUNNER, event: 'drainFound', details: {} });
        return (r && r.found) || [];
      } catch (e) { return []; }
    },

    // Traduction hors ligne des pages (Google ML Kit, app Android uniquement)
    canTranslate() {
      return !!P('Translator');
    },
    async prepareTranslation(from, to) {
      return P('Translator').prepare({ from, to });
    },
    async translateImage(base64, from, to) {
      return P('Translator').translateImage({ image: base64, from, to });
    },

    // Compte Google (APK avec le module GoogleAuth) : le jeton d'accès est géré par les services Google Play.
    hasGoogleAuth: () => !!P('GoogleAuth'),
    googleSignIn: () => P('GoogleAuth').signIn(),
    googleToken: () => P('GoogleAuth').token(),
    googleClearToken: (token) => P('GoogleAuth').clearToken({ token }),
    googleSignOut: () => P('GoogleAuth').signOut(),

    async requestNotifications() {
      const br = P('BackgroundRunner');
      if (br) {
        try { await br.requestPermissions({ apis: ['notifications'] }); } catch (e) { /* ignoré */ }
        return true;
      }
      if ('Notification' in g && Notification.permission === 'default') {
        return (await Notification.requestPermission()) === 'granted';
      }
      return 'Notification' in g && Notification.permission === 'granted';
    },

    onBack(handler) {
      const app = P('App');
      if (app) app.addListener('backButton', handler);
    },
    exitApp() {
      const app = P('App');
      if (app) app.exitApp();
    },
    onResume(handler) {
      const app = P('App');
      if (app) app.addListener('resume', handler);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) handler(); });
    },
  };
})(self);
