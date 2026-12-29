import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../dev/demo.mjs';

let url;
let demo;
let cookie;
before(async () => { demo = await startDemo({ port: 0, quiet: true }); ({ url } = demo); });
after(() => setTimeout(() => process.exit(), 50));
const appel = (path, { method = 'GET', body, headers = {} } = {}) => fetch(new URL(path, url), {
  method, headers: { 'X-Requested-With': 'ytui', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body && JSON.stringify(body),
});

test('sans session : données refusées', async () => {
  for (const p of ['/app/boot', '/app/library?type=tv', '/api/v1/media/tv/', '/app/export', '/app/users']) assert.equal((await appel(p)).status, 401, p);
});
test('mauvais mot de passe refusé, bon accepté (cookie HttpOnly)', async () => {
  assert.equal((await appel('/auth/login', { method: 'POST', body: { username: 'demo', password: 'non' } })).status, 401);
  const r = await appel('/auth/login', { method: 'POST', body: { username: 'demo', password: 'demo' } });
  assert.ok(r.ok);
  assert.match(r.headers.get('set-cookie'), /HttpOnly/i);
  cookie = r.headers.get('set-cookie').split(';')[0];
});
test('écriture sans l’en-tête de l’app refusée (CSRF)', async () => {
  const r = await fetch(new URL('/app/rate', url), { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});
test('premier écran complet en un appel', async () => {
  const b = await (await appel('/app/boot')).json();
  assert.equal(b.user.name, 'demo');
  assert.ok(b.upNext.cards.length > 4);
  const c = b.upNext.cards.find((x) => x.id === '101');
  assert.equal(c.next.episode, 4);
  assert.equal(c.next.following.episode, 5);
});
test('note hors limites refusée', async () => {
  for (const score of [11, -1, 'x']) assert.equal((await appel('/app/rate', { method: 'POST', body: { type: 'tv', source: 'tmdb', id: '101', score } })).status, 400, String(score));
});
test('fichiers : compression, ETag, cache long des adresses versionnées', async () => {
  const page = await (await appel('/')).text();
  assert.doesNotMatch(page, /__VERSION__|__PRELOAD__/);
  const css = /\/style\.css\?v=[\w-]+/.exec(page)[0];
  const r = await appel(css, { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(r.headers.get('content-encoding'), 'br');
  assert.match(r.headers.get('cache-control'), /immutable/);
  const js = await appel('/js/app.js');
  const suite = await appel('/js/app.js', { headers: { 'If-None-Match': js.headers.get('etag') } });
  assert.equal(suite.status, 304);
});
test('chemins hors du dossier public refusés', async () => {
  for (const p of ['/..%2fserver.js', '/%2e%2e/package.json', '/js/..%5c..%5cserver.js']) {
    assert.doesNotMatch(await (await appel(p)).text(), /createServer|"scripts"/, p);
  }
});
const vus = (id) => demo.watches.filter((w) => w.tv === id).length;
test('adresse invalide : 400, le serveur reste debout', async () => {
  const { connect } = await import('node:net');
  const { port } = new URL(url);
  const rep = await new Promise((ok, ko) => {
    const s = connect(Number(port), '127.0.0.1', () => s.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
    let t = ''; s.on('data', (d) => { t += d; }).on('end', () => ok(t)).on('error', ko);
  });
  assert.match(rep, /^HTTP\/1.1 400/);
  assert.equal((await appel('/healthz')).status, 200);
});
test('retirer un visionnage sur deux : il en reste un', async () => {
  const body = { source: 'tmdb', id: '101', season: 1, episode: 1 };
  const vues = async () => (await (await appel('/app/episodes?source=tmdb&id=101&season=1')).json()).find((e) => e.episode === 1).views;
  const avant = await vues();
  await appel('/app/episode', { method: 'POST', body });
  assert.equal(await vues(), avant + 1);
  await appel('/app/episode', { method: 'DELETE', body });
  assert.equal(await vues(), avant);
});
test('épisode coché hors de l’app : « À voir » suit', async (t) => {
  const lire = async () => (await (await appel('/app/boot?wait=1')).json()).upNext.cards.find((x) => x.id === '101').next;
  const n = await lire();
  demo.watches.push({ id: 9_999_999, tv: '101', s: n.season, e: n.episode, end: new Date().toISOString() });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 90_000 });
  const apres = await lire();
  t.mock.timers.reset();
  assert.equal(apres.episode, n.episode + 1);
});
test('animé fini puis annulé : de nouveau « En cours »', async () => {
  const b = await (await appel('/app/boot?wait=1')).json();
  const c = b.upNext.cards.find((x) => x.type === 'anime' && x.max);
  const met = (progress) => appel('/app/progress', { method: 'POST', body: { type: 'anime', source: c.source, id: c.id, progress } });
  await met(c.max);
  assert.equal(demo.tracked.get(`anime/${c.id}`).status, 3);
  await met(c.max - 1);
  assert.equal(demo.tracked.get(`anime/${c.id}`).status, 1);
});
test('épisode suivant illisible : la coche reste un succès', async () => {
  const avant = vus('101');
  demo.panne((p) => /\/seasons\//.test(p));
  const r = await appel('/app/episode', { method: 'POST', body: { source: 'tmdb', id: '101', season: 1, episode: 5 } });
  demo.panne(null);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).stale, true);
  assert.equal(vus('101'), avant + 1);
});
test('jeton Yamtrack refusé : 502 expliqué, pas une déconnexion', async () => {
  demo.panne(() => true, 401);
  const r = await appel('/api/v1/media/tv/');
  demo.panne(null);
  assert.equal(r.status, 502);
  assert.match((await r.json()).detail, /YAMTRACK_TOKEN/);
});
test('connexions ouvertes ensemble : la limite d’essais tient', async () => {
  const codes = await Promise.all(Array.from({ length: 30 }, () => appel('/auth/login', { method: 'POST', body: { username: 'demo', password: 'non' } }).then((r) => r.status)));
  assert.ok(codes.filter((c) => c === 401).length <= 10, codes.join());
});
test('version de Yamtrack : l’ancienne API (400 ou 500 sur AniList) est reconnue', async () => {
  const { createYamtrack } = await import('../lib/yamtrack.js');
  for (const [code, attendu] of [[400, false], [500, false], [404, true]]) {
    demo.panne((p) => /anilist/.test(p), code);
    const { origin } = new URL(process.env.YAMTRACK_URL);
    assert.equal(await createYamtrack({ baseUrl: origin, token: 'x' }).moderne(), attendu, String(code));
  }
  demo.panne(null);
});
