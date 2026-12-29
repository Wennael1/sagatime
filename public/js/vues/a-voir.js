// « À voir » et « À venir ».
import { S, isOn, setTypes, stored, settings, keepBoot, edited, isEdited } from '../etat.js';
import { popCheck, toast } from '../interface.js';
import { setTitle, route } from '../navigation.js';
import {
  $, $$, view, html, attr, show, icon, skeleton, fmtRuntime, isFuture, epCode, countdown, releaseHtml,
  sized, poster, itemHref, plural, strip,
} from '../outils.js';
import { call, get, dataChanged, live } from '../reseau.js';

let upNextFilter = 'all';

// ---------- Données du premier écran ----------
let bootJob = null;
// Lit suivi et liste « À voir » en un appel. Le serveur répond avec ses dernières listes ;
// s'il est en train de les recalculer, on lui redemande la version à jour ensuite.
export function loadBoot({ wait = false } = {}) {
  bootJob ??= (async () => {
    const edits = S.upEdits;
    const b = await get(`/app/boot${wait ? '?wait=1' : ''}`);
    applyBoot(b, edits);
    if (!wait && b.upNext?.refreshing && !S.offline) {
      get('/app/boot?wait=1').then((full) => { applyBoot(full, edits); redrawUpNext(); }).catch(() => { /* la liste affichée reste */ });
    }
  })().finally(() => { bootJob = null; });
  return bootJob;
}
function applyBoot(b, edits) {
  S.user = b.user?.name?.toLowerCase() ?? S.user;
  setTypes(b.prefs?.types);
  if (edits !== S.upEdits || inflight) return; // modifié depuis : réponse périmée
  if (S.offline && S.cards && isEdited()) return; // réponse gardée plus ancienne que la liste affichée
  S.bootAt = Date.now();
  if (!S.offline) edited(false);
  S.tracked = b.tracked ?? {};
  S.cards = b.upNext?.cards ?? [];
  keepBoot();
  if (!b.upNext?.refreshing && !S.offline) prefetchOffline(S.cards);
}
const redrawUpNext = () => { if (document.body.dataset.view === 'up-next' && S.cards) drawUpNext(); };

// Après une modification ailleurs dans l'app. key + next : la carte est corrigée tout de
// suite ; key seul : elle est retirée en attendant la liste relue.
export function upNextChanged(key, next) {
  S.upEdits++;
  S.bootAt = 0;
  if (S.cards && key) {
    const c = S.cards.find((x) => x.key === key);
    if (c && next) Object.assign(c, { next, pending: false, lastActivity: Date.now() });
    else S.cards = S.cards.filter((x) => x.key !== key);
  }
  if (S.tracked) keepBoot();
}
export const invalidate = (key, next) => { upNextChanged(key, next); dataChanged(); };

export async function viewUpNext(token, { force = false } = {}) {
  setTitle('À voir', { refresh: () => viewUpNext(S.token, { force: true }) });
  if (S.cards) drawUpNext(); else show(html`${upNextSwitch('up-next')}${skeleton('cards', 5)}`);
  if (!force && S.cards && Date.now() - S.bootAt < 60_000) return;
  const btn = $('#refresh');
  btn.classList.add('busy');
  try {
    await loadBoot({ wait: force || S.bootAt === 0 && S.upEdits > 0 });
  } catch (err) {
    if (!S.cards || err.status === 401) throw err;
    if (err.status !== 0) toast(`Liste non actualisée : ${err.message}`, { error: true });
  } finally { btn.classList.remove('busy'); }
  if (token === S.token && S.cards) drawUpNext();
}

// ---------- Cartes ----------
const seenInSeason = (n) => (n.inSeason ?? 1) - 1;
const seasonTotal = (n) => n.seasonTotal ?? (n.remainingInSeason ? seenInSeason(n) + n.remainingInSeason : 0);

function episodeLine(n) {
  const num = n.inSeason && n.inSeason !== n.episode ? `${epCode(n.season, n.inSeason)} (n° ${n.episode})` : epCode(n.season, n.episode);
  return html`<span class="ep-code">${num}</span>${n.title && !settings.noSpoil ? html` <span class="ep-title">${n.title}</span>` : ''}`;
}
function metaLine(c, long = false) {
  const n = c.next;
  if (isFuture(n.airDate)) return releaseHtml(n.airDate);
  const left = n.remainingInSeason;
  const parts = [];
  if (left > 1) parts.push(`${left} restants`);
  else if (left === 1) parts.push('Dernier de la saison');
  if (n.runtime) parts.push(fmtRuntime(n.runtime * Math.max(1, left || 1)) + (long && left > 1 ? ' pour finir la saison' : ''));
  return parts.join(', ');
}

function cardBody(c) {
  if (c.error) return html`<div class="sub">Yamtrack n’a pas répondu pour ce titre</div>`;
  if (c.pending) return html`<div class="sub">Enregistrement…</div>`;
  if (c.type === 'movie') return html`<div class="sub">${c.status === 1 ? 'Film en cours' : 'Film à voir'}</div>`;
  if (!c.next) {
    if (c.ended) return html`<div class="sub">Série terminée, tout est vu</div>`;
    return html`<div class="sub">À jour</div><div class="meta">${c.nextAir ? html`Prochain épisode : ${releaseHtml(c.nextAir)}` : c.type === 'tv' ? 'En attente d’une nouvelle saison' : ''}</div>`;
  }
  if (c.type === 'tv') {
    return html`<div class="sub">${episodeLine(c.next)}</div>${strip(seenInSeason(c.next), seasonTotal(c.next))}<div class="meta">${metaLine(c)}</div>`;
  }
  const unit = c.type === 'manga' ? 'Chapitre' : 'Épisode';
  return html`<div class="sub"><span class="ep-code">${unit} ${c.next.number}</span>${c.max ? ` sur ${c.max}` : ''}</div>
    ${c.max ? strip(c.progress, c.max) : ''}
    ${c.fr?.unread ? html`<div class="meta new">${plural(c.fr.unread, 'nouveau', 'nouveaux')} en français (ch. ${c.fr.latest})</div>` : ''}`;
}

function readLink(c) {
  if (!c.link) return '';
  const n = c.next?.number ?? (c.progress ?? 0) + 1;
  const href = c.link.template ? c.link.template.replaceAll('{n}', n) : c.link.url;
  if (!href) return '';
  return html`<a class="btn small read" href="${href}" target="_blank" rel="noopener noreferrer">${c.type === 'manga' && c.link.template ? `Lire le ch. ${n}` : 'Ouvrir'}</a>`;
}
const cardHref = (c) => itemHref(c.type, c.source, c.id, c.type === 'tv' ? 'episodes' : '');
const cantCheck = (c) => c.pending || !c.next || c.error || (c.type === 'tv' && isFuture(c.next?.airDate));

function cardHtml(c) {
  return html`<article class="card" data-key="${c.key}">
    <a class="card-link" href="${cardHref(c)}">${poster(c.image, 'poster', 'w154')}
      <div class="body"><div class="t">${c.title}</div>${cardBody(c)}</div></a>
    <div class="actions">
      <button class="check" type="button" data-check="${c.key}" aria-label="Marquer vu : ${c.title}" ${attr(cantCheck(c), 'disabled')}>${icon('check', 22)}</button>
    </div>${readLink(c)}
  </article>`;
}

// Le titre vu en dernier, en grand : c'est presque toujours lui qu'on vient cocher.
function resumeHtml(c) {
  const n = c.next;
  return html`<article class="resume" data-key="${c.key}">
    <a class="resume-img" href="${cardHref(c)}" aria-label="${c.title}"><img src="${sized(n.still, 'w780')}" alt="" fetchpriority="high" decoding="async"></a>
    <div class="resume-body">
      <a class="t" href="${cardHref(c)}">${c.title}</a>
      <div class="sub">${episodeLine(n)}</div>
      ${strip(seenInSeason(n), seasonTotal(n), 'big')}
      <div class="resume-foot"><span class="meta">${c.pending ? 'Enregistrement…' : metaLine(c, true)}</span>
        <button class="btn primary seen" type="button" data-check="${c.key}" ${attr(cantCheck(c), 'disabled')}>${icon('check', 18)}Marquer vu</button></div>
    </div></article>`;
}

const LONG_AGO = 30 * 86_400_000;
function drawUpNext() {
  if (upNextFilter !== 'all' && !isOn(upNextFilter)) upNextFilter = 'all';
  const cards = S.cards.filter((c) => {
    if (!isOn(c.type)) return false;
    if (upNextFilter === 'all') return c.type !== 'movie' || c.status === 1; // films de « Ma liste » : filtre Films
    return c.type === upNextFilter;
  });
  // Prochain épisode pas encore sorti : rien à voir, la série est dans « À venir ».
  const waiting = (c) => c.type === 'tv' && isFuture(c.next?.airDate);
  const active = cards.filter((c) => (c.next && !waiting(c)) || c.pending || c.error);
  const old = (c) => c.type !== 'movie' && c.lastActivity && Date.now() - c.lastActivity > LONG_AGO;
  const recent = active.filter((c) => !old(c));
  const stale = active.filter(old);
  const first = recent[0]?.type === 'tv' && recent[0].next?.still ? recent.shift() : null;
  show(html`
    ${upNextSwitch('up-next')}
    <div class="chips" role="group" aria-label="Type">${[['all', 'Tout'], ...S.types].map(([id, l]) => html`<button class="chip" aria-pressed="${upNextFilter === id}" data-filter="${id}">${l}</button>`)}</div>
    <div class="up">
      ${first ? resumeHtml(first) : ''}
      ${recent.length ? html`<div class="list">${recent.map(cardHtml)}</div>` : ''}
      ${stale.length ? html`<h2 class="shelf-title">Pas vu depuis longtemps</h2><div class="list">${stale.map(cardHtml)}</div>` : ''}
    </div>
    ${!first && !recent.length && !stale.length ? html`<div class="empty"><p>${upNextFilter === 'movie'
      ? 'Aucun film à voir.' : 'Rien à voir pour le moment. Une série apparaît ici dès son premier épisode coché.'}</p>
      <a class="btn primary" href="#/explore">Chercher un titre</a></div>` : ''}`);
  $$('[data-filter]').forEach((b) => { b.onclick = () => { upNextFilter = b.dataset.filter; drawUpNext(); }; });
  $$('[data-check]').forEach((b) => { b.onclick = () => checkCard(b.dataset.check); });
}

// Pour le hors ligne : fiche, saisons et épisodes de la saison en cours de chaque titre,
// demandés en arrière-plan (6 h entre deux fois) ; le service worker les garde.
let prefetching = false;
async function prefetchOffline(cards) {
  if (prefetching || !navigator.serviceWorker?.controller) return;
  prefetching = true;
  try {
    const seen = stored.read('ytui-prefetch') ?? {};
    const now = Date.now();
    const todo = [];
    for (const c of cards) {
      if (c.error || c.type === 'movie') continue;
      const k = `${c.key}/${c.next?.season ?? ''}`;
      if (now - (seen[k] ?? 0) < 6 * 3_600_000) continue;
      const qs = `source=${c.source}&id=${encodeURIComponent(c.id)}`;
      const urls = [`/app/details?type=${c.type}&${qs}`];
      if (c.type === 'tv') {
        urls.push(`/app/seasons?${qs}`);
        if (c.next?.season != null) urls.push(`/app/episodes?${qs}&season=${c.next.season}`);
      }
      todo.push([k, urls]);
    }
    if (!todo.length) return;
    await new Promise((r) => setTimeout(r, 4000)); // après l'affichage
    while (todo.length && !S.offline && !document.hidden) {
      const [k, urls] = todo.shift();
      try {
        for (const u of urls) {
          const r = await fetch(u, { credentials: 'same-origin', priority: 'low' });
          if (!r.ok || r.headers.get('X-Offline')) throw new Error(u);
        }
        seen[k] = Date.now();
      } catch { break; }
    }
    for (const [k, t] of Object.entries(seen)) if (now - t > 7 * 86_400_000) delete seen[k];
    stored.write('ytui-prefetch', seen);
  } finally { prefetching = false; }
}

// ---------- Cocher ----------
const chains = new Map(); // série → { n, p } : coches envoyées dans l'ordre

// Pendant un envoi, une liste relue ne remplace pas l'écran : elle peut dater d'avant.
let inflight = 0;
async function sending(fn) {
  inflight++;
  S.upEdits++;
  dataChanged();
  try { return await fn(); } finally { inflight--; S.upEdits++; dataChanged(); }
}
// Carte affichée maintenant (la liste a pu être relue depuis), remise en tête si elle en est sortie.
function current(c) {
  const now = S.cards.find((x) => x.key === c.key);
  if (!now) S.cards.unshift(c);
  return now ?? c;
}

function checkCard(key) {
  const c = S.cards?.find((x) => x.key === key);
  if (!c?.next || c.pending) return;
  requestAnimationFrame(() => popCheck(view.querySelector(`[data-check="${CSS.escape(key)}"]`)));
  navigator.vibrate?.(12);
  sending(() => (c.type === 'tv' ? checkEpisode(c) : c.type === 'movie' ? checkMovie(c) : checkProgress(c)));
}

async function checkEpisode(c) {
  const before = structuredClone(c.next);
  const { season, episode, following } = c.next;
  // L'épisode d'après s'affiche tout de suite ; la réponse du serveur le confirme.
  if (following) {
    c.next = { ...following, runtime: before.runtime, seasonTotal: before.seasonTotal, remainingInSeason: before.remainingInSeason - 1, following: null };
    keepBoot(); // app fermée avant la réponse : la coche reste affichée
  } else c.pending = true;
  drawUpNext();
  const chain = chains.get(c.key) ?? { n: 0, p: Promise.resolve() };
  chains.set(c.key, chain);
  chain.n++;
  const run = chain.p.then(() => call('POST', '/app/episode', { source: c.source, id: c.id, season, episode }));
  chain.p = run.catch(() => {});
  try {
    const r = await run;
    // Hors ligne sans les épisodes gardés : épisode suivant supposé.
    const guess = { season, episode: episode + 1, inSeason: before.inSeason ? before.inSeason + 1 : undefined, title: null };
    if (--chain.n === 0) Object.assign(c, { pending: false, next: r.next ?? (r.queued || r.stale ? guess : null) });
    if (r.stale) S.bootAt = 0;
    toast(`Vu : ${c.title}, ${epCode(season, episode)}`, { action: 'Annuler', onAction: () => sending(() => uncheckEpisode(current(c), season, episode, before)) });
  } catch (err) {
    chain.n--;
    Object.assign(c, { pending: false, next: before });
    toast(`Non enregistré : ${err.message}`, { error: true });
  }
  keepBoot();
  redrawUpNext();
}
async function uncheckEpisode(c, season, episode, before) {
  c.pending = true;
  redrawUpNext();
  try {
    const u = await call('DELETE', '/app/episode', { source: c.source, id: c.id, season, episode });
    Object.assign(c, { pending: false, next: u.next ?? before });
  } catch (err) {
    c.pending = false;
    toast(`Annulation impossible : ${err.message}`, { error: true });
  }
  keepBoot();
  redrawUpNext();
}

// Film : marqué vu, la carte disparaît (annulable).
async function checkMovie(c) {
  const i = S.cards.indexOf(c);
  const back = () => { S.cards = S.cards.filter((x) => x.key !== c.key); S.cards.splice(Math.min(i, S.cards.length), 0, c); keepBoot(); redrawUpNext(); };
  const set = async (status) => {
    await call('POST', '/app/add', { type: 'movie', source: c.source, id: c.id, status });
    S.tracked = { ...S.tracked, [c.key]: status };
    keepBoot();
  };
  S.cards.splice(i, 1);
  drawUpNext();
  try {
    await set(3);
    toast(`Vu : ${c.title}`, {
      action: 'Annuler',
      onAction: () => sending(async () => {
        try { await set(c.status ?? 0); back(); } catch (err) { toast(`Annulation impossible : ${err.message}`, { error: true }); }
      }),
    });
  } catch (err) { back(); toast(`Non enregistré : ${err.message}`, { error: true }); }
}

// Animé / manga : progression + 1.
async function checkProgress(c) {
  const before = structuredClone({ progress: c.progress, next: c.next, fr: c.fr });
  const n = c.next.number;
  const send = (progress) => call('POST', '/app/progress', { type: c.type, source: c.source, id: c.id, progress });
  const put = (v) => { Object.assign(c, v); keepBoot(); redrawUpNext(); };
  put({ progress: n, next: c.max && n >= c.max ? null : { number: n + 1 },
    fr: c.fr ? { ...c.fr, unread: Math.max(0, Math.floor(c.fr.latest) - n) } : c.fr });
  try {
    await send(n);
    toast(`${c.type === 'manga' ? 'Lu' : 'Vu'} : ${c.title}, ${c.type === 'manga' ? 'ch.' : 'ép.'} ${n}`, {
      action: 'Annuler',
      onAction: () => sending(async () => {
        c = current(c);
        const now = structuredClone({ progress: c.progress, next: c.next, fr: c.fr });
        put(before);
        try { await send(before.progress); } catch (err) { put(now); toast(`Annulation impossible : ${err.message}`, { error: true }); }
      }),
    });
  } catch (err) { put(before); toast(`Non enregistré : ${err.message}`, { error: true }); }
}

// ---------- À venir (calendrier) ----------
const upNextSwitch = (on) => html`<div class="segmented">
  <a href="#/up-next" ${attr(on === 'up-next', 'aria-current="page"')}>À voir</a><a href="#/upcoming" ${attr(on === 'upcoming', 'aria-current="page"')}>À venir</a></div>`;

function dayLabel(d) {
  const label = countdown(d);
  if (!label.startsWith('Dans')) return label;
  const s = new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export async function viewUpcoming(token) {
  setTitle('À venir', { refresh: () => route() });
  show(html`${upNextSwitch('upcoming')}${skeleton('cards', 5)}`);
  await live('/app/upcoming', (list) => { if (token === S.token) drawUpcoming(list); });
}
function drawUpcoming(all) {
  const groups = new Map();
  for (const e of all.filter((x) => isOn(x.type))) {
    const k = dayLabel(e.date);
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const what = (e) => (e.type === 'tv' ? epCode(e.season, e.number) : e.type === 'movie' ? 'Sortie du film'
    : `${e.type === 'manga' ? 'Chapitre' : 'Épisode'} ${e.number ?? ''}`);
  const time = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  show(html`
    ${upNextSwitch('upcoming')}
    ${groups.size ? [...groups].map(([day, list]) => html`<h2 class="shelf-title">${day}</h2>
      <div class="list">${list.map((e) => html`<article class="card"><a class="card-link" href="${itemHref(e.type, e.source, e.id, e.type === 'tv' ? 'episodes' : '')}">
        ${poster(e.image, 'poster', 'w154')}<div class="body"><div class="t">${e.title}</div><div class="sub"><span class="ep-code">${what(e)}</span></div>
        <div class="meta"><span class="soon">${countdown(e.date)}</span>${time(e.date) !== '00:00' ? ` à ${time(e.date)}` : ''}</div></div></a></article>`)}</div>`)
      : html`<p class="empty">Aucune sortie prévue dans les 60 prochains jours pour les titres suivis.</p>`}`);
}
