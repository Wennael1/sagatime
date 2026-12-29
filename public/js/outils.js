// Outils : gabarits HTML, icônes, formats, mise à jour de l'écran.
import { S } from './etat.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const view = $('#view');

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
class Raw { constructor(s) { this.s = s; } }
export const raw = (s) => new Raw(s);
// Gabarit HTML : valeurs échappées, sauf raw() et tableaux de raw().
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => {
    if (v instanceof Raw) out += v.s;
    else if (Array.isArray(v)) out += v.map((x) => (x instanceof Raw ? x.s : esc(x))).join('');
    else if (v === false || v == null) out += '';
    else out += esc(v);
    out += strings[i + 1];
  });
  return raw(out);
}
export const render = (el, tpl) => { el.innerHTML = tpl.s; };
export const attr = (cond, name) => raw(cond ? name : '');

// Met à jour el sans tout reconstruire : les affiches déjà chargées, le champ en cours de
// saisie et la position des rangées restent en place (pas de clignotement).
function morph(el, tpl) {
  const next = document.createElement(el.tagName);
  next.innerHTML = tpl.s;
  morphChildren(el, next);
}
const keyFor = (n) => (n.nodeType === 1 ? n.dataset.key ?? n.id ?? '' : '');
function morphChildren(from, to) {
  const keyed = new Map();
  for (const n of from.children) if (keyFor(n)) keyed.set(keyFor(n), n);
  let cur = from.firstChild;
  for (const want of [...to.childNodes]) {
    const k = keyFor(want);
    let have = k ? keyed.get(k) : cur;
    if (!k && have && keyFor(have)) have = null;
    if (have && have.nodeType === want.nodeType && have.nodeName === want.nodeName) {
      if (have !== cur) from.insertBefore(have, cur); else cur = cur.nextSibling;
      morphNode(have, want);
    } else {
      from.insertBefore(want, cur);
    }
  }
  while (cur) { const n = cur.nextSibling; cur.remove(); cur = n; }
}
function morphNode(have, want) {
  if (have.nodeType !== 1) { if (have.data !== want.data) have.data = want.data; return; }
  have.onclick = null; // l’écran rebranche ses boutons après chaque dessin
  for (const { name, value } of [...want.attributes]) if (have.getAttribute(name) !== value) have.setAttribute(name, value);
  for (const { name } of [...have.attributes]) if (!want.hasAttribute(name) && !['data-ready', 'open'].includes(name)) have.removeAttribute(name);
  if (have.nodeName === 'INPUT') { if (have !== document.activeElement) have.value = want.getAttribute('value') ?? ''; return; }
  morphChildren(have, want);
}

// Affiche un écran, puis retrouve la position d'avant (retour en arrière).
let shownPage = null;
export function show(tpl) {
  const page = `${document.body.dataset.view}${location.hash}`;
  if (shownPage === page) morph(view, tpl); else render(view, tpl);
  shownPage = page;
  if (S.scroll != null && document.documentElement.scrollHeight >= Math.min(S.scroll + 200, S.scroll + innerHeight)) {
    window.scrollTo(0, S.scroll);
    S.scroll = null;
  }
}

// Icônes : jeu unique Lucide (https://lucide.dev, licence ISC), trait 2.
const ICONS = {
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  circleCheck: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  library: '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
  pie: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
};
export const icon = (name, size = 20) => raw(`<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`);

export function skeleton(kind = 'cards', n = 4) {
  const cls = { cards: 'skel skel-card', tiles: 'skel skel-tile', bare: 'skel skel-tile' }[kind];
  const items = Array.from({ length: n }, () => `<div class="${cls}"></div>`).join('');
  if (kind === 'bare') return raw(items); // directement dans une rangée défilante
  return raw(`<div class="${kind === 'tiles' ? 'grid' : 'list'}" aria-busy="true" aria-label="Chargement">${items}</div>`);
}

export function fmtDuration(min) {
  min = Math.round(min || 0);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  return [d && `${d} j`, h && `${h} h`, (m || !(d || h)) && `${m} min`].filter(Boolean).join(' ');
}
export const fmtRuntime = (m) => (m ? (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}` : `${m} min`) : '');
export const fmtDate = (s) => (s ? new Date(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const isFuture = (d) => d && new Date(d) > new Date();
// « S1 É5 »
export const epCode = (season, episode) => `S${season ?? '?'} É${episode ?? '?'}`;
// Décompte avant une sortie : « Aujourd'hui », « Demain », « Dans 12 jours ».
export function countdown(d) {
  if (!d) return '';
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const n = Math.round((day - today) / 86_400_000);
  if (n <= 0) return 'Aujourd’hui';
  if (n === 1) return 'Demain';
  return `Dans ${n} jours`;
}
export const releaseHtml = (d) => html`<span class="soon">${countdown(d)}</span>, ${fmtDate(d)}`;
export const keyOf = (type, source, id) => `${type}/${source}/${id}`;

// Image TMDB à la taille affichée (Yamtrack donne souvent l'original, plusieurs Mo).
export const sized = (src, size) => String(src ?? '').replace(/(image\.tmdb\.org\/t\/p\/)(w\d+|original)\/+/, `$1${size}/`);
export const poster = (src, cls = 'poster', size = 'w185') => (src
  ? html`<img class="${cls}" src="${sized(src, size)}" alt="" loading="lazy" decoding="async">`
  : html`<div class="poster-ph ${cls}"></div>`);
export const itemHref = (type, source, id, tab = '') => `#/item/${type}/${source}/${encodeURIComponent(id)}${tab ? `/${tab}` : ''}`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

// La bande : une saison découpée en épisodes, les vus sont pleins. Trait continu au-delà de 30.
export function strip(seen, total, cls = '') {
  if (!total) return '';
  const done = Math.min(seen, total);
  return html`<div class="strip ${cls} ${done >= total ? 'full' : ''}" role="img" aria-label="${done} sur ${total}"
    style="--n:${raw(String(total > 30 ? 1 : total))};--p:${raw((done / total * 100).toFixed(2))}%"></div>`;
}
