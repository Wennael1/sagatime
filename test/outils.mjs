// Démo + navigateur pour les tests. CHROME_PATH : autre navigateur Chromium.
import { chromium } from 'playwright-core';
import { startDemo } from '../dev/demo.mjs';

export async function ouvrir({ sw = false, ...options } = {}) {
  const demo = await startDemo({ port: 0, quiet: true });
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', serviceWorkers: sw ? 'allow' : 'block', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  await page.goto(demo.url);
  await page.fill('#lg-name', 'demo');
  await page.fill('#lg-pw', 'demo');
  await page.click('#login button');
  await page.waitForSelector('.resume');
  const aller = async (h, sel) => { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForSelector(sel); };
  return { demo, browser, context, page, erreurs, aller, vus: (id) => demo.watches.filter((w) => w.tv === String(id)).length };
}
export const jusqua = async (fn, ms = 6000) => {
  const fin = Date.now() + ms;
  for (;;) { if (await fn()) return; if (Date.now() > fin) throw new Error(`jamais vrai : ${fn}`); await new Promise((r) => setTimeout(r, 40)); }
};
