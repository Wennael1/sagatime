// « Ma liste » (pas commencé) et bibliothèque (par statut, triée et filtrée sur l'appareil).
import { STATUS, S, isOn, settings } from '../etat.js';
import { enrichTvTiles, tile } from '../interface.js';
import { setTitle, route } from '../navigation.js';
import { $, $$, html, attr, show, icon, skeleton } from '../outils.js';
import { live } from '../reseau.js';

const PAGE = 90; // titres ajoutés à la fois à la grille
const SORTS = { activity: 'Activité récente', title: 'Titre', added: 'Ajout récent', score: 'Ma note' };
const compare = {
  activity: (a, b) => b.activity - a.activity || b.added - a.added,
  title: (a, b) => a.title.localeCompare(b.title, 'fr', { numeric: true }),
  added: (a, b) => b.added - a.added,
  score: (a, b) => (b.score ?? -1) - (a.score ?? -1) || a.title.localeCompare(b.title, 'fr'),
};
const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const lib = { status: {}, q: '', data: {}, shown: PAGE };
let more = null;

function grid(items, sub, noStatus = false) {
  return html`<div class="grid">${items.slice(0, lib.shown).map((it) => tile(it, { noAdd: true, noStatus, sub: sub?.(it) }))}</div>
    ${items.length > lib.shown ? html`<div class="sentinel" id="more"></div>` : ''}`;
}
// Suite de la grille en approchant du bas.
function watchEnd(draw) {
  more?.disconnect();
  const end = $('#more');
  if (!end) return;
  more = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { lib.shown += PAGE; draw(); } }, { rootMargin: '900px' });
  more.observe(end);
}
const searchBox = (label) => html`<input type="search" id="lib-q" value="${lib.q}" placeholder="${label}" aria-label="${label}" autocomplete="off" enterkeyhint="search">`;
function bindSearch(draw) {
  $('#lib-q').oninput = (e) => { lib.q = e.target.value; lib.shown = PAGE; draw(); };
}
const reset = (key) => { if (lib.key !== key) { lib.key = key; lib.q = ''; lib.shown = PAGE; } };

// ---------- Ma liste ----------
let listFilter = 'all';
export async function viewList(token) {
  setTitle('Ma liste', { refresh: () => route() });
  reset('list');
  const types = S.types.map(([t]) => t);
  if (!types.every((t) => lib.data[t])) show(skeleton('tiles', 9));
  await Promise.all(types.map((t) => live(`/app/library?type=${t}`, (list) => {
    lib.data[t] = list;
    if (token === S.token && types.every((x) => lib.data[x])) drawList();
  })));
}
function drawList() {
  if (listFilter !== 'all' && !isOn(listFilter)) listFilter = 'all';
  const all = S.types.flatMap(([t]) => lib.data[t] ?? []).filter((x) => x.status === 0).sort(compare.added);
  const items = all.filter((x) => (listFilter === 'all' || x.type === listFilter) && plain(x.title).includes(plain(lib.q)));
  show(html`
    ${all.length > 12 ? searchBox('Filtrer ma liste') : ''}
    <div class="chips" role="group" aria-label="Type">${[['all', 'Tout'], ...S.types].map(([id, l]) => html`<button class="chip" aria-pressed="${listFilter === id}" data-lf="${id}">${l}</button>`)}</div>
    ${items.length ? grid(items) : html`<div class="empty"><p>${lib.q ? `Aucun titre pour « ${lib.q} ».` : 'Aucun titre de côté. Le bouton + d’Explorer en ajoute ici.'}</p>
      <a class="btn primary" href="#/explore">Explorer</a></div>`}`);
  if ($('#lib-q')) bindSearch(drawList);
  $$('[data-lf]').forEach((b) => { b.onclick = () => { listFilter = b.dataset.lf; lib.shown = PAGE; drawList(); }; });
  watchEnd(drawList);
}

// ---------- Bibliothèque ----------
export async function viewLibrary(type, token) {
  if (!isOn(type)) type = S.types[0][0];
  setTitle('Bibliothèque', { refresh: () => route() });
  reset(`library/${type}`);
  lib.status[type] ??= type === 'movie' ? '3' : '1';
  if (!lib.data[type]) show(html`${libTabs(type)}${skeleton('tiles', 9)}`);
  await live(`/app/library?type=${type}`, (list) => {
    lib.data[type] = list;
    if (token === S.token) drawLibrary(type);
  });
}
const libTabs = (type) => html`<div class="segmented">${S.types.map(([v, l]) => html`<a href="#/library/${v}" data-replace ${attr(type === v, 'aria-current="page"')}>${l}</a>`)}</div>`;

function drawLibrary(type) {
  const all = lib.data[type];
  const status = lib.status[type];
  const count = (v) => (v === '' ? all.length : all.filter((x) => String(x.status) === String(v)).length);
  const items = all.filter((x) => (status === '' || String(x.status) === status) && plain(x.title).includes(plain(lib.q)))
    .sort(compare[settings.sort] ?? compare.activity);
  const unit = type === 'manga' ? 'ch.' : 'ép.';
  show(html`
    ${libTabs(type)}
    <div class="lib-tools">${searchBox('Filtrer')}
      <select id="lib-sort" aria-label="Trier par">${Object.entries(SORTS).map(([v, l]) => html`<option value="${v}" ${attr(settings.sort === v, 'selected')}>${l}</option>`)}</select></div>
    <div class="chips" role="group" aria-label="Statut">${[...STATUS, { v: '', label: 'Tout' }].map((s) => html`<button class="chip" aria-pressed="${status === String(s.v)}" data-status="${s.v}">${s.label} <span class="n">${count(s.v)}</span></button>`)}</div>
    ${items.length ? grid(items, (it) => (it.score ? html`<span class="mine">${icon('star', 12)}${String(Number(it.score)).replace('.', ',')}</span>` : ['anime', 'manga'].includes(type) && it.progress ? `${it.progress} ${unit}` : ''), !['', '3'].includes(status))
      : html`<p class="empty">${lib.q ? `Aucun titre pour « ${lib.q} ».` : 'Aucun titre avec ce statut.'}</p>`}`);
  bindSearch(() => drawLibrary(type));
  $('#lib-sort').onchange = (e) => { settings.sort = e.target.value; settings.save(); lib.shown = PAGE; drawLibrary(type); };
  $$('[data-status]').forEach((b) => { b.onclick = () => { lib.status[type] = b.dataset.status; lib.shown = PAGE; drawLibrary(type); }; });
  enrichTvTiles();
  watchEnd(() => drawLibrary(type));
}
