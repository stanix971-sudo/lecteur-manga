// Test de la lecture et de la bibliothèque dans un navigateur (npm run test:lecture).
// Application Android et MangaDex simulés : aucun accès au réseau.
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

execFileSync('bash', ['scripts/version-precedente.sh']);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/json' };
let down = false;
const server = http.createServer((q, r) => {
  if (down) return q.socket.destroy();
  let u = q.url.split('?')[0];
  if (u.endsWith('/')) u += 'index.html';
  const f = path.join('web', u);
  if (!fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
await ctx.addInitScript(() => {
  window.calls = [];
  window.volume = [];
  const listeners = {};
  window.pressVolume = (dir) => (listeners.volume || []).forEach((f) => f({ dir }));
  // Série de 4 chapitres de 6 pages. Page 2 (indice 1) : marges blanches. Page 3 (indice 2) : double page.
  const draw = async (ch, i) => {
    const wide = i === 2;
    const c = document.createElement('canvas');
    c.width = wide ? 1600 : 800;
    c.height = 1200;
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    if (i === 1) { x.fillStyle = '#333'; x.fillRect(200, 150, 400, 900); }
    else if (wide) { x.fillStyle = '#a00'; x.fillRect(0, 0, 800, 1200); x.fillStyle = '#00a'; x.fillRect(800, 0, 800, 1200); }
    else { x.fillStyle = '#555'; x.fillRect(0, 0, c.width, c.height); }
    return c.toDataURL('image/png').split(',')[1];
  };
  const chapter = (n) => ({ id: 'c' + n, attributes: { chapter: String(n), title: '', translatedLanguage: 'fr', pages: 6, publishAt: '2026-01-0' + n + 'T00:00:00Z' }, relationships: [{ type: 'scanlation_group', id: 'g', attributes: { name: 'Équipe' } }] });
  window.Capacitor = {
    isNativePlatform: () => true,
    PluginHeaders: [{ name: 'Immersive', methods: [{ name: 'enter' }, { name: 'volumeKeys' }] }],
    Plugins: {
      Immersive: {
        enter: async () => {}, exit: async () => {}, keepAwake: async () => {},
        volumeKeys: async ({ on }) => { window.volume.push(on); },
        addListener: (name, f) => (listeners[name] = listeners[name] || []).push(f),
      },
      CapacitorHttp: {
        request: async ({ url }) => {
          if (localStorage.getItem('horsLigne')) throw new Error('réseau absent');
          window.calls.push(url);
          const u = new URL(url);
          let m;
          if ((m = /\/at-home\/server\/(c\d)/.exec(u.pathname))) {
            return { status: 200, data: { baseUrl: 'https://images.test', chapter: { hash: m[1], data: [0, 1, 2, 3, 4, 5].map((i) => i + '.png'), dataSaver: [] } } };
          }
          if ((m = /\/data\/(c\d)\/(\d)\.png/.exec(u.pathname))) return { status: 200, headers: { 'Content-Type': 'image/png' }, data: await draw(m[1], +m[2]) };
          if (/\/feed$/.test(u.pathname)) return { status: 200, data: { data: [4, 3, 2, 1].map(chapter), total: 4 } };
          if ((m = /\/manga\/(\w+)$/.exec(u.pathname))) return { status: 200, data: { data: { id: m[1], attributes: { title: { fr: 'Série ' + m[1] }, description: { fr: 'x' }, originalLanguage: 'ja' }, relationships: [] } } };
          if (u.host === 'api.mangadex.network') return { status: 200, data: {} };
          return { status: 404, data: '' };
        },
      },
    },
  };
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.setDefaultTimeout(10000);
let count = 0;
async function test(name, fn) {
  try { await fn(); count++; console.log('OK    ' + name); } catch (e) { console.log('ÉCHEC ' + name); throw e; }
}
const go = (h) => page.evaluate((x) => { location.hash = x; }, h);
const num = () => page.textContent('.rd-pnum');
const waitNum = (t) => page.waitForFunction((x) => (document.querySelector('.rd-pnum') || {}).textContent === x, t);
const shown = () => page.waitForFunction(() => { const i = document.querySelector('.pg-img'); return i && i.src && i.complete && i.naturalWidth && document.querySelector('.pg-wrap').style.width; });
const key = (k) => page.keyboard.press(k);
const images = (c) => page.evaluate((x) => window.calls.filter((u) => u.includes(`/data/${x}/`)).length, c);
const box = () => page.evaluate(() => {
  const w = document.querySelector('.pg-wrap').getBoundingClientRect();
  const i = document.querySelector('.pg-img').getBoundingClientRect();
  return { w: w.width, h: w.height, left: (w.left - i.left) / i.width, right: (w.right - i.left) / i.width };
});

try {
  await page.goto(base);
  await page.waitForFunction(() => window.MR && MR.reader);

  await test('marges blanches coupées, et réglage pour les garder', async () => {
    await go('#/lire/mangadex/a/c1');
    await waitNum('1 / 6'); await shown();
    await key('ArrowLeft'); await waitNum('2 / 6'); await shown();
    const cut = await box();
    assert.ok(cut.left > 0.2 && cut.left < 0.25 && cut.right > 0.75 && cut.right < 0.8, JSON.stringify(cut));
    await page.evaluate(() => MR.settings.set({ trim: false }));
    await key('ArrowRight'); await waitNum('1 / 6'); await shown();
    await key('ArrowLeft'); await waitNum('2 / 6'); await shown();
    const full = await box();
    assert.ok(Math.abs(full.left) < 0.01 && Math.abs(full.right - 1) < 0.01, JSON.stringify(full));
    await page.evaluate(() => MR.settings.set({ trim: true }));
  });

  await test('double page : deux moitiés, la droite d’abord en lecture japonaise', async () => {
    await key('ArrowLeft'); await waitNum('3 / 6 (1/2)');
    assert.ok((await box()).left > 0.49);
    await key('ArrowLeft'); await waitNum('3 / 6 (2/2)');
    assert.ok((await box()).right < 0.51);
    await key('ArrowLeft'); await waitNum('4 / 6'); await shown();
    await key('ArrowRight'); await waitNum('3 / 6 (2/2)'); // retour : la moitié la plus proche
    await key('ArrowRight'); await waitNum('3 / 6 (1/2)');
    await page.setViewportSize({ width: 844, height: 390 });
    await waitNum('3 / 6');
    await page.setViewportSize({ width: 390, height: 844 });
    await waitNum('3 / 6 (1/2)');
  });

  await test('boutons de volume : actifs seulement dans le lecteur', async () => {
    assert.equal(await page.evaluate(() => window.volume.at(-1)), true);
    await page.evaluate(() => window.pressVolume('up')); await waitNum('2 / 6'); await shown();
    await page.evaluate(() => window.pressVolume('down')); await waitNum('3 / 6 (1/2)');
    await go('#/'); await page.waitForSelector('#btn-check');
    assert.equal(await page.evaluate(() => window.volume.at(-1)), false);
  });

  await test('chapitre suivant préchargé, ouvert sans rien redemander', async () => {
    await go('#/lire/mangadex/a/c1?p=2');
    await waitNum('3 / 6 (1/2)');
    assert.equal(await images('c2'), 0);
    await key('ArrowLeft'); await key('ArrowLeft'); await waitNum('4 / 6');
    await page.waitForFunction(() => window.calls.filter((u) => u.includes('/data/c2/')).length === 4);
    await page.evaluate(() => { window.calls.length = 0; });
    await page.evaluate(() => document.querySelector('#rd-next').click());
    await page.waitForFunction(() => (MR.reader.current() || {}).chapterId === 'c2');
    await waitNum('1 / 6'); await shown();
    const calls = await page.evaluate(() => window.calls.filter((u) => !u.includes('.network')));
    assert.deepEqual(calls.filter((u) => !/\/data\/c2\/4/.test(u)), []);
  });

  await test('mode webtoon : préchargement aussi', async () => {
    await page.evaluate(() => MR.kv.set('prefs:mangadex:a', { mode: 'webtoon' }));
    await go('#/'); await page.waitForSelector('#btn-check');
    await go('#/lire/mangadex/a/c2?p=0');
    await page.waitForSelector('.wt-page.ok');
    await page.evaluate(() => { window.calls.length = 0; });
    await page.evaluate(() => MR.reader.goTo(4));
    await page.waitForFunction(() => window.calls.filter((u) => u.includes('/data/c3/')).length === 4);
    await page.evaluate(() => MR.kv.set('prefs:mangadex:a', { mode: 'rtl' }));
  });

  await test('bibliothèque : recherche sans accent, classement et filtre', async () => {
    await page.evaluate(async () => {
      const add = (id, title, o) => MR.library.add(Object.assign({ key: 'mangadex:' + id, source: 'mangadex', id, title, cover: '' }, o));
      await add('a', 'Épée du roi', { lastReadAt: Date.now() });
      await add('b', 'Bateau', { newCount: 2 });
      await add('c', 'Château');
    });
    await go('#/'); await page.waitForSelector('#lib-grid .card');
    const titles = () => page.$$eval('#lib-grid .card-title', (e) => e.map((x) => x.textContent).sort());
    await page.fill('#lib-q', 'epee');
    assert.deepEqual(await titles(), ['Épée du roi']);
    await page.fill('#lib-q', '');
    await page.click('[data-f=todo]');
    assert.deepEqual(await titles(), ['Bateau', 'Château']);
    await page.click('[data-f=new]');
    assert.deepEqual(await titles(), ['Bateau']);
    await go('#/manga/mangadex/c');
    await page.click('[data-shelf=done]');
    await page.waitForSelector('[data-shelf=done].on');
    await go('#/'); await page.click('[data-f=done]');
    await page.screenshot({ path: '/tmp/biblio.png' });
    assert.deepEqual(await titles(), ['Série c']); // titre mis à jour en ouvrant la fiche
    await page.click('[data-f=""]');
  });

  await test('téléchargement, puis ouverture et lecture sans aucun réseau', async () => {
    await go('#/manga/mangadex/a');
    await page.waitForSelector('[data-dl]');
    await page.click('#ch-dl-all');
    await page.screenshot({ path: '/tmp/fiche.png' });
    await page.click('.sheet-opt >> nth=0');
    await page.waitForFunction(() => MR.offline.list().length >= 2 && MR.offline.list().every((c) => c.state === 'done'));
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.evaluate(() => localStorage.setItem('horsLigne', '1'));
    down = true;
    await page.goto(base + '#/telechargements');
    await page.reload();
    await page.waitForSelector('[data-rm]');
    await page.screenshot({ path: '/tmp/telechargements.png' });
    await go('#/manga/mangadex/a');
    await page.waitForSelector('.ch-dl.done');
    const id = await page.evaluate(() => MR.offline.list().sort((a, b) => a.chapter.n - b.chapter.n)[0].id);
    await go('#/lire/mangadex/a/' + id + '?p=0');
    await waitNum('1 / 6'); await shown();
    await page.evaluate(() => document.querySelector('#rd-next').click());
    await page.waitForFunction((x) => MR.reader.current() && MR.reader.current().chapterId !== x, id);
    await waitNum('1 / 6'); await shown();
    await go('#/telechargements');
    await page.click('[data-rmall]');
    await page.click('.sheet-opt >> nth=0');
    await page.waitForSelector('text=Aucun chapitre téléchargé');
    down = false;
    await page.evaluate(() => localStorage.removeItem('horsLigne'));
  });

  await test('version précédente : aller, y rester, revenir, avec les mêmes données', async () => {
    await go('#/reglages');
    await page.click('#btn-old');
    await page.click('.sheet-opt >> nth=0');
    await page.waitForURL(/\/avant\//);
    await page.waitForSelector('#version-bar');
    await go('#/'); await page.waitForSelector('.grid .card');
    assert.equal(await page.evaluate(() => typeof MR.offline), 'undefined');
    assert.equal(await page.$$eval('.grid .card', (e) => e.length), 3);
    await page.goto(base);
    await page.waitForURL(/\/avant\//);
    await page.click('#version-bar button');
    await page.waitForFunction(() => window.MR && MR.offline && !location.pathname.includes('avant'));
    assert.equal(await page.evaluate(async () => MR.shelfOf(await MR.library.get('mangadex:c'))), 'done');
  });

  assert.deepEqual(errors, []);
  console.log(`\n${count} tests réussis.`);
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections();
}
