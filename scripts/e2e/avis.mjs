// Test des avis publics et des messages au créateur : l'app réelle et les vraies règles (firebase/firestore.rules) sur l'émulateur Firestore.
// EMULATOR_JAR = chemin de cloud-firestore-emulator-v1.19.8.jar (Java 11 ou plus ; les versions récentes demandent Java 25), puis npm run test:avis.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const PORT = 8085;
const EMU = `http://127.0.0.1:${PORT}`;
const emulator = spawn('java', ['-jar', process.env.EMULATOR_JAR, '--host', '127.0.0.1', '--port', String(PORT), '--rules', 'firebase/firestore.rules'], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
emulator.stdout.on('data', (d) => { log += d; });
emulator.stderr.on('data', (d) => { log += d; });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const f = path.join('web', q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0]);
  if (!fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

// Jeton non signé, accepté par l'émulateur.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (uid) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: uid, user_id: uid, aud: 'essai', iss: 'https://securetoken.google.com/essai', iat: 1, exp: 9999999999, firebase: { sign_in_provider: 'anonymous', identities: {} } })}.`;
const docs = `${EMU}/v1/projects/essai/databases/(default)/documents`;
const owner = (p, method = 'GET', body) => fetch(`${docs}/${p}`, { method, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
const as = (uid, writes) => fetch(`${docs}:commit`, { method: 'POST', headers: { Authorization: 'Bearer ' + token(uid), 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }) }).then((r) => r.status);
// Oublie le dernier envoi, pour ne pas attendre 10 s entre deux étapes.
const calm = (uid) => owner('users/' + uid, 'DELETE');

const browser = await chromium.launch();
const errors = [];
let people = 0;
async function person() {
  const uid = 'p' + ++people;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => { window.MR = { firebase: { project: 'essai', key: 'cle' } }; });
  await ctx.route('https://firestore.googleapis.com/**', async (route) => {
    const q = route.request();
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    const h = { 'Content-Type': 'application/json' };
    if (q.headers().authorization) h.Authorization = q.headers().authorization;
    const r = await fetch(q.url().replace('https://firestore.googleapis.com', EMU), { method: q.method(), headers: h, body: q.postData() || undefined });
    return route.fulfill({ status: r.status, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: await r.text() });
  });
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  await ctx.route('https://identitytoolkit.googleapis.com/**', (r) => r.fulfill({ headers: cors, json: { localId: uid, idToken: token(uid), refreshToken: 'r-' + uid, expiresIn: '3600' } }));
  await ctx.route('https://securetoken.googleapis.com/**', (r) => r.fulfill({ headers: cors, json: { user_id: uid, id_token: token(uid), refresh_token: 'r-' + uid, expires_in: '3600' } }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(uid + ' : ' + e.message));
  page.setDefaultTimeout(8000);
  await page.goto(base + '#/historique');
  await page.waitForFunction(() => window.MR && MR.sync);
  await page.evaluate(() => {
    Object.assign(MR.sources.mangadex, {
      manga: async (id) => ({ key: 'mangadex:' + id, source: 'mangadex', id, title: 'Série ' + id, cover: '', description: 'Résumé.', origLang: 'ja', tags: ['Action'], authors: ['Autrice'] }),
      chapters: async () => [1, 2, 3].map((n) => ({ id: 'c' + n, n, num: String(n), label: 'Chapitre ' + n, shortLabel: 'Ch. ' + n, lang: 'fr' })),
    });
  });
  const go = async (h) => { await page.evaluate(() => { location.hash = '#/historique'; }); await page.waitForTimeout(150); await page.evaluate((x) => { location.hash = x; }, h); };
  const reviews = async () => { await go('#/avis/mangadex/a%2Fb'); await page.waitForSelector('.rv-sum'); };
  const publish = async (name, score, text) => {
    await page.click('#rv-edit');
    if (score) await page.click(`.sheet [data-score="${score}"]`);
    await page.fill('#rv-name', name);
    await page.fill('#rv-text', text);
    await page.click('#rv-send');
  };
  const toast = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#toast').textContent) && !document.querySelector('#toast').hidden, re.source);
  return { uid, page, go, reviews, publish, toast };
}
const shot = (d, n) => process.env.SHOTS && d.page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
let count = 0;
async function test(name, fn) {
  try { await fn(); count++; console.log('OK    ' + name); } catch (e) { console.log('ÉCHEC ' + name); throw e; }
}
const M = 'mangadex%3Aa%2Fb'; // la série « a/b » : son identifiant contient un « / »
const review = (uid) => `mangas/${encodeURIComponent(M)}/reviews/${uid}`;
const name = (uid) => `projects/essai/databases/(default)/documents/mangas/${M}/reviews/${uid}`;
const time = (fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' });
const stamp = (uid, target) => ({ update: { name: `projects/essai/databases/(default)/documents/users/${uid}`, fields: { target: { stringValue: target } } }, updateTransforms: [time('lastAt')] });
const raw = (uid, f, target = uid) => [{ update: { name: name(target), fields: { name: { stringValue: f.name ?? 'Test' }, score: { integerValue: String(f.score ?? 3) }, text: { stringValue: f.text ?? '' }, reports: { integerValue: String(f.reports ?? 0) }, ...f.extra } }, updateTransforms: [time('createdAt'), time('updatedAt')] }, stamp(uid, `${M}~${target}`)];

try {
  for (let i = 0; ; i++) {
    if (await fetch(EMU).then(() => true, () => false)) break;
    if (i > 100 || emulator.exitCode !== null) throw new Error('émulateur non démarré\n' + log);
    await new Promise((r) => setTimeout(r, 200));
  }
  const A = await person();
  const B = await person();

  await test('sans avis : page vide, lecture sans créer de compte', async () => {
    await A.reviews();
    await A.page.waitForSelector('text=Sois le premier');
    assert.deepEqual(await A.page.evaluate(() => MR.reviews.myIds()), []);
  });
  await test('publier : refus clairs, brouillon gardé, puis visible par une autre personne', async () => {
    await A.publish('Léa', 4, 'Regarde www.spam.com');
    await A.toast(/liens/);
    await A.page.fill('#rv-text', 'Très bon <b>début</b>\nÀ suivre');
    await A.page.click('.sheet-wrap', { position: { x: 5, y: 5 } });
    await A.page.click('#rv-edit');
    assert.equal(await A.page.inputValue('#rv-text'), 'Très bon <b>début</b>\nÀ suivre');
    await shot(A, 'formulaire');
    await A.page.click('#rv-send');
    await A.page.waitForSelector('.rv-mine');
    await B.reviews();
    assert.equal(await B.page.textContent('.rv .rv-text'), 'Très bon <b>début</b>\nÀ suivre');
    assert.match(await B.page.textContent('.rv-sum'), /4,0.*1 note/s);
  });
  await test('moyenne, et résumé sur la fiche', async () => {
    await B.publish('Max', 1, '');
    await B.page.waitForSelector('.rv-mine');
    assert.match(await B.page.textContent('.rv-sum'), /2,5.*2 notes/s);
    await shot(B, 'avis');
    await B.go('#/manga/mangadex/a%2Fb');
    await B.page.waitForSelector('#rv-sum:has-text("2,5")');
    await B.page.waitForSelector('.ch-link');
    await shot(B, 'fiche');
  });
  await test('deux envois trop rapprochés : refusés par le serveur', async () => {
    await A.reviews();
    await A.publish('Léa', 0, 'encore');
    await A.toast(/Attends quelques secondes/);
    await calm(A.uid);
    await A.page.click('#rv-send');
    await A.page.waitForSelector('.rv-mine:has-text("encore")');
  });
  await test('règles : impossible de tricher en contournant l’app', async () => {
    for (const [label, uid, writes] of [
      ['au nom d’un autre', 'x', raw('x', {}, 'autre')],
      ['note 6', 'x', raw('x', { score: 6 })],
      ['avis vide', 'x', raw('x', { score: 0 })],
      ['lien', 'x', raw('x', { text: 'a\nHTTPS://x.y' })],
      ['texte trop long', 'x', raw('x', { text: 'a'.repeat(1001) })],
      ['e-mail en pseudo', 'x', raw('x', { name: 'a@b.fr' })],
      ['champ en plus', 'x', raw('x', { extra: { email: { stringValue: 'a' } } })],
      ['compteur truqué', 'x', raw('x', { reports: -5 })],
      ['sans délai', 'x', raw('x', {}).slice(0, 1)],
      ['effacer l’avis d’un autre', 'x', [{ delete: name(A.uid) }]],
      ['signaler sans motif', 'x', [{ transform: { document: name(A.uid), fieldTransforms: [{ fieldPath: 'reports', increment: { integerValue: '1' } }] } }, stamp('x', `${M}~${A.uid}~x`)]],
      ['plusieurs avis en un envoi', 'x', [...raw('x', {}), { ...raw('x', {})[0], update: { ...raw('x', {})[0].update, name: name('x').replace(M, 'autre') } }]],
      ['avis sans dire lequel', 'x', [raw('x', {})[0], stamp('x', 'autre')]],
      ['avis vidé sans signalement', 'x', raw('x', { name: '', score: 0 })],
      ['devenir modérateur', 'x', [{ update: { name: 'projects/essai/databases/(default)/documents/admins/x', fields: {} } }]],
    ]) assert.equal(await as(uid, writes), 403, label);
    assert.equal(await as('x', raw('x', {})), 200, 'avis normal');
    await owner(review('x'), 'DELETE');
    const r = await fetch(`${docs}/reports`, { headers: { Authorization: 'Bearer ' + token('x') } });
    assert.equal(r.status, 403, 'lire les signalements');
  });

  const signal = async (d) => {
    await d.reviews();
    await d.page.click(`[data-report="${A.uid}"]`);
    await d.page.click('.sheet-opt:has-text("Spam")');
    await d.toast(/signalé/);
  };
  await test('signalement : caché chez moi, puis chez tous au troisième', async () => {
    await calm(B.uid);
    await signal(B);
    assert.equal(await B.page.locator(`[data-report="${A.uid}"]`).count(), 0);
    const C = await person();
    await signal(C);
    const E = await person();
    await E.reviews();
    assert.equal(await E.page.locator(`[data-report="${A.uid}"]`).count(), 1);
    await signal(E);
    const F = await person();
    await F.reviews();
    assert.equal(await F.page.locator(`[data-report="${A.uid}"]`).count(), 0);
  });
  const mod = await person();
  await test('modération : réservée au créateur, garder un avis', async () => {
    await mod.go('#/moderation');
    await mod.page.waitForSelector('#rv-id');
    assert.equal(await mod.page.textContent('#rv-id'), mod.uid);
    await owner(`admins?documentId=${mod.uid}`, 'POST', { fields: {} });
    await mod.go('#/moderation');
    await mod.page.waitForSelector('text=3 signalements : Spam ou publicité');
    await shot(mod, 'moderation');
    await mod.page.click('[data-mod=keep]');
    await mod.page.waitForSelector('text=Aucun avis signalé');
    assert.equal((await (await owner(review(A.uid))).json()).fields.reports.integerValue, '0');
  });
  await test('modération : supprimer et bloquer l’auteur', async () => {
    const G = await person();
    await signal(G);
    await mod.go('#/moderation');
    await mod.page.click('[data-mod=ban]');
    await mod.page.waitForSelector('text=Aucun avis signalé');
    assert.equal((await owner(review(A.uid))).status, 404);
    await calm(A.uid);
    await A.reviews();
    await A.publish('Léa', 5, 'de retour');
    await A.toast(/refusé/);
  });
  await test('avis signalé puis supprimé par son auteur : vidé, sans perdre ses signalements', async () => {
    const G = await person();
    await G.reviews();
    await G.page.click(`[data-report="${B.uid}"]`);
    await G.page.click('.sheet-opt >> nth=0');
    await G.toast(/signalé/);
    await calm(B.uid);
    await B.reviews();
    await B.page.click('#rv-del');
    await B.page.click('.sheet-opt >> nth=0');
    await B.page.waitForSelector('.rv-mine', { state: 'detached' });
    const left = async () => (await (await owner(review(B.uid))).json()).fields;
    assert.deepEqual([(await left()).name.stringValue, (await left()).text.stringValue, (await left()).reports.integerValue], ['', '', '1']);
    assert.equal(await as(B.uid, [{ delete: name(B.uid) }]), 403, 'effacer un avis signalé');
    await G.reviews();
    assert.equal(await G.page.locator('.rv').count(), 0);
    await calm(B.uid);
    await B.publish('Max', 2, 'revenu');
    await B.page.waitForSelector('.rv-mine:has-text("revenu")');
    assert.equal((await left()).reports.integerValue, '1');
    await calm(B.uid);
    await B.page.click('#rv-del');
    await B.page.click('.sheet-opt >> nth=0');
    await B.page.waitForSelector('.rv-mine', { state: 'detached' });
    await mod.go('#/moderation');
    await mod.page.click('[data-mod=keep]');
    await mod.page.waitForSelector('text=Aucun avis signalé');
    assert.equal((await owner(review(B.uid))).status, 404);
  });
  await test('modération : un signalement truqué ne fait pas supprimer un autre avis', async () => {
    assert.equal(await as('v', raw('v', { text: 'visé' })), 200);
    const other = { ...raw('v', { text: 'innocent' })[0] };
    other.update = { ...other.update, name: name('v').replace(M, 'mangadex%3Aautre') };
    await calm('v');
    assert.equal(await as('v', [other, stamp('v', 'mangadex%3Aautre~v')]), 200);
    const s = (v) => ({ stringValue: v });
    assert.equal(await as('w', [
      { update: { name: `projects/essai/databases/(default)/documents/reports/${M}~v~w`, fields: { manga: s('mangadex:autre'), title: s('x'), author: s('v'), name: s('Test'), score: { integerValue: '3' }, text: s('visé'), reason: s('spam') } }, updateTransforms: [time('at')] },
      stamp('w', `${M}~v~w`),
    ]), 200);
    await mod.go('#/moderation');
    await mod.page.click('[data-mod=delete]');
    await mod.page.waitForSelector('text=Aucun avis signalé');
    assert.equal((await owner(review('v'))).status, 404);
    assert.equal((await owner('mangas/mangadex%253Aautre/reviews/v')).status, 200);
  });
  await test('plus de 30 avis : « Afficher plus »', async () => {
    for (let i = 0; i < 35; i++) assert.equal(await as('n' + i, raw('n' + i, { name: 'Lecteur ' + i, text: 'Avis ' + i })), 200);
    await B.reviews();
    assert.equal(await B.page.locator('.rv').count(), 30);
    await B.page.click('#rv-more');
    await B.page.waitForFunction(() => document.querySelectorAll('.rv').length === 35);
    assert.equal(await B.page.locator('#rv-more').count(), 0);
  });
  const mail = `projects/essai/databases/(default)/documents/`;
  const letter = (uid, f = {}, id = 'm-' + uid, pointer = id) => [
    { update: { name: `${mail}messages/${id}`, fields: { author: { stringValue: uid }, topic: { stringValue: 'idee' }, text: { stringValue: 'Bonjour' }, reply: { stringValue: '' }, version: { stringValue: 'Site web' }, ...f } }, updateTransforms: [time('at')] },
    { update: { name: `${mail}contacts/${uid}`, fields: { message: { stringValue: pointer } } }, updateTransforms: [time('lastAt')] },
    stamp(uid, pointer),
  ];
  const H = await person();
  await test('contact : message envoyé depuis les Réglages, brouillon gardé en cas de refus', async () => {
    await H.go('#/reglages');
    await H.page.click('#btn-contact');
    await H.toast(/Écris d'abord/);
    await H.page.fill('#contact-text', 'Le <b>chapitre 12</b> ne s’ouvre pas.\nMerci');
    await H.page.fill('#contact-reply', 'pas une adresse');
    await H.page.click('#btn-contact');
    await H.toast(/pas valide/);
    await H.page.fill('#contact-reply', 'lea@exemple.fr');
    await H.page.locator('#contact-box').scrollIntoViewIfNeeded();
    await shot(H, 'contact');
    await H.page.click('#btn-contact');
    await H.toast(/Message envoyé/);
    assert.equal(await H.page.inputValue('#contact-text'), '');
    await calm(H.uid);
    await H.page.fill('#contact-text', 'Encore');
    await H.page.click('#btn-contact');
    await H.toast(/toutes les 5 minutes/);
    assert.equal(await H.page.inputValue('#contact-text'), 'Encore');
    assert.equal(await H.page.locator('#contact-inbox a').count(), 0);
    await H.go('#/messages');
    await H.page.waitForSelector('text=Réservé au créateur');
  });
  await test('contact, règles : impossible de lire, falsifier ou inonder', async () => {
    for (const [label, writes] of [
      ['au nom d’un autre', letter('y', { author: { stringValue: 'z' } })],
      ['vide', letter('y', { text: { stringValue: '' } })],
      ['trop long', letter('y', { text: { stringValue: 'a'.repeat(1501) } })],
      ['sujet inconnu', letter('y', { topic: { stringValue: 'pub' } })],
      ['adresse trop longue', letter('y', { reply: { stringValue: 'a'.repeat(101) } })],
      ['champ en plus', letter('y', { lu: { stringValue: 'oui' } })],
      ['sans délai', [letter('y')[0], stamp('y', 'm-y')]],
      ['deux messages en un envoi', [letter('y')[0], ...letter('y', {}, 'm2')]],
    ]) assert.equal(await as('y', writes), 403, label);
    assert.equal(await as('y', letter('y')), 200, 'message normal');
    await calm('y');
    assert.equal(await as('y', letter('y', {}, 'm3')), 403, 'deuxième message avant 5 minutes');
    assert.equal(await as('y', [{ delete: `${mail}contacts/y` }]), 403, 'effacer son délai');
    assert.equal(await as('y', [{ delete: `${mail}messages/m-y` }]), 403, 'effacer un message');
    for (const p of ['messages', 'messages/m-y', 'contacts/y']) {
      for (const h of [{}, { Authorization: 'Bearer ' + token('y') }]) assert.equal((await fetch(`${docs}/${p}`, { headers: h })).status, 403, 'lire ' + p);
    }
  });
  await test('contact : le créateur lit, supprime et bloque', async () => {
    await mod.go('#/reglages');
    await mod.page.click('text=Messages reçus (2)');
    await mod.page.waitForSelector('text=lea@exemple.fr');
    assert.equal(await mod.page.locator('.rv-text >> text=Le <b>chapitre 12</b>').count(), 1);
    await shot(mod, 'messages');
    await mod.page.click('.rv:has-text("Bonjour") [data-ban]');
    await mod.page.click('.sheet-opt >> nth=0');
    await mod.page.waitForFunction(() => document.querySelectorAll('.rv').length === 1);
    await owner('contacts/y', 'DELETE');
    assert.equal(await as('y', letter('y')), 403, 'auteur bloqué');
    await mod.page.click('[data-msg]:not([data-ban])');
    await mod.page.click('.sheet-opt >> nth=0');
    await mod.page.waitForSelector('text=Aucun message');
  });
  await test('données piégées d’un site source : affichées comme du texte, aucun script exécuté', async () => {
    const page = await browser.newPage();
    const refused = [];
    page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) refused.push(m.text()); });
    await page.goto(base + '#/historique');
    await page.waitForFunction(() => window.MR && MR.sync);
    await page.evaluate(() => {
      const bad = '"><img src=x onerror="window.__pwned=1">';
      Object.assign(MR.sources.mangadex, {
        manga: async (id) => ({ key: 'mangadex:' + id, source: 'mangadex', id, title: bad, cover: bad, description: bad, origLang: 'ja', tags: [bad], authors: [bad], status: bad, year: bad }),
        chapters: async () => [1, 2].map((n) => ({ id: 'c' + n + bad, n, num: String(n), label: bad, shortLabel: bad, lang: n + bad, group: bad })),
      });
      location.hash = '#/manga/mangadex/piege';
    });
    await page.waitForSelector('.ch-mark');
    assert.equal(await page.locator('#view img[src="x"]').count(), 0, 'balise injectée');
    await page.click('.ch-mark >> nth=0');
    await page.waitForSelector('.sheet-opt');
    // Même si un oubli laissait passer une balise, le navigateur refuse d'exécuter son script.
    await page.evaluate(() => { document.querySelector('#view').innerHTML = '<img src=x onerror="window.__pwned=1">'; });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__pwned), undefined);
    assert.equal(refused.length, 1, refused.join('\n'));
    // La traduction relit les images déjà chargées (adresses blob:).
    assert.equal(await page.evaluate(async () => (await (await fetch(URL.createObjectURL(new Blob(['ok'])))).text())), 'ok');
  });
  await test('sans configuration : aucune trace des avis', async () => {
    const page = await browser.newPage();
    await page.addInitScript(() => { window.MR = { firebase: { project: '', key: '' } }; });
    await page.goto(base + '#/reglages');
    await page.waitForSelector('#btn-cache');
    assert.equal(await page.locator('text=Modération des avis').count(), 0);
    assert.equal(await page.locator('text=Contacter le créateur').count(), 0);
  });
  assert.deepEqual(errors, []);
  console.log(`\n${count} tests réussis`);
} finally {
  await browser.close();
  server.close();
  emulator.kill();
}
