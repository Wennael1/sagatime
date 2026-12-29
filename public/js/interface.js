// Éléments communs : message, question, récompense, ajout à la liste, affiches, rangées.
import { STATUS, S } from './etat.js';
import { $, $$, view, esc, raw, html, render, icon, keyOf, poster, itemHref } from './outils.js';
import { lastQueuedAt, call } from './reseau.js';
import { invalidate } from './vues/a-voir.js';

// Coche qui rebondit une fois (désactivé si le système réduit les animations, voir CSS).
export function popCheck(el) {
  if (!el) return;
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
  el.addEventListener('animationend', () => el.classList.remove('pop'), { once: true });
}

// Récompense : message + confettis (saison ou série terminée). Rien si animations réduites.
export function celebrate(title, subtitle = '') {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const box = document.createElement('div');
  box.className = 'reward';
  box.setAttribute('role', 'status');
  box.innerHTML = html`${icon('trophy', 32)}<b>${title}</b>${subtitle ? html`<span>${subtitle}</span>` : ''}`.s;
  document.body.append(box);
  setTimeout(() => box.remove(), 2200);
  if (reduce) return;
  const css = getComputedStyle(document.documentElement);
  const colors = ['--primary', '--accent', '--done'].map((v) => css.getPropertyValue(v).trim());
  const cv = document.createElement('canvas');
  cv.className = 'confetti';
  const dpr = window.devicePixelRatio || 1;
  cv.width = innerWidth * dpr;
  cv.height = innerHeight * dpr;
  document.body.append(cv);
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const bits = Array.from({ length: 110 }, () => ({
    x: innerWidth / 2, y: innerHeight * 0.3, r: 3 + Math.random() * 4,
    vx: (Math.random() - 0.5) * 12, vy: -6 - Math.random() * 8, a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4,
    c: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  const frame = (t) => {
    const dt = t - start;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.globalAlpha = Math.max(0, 1 - dt / 1800);
    for (const b of bits) {
      b.vy += 0.35; b.x += b.vx; b.y += b.vy; b.a += b.va;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.a); ctx.fillStyle = b.c;
      ctx.fillRect(-b.r, -b.r / 2, b.r * 2, b.r); ctx.restore();
    }
    if (dt < 1800) requestAnimationFrame(frame); else cv.remove();
  };
  requestAnimationFrame(frame);
}

// ---------- Notification (avec annulation) ----------
let toastTimer = null;
export function toast(msg, { action, onAction, error = false, ms } = {}) {
  // Modification faite hors ligne à l'instant : le message le dit.
  if (!error && Date.now() - lastQueuedAt < 1500) msg = 'Enregistré hors ligne, envoyé au retour du réseau';
  const el = $('#toast');
  clearTimeout(toastTimer);
  el.className = `toast${error ? ' err' : ''}`;
  render(el, html`<span class="toast-ico">${icon(error ? 'alert' : 'check', 16)}</span><span class="msg">${msg}</span>
    ${action ? html`<button type="button">${action}</button>` : ''}`);
  el.hidden = false;
  el.classList.remove('show');
  requestAnimationFrame(() => el.classList.add('show'));
  const hide = () => { el.classList.remove('show'); setTimeout(() => { el.hidden = true; }, 200); };
  const btn = $('button', el);
  if (btn) btn.onclick = () => { clearTimeout(toastTimer); hide(); onAction?.(); };
  toastTimer = setTimeout(hide, ms ?? (action ? 6000 : error ? 5000 : 2200));
}

// ---------- Question (feuille en bas d'écran) ----------
export function ask(title, text, choices) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    render(wrap, html`<div class="sheet" role="dialog" aria-modal="true">
      <h3>${title}</h3>${text ? html`<p>${text}</p>` : ''}
      <div class="sheet-btns">${choices.map((c, i) => html`<button type="button" class="btn ${c.primary ? 'primary' : ''}" data-i="${i}">${c.label}</button>`)}</div>
    </div>`);
    const close = (v) => { wrap.remove(); resolve(v); };
    wrap.onclick = (e) => {
      if (e.target === wrap) return close(null);
      const b = e.target.closest('[data-i]');
      if (b) close(choices[Number(b.dataset.i)].value);
    };
    document.body.append(wrap);
    $('.btn.primary', wrap)?.focus();
  });
}

// ---------- Bouton « + » / ✓ (ajout à Ma liste) ----------
export function addBtn(type, source, id, cls = '') {
  const k = keyOf(type, source, id);
  const inList = S.tracked && k in S.tracked;
  return html`<button type="button" class="add-btn ${cls} ${inList ? 'added' : ''}" data-add="${k}"
    aria-label="${inList ? 'Déjà dans ma liste' : 'Ajouter à ma liste'}">${icon(inList ? 'check' : 'plus', 18)}</button>`;
}
const setAddBtns = (key, added) => $$(`[data-add="${CSS.escape(key)}"]`).forEach((b) => {
  b.classList.toggle('added', added);
  render(b, icon(added ? 'check' : 'plus', 18));
});

export async function addToList(key, status = 0) {
  const [type, source, ...rest] = key.split('/');
  const id = rest.join('/');
  if (S.tracked && key in S.tracked && status === 0) return;
  const before = S.tracked?.[key];
  S.tracked = { ...(S.tracked ?? {}), [key]: status };
  setAddBtns(key, true);
  try {
    await call('POST', '/app/add', { type, source, id, status });
    invalidate(key);
    toast(status === 0 ? 'Ajouté à ma liste' : 'Statut enregistré');
    return true;
  } catch (err) {
    if (before === undefined) delete S.tracked[key]; else S.tracked[key] = before;
    setAddBtns(key, false);
    toast(`Échec : ${err.message}`, { error: true });
    return false;
  }
}

// Retire un titre : direct s'il est seulement dans « Ma liste », sinon après confirmation
// (Yamtrack supprime alors aussi la progression et l'historique).
export async function removeFromList(key, title = '') {
  const [type, source, ...rest] = key.split('/');
  const id = rest.join('/');
  const status = S.tracked?.[key];
  if (status === undefined) return false;
  if (status !== 0) {
    const ok = await ask(`Retirer${title ? ` « ${title} »` : ''} du suivi ?`,
      'La progression et l’historique de visionnage de ce titre seront supprimés.',
      [{ label: 'Retirer', value: true, primary: true }, { label: 'Annuler', value: false }]);
    if (!ok) return false;
  }
  const { [key]: _, ...rest2 } = S.tracked;
  S.tracked = rest2;
  setAddBtns(key, false);
  try {
    await call('POST', '/app/remove', { type, source, id });
    invalidate(key);
    toast('Retiré de ma liste', status === 0 ? {
      action: 'Annuler',
      onAction: () => addToList(key, 0),
    } : {});
    return true;
  } catch (err) {
    S.tracked = { ...S.tracked, [key]: status };
    setAddBtns(key, true);
    toast(`Échec : ${err.message}`, { error: true });
    return false;
  }
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-replace]');
  if (!a || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  location.replace(a.getAttribute('href'));
});

// Délégation globale des clics « + » / ✓.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-add]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  if (b.classList.contains('added')) {
    const title = b.closest('.tile, .result')?.querySelector('.t')?.textContent?.trim();
    removeFromList(b.dataset.add, title);
  } else addToList(b.dataset.add, 0);
});

// ---------- Tuiles et carrousels ----------
const STATUS_CLASS = { 0: 'st-list', 1: 'st-progress', 2: 'st-paused', 3: 'st-done', 4: 'st-dropped' };
// Séries « Terminé » : finies pour de bon ou à jour (suite prévue), d'après TMDB.
const tvState = {}; // "tmdb/123" → { ended, nextAir }
function doneLabel(it) {
  const s = tvState[`${it.source}/${it.id}`];
  if (it.type !== 'tv' || !s) return null;
  return s.ended ? { cls: 'st-done', label: 'Finie' } : { cls: 'st-uptodate', label: 'À jour' };
}
export async function enrichTvTiles(root = view) {
  const tiles = $$('.tile[data-tv3]', root);
  const missing = [...new Set(tiles.map((t) => t.dataset.tv3).filter((k) => !(k in tvState)))];
  if (missing.length) {
    try { Object.assign(tvState, await call('POST', '/app/tv-status', { keys: missing })); } catch { return; }
  }
  for (const t of tiles) {
    const s = tvState[t.dataset.tv3];
    if (!s) continue;
    t.classList.toggle('st-done', s.ended);
    t.classList.toggle('st-uptodate', !s.ended);
    const lab = $('.st-label', t);
    if (lab) lab.textContent = s.ended ? 'Finie' : 'À jour';
  }
}
export function tile(it, { sub, noAdd = false, noStatus = false } = {}) {
  const st = S.tracked?.[keyOf(it.type, it.source, it.id)];
  const dl = st === 3 ? doneLabel(it) : null;
  const cls = dl ? dl.cls : st !== undefined ? STATUS_CLASS[st] ?? '' : '';
  const href = itemHref(it.type, it.source, it.id);
  return html`<div class="tile ${cls}" data-key="${keyOf(it.type, it.source, it.id)}" ${raw(it.type === 'tv' && st === 3 ? `data-tv3="${esc(`${it.source}/${it.id}`)}"` : '')}>
    <a href="${href}" class="tile-poster" tabindex="-1" aria-hidden="true">${poster(it.image, 'tile-img', 'w342')}
      ${st !== undefined && st !== 0 && !noStatus ? html`<span class="st-label">${dl?.label ?? STATUS.find((x) => x.v === st)?.label ?? ''}</span>` : ''}</a>
    ${noAdd ? '' : addBtn(it.type, it.source, it.id, 'on-tile')}
    <a class="t" href="${href}">${it.title}</a>
    ${sub ? html`<div class="tile-sub">${sub}</div>` : ''}
  </div>`;
}

// Rangée défilante (même présentation partout : flèches sur les côtés, glisser, molette).
export const shelfHtml = (title, inner) => html`<section class="shelf"><h2 class="shelf-title">${title}</h2>
  <div class="shelf-body">
    <button type="button" class="nav-btn left" data-dir="-1" aria-label="Précédent">${icon('back', 22)}</button>
    <div class="carousel">${inner}</div>
    <button type="button" class="nav-btn right" data-dir="1" aria-label="Suivant">${icon('next', 22)}</button>
  </div></section>`;

export function carousel(title, items, opts = {}) {
  if (!items?.length) return '';
  return shelfHtml(title, html`${items.map((it) => tile(it, { sub: opts.sub?.(it) }))}`);
}

// Glisser à la souris : une seule écoute pour toutes les rangées.
let drag = null;
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  if (Math.abs(dx) > 5) { drag.moved = true; drag.track.classList.add('dragging'); }
  if (drag.moved) drag.track.scrollLeft = drag.left - dx;
});
window.addEventListener('pointerup', () => {
  if (!drag) return;
  const { track, moved } = drag;
  drag = null;
  track.classList.remove('dragging');
  if (moved) track.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); }, { capture: true, once: true });
});

// Branche flèches, glisser à la souris et molette sur une rangée. onEnd : fin de rangée atteinte.
export function wireCarousel(body, onEnd = null) {
  if (!body) return;
  if (body.dataset.ready) { body.updateNav?.(); return; }
  body.dataset.ready = '1';
  const track = $('.carousel', body);
  const [prev, next] = $$('.nav-btn', body);
  const nearEnd = () => track.scrollLeft + track.clientWidth > track.scrollWidth - track.clientWidth * 0.8;
  const update = () => {
    if (prev) prev.disabled = track.scrollLeft <= 4;
    if (next) next.disabled = !(onEnd?.more?.()) && track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
  };
  body.updateNav = update;
  track.addEventListener('scroll', () => { if (onEnd && nearEnd()) onEnd(); update(); }, { passive: true });
  [prev, next].forEach((b) => {
    if (!b) return;
    b.onclick = () => {
      track.scrollBy({ left: Number(b.dataset.dir) * track.clientWidth * 0.85, behavior: 'smooth' });
      if (Number(b.dataset.dir) > 0 && onEnd && nearEnd()) onEnd();
    };
  });
  track.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button === 0) drag = { track, x: e.clientX, left: track.scrollLeft, moved: false };
  });
  track.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || track.scrollWidth <= track.clientWidth) return;
    const atStart = track.scrollLeft <= 0 && e.deltaY < 0;
    const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1 && e.deltaY > 0 && !(onEnd?.more?.());
    if (atStart || atEnd) return;
    e.preventDefault();
    track.scrollLeft += e.deltaY;
  }, { passive: false });
  requestAnimationFrame(update);
}
export const initCarousels = (root = view) => $$('.shelf-body', root).forEach((b) => wireCarousel(b));
