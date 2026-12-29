// Démonstration sans Yamtrack ni Internet : `npm run demo`, puis http://localhost:3000
// (nom « demo », mot de passe « demo »). Un faux Yamtrack et un faux TMDB, en mémoire,
// répondent avec des titres inventés ; tout est remis à zéro à chaque lancement.
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TITLES, GENRES, episodeTitle } from './catalogue.mjs';
import { draw } from './decor.mjs';

const DAY = 86_400_000;
const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);

// ---------- Données ----------
const now = Date.now();
let ids = 1000;
const find = (type, id) => TITLES.find((t) => t.type === type && t.id === String(id));
const tracked = new Map(); // "type/id" → suivi
const watches = []; // visionnages d'épisodes
const airDate = (t, s, e) => {
  // Séries en cours : la dernière saison sort en ce moment, un épisode par semaine.
  const last = s === t.seasons.length;
  if (t.airing && last) return day(now + (e - Math.max(2, t.seasons[s - 1] - 2)) * 7 * DAY + 2 * DAY);
  return day(Date.UTC(t.year - (t.seasons.length - s), 2, 1) + e * 7 * DAY);
};
for (const t of TITLES) {
  if (t.status == null) continue;
  const at = now - t.ago * DAY;
  tracked.set(`${t.type}/${t.id}`, { id: ids++, status: t.status, score: t.score, progress: t.progress ?? (t.type === 'movie' && t.status === 3 ? 1 : 0), created: iso(at - 9 * DAY), at: iso(at), end: t.status === 3 ? iso(at) : null });
  let left = t.seen ?? 0;
  (t.seasons ?? []).forEach((n, i) => { for (let e = 1; e <= n && left > 0; e++, left--) watches.push({ id: ids++, tv: t.id, s: i + 1, e, end: iso(at - (left - 1) * 2.6 * DAY) }); });
}

// ---------- Faux Yamtrack ----------
const img = (t, kind = 'w500') => `/demo/${kind}/${t.id}.svg`;
const still = (t, s, e) => `/demo/w780/${t.id}-${s}-${e}.svg`;
const item = (t, extra = {}) => ({ media_id: t.id, source: t.source, media_type: t.type, title: t.title, image: img(t), season_number: null, episode_number: null, ...extra });
const row = (t) => {
  const r = tracked.get(`${t.type}/${t.id}`);
  return { id: r?.id ?? null, consumption_id: r?.id ?? null, item: item(t), item_id: `${t.type}/${t.source}/${t.id}`, parent_id: null, tracked: Boolean(r), created_at: r?.created ?? null,
    score: r?.score ?? null, status: r?.status ?? null, progress: r?.progress ?? null, progressed_at: r?.at ?? null, start_date: null, end_date: r?.end ?? null, notes: '', lists: [] };
};
const watchRow = (w) => {
  const t = find('tv', w.tv);
  return { id: w.id, consumption_id: w.id, item: item(t, { media_type: 'episode', image: still(t, w.s, w.e), season_number: w.s, episode_number: w.e }), tracked: true,
    created: w.end, created_at: w.end, score: null, status: 3, progress: 1, progressed_at: w.end, start_date: null, end_date: w.end, notes: '', lists: [] };
};
const page = (all, q) => {
  const limit = Number(q.get('limit') ?? 20); const offset = Number(q.get('offset') ?? 0);
  return { pagination: { total: all.length, limit, offset, next: offset + limit < all.length ? 'suite' : null, previous: null }, results: all.slice(offset, offset + limit) };
};
const similar = (t) => TITLES.filter((x) => x.type === t.type && x.id !== t.id && !tracked.has(`${x.type}/${x.id}`));

function yamtrack(method, path, q, body) {
  const p = path.replace(/^\/api\/v1\//, '').split('/').filter(Boolean);
  const [root, type, source, id, s, e, sub, hist] = p;
  if (root === 'search') return page(TITLES.filter((t) => t.type === type && t.title.toLowerCase().includes((q.get('search') ?? '').toLowerCase())).map((t) => ({ ...item(t), release_year: t.year })), q);
  if (root === 'calendar') {
    const ev = TITLES.filter((t) => t.airing && tracked.get(`tv/${t.id}`)?.status != null).flatMap((t) => {
      const n = t.seasons.length;
      return Array.from({ length: t.seasons[n - 1] }, (_, i) => ({ item: item(t, { media_type: 'season', season_number: n }), content_number: i + 1, datetime: `${airDate(t, n, i + 1)}T20:00:00Z` }));
    }).filter((x) => x.datetime >= `${q.get('start_date')}` && x.datetime.slice(0, 10) <= q.get('end_date'));
    return page(ev, q);
  }
  if (root !== 'media') return null;
  if (method === 'POST' && type === 'episode') {
    const w = { id: ids++, tv: String(body.media_id), s: body.season_number, e: body.episode_number, end: body.end_date };
    watches.push(w);
    return watchRow(w);
  }
  if (type === 'episode') return page(watches.map(watchRow), q);
  if (method === 'POST') {
    const key = `${type}/${body.media_id}`;
    tracked.set(key, { id: ids++, status: body.status ?? 0, score: null, progress: body.progress ?? 0, created: iso(Date.now()), at: iso(Date.now()), end: null });
    return row(find(type, body.media_id));
  }
  if (!source) {
    const st = q.get('status');
    return page(TITLES.filter((t) => (!type || t.type === type) && tracked.has(`${t.type}/${t.id}`)).map(row).filter((r) => st == null || r.status === Number(st)), q);
  }
  const t = find(type, id);
  if (!t) return null;
  const key = `${type}/${id}`;
  if (s === 'recommendations') return similar(t).map((x) => item(x));
  if (s === 'seasons') return page(t.seasons.map((_, i) => ({ item: item(t, { media_type: 'season', title: `Saison ${i + 1}`, season_number: i + 1 }), tracked: true })), q);
  if (e === 'episodes') {
    const n = Number(s);
    return page(Array.from({ length: t.seasons[n - 1] ?? 0 }, (_, i) => ({ item: item(t, { media_type: 'episode', title: episodeTitle(t, n, i + 1), image: still(t, n, i + 1), season_number: n, episode_number: i + 1 }), tracked: watches.some((w) => w.tv === t.id && w.s === n && w.e === i + 1) })), q);
  }
  if (s && e) {
    const mine = watches.filter((w) => w.tv === t.id && w.s === Number(s) && w.e === Number(e));
    if (sub === 'history' && method === 'GET') return page(mine.map(watchRow), q);
    if (method === 'DELETE') {
      for (const w of mine) if (!hist || w.id === Number(hist)) watches.splice(watches.indexOf(w), 1);
      return {};
    }
    return { title: episodeTitle(t, Number(s), Number(e)), media_type: 'episode', details: { air_date: airDate(t, Number(s), Number(e)), runtime: t.runtime } };
  }
  if (method === 'DELETE') {
    tracked.delete(key);
    for (let i = watches.length - 1; i >= 0; i--) if (type === 'tv' && watches[i].tv === id) watches.splice(i, 1);
    return {};
  }
  if (method === 'PATCH') {
    const r = tracked.get(key);
    Object.assign(r, body, { at: iso(Date.now()) });
    r.end = r.status === 3 ? r.end ?? iso(Date.now()) : null;
    return row(t);
  }
  const r = tracked.get(key);
  return { media_id: t.id, source: t.source, media_type: type, title: t.title, image: img(t), synopsis: t.pitch, genres: t.genres.map((g) => GENRES[g]), score: t.vote, source_url: null,
    max_progress: type === 'tv' ? t.seasons.reduce((a, b) => a + b, 0) : t.max ?? 1, details: { runtime: `${t.runtime}m` }, tracked: Boolean(r),
    consumptions: r ? [{ consumption_id: r.id, created: r.created, score: r.score, progress: r.progress, progressed_at: r.at, status: r.status, end_date: r.end, notes: '' }] : [] };
}

// ---------- Faux TMDB et AniList ----------
const card = (t) => ({ id: Number(t.id), title: t.title, name: t.title, poster_path: `/${t.id}.svg`, release_date: `${t.year}-03-12`, first_air_date: `${t.year}-03-12`, vote_average: t.vote });
const PROVIDERS = [['Séance+', 1], ['Bobine', 2], ['Ciné Club', 3]];
function tmdb(path, q) {
  const [kind, a, b, c] = path.split('/').filter(Boolean);
  const list = (all) => ({ page: 1, total_pages: 1, results: all.map(card) });
  if (kind === 'genre') return { genres: Object.entries(GENRES).map(([id, name]) => ({ id: Number(id), name })) };
  if (kind === 'trending') return list(TITLES.filter((t) => t.type === a).reverse());
  if (kind === 'discover') return list(TITLES.filter((t) => t.type === a && (q.get('with_genres') ?? '').split(',').every((g) => t.genres.includes(Number(g)))));
  if (kind === 'search') return list(TITLES.filter((t) => t.type === a && t.title.toLowerCase().includes((q.get('query') ?? '').toLowerCase())));
  const t = find(kind, a);
  if (!t) return null;
  if (b === 'season') {
    const n = Number(c);
    return { episodes: Array.from({ length: t.seasons[n - 1] ?? 0 }, (_, i) => ({ episode_number: i + 1, name: episodeTitle(t, n, i + 1), overview: t.pitch, still_path: `/${t.id}-${n}-${i + 1}.svg`, runtime: t.runtime, air_date: airDate(t, n, i + 1) })) };
  }
  const prov = (list2) => list2.map(([name, i]) => ({ provider_name: name, logo_path: `/logo${i}.svg`, display_priority: i }));
  const out = { ...card(t), overview: t.pitch, backdrop_path: `/${t.id}-0-0.svg`, genres: t.genres.map((g) => ({ id: g, name: GENRES[g] })), recommendations: { results: similar(t).map(card) },
    'watch/providers': { results: { FR: { link: 'https://www.themoviedb.org/', flatrate: prov([PROVIDERS[t.seed % 3]]), rent: prov([PROVIDERS[(t.seed + 1) % 3]]) } } }, videos: { results: [] },
    content_ratings: { results: [{ iso_3166_1: 'FR', rating: '12' }] }, release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [{ certification: 'U' }] }] } };
  if (kind === 'movie') return { ...out, runtime: t.runtime };
  const n = t.seasons.length;
  const eps = Array.from({ length: t.seasons[n - 1] }, (_, i) => ({ season_number: n, episode_number: i + 1, air_date: airDate(t, n, i + 1) }));
  return { ...out, number_of_seasons: n, number_of_episodes: t.seasons.reduce((x, y) => x + y, 0), seasons: t.seasons.map((count, i) => ({ season_number: i + 1, name: `Saison ${i + 1}`, episode_count: count, air_date: airDate(t, i + 1, 1) })),
    last_episode_to_air: eps.filter((e) => e.air_date <= day(now)).at(-1) ?? null, next_episode_to_air: eps.find((e) => e.air_date > day(now)) ?? null, networks: [{ name: PROVIDERS[t.seed % 3][0] }],
    episode_run_time: [t.runtime], status: t.airing ? 'Returning Series' : 'Ended', in_production: t.airing, last_air_date: airDate(t, n, t.seasons[n - 1]) };
}
const anilist = (query) => ({ data: { Page: { pageInfo: { hasNextPage: false }, media: TITLES.filter((t) => t.type === (/type: MANGA/.test(query) ? 'manga' : 'anime')).reverse()
  .map((t) => ({ idMal: Number(t.id), title: { romaji: t.title, english: t.title }, coverImage: { large: img(t) }, startDate: { year: t.year } })) } } });

// ---------- Serveurs ----------
async function readBody(req) { let s = ''; for await (const c of req) s += c; try { return JSON.parse(s); } catch { return null; } }
let broken = null; // panne simulée par les tests
const fake = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://demo');
  const body = await readBody(req);
  if (broken?.test(u.pathname)) { res.writeHead(broken.code, { 'Content-Type': 'application/json' }); return res.end('{"detail":"panne"}'); }
  if (u.pathname.startsWith('/accounts/login')) {
    res.writeHead(req.method === 'POST' ? 302 : 200, { 'Set-Cookie': ['csrftoken=demo', 'sessionid=demo'], ...(req.method === 'POST' ? { Location: '/' } : {}) });
    return res.end();
  }
  let out = null;
  if (u.pathname.startsWith('/api/v1/')) out = yamtrack(req.method, u.pathname, u.searchParams, body);
  else if (u.pathname.startsWith('/tmdb/')) out = tmdb(u.pathname.slice(5), u.searchParams);
  else if (u.pathname === '/anilist' && /Page\(/.test(body?.query ?? '')) out = anilist(body.query);
  res.writeHead(out ? 200 : 404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out ?? { detail: 'Introuvable' }));
});

function picture(name) {
  const logo = /^logo(\d)$/.exec(name);
  if (logo) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${['#b3392f', '#145a57', '#5b2a68'][logo[1] - 1]}"/><text x="20" y="29" text-anchor="middle" font-family="Arial" font-weight="700" font-size="25" fill="#fff">${'SBC'[logo[1] - 1]}</text></svg>`;
  const [id, s, e] = name.split('-').map(Number);
  const t = TITLES.find((x) => x.id === String(id));
  return t ? draw({ ...t, seed: t.seed + (s ?? 0) * 31 + (e ?? 0) * 7 }, s !== undefined) : null;
}

export async function startDemo({ port = Number(process.env.PORT ?? 3000), quiet = false } = {}) {
  const listen = (srv, p) => new Promise((r) => { srv.listen(p, '127.0.0.1', () => r(srv.address().port)); });
  const back = `http://127.0.0.1:${await listen(fake, 0)}`;
  const probe = createServer();
  const appPort = await listen(probe, 0);
  await new Promise((r) => probe.close(r));
  const data = mkdtempSync(join(tmpdir(), 'sagatime-demo-'));
  process.on('exit', () => { try { rmSync(data, { recursive: true, force: true }); } catch { /* dossier temporaire */ } });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
  Object.assign(process.env, { PORT: String(appPort), DATA_DIR: data, APP_USERNAME: 'demo', APP_PASSWORD: 'demo', YAMTRACK_URL: back, YAMTRACK_TOKEN: 'demo', YAMTRACK_USERNAME: 'demo', YAMTRACK_PASSWORD: 'demo',
    TMDB_API_KEY: 'demo', TMDB_API_URL: `${back}/tmdb`, TMDB_IMAGE_URL: '/demo/', ANILIST_API_URL: `${back}/anilist`, MANGADEX_API_URL: `${back}/mangadex`, JIKAN_API_URL: `${back}/jikan` });
  if (quiet) { console.log = () => {}; console.warn = () => {}; }
  await import('../server.js');
  // Devant l'app : les images dessinées, puis tout le reste relayé.
  const front = createServer((req, res) => {
    const m = /^\/demo\/\w+\/+([\w-]+)\.svg$/.exec(req.url);
    if (m) {
      const svg = picture(m[1]);
      res.writeHead(svg ? 200 : 404, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=86400' });
      return res.end(svg);
    }
    const up = request({ host: '127.0.0.1', port: appPort, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    return req.pipe(up);
  });
  return { url: `http://127.0.0.1:${await listen(front, port)}/`, watches, tracked, panne: (test, code = 500) => { broken = test && { test, code }; } };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/').split('/').pop())) {
  const { url } = await startDemo();
  console.log(`\nDémonstration : ${url}  (nom : demo, mot de passe : demo)\n`);
}
