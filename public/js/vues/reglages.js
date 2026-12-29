// Réglages : apparence, types suivis, profil, abonnements, données, utilisateurs.
import { ALL_TYPES, S, isOn, setTypes, settings, applyTheme } from '../etat.js';
import { toast, ask } from '../interface.js';
import { setTitle, showLogin } from '../navigation.js';
import { $, $$, html, render, attr, show, fmtDate, plural } from '../outils.js';
import { saveQueue, pendingOps, clearOfflineData, syncQueue, call, get, dataChanged } from '../reseau.js';
import { upNextChanged, invalidate } from './a-voir.js';
import { loadUsers } from './stats.js';

// ---------- Réglages ----------
export function viewSettings() {
  setTitle('Réglages', { back: true });
  show(html`
    <section class="block"><h3>Apparence</h3>
      <div class="segmented">${[['dark', 'Sombre'], ['light', 'Clair'], ['auto', 'Automatique']].map(([v, l]) =>
        html`<a href="#" data-theme-choice="${v}" class="${settings.theme === v ? 'on' : ''}">${l}</a>`)}</div>
      <p class="hint">« Automatique » suit le réglage clair ou sombre de l'appareil.</p>
    </section>
    <section class="block"><h3>Types suivis</h3>
      <p class="hint">Les types décochés disparaissent de l'app (À voir, Ma liste, Explorer, Biblio, Stats).
        Rien n'est supprimé dans Yamtrack.</p>
      <div class="type-toggles">${ALL_TYPES.map(([t, l]) => html`<label class="toggle">
        <input type="checkbox" data-type="${t}" ${attr(isOn(t), 'checked')}><span>${l}</span></label>`)}</div>
    </section>
    <section class="block"><h3>Spoilers</h3>
      <label class="toggle"><input type="checkbox" id="s-spoil" ${attr(settings.noSpoil, 'checked')}><span>Masquer le titre et l’image des épisodes pas encore vus</span></label>
    </section>
    <section class="block"><h3>Temps de lecture (manga)</h3>
      <label class="field" for="s-read">Minutes par chapitre (0 = désactivé)</label>
      <input type="number" id="s-read" min="0" max="60" value="${settings.readMinutes}">
      <p class="hint">Affiché dans Stats comme une estimation.</p></section>
    <div id="account"></div>
    <section class="block"><h3>À propos</h3>
      <p class="hint">Sagatime est une interface libre pour Yamtrack. Images et fiches : TMDB, MyAnimeList, MangaDex et AniList ; plateformes : JustWatch.
        This product uses the TMDB API but is not endorsed or certified by TMDB.</p></section>
    <section class="block"><button class="btn" id="logout">Se déconnecter</button></section>`);
  drawAccount();
  $('#s-spoil').onchange = (e) => {
    settings.noSpoil = e.target.checked;
    settings.save();
    document.documentElement.classList.toggle('no-spoil', settings.noSpoil);
  };
  $('#s-read').onchange = (e) => { settings.readMinutes = Math.max(0, Number(e.target.value) || 0); settings.save(); };
  $$('[data-theme-choice]').forEach((a) => {
    a.onclick = (e) => {
      e.preventDefault();
      settings.theme = a.dataset.themeChoice;
      settings.save();
      applyTheme();
      $$('[data-theme-choice]').forEach((x) => x.classList.toggle('on', x === a));
    };
  });
  $$('[data-type]').forEach((cb) => {
    cb.onchange = async () => {
      const types = $$('[data-type]').filter((x) => x.checked).map((x) => x.dataset.type);
      if (!types.length) { cb.checked = true; toast('Au moins un type doit rester coché', { error: true }); return; }
      try {
        await call('PUT', '/app/settings', { types });
        setTypes(types);
        dataChanged();
        upNextChanged();
        toast('Réglage enregistré');
      } catch (err) { cb.checked = !cb.checked; toast(err.message, { error: true }); }
    };
  });
  $('#logout').onclick = async () => {
    await syncQueue();
    const left = pendingOps().length;
    if (left) {
      const ok = await ask('Modifications pas encore envoyées',
        `${left} modification${left > 1 ? 's' : ''} faite${left > 1 ? 's' : ''} hors ligne ${left > 1 ? 'seront perdues' : 'sera perdue'}.`,
        [{ label: 'Annuler', value: null, primary: true }, { label: 'Se déconnecter quand même', value: 'yes' }]);
      if (ok !== 'yes') return;
    }
    await call('POST', '/auth/logout');
    saveQueue({ user: null, ops: [] });
    S.user = null;
    Object.assign(S, { tracked: null, cards: null, users: null, me: null, statsUser: null });
    dataChanged();
    await clearOfflineData();
    showLogin();
  };
}

// Réglages : profil (pseudo, mot de passe), abonnements, et utilisateurs (selon le rôle).
const ROLE_LABEL = { admin: 'Administrateur', manager: 'Peut créer des comptes', user: 'Utilisateur' };
// ---------- Import Netflix : progression, aperçu à valider, résultat ----------
let nfTimer = null;
async function drawNetflix() {
  clearTimeout(nfTimer);
  const box = $('#netflix-box');
  if (!box) return;
  let j;
  try { j = await get('/app/import/netflix'); } catch { return; }
  if (!box.isConnected) return;
  if (j.state === 'none') { box.innerHTML = ''; return; }
  const close = html`<button class="btn small" type="button" data-nf-close>Fermer</button>`;

  if (j.state === 'analyse' || j.state === 'import') {
    render(box, html`<div class="nf-card"><b>${j.state === 'analyse' ? `Analyse de ${plural(j.lines, 'ligne')}` : 'Import en cours'}</b>
      <progress max="${j.total || 1}" value="${j.step}"></progress>
      <p class="hint">${j.step} / ${j.total} ${j.state === 'analyse' ? 'titres recherchés dans TMDB' : 'épisodes et films'}.
        ${j.state === 'import' ? 'L’import continue si la page est fermée.' : ''}</p></div>`);
    nfTimer = setTimeout(drawNetflix, 1500);
    return;
  }
  if (j.state === 'error') {
    render(box, html`<div class="nf-card"><b>Import interrompu</b><p class="hint">${j.error}</p>${close}</div>`);
  } else if (j.state === 'done') {
    const r = j.result ?? { done: 0, skipped: 0, failed: [] };
    invalidate();
    render(box, html`<div class="nf-card"><b>Import terminé</b>
      <p>${plural(r.done, 'ajout')} · ${plural(r.skipped, 'élément déjà vu', 'éléments déjà vus')}${r.failed.length ? ` · ${plural(r.failed.length, 'échec')}` : ''}</p>
      ${r.failed.length ? html`<details><summary>Échecs</summary><ul class="nf-lines">${r.failed.slice(0, 300).map((t) => html`<li>${t}</li>`)}</ul></details>` : ''}
      ${close}</div>`);
  } else if (j.state === 'preview') {
    const pv = j.preview;
    const same = (a, b) => String(a).toLowerCase().replace(/[^a-z0-9]/g, '') === String(b).toLowerCase().replace(/[^a-z0-9]/g, '');
    const unmatched = pv.shows.reduce((n, x) => n + x.unmatched.length, pv.unmatched.length);
    const row = (x, kind) => {
      const info = kind === 'show'
        ? `${plural(x.episodes.length, 'épisode')}${x.unmatched.length ? ` · ${x.unmatched.length} non reconnu${x.unmatched.length > 1 ? 's' : ''}` : ''}`
        : `Vu le ${fmtDate(x.date)}`;
      return html`<label class="nf-row">
        <input type="checkbox" data-nf="${kind}" value="${x.id}" data-n="${kind === 'show' ? x.episodes.length : 1}" ${attr(x.sure && (kind === 'movie' || x.episodes.length > 0), 'checked')} ${attr(kind === 'show' && !x.episodes.length, 'disabled')}>
        ${x.image ? html`<img src="${x.image}" alt="" loading="lazy">` : html`<span class="nf-img"></span>`}
        <span class="body"><b>${x.title}</b>${x.year ? ` (${x.year})` : ''}${x.sure ? '' : html`<span class="badge">À vérifier</span>`}
          <span class="hint">${info}${same(x.netflix, x.title) ? '' : ` · Netflix : ${x.netflix}`}</span></span></label>`;
    };
    render(box, html`<div class="nf-card">
      <b>Aperçu de l’import Netflix</b>
      <p class="hint">${plural(pv.shows.length, 'série')} et ${plural(pv.movies.length, 'film')} retrouvés dans TMDB.
        Les titres « À vérifier » (correspondance approchée) sont décochés. Un épisode déjà coché ne l’est pas une 2e fois.</p>
      ${pv.shows.length ? html`<div class="fp-label">Séries</div><div class="nf-list">${pv.shows.map((x) => row(x, 'show'))}</div>` : ''}
      ${pv.movies.length ? html`<div class="fp-label">Films</div><div class="nf-list">${pv.movies.map((x) => row(x, 'movie'))}</div>` : ''}
      ${unmatched ? html`<details><summary>${plural(unmatched, 'ligne non reconnue', 'lignes non reconnues')}</summary><ul class="nf-lines">
        ${[...pv.unmatched, ...pv.shows.flatMap((x) => x.unmatched)].slice(0, 400).map((t) => html`<li>${t}</li>`)}</ul></details>` : ''}
      <div class="nf-actions"><button class="btn primary small" type="button" data-nf-go></button>${close}</div></div>`);
    const go = $('[data-nf-go]', box);
    const sync = () => {
      const on = $$('input[data-nf]:checked', box);
      const eps = on.filter((i) => i.dataset.nf === 'show').reduce((n, i) => n + Number(i.dataset.n), 0);
      const films = on.filter((i) => i.dataset.nf === 'movie').length;
      go.textContent = `Importer ${plural(eps, 'épisode')} et ${plural(films, 'film')}`;
      go.disabled = !on.length;
    };
    $$('input[data-nf]', box).forEach((i) => { i.onchange = sync; });
    sync();
    go.onclick = async () => {
      go.disabled = true;
      const ids = (k) => $$(`input[data-nf="${k}"]:checked`, box).map((i) => i.value);
      try {
        await call('POST', '/app/import/netflix/apply', { shows: ids('show'), movies: ids('movie') });
        drawNetflix();
      } catch (err) { toast(err.message, { error: true }); go.disabled = false; }
    };
  }
  const c = $('[data-nf-close]', box);
  if (c) c.onclick = async () => { try { await call('DELETE', '/app/import/netflix'); } catch { /* déjà fermé */ } drawNetflix(); };
}

async function drawAccount() {
  const box = $('#account');
  if (!box) return;
  await loadUsers(true);
  const me = S.me;
  if (!me) return;
  let all = [];
  if (me.canCreate) { try { all = await get('/app/users'); } catch { /* pas le droit */ } }
  const social = S.users ?? [];
  const requests = social.filter((u) => u.followsMe === 'pending');
  const following = social.filter((u) => u.iFollow !== 'none');
  const followers = social.filter((u) => u.followsMe === 'accepted');
  const relLabel = (u) => (u.iFollow === 'accepted' ? 'Se désabonner' : u.iFollow === 'pending' ? 'Demande envoyée' : 'Suivre');
  render(box, html`
    <section class="block"><h3>Profil</h3>
      <form id="profile-form" class="stack">
        <label class="field" for="pf-display">Pseudo affiché aux autres</label>
        <input type="text" id="pf-display" value="${me.display}" maxlength="30" required>
        <p class="hint">Nom de connexion : <b>${me.name}</b> · ${ROLE_LABEL[me.role] ?? me.role}</p>
        <button class="btn primary small" type="submit">Enregistrer le pseudo</button>
      </form>
      ${me.owner ? html`<p class="hint">Mot de passe du propriétaire : variable APP_PASSWORD du serveur.</p>` : html`
        <form id="pw-form" class="stack">
          <label class="field" for="pw-cur">Mot de passe actuel</label>
          <input type="password" id="pw-cur" autocomplete="current-password" required>
          <label class="field" for="pw-new">Nouveau mot de passe (8 caractères minimum)</label>
          <input type="password" id="pw-new" autocomplete="new-password" minlength="8" required>
          <button class="btn small" type="submit">Changer le mot de passe</button>
        </form>`}
    </section>
    <section class="block"><h3>Abonnements</h3>
      <p class="hint">Les stats et le « Vu par » d’une personne ne sont visibles qu’après acceptation de l’abonnement.
        Pour suivre quelqu’un : Explorer, filtre « Utilisateurs », recherche par pseudo.</p>
      ${requests.length ? html`<div class="fp-label">Demandes reçues</div><div class="list">${requests.map((u) => html`<div class="seen-by-row">
        <span class="avatar">${u.display.slice(0, 1).toUpperCase()}</span><div class="body"><b>${u.display}</b><div class="hint">Demande d’abonnement</div></div>
        <div class="row-actions"><button class="btn small primary" data-accept="${u.id}">Accepter</button><button class="btn small" data-refuse="${u.id}">Refuser</button></div></div>`)}</div>` : ''}
      ${following.length ? html`<div class="fp-label">Abonnements</div><div class="list">${following.map((u) => html`<div class="seen-by-row">
        <span class="avatar">${u.display.slice(0, 1).toUpperCase()}</span><div class="body"><b>${u.display}</b><div class="hint">${u.iFollow === 'pending' ? 'Demande en attente' : 'Abonné'}</div></div>
        <div class="row-actions"><button class="btn small" data-follow="${u.id}" data-state="${u.iFollow}">${relLabel(u)}</button></div></div>`)}</div>` : ''}
      ${followers.length ? html`<div class="fp-label">Abonnés</div><div class="list">${followers.map((u) => html`<div class="seen-by-row">
        <span class="avatar">${u.display.slice(0, 1).toUpperCase()}</span><div class="body"><b>${u.display}</b></div>
        <div class="row-actions"><button class="btn small" data-refuse="${u.id}">Retirer</button></div></div>`)}</div>` : ''}
      ${!requests.length && !following.length && !followers.length ? html`<p class="hint">Aucun abonnement pour l’instant.</p>` : ''}
    </section>
    <section class="block"><h3>Données</h3>
      <p class="hint">Export : toute la collection (séries, films, animés, manga, statuts, notes, visionnages) en CSV,
        réimportable ici ou dans Yamtrack.</p>
      <a class="btn small" href="/app/export" download>Exporter ma collection (CSV)</a>
      <form id="import-form" class="stack">
        <label class="field" for="imp-src">Importer depuis</label>
        <select id="imp-src">
          <option value="yamtrack">Fichier CSV de Sagatime / Yamtrack (export)</option>
          <option value="netflix">Netflix : activité de visionnage (CSV)</option>
          <option value="anilist">AniList (pseudo d’un profil public)</option>
          <option value="mal">MyAnimeList (pseudo d’un profil public)</option>
          <option value="imdb">Fichier CSV IMDb (notes ou liste exportée)</option>
        </select>
        <input type="file" id="imp-file" accept=".csv,text/csv">
        <input type="text" id="imp-user" placeholder="Pseudo du profil" autocomplete="off" hidden>
        <label class="field" for="imp-mode">Si un titre existe déjà</label>
        <select id="imp-mode"><option value="new">Ne garder que les nouveaux titres</option><option value="overwrite">Remplacer par l’import</option></select>
        <button class="btn primary small" type="submit">Lancer l’import</button>
        <p class="hint" id="imp-hint">L’import tourne en arrière-plan dans Yamtrack : quelques minutes selon la taille.</p>
      </form>
      <div id="netflix-box"></div>
    </section>
    ${me.canCreate ? html`<section class="block"><h3>Utilisateurs</h3>
      <div class="list user-list">${all.map((u) => html`<div class="seen-by-row"><span class="avatar">${u.display.slice(0, 1).toUpperCase()}</span>
        <div class="body"><b>${u.display}</b><div class="hint">${u.name} · ${u.owner ? 'Propriétaire' : ROLE_LABEL[u.role]}</div></div>
        ${me.role === 'admin' && !u.owner && !u.me ? html`<div class="row-actions">
          <select data-role="${u.id}" aria-label="Rôle de ${u.display}">${Object.entries(ROLE_LABEL).map(([v, l]) => html`<option value="${v}" ${attr(u.role === v, 'selected')}>${l}</option>`)}</select>
          <button class="btn small" data-reset="${u.id}" data-name="${u.display}">Mot de passe</button>
          <button class="btn small danger" data-del="${u.id}" data-name="${u.display}">Retirer</button></div>` : ''}</div>`)}</div>
      <form id="add-user" class="stack">
        <label class="field" for="nu-name">Nouvel utilisateur : nom de connexion</label>
        <input type="text" id="nu-name" autocomplete="off" autocapitalize="none" pattern="[A-Za-z0-9_.\-]{2,30}" required placeholder="ex. alice">
        <label class="field" for="nu-pw">Mot de passe (8 caractères minimum)</label>
        <input type="password" id="nu-pw" autocomplete="new-password" minlength="8" required>
        ${me.role === 'admin' ? html`<label class="field" for="nu-role">Rôle</label>
          <select id="nu-role"><option value="user">Utilisateur</option><option value="manager">Peut créer des comptes</option></select>` : ''}
        <button class="btn primary small" type="submit">Créer l’utilisateur</button>
      </form></section>` : ''}`);

  const act = async (fn, msg) => {
    try { await fn(); if (msg) toast(msg); drawAccount(); } catch (err) { toast(err.message, { error: true }); }
  };
  $('#profile-form').addEventListener('submit', (e) => {
    e.preventDefault();
    act(() => call('PUT', '/app/me/profile', { display: $('#pf-display').value.trim() }), 'Pseudo enregistré');
  });
  $('#pw-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await call('POST', '/app/me/password', { current: $('#pw-cur').value, password: $('#pw-new').value });
      toast('Mot de passe changé');
      e.target.reset();
    } catch (err) { toast(err.message, { error: true }); }
  });
  $$('[data-follow]', box).forEach((b) => {
    b.onclick = () => act(() => call(b.dataset.state === 'none' ? 'POST' : 'DELETE', `/app/follow/${b.dataset.follow}`),
      b.dataset.state === 'none' ? 'Demande envoyée' : 'Abonnement retiré');
  });
  $$('[data-accept]', box).forEach((b) => { b.onclick = () => act(() => call('POST', `/app/followers/${b.dataset.accept}/accept`), 'Abonnement accepté'); });
  $$('[data-refuse]', box).forEach((b) => { b.onclick = () => act(() => call('DELETE', `/app/followers/${b.dataset.refuse}`), 'Abonné retiré'); });
  $$('[data-role]', box).forEach((s) => {
    s.onchange = () => act(() => call('POST', `/app/users/${s.dataset.role}/role`, { role: s.value }), 'Rôle modifié');
  });
  // Import : fichier (CSV Yamtrack, IMDb) ou pseudo d'un profil public (AniList, MyAnimeList).
  const src = $('#imp-src');
  const syncImport = () => {
    const byUser = ['anilist', 'mal'].includes(src.value);
    const netflix = src.value === 'netflix';
    $('#imp-file').hidden = byUser;
    $('#imp-user').hidden = !byUser;
    $('#imp-mode').hidden = netflix;
    $('label[for=imp-mode]').hidden = netflix;
    $('#imp-hint').textContent = netflix
      ? 'Sur netflix.com : Compte › Profil › Activité de visionnage › Télécharger tout. Chaque titre est recherché dans TMDB ; rien n’est coché avant validation de l’aperçu.'
      : 'L’import tourne en arrière-plan dans Yamtrack : quelques minutes selon la taille.';
  };
  src.onchange = syncImport;
  syncImport();
  $('#import-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', e.target);
    const mode = $('#imp-mode').value;
    btn.disabled = true;
    try {
      if (['anilist', 'mal'].includes(src.value)) {
        const user = $('#imp-user').value.trim();
        if (!user) throw new Error('Pseudo du profil manquant');
        await call('POST', '/app/import/account', { source: src.value, user, mode });
      } else if (src.value === 'netflix') {
        const file = $('#imp-file').files?.[0];
        if (!file) throw new Error('Choisir le fichier NetflixViewingHistory.csv');
        const res = await fetch('/app/import/netflix', {
          method: 'POST', credentials: 'same-origin', body: file,
          headers: { 'X-Requested-With': 'ytui', 'Content-Type': 'text/csv' },
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || `Erreur ${res.status}`);
        e.target.reset();
        src.value = 'netflix';
        syncImport();
        btn.disabled = false;
        drawNetflix();
        return;
      } else {
        const file = $('#imp-file').files?.[0];
        if (!file) throw new Error('Choisir un fichier CSV');
        const res = await fetch(`/app/import/${src.value}?mode=${mode}`, {
          method: 'POST', credentials: 'same-origin', body: file,
          headers: { 'X-Requested-With': 'ytui', 'Content-Type': 'text/csv' },
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || `Erreur ${res.status}`);
      }
      invalidate();
      toast('Import lancé : la collection se mettra à jour dans quelques minutes');
      e.target.reset();
      syncImport();
    } catch (err) { toast(err.message, { error: true }); }
    btn.disabled = false;
  });

  drawNetflix();

  $('#add-user')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', e.target);
    btn.disabled = true;
    try {
      const u = await call('POST', '/app/users', { name: $('#nu-name').value.trim(), password: $('#nu-pw').value, role: $('#nu-role')?.value ?? 'user' });
      toast(`Utilisateur « ${u.name} » créé`);
      drawAccount();
    } catch (err) {
      toast(err.message, { error: true });
      btn.disabled = false;
    }
  });
  $$('[data-reset]', box).forEach((b) => {
    b.onclick = async () => {
      const pw = window.prompt(`Nouveau mot de passe pour ${b.dataset.name} (8 caractères minimum)`);
      if (pw) act(() => call('POST', `/app/users/${b.dataset.reset}/password`, { password: pw }), 'Mot de passe changé');
    };
  });
  $$('[data-del]', box).forEach((b) => {
    b.onclick = async () => {
      const ok = await ask(`Retirer ${b.dataset.name} ?`, 'Son accès à l’app est supprimé. Son compte et son suivi restent dans Yamtrack.',
        [{ label: 'Retirer', value: true, primary: true }, { label: 'Annuler', value: false }]);
      if (ok) act(() => call('DELETE', `/app/users/${b.dataset.del}`), 'Utilisateur retiré');
    };
  });
}
