import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../dev/demo.mjs';

let url;
let cookie;
before(async () => { ({ url } = await startDemo({ port: 0, quiet: true })); });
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
