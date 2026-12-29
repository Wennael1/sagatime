// Statistiques et abonnements entre utilisateurs.
import { S, isOn, settings } from '../etat.js';
import { shelfHtml, initCarousels } from '../interface.js';
import { setTitle } from '../navigation.js';
import { $$, view, raw, html, show, skeleton, fmtDuration, poster, itemHref } from '../outils.js';
import { get, live } from '../reseau.js';

// ---------- Utilisateurs ----------
// usersList : les autres utilisateurs et nos abonnements (iFollow / followsMe).
export async function loadUsers(force = false) {
  if (S.users && !force) return S.users;
  try {
    [S.users, S.me] = await Promise.all([get('/app/social'), get('/app/me')]);
  } catch { S.users = []; }
  return S.users;
}
export const visibleUsers = () => (S.users ?? []).filter((u) => u.iFollow === 'accepted');

// ---------- Statistiques ----------
let statsPoll = null;
const fmtCount = (n) => (n >= 10_000 ? `${(n / 1000).toFixed(1).replace('.', ',')} k` : n.toLocaleString('fr-FR'));

function timeBlocks(min) {
  min = Math.round(min || 0);
  const months = Math.floor(min / 43_200);
  const days = Math.floor((min % 43_200) / 1440);
  const hours = Math.floor((min % 1440) / 60);
  const parts = months ? [[months, 'mois'], [days, 'jours'], [hours, 'heures']]
    : [[days, 'jours'], [hours, 'heures'], [min % 60, 'minutes']];
  return html`<div class="time-blocks">${parts.map(([v, l]) => html`<div><b>${String(v).padStart(2, '0')}</b><span>${l}</span></div>`)}</div>`;
}

// Onglet Stats : les miennes, ou celles d'un utilisateur qui a accepté mon abonnement.

function rankingHtml(rows) {
  if (!rows || rows.length < 2) return '';
  return html`<section class="stat-card ranking"><div class="stat-label">Classement · temps devant l’écran</div>
    ${rows.map((r, i) => html`<div class="rank-row ${r.me ? 'me' : ''}"><span class="rank">${i + 1}</span><span class="avatar">${r.user.slice(0, 1).toUpperCase()}</span>
      <b>${r.user}</b><span class="hint">${r.minutes == null ? 'calcul en cours' : `${fmtDuration(r.minutes)} · ${r.episodes} ép. · ${r.movies} films`}</span></div>`)}</section>`;
}

export async function viewStats(token, refresh = false) {
  setTitle('Statistiques', { refresh: () => viewStats(S.token, true) });
  clearTimeout(statsPoll);
  if (!view.querySelector('.stat-hero')) show(skeleton('cards', 4));
  await loadUsers();
  if (token !== S.token) return;
  const vis = visibleUsers();
  const multi = vis.length > 0;
  const who = S.statsUser && vis.some((u) => u.id === S.statsUser) ? S.statsUser : null;
  const q = new URLSearchParams();
  if (who) q.set('user', who);
  if (refresh) q.set('refresh', '1');
  const path = `/app/stats${q.toString() ? `?${q}` : ''}`;
  const ranking = multi ? await get('/app/ranking').catch(() => null) : null;
  if (token !== S.token) return;
  const draw = (r) => { if (token === S.token) drawStats(r, { who, vis, ranking, token }); };
  if (refresh) draw(await get(path)); else await live(path, draw);
}

function drawStats({ running, stats }, { who, vis, ranking, token }) {
  clearTimeout(statsPoll);
  const multi = vis.length > 0;
  const head = multi ? html`<div class="chips"><button class="chip ${who ? '' : 'on'}" data-stats-user="">Moi</button>
    ${vis.map((u) => html`<button class="chip ${who === u.id ? 'on' : ''}" data-stats-user="${u.id}">${u.display}</button>`)}</div>` : '';
  const bindHead = () => $$('[data-stats-user]').forEach((b) => {
    b.onclick = () => { S.statsUser = b.dataset.statsUser || null; viewStats(S.token); };
  });
  if (running) statsPoll = setTimeout(() => { if (token === S.token) viewStats(token); }, 4000);
  if (!stats) {
    show(html`${head}<p class="hint center">Calcul des durées en cours (la première fois, chaque durée est demandée à Yamtrack).</p>${skeleton('cards', 3)}`);
    bindHead();
    return;
  }
  const s = stats;
  const months = s.byMonth.slice(-12);
  const maxMonth = Math.max(1, ...months.map((m) => m.minutes));
  const readEst = settings.readMinutes > 0 ? s.manga.chapters * settings.readMinutes : 0;
  const shownTotal = ['tv', 'movie', 'anime'].filter(isOn).reduce((sum, k) => sum + (s.byType[k] ?? 0), 0);
  const total = Math.max(1, shownTotal);
  const share = [['tv', 'Séries', s.byType.tv], ['movie', 'Films', s.byType.movie], ['anime', 'Animés', s.byType.anime]]
    .filter(([k, , v]) => v > 0 && isOn(k));
  const pct = (v) => String(Math.max(1, Math.round((v / total) * 100)));

  show(html`
    ${head}
    ${running ? html`<p class="hint">Mise à jour en cours…</p>` : ''}
    ${who ? '' : rankingHtml(ranking)}
    <div class="stat-hero">
      <div class="stat-card big">
        <div class="stat-label">Temps devant l’écran</div>
        ${timeBlocks(shownTotal)}
        ${share.length ? html`<div class="share">${share.map(([k, , v]) => html`<span class="seg seg-${k}" style="width:${raw(pct(v))}%"></span>`)}</div>
          <div class="legend">${share.map(([k, l, v]) => html`<span><i class="dot seg-${k}"></i>${l} · ${fmtDuration(v)}</span>`)}</div>` : ''}
      </div>
      <div class="stat-grid">
        ${isOn('tv') || isOn('anime') ? html`<div class="stat-card"><div class="stat-label">Épisodes vus</div><div class="stat-num">${fmtCount((isOn('tv') ? s.counts.episodes : 0) + (isOn('anime') ? s.counts.animeEpisodes : 0))}</div></div>` : ''}
        ${isOn('movie') ? html`<div class="stat-card"><div class="stat-label">Films vus</div><div class="stat-num">${fmtCount(s.counts.movies)}</div></div>` : ''}
        ${isOn('manga') ? html`<div class="stat-card"><div class="stat-label">Chapitres lus</div><div class="stat-num">${fmtCount(s.manga.chapters)}</div>
          ${readEst ? html`<div class="stat-sub">≈ ${fmtDuration(readEst)} (estimation)</div>` : ''}</div>` : ''}
        ${isOn('tv') ? html`<div class="stat-card"><div class="stat-label">Séries suivies</div><div class="stat-num">${fmtCount(s.byShow.length)}</div></div>` : ''}
      </div>
    </div>

    ${isOn('tv') && s.byShow.length ? shelfHtml('Séries', html`${s.byShow.slice(0, 30).map((r) => html`
      <a class="tile" href="${itemHref('tv', r.source, r.id)}">${poster(r.image, 'tile-img')}
        <div class="t">${r.title}</div><div class="tile-sub">${fmtDuration(r.minutes)} · ${r.episodes} ép.</div></a>`)}`) : ''}
    ${isOn('movie') && s.movies?.length ? shelfHtml('Films vus', html`${s.movies.map((r) => html`
      <a class="tile" href="${itemHref('movie', r.source, r.id)}">${poster(r.image, 'tile-img')}<div class="t">${r.title}</div></a>`)}`) : ''}
    ${isOn('anime') && s.animes?.length ? shelfHtml('Animés', html`${s.animes.map((r) => html`
      <a class="tile" href="${itemHref('anime', r.source, r.id)}">${poster(r.image, 'tile-img')}
        <div class="t">${r.title}</div><div class="tile-sub">${r.progress} ép.</div></a>`)}`) : ''}
    ${isOn('manga') && s.mangas?.length ? shelfHtml('Manga lus', html`${s.mangas.map((r) => html`
      <a class="tile" href="${itemHref('manga', r.source, r.id)}">${poster(r.image, 'tile-img')}
        <div class="t">${r.title}</div><div class="tile-sub">${r.progress} ch.</div></a>`)}`) : ''}

    ${months.length ? html`<h2 class="shelf-title">12 derniers mois</h2><div class="month-chart">${months.map((m) => html`
      <div class="mcol" title="${fmtDuration(m.minutes)}"><span class="mval">${Math.round(m.minutes / 60)} h</span>
        <span class="mbar"><span style="height:${raw(String(Math.max(2, Math.round((m.minutes / maxMonth) * 100))))}%"></span></span>
        <span class="mlab">${new Date(`${m.month}-01`).toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</span></div>`)}</div>` : ''}

    <p class="hint">Calculé le ${new Date(s.computedAt).toLocaleString('fr-FR')}${s.missingRuntime ? ` · ${s.missingRuntime} éléments sans durée connue (non comptés)` : ''}.
      Temps calculé avec les durées TMDB et MAL des épisodes et films vus.</p>`);
  bindHead();
  initCarousels();
}
