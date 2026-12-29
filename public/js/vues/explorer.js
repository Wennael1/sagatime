// Explorer : recommandations, tendances, genres, recherche de titres et d'utilisateurs.
import { ALL_TYPES, TYPE_LABEL, S, isOn } from '../etat.js';
import { toast, addBtn, tile, wireCarousel } from '../interface.js';
import { setTitle, route } from '../navigation.js';
import { $, $$, html, render, attr, show, icon, skeleton, poster, itemHref } from '../outils.js';
import { call, get } from '../reseau.js';
import { loadUsers } from './stats.js';

// ---------- Explorer (filtre type + genre, rangées défilantes, recherche) ----------
export const exploreState = { type: 'all', genres: [], mode: 'and', q: '', results: null, panel: false };
const filtersList = () => [['all', 'Tout'], ...S.types, ['users', 'Utilisateurs']];
let genresList = null;
let typing = null;
let searchId = 0;

const genreName = (key) => genresList?.find((g) => g.key === key)?.name ?? key;
const genresLabel = () => exploreState.genres.map(genreName).join(exploreState.mode === 'or' ? ' ou ' : ' + ');
// Le type a-t-il les genres choisis (tous en ET, au moins un en OU) ?
const typeHasGenres = (t) => {
  const has = (k) => genresList?.find((g) => g.key === k)?.types.includes(t);
  return exploreState.mode === 'or' ? exploreState.genres.some(has) : exploreState.genres.every(has);
};
const typeName = (t) => ALL_TYPES.find(([v]) => v === t)?.[1] ?? t;

// Définition des rangées selon le filtre.
function explorerShelves() {
  if (!['all', 'users'].includes(exploreState.type) && !isOn(exploreState.type)) exploreState.type = 'all';
  const { type } = exploreState;
  const genre = exploreState.genres.join(',');
  const want = (t) => isOn(t) && (type === 'all' || type === t);
  const rows = [];
  if (!genre) {
    if (type === 'all' && (isOn('tv') || isOn('movie') || isOn('anime'))) rows.push({ id: 'fy-video', title: 'Recommandés', kind: 'foryou', type: 'video', because: true });
    else if (type !== 'manga') rows.push({ id: `fy-${type}`, title: 'Recommandés', kind: 'foryou', type, because: true });
    if (want('tv')) rows.push({ id: 'tr-tv', title: 'Séries tendance', kind: 'trending', type: 'tv' });
    if (want('movie')) rows.push({ id: 'tr-movie', title: 'Films tendance', kind: 'trending', type: 'movie' });
    if (want('anime')) rows.push({ id: 'tr-anime', title: 'Animés tendance', kind: 'trending', type: 'anime' });
    if (want('manga')) {
      rows.push({ group: 'Lecture' });
      rows.push({ id: 'fy-manga', title: 'Manga recommandés', kind: 'foryou', type: 'manga', because: true });
      rows.push({ id: 'tr-manga', title: 'Manga tendance', kind: 'trending', type: 'manga' });
    }
    return rows;
  }
  for (const t of ['tv', 'movie', 'anime', 'manga']) {
    if (!want(t) || !typeHasGenres(t)) continue;
    if (t === 'manga' && type === 'all') rows.push({ group: 'Lecture' });
    rows.push({ id: `g-${t}`, title: `${typeName(t)} · ${genresLabel()}`, kind: 'genre', type: t, genre, mode: exploreState.mode });
  }
  if (!rows.length) rows.push({ empty: true });
  return rows;
}

// Charge une page d'une rangée.
async function fetchShelf(spec, page) {
  const q = new URLSearchParams({ kind: spec.kind, type: spec.type, page: String(page) });
  if (spec.genre) q.set('genre', spec.genre);
  if (spec.mode) q.set('mode', spec.mode);
  return get(`/app/shelf?${q}`);
}

const because = (it) => (it.because?.length ? `Comme ${it.because[0]}` : null);

// Rangée horizontale : flèches ‹ ›, glisser à la souris, chargement de la suite en bout de rangée.
function mountShelf(section, spec) {
  const track = $('.carousel', section);
  const st = { page: 0, more: true, loading: false, ids: new Set() };
  const append = (items) => {
    const fresh = items.filter((x) => isOn(x.type) && !st.ids.has(`${x.type}/${x.id}`));
    fresh.forEach((x) => st.ids.add(`${x.type}/${x.id}`));
    const tmp = document.createElement('div');
    render(tmp, html`${fresh.map((it) => tile(it, { sub: spec.because ? because(it) : null }))}`);
    track.append(...tmp.children);
  };
  const loadMore = async () => {
    if (st.loading || !st.more) return;
    st.loading = true;
    try {
      const r = await fetchShelf(spec, st.page + 1);
      st.page += 1;
      st.more = r.more && r.items.length > 0;
      if (st.page === 1) {
        track.innerHTML = '';
        if (!r.items.length) { section.remove(); return; }
      }
      append(r.items);
    } catch (err) {
      if (st.page === 0) render(track, html`<p class="error">${err.message}</p>`);
    } finally { st.loading = false; }
    updateNav();
  };
  const onEnd = () => loadMore();
  onEnd.more = () => st.more;
  const updateNav = () => section.querySelector('.shelf-body')?.updateNav?.();
  wireCarousel($('.shelf-body', section), onEnd);
  loadMore();
}

// Grille (un seul type + un genre) : chargement continu en bas de page.
function mountGrid(box, spec) {
  const st = { page: 0, more: true, loading: false, ids: new Set() };
  render(box, html`<div class="grid"></div><div class="sentinel"></div><div id="grid-loading">${skeleton('tiles', 6)}</div>`);
  const grid = $('.grid', box);
  const loadMore = async () => {
    if (st.loading || !st.more) return;
    st.loading = true;
    try {
      const r = await fetchShelf(spec, st.page + 1);
      st.page += 1;
      st.more = r.more && r.items.length > 0;
      const fresh = r.items.filter((x) => !st.ids.has(x.id));
      fresh.forEach((x) => st.ids.add(x.id));
      const tmp = document.createElement('div');
      render(tmp, html`${fresh.map((it) => tile(it))}`);
      grid.append(...tmp.children);
      if (!st.more) $('#grid-loading', box)?.remove();
      if (st.page === 1 && !fresh.length) render(box, html`<p class="empty">Aucun titre pour ce filtre.</p>`);
    } catch (err) {
      render($('#grid-loading', box) ?? box, html`<span class="error">${err.message}</span>`);
      st.more = false;
    } finally { st.loading = false; }
  };
  const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) loadMore(); }, { rootMargin: '600px' });
  io.observe($('.sentinel', box));
  loadMore();
}

// Explorer, filtre « Utilisateurs » : recherche par pseudo et abonnement.
async function drawUserSearch() {
  const box = $('#shelves');
  $('#results').hidden = true;
  box.hidden = false;
  const list = await loadUsers(true);
  const q = ($('#sq')?.value ?? exploreState.q ?? '').trim().toLowerCase();
  const rows = list.filter((u) => !q || u.display.toLowerCase().includes(q));
  const label = (u) => (u.iFollow === 'accepted' ? 'Se désabonner' : u.iFollow === 'pending' ? 'Demande envoyée' : 'Suivre');
  render(box, rows.length ? html`<div class="list">${rows.map((u) => html`<div class="seen-by-row">
      <span class="avatar">${u.display.slice(0, 1).toUpperCase()}</span>
      <div class="body"><b>${u.display}</b><div class="hint">${u.followsMe === 'accepted' ? 'Abonné à ce compte' : u.followsMe === 'pending' ? 'Demande d’abonnement reçue (Réglages)' : ''}</div></div>
      <div class="row-actions"><button class="btn small ${u.iFollow === 'none' ? 'primary' : ''}" data-ufollow="${u.id}" data-state="${u.iFollow}">${label(u)}</button></div>
    </div>`)}</div>`
    : html`<p class="empty">${q ? `Aucun utilisateur pour « ${q} ».` : 'Aucun autre utilisateur.'}</p>`);
  $$('[data-ufollow]', box).forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await call(b.dataset.state === 'none' ? 'POST' : 'DELETE', `/app/follow/${b.dataset.ufollow}`);
        toast(b.dataset.state === 'none' ? 'Demande d’abonnement envoyée' : 'Abonnement retiré');
      } catch (err) { toast(err.message, { error: true }); }
      drawUserSearch();
    };
  });
}

function drawShelves() {
  const box = $('#shelves');
  if (exploreState.type === 'users') { drawUserSearch(); return; }
  const rows = explorerShelves();
  if (rows[0]?.empty) {
    render(box, html`<p class="empty">Aucun type ne combine ${genresLabel()}. Le choix « Au moins un » élargit la recherche.</p>`);
    return;
  }
  const single = exploreState.genres.length && exploreState.type !== 'all';
  if (single) { mountGrid(box, rows[0]); return; }
  render(box, html`${rows.map((r) => (r.group ? html`<h2 class="group-title">${r.group}</h2>` : html`
    <section class="shelf" data-shelf="${r.id}">
      <h2 class="shelf-title">${r.title}</h2>
      <div class="shelf-body">
        <button type="button" class="nav-btn left" data-dir="-1" aria-label="Précédent">${icon('back', 22)}</button>
        <div class="carousel">${skeleton('bare', 6)}</div>
        <button type="button" class="nav-btn right" data-dir="1" aria-label="Suivant">${icon('next', 22)}</button>
      </div>
    </section>`))}`);
  rows.filter((r) => !r.group).forEach((r) => mountShelf($(`[data-shelf="${r.id}"]`, box), r));
}

function filterLabel() {
  const parts = [];
  if (exploreState.type !== 'all') parts.push(typeName(exploreState.type));
  if (exploreState.genres.length) parts.push(exploreState.genres.length > 2 ? `${exploreState.genres.length} genres` : genresLabel());
  return parts.join(' · ') || 'Filtrer';
}

function drawFilterPanel() {
  const panel = $('#fpanel');
  const avail = (genresList ?? []).filter((g) => exploreState.type === 'all' || g.types.includes(exploreState.type));
  const sel = exploreState.genres;
  render(panel, html`
    <div class="fp-label">Type</div>
    <div class="chips wrap">${filtersList().map(([v, l]) => html`<button class="chip ${exploreState.type === v ? 'on' : ''}" data-ft="${v}">${l}</button>`)}</div>
    ${exploreState.type === 'users' ? '' : html`<div class="fp-label">Genres <span class="hint">(plusieurs possibles)</span></div>
    <div class="chips wrap"><button class="chip ${sel.length ? '' : 'on'}" data-fg="">Tous</button>
      ${avail.map((g) => html`<button class="chip ${sel.includes(g.key) ? 'on' : ''}" data-fg="${g.key}">${g.name}</button>`)}</div>`}
    ${sel.length > 1 ? html`<div class="segmented small">
      <a href="#" data-fm="and" class="${exploreState.mode === 'and' ? 'on' : ''}">Tous ces genres</a>
      <a href="#" data-fm="or" class="${exploreState.mode === 'or' ? 'on' : ''}">Au moins un</a></div>` : ''}
    ${exploreState.type !== 'all' || sel.length ? html`<button class="btn small" id="fclear">Effacer les filtres</button>` : ''}`);
  const apply = () => {
    $('#sq').placeholder = exploreState.type === 'users' ? 'Rechercher un pseudo…' : 'Rechercher un titre…';
    $('#fbtn span').textContent = filterLabel();
    $('#fbtn').classList.toggle('active', exploreState.type !== 'all' || sel.length > 0);
    drawFilterPanel();
    if (exploreState.q) runSearch(); else drawShelves();
  };
  $$('[data-ft]', panel).forEach((b) => {
    b.onclick = () => {
      exploreState.type = b.dataset.ft;
      if (exploreState.type !== 'all') {
        exploreState.genres = exploreState.genres.filter((k) => genresList?.find((g) => g.key === k)?.types.includes(exploreState.type));
      }
      apply();
    };
  });
  $$('[data-fg]', panel).forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.fg;
      if (!k) exploreState.genres = [];
      else if (exploreState.genres.includes(k)) exploreState.genres = exploreState.genres.filter((x) => x !== k);
      else exploreState.genres = [...exploreState.genres, k].slice(-6);
      apply();
    };
  });
  $$('[data-fm]', panel).forEach((a) => { a.onclick = (e) => { e.preventDefault(); exploreState.mode = a.dataset.fm; apply(); }; });
  const clear = $('#fclear');
  if (clear) clear.onclick = () => { exploreState.type = 'all'; exploreState.genres = []; exploreState.mode = 'and'; apply(); };
}

function drawSearchResults() {
  const box = $('#results');
  const { results } = exploreState;
  if (results === null) { box.hidden = true; $('#shelves').hidden = false; return; }
  box.hidden = false;
  $('#shelves').hidden = true;
  const row = (r) => html`<div class="result">
      <a href="${itemHref(r.type, r.source, r.media_id)}">${poster(r.image, 'result-img', 'w154')}</a>
      <a class="body" href="${itemHref(r.type, r.source, r.media_id)}"><div class="t">${r.title}</div>
        <div class="hint">${[TYPE_LABEL[r.type], r.release_year].filter(Boolean).join(' · ')}</div></a>
      ${addBtn(r.type, r.source, String(r.media_id))}
    </div>`;
  if (!results.length) { render(box, html`<p class="empty">Aucun résultat.</p>`); return; }
  if (exploreState.type !== 'all') { render(box, html`${results.map(row)}`); return; }
  render(box, html`${S.types.map(([t, l]) => {
    const list = results.filter((r) => r.type === t);
    return list.length ? html`<h2 class="shelf-title">${l}</h2>${list.slice(0, 8).map(row)}` : '';
  })}`);
}

async function runSearch() {
  exploreState.q = $('#sq').value.trim();
  const id = ++searchId; // une réponse arrivée après une frappe plus récente est ignorée
  if (exploreState.type === 'users') { exploreState.results = null; drawUserSearch(); return; }
  if (!exploreState.q) { exploreState.results = null; drawSearchResults(); drawShelves(); return; }
  if (exploreState.results === null) render($('#results'), skeleton('cards', 4));
  $('#results').hidden = false;
  $('#shelves').hidden = true;
  const types = exploreState.type === 'all' ? S.types.map(([t]) => t) : [exploreState.type];
  const lists = await Promise.all(types.map((t) => get(`/api/v1/search/${t}/?search=${encodeURIComponent(exploreState.q)}`)
    .then((r) => (r.results ?? []).map((x) => ({ ...x, type: t })))
    .catch(() => [])));
  if (id !== searchId || !$('#results')) return;
  exploreState.results = lists.flat();
  drawSearchResults();
}

export async function viewExplore(token) {
  setTitle('Explorer', { refresh: () => route() });
  genresList ??= await get('/app/genres').catch(() => []);
  if (token !== S.token) return;
  show(html`
    <form class="search-bar" id="sf">
      <input type="search" id="sq" aria-label="Rechercher" value="${exploreState.q}" placeholder="${exploreState.type === 'users' ? 'Rechercher un pseudo…' : 'Rechercher un titre…'}" enterkeyhint="search" autocomplete="off">
      <button type="button" class="filter-btn ${exploreState.type !== 'all' || exploreState.genres.length ? 'active' : ''}" id="fbtn"
        aria-expanded="${exploreState.panel}">${icon('filter', 18)}<span>${filterLabel()}</span></button>
    </form>
    <div class="fpanel" id="fpanel" ${attr(!exploreState.panel, 'hidden')}></div>
    <div id="results" class="results" hidden></div>
    <div id="shelves"></div>`);
  drawFilterPanel();
  $('#sf').onsubmit = (e) => { e.preventDefault(); runSearch(); };
  $('#sq').onsearch = () => { if (!$('#sq').value) { exploreState.q = ''; exploreState.results = null; drawSearchResults(); drawShelves(); } };
  // Recherche pendant la frappe (après une courte pause).
  $('#sq').oninput = () => {
    if (exploreState.type === 'users') { drawUserSearch(); return; }
    clearTimeout(typing);
    typing = setTimeout(() => { if ($('#sq') && $('#sq').value.trim() !== exploreState.q) runSearch(); }, 350);
  };
  $('#fbtn').onclick = () => {
    exploreState.panel = !exploreState.panel;
    $('#fpanel').hidden = !exploreState.panel;
    $('#fbtn').setAttribute('aria-expanded', String(exploreState.panel));
  };
  if (exploreState.results) drawSearchResults(); else drawShelves();
}

// Anciens liens « Parcourir par genre » : ouvrent Explorer filtré.
export async function viewDiscover(type, genre, _name, token) {
  exploreState.type = type || 'all';
  exploreState.genres = genre ? [genre] : [];
  exploreState.q = '';
  exploreState.results = null;
  location.replace('#/explore');
  return viewExplore(token);
}
