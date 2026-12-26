// Test de la synchronisation : deux appareils simulés et un faux Google Drive (npm run test:sync).
// Aucun accès à Google : le module Android GoogleAuth et l'API Drive sont remplacés.
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const f = path.join('web', q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0]);
  if (!fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

const drive = { files: [], n: 0, version: 0, reads: 0, writes: 0, status: 0, valid: new Set(['jeton-1']) };
async function fakeDrive(route) {
  const q = route.request();
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
  const send = (status, body = '') => route.fulfill({ status, headers: cors, contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) });
  if (q.method() === 'OPTIONS') return send(204);
  if (drive.status) return send(drive.status);
  if (!drive.valid.has((q.headers().authorization || '').slice(7))) return send(401);
  const u = new URL(q.url());
  const id = u.pathname.split('/files/')[1];
  if (u.pathname.endsWith('/about')) return send(200, { user: { emailAddress: 'moi@exemple.fr' } });
  if (q.method() === 'GET' && !id) {
    assert.equal(u.searchParams.get('spaces'), 'appDataFolder');
    return send(200, { files: drive.files.map((f) => ({ id: f.id, version: f.version })) });
  }
  if (q.method() === 'GET') drive.reads++;
  if (q.method() === 'GET') return send(200, drive.files.find((f) => f.id === id).body);
  if (q.method() === 'DELETE') { drive.files = drive.files.filter((f) => f.id !== id); return send(204); }
  drive.writes++;
  if (q.method() === 'PATCH') {
    const f = drive.files.find((x) => x.id === id);
    Object.assign(f, { body: q.postData(), version: String(++drive.version) });
    return send(200, { id, version: f.version });
  }
  const parts = q.postData().split('\r\n');
  assert.deepEqual(JSON.parse(parts[3]).parents, ['appDataFolder']);
  const f = { id: 'f' + ++drive.n, version: String(++drive.version), body: parts[7] };
  drive.files.push(f);
  return send(200, { id: f.id, version: f.version });
}

const browser = await chromium.launch();
const errors = [];
async function device(name, clock) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  if (clock) await ctx.clock.install();
  await ctx.route('https://www.googleapis.com/**', fakeDrive);
  await ctx.addInitScript(() => {
    const no = () => Promise.reject(new Error('hors test'));
    window.fakeToken = 'jeton-1';
    window.cleared = 0;
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        CapacitorHttp: { request: no },
        GoogleAuth: {
          signIn: async () => { if (window.signInCode) throw Object.assign(new Error('x'), { code: window.signInCode }); return { token: window.fakeToken, email: 'moi@exemple.fr' }; },
          token: async () => { if (!window.fakeToken) throw Object.assign(new Error('x'), { code: 'NEEDS_LOGIN' }); return { token: window.fakeToken }; },
          clearToken: async () => { window.cleared++; window.fakeToken = window.nextToken || window.fakeToken; },
          signOut: async () => {},
        },
      },
    };
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(name + ' : ' + e.message));
  page.setDefaultTimeout(10000);
  const stub = () => page.evaluate(() => {
    const px = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const chs = [1, 2, 3].map((n) => ({ id: 'c' + n, n, num: String(n), label: 'Chapitre ' + n, shortLabel: 'Ch. ' + n, lang: 'fr' }));
    Object.assign(MR.sources.mangadex, {
      manga: async (id) => ({ key: 'mangadex:' + id, source: 'mangadex', id, title: 'Série ' + id, cover: '', description: '', origLang: 'ja', tags: [], authors: [] }),
      chapters: async () => chs,
      pages: async () => ({ urls: Array(10).fill(px) }),
    });
    MR.net.image = async () => px;
  });
  await page.goto(base + '#/historique');
  await page.waitForFunction(() => window.MR && MR.sync);
  await stub();
  return { page, sync: () => page.evaluate(() => MR.sync.now()), go: (h) => page.evaluate((x) => { location.hash = x; }, h) };
}
let count = 0;
async function test(name, fn) {
  try { await fn(); count++; console.log('OK    ' + name); } catch (e) { console.log('ÉCHEC ' + name); throw e; }
}
const read = (d, id, ch, pg) => d.page.evaluate(async ([i, c, p]) => {
  await MR.progress.savePage('mangadex:' + i, { id: 'c' + c, label: 'Chapitre ' + c, num: String(c) }, p, 10);
  await MR.history.push({ key: 'mangadex:' + i, title: 'Série ' + i, cover: '', chapterId: 'c' + c, label: 'Chapitre ' + c, page: p, total: 10 });
}, [id, ch, pg]);
const prog = (d, id) => d.page.evaluate((i) => MR.progress.get('mangadex:' + i), id);
const hist = (d) => d.page.evaluate(async () => (await MR.history.all()).map((h) => h.key));

try {
  const A = await device('A');
  const B = await device('B');

  await test('connexion : les lectures déjà présentes des deux côtés sont réunies', async () => {
    await read(A, 'a', 1, 4);
    await read(B, 'b', 2, 6);
    await A.page.evaluate(() => MR.library.add({ key: 'mangadex:a', source: 'mangadex', id: 'a', title: 'Série a', cover: '' }));
    for (const d of [A, B]) {
      await d.go('#/reglages');
      await d.page.click('#btn-gsign');
      await d.page.waitForSelector('text=moi@exemple.fr');
      await d.page.waitForFunction(() => !MR.sync.state().busy);
    }
    await A.sync();
    for (const d of [A, B]) assert.deepEqual((await hist(d)).sort(), ['mangadex:a', 'mangadex:b']);
    assert.equal((await prog(B, 'a')).last.page, 4);
    assert.equal(await B.page.evaluate(() => MR.library.has('mangadex:a')), true);
  });

  await test('sans changement, rien n’est renvoyé', async () => {
    await B.sync();
    const n = drive.writes;
    await A.sync(); await B.sync(); await A.sync();
    assert.equal(drive.writes, n);
  });

  await test('B ouvre le chapitre à la page lue sur A', async () => {
    await read(A, 'a', 2, 7);
    await A.sync(); await B.sync();
    await B.go('#/lire/mangadex/a/c2');
    await B.page.waitForFunction(() => MR.reader.current());
    assert.equal(await B.page.evaluate(() => MR.reader.current().page), 7);
  });

  await test('lecteur resté ouvert sur B : propose la position de A, et ne l’écrase pas', async () => {
    await B.page.waitForTimeout(1000);
    await read(A, 'a', 3, 5);
    await A.sync(); // reçoit aussi B
    await read(A, 'a', 3, 6);
    await A.sync(); await B.sync();
    await B.page.waitForSelector('text=Tu as continué sur un autre appareil');
    await B.page.click('text=Reprendre : Chapitre 3, page 7');
    await B.page.waitForFunction(() => MR.reader.current() && MR.reader.current().chapterId === 'c3');
    assert.equal(await B.page.evaluate(() => MR.reader.current().page), 6);
    await read(A, 'a', 3, 8);
    await B.sync(); await A.sync();
    await read(A, 'a', 3, 8);
    await A.sync(); await B.sync();
    await B.page.click('text=Rester ici');
    await B.go('#/');
    await B.page.waitForTimeout(500);
    assert.equal((await prog(B, 'a')).last.page, 8);
  });

  await test('chapitre lu, puis marqué non lu', async () => {
    await read(A, 'a', 1, 9);
    await A.sync();
    await B.sync();
    assert.equal((await prog(B, 'a')).chapters.c1.read, true);
    await read(B, 'a', 1, 2); // relecture : reste lu
    await B.sync(); await A.sync();
    assert.equal((await prog(A, 'a')).chapters.c1.read, true);
    await A.page.evaluate(() => MR.progress.setRead('mangadex:a', ['c1'], false));
    await A.sync(); await B.sync();
    assert.equal(!!(await prog(B, 'a')).chapters.c1.read, false);
    assert.equal((await prog(B, 'a')).chapters.c1.page, 0);
  });

  await test('les suppressions se propagent, et une série resuivie revient', async () => {
    await A.page.evaluate(async () => { await MR.history.remove('mangadex:b'); await MR.library.remove('mangadex:a'); });
    await A.sync(); await B.sync(); await A.sync();
    for (const d of [A, B]) {
      assert.deepEqual(await hist(d), ['mangadex:a']);
      assert.equal(await d.page.evaluate(() => MR.library.has('mangadex:a')), false);
    }
    await B.page.evaluate(() => MR.library.add({ key: 'mangadex:a', source: 'mangadex', id: 'a', title: 'Série a', cover: '' }));
    await B.sync(); await A.sync();
    assert.equal(await A.page.evaluate(() => MR.library.has('mangadex:a')), true);
  });

  await test('rangement (À lire, Terminé) : le choix le plus récent gagne', async () => {
    const shelf = (d, v) => d.page.evaluate((x) => MR.library.update('mangadex:a', { shelf: x, shelfAt: Date.now() }), v);
    await shelf(A, 'todo');
    await B.page.waitForTimeout(5);
    await shelf(B, 'done');
    await A.sync(); await B.sync(); await A.sync();
    for (const d of [A, B]) assert.equal(await d.page.evaluate(async () => (await MR.library.get('mangadex:a')).shelf), 'done');
  });

  await test('badge « nouveau » : effacé si la série est ouverte ailleurs', async () => {
    await A.page.evaluate(() => MR.library.update('mangadex:a', { newCount: 2, lastUpdate: Date.now() }));
    await A.sync(); await B.sync();
    assert.equal(await B.page.evaluate(async () => (await MR.library.get('mangadex:a')).newCount), 0);
    await B.page.waitForTimeout(5);
    await B.page.evaluate(() => MR.library.update('mangadex:a', { newCount: 0, seenAt: Date.now() }));
    await B.sync(); await A.sync();
    assert.equal(await A.page.evaluate(async () => (await MR.library.get('mangadex:a')).newCount), 0);
  });

  await test('avis publics : identité anonyme et pseudo partagés, rien n’est perdu', async () => {
    const put = (d, who) => d.page.evaluate((w) => MR.kv.set('who', w), who);
    const get = (d) => d.page.evaluate(() => MR.kv.get('who'));
    await put(A, { ids: { u1: { token: 't1', at: 1 } }, name: 'Léa', nameAt: 5 });
    await put(B, { ids: { u2: { token: 't2', at: 2 } }, name: 'Lili', nameAt: 9 });
    for (const d of [A, B, A]) { await d.page.evaluate(() => MR.onDataChange()); await d.sync(); }
    for (const d of [A, B]) assert.deepEqual(await get(d), { ids: { u1: { token: 't1', at: 1 }, u2: { token: 't2', at: 2 } }, name: 'Lili', nameAt: 9 });
  });

  await test('deux fichiers créés en même temps : réunis en un seul', async () => {
    const extra = { v: 1, lib: {}, hist: { 'mangadex:z': { key: 'mangadex:z', title: 'Z', chapterId: 'c1', at: Date.now() } }, prog: {}, tombs: {} };
    drive.files.push({ id: 'double', body: JSON.stringify(extra) });
    await A.sync();
    assert.equal(drive.files.length, 1);
    await B.sync();
    assert.ok((await hist(B)).includes('mangadex:z'));
  });

  await test('jeton refusé : renouvelé tout seul', async () => {
    drive.valid = new Set(['jeton-2']);
    await A.page.evaluate(() => { window.nextToken = 'jeton-2'; });
    await A.sync();
    assert.equal(await A.page.evaluate(() => MR.sync.state().error + window.cleared), '1');
  });

  await test('accès retiré : prévient et permet de reprendre', async () => {
    await B.page.evaluate(() => { window.fakeToken = ''; });
    await B.sync();
    await B.go('#/historique'); await B.go('#/');
    await B.page.waitForSelector('#btn-relogin');
    await B.page.evaluate(() => { window.fakeToken = 'jeton-2'; });
    await B.page.click('#btn-relogin');
    await B.page.waitForSelector('#btn-relogin', { state: 'detached' });
    assert.equal(await B.page.evaluate(() => MR.sync.state().error), '');
  });

  await test('panne de Google Drive : les données locales restent intactes', async () => {
    const before = await hist(A);
    drive.status = 500;
    await A.sync();
    assert.match(await A.page.evaluate(() => MR.sync.state().error), /500/);
    assert.deepEqual(await hist(A), before);
    drive.status = 0;
    await A.sync();
    assert.equal(await A.page.evaluate(() => MR.sync.state().error), '');
  });

  await test('l’envoi part tout seul quand l’app passe en arrière-plan', async () => {
    await read(A, 'a', 3, 2);
    await A.page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await A.page.waitForFunction(() => !MR.sync.state().busy);
    assert.equal(JSON.parse(drive.files[0].body).prog['mangadex:a'].last.page, 2);
  });

  await test('déconnexion : données gardées, plus aucun envoi', async () => {
    await B.go('#/reglages');
    await B.page.click('#btn-gout');
    await B.page.click('.sheet-opt >> nth=0');
    await B.page.waitForSelector('#btn-gsign');
    const n = drive.writes;
    await read(B, 'a', 1, 3);
    await B.sync();
    assert.equal(drive.writes, n);
    assert.ok((await hist(B)).length);
  });

  await test('connexion annulée ou non configurée : message clair', async () => {
    for (const [code, re] of [['CANCELLED', /annulée/], ['NOT_CONFIGURED', /pas encore configurée/]]) {
      await B.page.evaluate((c) => { window.signInCode = c; }, code);
      await B.page.click('#btn-gsign');
      await B.page.waitForFunction(() => !MR.sync.state().busy);
      assert.match(await B.page.textContent('.sync-err'), re);
    }
  });

  // Rien n'appelle MR.sync.now() ci-dessous : tout doit partir et arriver seul.
  const C = await device('C', true);
  const D = await device('D', true);
  const both = async (ms) => { for (const d of [C, D]) await d.page.clock.fastForward(ms); };
  const until = async (d, id, page) => d.page.waitForFunction(async ([i, p]) => ((await MR.progress.get('mangadex:' + i)).last || {}).page === p, [id, page]);
  await test('automatique : envoi après lecture, réception dans l’app restée ouverte', async () => {
    for (const d of [C, D]) {
      await d.page.evaluate(() => { window.fakeToken = 'jeton-2'; });
      await d.go('#/reglages');
      await d.page.click('#btn-gsign');
      await d.page.waitForFunction(() => MR.sync.state().lastSync && !MR.sync.state().busy);
      assert.equal(await d.page.locator('#btn-gsync').count(), 0); // plus de bouton à toucher
    }
    await read(C, 'auto', 1, 3);
    const w = drive.writes;
    await C.page.clock.fastForward(11000);
    await C.page.waitForFunction(() => !MR.sync.state().busy);
    while (drive.writes === w) await new Promise((r) => setTimeout(r, 20));
    await both(61000);
    await until(D, 'auto', 3);
  });
  await test('automatique : rien à recevoir, rien de téléchargé', async () => {
    for (let i = 0; i < 2; i++) { await both(61000); await C.page.waitForTimeout(300); }
    const { reads, writes } = drive;
    for (let i = 0; i < 3; i++) { await both(61000); await C.page.waitForTimeout(300); }
    assert.deepEqual([drive.reads, drive.writes], [reads, writes]);
  });
  await test('automatique : lecture faite pendant une panne, envoyée au retour', async () => {
    drive.status = 503;
    await read(C, 'auto', 1, 6);
    await C.page.clock.fastForward(11000);
    await C.page.waitForFunction(() => MR.sync.state().error);
    drive.status = 0;
    await C.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await C.page.waitForFunction(() => !MR.sync.state().error && !MR.sync.state().busy);
    await both(61000);
    await until(D, 'auto', 6);
  });
  await test('automatique : page tournée juste avant de quitter l’app', async () => {
    await C.go('#/lire/mangadex/auto/c2');
    await C.page.waitForFunction(() => MR.reader.current());
    await C.page.evaluate(() => {
      MR.reader.goTo(4);
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await C.page.clock.fastForward(1500);
    await C.page.waitForTimeout(300);
    await C.page.clock.fastForward(1500);
    for (let i = 0; i < 100 && JSON.parse(drive.files[0].body).prog['mangadex:auto'].last.page !== 4; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(JSON.parse(drive.files[0].body).prog['mangadex:auto'].last.page, 4);
  });

  if (process.env.SHOTS) {
    await A.go('#/reglages'); await A.page.waitForSelector('#btn-gout'); await A.page.screenshot({ path: process.env.SHOTS + '/a.png' });
    await B.page.screenshot({ path: process.env.SHOTS + '/b.png' });
  }
  assert.deepEqual(errors, []);
  console.log(`\n${count} tests réussis`);
} finally {
  await browser.close();
  server.close();
}
