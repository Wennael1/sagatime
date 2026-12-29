import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { ouvrir, jusqua } from './outils.mjs';

let t;
before(async () => { t = await ouvrir(); });
after(async () => { await t.browser.close(); setTimeout(() => process.exit(), 50); });
const texte = (sel) => t.page.locator(sel).first().innerText();

test('cocher : l’épisode suivant s’affiche avant la réponse du serveur', async () => {
  await t.page.route('**/app/episode', async (r) => { await new Promise((ok) => setTimeout(ok, 900)); await r.continue(); });
  const avant = t.vus(101);
  assert.match(await texte('.resume .sub'), /S2 É4/);
  const debut = Date.now();
  await t.page.click('.resume .seen');
  await t.page.waitForFunction(() => document.querySelector('.resume .sub').textContent.includes('É5'));
  assert.ok(Date.now() - debut < 600, 'affichage immédiat');
  await jusqua(() => t.vus(101) === avant + 1);
  await t.page.unroute('**/app/episode');
});

test('annuler retire le visionnage', async () => {
  const avant = t.vus(101);
  await t.page.click('.toast button');
  await jusqua(() => t.vus(101) === avant - 1);
  await t.page.waitForFunction(() => document.querySelector('.resume .sub').textContent.includes('É4'));
});

test('deux coches rapides = deux épisodes, dans l’ordre', async () => {
  const carte = '[data-check="tv/tmdb/102"]';
  const avant = t.vus(102);
  await t.page.click(carte);
  await jusqua(async () => (await t.page.locator('[data-key="tv/tmdb/102"] .sub').innerText()).includes('É6'));
  await jusqua(() => t.page.locator(carte).isEnabled());
  await t.page.click(carte);
  await jusqua(() => t.vus(102) === avant + 2);
  assert.deepEqual(t.demo.watches.filter((w) => w.tv === '102').slice(-2).map((w) => w.e), [5, 6]);
});

test('échec du serveur : l’affichage revient en arrière et le dit', async () => {
  await t.page.route('**/app/episode', (r) => r.fulfill({ status: 502, json: { detail: 'panne' } }));
  const avant = await texte('[data-key="tv/tmdb/103"] .sub');
  await t.page.click('[data-check="tv/tmdb/103"]');
  await t.page.waitForSelector('.toast.err.show');
  assert.equal(await texte('[data-key="tv/tmdb/103"] .sub'), avant);
  await t.page.unroute('**/app/episode');
});

test('cocher ne décale pas la page', async () => {
  const d = await t.page.evaluate(async () => {
    let total = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) total += e.value; }).observe({ type: 'layout-shift', buffered: false });
    document.querySelector('[data-check="anime/mal/301"]').click();
    await new Promise((r) => setTimeout(r, 500));
    return total;
  });
  assert.ok(d < 0.01, `décalage ${d}`);
  await jusqua(() => t.demo.tracked.get('anime/301').progress === 14);
});

test('fiche : note, statut, puis retrait du suivi', async () => {
  await t.aller('#/item/movie/tmdb/204', '#rate');
  await t.page.selectOption('#rate', '8');
  await jusqua(() => t.demo.tracked.get('movie/204').score === 8);
  await t.page.selectOption('#status', '1');
  await jusqua(() => t.demo.tracked.get('movie/204').status === 1);
  await t.page.waitForTimeout(300);
  await t.page.selectOption('#status', 'remove');
  await t.page.click('.sheet .btn.primary');
  await t.page.waitForSelector('#add');
  assert.equal(t.demo.tracked.has('movie/204'), false);
});

test('fiche : ajout puis film vu', async () => {
  await t.page.click('#add');
  await t.page.waitForSelector('#status');
  await t.page.click('#movie-seen');
  await jusqua(() => t.demo.tracked.get('movie/204')?.status === 3);
  await t.page.waitForSelector('.done-pill');
  assert.equal(await t.page.locator('#movie-seen').count(), 0);
});

test('saison : cocher un épisode propose de rattraper les précédents', async () => {
  await t.aller('#/item/tv/tmdb/110/episodes', '.season');
  await t.page.click('.season summary .s-title');
  await t.page.click('[data-ep="4"]');
  await t.page.click('.sheet .btn.primary');
  await jusqua(() => t.vus(110) === 4);
  await t.page.waitForFunction(() => document.querySelector('.season .count').textContent === '4/10');
  assert.equal(await t.page.locator('.season').first().evaluate((d) => d.open), true, 'la saison reste ouverte');
});

test('bibliothèque : filtre et tri gardés', async () => {
  await t.aller('#/library/tv', '.lib-tools');
  await t.page.click('[data-status=""]');
  await t.page.selectOption('#lib-sort', 'title');
  const titres = await t.page.locator('.grid .tile .t').allInnerTexts();
  assert.deepEqual(titres, [...titres].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true })));
  await t.page.fill('#lib-q', 'maree');
  await jusqua(async () => (await t.page.locator('.grid .tile').count()) === 1);
  assert.equal(await t.page.evaluate(() => document.activeElement.id), 'lib-q', 'la saisie continue');
  await t.page.reload();
  await t.page.waitForSelector('.lib-tools');
  assert.equal(await t.page.inputValue('#lib-sort'), 'title');
});

test('recherche pendant la frappe et ajout', async () => {
  await t.aller('#/explore', '#sq');
  await t.page.locator('#sq').pressSequentially('zone', { delay: 30 });
  await t.page.waitForSelector('.result');
  await t.page.click('.result .add-btn');
  await jusqua(() => t.demo.tracked.has('tv/117'));
});

test('retour en arrière : position retrouvée', async () => {
  await t.aller('#/up-next', '.card');
  await t.page.evaluate(() => window.scrollTo(0, 420));
  await t.page.waitForTimeout(80);
  await t.page.locator('.card-link').nth(3).evaluate((a) => a.click());
  await t.page.waitForSelector('.detail');
  assert.equal(await t.page.evaluate(() => scrollY), 0);
  await t.page.click('#back');
  await t.page.waitForSelector('.card');
  await jusqua(async () => Math.abs((await t.page.evaluate(() => scrollY)) - 420) < 5);
});

test('aucun débordement en 320 px, sur tous les écrans', async () => {
  await t.page.setViewportSize({ width: 320, height: 640 });
  for (const [h, sel] of [['#/up-next', '.card'], ['#/upcoming', '.card'], ['#/list', '.tile'], ['#/explore', '.tile'], ['#/library/tv', '.tile'], ['#/stats', '.stat-hero'], ['#/settings', '#import-form'], ['#/item/tv/tmdb/101', '.prov'], ['#/item/manga/mal/401', '#prog']]) {
    await t.aller(h, sel);
    assert.equal(await t.page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth)), 0, h);
  }
});

test('spoilers masqués sur demande', async () => {
  await t.aller('#/settings', '#s-spoil');
  await t.page.check('#s-spoil');
  await t.aller('#/up-next', '.card');
  assert.equal(await t.page.locator('.ep-title').count(), 0);
});

test('aucune erreur JavaScript pendant tout le parcours', () => assert.deepEqual(t.erreurs, []));
