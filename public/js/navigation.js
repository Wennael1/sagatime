// Onglets, titre, changement d'écran et connexion.
import { S } from './etat.js';
import { toast } from './interface.js';
import { $, $$, html, render, show, icon, skeleton } from './outils.js';
import { loadQueue, saveQueue, clearOfflineData, syncQueue, call, dataChanged } from './reseau.js';
import { loadBoot, viewUpNext, viewUpcoming } from './vues/a-voir.js';
import { viewList, viewLibrary } from './vues/bibliotheque.js';
import { exploreState, viewExplore, viewDiscover } from './vues/explorer.js';
import { viewItem } from './vues/fiche.js';
import { viewSettings } from './vues/reglages.js';
import { viewStats } from './vues/stats.js';

const TABS = [
  ['up-next', 'circleCheck', 'À voir'], ['list', 'bookmark', 'Ma liste'], ['explore', 'compass', 'Explorer'],
  ['library', 'library', 'Biblio'], ['stats', 'pie', 'Stats'],
];

function renderTabs(current) {
  const nav = $('#tabs');
  if (nav.hidden || !nav.children.length) {
    nav.hidden = false;
    render(nav, html`${TABS.map(([id, ic, label]) => html`<a href="#/${id}" data-tab="${id}"><span class="tab-ico">${icon(ic, 24)}</span>${label}</a>`)}`);
  }
  for (const a of $$('a', nav)) {
    if (a.dataset.tab === current) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

export function setTitle(t, { refresh, back } = {}) {
  $('#title').textContent = t;
  document.title = t === 'Sagatime' ? t : `${t} · Sagatime`;
  const r = $('#refresh');
  r.hidden = !refresh;
  r.onclick = refresh ?? null;
  $('#back').hidden = !back;
}

// Position de chaque page de l'historique, retrouvée au retour en arrière.
const positions = new Map();
let pageKey = null;
let pageCount = 0;
function markPage() {
  if (pageKey) positions.set(pageKey, window.scrollY);
  pageKey = history.state?.page ?? null;
  if (pageKey) { S.scroll = positions.get(pageKey) ?? 0; return; }
  pageKey = `${Date.now()}-${++pageCount}`;
  history.replaceState({ page: pageKey }, '');
  S.scroll = null;
  window.scrollTo(0, 0);
}

export async function route() {
  const token = ++S.token;
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const name = parts[0] || 'up-next';
  if (hashNow !== location.hash) { hashNow = location.hash; markPage(); } else S.scroll = window.scrollY;
  // Quitter Explorer pour un autre onglet efface la recherche en cours.
  if (S.lastTab === 'explore' && !['explore', 'item', 'discover'].includes(name)) {
    exploreState.q = '';
    exploreState.results = null;
  }
  if (!['item', 'discover', 'settings'].includes(name)) S.lastTab = name;
  renderTabs(name === 'item' || name === 'settings' ? (S.lastTab === 'upcoming' ? 'up-next' : S.lastTab)
    : name === 'upcoming' ? 'up-next' : name === 'discover' ? 'explore' : name);
  document.body.classList.remove('has-cta');
  document.body.dataset.view = name;
  try {
    // Première ouverture sur cet appareil : rien à montrer avant la réponse du serveur.
    if (!S.tracked) {
      show(skeleton('cards', 5));
      await loadBoot();
      if (token !== S.token) return;
    }
    if (name === 'up-next') await viewUpNext(token);
    else if (name === 'upcoming') await viewUpcoming(token);
    else if (name === 'list') await viewList(token);
    else if (name === 'explore') await viewExplore(token);
    else if (name === 'discover') await viewDiscover(parts[1], parts[2], parts[3] ?? '', token);
    else if (name === 'library') await viewLibrary(parts[1] || 'tv', token);
    else if (name === 'item') await viewItem(parts[1], parts[2], parts[3], parts[4] || 'about', token);
    else if (name === 'stats') await viewStats(token);
    else if (name === 'settings') viewSettings();
    else location.hash = '#/up-next';
  } catch (err) {
    if (err.status !== 401 && token === S.token) {
      show(html`<div class="error"><p>${err.message}</p><button class="btn" type="button" id="retry">Réessayer</button></div>`);
      $('#retry').onclick = () => { S.bootAt = 0; route(); };
    }
  }
}
let hashNow = null;

export function showLogin() {
  S.token++;
  $('#tabs').hidden = true;
  document.body.dataset.view = 'login';
  setTitle('Sagatime');
  show(html`
    <form class="login" id="login">
      <img class="logo" src="/icon.svg" alt="" width="88" height="88">
      <h2>Sagatime</h2>
      <label class="field" for="lg-name">Nom</label>
      <input type="text" id="lg-name" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" required>
      <label class="field" for="lg-pw">Mot de passe</label>
      <input type="password" id="lg-pw" name="password" autocomplete="current-password" required>
      <p class="error" id="login-err" role="alert" hidden></p>
      <button class="btn primary" type="submit">Se connecter</button>
    </form>`);
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('.btn', e.target);
    btn.disabled = true;
    try {
      const name = e.target.username.value.trim();
      await call('POST', '/auth/login', { username: name, password: e.target.password.value });
      const user = name.toLowerCase() || null;
      // File hors ligne d'un autre compte : abandonnée (elle ne peut pas lui être envoyée).
      const q = loadQueue();
      if (q.ops.length && q.user && q.user !== user) {
        saveQueue({ user: null, ops: [] });
        toast(`${q.ops.length} modification(s) hors ligne de ${q.user} abandonnée(s)`, { error: true });
      }
      // Rien de l'ancien compte ne doit rester en mémoire.
      await clearOfflineData();
      Object.assign(S, { user, tracked: null, cards: null, users: null, me: null, statsUser: null, bootAt: 0 });
      dataChanged();
      hashNow = null;
      route();
      syncQueue();
    } catch (ex) {
      const err = $('#login-err');
      err.textContent = ex.message;
      err.hidden = false;
      btn.disabled = false;
    }
  };
}
