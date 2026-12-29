// Captures du README, prises sur la démonstration : npm run captures
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { startDemo } from './demo.mjs';

const OUT = new URL('../docs/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const file = (n) => decodeURIComponent(new URL(n, OUT).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const { url } = await startDemo({ port: 0, quiet: true });
const browser = await chromium.launch({ channel: 'chrome' });

async function session({ width, height, theme, mobile }, shots) {
  const c = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, locale: 'fr-FR', serviceWorkers: 'block' });
  const p = await c.newPage();
  await p.addInitScript((t) => localStorage.setItem('ytui-settings', JSON.stringify({ theme: t })), theme);
  await p.goto(url);
  await p.fill('#lg-name', 'demo');
  await p.fill('#lg-pw', 'demo');
  await p.click('#login button');
  await p.waitForSelector('.resume');
  for (const [name, hash, sel, act] of shots) {
    await p.evaluate((h) => { location.hash = h; }, hash);
    await p.waitForSelector(sel);
    await act?.(p);
    await p.waitForFunction(() => [...document.images].filter((i) => { const r = i.getBoundingClientRect(); return r.width && r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0; }).every((i) => i.complete), null, { timeout: 8000 });
    await p.waitForTimeout(500);
    await p.screenshot({ path: file(name) });
  }
  await c.close();
}
const phone = { width: 390, height: 800, mobile: true };
await Promise.all([
  session({ ...phone, theme: 'dark' }, [['a-voir.png', '#/up-next', '.resume'], ['a-venir.png', '#/upcoming', '.card'], ['explorer.png', '#/explore', '.tile'],
    ['episodes.png', '#/item/tv/tmdb/101/episodes', '.season', async (p) => { await p.locator('.season summary .s-title').nth(1).click(); await p.waitForSelector('.ep'); }]]),
  session({ ...phone, theme: 'light' }, [['bibliotheque.png', '#/library/tv', '.tile'], ['stats.png', '#/stats', '.stat-hero'], ['fiche.png', '#/item/movie/tmdb/201', '.prov']]),
  session({ width: 1280, height: 800, theme: 'dark', mobile: false }, [['ordinateur.png', '#/up-next', '.resume']]),
]);
// Bannière : trois écrans côte à côte.
const p = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
const b64 = (n) => `data:image/png;base64,${readFileSync(file(n), 'base64')}`;
const font = readFileSync(new URL('../public/fonts/sofia-sans-condensed.woff2', import.meta.url), 'base64');
await p.setContent(`<style>@font-face{font-family:S;src:url(data:font/woff2;base64,${font});font-weight:500 800}
body{margin:0;width:1280px;height:720px;overflow:hidden;position:relative;background:#18303c;color:#f1f5f2;font-family:S}
h1{position:absolute;left:72px;top:248px;margin:0;font-size:112px;line-height:.95;font-weight:800}p{position:absolute;left:76px;top:376px;margin:0;width:390px;font-size:33px;line-height:1.2;font-weight:500;color:#c3d3d6}
.l{position:absolute;left:56px;top:92px;width:150px}.e{position:absolute;width:262px;border-radius:26px;border:7px solid #0a161d}</style>
<img class="l" src="data:image/svg+xml;base64,${readFileSync(new URL('../public/icon.svg', import.meta.url), 'base64')}"><h1>Sagatime</h1><p>Séries, films, animés et manga. Ouvrir, cocher, refermer.</p>
<img class="e" style="left:500px;top:150px" src="${b64('bibliotheque.png')}"><img class="e" style="left:744px;top:64px" src="${b64('a-voir.png')}"><img class="e" style="left:988px;top:150px" src="${b64('episodes.png')}">`);
await p.waitForTimeout(400);
await p.screenshot({ path: file('banniere.png') });
await browser.close();
process.exit(0);
