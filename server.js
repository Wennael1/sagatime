// Sagatime : sert la PWA et relaie l'API Yamtrack (jetons gardés côté serveur).
// Plusieurs utilisateurs : chacun a son compte Yamtrack (jeton, session web) et ses fichiers
// (cache, liens, réglages). Le propriétaire vient des variables d'environnement.
// Node 22 ou plus, aucune dépendance.
import { createServer } from 'node:http';
import { chmod, mkdir } from 'node:fs/promises';
import { createStatic, compress } from './lib/statique.js';
import { createHmac, randomBytes, timingSafeEqual, createHash, scryptSync } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonStore } from './lib/store.js';
import { createYamtrack, createYamtrackUser, YamtrackError, sansSourcesNonGerees } from './lib/yamtrack.js';
import { createFeatures } from './lib/features.js';
import { createTmdb, createMangadex, createAnilist, createAgeRatings } from './lib/sources.js';
import { analyze as analyzeNetflix, resolve as resolveNetflix } from './lib/netflix.js';

const env = (name, fallback) => {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') {
    console.error(`Variable manquante : ${name}`);
    process.exit(1);
  }
  return v;
};

const PORT = Number(process.env.PORT ?? 3000);
const DATA = process.env.DATA_DIR ?? '/data';
const APP_PASSWORD = env('APP_PASSWORD');
const YAMTRACK_URL = env('YAMTRACK_URL', 'http://yamtrack:8000');
const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));
const SESSION_DAYS = 90;
const MEDIA_TYPES = ['tv', 'movie', 'anime', 'manga'];

const log = {
  info: (m) => console.log(new Date().toISOString(), m),
  warn: (m) => console.warn(new Date().toISOString(), 'WARN', m),
  error: (m) => console.error(new Date().toISOString(), 'ERROR', m),
};

const secretStore = jsonStore(join(DATA, 'secret.json'));
secretStore.data.key ??= randomBytes(32).toString('hex');
secretStore.flushNow();
// Changer APP_PASSWORD invalide toutes les sessions.
const sessionKey = createHash('sha256').update(`${secretStore.data.key}:${APP_PASSWORD}`).digest();

const tmdb = createTmdb(process.env.TMDB_API_KEY);
const netflixJobs = new Map(); // id utilisateur → import Netflix en cours / aperçu
if (!tmdb.enabled) log.warn('TMDB_API_KEY absent : pas de « Où regarder », de tendances films/séries ni de sagas');
const shared = { tmdb, mangadex: createMangadex(), anilist: createAnilist(), ages: createAgeRatings() };

// ---------- Utilisateurs ----------
// users.json (mode 600) : [{ id, name, role, pass, ver, yt: { username, password, token } }].
// Le propriétaire (« owner ») n'y figure pas : il vient de l'environnement (APP_PASSWORD,
// YAMTRACK_*). Ses fichiers restent à la racine de DATA (compatibilité).
const usersStore = jsonStore(join(DATA, 'users.json'), { users: [] });
const OWNER = {
  id: 'owner',
  name: process.env.APP_USERNAME || process.env.YAMTRACK_USERNAME || 'admin',
  role: 'admin',
  owner: true,
  ver: 0,
  yt: { username: process.env.YAMTRACK_USERNAME, password: process.env.YAMTRACK_PASSWORD, token: env('YAMTRACK_TOKEN') },
};
const allUsers = () => [OWNER, ...usersStore.data.users];
// Pseudo affiché (le propriétaire le garde dans users.json → owner.display).
const displayOf = (u) => (u.owner ? usersStore.data.owner?.display : u.display) || u.name;
const follows = () => (usersStore.data.follows ??= []);
// A voit le suivi de B si B a accepté l'abonnement de A.
const canSee = (a, b) => a.id === b.id || follows().some((f) => f.from === a.id && f.to === b.id && f.status === 'accepted');
const findUser = (id) => allUsers().find((u) => u.id === id) ?? null;
const findByName = (name) => allUsers().find((u) => u.name.toLowerCase() === String(name ?? '').trim().toLowerCase()) ?? null;
async function saveUsers() {
  usersStore.flushNow();
  await chmod(join(DATA, 'users.json'), 0o600).catch(() => {});
}

function hashPassword(pw) {
  const salt = randomBytes(16).toString('base64url');
  return `scrypt$${salt}$${scryptSync(String(pw), salt, 32).toString('base64url')}`;
}
function checkHash(pw, stored) {
  const [, salt, hash] = String(stored ?? '').split('$');
  if (!salt || !hash) return false;
  const a = scryptSync(String(pw ?? ''), salt, 32);
  const b = Buffer.from(hash, 'base64url');
  return a.length === b.length && timingSafeEqual(a, b);
}
function passwordOk(user, given) {
  if (user.owner) {
    const a = createHash('sha256').update(String(given ?? '')).digest();
    const b = createHash('sha256').update(APP_PASSWORD).digest();
    return timingSafeEqual(a, b);
  }
  return checkHash(given, user.pass);
}

// Contexte par utilisateur : client Yamtrack, fonctions, fichiers. Créé à la demande.
const contexts = new Map();
function ctxOf(user) {
  if (contexts.has(user.id)) return contexts.get(user.id);
  const dir = user.owner ? DATA : join(DATA, 'u', user.id);
  const cache = jsonStore(join(dir, 'cache.json'));
  const links = jsonStore(join(dir, 'links.json'));
  const prefs = jsonStore(join(dir, 'settings.json'), { types: [...MEDIA_TYPES] });
  const yt = createYamtrack({ baseUrl: YAMTRACK_URL, token: user.yt.token, username: user.yt.username, password: user.yt.password, log });
  const features = createFeatures({ yt, cache, links, ...shared, log });
  const ctx = { user, yt, features, cache, links, prefs, dir };
  contexts.set(user.id, ctx);
  return ctx;
}

// ---------- Session de l'app ----------
const sign = (v) => createHmac('sha256', sessionKey).update(v).digest('base64url');

function makeSession(user) {
  const exp = String(Date.now() + SESSION_DAYS * 86_400_000);
  const body = `${user.id}.${exp}.${user.ver ?? 0}`;
  return `${user.id}.${exp}.${sign(body)}`;
}

// Utilisateur de la session, ou null. Un ancien cookie (sans identifiant) vaut le propriétaire.
function sessionUser(req) {
  const m = /(?:^|;\s*)ytui=([^;]+)/.exec(req.headers.cookie ?? '');
  if (!m) return null;
  const parts = m[1].split('.');
  let user;
  let exp;
  let mac;
  let body;
  if (parts.length === 2) {
    [exp, mac] = parts;
    user = OWNER;
    body = exp;
  } else {
    let id;
    [id, exp, mac] = parts;
    user = findUser(id);
    if (!user) return null;
    body = `${id}.${exp}.${user.ver ?? 0}`;
  }
  if (!exp || !mac || Number(exp) < Date.now()) return null;
  const a = Buffer.from(mac);
  const b = Buffer.from(sign(body));
  return a.length === b.length && timingSafeEqual(a, b) ? user : null;
}

const failures = new Map(); // ip → [horodatages]
function tooManyFailures(ip) {
  const recent = (failures.get(ip) ?? []).filter((t) => Date.now() - t < 15 * 60_000);
  failures.set(ip, recent);
  return recent.length >= 10;
}

// ---------- Réponses ----------
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' https: data:; font-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; script-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow', // app privée : jamais indexée
};

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  const out = {
    ...SECURITY_HEADERS,
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  };
  const { data, encoding } = compress(isJson ? JSON.stringify(body) : body, res.req.headers['accept-encoding']);
  if (encoding) { out['Content-Encoding'] = encoding; out.Vary = 'Accept-Encoding'; }
  out['Content-Length'] = data.length;
  res.writeHead(status, out);
  res.end(data);
}

// Corps brut (fichier envoyé pour un import), 20 Mo au plus.
async function readRaw(req, max = 20_000_000) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new YamtrackError('Fichier trop gros (20 Mo au plus)', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 100_000) throw new YamtrackError('Requête trop grosse', 413);
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
    throw new YamtrackError('JSON invalide', 400);
  }
}

const serveStatic = createStatic(PUBLIC, SECURITY_HEADERS);

// ---------- Validation des paramètres ----------
const TYPES = new Set(['tv', 'movie', 'anime', 'manga', 'season', 'episode']);
const SAFE = /^[A-Za-z0-9_.-]{1,64}$/;
function check(cond, msg = 'Paramètre invalide') {
  if (!cond) throw new YamtrackError(msg, 400);
}
const int = (v) => Number.isInteger(Number(v)) && Number(v) >= 0;

// Épisode suivant après une écriture réussie. S'il est illisible, la coche reste acquise :
// répondre une erreur la ferait refaire, donc compter deux fois.
async function nextOf(ctx, source, id) {
  try { return { next: await ctx.features.showNext(source, String(id), { fresh: true }) }; } catch (err) {
    log.warn(`épisode suivant de tv/${source}/${id} : ${err.message}`);
    return { next: null, stale: true };
  }
}

// ---------- Routes de l'app ----------
async function appRoute(req, res, url, ctx) {
  const p = url.pathname;
  const m = req.method;
  const me = ctx.user;
  const isAdmin = me.role === 'admin';
  // Rôles : admin (tout), manager (crée des comptes « user »), user.
  const canCreate = me.role === 'admin' || me.role === 'manager';
  const pub = (u) => ({
    id: u.id, name: u.name, display: displayOf(u), role: u.role, owner: Boolean(u.owner), me: u.id === me.id,
    canCreate: u.role === 'admin' || u.role === 'manager',
  });

  // ----- Compte, profil, utilisateurs -----
  if (p === '/app/me' && m === 'GET') return send(res, 200, pub(me));

  // Pseudo affiché aux autres (différent du nom de connexion possible).
  if (p === '/app/me/profile' && m === 'PUT') {
    const { display } = await readJson(req);
    const d = String(display ?? '').trim();
    check(d.length >= 1 && d.length <= 30 && !/[<>]/.test(d), 'Pseudo : 1 à 30 caractères');
    if (me.owner) usersStore.data.owner = { ...(usersStore.data.owner ?? {}), display: d };
    else me.display = d;
    await saveUsers();
    return send(res, 200, pub(me));
  }

  if (p === '/app/users' && m === 'GET') {
    check(canCreate, 'Réservé aux comptes qui peuvent créer des utilisateurs');
    return send(res, 200, allUsers().map(pub));
  }

  if (p === '/app/users' && m === 'POST') {
    check(canCreate, 'Réservé aux comptes qui peuvent créer des utilisateurs');
    const { name, password, role = 'user' } = await readJson(req);
    const clean = String(name ?? '').trim();
    check(/^[A-Za-z0-9_.-]{2,30}$/.test(clean), 'Nom de connexion : 2 à 30 caractères (lettres, chiffres, . _ -)');
    check(typeof password === 'string' && password.length >= 8, 'Mot de passe : 8 caractères minimum');
    check(['user', 'manager'].includes(role) && (role === 'user' || isAdmin), 'Rôle non autorisé');
    check(!findByName(clean), 'Ce nom est déjà pris');
    // Compte Yamtrack du même nom, avec un mot de passe aléatoire gardé ici (sert à cocher).
    const ytPassword = randomBytes(18).toString('base64url');
    const { token } = await createYamtrackUser(ctxOf(OWNER).yt, clean, ytPassword);
    const user = { id: randomBytes(6).toString('hex'), name: clean, display: clean, role, ver: 0,
      pass: hashPassword(password), yt: { username: clean, password: ytPassword, token } };
    usersStore.data.users.push(user);
    await saveUsers();
    await mkdir(join(DATA, 'u', user.id), { recursive: true });
    log.info(`utilisateur créé : ${clean} (${role}) par ${me.name}`);
    return send(res, 201, pub(user));
  }

  const um = /^\/app\/users\/([a-f0-9]{12})(\/password|\/role)?$/.exec(p);
  if (um) {
    check(isAdmin, 'Réservé à l’administrateur');
    const user = usersStore.data.users.find((u) => u.id === um[1]);
    check(user, 'Utilisateur inconnu');
    if (um[2] === '/password' && m === 'POST') {
      const { password } = await readJson(req);
      check(typeof password === 'string' && password.length >= 8, 'Mot de passe : 8 caractères minimum');
      user.pass = hashPassword(password);
      user.ver = (user.ver ?? 0) + 1; // déconnecte ses appareils
      await saveUsers();
      return send(res, 200, { ok: true });
    }
    if (um[2] === '/role' && m === 'POST') {
      const { role } = await readJson(req);
      check(['user', 'manager', 'admin'].includes(role), 'Rôle inconnu');
      user.role = role;
      await saveUsers();
      return send(res, 200, pub(user));
    }
    if (!um[2] && m === 'DELETE') {
      usersStore.data.users = usersStore.data.users.filter((u) => u !== user);
      usersStore.data.follows = (usersStore.data.follows ?? []).filter((f) => f.from !== user.id && f.to !== user.id);
      contexts.delete(user.id);
      await saveUsers();
      log.info(`utilisateur retiré de l'app : ${user.name} (compte Yamtrack conservé)`);
      return send(res, 200, { ok: true });
    }
  }

  if (p === '/app/me/password' && m === 'POST') {
    check(!me.owner, 'Mot de passe du propriétaire : variable APP_PASSWORD du serveur');
    const { current, password } = await readJson(req);
    check(checkHash(current, me.pass), 'Mot de passe actuel incorrect');
    check(typeof password === 'string' && password.length >= 8, 'Mot de passe : 8 caractères minimum');
    me.pass = hashPassword(password);
    me.ver = (me.ver ?? 0) + 1;
    await saveUsers();
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, { ok: true }, {
      'Set-Cookie': `ytui=${makeSession(me)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}${secure}`,
    });
  }

  // ----- Abonnements : voir les stats d'un autre seulement s'il a accepté -----
  // follows : [{ from, to, status: 'pending' | 'accepted' }]
  if (p === '/app/social' && m === 'GET') {
    const rel = (from, to) => follows().find((f) => f.from === from && f.to === to)?.status ?? 'none';
    return send(res, 200, allUsers().filter((u) => u.id !== me.id).map((u) => ({
      id: u.id, display: displayOf(u), iFollow: rel(me.id, u.id), followsMe: rel(u.id, me.id),
    })));
  }

  const fm = /^\/app\/(follow|followers)\/([a-f0-9]{12}|owner)(\/accept)?$/.exec(p);
  if (fm) {
    const other = findUser(fm[2]);
    check(other && other.id !== me.id, 'Utilisateur inconnu');
    const list = follows();
    if (fm[1] === 'follow' && m === 'POST') {
      if (!list.some((f) => f.from === me.id && f.to === other.id)) list.push({ from: me.id, to: other.id, status: 'pending' });
    } else if (fm[1] === 'follow' && m === 'DELETE') {
      usersStore.data.follows = list.filter((f) => !(f.from === me.id && f.to === other.id));
    } else if (fm[1] === 'followers' && fm[3] && m === 'POST') {
      const f = list.find((x) => x.from === other.id && x.to === me.id);
      check(f, 'Aucune demande');
      f.status = 'accepted';
    } else if (fm[1] === 'followers' && !fm[3] && m === 'DELETE') {
      usersStore.data.follows = list.filter((f) => !(f.from === other.id && f.to === me.id));
    } else {
      return send(res, 405, { detail: 'Méthode non permise' });
    }
    await saveUsers();
    return send(res, 200, { ok: true });
  }

  // Utilisateurs dont je peux voir le suivi (abonnement accepté).
  const visible = () => allUsers().filter((u) => u.id !== me.id && canSee(me, u));

  if (p === '/app/friends/title' && m === 'GET') {
    const { type, source, id } = Object.fromEntries(url.searchParams);
    check(MEDIA_TYPES.includes(type) && SAFE.test(source) && SAFE.test(id));
    const rows = await Promise.all(visible().map(async (u) => {
      try {
        const st = await ctxOf(u).features.titleStatus(type, source, id);
        return st ? { user: displayOf(u), ...st } : null;
      } catch { return null; }
    }));
    return send(res, 200, rows.filter(Boolean));
  }

  if (p === '/app/ranking' && m === 'GET') {
    const rows = [me, ...visible()].map((u) => {
      const { running, stats } = ctxOf(u).features.stats();
      return { id: u.id, user: displayOf(u), me: u.id === me.id, running, minutes: stats?.totalMinutes ?? null,
        episodes: stats ? stats.counts.episodes + stats.counts.animeEpisodes : null,
        movies: stats?.counts.movies ?? null, chapters: stats?.manga.chapters ?? null };
    });
    return send(res, 200, rows.sort((x, y) => (y.minutes ?? -1) - (x.minutes ?? -1)));
  }

  // Premier écran en un appel : compte, types affichés, suivi, « À voir ».
  if (p === '/app/boot' && m === 'GET') {
    const wait = url.searchParams.get('wait') === '1';
    return send(res, 200, { user: pub(me), prefs: ctx.prefs.data, ...await ctx.features.boot({ wait }) });
  }

  if (p === '/app/library' && m === 'GET') {
    const type = url.searchParams.get('type');
    check(MEDIA_TYPES.includes(type));
    return send(res, 200, await ctx.features.shelfOf(type));
  }

  if (p === '/app/rate' && m === 'POST') {
    const { type, source, id, score } = await readJson(req);
    check(MEDIA_TYPES.includes(type) && SAFE.test(source) && SAFE.test(String(id))
      && (score === null || (Number.isInteger(score) && score >= 1 && score <= 10)), 'Note de 1 à 10');
    await ctx.features.rate(type, source, String(id), score);
    return send(res, 200, { ok: true });
  }

  if (p === '/app/up-next' && m === 'GET') return send(res, 200, await ctx.features.upNext({ wait: url.searchParams.get('wait') === '1' }));

  if (p === '/app/card' && m === 'GET') {
    const { type, source, id } = Object.fromEntries(url.searchParams);
    check(TYPES.has(type) && SAFE.test(source) && SAFE.test(id));
    return send(res, 200, await ctx.features.refreshCard(type, source, id));
  }

  if (p === '/app/episode' && (m === 'POST' || m === 'DELETE')) {
    const { source, id, season, episode, date } = await readJson(req);
    check(SAFE.test(source) && SAFE.test(String(id)) && int(season) && int(episode));
    // date (ms) : heure de la coche faite hors ligne, envoyée au retour du réseau.
    let endDate;
    if (date !== undefined && date !== null) {
      const t = Number(date);
      check(Number.isFinite(t) && t <= Date.now() + 300_000 && t > Date.now() - 90 * 86_400_000, 'Date de visionnage invalide');
      endDate = t;
    }
    if (m === 'POST') await ctx.features.watchEpisode(source, id, season, episode, endDate);
    else await ctx.features.unwatchEpisode(source, id, season, episode);
    return send(res, 200, { ok: true, ...await nextOf(ctx, source, id) });
  }

  if (p === '/app/progress' && m === 'POST') {
    const { type, source, id, progress } = await readJson(req);
    check(['anime', 'manga'].includes(type) && SAFE.test(source) && SAFE.test(String(id)) && int(progress));
    await ctx.features.setProgress(type, source, id, Number(progress));
    return send(res, 200, { ok: true });
  }

  if (p === '/app/stats' && m === 'GET') {
    const who = url.searchParams.get('user');
    const target = who ? findUser(who) : ctx.user;
    check(target, 'Utilisateur inconnu');
    check(canSee(ctx.user, target), 'Abonnement non accepté');
    return send(res, 200, ctxOf(target).features.stats({ refresh: url.searchParams.get('refresh') === '1' && target === ctx.user }));
  }

  if (p === '/app/tracked' && m === 'GET') return send(res, 200, await ctx.features.tracked());

  if (p === '/app/add' && m === 'POST') {
    const { type, source, id, status = 0 } = await readJson(req);
    check(['tv', 'movie', 'anime', 'manga'].includes(type) && SAFE.test(source) && SAFE.test(String(id))
      && [0, 1, 2, 3, 4].includes(Number(status)));
    return send(res, 200, await ctx.features.add(type, source, String(id), Number(status)));
  }

  if (p === '/app/details' && m === 'GET') {
    const { type, source, id } = Object.fromEntries(url.searchParams);
    check(['tv', 'movie', 'anime', 'manga'].includes(type) && SAFE.test(source) && SAFE.test(id));
    return send(res, 200, await ctx.features.details(type, source, id));
  }

  if (p === '/app/episodes' && m === 'GET') {
    const { source, id, season } = Object.fromEntries(url.searchParams);
    check(SAFE.test(source) && SAFE.test(id) && int(season));
    return send(res, 200, await ctx.features.episodes(source, id, Number(season)));
  }

  // Cocher plusieurs épisodes d'une saison (dans l'ordre).
  if (p === '/app/season-watch' && m === 'POST') {
    const { source, id, season, episodes } = await readJson(req);
    check(SAFE.test(source) && SAFE.test(String(id)) && int(season) && Array.isArray(episodes)
      && episodes.length <= 100 && episodes.every(int));
    const { done, failed } = await ctx.features.watchMany(source, String(id), episodes.map((e) => ({ season: Number(season), episode: Number(e) })));
    return send(res, failed.length && !done ? 502 : 200, { ok: !failed.length, count: done, failed, ...await nextOf(ctx, source, id) });
  }

  if (p === '/app/explore' && m === 'GET') return send(res, 200, await ctx.features.explore());

  if (p === '/app/tv-status' && m === 'POST') {
    const { keys } = await readJson(req);
    check(Array.isArray(keys) && keys.length <= 300 && keys.every((k) => typeof k === 'string'));
    return send(res, 200, await ctx.features.tvStatus(keys));
  }

  if (p === '/app/upcoming' && m === 'GET') return send(res, 200, await ctx.features.upcoming());

  if (p === '/app/genres' && m === 'GET') return send(res, 200, ctx.features.genreList());

  if (p === '/app/remove' && m === 'POST') {
    const { type, source, id } = await readJson(req);
    check(['tv', 'movie', 'anime', 'manga'].includes(type) && SAFE.test(source) && SAFE.test(String(id)));
    await ctx.features.remove(type, source, String(id));
    return send(res, 200, { ok: true });
  }

  // Saison entière : action « unwatch » (tout décocher) ou « rewatch » (revue).
  if (p === '/app/season' && m === 'POST') {
    const { source, id, season, action } = await readJson(req);
    check(SAFE.test(source) && SAFE.test(String(id)) && int(season) && ['unwatch', 'rewatch'].includes(action));
    const r = action === 'unwatch'
      ? await ctx.features.unwatchSeason(source, String(id), Number(season))
      : await ctx.features.rewatchSeason(source, String(id), Number(season));
    return send(res, r.failed.length && !r.done ? 502 : 200, { ok: !r.failed.length, count: r.done, failed: r.failed, ...await nextOf(ctx, source, id),
      detail: r.failed.length ? `${r.failed.length} épisode(s) en échec` : undefined });
  }

  if (p === '/app/shelf' && m === 'GET') {
    const { kind, type, genre = '', page = '1', mode = 'and' } = Object.fromEntries(url.searchParams);
    check(['trending', 'genre', 'foryou'].includes(kind) && ['tv', 'movie', 'anime', 'manga', 'video'].includes(type)
      && /^[a-z,-]{0,200}$/.test(genre) && ['and', 'or'].includes(mode) && int(page) && Number(page) >= 1 && Number(page) <= 50);
    return send(res, 200, await ctx.features.shelf(kind, type, genre, Number(page), mode));
  }

  if (p === '/app/discover' && m === 'GET') {
    const { type, genre, page = '1' } = Object.fromEntries(url.searchParams);
    check(['tv', 'movie', 'anime', 'manga'].includes(type) && /^[A-Za-z0-9:. -]{1,40}$/.test(genre ?? '') && int(page) && Number(page) >= 1);
    return send(res, 200, await ctx.features.discover(type, genre, Number(page)));
  }

  if (p === '/app/seasons' && m === 'GET') {
    const { source, id } = Object.fromEntries(url.searchParams);
    check(SAFE.test(source) && SAFE.test(id));
    return send(res, 200, await ctx.features.seasonsSummary(source, id));
  }

  // Épisodes pas vus avant S/E (GET : nombre ; POST : les coche, avec S/E).
  // Sans « episode » : toute la saison.
  if (p === '/app/watch-up-to' && (m === 'GET' || m === 'POST')) {
    const q = m === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
    const { source, id, season } = q;
    const episode = q.episode === undefined || q.episode === null || q.episode === '' ? null : q.episode;
    const whole = q.whole === true || q.whole === '1';
    check(SAFE.test(source) && SAFE.test(String(id)) && int(season) && (episode === null || int(episode)));
    // whole : toute la saison ET les épisodes non vus des saisons d'avant.
    const list = await ctx.features.unwatchedBefore(source, String(id), Number(season),
      whole ? Number.MAX_SAFE_INTEGER : episode === null ? null : Number(episode));
    if (m === 'GET') return send(res, 200, { count: list.length });
    // Épisodes de la saison affichée cochés par l'utilisateur côté écran (facultatif).
    if (Array.isArray(q.also)) {
      check(q.also.length <= 5000 && q.also.every(int));
      for (const e of q.also) {
        if (!list.some((x) => x.season === Number(season) && x.episode === Number(e))) list.push({ season: Number(season), episode: Number(e) });
      }
    }
    if (episode !== null && !list.some((x) => x.season === Number(season) && x.episode === Number(episode))) {
      list.push({ season: Number(season), episode: Number(episode) });
    }
    list.sort((a, b) => a.season - b.season || a.episode - b.episode);
    const { done, failed } = await ctx.features.watchMany(source, String(id), list);
    return send(res, failed.length && !done ? 502 : 200, {
      ok: !failed.length, count: done, failed, ...await nextOf(ctx, source, id),
      detail: failed.length ? `${failed.length} épisode(s) non enregistré(s) : ${failed.slice(0, 5).join(' ')}` : undefined,
    });
  }

  if (p === '/app/settings' && m === 'GET') return send(res, 200, ctx.prefs.data);

  if (p === '/app/settings' && m === 'PUT') {
    const { types } = await readJson(req);
    check(Array.isArray(types) && types.length >= 1 && types.every((t) => MEDIA_TYPES.includes(t)), 'Choisir au moins un type');
    ctx.prefs.data.types = MEDIA_TYPES.filter((t) => types.includes(t));
    ctx.prefs.save();
    return send(res, 200, ctx.prefs.data);
  }

  // ----- Export / import (fonctions de Yamtrack, avec la session web de l'utilisateur) -----
  if (p === '/app/export' && m === 'GET') {
    const r = await ctx.yt.webGet('/export/csv');
    const day = new Date().toISOString().slice(0, 10);
    return send(res, 200, r.bodyText ?? '', {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="sagatime-${me.name}-${day}.csv"`,
    });
  }

  // Import par nom d'utilisateur (profil public) : AniList, MyAnimeList.
  if (p === '/app/import/account' && m === 'POST') {
    const { source, user, mode = 'new' } = await readJson(req);
    check(['anilist', 'mal'].includes(source) && /^[A-Za-z0-9_.-]{2,40}$/.test(String(user ?? '')) && ['new', 'overwrite'].includes(mode));
    const path = source === 'anilist' ? '/import/anilist/public' : '/import/mal';
    await ctx.yt.webPost(path, { user, mode, frequency: 'once', time: '00:00' });
    ctx.features.touch();
    log.info(`import ${source} (${user}, ${mode}) lancé pour ${me.name}`);
    return send(res, 200, { ok: true });
  }

  // Import d'un fichier : CSV Yamtrack (export de l'app) ou CSV IMDb.
  const im = /^\/app\/import\/(yamtrack|imdb)$/.exec(p);
  if (im && m === 'POST') {
    const mode = url.searchParams.get('mode') ?? 'new';
    check(['new', 'overwrite'].includes(mode));
    const data = await readRaw(req);
    check(data.length > 0, 'Fichier vide');
    const field = im[1] === 'yamtrack' ? 'yamtrack_csv' : 'imdb_csv';
    await ctx.yt.webPostFile(`/import/${im[1]}`, { mode }, { field, name: `${im[1]}.csv`, data, type: 'text/csv' });
    ctx.features.touch();
    log.info(`import ${im[1]} (${data.length} octets, ${mode}) lancé pour ${me.name}`);
    return send(res, 200, { ok: true });
  }

  // Import de l'historique Netflix : analyse (aperçu) puis, après validation, coches.
  // Une tâche par utilisateur, suivie par GET (progression, aperçu, résultat).
  if (p === '/app/import/netflix') {
    const job = netflixJobs.get(me.id);
    const view = () => (job ? { state: job.state, step: job.step, total: job.total, preview: job.preview, result: job.result, error: job.error, lines: job.lines, skipped: job.skipped } : { state: 'none' });
    if (m === 'GET') return send(res, 200, view());
    if (m === 'DELETE') {
      check(!job || !['analyse', 'import'].includes(job.state), 'Import en cours');
      netflixJobs.delete(me.id);
      return send(res, 200, { state: 'none' });
    }
    if (m === 'POST') {
      check(tmdb.enabled, 'Import Netflix impossible sans TMDB (TMDB_API_KEY)');
      check(!job || !['analyse', 'import'].includes(job.state), 'Un import est déjà en cours');
      const data = await readRaw(req);
      let parsed;
      try { parsed = analyzeNetflix(data.toString('utf8')); } catch (err) { throw new YamtrackError(err.message, 400); }
      check(parsed.lines > 0, 'Aucune ligne exploitable dans ce fichier');
      const j = { state: 'analyse', step: 0, total: parsed.groups.length, lines: parsed.lines, skipped: parsed.skipped };
      netflixJobs.set(me.id, j);
      log.info(`import netflix : analyse de ${parsed.lines} lignes (${parsed.groups.length} titres) pour ${me.name}`);
      resolveNetflix(parsed.groups, tmdb, (step) => { j.step = step; })
        .then((preview) => { j.preview = preview; j.state = 'preview'; })
        .catch((err) => { j.state = 'error'; j.error = err.message; log.error(`import netflix : ${err.message}`); });
      return send(res, 202, { state: j.state, total: j.total });
    }
  }
  if (p === '/app/import/netflix/apply' && m === 'POST') {
    const job = netflixJobs.get(me.id);
    check(job?.state === 'preview' && job.preview, 'Aucun aperçu à valider');
    const { shows = [], movies = [] } = await readJson(req);
    check(Array.isArray(shows) && Array.isArray(movies), 'Sélection invalide');
    const want = (list) => new Set(list.map(String));
    const ws = want(shows);
    const wm = want(movies);
    const items = [
      ...job.preview.movies.filter((x) => wm.has(x.id)),
      ...job.preview.shows.filter((x) => ws.has(x.id) && x.episodes.length),
    ];
    check(items.length > 0, 'Rien de sélectionné');
    Object.assign(job, { state: 'import', step: 0, total: items.reduce((n, it) => n + (it.type === 'movie' ? 1 : it.episodes.length), 0) });
    log.info(`import netflix : ${items.length} titre(s), ${job.total} élément(s) pour ${me.name}`);
    ctx.features.importWatched(items, (step) => { job.step = step; })
      .then((result) => { job.result = result; job.state = 'done'; job.preview = null; })
      .catch((err) => { job.state = 'error'; job.error = err.message; log.error(`import netflix : ${err.message}`); });
    return send(res, 202, { state: job.state, total: job.total });
  }

  if (p === '/app/links' && m === 'GET') return send(res, 200, ctx.links.data);

  if (p === '/app/link' && m === 'PUT') {
    const { key, url: fixed, template } = await readJson(req);
    check(typeof key === 'string' && /^[a-z]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(key));
    const clean = (u) => {
      if (!u) return null;
      check(typeof u === 'string' && u.length < 2000 && /^https?:\/\//i.test(u), 'Lien : http(s) uniquement');
      return u;
    };
    const entry = { url: clean(fixed), template: clean(template) };
    if (entry.url || entry.template) ctx.links.data[key] = entry;
    else delete ctx.links.data[key];
    ctx.links.save();
    ctx.features.touch(); // les cartes « À voir » portent le lien
    return send(res, 200, { ok: true, link: ctx.links.data[key] ?? null });
  }

  return send(res, 404, { detail: 'Route inconnue' });
}

// Relais de l'API Yamtrack : /api/v1/... → Yamtrack, jeton ajouté ici.
async function apiProxy(req, res, url, ctx) {
  const path = url.pathname.slice('/api/v1/'.length) + url.search;
  check(!path.includes('..'));
  const method = req.method;
  check(['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method));
  const body = ['GET', 'DELETE'].includes(method) ? undefined : await readJson(req);
  const data = await ctx.yt.api(method, path, body);
  // Listes : titres dont la source est refusée par l'API retirés (sinon erreur 400 en les ouvrant)
  if (method === 'GET' && Array.isArray(data?.results)) data.results = sansSourcesNonGerees(data.results, log, await ctx.yt.moderne());
  send(res, 200, data ?? { ok: true });
}

// ---------- Serveur ----------
const server = createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, { detail: 'Adresse invalide' }); }
  // Adresse réelle de la connexion (X-Forwarded-For est falsifiable) : derrière un reverse proxy,
  // tous les essais partagent donc la même limite, ce qui est voulu.
  const ip = req.socket.remoteAddress;
  try {
    if (url.pathname === '/healthz') return send(res, 200, 'ok');

    if (url.pathname === '/auth/login' && req.method === 'POST') {
      if (tooManyFailures(ip)) return send(res, 429, { detail: 'Trop d’essais, réessayer dans 15 min' });
      const { username, password } = await readJson(req);
      // Retesté après l'attente du corps : des connexions ouvertes ensemble passeraient toutes.
      if (tooManyFailures(ip)) return send(res, 429, { detail: 'Trop d’essais, réessayer dans 15 min' });
      // Sans nom : le propriétaire (ancien écran de connexion).
      const user = username ? findByName(username) : OWNER;
      if (!user || !passwordOk(user, password)) {
        failures.get(ip).push(Date.now());
        log.warn(`échec de connexion depuis ${ip}`);
        return send(res, 401, { detail: 'Nom ou mot de passe incorrect' });
      }
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(res, 200, { ok: true }, {
        'Set-Cookie': `ytui=${makeSession(user)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}${secure}`,
      });
    }
    if (url.pathname === '/auth/logout' && req.method === 'POST') {
      return send(res, 200, { ok: true }, { 'Set-Cookie': 'ytui=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' });
    }
    if (url.pathname === '/auth/status') {
      const u = sessionUser(req);
      return send(res, 200, { authenticated: Boolean(u), user: u ? { name: u.name, display: displayOf(u), role: u.role } : null });
    }

    const isApi = url.pathname.startsWith('/api/v1/') || url.pathname.startsWith('/app/');
    if (!isApi) return serveStatic(req, res, url);
    const user = sessionUser(req);
    if (!user) return send(res, 401, { detail: 'Non connecté' });
    // Requêtes qui écrivent : uniquement depuis l'app (en plus de SameSite=Strict).
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'ytui') {
      return send(res, 403, { detail: 'Requête refusée' });
    }
    const ctx = ctxOf(user);
    if (url.pathname.startsWith('/app/')) return await appRoute(req, res, url, ctx);
    return await apiProxy(req, res, url, ctx);
  } catch (err) {
    const status = err instanceof YamtrackError ? (err.status >= 400 && err.status < 600 ? err.status : 502) : 500;
    if (status >= 500) log.error(`${req.method} ${url.pathname} : ${err.stack ?? err.message}`);
    send(res, status, { detail: err.message, errors: err.data?.errors });
  }
});

server.listen(PORT, () => {
  log.info(`Sagatime en écoute sur :${PORT} (${allUsers().length} utilisateur(s))`);
  // Listes du propriétaire prêtes avant sa première visite.
  ctxOf(OWNER).features.boot({ wait: true }).catch((err) => log.warn(`préparation des listes : ${err.message}`));
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    for (const c of contexts.values()) { c.cache.flushNow(); c.links.flushNow(); c.prefs.flushNow(); }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
