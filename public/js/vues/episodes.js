// Onglet Épisodes d'une fiche.
import { S } from '../etat.js';
import { popCheck, celebrate, toast, ask } from '../interface.js';
import { $, $$, raw, html, render, attr, icon, skeleton, fmtRuntime, fmtDate, isFuture, releaseHtml, sized } from '../outils.js';
import { call, get, dataChanged } from '../reseau.js';
import { upNextChanged, invalidate } from './a-voir.js';
import { seasonsPrefetch } from './fiche.js';

// Progression d'une saison (épisodes vus / épisodes de la saison) et saison terminée
// (tous les épisodes vus, saison entièrement sortie).
const seasonPct = (x) => (x.total ? Math.min(100, Math.round((x.watched / x.total) * 100)) : 0);
const seasonDone = (x) => Boolean(x.total) && x.watched >= x.total;

// Onglet Épisodes d'une série (TMDB).
export async function drawEpisodes(d, box, token) {
  render(box, html`${skeleton('cards', 3)}`);
  const qs = `source=${d.source}&id=${encodeURIComponent(d.id)}`;
  // Saisons demandées dès l'ouverture de la fiche (en parallèle de la fiche elle-même).
  let seasons = await (seasonsPrefetch.get(qs) ?? Promise.resolve(null));
  seasonsPrefetch.delete(qs);
  if (!seasons) seasons = await get(`/app/seasons?${qs}`);
  if (token !== S.token) return;
  const label = (n) => (n === 0 ? 'Épisodes spéciaux' : `Saison ${n}`);
  render(box, html`
    <div class="row toolbar"><button class="btn small" id="open-all">Tout déplier</button><button class="btn small" id="close-all">Tout replier</button></div>
    ${seasons.map((s) => html`<details class="season ${seasonDone(s) ? 'complete' : ''}" data-season="${s.season}">
      <summary><span class="s-title">${label(s.season)}</span>
        <span class="s-bar" aria-hidden="true"><span style="width:${raw(String(seasonPct(s)))}%"></span></span>
        <span class="count">${s.total != null ? `${s.watched}/${s.total}` : ''}</span>
        <button type="button" class="check small ${s.total && s.watched >= s.aired ? 'done' : ''}" data-season-all="${s.season}"
          aria-label="Saison" ${attr(!s.aired && !s.watched, 'disabled')}>${icon('check', 16)}</button>
        <span class="chev">${icon('chevron', 18)}</span></summary>
      <div class="eps">${skeleton('cards', 3)}</div>
    </details>`)}`);

  const dets = $$('details.season', box);
  const reload = async (n) => {
    const det = dets.find((x) => Number(x.dataset.season) === n);
    if (!det) return;
    delete det.dataset.loaded;
    if (det.open) await loadSeason(det);
  };
  const refreshCounts = async () => {
    try {
      const fresh = await get(`/app/seasons?${qs}`);
      const wasDone = new Set(seasons.filter(seasonDone).map((x) => x.season));
      const real = (list) => list.filter((x) => x.season > 0 && x.total);
      const wasAllDone = real(seasons).length > 0 && real(seasons).every(seasonDone);
      seasons = fresh;
      const nowAllDone = real(fresh).length > 0 && real(fresh).every(seasonDone);
      if (nowAllDone && !wasAllDone) celebrate('Série terminée', d.title);
      else {
        const newly = fresh.find((x) => seasonDone(x) && !wasDone.has(x.season) && x.season > 0);
        if (newly) celebrate(`${label(newly.season)} terminée`, d.title);
      }
      for (const s of fresh) {
        const det = dets.find((x) => Number(x.dataset.season) === s.season);
        if (!det) continue;
        $('.count', det).textContent = s.total != null ? `${s.watched}/${s.total}` : '';
        $('.s-bar > span', det).style.width = `${seasonPct(s)}%`;
        det.classList.toggle('complete', seasonDone(s));
        const b = $('[data-season-all]', det);
        const full = s.total && s.watched >= s.aired;
        b.classList.toggle('done', Boolean(full));
        b.disabled = !s.aired && !s.watched;
      }
    } catch { /* compteurs non rafraîchis */ }
  };
  const afterChange = () => {
    upNextChanged();
    dataChanged();
    if (S.tracked[d.key] === undefined) S.tracked = { ...S.tracked, [d.key]: 1 };
  };

  // Épisodes de la saison n non cochés à l'écran (sortis), avant « limit » si fourni.
  const uncheckedOnScreen = (n, limit = Infinity) => {
    const det = dets.find((x) => Number(x.dataset.season) === n);
    if (!det?.dataset.loaded) return [];
    return $$('[data-ep]', det).filter((b) => !b.classList.contains('done') && !b.disabled && Number(b.dataset.ep) < limit)
      .map((b) => Number(b.dataset.ep));
  };

  async function markMany(body, msg) {
    let r = null;
    let error = null;
    try { r = await call('POST', '/app/watch-up-to', body); } catch (err) { error = err; }
    afterChange();
    // Recharge ce qui est affiché pour montrer l'état réel enregistré par Yamtrack.
    for (const det of dets) {
      const n = Number(det.dataset.season);
      if (body.episode == null ? n === body.season : n <= body.season) await reload(n);
    }
    await refreshCounts();
    if (error) throw error;
    if (r.failed?.length) toast(`${r.count} enregistrés, ${r.failed.length} en échec (${r.failed.slice(0, 3).join(' ')})`, { error: true });
    else toast(msg(r.count));
  }

  async function loadSeason(det) {
    if (det.dataset.loaded) return;
    det.dataset.loaded = '1';
    const n = Number(det.dataset.season);
    const eps = $('.eps', det);
    try {
      const list = await get(`/app/episodes?${qs}&season=${n}`);
      // Numéro dans la saison (1, 2, 3…) et numéro continu depuis le début de la série :
      // TMDB numérote parfois en continu (One Piece : S21 → 1069…), sinon on le calcule.
      const offset = n > 0 ? seasons.filter((x) => x.season > 0 && x.season < n).reduce((sum2, x) => sum2 + (x.total ?? 0), 0) : 0;
      const absNum = (e, i) => (e.episode !== i + 1 ? e.episode : offset + i + 1);
      const showAbs = n > 0 && (offset > 0 || list.some((e, i) => e.episode !== i + 1));
      render(eps, html`${list.map((e, i) => html`<div class="ep ${e.watched ? 'seen' : ''}">
          ${e.still ? html`<img class="ep-img" src="${sized(e.still, 'w300')}" alt="" loading="lazy" decoding="async">` : html`<div class="ep-img"></div>`}
          <details class="ep-body"><summary><span class="ep-num">${i + 1}</span><span class="ep-name">${e.name ?? ''}</span>
            <span class="ep-meta">${showAbs ? html`<span class="abs">n° ${absNum(e, i)}</span> · ` : ''}${isFuture(e.airDate) ? releaseHtml(e.airDate) : [fmtRuntime(e.runtime), fmtDate(e.airDate)].filter(Boolean).join(' · ')}</span></summary>
            ${e.overview ? html`<p class="synopsis">${e.overview}</p>` : ''}</details>
          ${e.views > 1 ? html`<span class="views" title="Visionnages">×${e.views}</span>` : ''}
          <button class="check ${e.watched ? 'done' : ''}" data-ep="${e.episode}" aria-label="Vu" ${attr(isFuture(e.airDate) && !e.watched, 'disabled')}>${icon('check')}</button>
        </div>`)}`);
      $$('[data-ep]', eps).forEach((b) => {
        b.onclick = async () => {
          const ep = Number(b.dataset.ep);
          const watched = b.classList.contains('done');
          if (watched) {
            const choice = await ask(`Épisode ${ep} déjà vu`, 'Nouveau visionnage ou erreur ?', [
              { label: 'Revu (+1 visionnage)', value: 'again', primary: true },
              { label: 'Retirer un visionnage', value: 'remove' },
            ]);
            if (!choice) return;
            b.disabled = true;
            try {
              if (choice === 'again') {
                await call('POST', '/app/episode', { source: d.source, id: d.id, season: n, episode: ep });
                toast(`Épisode ${ep} : visionnage ajouté`);
                await reload(n);
              } else {
                await call('DELETE', '/app/episode', { source: d.source, id: d.id, season: n, episode: ep });
                toast(`Épisode ${ep} : un visionnage retiré`);
                await reload(n);
              }
              afterChange();
              refreshCounts();
            } catch (err) { toast(`Échec : ${err.message}`, { error: true }); }
            b.disabled = false;
            return;
          }
          if (!watched) {
            // Épisodes précédents pas cochés (à l'écran pour cette saison, compteurs pour les
            // saisons d'avant) : on propose de tout cocher jusqu'ici. Sinon, rien à demander.
            const here = uncheckedOnScreen(n, ep);
            const earlier = n > 0 ? seasons.filter((x) => x.season > 0 && x.season < n)
              .reduce((sum, x) => sum + Math.max(0, (x.aired ?? 0) - (x.watched ?? 0)), 0) : 0;
            const before = here.length + earlier;
            if (before > 0) {
              const choice = await ask(
                'Épisodes précédents',
                `${before} épisode${before > 1 ? 's' : ''} d’avant non vu${before > 1 ? 's' : ''}. Les cocher aussi ?`,
                [{ label: 'Oui, tout cocher', value: 'all', primary: true }, { label: 'Non, seulement celui-ci', value: 'one' }],
              );
              if (!choice) return;
              if (choice === 'all') {
                b.classList.add('done');
                b.disabled = true;
                try {
                  await markMany({ source: d.source, id: d.id, season: n, episode: ep, also: here }, (c) => `${c} épisodes marqués vus`);
                } catch (err) { toast(`Échec : ${err.message}`, { error: true }); }
                return;
              }
            }
          }
          b.classList.toggle('done', !watched);
          b.closest('.ep').classList.toggle('seen', !watched);
          if (!watched) popCheck(b);
          b.disabled = true;
          try {
            await call(watched ? 'DELETE' : 'POST', '/app/episode', { source: d.source, id: d.id, season: n, episode: ep });
            afterChange();
            refreshCounts();
          } catch (err) {
            b.classList.toggle('done', watched);
            b.closest('.ep').classList.toggle('seen', watched);
            toast(`Échec : ${err.message}`, { error: true });
          }
          b.disabled = false;
        };
      });
    } catch (err) {
      delete det.dataset.loaded;
      render(eps, html`<p class="error">${err.message}</p>`);
    }
  }

  dets.forEach((det) => det.addEventListener('toggle', () => { if (det.open) loadSeason(det); }));
  $$('[data-season-all]', box).forEach((b) => {
    b.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const n = Number(b.dataset.seasonAll);
      const sum = seasons.find((x) => x.season === n) ?? {};
      const full = sum.aired && sum.watched >= sum.aired;
      const some = sum.watched > 0;
      const plural = (c, w) => `${c} épisode${c > 1 ? 's' : ''} ${w}${c > 1 ? 's' : ''}`;
      // Mêmes choix que sur un épisode, appliqués à toute la saison.
      let action = 'check';
      if (some) {
        action = await ask(label(n), full ? 'Tous les épisodes sortis sont vus.'
          : `${sum.watched} épisode${sum.watched > 1 ? 's' : ''} vu${sum.watched > 1 ? 's' : ''} sur ${sum.aired}.`, [
          full ? { label: 'Saison revue (+1 visionnage par épisode)', value: 'rewatch', primary: true }
            : { label: 'Tout cocher (+1 visionnage par épisode sorti)', value: 'check', primary: true },
          { label: 'Retirer un visionnage de chaque épisode vu', value: 'unwatch' },
        ]);
        if (!action) return;
      }
      // Cocher : comme pour un épisode, proposer les saisons d'avant pas vues.
      let whole = false;
      if (action === 'check' && n > 0) {
        const earlier = seasons.filter((x) => x.season > 0 && x.season < n)
          .reduce((sum2, x) => sum2 + Math.max(0, (x.aired ?? 0) - (x.watched ?? 0)), 0);
        if (earlier > 0) {
          const choice = await ask('Saisons précédentes',
            `${earlier} épisode${earlier > 1 ? 's' : ''} non vu${earlier > 1 ? 's' : ''} dans les saisons d’avant. Les cocher aussi ?`,
            [{ label: 'Oui, tout cocher', value: 'all', primary: true }, { label: 'Non, seulement cette saison', value: 'one' }]);
          if (!choice) return;
          whole = choice === 'all';
        }
      }
      b.disabled = true;
      try {
        // Saison commencée : « tout cocher » ajoute un visionnage à CHAQUE épisode sorti,
        // déjà vu ou non (comme cocher chaque épisode). Les saisons d'avant ne reçoivent
        // que leurs épisodes non vus.
        if (action === 'check' && some) {
          if (whole && n > 1) {
            await markMany({ source: d.source, id: d.id, season: n - 1, whole: true },
              (c) => `${plural(c, 'marqué')} vu${c > 1 ? 's' : ''} dans les saisons d'avant`);
          }
          action = 'rewatch';
        }
        if (action === 'check') {
          await markMany({ source: d.source, id: d.id, season: n, whole, also: uncheckedOnScreen(n) },
            (c) => `${plural(c, 'marqué')} vu${c > 1 ? 's' : ''}`);
          if (whole) for (const det of dets) await reload(Number(det.dataset.season));
        } else {
          let r = null;
          let error = null;
          try { r = await call('POST', '/app/season', { source: d.source, id: d.id, season: n, action }); } catch (err) { error = err; }
          afterChange();
          await reload(n);
          await refreshCounts();
          if (error) throw error;
          toast(action === 'unwatch' ? `${label(n)} : un visionnage retiré sur ${r.count} épisode${r.count > 1 ? 's' : ''}`
            : `${label(n)} : ${plural(r.count, 'revu')}`);
        }
      } catch (err) {
        toast(`Échec : ${err.message}`, { error: true });
      }
      b.disabled = false;
    };
  });
  $('#open-all').onclick = () => dets.forEach((det) => { det.open = true; });
  $('#close-all').onclick = () => dets.forEach((det) => { det.open = false; });
  // Aucune saison ouverte d'office : elles s'ouvrent au toucher.
}

// Onglet Épisodes d'un animé (MAL) : la progression vaut « vu jusqu'à l'épisode N ».
export function drawAnimeEpisodes(d, box) {
  let progress = d.progress ?? 0;
  const total = d.maxProgress && d.maxProgress > 1 ? d.maxProgress : Math.max(progress + 12, 12);
  const draw = () => {
    render(box, html`
      <div class="row toolbar"><span class="hint">${progress} / ${d.maxProgress ?? '?'} épisodes vus</span>
        <button class="btn small" id="anime-all" ${attr(d.maxProgress && progress >= d.maxProgress, 'disabled')}>Tout marquer vu</button></div>
      <div class="season-flat">${Array.from({ length: total }, (_, i) => i + 1).map((n) => html`<div class="ep">
        <div class="ep-body"><span class="ep-num">${n}</span><span class="ep-name">Épisode ${n}</span></div>
        <button class="check ${n <= progress ? 'done' : ''}" data-aep="${n}" aria-label="Vu">${icon('check')}</button></div>`)}</div>`);
    $$('[data-aep]', box).forEach((b) => { b.onclick = () => setTo(Number(b.dataset.aep) <= progress ? Number(b.dataset.aep) - 1 : Number(b.dataset.aep)); });
    const all = $('#anime-all');
    if (all) all.onclick = () => setTo(d.maxProgress ?? total);
  };
  const setTo = async (n) => {
    const old = progress;
    progress = n;
    draw();
    try {
      await call('POST', '/app/progress', { type: d.type, source: d.source, id: d.id, progress: n });
      invalidate();
      S.tracked = { ...S.tracked, [d.key]: S.tracked[d.key] || 1 };
      if (d.maxProgress && n >= d.maxProgress && old < d.maxProgress) celebrate('Animé terminé', d.title);
      else if (n > old) toast(n - old > 1 ? `Épisodes ${old + 1} à ${n} marqués vus` : `Épisode ${n} marqué vu`);
    } catch (err) {
      progress = old;
      draw();
      toast(`Échec : ${err.message}`, { error: true });
    }
  };
  draw();
}
