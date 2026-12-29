// Temps avant la première carte « À voir » sur un réseau de téléphone simulé.
//   node dev/mesure.mjs http://127.0.0.1:3000 <nom> <mot de passe>
// Un relais local impose latence et débit à tout le trafic : le bridage de Chrome ne
// s'applique pas aux requêtes du service worker.
import { createServer, request } from 'node:http';
import { chromium } from 'playwright-core';

const [base, user, pass] = process.argv.slice(2);
const target = new URL(base);
const CARD = process.env.CARD ?? '.card, .up-row, .resume';
const LATENCY = Number(process.env.LATENCY ?? 150);
const BYTES_PER_MS = Number(process.env.KBPS ?? 1600) / 8;
let bytes = 0;
let calls = 0;
let free = 0; // instant où la ligne redevient libre
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let slow = false;
const relay = createServer(async (req, res) => {
  calls++;
  if (slow) await wait(LATENCY);
  const up = request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, async (r) => {
    const chunks = [];
    for await (const c of r) chunks.push(c);
    const body = Buffer.concat(chunks);
    bytes += body.length + 300;
    if (slow) {
      const now = Date.now();
      free = Math.max(now, free) + (body.length + 300) / BYTES_PER_MS;
      await wait(free - now);
    }
    res.writeHead(r.statusCode, r.headers);
    res.end(body);
  });
  up.on('error', () => { res.writeHead(502); res.end(); });
  req.pipe(up);
});
await new Promise((r) => relay.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${relay.address().port}/`;

const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function open(label) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.addInitScript(() => {
    window.__cls = 0;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: 'layout-shift', buffered: true });
  });
  bytes = 0; calls = 0;
  const t = Date.now();
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForSelector(`${CARD}, #login`, { timeout: 40_000 });
  const ms = Date.now() - t;
  await page.waitForTimeout(2500);
  console.log(`${label.padEnd(22)} ${String(ms).padStart(6)} ms  ${String(calls).padStart(3)} requêtes  ${String(Math.round(bytes / 1024)).padStart(4)} Ko  décalage ${(await page.evaluate(() => window.__cls)).toFixed(3)}`);
  return page;
}

slow = true;
const first = await open('Première visite');
slow = false;
await first.fill('[name=username]', user);
await first.fill('[name=password]', pass);
await first.click('[type=submit]');
await first.waitForSelector(CARD, { timeout: 60_000 });
await first.waitForTimeout(6000); // préchargements finis
await first.close();
slow = true;
for (let i = 1; i <= 3; i++) await (await open(`Réouverture ${i}`)).close();
await browser.close();
relay.close();
