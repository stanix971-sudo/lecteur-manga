// Test du regroupement d'un même manga entre plusieurs sources (npm run test:sources).
// Application Android et sites simulés : aucun accès au réseau.
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/json' };
const server = http.createServer((q, r) => {
  let u = q.url.split('?')[0];
  if (u.endsWith('/')) u += 'index.html';
  const f = path.join('web', u);
  if (!fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
}).listen(0);
const base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
await ctx.addInitScript(() => {
  window.Capacitor = { isNativePlatform: () => true, PluginHeaders: [], Plugins: { CapacitorHttp: { request: async () => { throw new Error('réseau absent'); } } } };
  window.searches = [];
  window.broken = new Set();
  // Chaque source : { séries, langues }. Le titre français n'est connu que par MangaDex (altTitles).
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const DATA = {
    ninkocomics: { langs: ['en'], series: [['/comic/soldier/', "The Soldier's Return"], ['/comic/other/', 'Another Story']], max: 23 },
    asura: { langs: ['en'], series: [['soldier', 'The Soldier’s Return'], ['twin', 'Twin']], max: 30 },
    mangadex: { langs: null, series: [['md1', "The Soldier's Return", ['Le Retour du soldat'], ['en', 'fr', 'es']], ['md2', "The Soldier's Return (Colored)", [], ['en']]], max: 25 },
    animesama: { langs: ['fr'], series: [['retour', 'Le retour du Soldat !']], max: 28 },
  };
  window.setMax = (o) => { for (const [k, v] of Object.entries(o)) DATA[k].max = v; };
  window.install = () => {
    for (const k of Object.keys(MR.sources)) if (!DATA[k]) delete MR.sources[k];
    for (const [src, d] of Object.entries(DATA)) {
      const S = MR.sources[src];
      S.newChapters = async () => [];
      const map = ([id, title, altTitles, availableLangs]) => ({ source: src, id, key: src + ':' + id, title, cover: '', origLang: 'ko', altTitles, availableLangs });
      const guard = () => { if (window.broken.has(src)) throw new Error('site en panne'); };
      S.search = async (q) => {
        guard();
        window.searches.push(src + '|' + q);
        const w = q.toLowerCase().replace(/[^a-z ]/g, ' ').split(' ').filter((x) => x.length > 3);
        return { items: d.series.filter((s) => w.some((x) => [s[1], ...(s[2] || [])].join(' ').toLowerCase().includes(x))).map(map), total: 9 };
      };
      S.list = async () => { guard(); return { items: d.series.map(map), total: 9 }; };
      S.manga = async (id) => { guard(); return Object.assign({ description: 'Résumé ' + src }, map(d.series.find((s) => s[0] === id))); };
      S.chapters = async (id, langs) => {
        guard();
        const own = d.langs || d.series.find((s) => s[0] === id)[3].filter((l) => langs.includes(l));
        return own.flatMap((lang) => Array.from({ length: d.max }, (_, i) => ({ id: `${src}-${id}-${lang}-${i + 1}`, num: String(i + 1), n: i + 1, label: 'Chapitre ' + (i + 1), shortLabel: 'Ch. ' + (i + 1), lang, group: src, groupId: src })));
      };
      S.pages = async () => { guard(); return { urls: [png, png, png], expires: Infinity }; };
      S.imageHeaders = S.transform = S.report = S.imageFallbacks = undefined;
    }
    MR.net.image = async (u) => u;
  };
  // Remplace les sources dès que l'app est chargée, avant son premier affichage.
  let mr;
  Object.defineProperty(window, 'MR', { configurable: true, get: () => mr, set: (v) => { mr = v; let r; Object.defineProperty(v, 'reader', { configurable: true, get: () => r, set: (x) => { r = x; window.install(); } }); } });
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.setDefaultTimeout(10000);
let count = 0;
async function test(name, fn) {
  try { await fn(); count++; console.log('OK    ' + name); } catch (e) { console.log('ÉCHEC ' + name); await page.screenshot({ path: '/tmp/echec.png' }); throw e; }
}
const go = (h) => page.evaluate((x) => { location.hash = x; }, h);
const text = (s) => page.textContent(s);
const waitText = (s, t) => page.waitForFunction(([a, b]) => ((document.querySelector(a) || {}).textContent || '').includes(b), [s, t]);
const setBroken = (l) => page.evaluate((x) => { window.broken = new Set(x); }, l);
const setMax = (o) => page.evaluate((x) => window.setMax(x), o);
const lib = () => page.evaluate(async () => Object.keys(await MR.library.all()).sort());
const NINKO = '#/manga/ninkocomics/%2Fcomic%2Fsoldier%2F';

try {
  await page.goto(base);
  await page.waitForSelector('#btn-check');
  await page.evaluate(async () => {
    const e = { key: 'ninkocomics:/comic/soldier/', title: "The Soldier's Return", cover: '' };
    await MR.library.add(Object.assign({ source: 'ninkocomics', id: '/comic/soldier/', origLang: 'ko' }, e));
    const ch = { id: 'ninkocomics-/comic/soldier/-en-12', num: '12', label: 'Chapitre 12' };
    await MR.progress.savePage(e.key, ch, 1, 3);
    await MR.history.push(Object.assign({ chapterId: ch.id, label: ch.label, page: 1, total: 3 }, e));
  });

  await test('chapitre en erreur : la fiche reste accessible, même site en panne', async () => {
    await setBroken(['ninkocomics']);
    await go('#/maj'); await go('#/');
    await page.click('.resume');
    await page.waitForSelector('#rd-retry');
    await page.screenshot({ path: '/tmp/s-erreur.png' });
    await page.click('#rd-series');
    await page.waitForSelector('.hero-meta h2');
    assert.equal(await text('.hero-meta h2'), "The Soldier's Return");
    await page.waitForSelector('#chapters .empty');
  });

  await test('autres sources trouvées, y compris par un titre français', async () => {
    await waitText('#pick-source', '4 disponibles');
    await page.screenshot({ path: '/tmp/s-fiche-panne.png' });
    const m = await page.evaluate(() => MR.groups.members('ninkocomics:/comic/soldier/').map((x) => x.key).sort());
    assert.deepEqual(m, ['animesama:retour', 'asura:soldier', 'mangadex:md1', 'ninkocomics:/comic/soldier/']);
    await waitText('#pick-lang', '3 disponibles');
  });

  await test('changer de source : reprise au même chapitre, suivi déplacé', async () => {
    await page.click('#ch-switch');
    await page.waitForTimeout(300);
    await page.screenshot({ path: '/tmp/s-sources.png' });
    await page.click('.sheet-opt:has-text("Asura")');
    await waitText('#btn-read', 'Continuer · Ch. 12');
    await page.waitForFunction(async () => Object.keys(await MR.library.all()).join() === 'asura:soldier');
    await waitText('#btn-follow', 'Suivi');
    await page.waitForTimeout(300);
    await page.screenshot({ path: '/tmp/s-fiche.png' });
    await page.click('#btn-read');
    await page.waitForFunction(() => (MR.reader.current() || {}).chapterId === 'asura-soldier-en-12');
  });

  await test('reprendre la lecture : une seule carte, sur la nouvelle source', async () => {
    await go('#/');
    await page.waitForSelector('.resume');
    assert.equal((await page.$$('.resume')).length, 1);
    assert.match(await page.getAttribute('.resume', 'href'), /asura/);
    assert.equal((await page.$$('#lib-grid .card')).length, 1);
  });

  await test('chapitres lus : reconnus d’une source à l’autre', async () => {
    await setBroken([]);
    await go('#/manga/asura/soldier');
    await page.waitForSelector('.ch-link');
    await page.evaluate(() => MR.progress.setRead('asura:soldier', [11, 12].map((n) => 'asura-soldier-en-' + n), true));
    await go(NINKO);
    await waitText('#btn-read', 'Ch. 13');
    assert.equal((await page.$$('.ch.read')).length, 2);
    await waitText('#btn-follow', 'Suivi');
    assert.deepEqual(await lib(), ['asura:soldier']); // regarder une fiche ne déplace pas le suivi
  });

  await test('langue : change de source si besoin, et la lecture s’y tient', async () => {
    await page.click('#pick-lang');
    await page.screenshot({ path: '/tmp/s-langues.png' });
    await page.click('.sheet-opt:has-text("Espagnol")');
    await waitText('#pick-source', 'MangaDex');
    await waitText('#pick-lang', 'Espagnol');
    await waitText('#btn-read', 'Ch. 13');
    await page.waitForSelector('.ch-link');
    await page.click('#btn-read');
    await page.waitForFunction(() => (MR.reader.current() || {}).chapterId === 'mangadex-md1-es-13');
    await page.evaluate(() => document.querySelector('#rd-next').click());
    await page.waitForFunction(() => (MR.reader.current() || {}).chapterId === 'mangadex-md1-es-14');
    await go('#/manga/mangadex/md1');
    await page.waitForSelector('.ch-link');
    await page.click('#pick-lang');
    await page.click('.sheet-opt:has-text("Français")');
    await page.waitForFunction(() => { const s = document.querySelector('.ch-sub'); return s && s.textContent.includes('🇫🇷'); });
    assert.match(await text('#pick-source'), /MangaDex/);
  });

  await test('retirer une mauvaise source : elle ne revient pas', async () => {
    await page.click('#pick-source');
    await page.click("text=Une source n'est pas le bon manga");
    await page.click('.sheet-opt:has-text("Anime-Sama")');
    await waitText('#pick-source', '3 disponibles');
    await page.click('#pick-source');
    await page.click('text=Chercher sur les autres sources');
    await waitText('#toast', 'Disponible sur 3 sources');
  });

  await test('explorer : un manga trouvé sur plusieurs sources n’a qu’une carte', async () => {
    await go('#/explorer');
    await page.fill('#q', 'soldier');
    await waitText('#results', 'The Soldier');
    await page.waitForFunction(() => document.querySelectorAll('#results .card').length === 2);
    const cards = await page.$$eval('#results .card', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
    await page.screenshot({ path: '/tmp/s-explorer.png' });
    assert.ok(cards.some((c) => /MangaDex \+2/.test(c)), cards.join(' / '));
    assert.ok(cards.some((c) => /Colored/.test(c)), cards.join(' / '));
  });

  await test('alertes : tout chapitre au-delà du dernier lu, sur n’importe quelle source, une seule fois', async () => {
    const check = () => page.evaluate(() => MR.checkNewChapters());
    const nums = () => page.evaluate(async () => (await MR.updates.all()).map((u) => u.key.split(':')[0] + ' ' + u.num).sort());
    // État de départ : suivi sur Ninko (23 chapitres), lu jusqu'au 23 ; Asura en a 30.
    await page.evaluate(async () => {
      for (const k of Object.keys(await MR.library.all())) await MR.library.remove(k);
      for (const k of (await MR.kv.keys()).filter((x) => /^(seen|prog|prefs|nums):|^mdCheck$/.test(x))) await MR.kv.del(k);
      await MR.updates.clear();
      await MR.library.add({ key: 'ninkocomics:/comic/soldier/', source: 'ninkocomics', id: '/comic/soldier/', title: "The Soldier's Return", cover: '' });
      await MR.progress.savePage('ninkocomics:/comic/soldier/', { id: 'x23', num: '23', label: 'Chapitre 23' }, 2, 3);
    });
    await setMax({ ninkocomics: 23, asura: 24, mangadex: 20 });
    assert.equal(await check(), 1);
    assert.deepEqual(await nums(), ['asura 24']); // premier passage : comparé à l'historique
    assert.equal(await check(), 0);
    await setMax({ ninkocomics: 24, asura: 24 }); // la source suivie rattrape : déjà annoncé
    assert.equal(await check(), 0);
    await setMax({ ninkocomics: 25, asura: 25 }); // les deux en même temps : une alerte, sur la source suivie
    assert.equal(await check(), 1);
    assert.deepEqual(await nums(), ['asura 24', 'ninkocomics 25']);
    await setBroken(['ninkocomics']); // la source suivie en panne n'empêche pas l'alerte
    await setMax({ asura: 60 }); // rattrapage massif : limité
    assert.equal(await check(), 5);
    await setBroken([]);
    // Suivi sans avoir rien lu : rien au départ, puis les sorties de toutes les sources.
    await page.evaluate(async () => { await MR.updates.clear(); await MR.library.add({ key: 'asura:twin', source: 'asura', id: 'twin', title: 'Twin', cover: '' }); });
    assert.equal(await check(), 0);
    await setMax({ asura: 61 });
    await check();
    assert.deepEqual(await page.evaluate(async () => (await MR.updates.all()).map((u) => u.key + ' ' + u.num).sort()), ['asura:soldier 61', 'asura:twin 61']);
  });

  await test('ne plus suivre retire le manga de toutes ses sources', async () => {
    await page.evaluate(async () => { await MR.library.remove('asura:twin'); await MR.library.add({ key: 'asura:soldier', source: 'asura', id: 'soldier', title: 'The Soldier’s Return', cover: '' }); });
    assert.equal((await lib()).length, 2);
    await go('#/'); await page.waitForSelector('#lib-grid .card');
    assert.equal((await page.$$('#lib-grid .card')).length, 1);
    await go(NINKO);
    await waitText('#btn-follow', 'Suivi');
    await page.click('#btn-follow');
    await waitText('#btn-follow', 'Suivre');
    assert.deepEqual(await lib(), []);
  });

  assert.deepEqual(errors, []);
  console.log(`\n${count} tests réussis.`);
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections();
}
