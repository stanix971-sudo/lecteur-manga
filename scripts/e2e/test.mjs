// Tests de bout en bout sur un émulateur Android (lancés par GitHub Actions).
// Pilote la vraie application via le WebView (Playwright) et écrit un rapport lisible.
import { _android as android } from 'playwright';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const PKG = 'com.lecteurmanga.app';
const results = [];
const log = (...a) => console.log('[e2e]', ...a);
const ok = (name, info = '') => { results.push(['OK', name, info]); log('OK  ', name, info); };
const ko = (name, info = '') => { results.push(['ÉCHEC', name, info]); log('FAIL', name, info); };
// Sites qui refusent les machines de test (protection anti-robot) : signalés sans faire échouer les tests.
const warn = (name, info = '') => { results.push(['AVERT', name, info]); log('WARN', name, info); };
const MAYBE_BLOCKED = new Set(['sushiscan', 'mangascantrad', 'mangasorigines', 'thunderscans', 'ninkocomics', 'mangabuddy']);
fs.mkdirSync('e2e-out', { recursive: true });
// Surveillance quotidienne des sources : on s'arrête après le test des sources.
const SOURCES_ONLY = process.env.SOURCES_ONLY === '1';
async function finish() {
  try { await device.close(); } catch (e) { /* déjà fermé */ }
  const report = results.map(([s, n, i]) => `${s.padEnd(6)} ${n}${i ? ' — ' + i : ''}`).join('\n');
  fs.writeFileSync('e2e-out/rapport.txt', report + '\n');
  fs.writeFileSync('e2e-out/rapport.json', JSON.stringify(results.map(([etat, nom, info]) => ({ etat, nom, info })), null, 2));
  console.log('\n===== RAPPORT =====\n' + report + '\n===================');
  process.exit(results.some(([s]) => s === 'ÉCHEC') ? 1 : 0);
}

const [device] = await android.devices();
log('appareil', device.model(), device.serial());

async function connect() {
  const webview = await device.webView({ pkg: PKG }, { timeout: 120000 });
  const page = await webview.page();
  // Le waitForFunction de Playwright passe par eval(), que la politique de sécurité de l'app interdit : même attente avec evaluate().
  page.waitForFunction = async (fn, arg, { timeout = 30000 } = {}) => {
    for (const end = Date.now() + timeout; ; ) {
      if (await page.evaluate(fn, arg)) return;
      if (Date.now() > end) throw new Error('délai dépassé : ' + String(fn).slice(0, 120));
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  await page.waitForFunction(() => window.MR && window.MR.settings && window.MR.reader, null, { timeout: 120000 });
  return page;
}

let page = await connect();
const env = await page.evaluate(() => ({ native: MR.net.native, translate: MR.native.canTranslate(), ua: navigator.userAgent, url: location.href }));
log('environnement', JSON.stringify(env));
env.native ? ok('Application native détectée') : ko('Application native détectée');
env.translate ? ok('Module de traduction présent') : ko('Module de traduction présent');

const withTimeout = (p, ms, label) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('délai dépassé : ' + label)), ms))]);

// 1. Sources : liste -> fiche -> chapitres -> pages -> première image
const sources = ['mangadex', 'animesama', 'fmteam', 'asura', 'sushiscan', 'mangascantrad', 'mangasorigines', 'poseidon', 'kingofshojo', 'thunderscans', 'ninkocomics', 'mangabuddy'];
const englishChapters = [];
// Un site peut être lent ou l'émulateur perdre le réseau un instant : chaque source a droit à un second essai.
async function testSource(s) {
  return withTimeout(page.evaluate(async (s) => {
      await MR.settings.set({ langs: ['fr', 'en'] });
      const so = MR.sources[s];
      const kind = so.kinds.find(([k]) => k === 'popular') ? 'popular' : so.kinds[0][0];
      const list = await so.list(kind, { offset: 0 });
      const out = { list: list.items.length, tried: [] };
      for (const m0 of list.items.slice(0, 4)) {
        const m = await so.manga(m0.id);
        const chs = await so.chapters(m0.id);
        out.tried.push(`${m.title} (${chs.length} ch.)`);
        if (!chs.length) continue;
        const c = chs[chs.length - 1];
        const pages = await so.pages(c.id, false);
        const blobUrl = await MR.net.image(pages.urls[0], {
          headers: so.imageHeaders ? so.imageHeaders() : undefined,
          transform: so.transform ? so.transform(pages.meta && pages.meta[0]) : null,
        });
        const blob = await (await fetch(blobUrl)).blob();
        const en = chs.filter((x) => x.lang === 'en').slice(-1)[0];
        return Object.assign(out, { title: m.title, chapters: chs.length, pages: pages.urls.length, image: blob.size, type: blob.type, mangaId: m0.id, en: en ? en.id : null });
      }
      return out;
    }, s), 150000, s);
}
for (const s of sources) {
  try {
    let r;
    try {
      r = await testSource(s);
      if (!(r.image > 1000)) throw new Error(JSON.stringify(r));
    } catch (e1) {
      if (/closed|crashed/i.test(String(e1.message))) page = await connect();
      if (/HTTP 403|anti-robot/.test(String(e1.message))) throw e1;
      log('second essai', s, String(e1.message || e1).slice(0, 200));
      await new Promise((res) => setTimeout(res, 5000));
      r = await testSource(s);
    }
    if (r.image > 1000) {
      ok(`Source ${s}`, `${r.list} séries, « ${r.title} » : ${r.chapters} chapitres, ${r.pages} pages, image ${Math.round(r.image / 1024)} Ko`);
      if (r.en) englishChapters.push({ s, mangaId: r.mangaId, chapterId: r.en });
    } else ko(`Source ${s}`, JSON.stringify(r));
  } catch (e) {
    (MAYBE_BLOCKED.has(s) && /HTTP 403|anti-robot/.test(String(e.message)) ? warn : ko)(`Source ${s}`, String(e.message || e).slice(0, 900));
  }
}

if (SOURCES_ONLY) await finish();

// 2. Module de traduction appelé directement sur une image de test
try {
  const r = await withTimeout(page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 800; c.height = 600;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 800, 600);
    x.fillStyle = '#000'; x.font = 'bold 48px sans-serif';
    x.fillText('WHERE ARE YOU GOING?', 60, 150);
    x.fillText('I WILL PROTECT YOU.', 60, 400);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    const t0 = Date.now();
    await MR.native.prepareTranslation('en', 'fr');
    const t1 = Date.now();
    const out = await MR.native.translateImage(b64, 'en', 'fr');
    return { prepareMs: t1 - t0, ms: Date.now() - t1, blocks: out.blocks };
  }), 240000, 'traduction directe');
  const txt = (r.blocks || []).map((b) => `${b.text} => ${b.translated}`).join(' | ');
  (r.blocks || []).length ? ok('Traduction d’une image de test', `${r.blocks.length} bulles en ${r.ms} ms (modèle ${r.prepareMs} ms) : ${txt}`) : ko('Traduction d’une image de test', JSON.stringify(r));
} catch (e) {
  ko('Traduction d’une image de test', String(e.message || e).slice(0, 900));
  try { page = await connect(); } catch (e2) { log('reconnexion impossible', e2.message); }
}

// 3. Lecture réelle avec traduction activée (le scénario du plantage), dans chaque mode
const target = englishChapters[0];
if (!target) ko('Lecture avec traduction', 'aucun chapitre anglais trouvé');
for (const mode of target ? ['webtoon', 'rtl'] : []) {
  try {
    await page.evaluate(async ({ t, mode }) => {
      await MR.settings.set({ translate: true });
      await MR.kv.set('prefs:' + MR.key(t.s, t.mangaId), { mode });
      location.hash = '#/';
      await new Promise((r) => setTimeout(r, 1500));
      await MR.kv.del('prog:' + MR.key(t.s, t.mangaId)); // toujours depuis la 1re page (qui contient du texte)
      location.hash = MR.link.read(MR.key(t.s, t.mangaId), t.chapterId);
    }, { t: target, mode });
    let boxes = 0;
    for (let i = 0; i < 24 && !boxes; i++) {
      await page.waitForTimeout(5000);
      boxes = await page.evaluate(() => document.querySelectorAll('.tr-box').length);
    }
    // Parcours de quelques pages
    const seen = boxes;
    await page.evaluate(async (mode) => {
      for (let k = 0; k < 4; k++) {
        if (mode === 'webtoon') document.querySelector('.rd-stage').scrollBy(0, 1500);
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
        await new Promise((r) => setTimeout(r, 4000));
      }
    }, mode);
    // La page affichée doit être traduite à son tour (quelques secondes sur l'émulateur)
    for (let i = 0; i < 12; i++) {
      if (await page.evaluate(() => document.querySelectorAll('.tr-box').length)) break;
      await page.waitForTimeout(5000);
    }
    // Diagnostic : état du calque et analyse directe de l'image affichée
    const diag = await page.evaluate(async () => {
      const l = document.querySelector('.pg-wrap .tr-layer');
      const img = document.querySelector('.pg-img');
      const out = { layer: l ? { busy: l.classList.contains('busy'), skipped: !!l.dataset.skipped, html: l.innerHTML.length } : null };
      if (img && img.src) {
        try {
          const blob = await (await fetch(img.src)).blob();
          out.img = `${img.naturalWidth}x${img.naturalHeight} ${blob.type} ${Math.round(blob.size / 1024)}Ko`;
          const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
          const r = await MR.native.translateImage(b64, 'en', 'fr');
          out.direct = (r.blocks || []).length + ' blocs : ' + (r.blocks || []).slice(0, 2).map((b) => b.translated).join(' | ');
        } catch (e) { out.direct = 'erreur ' + (e.message || e); }
      }
      return out;
    }).catch((e) => ({ err: e.message }));
    log('diagnostic', mode, JSON.stringify(diag));
    const state = await page.evaluate(() => ({ boxes: document.querySelectorAll('.tr-box').length, page: document.querySelector('.rd-pnum') && document.querySelector('.rd-pnum').textContent, sample: Array.from(document.querySelectorAll('.tr-box')).slice(0, 3).map((b) => b.textContent) }));
    await device.screenshot({ path: `e2e-out/lecture-${mode}.png` });
    // Une page sans texte (dessin seul) n'a pas de bulle : on vérifie alors qu'une page précédente en avait.
    if (!state.boxes && seen && /^0 blocs/.test(diag.direct || '')) ok(`Lecture + traduction (${mode})`, `${seen} bulles traduites au départ ; page ${state.page} sans texte (vérifié)`);
    else state.boxes ? ok(`Lecture + traduction (${mode})`, `${state.boxes} bulles traduites, page ${state.page} : ${state.sample.join(' | ')}`)
      : ko(`Lecture + traduction (${mode})`, `aucune bulle traduite, page ${state.page} ${JSON.stringify(diag)}`);
  } catch (e) {
    ko(`Lecture + traduction (${mode})`, 'application plantée ou déconnectée : ' + String(e.message || e).slice(0, 200));
    try { page = await connect(); } catch (e2) { log('reconnexion impossible', e2.message); break; }
  }
}

// 4. Parcours complet de l'interface (comme un utilisateur)
const pageErrors = [];
const watchErrors = (pg) => {
  pg.on('pageerror', (e) => pageErrors.push(e.message));
  pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) pageErrors.push(m.text()); });
};
watchErrors(page);
async function step(name, fn, ms = 90000) {
  try {
    const info = await withTimeout(fn(), ms, name);
    ok(name, info || '');
  } catch (e) {
    ko(name, String(e.message || e).slice(0, 900));
    try { await page.evaluate(() => 1); } catch (e2) { try { page = await connect(); watchErrors(page); } catch (e3) { log('reconnexion impossible', e3.message); } }
  }
}
const go = (hash) => page.evaluate((h) => { location.hash = h; }, hash);
const waitSel = (sel, ms = 60000) => page.waitForSelector(sel, { timeout: ms, state: 'attached' });

await page.evaluate(async () => { await MR.settings.set({ translate: false, langs: ['fr', 'en'] }); localStorage.removeItem('exploreSource'); });

await step('Explorer « Toutes » affiche des séries', async () => {
  await go('#/'); await page.waitForTimeout(300); await go('#/explorer');
  await waitSel('#results .card');
  const n = await page.$$eval('#results .card', (e) => e.length);
  const srcs = await page.$$eval('#results .src-badge', (e) => [...new Set(e.map((x) => x.textContent))].join(', '));
  if (n < 4) throw new Error('seulement ' + n + ' séries');
  return `${n} séries (${srcs})`;
});
await step('Recherche sur toutes les sources', async () => {
  await page.fill('#q', 'solo');
  await page.waitForTimeout(800);
  await waitSel('#results .src-badge');
  return (await page.$$eval('#results .src-badge', (e) => e.map((x) => x.textContent.trim()).join(' | ')));
});
for (const s of ['mangadex', 'animesama', 'fmteam', 'asura', 'poseidon', 'kingofshojo']) {
  await step(`Explorer : source ${s}`, async () => {
    await page.fill('#q', '');
    await page.click(`#sources .chip[data-k=${s}]`);
    await waitSel('#results .card');
    return (await page.$$eval('#results .card', (e) => e.length)) + ' séries';
  });
}
await step('Ouvrir une fiche et suivre la série', async () => {
  await page.click('#sources .chip[data-k=mangadex]');
  await waitSel('#results .card');
  await page.click('#results .card >> nth=0');
  await waitSel('#btn-follow:not([disabled])');
  await waitSel('.ch-link');
  if (!(await page.$eval('#btn-follow', (b) => b.classList.contains('on')))) await page.click('#btn-follow');
  await page.waitForTimeout(500);
  const n = await page.evaluate(async () => Object.keys(await MR.library.all()).length);
  if (!n) throw new Error('bibliothèque vide');
  return (await page.$eval('.hero-meta h2', (e) => e.textContent)) + `, ${await page.$$eval('.ch-link', (e) => e.length)} chapitres affichés`;
});
await step('Lire : bouton Lire puis chargement des images', async () => {
  await page.click('#btn-read');
  await waitSel('.rd');
  await page.waitForFunction(() => document.querySelector('.wt-page.ok, .pg-img[src]'), null, { timeout: 60000 });
  return await page.evaluate(() => document.querySelector('.rd').dataset.mode + ' · ' + document.querySelector('.rd-pnum').textContent);
});
for (const mode of ['webtoon', 'rtl', 'ltr', 'vertical']) {
  await step(`Mode de lecture ${mode}`, async () => {
    await page.evaluate(() => document.querySelector('.rd').classList.add('ui-on'));
    await page.click(`.rd-modes .chip[data-mode=${mode}]`);
    await page.waitForFunction((m) => document.querySelector('.rd') && document.querySelector('.rd').dataset.mode === m && document.querySelector('.wt-page.ok, .pg-img[src]'), mode, { timeout: 60000 });
    if (mode !== 'webtoon') {
      const before = await page.$eval('.rd-pnum', (e) => e.textContent);
      await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: document.querySelector('.rd').dataset.mode === 'rtl' ? 'ArrowLeft' : 'ArrowRight' })));
      await page.waitForTimeout(1500);
      const after = await page.$eval('.rd-pnum', (e) => e.textContent);
      if (before === after) throw new Error('la page ne change pas (' + before + ')');
      return `${before} → ${after}`;
    }
    await page.evaluate(() => document.querySelector('.rd-stage').scrollBy(0, 2500));
    await page.waitForTimeout(1500);
    return await page.$eval('.rd-pnum', (e) => e.textContent);
  });
}
await step('Bouton Actualiser (images manquantes)', async () => {
  await page.evaluate(() => document.querySelector('#rd-reload').click());
  await page.waitForFunction(() => !document.querySelector('#rd-reload').disabled, null, { timeout: 60000 });
  return await page.evaluate(() => (document.querySelector('#toast') || {}).textContent || 'ok');
});
await step('Panneau des chapitres (depuis la droite)', async () => {
  // Journal des retours reçus par la page : explique un échec intermittent.
  await page.evaluate(() => {
    const t0 = Date.now();
    const log = (window.__retours = []);
    const note = (x) => log.push(`${Date.now() - t0} ms ${x}`);
    const hb = MR.reader.handleBack;
    MR.reader.handleBack = () => { const r = hb(); note('retour Android, panneau fermé : ' + r); return r; };
    const back = history.back;
    history.back = function () { note('history.back ' + new Error().stack.split('\n').slice(2, 4).map((l) => l.trim().slice(0, 90)).join(' < ')); return back.call(history); };
    document.addEventListener('keydown', (e) => note('touche ' + e.key), true);
    window.addEventListener('hashchange', () => note('adresse ' + location.hash.slice(0, 30)));
  });
  let r = '';
  for (let i = 1; i <= 8; i++) {
    await page.evaluate(() => { window.__retours.push('ouverture'); document.querySelector('#rd-chs').click(); });
    await page.waitForFunction(() => document.querySelector('.rd-drawer-wrap.open .rd-dr-ch.on'), null, { timeout: 20000 });
    r = await page.evaluate(() => `${document.querySelectorAll('.rd-dr-ch').length} chapitres, actuel : ${document.querySelector('.rd-dr-ch.on .rd-dr-t').textContent}`);
    await device.shell('input keyevent 4'); // le retour Android ferme le panneau sans quitter le lecteur
    await page.waitForFunction(() => !document.querySelector('.rd-drawer-wrap.open'), null, { timeout: 20000 });
    if (!(await page.evaluate(() => document.body.classList.contains('reading')))) {
      throw new Error(`le retour a quitté le lecteur (essai ${i}) : ` + (await page.evaluate(() => window.__retours.slice(-8).join(' | '))));
    }
  }
  return r + ', 8 retours';
});
await step('Fiche du manga depuis le lecteur, puis retour', async () => {
  const before = await page.evaluate(() => MR.reader.current());
  await page.evaluate(() => document.querySelector('#rd-info').click());
  await page.waitForFunction(() => !document.body.classList.contains('reading') && document.querySelector('.hero-meta h2'), null, { timeout: 60000 });
  await device.shell('input keyevent 4'); // le retour Android revient au chapitre, à la même page
  await page.waitForFunction(() => document.body.classList.contains('reading') && MR.reader.current(), null, { timeout: 60000 });
  const after = await page.evaluate(() => MR.reader.current());
  if (after.chapterId !== before.chapterId || after.page !== before.page) throw new Error(`reprise au mauvais endroit : ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  await page.waitForFunction(() => document.querySelector('.wt-page.ok, .pg-img[src]'), null, { timeout: 60000 });
  return 'page ' + (after.page + 1);
});
await step('Chapitre suivant', async () => {
  const before = await page.evaluate(() => location.hash);
  const has = await page.$eval('#rd-next', (b) => !b.disabled);
  if (!has) return 'pas de chapitre suivant (dernier chapitre)';
  await page.evaluate(() => document.querySelector('#rd-next').click());
  await page.waitForFunction((b) => location.hash !== b && document.querySelector('.wt-page.ok, .pg-img[src]'), before, { timeout: 60000 });
  return await page.$eval('.rd-t2', (e) => e.textContent);
});
await step('Boutons de volume : tournent les pages', async () => {
  await page.evaluate(() => document.querySelector('.rd-modes .chip[data-mode=ltr]').click());
  await page.waitForFunction(() => document.querySelector('.rd').dataset.mode === 'ltr' && document.querySelector('.pg-img[src]'), null, { timeout: 60000 });
  const num = () => page.$eval('.rd-pnum', (e) => e.textContent);
  const seen = [await num()];
  for (const code of [25, 24]) {
    await device.shell('input keyevent ' + code);
    await page.waitForFunction((b) => document.querySelector('.rd-pnum').textContent !== b, seen[seen.length - 1], { timeout: 15000 });
    seen.push(await num());
  }
  return seen.join(' → ');
});
await step('Bouton retour Android (quitte le lecteur)', async () => {
  device.shell('input keyevent 4');
  await page.waitForFunction(() => !document.body.classList.contains('reading'), null, { timeout: 20000 });
  return await page.evaluate(() => location.hash);
});
await step('Bibliothèque, reprise et historique', async () => {
  await go('#/');
  await waitSel('.grid .card');
  await waitSel('.resume');
  await go('#/historique');
  await waitSel('.list .item');
  return (await page.$$eval('.list .item', (e) => e.length)) + ' lectures dans l’historique';
});
await step('Vérifier les nouveaux chapitres', async () => {
  await go('#/maj');
  await waitSel('#btn-check');
  const n = await page.evaluate(() => MR.checkNewChapters({ manual: true }));
  return 'nouveaux chapitres trouvés : ' + n;
});
await step('Réglages : affichage, option et sauvegarde', async () => {
  await go('#/reglages');
  await waitSel('[data-set=translate]');
  await page.click('#btn-backup');
  await waitSel('#bk');
  const len = await page.$eval('#bk', (e) => e.value.length);
  await page.click('[data-close]');
  return 'sauvegarde de ' + len + ' caractères';
});
await step('Avis : étoile et Publier avec le clavier ouvert', async () => {
  // Lecture et envoi sont remplacés : le test n'écrit rien dans la vraie base.
  await page.evaluate(() => {
    Object.assign(MR.reviews, {
      summary: async () => ({ count: 0, avg: 0 }), list: async () => [], mine: async () => null,
      publish: async (key, r) => { window.__avis = r; },
    });
  });
  const TIMES = 6; // le premier essai se fait souvent sans clavier affiché
  const failed = [];
  for (let i = 1; i <= TIMES; i++) {
    await go('#/maj');
    await waitSel('#btn-check');
    await go('#/avis/mangadex/essai');
    await waitSel('#rv-edit');
    await page.evaluate(() => { window.__avis = null; });
    await page.click('#rv-edit');
    await page.fill('#rv-name', 'Essai');
    await page.fill('#rv-text', 'Texte');
    await page.click('.sheet [data-score="4"]');
    await page.fill('#rv-text', 'Texte ' + i);
    await page.click('#rv-send');
    try {
      await page.waitForFunction((n) => window.__avis && window.__avis.score === 4 && window.__avis.text === 'Texte ' + n && !document.querySelector('#rv-send'), i, { timeout: 4000 });
    } catch (e) {
      failed.push(i);
      log('avis, essai', i, JSON.stringify(await page.evaluate(() => ({ avis: window.__avis, toast: document.querySelector('#toast').textContent, etoiles: document.querySelectorAll('.sheet .stars .on').length }))));
    }
  }
  if (failed.length) throw new Error(`essais en échec : ${failed.join(', ')} sur ${TIMES}`);
  return `${TIMES} envois`;
});
await step('Réglages : contacter le créateur', async () => {
  // L'envoi est remplacé : le test n'écrit rien dans la vraie base. Le journal montre ce que reçoit la page en cas d'échec.
  await page.evaluate(() => {
    MR.contact.send = async (m) => { window.__message = m; };
    const t0 = performance.now();
    const note = (x) => window.__contact.push(Math.round(performance.now() - t0) + ' ' + x);
    window.__contact = [];
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'click', 'input', 'focusin', 'focusout']) {
      addEventListener(type, (e) => note(`${type} ${e.target.id || e.target.className || e.target.tagName}${e.clientY === undefined ? '' : ' y=' + Math.round(e.clientY)}`), true);
    }
    addEventListener('resize', () => note('resize ' + innerHeight));
    addEventListener('scroll', (e) => note('scroll ' + Math.round(e.target.scrollTop || 0)), true);
  });
  const TIMES = 10; // le premier essai se fait souvent sans clavier affiché
  const failed = [];
  let m;
  for (let i = 1; i <= TIMES; i++) {
    await go('#/maj');
    await waitSel('#btn-check');
    await go('#/reglages');
    await waitSel('#btn-contact');
    await page.evaluate(() => { window.__message = null; window.__contact.length = 0; });
    await page.fill('#contact-text', 'Essai');
    await page.click('#btn-contact');
    try {
      await page.waitForFunction(() => window.__message && !document.querySelector('#contact-text').value, null, { timeout: 4000 });
      m = await page.evaluate(() => window.__message);
    } catch (e) {
      failed.push(i);
      log('contact, essai', i, JSON.stringify(await page.evaluate(() => ({
        message: window.__message, champ: document.querySelector('#contact-text').value, bouton: document.querySelector('#btn-contact').disabled,
        toast: document.querySelector('#toast').textContent, visible: document.visibilityState, journal: window.__contact,
      }))));
    }
    if (i === 1) log('contact, essai 1', JSON.stringify(await page.evaluate(() => window.__contact)));
  }
  if (failed.length) throw new Error(`essais en échec : ${failed.join(', ')} sur ${TIMES}`);
  if (m.text !== 'Essai' || !/^Android /.test(m.version)) throw new Error(JSON.stringify(m));
  return `${m.version}, ${TIMES} envois`;
});
await step('Réglages : bouton Télécharger le modèle de traduction', async () => {
  await go('#/reglages');
  await waitSel('#btn-tr-dl');
  await page.click('#btn-tr-dl');
  await page.waitForFunction(() => !/en cours/.test(document.querySelector('#tr-status').textContent), null, { timeout: 600000 });
  const t = await page.$eval('#tr-status', (e) => e.textContent);
  if (!/^Prêt/.test(t)) throw new Error(t);
  return t;
}, 620000);
await step('Compte Google : module présent, rien sans connexion', async () => {
  await go('#/reglages');
  await waitSel('#btn-gsign:not([disabled])');
  const code = await page.evaluate(() => MR.native.googleToken().then(() => 'jeton inattendu', (e) => e.code));
  if (code !== 'NEEDS_LOGIN') throw new Error('réponse : ' + code);
  // Le choix du compte s'ouvre ; le fermer annule proprement.
  await page.click('#btn-gsign');
  await page.waitForTimeout(4000);
  device.shell('input keyevent 4');
  await page.waitForFunction(() => !MR.sync.state().busy, null, { timeout: 30000 });
  return await page.evaluate(() => MR.sync.state().error);
});
await step('Mise à jour : téléchargement par l’app', async () => {
  const r = await page.evaluate(async () => {
    if (!MR.native.hasUpdater()) throw new Error('module de mise à jour absent');
    const u = await MR.native.checkApkUpdate();
    let refused = false;
    try { await MR.native.downloadUpdate('https://example.com/autre.apk', u.latestBuild); } catch (e) { refused = true; }
    await MR.native.downloadUpdate(u.url, u.latestBuild);
    let st = { state: 'none' };
    for (let i = 0; i < 90 && st.state !== 'ready' && st.state !== 'failed'; i++) {
      await new Promise((res) => setTimeout(res, 2000));
      st = await MR.native.updaterStatus(u.latestBuild);
    }
    return { latest: u.latest, ready: st.state === 'ready', state: st.state, refused };
  });
  if (!r.ready || !r.refused) throw new Error(JSON.stringify(r));
  return `${r.latest} téléchargée par Android ; adresse étrangère refusée`;
}, 300000);
await step('Version précédente : aller et retour', async () => {
  await go('#/reglages');
  await waitSel('#btn-old');
  await page.evaluate(() => window.MRVersion.goOld());
  await page.waitForTimeout(6000);
  page = await connect();
  const old = await page.evaluate(async () => ({ path: location.pathname, offline: typeof MR.offline, native: MR.net.native, series: Object.keys(await MR.library.all()).length }));
  if (!/avant/.test(old.path) || old.offline !== 'undefined' || !old.native || !old.series) throw new Error(JSON.stringify(old));
  await page.evaluate(() => window.MRVersion.goNew());
  await page.waitForTimeout(6000);
  page = await connect();
  await page.waitForFunction(() => window.MR && MR.offline && !/avant/.test(location.pathname), null, { timeout: 30000 });
  watchErrors(page);
  return JSON.stringify(old);
}, 200000);
await step('MangaDex : télécharger, puis rouvrir l’app et lire sans réseau', async () => {
  const c = await page.evaluate(async () => {
    const lib = Object.values(await MR.library.all()).find((x) => x.source === 'mangadex');
    const m = await MR.getManga('mangadex', lib.id);
    const list = await MR.getChapters('mangadex', lib.id);
    const ch = list.filter((x) => x.pages > 1).sort((a, b) => a.pages - b.pages)[0];
    await MR.offline.add(m, list, [ch]);
    await navigator.serviceWorker.ready;
    return { key: m.key, id: ch.id, pages: ch.pages };
  });
  await page.waitForFunction((id) => MR.offline.has(id), c.id, { timeout: 180000 });
  const sh = (cmd) => execSync(cmd, { stdio: 'pipe' }).toString();
  try {
    sh('adb reverse --remove-all');
    sh('adb shell svc wifi disable');
    sh('adb shell svc data disable');
    sh('adb shell am force-stop com.lecteurmanga.app');
    await new Promise((r) => setTimeout(r, 4000));
    sh('adb shell am start -n com.lecteurmanga.app/.MainActivity');
    await new Promise((r) => setTimeout(r, 12000));
    page = await connect();
    await page.evaluate((x) => { location.hash = MR.link.read(x.key, x.id, '?p=0'); }, c);
    await page.waitForFunction(() => { const i = document.querySelector('.wt-page.ok img, .pg-img[src]'); return i && i.naturalWidth > 0; }, null, { timeout: 60000 });
    return await page.evaluate(() => `${MR.net.native ? 'app native' : 'pas natif'}, ${document.querySelector('.rd-pnum').textContent}, en ligne : ${navigator.onLine}`);
  } finally {
    sh('adb shell svc wifi enable');
    sh('adb shell svc data enable');
    sh('adb reverse tcp:8080 tcp:8080');
  }
}, 400000);
pageErrors.length ? ko('Aucune erreur JavaScript', [...new Set(pageErrors)].slice(0, 5).join(' | ')) : ok('Aucune erreur JavaScript');

await finish();

