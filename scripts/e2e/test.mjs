// Tests de bout en bout sur un émulateur Android (lancés par GitHub Actions).
// Pilote la vraie application via le WebView (Playwright) et écrit un rapport lisible.
import { _android as android } from 'playwright';
import fs from 'node:fs';

const PKG = 'com.lecteurmanga.app';
const results = [];
const log = (...a) => console.log('[e2e]', ...a);
const ok = (name, info = '') => { results.push(['OK', name, info]); log('OK  ', name, info); };
const ko = (name, info = '') => { results.push(['ÉCHEC', name, info]); log('FAIL', name, info); };
fs.mkdirSync('e2e-out', { recursive: true });

const [device] = await android.devices();
log('appareil', device.model(), device.serial());

async function connect() {
  const webview = await device.webView({ pkg: PKG }, { timeout: 120000 });
  const page = await webview.page();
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
const sources = ['mangadex', 'animesama', 'fmteam', 'asura'];
const englishChapters = [];
for (const s of sources) {
  try {
    const r = await withTimeout(page.evaluate(async (s) => {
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
    if (r.image > 1000) {
      ok(`Source ${s}`, `${r.list} séries, « ${r.title} » : ${r.chapters} chapitres, ${r.pages} pages, image ${Math.round(r.image / 1024)} Ko`);
      if (r.en) englishChapters.push({ s, mangaId: r.mangaId, chapterId: r.en });
    } else ko(`Source ${s}`, JSON.stringify(r));
  } catch (e) {
    ko(`Source ${s}`, String(e.message || e).slice(0, 300));
  }
}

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
  ko('Traduction d’une image de test', String(e.message || e).slice(0, 300));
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
      await new Promise((r) => setTimeout(r, 500));
      location.hash = MR.link.read(MR.key(t.s, t.mangaId), t.chapterId);
    }, { t: target, mode });
    let boxes = 0;
    for (let i = 0; i < 24 && !boxes; i++) {
      await page.waitForTimeout(5000);
      boxes = await page.evaluate(() => document.querySelectorAll('.tr-box').length);
    }
    // Parcours de quelques pages
    await page.evaluate(async (mode) => {
      for (let k = 0; k < 4; k++) {
        if (mode === 'webtoon') document.querySelector('.rd-stage').scrollBy(0, 1500);
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
        await new Promise((r) => setTimeout(r, 4000));
      }
    }, mode);
    const state = await page.evaluate(() => ({ boxes: document.querySelectorAll('.tr-box').length, page: document.querySelector('.rd-pnum') && document.querySelector('.rd-pnum').textContent, sample: Array.from(document.querySelectorAll('.tr-box')).slice(0, 3).map((b) => b.textContent) }));
    await device.screenshot({ path: `e2e-out/lecture-${mode}.png` });
    state.boxes ? ok(`Lecture + traduction (${mode})`, `${state.boxes} bulles traduites, page ${state.page} : ${state.sample.join(' | ')}`)
      : ko(`Lecture + traduction (${mode})`, `aucune bulle traduite, page ${state.page}`);
  } catch (e) {
    ko(`Lecture + traduction (${mode})`, 'application plantée ou déconnectée : ' + String(e.message || e).slice(0, 200));
    try { page = await connect(); } catch (e2) { log('reconnexion impossible', e2.message); break; }
  }
}

await device.close();
const report = results.map(([s, n, i]) => `${s.padEnd(6)} ${n}${i ? ' — ' + i : ''}`).join('\n');
fs.writeFileSync('e2e-out/rapport.txt', report + '\n');
console.log('\n===== RAPPORT =====\n' + report + '\n===================');
process.exit(results.some(([s]) => s !== 'OK') ? 1 : 0);
