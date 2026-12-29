// Fiche d'un titre.
import { TYPE_LABEL, STATUS, S } from '../etat.js';
import { toast, addToList, removeFromList, carousel, initCarousels } from '../interface.js';
import { setTitle, route } from '../navigation.js';
import {
  $, $$, html, render, attr, show, icon, skeleton, fmtRuntime, fmtDate, epCode, countdown,
  keyOf, sized, poster, itemHref,
} from '../outils.js';
import { call, get, dataChanged, live } from '../reseau.js';
import { upNextChanged, invalidate } from './a-voir.js';
import { drawEpisodes, drawAnimeEpisodes } from './episodes.js';
import { loadUsers, visibleUsers } from './stats.js';

function providersHtml(d) {
  if (!['tv', 'movie'].includes(d.type)) return '';
  if (!d.tmdb) return ''; // serveur sans clé TMDB
  const p = d.tmdb?.providers;
  if (!p) return html`<section class="block"><h3>Où regarder</h3><p class="hint">Aucune plateforme connue en France.</p></section>`;
  const group = (label, list) => (list?.length ? html`<div class="prov-group"><div class="prov-label">${label}</div>
    <div class="prov-list">${list.map((x) => html`<a class="prov" href="${p.link ?? '#'}" target="_blank" rel="noopener noreferrer">
      ${x.logo ? html`<img src="${x.logo}" alt="">` : ''}<span>${x.name}</span></a>`)}</div></div>` : '');
  return html`<section class="block"><h3>Où regarder</h3>
    ${group('Abonnement', p.stream)}${group('Gratuit', p.free)}${group('Location', p.rent)}${group('Achat', p.buy)}
    <p class="hint">Disponibilités en France : JustWatch, via TMDB.</p></section>`;
}

// Pastille « fini » : pour une série, distingue « finie pour de bon » et « à jour, suite prévue ».
function donePill(d) {
  if (d.type === 'tv' && d.tmdb?.status) {
    const ended = ['Ended', 'Canceled'].includes(d.tmdb.status);
    if (!ended) {
      const next = d.tmdb.nextEpisode?.airDate;
      return html`<span class="done-pill info">${icon('circleCheck', 14)}À jour · suite prévue${next ? html` · ${countdown(next)}` : ''}</span>`;
    }
    return html`<span class="done-pill">${icon('check', 14)}Série finie</span>`;
  }
  return html`<span class="done-pill">${icon('check', 14)}${d.type === 'manga' ? 'Lu' : d.type === 'movie' ? 'Vu' : 'Terminée'}</span>`;
}

function heroHtml(d) {
  const t = d.tmdb ?? {};
  const dd = d.details ?? {};
  let line;
  if (d.type === 'tv') {
    const years = t.firstYear ? `${t.firstYear} à ${t.lastYear ?? 'aujourd’hui'}` : (dd.first_air_date ?? '').slice(0, 4);
    line = [t.seasons ?? dd.seasons ? `${t.seasons ?? dd.seasons} saison${(t.seasons ?? dd.seasons) > 1 ? 's' : ''}` : '', t.networks?.[0], years].filter(Boolean).join(' · ');
  } else if (d.type === 'movie') {
    line = [fmtRuntime(t.runtime) || String(dd.runtime ?? '').replace(/(\d+)h ?(\d+)m\w*/, '$1 h $2'), (t.genres ?? d.genres).slice(0, 2).join(', ')].filter(Boolean).join(' · ');
  } else {
    line = [TYPE_LABEL[d.type], d.maxProgress > 1 ? `${d.maxProgress} ${d.type === 'manga' ? 'chapitres' : 'épisodes'}` : '', d.genres.slice(0, 2).join(', ')].filter(Boolean).join(' · ');
  }
  const rating = t.vote ?? d.score;
  return html`<div class="hero2">
    ${t.backdrop || d.image ? html`<img class="hero-bg ${t.backdrop ? '' : 'blur'}" src="${sized(t.backdrop ?? d.image, 'w780')}" alt="" decoding="async">` : ''}
    <div class="hero-shade"></div>
    <div class="hero-content">
      ${poster(d.image, 'hero-poster', 'w342')}
      <div class="hero-text"><h2>${d.title}</h2><p>${line}</p>
        ${d.status === 3 ? donePill(d) : ''}
        ${d.age ? html`<span class="age age-${d.age.level >= 18 ? 18 : d.age.level >= 16 ? 16 : d.age.level >= 12 ? 12 : d.age.level >= 10 ? 10 : 0}"
          title="Classification : ${d.age.source}">${d.age.label}</span>` : ''}</div>
      ${rating ? html`<span class="rating">${icon('star', 14)}${String(rating).replace('.', ',')}</span>` : ''}
    </div>
  </div>`;
}

function aboutHtml(d) {
  const t = d.tmdb ?? {};
  const synopsis = t.overview || d.synopsis;
  const genres = (t.genres?.length ? t.genres : d.genres).slice(0, 3).join(', ');
  const years = d.type === 'tv' && t.firstYear ? `${t.firstYear} à ${t.lastYear ?? 'aujourd’hui'}` : (t.releaseDate ?? '').slice(0, 4);
  const infos = [];
  if (d.type === 'tv' && t.runtime) infos.push(['Durée', `${t.runtime} min par épisode`]);
  if (d.type === 'tv' && t.episodes) infos.push(['Épisodes', `${t.episodes}`]);
  if (d.type === 'tv' && t.nextEpisode) infos.push(['Prochain', `${epCode(t.nextEpisode.season, t.nextEpisode.episode)} · ${countdown(t.nextEpisode.airDate)} (${fmtDate(t.nextEpisode.airDate)})`]);
  if (d.type === 'movie' && t.releaseDate) infos.push(['Sortie', fmtDate(t.releaseDate)]);

  return html`
    ${d.type === 'movie' && d.status !== 3 ? html`<button class="btn wide" id="movie-seen" type="button">${icon('check', 20)}Marquer vu</button>` : ''}
    ${d.type === 'manga' ? html`<section class="block"><h3>Progression</h3>
      <div class="row"><button class="btn" id="minus" aria-label="Chapitre précédent">${icon('minus')}</button>
      <input type="number" class="big-num prog-input" id="prog" value="${d.progress}" min="0" inputmode="numeric" enterkeyhint="done" aria-label="Chapitres lus">
      <button class="btn primary" id="plus" aria-label="Chapitre suivant">${icon('plus')}</button><span class="hint">${d.maxProgress ? `sur ${d.maxProgress}` : ''}</span></div>
      <p class="hint">Touche le nombre pour taper directement le dernier chapitre lu.</p>
      <div class="chips wrap">
        <button class="chip" type="button" data-prog-add="10">+10</button>
        ${d.fr?.latest > d.progress ? html`<button class="chip" type="button" data-prog-to="${Math.floor(d.fr.latest)}">Lu jusqu’au ch. ${Math.floor(d.fr.latest)} (dernier en FR)</button>` : ''}
        ${d.maxProgress > d.progress ? html`<button class="chip" type="button" data-prog-to="${d.maxProgress}">Tout lu (${d.maxProgress})</button>` : ''}
      </div>
      <a class="btn small" id="read-next" target="_blank" rel="noopener noreferrer" hidden>Lire</a>
      ${d.fr ? html`<p class="hint">Dernier chapitre en français : ${d.fr.latest}${d.fr.unread ? ` · ${d.fr.unread} non lu${d.fr.unread > 1 ? 's' : ''}` : ''}
        · <a href="${d.fr.url}" target="_blank" rel="noopener noreferrer">MangaDex</a></p>` : ''}
    </section>` : ''}
    ${providersHtml(d)}
    <section class="block"><h3>Résumé</h3>
      <p class="meta-line">${[years, genres].filter(Boolean).join(' · ')}</p>
      ${t.tagline ? html`<p class="tagline">${t.tagline}</p>` : ''}
      <p class="synopsis">${synopsis ?? 'Pas de résumé.'}</p>
      ${infos.length ? html`<dl class="infos">${infos.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>` : ''}
      ${t.trailer ? html`<a class="btn small" href="${t.trailer}" target="_blank" rel="noopener noreferrer">${icon('play', 16)}Bande-annonce</a>` : ''}
    </section>
    ${t.collection ? carousel(t.collection.name, t.collection.parts) : ''}
    ${carousel(d.type === 'movie' ? 'Films similaires' : d.type === 'tv' ? 'Séries similaires' : 'Dans le même genre', d.similar)}
    <details class="block"><summary><h3>Lien de lecture</h3>${icon('chevron', 18)}</summary>
      ${['manga', 'anime'].includes(d.type) ? html`<label class="field" for="l-chap">Adresse ${d.type === 'manga' ? 'd’un chapitre' : 'd’un épisode'} (le plus simple)</label>
      <input type="url" id="l-chap" placeholder="Colle l’adresse ${d.type === 'manga' ? 'du chapitre' : 'de l’épisode'} en cours">
      <p class="hint" id="l-info">Le numéro est repéré dans l’adresse et remplacé par {n} : le lien suivra ta progression.</p>` : ''}
      <label class="field" for="l-url">Lien fixe</label>
      <input type="url" id="l-url" value="${d.link?.url ?? ''}" placeholder="https://…">
      <label class="field" for="l-tpl">Modèle avec {n}</label>
      <input type="url" id="l-tpl" value="${d.link?.template ?? ''}" placeholder="https://site/titre/chapitre-{n}">
      <p class="hint">{n} est remplacé par ${d.type === 'manga' ? 'le prochain chapitre' : 'le prochain épisode'}.</p>
      <button class="btn primary small" id="l-save">Enregistrer</button>
    </details>
    <div id="seen-by"></div>
    ${d.sourceUrl ? html`<p class="hint center"><a href="${d.sourceUrl}" target="_blank" rel="noopener noreferrer">Fiche ${d.source.toUpperCase()}</a></p>` : ''}`;
}

function bindAbout(d) {
  const key = d.key;
  const seen = $('#movie-seen');
  if (seen) seen.onclick = async () => {
    seen.disabled = true;
    if (await addToList(key, 3)) route(); else seen.disabled = false;
  };

  // Progression manga : +/−, saisie directe du dernier chapitre lu, raccourcis ; un seul envoi
  // à Yamtrack quel que soit l'écart (200 chapitres d'un coup)
  const prog = $('#prog');
  if (prog) {
    let value = d.progress;
    const set = async (v) => {
      const old = value;
      value = Math.max(0, Math.floor(v));
      prog.value = value;
      d.progress = value;
      majLienLecture(d);
      if (value === old) return;
      try {
        await call('POST', '/app/progress', { type: d.type, source: d.source, id: d.id, progress: value });
        invalidate();
        S.tracked = { ...S.tracked, [key]: S.tracked[key] ?? 1 };
        if (Math.abs(value - old) > 1) {
          toast(`Lu jusqu’au ch. ${value}`, {
            action: 'Annuler',
            onAction: () => set(old),
          });
        }
      } catch (err) {
        value = old; prog.value = old; d.progress = old; majLienLecture(d); toast(err.message, { error: true });
      }
    };
    majLienLecture(d);
    $('#minus').onclick = () => set(value - 1);
    $('#plus').onclick = () => set(value + 1);
    prog.onchange = () => {
      const n = Number(prog.value);
      if (Number.isFinite(n) && prog.value !== '') set(n); else prog.value = value;
    };
    prog.onkeydown = (e) => { if (e.key === 'Enter') prog.blur(); };
    prog.onfocus = () => prog.select();
    $$('[data-prog-add]').forEach((b) => { b.onclick = () => set(value + Number(b.dataset.progAdd)); });
    $$('[data-prog-to]').forEach((b) => { b.onclick = () => set(Number(b.dataset.progTo)); });
  }

  // Adresse d'un chapitre collée → modèle {n} : le nombre repéré est celui qui vaut la
  // progression + 1 ou la progression (chapitre en cours), sinon le dernier de l'adresse
  const chap = $('#l-chap');
  if (chap) {
    const suivant = () => (d.progress ?? 0) + 1;
    const apercu = () => {
      const tpl = $('#l-tpl').value.trim();
      const info = $('#l-info');
      if (!tpl.includes('{n}')) return;
      const lien = tpl.replaceAll('{n}', suivant());
      render(info, html`Prochain ${d.type === 'manga' ? 'chapitre' : 'épisode'} (${suivant()}) : <a href="${lien}" target="_blank" rel="noopener noreferrer">${lien}</a> · pense à <b>Enregistrer</b>`);
    };
    chap.oninput = () => {
      // Sites où le chapitre est désigné par un identifiant propre (…-Chapitre-194-FR_543870.html :
      // seul 543870 compte) : un modèle {n} ouvrirait toujours le même chapitre
      if (/(^|\.)scan-manga\.(com|fr)$/i.test((() => { try { return new URL(chap.value.trim()).hostname; } catch { return ''; } })())) {
        $('#l-info').textContent = 'Scan-Manga donne à chaque chapitre un identifiant propre (le nombre après « FR_ ») : '
          + 'le lien ne peut pas suivre la progression. Mets plutôt l’adresse de la page du manga dans « Lien fixe ».';
        return;
      }
      const tpl = modeleDepuisAdresse(chap.value.trim(), d.progress ?? 0);
      if (!tpl) {
        if (chap.value.trim()) $('#l-info').textContent = 'Aucun numéro trouvé dans cette adresse.';
        return;
      }
      $('#l-tpl').value = tpl;
      apercu();
    };
    $('#l-tpl').oninput = apercu;
  }

  $('#l-save').onclick = async () => {
    try {
      const r = await call('PUT', '/app/link', { key, url: $('#l-url').value.trim() || null, template: $('#l-tpl').value.trim() || null });
      d.link = r?.link ?? null;
      majLienLecture(d);
      upNextChanged();
      toast('Lien enregistré', { ms: 2000 });
    } catch (err) { toast(err.message, { error: true }); }
  };
}

function modeleDepuisAdresse(adresse, progression) {
  let u;
  try { u = new URL(adresse); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const chemin = u.pathname + u.search;
  const nombres = [...chemin.matchAll(/\d+/g)];
  if (!nombres.length) return null;
  const choisi = nombres.find((m) => Number(m[0]) === progression + 1)
    ?? nombres.find((m) => Number(m[0]) === progression)
    ?? nombres[nombres.length - 1];
  return u.origin + chemin.slice(0, choisi.index) + '{n}' + chemin.slice(choisi.index + choisi[0].length) + u.hash;
}

// Bouton « Lire » de la fiche : suit la progression et le modèle enregistré
function majLienLecture(d) {
  const a = $('#read-next');
  if (!a) return;
  const n = (d.progress ?? 0) + 1;
  const tpl = d.link?.template;
  a.hidden = !tpl;
  if (tpl) {
    a.href = tpl.replaceAll('{n}', n);
    a.textContent = `Lire le ${d.type === 'manga' ? 'ch.' : 'ép.'} ${n}`;
  }
}

// Barre sous l'en-tête : ajouter, ou statut et note du titre suivi.
function trackHtml(d) {
  if (!d.tracked) return html`<div class="track"><button class="btn primary wide" id="add" type="button">${icon('plus', 20)}Ajouter à ma liste</button></div>`;
  const score = Number(d.myScore) || 0;
  const scores = Array.from({ length: 10 }, (_, i) => 10 - i);
  if (score && !scores.includes(score)) scores.push(score); // demi-point donné dans Yamtrack
  scores.sort((a, b) => b - a);
  return html`<div class="track">
    <label><span>Statut</span><select id="status">${STATUS.map((s) => html`<option value="${s.v}" ${attr(d.status === s.v, 'selected')}>${s.label}</option>`)}<option value="remove">Retirer du suivi…</option></select></label>
    <label><span>Ma note</span><select id="rate"><option value="">Pas de note</option>${scores.map((n) => html`<option value="${n}" ${attr(score === n, 'selected')}>${String(n).replace('.', ',')} sur 10</option>`)}</select></label></div>`;
}
function bindTrack(d) {
  const add = $('#add');
  if (add) add.onclick = async () => {
    add.disabled = true;
    if (await addToList(d.key, 0)) route(); else add.disabled = false;
  };
  const status = $('#status');
  if (status) status.onchange = async () => {
    if (status.value === 'remove') {
      status.value = d.status;
      if (await removeFromList(d.key, d.title)) route();
      return;
    }
    if (await addToList(d.key, Number(status.value))) route(); else status.value = d.status;
  };
  const rate = $('#rate');
  if (rate) rate.onchange = async () => {
    const score = rate.value ? Number(rate.value) : null;
    try {
      await call('POST', '/app/rate', { type: d.type, source: d.source, id: d.id, score });
      d.myScore = score;
      dataChanged();
      toast(score ? `Note enregistrée : ${score} sur 10` : 'Note retirée');
    } catch (err) { rate.value = d.myScore ?? ''; toast(`Échec : ${err.message}`, { error: true }); }
  };
}

export const seasonsPrefetch = new Map(); // "source=…&id=…" → promesse des saisons

export async function viewItem(type, source, id, tab, token) {
  setTitle(TYPE_LABEL[type] ?? 'Fiche', { back: true });
  const qs = `source=${source}&id=${encodeURIComponent(id)}`;
  const hasEpisodes = type === 'tv' || type === 'anime';
  const onEpisodes = hasEpisodes && tab === 'episodes';
  if (type === 'tv' && onEpisodes && !seasonsPrefetch.has(qs)) seasonsPrefetch.set(qs, get(`/app/seasons?${qs}`).catch(() => null));
  const key = keyOf(type, source, id);
  if ($('.detail')?.dataset.item !== key) show(html`<div class="skel skel-hero"></div>${skeleton('cards', 3)}`);

  let drawn = null;
  let job = null;
  await live(`/app/details?type=${type}&${qs}`, (d) => {
    if (token !== S.token) return;
    if (d.tracked) S.tracked = { ...S.tracked, [d.key]: d.status };
    // Relecture : l'onglet Épisodes déjà affiché n'est pas reconstruit, sauf si un animé a avancé
    // ailleurs (cocher sur une progression périmée ferait reculer le compteur).
    if (drawn && onEpisodes && (type === 'tv' || (d.progress === drawn.progress && d.status === drawn.status))) return;
    drawn = { progress: d.progress, status: d.status };
    show(html`<div class="detail" data-item="${key}">
      ${heroHtml(d)}${trackHtml(d)}
      ${hasEpisodes ? html`<div class="segmented">
        <a href="${itemHref(type, source, id)}" data-replace ${attr(!onEpisodes, 'aria-current="page"')}>À propos</a>
        <a href="${itemHref(type, source, id, 'episodes')}" data-replace ${attr(onEpisodes, 'aria-current="page"')}>Épisodes</a></div>` : ''}
      <div id="dbody">${onEpisodes ? skeleton('cards', 3) : aboutHtml(d)}</div></div>`);
    bindTrack(d);
    if (onEpisodes) job = type === 'tv' ? drawEpisodes(d, $('#dbody'), token) : drawAnimeEpisodes(d, $('#dbody'));
    else { bindAbout(d); initCarousels(); drawSeenBy(d, token); }
  });
  await job;
}

// « Vu par » : où en sont les autres utilisateurs sur ce titre.
async function drawSeenBy(d, token) {
  const box = $('#seen-by');
  if (!box) return;
  await loadUsers();
  if (!visibleUsers().length) return;
  let rows = [];
  try { rows = await get(`/app/friends/title?type=${d.type}&source=${d.source}&id=${encodeURIComponent(d.id)}`); } catch { return; }
  if (token !== S.token || !rows.length) return;
  const what = (r) => {
    const st = STATUS.find((x) => x.v === r.status)?.label ?? '';
    if (d.type === 'tv') return [st, r.episodes ? `${r.episodes} épisode${r.episodes > 1 ? 's' : ''} vu${r.episodes > 1 ? 's' : ''}` : '', r.last ? `dernier : ${epCode(r.last.season, r.last.episode)}` : ''].filter(Boolean).join(' · ');
    if (d.type === 'manga') return [st, r.progress ? `chapitre ${r.progress}` : ''].filter(Boolean).join(' · ');
    if (d.type === 'anime') return [st, r.progress ? `épisode ${r.progress}` : ''].filter(Boolean).join(' · ');
    return st;
  };
  render(box, html`<section class="block"><h3>Vu par</h3>
    <div class="list">${rows.map((r) => html`<div class="seen-by-row"><span class="avatar">${r.user.slice(0, 1).toUpperCase()}</span>
      <div class="body"><b>${r.user}</b><div class="hint">${what(r)}${r.score ? ` · note ${r.score}/10` : ''}</div></div></div>`)}</div></section>`);
}
