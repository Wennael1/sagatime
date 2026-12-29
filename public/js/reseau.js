// Appels au serveur, mode hors ligne (file d'attente), données montrées avant relecture.
import { S, stored, forgetBoot, edited } from './etat.js';
import { toast } from './interface.js';
import { route, showLogin } from './navigation.js';
import { $, isFuture, keyOf } from './outils.js';
import { invalidate } from './vues/a-voir.js';

class HttpError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

// ---------- Hors ligne ----------
// Lecture : le service worker sert la dernière réponse reçue quand le réseau manque
// (en-tête X-Offline). Écriture : les modifications faites sans réseau sont mises en file
// (localStorage), montrées tout de suite à l'écran (superposées aux données gardées) et
// envoyées dans l'ordre au retour du réseau.
const QUEUE_KEY = 'ytui-queue';
const QUEUEABLE = /^\/app\/(episode|progress|add|rate|remove|season|season-watch|watch-up-to)$/;

export function loadQueue() {
  try {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? 'null');
    if (q && Array.isArray(q.ops)) return q;
  } catch { /* stockage indisponible */ }
  return { user: null, ops: [] };
}
export function saveQueue(q) {
  let ok = true;
  try {
    if (q.ops.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
    else localStorage.removeItem(QUEUE_KEY);
  } catch { ok = false; }
  updateBadge();
  return ok;
}
export const pendingOps = () => loadQueue().ops;

export function updateBadge() {
  const el = $('#offline');
  if (!el) return;
  const n = pendingOps().length;
  el.hidden = !S.offline && !n;
  el.textContent = S.offline ? `Hors ligne${n ? `, ${n} en attente` : ''}` : `${n} à envoyer`;
}
function setOffline(on) {
  S.offline = on;
  if (on) S.offlineShown = true;
  updateBadge();
}
window.addEventListener('offline', () => setOffline(true));
window.addEventListener('online', async () => {
  setOffline(false);
  const n = await syncQueue();
  // Retour du réseau : l'écran affiché depuis le cache est rechargé.
  if (!n && S.offlineShown) { S.offlineShown = false; S.bootAt = 0; route(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && pendingOps().length) syncQueue(); });
setInterval(() => { if (pendingOps().length) syncQueue(); }, 30_000);

// Données gardées sur l'appareil : effacées quand le compte change.
export async function clearOfflineData() {
  forgetBoot();
  memory.clear();
  stored.drop('ytui-prefetch');
  try { await caches.delete('ytui-data'); } catch { /* pas de cache */ }
}

// Réponse gardée par le service worker (sans réseau), ou null.
async function cachedJson(url) {
  try {
    const r = await caches.match(url, { cacheName: 'ytui-data' });
    return r ? await r.json() : null;
  } catch { return null; }
}

export let lastQueuedAt = 0;
function enqueue(method, path, body) {
  const q = loadQueue();
  q.user ??= S.user;
  q.ops.push({ id: `${Date.now()}-${Math.random()}`, method, path, body, at: Date.now() });
  if (!saveQueue(q)) throw new HttpError('Hors ligne : stockage du téléphone indisponible', 0);
  lastQueuedAt = Date.now();
}

// ----- Superposition des modifications en attente sur les données -----
const sameShow = (b, source, id) => String(b?.source) === String(source) && String(b?.id) === String(id);
const TV_OPS = ['/app/episode', '/app/season-watch', '/app/watch-up-to', '/app/season'];

// Épisodes d'une saison (réponse de /app/episodes), modifiés en place.
function overlayEpisodes(list, source, id, season, ops = pendingOps()) {
  if (!Array.isArray(list)) return list;
  const mark = (e) => { if (e) { e.views = (e.views ?? 0) + 1; e.watched = true; } };
  const unmark = (e) => { if (e) { e.views = Math.max(0, (e.views ?? 0) - 1); e.watched = e.views > 0; } };
  const byNum = (n) => list.find((e) => e.episode === Number(n));
  for (const op of ops) {
    const b = op.body ?? {};
    if (!sameShow(b, source, id)) continue;
    const n = Number(b.season);
    if (op.path === '/app/episode') {
      if (n === season) (op.method === 'POST' ? mark : unmark)(byNum(b.episode));
    } else if (op.path === '/app/season-watch') {
      if (n === season) for (const x of b.episodes ?? []) mark(byNum(x));
    } else if (op.path === '/app/watch-up-to') {
      const ep = b.episode == null || b.episode === '' ? null : Number(b.episode);
      const whole = b.whole === true || b.whole === '1';
      if (season > 0 && season < n && (ep !== null || whole)) {
        list.filter((e) => !e.watched && !isFuture(e.airDate)).forEach(mark);
      } else if (season === n) {
        const extra = new Set([...(b.also ?? []).map(Number), ...(ep !== null ? [ep] : [])]);
        list.forEach((e) => {
          const before = !e.watched && !isFuture(e.airDate) && (whole || ep === null || e.episode < ep);
          if (before || extra.has(e.episode)) mark(e);
        });
      }
    } else if (op.path === '/app/season' && n === season) {
      if (b.action === 'unwatch') list.filter((e) => e.watched).forEach(unmark);
      else list.filter((e) => !isFuture(e.airDate)).forEach(mark);
    } else if (op.path === '/app/remove' && b.type === 'tv') {
      list.forEach((e) => { e.views = 0; e.watched = false; });
    }
  }
  return list;
}
const showTouched = (source, id, ops) => ops.some((op) => sameShow(op.body, source, id)
  && (TV_OPS.includes(op.path) || (op.path === '/app/remove' && op.body.type === 'tv')));

// Épisodes gardés d'une saison, avec les modifications en attente.
async function offlineEpisodes(source, id, season, ops) {
  const list = await cachedJson(`/app/episodes?source=${source}&id=${encodeURIComponent(id)}&season=${season}`);
  return list ? overlayEpisodes(list, source, id, season, ops).sort((a, b) => a.episode - b.episode) : null;
}

// Prochain épisode d'une série d'après les épisodes gardés (null si inconnu).
async function offlineNext(source, id, season, ops = pendingOps()) {
  for (const s of [season, season + 1]) {
    const list = await offlineEpisodes(source, id, s, ops);
    if (!list) return null;
    let last = -1;
    list.forEach((e, i) => { if (e.watched) last = i; });
    const e = list[last + 1];
    if (e) {
      return { season: s, episode: e.episode, title: e.name ?? null, still: e.still ?? null, airDate: e.airDate ?? null,
        runtime: e.runtime ?? null, remainingInSeason: list.length - last - 1, inSeason: last + 2 };
    }
  }
  return null;
}

async function overlay(path, data) {
  const ops = pendingOps();
  if (!ops.length || data == null) return data;
  const u = new URL(path, location.origin);
  const q = Object.fromEntries(u.searchParams);
  const lastProgress = (type, source, id) => ops.filter((op) => op.path === '/app/progress'
    && op.body?.type === type && sameShow(op.body, source, id)).at(-1)?.body.progress;
  const lastAdd = (type, source, id) => ops.filter((op) => ['/app/add', '/app/remove'].includes(op.path)
    && op.body?.type === type && sameShow(op.body, source, id)).at(-1);

  if (u.pathname === '/app/episodes') return overlayEpisodes(data, q.source, q.id, Number(q.season), ops);

  if (u.pathname === '/app/seasons' && Array.isArray(data) && showTouched(q.source, q.id, ops)) {
    for (const row of data) {
      const list = await offlineEpisodes(q.source, q.id, row.season, ops);
      if (list) row.watched = list.filter((e) => e.watched).length;
    }
    return data;
  }

  if (u.pathname === '/app/tracked') {
    for (const op of ops) {
      const b = op.body ?? {};
      const k = keyOf(b.type ?? 'tv', b.source, b.id);
      if (op.path === '/app/add') data[k] = Number(b.status ?? 0);
      else if (op.path === '/app/remove') delete data[k];
      else if (op.method === 'POST' && ![1, 3].includes(data[k])) data[k] = 1; // première coche : « En cours »
    }
    return data;
  }

  if (u.pathname === '/app/details') {
    const p = lastProgress(q.type, q.source, q.id);
    if (p !== undefined) data.progress = Number(p);
    const a = lastAdd(q.type, q.source, q.id);
    if (a?.path === '/app/add') { data.tracked = true; data.status = Number(a.body.status ?? 0); }
    if (a?.path === '/app/remove') { data.tracked = false; data.status = null; }
    return data;
  }

  // Premier écran : mêmes corrections sur le suivi et sur la liste « À voir ».
  if (u.pathname === '/app/boot') {
    await overlay('/app/tracked', data.tracked);
    if (data.upNext) await overlay('/app/up-next', data.upNext);
    return data;
  }

  if (u.pathname === '/app/up-next' && Array.isArray(data.cards)) {
    const cards = [];
    for (const c of data.cards) {
      const a = lastAdd(c.type, c.source, c.id);
      if (a?.path === '/app/remove' || (c.type === 'movie' && Number(a?.body.status) === 3)) continue;
      if (c.type === 'anime' || c.type === 'manga') {
        const p = lastProgress(c.type, c.source, c.id);
        if (p !== undefined) {
          c.progress = Number(p);
          c.next = c.max && c.progress >= c.max ? null : { number: c.progress + 1 };
        }
      }
      if (c.type === 'tv' && c.next?.season != null && showTouched(c.source, c.id, ops)) {
        const n = await offlineNext(c.source, c.id, c.next.season, ops);
        if (n) c.next = n;
        else {
          // Épisodes pas gardés sur l'appareil : le suivant est donné avec la carte.
          const done = ops.some((op) => op.path === '/app/episode' && op.method === 'POST' && sameShow(op.body, c.source, c.id)
            && Number(op.body.season) === c.next.season && Number(op.body.episode) === c.next.episode);
          if (done && c.next.following) c.next = { ...c.next, ...c.next.following, remainingInSeason: c.next.remainingInSeason - 1, following: null };
        }
      }
      cards.push(c);
    }
    data.cards = cards;
  }
  return data;
}

// Réponse donnée à l'écran pour une modification mise en file.
async function queuedResult(method, path, body) {
  const r = { ok: true, queued: true, count: 0, failed: [] };
  if (TV_OPS.includes(path) && body?.season != null) r.next = await offlineNext(body.source, body.id, Number(body.season));
  return r;
}

// Envoi de la file, dans l'ordre. Renvoie le nombre de modifications traitées.
let syncing = null;
export function syncQueue() {
  // Un seul onglet envoie la file (verrou absent hors HTTPS).
  syncing ??= (navigator.locks ? navigator.locks.request('ytui-queue', { ifAvailable: true }, (l) => (l ? doSync() : 0)) : doSync())
    .finally(() => { syncing = null; });
  return syncing;
}
const opId = (op) => op.id ?? `${op.at} ${op.path}`;
async function doSync() {
  let sent = 0;
  const refused = [];
  for (;;) {
    const q = loadQueue();
    const op = q.ops[0];
    if (!op) break;
    if (q.user && S.user && q.user !== S.user) break; // file d'un autre compte
    const body = op.path === '/app/episode' && op.method === 'POST' ? { ...op.body, date: op.at } : op.body;
    let res;
    try {
      res = await fetch(op.path, {
        method: op.method, credentials: 'same-origin',
        headers: { 'X-Requested-With': 'ytui', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch { setOffline(true); break; } // toujours hors ligne
    if (res.status === 401) break; // session expirée : envoyé après la connexion
    if (S.offline) setOffline(false);
    const q2 = loadQueue();
    const i = q2.ops.findIndex((x) => opId(x) === opId(op));
    if (i < 0) continue; // file vidée entre-temps (déconnexion)
    const permanent = res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status);
    if (res.ok) { q2.ops.splice(i, 1); sent++; edited(true); } else if (permanent || (op.tries ?? 0) + 1 >= 5) {
      q2.ops.splice(i, 1); refused.push(op);
    } else {
      // Serveur ou Yamtrack indisponible : réessayé plus tard (5 fois au plus).
      q2.ops[i] = { ...op, tries: (op.tries ?? 0) + 1 };
      saveQueue(q2);
      break;
    }
    if (!q2.ops.length) q2.user = null;
    saveQueue(q2);
  }
  if (sent || refused.length) {
    S.bootAt = 0;
    invalidate();
    const s = (n) => (n > 1 ? 's' : '');
    toast(refused.length
      ? `${sent} modification${s(sent)} envoyée${s(sent)}, ${refused.length} refusée${s(refused.length)} par le serveur`
      : `Synchronisé : ${sent} modification${s(sent)} faite${s(sent)} hors ligne`, { error: refused.length > 0, ms: 4000 });
    S.offlineShown = false;
    route();
  }
  return sent + refused.length;
}

export async function call(method, path, body) {
  const queueable = method !== 'GET' && QUEUEABLE.test(path);
  // Des modifications attendent déjà : celle-ci passe après elles (ordre conservé).
  if (queueable && pendingOps().length) {
    enqueue(method, path, body);
    const r = await queuedResult(method, path, body);
    syncQueue();
    return r;
  }
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'ytui', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    setOffline(true);
    if (queueable) {
      enqueue(method, path, body);
      return queuedResult(method, path, body);
    }
    throw new HttpError(method === 'GET' ? 'Hors ligne' : 'Hors ligne : impossible sans réseau', 0);
  }
  const fromCache = Boolean(res.headers.get('X-Offline'));
  if (fromCache) setOffline(true);
  else if (navigator.onLine && S.offline) setOffline(false);
  let data = null;
  try { data = await res.json(); } catch { /* corps vide */ }
  if (res.status === 401 && !path.startsWith('/auth/')) { showLogin(); throw new HttpError('Non connecté', 401); }
  if (!res.ok) throw new HttpError(data?.detail || `Erreur ${res.status}`, fromCache ? 0 : res.status);
  if (queueable) edited(true);
  return method === 'GET' ? overlay(path, data) : data;
}
export const get = (p) => call('GET', p);

// Montre tout de suite la dernière réponse connue, puis la réponse à jour si elle diffère.
// Après une modification, l'ancienne réponse n'est plus montrée (elle serait fausse).
const memory = new Map(); // adresse → { at, text }
let changedAt = 0;
export const dataChanged = () => { changedAt = Date.now(); };
export async function live(path, draw) {
  let hit = memory.get(path);
  if (!hit && !changedAt) {
    const c = await cachedJson(path);
    if (c) hit = { at: 1, text: JSON.stringify(c) };
  }
  const usable = hit && hit.at > changedAt;
  if (usable) draw(await overlay(path, JSON.parse(hit.text)), true);
  let data;
  try { data = await get(path); } catch (err) {
    if (usable && err.status !== 401) return; // l'affichage gardé reste
    throw err;
  }
  const text = JSON.stringify(data);
  memory.set(path, { at: Date.now(), text });
  if (!usable || text !== hit.text) draw(data, false);
}
