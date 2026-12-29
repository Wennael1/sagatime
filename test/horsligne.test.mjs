import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { ouvrir, jusqua } from './outils.mjs';

let t;
before(async () => {
  t = await ouvrir({ sw: true });
  await t.page.waitForFunction(() => navigator.serviceWorker.controller);
  await t.page.reload();
  await t.page.waitForSelector('.resume');
  await t.page.waitForTimeout(500);
});
after(async () => { await t.browser.close(); setTimeout(() => process.exit(), 50); });

test('réouverture sans réseau : la liste est là', async () => {
  await t.context.setOffline(true);
  await t.page.reload();
  await t.page.waitForSelector('.resume');
  await t.page.waitForSelector('#offline:not([hidden])');
});

test('coche hors ligne gardée, puis envoyée au retour du réseau', async () => {
  const avant = t.vus(102);
  await t.page.click('[data-check="tv/tmdb/102"]');
  await t.page.waitForFunction(() => /1 en attente/.test(document.querySelector('#offline').textContent));
  await t.page.reload();
  await t.page.waitForSelector('[data-key="tv/tmdb/102"]');
  assert.match(await t.page.locator('[data-key="tv/tmdb/102"] .sub').innerText(), /É6/, 'la coche survit au rechargement');
  assert.equal(t.vus(102), avant);
  await t.context.setOffline(false);
  await jusqua(() => t.vus(102) === avant + 1);
  await t.page.waitForFunction(() => document.querySelector('#offline').hidden);
  assert.match(await t.page.locator('[data-key="tv/tmdb/102"] .sub').innerText(), /É6/);
});

test('coche envoyée puis réseau coupé : la réponse gardée, plus ancienne, ne l’efface pas', async () => {
  const sub = t.page.locator('[data-key="tv/tmdb/102"] .sub');
  const envoi = t.page.waitForResponse((r) => r.url().endsWith('/app/episode'));
  await t.page.click('[data-check="tv/tmdb/102"]');
  await envoi;
  await t.page.waitForFunction(() => localStorage.getItem('ytui-edited'));
  await t.context.setOffline(true);
  await t.page.reload();
  await t.page.waitForSelector('#offline:not([hidden])');
  await t.page.waitForTimeout(300);
  assert.match(await sub.innerText(), /É7/);
  await t.context.setOffline(false);
});

test('deux onglets : la file n’est envoyée qu’une fois', async () => {
  const p2 = await t.context.newPage();
  await p2.goto(t.demo.url);
  await p2.waitForSelector('.resume');
  await t.page.reload();
  await t.page.waitForSelector('.resume');
  const avant = t.vus(102);
  await t.context.setOffline(true);
  await t.page.click('[data-check="tv/tmdb/102"]');
  await t.page.waitForFunction(() => /1 en attente/.test(document.querySelector('#offline').textContent));
  await t.context.setOffline(false);
  await jusqua(() => t.vus(102) > avant);
  await t.page.waitForTimeout(600);
  assert.equal(t.vus(102), avant + 1);
  await p2.close();
});

test('déconnexion : rien ne reste sur l’appareil', async () => {
  await t.aller('#/settings', '#logout');
  await t.page.click('#logout');
  await t.page.waitForSelector('#login');
  const reste = await t.page.evaluate(async () => [localStorage.getItem('ytui-boot'), await caches.has('ytui-data')]);
  assert.deepEqual(reste, [null, false]);
  assert.deepEqual(t.erreurs, []);
});
