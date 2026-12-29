// Fonctions de l'app au-dessus de Yamtrack : « À voir », coches, progression, stats.
// Statuts Yamtrack : 0 à voir, 1 en cours, 2 en pause, 3 terminé, 4 abandonné.

import { YamtrackError } from './yamtrack.js';
import { genreFilter, genreList, GENRES } from './genres.js';

const DAY = 86_400_000;

// Durée lisible (« 1h 20m », « 45m », « 24 min per ep », 59) → minutes.
export function parseRuntime(value) {
  if (value == null) return null;
  if (typeof value === 'number') return value > 0 ? value : null;
  const s = String(value).toLowerCase();
  const h = s.match(/(\d+)\s*h/);
  const m = s.match(/(\d+)\s*m/);
  if (!h && !m) {
    const n = parseInt(s, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const total = (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0);
  return total > 0 ? total : null;
}

// Date/heure locale (fuseau du conteneur) au format attendu par le formulaire Django.
export function localDateTime(ms) {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

const keyOf = (type, source, id) => `${type}/${source}/${id}`;

async function pool(items, size, fn) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  });
  await Promise.all(workers);
}

export function createFeatures({ yt, cache, links, tmdb, mangadex, anilist, ages, log = console }) {
  const c = cache.data;
  c.runtime ??= {};   // "tv/tmdb/1/2/3" ou "movie/tmdb/9" → minutes (ou 0 si inconnue)
  c.meta ??= {};      // "manga/mal/1" → { max, at }
  c.activity ??= {};  // "tv/tmdb/1" → horodatage de la dernière coche dans l'app
  // Gardés sur disque pour qu'un redémarrage du conteneur ne reparte pas de zéro :
  c.showNext ??= {};  // "tv/tmdb/1" → { at, value } (prochain épisode)
  c.airing ??= {};    // "tmdb/1" → { at, ended, nextAir } (statut de diffusion TMDB)
  // c.upNext : { at, cards } (dernière liste « À voir » calculée)
  // c.tracked : { at, value } (statut de chaque titre suivi)

  // Épisodes vus, lus dans la liste de tous les visionnages (media/episode/) : une lecture
  // sert à toutes les séries, et l'indicateur « tracked » des épisodes restait faux avant la
  // 0.27.0. show "tv/tmdb/1" → Map("saison/épisode" → { count, last }).
  let watchLog = null;
  let watchLogPromise = null;
  async function loadWatchLog(maxAge = 5 * 60_000) {
    if (watchLog && Date.now() - watchLog.at < maxAge) return watchLog.shows;
    watchLogPromise ??= (async () => {
      // Yamtrack plafonne à 200 lignes par page. L'ordre est fixe, mais une coche pendant
      // la lecture décale les pages et fait sauter des lignes (épisodes vus affichés
      // « non vus », constaté le 2026-11-06). On lit toutes les pages en parallèle, on
      // vérifie que le total n'a pas bougé et que chaque visionnage est présent une fois ;
      // sinon on recommence. Si ça reste incohérent, on garde l'ancien journal.
      const SIZE = 200;
      let rows = null;
      for (let attempt = 1; attempt <= 3 && !rows; attempt++) {
        const first = await yt.api('GET', `media/episode/?limit=${SIZE}&offset=0`);
        const total = first?.pagination?.total ?? 0;
        const offsets = [];
        for (let o = SIZE; o < total; o += SIZE) offsets.push(o);
        const pages = new Array(offsets.length);
        await pool(offsets.map((o, i) => [o, i]), 6, async ([o, i]) => {
          pages[i] = (await yt.api('GET', `media/episode/?limit=${SIZE}&offset=${o}`))?.results ?? [];
        });
        const all = [...(first?.results ?? []), ...pages.flat()];
        const after = (await yt.api('GET', 'media/episode/?limit=1&offset=0'))?.pagination?.total;
        const ids = new Set(all.map((r) => r.consumption_id ?? `${r.item?.media_id}/${r.item?.season_number}/${r.item?.episode_number}/${r.end_date}`));
        if (after === total && all.length === total && ids.size === total) rows = all;
        else log.warn?.(`journal des visionnages incohérent (essai ${attempt}/3) : total ${total} → ${after}, reçus ${all.length}, uniques ${ids.size}`);
      }
      if (!rows) {
        if (watchLog) { watchLog.at = Date.now() - 4 * 60_000; return watchLog.shows; } // réessai dans 1 min
        throw new YamtrackError('Journal des visionnages illisible, réessayer dans un instant', 503);
      }
      const shows = new Map();
      for (const r of rows) {
        const it = r.item;
        if (!it) continue;
        const k = keyOf('tv', it.source, it.media_id);
        if (!shows.has(k)) shows.set(k, new Map());
        const m = shows.get(k);
        const ek = `${it.season_number}/${it.episode_number}`;
        const row = m.get(ek) ?? { count: 0, last: 0 };
        row.count += 1;
        row.last = Math.max(row.last, Date.parse(r.end_date ?? 0) || 0);
        m.set(ek, row);
      }
      // 60 derniers épisodes vus (activité affichée aux autres utilisateurs).
      const recent = rows.filter((r) => r.item && r.end_date)
        .map((r) => ({ source: r.item.source, id: String(r.item.media_id), season: r.item.season_number,
          episode: r.item.episode_number, title: r.item.title, date: Date.parse(r.end_date) || 0 }))
        .sort((a, b) => b.date - a.date).slice(0, 60);
      watchLog = { at: Date.now(), shows, recent };
      return shows;
    })().finally(() => { watchLogPromise = null; });
    return watchLogPromise;
  }
  async function watchedOf(source, id) {
    return (await loadWatchLog()).get(keyOf('tv', source, id)) ?? new Map();
  }
  function noteWatch(source, id, season, episode, delta) {
    if (!watchLog) return;
    const k = keyOf('tv', source, id);
    if (!watchLog.shows.has(k)) watchLog.shows.set(k, new Map());
    const m = watchLog.shows.get(k);
    const ek = `${season}/${episode}`;
    const row = m.get(ek) ?? { count: 0, last: 0 };
    row.count = Math.max(0, row.count + delta);
    if (delta > 0) {
      row.last = Date.now();
      watchLog.recent?.unshift({ source, id: String(id), season, episode, title: null, date: Date.now() });
      if (watchLog.recent?.length > 60) watchLog.recent.length = 60;
    }
    if (row.count) m.set(ek, row); else m.delete(ek);
  }

  const seasonsCache = new Map();  // "tv/tmdb/1" → { at, value }
  // Horodatage de la dernière modification (coche, ajout…) : la liste « À voir »
  // calculée avant est à refaire.
  let upNextEdit = 0;
  const forget = (source, id) => {
    delete c.showNext[keyOf('tv', source, id)];
    seasonsCache.delete(keyOf('tv', source, id));
    upNextEdit = Date.now();
    cache.save();
  };

  // ---------- Métadonnées ----------
  async function episodeDetail(source, id, s, e) {
    return yt.api('GET', `media/tv/${source}/${id}/${s}/${e}/`);
  }

  async function maxProgress(type, source, id) {
    const k = keyOf(type, source, id);
    const hit = c.meta[k];
    if (hit && Date.now() - hit.at < DAY) return hit.max;
    const d = await yt.api('GET', `media/${type}/${source}/${id}/`);
    const max = Number.isInteger(d?.max_progress) && d.max_progress > 0 ? d.max_progress : null;
    const runtime = parseRuntime(d?.details?.runtime);
    c.meta[k] = { max, runtime, at: Date.now() };
    cache.save();
    return max;
  }

  // ---------- Prochain épisode d'une série ----------
  async function computeShowNext(source, id) {
    const [all, seen] = await Promise.all([
      yt.apiAll(`media/tv/${source}/${id}/seasons/`),
      watchedOf(source, id),
    ]);
    const list = all.filter((x) => Number.isInteger(x.item?.season_number) && x.item.season_number > 0);
    const seasons = list.map((x) => x.item.season_number).sort((a, b) => a - b);
    if (!seasons.length) return null;

    // Repart de la dernière saison où un épisode a été vu.
    const seenSeasons = [...seen.keys()].map((k) => Number(k.split('/')[0])).filter((n) => n > 0);
    const startSeason = seenSeasons.length ? Math.max(...seenSeasons) : seasons[0];
    const lastWatched = Math.max(0, ...[...seen.values()].map((v) => v.last));

    for (const s of seasons.filter((n) => n >= startSeason)) {
      const eps = await yt.apiAll(`media/tv/${source}/${id}/${s}/episodes/`, 200);
      const sorted = eps.sort((a, b) => a.item.episode_number - b.item.episode_number);
      // Premier épisode non vu après le dernier épisode vu de la saison.
      let lastSeen = -1;
      sorted.forEach((ep, i) => { if (seen.has(`${s}/${ep.item.episode_number}`)) lastSeen = i; });
      const next = sorted[lastSeen + 1];
      if (!next) continue;
      const e = next.item.episode_number;
      let detail = null;
      try { detail = await episodeDetail(source, id, s, e); } catch (err) { log.warn?.(err.message); }
      const runtime = parseRuntime(detail?.details?.runtime);
      if (runtime) { c.runtime[`tv/${source}/${id}/${s}/${e}`] = runtime; cache.save(); }
      // Épisode d'après : montré dès la coche, sans attendre Yamtrack.
      const after = sorted[lastSeen + 2];
      return {
        following: after ? { season: s, episode: after.item.episode_number, title: after.item.title, still: after.item.image, inSeason: lastSeen + 3 } : null,
        seasonTotal: sorted.length,
        season: s,
        episode: e,
        title: next.item.title,
        still: next.item.image,
        airDate: detail?.details?.air_date ?? null,
        runtime,
        remainingInSeason: sorted.length - lastSeen - 1,
        // Rang dans la saison (recommence à 1) ; « episode » reste le numéro TMDB, qui peut
        // être continu (One Piece : S21 · 1069).
        inSeason: lastSeen + 2,
        lastWatched: lastWatched || null,
      };
    }
    return null;
  }

  async function showNext(source, id, { fresh = false } = {}) {
    const k = keyOf('tv', source, id);
    // Visionnages connus lors du calcul : une coche faite ailleurs (Yamtrack, webhook) le périme.
    const seenOf = async () => { const m = await watchedOf(source, id); return `${m.size}/${[...m.values()].reduce((n, v) => n + v.count, 0)}`; };
    const hit = c.showNext[k];
    if (!fresh && hit && Date.now() - hit.at < 6 * 3_600_000 && hit.seen === await seenOf()) return hit.value;
    const value = await computeShowNext(source, id);
    c.showNext[k] = { at: Date.now(), value, seen: await seenOf() };
    cache.save();
    return value;
  }

  // Statut de diffusion TMDB d'une série (12 h, gardé sur disque). null si inconnu.
  async function airingOf(tmdbId) {
    const k = `tmdb/${tmdbId}`;
    const hit = c.airing[k];
    if (hit && Date.now() - hit.at < 12 * 3_600_000) return hit;
    const t = await tmdb.details('tv', tmdbId);
    if (!t?.status) return null;
    const value = { at: Date.now(), ended: ['Ended', 'Canceled'].includes(t.status), nextAir: t.nextEpisode?.airDate ?? null };
    c.airing[k] = value;
    cache.save();
    return value;
  }

  async function card(media) {
    const it = media.item;
    const base = {
      key: keyOf(it.media_type, it.source, it.media_id),
      type: it.media_type,
      source: it.source,
      id: it.media_id,
      title: it.title,
      image: it.image,
      progress: media.progress ?? 0,
      lastActivity: Math.max(
        c.activity[keyOf(it.media_type, it.source, it.media_id)] ?? 0,
        Date.parse(media.progressed_at ?? 0) || 0,
        Date.parse(media.end_date ?? 0) || 0,
        Date.parse(media.start_date ?? 0) || 0,
        Date.parse(media.created_at ?? 0) || 0,
      ),
      status: media.status ?? null,
      link: links.data[keyOf(it.media_type, it.source, it.media_id)] ?? null,
    };
    if (it.media_type === 'tv') {
      const next = await showNext(it.source, it.media_id);
      if (next?.lastWatched) base.lastActivity = Math.max(base.lastActivity, next.lastWatched);
      if (next) return { ...base, next };
      let ended = null;
      let nextAir = null;
      if (it.source === 'tmdb' && tmdb?.enabled) {
        try {
          const a = await airingOf(it.media_id);
          ended = a?.ended ?? false;
          nextAir = a?.nextAir ?? null;
        } catch { /* statut inconnu */ }
      }
      return { ...base, next: null, done: true, ended, nextAir };
    }
    if (it.media_type === 'movie') return { ...base, next: { movie: true } };
    // anime (épisodes) et manga (chapitres) : progression simple.
    let max = null;
    try { max = await maxProgress(it.media_type, it.source, it.media_id); } catch (err) { log.warn?.(err.message); }
    const n = base.progress + 1;
    let fr = null;
    if (it.media_type === 'manga') fr = await frChapters(it.source, it.media_id, it.title, base.progress);
    if (max && base.progress >= max) return { ...base, max, fr, next: null, done: true };
    return { ...base, max, fr, next: { number: n } };
  }

  // Statut de diffusion TMDB d'une série : finie (Ended / Canceled) ou suite prévue.
  // keys : ["tmdb/123", …] → { "tmdb/123": { ended, nextAir } }
  async function tvStatus(keys) {
    const out = {};
    const list = [...new Set(keys)].filter((k) => /^tmdb\/[A-Za-z0-9_.-]+$/.test(k)).slice(0, 300);
    if (!tmdb?.enabled) return out;
    await pool(list, 6, async (k) => {
      try {
        const a = await airingOf(k.split('/')[1]);
        if (a) out[k] = { ended: a.ended, nextAir: a.nextAir };
      } catch { /* inconnu */ }
    });
    return out;
  }

  // ---------- « À voir » ----------
  // La dernière liste calculée (gardée sur disque) est renvoyée tout de suite ; si elle a
  // plus d'une minute ou qu'une modification a eu lieu depuis, elle est recalculée en
  // arrière-plan. wait : attendre une liste à jour (l'app la redemande après affichage).
  let upNextJob = null;
  function refreshUpNext() {
    upNextJob ??= (async () => {
      const started = Date.now();
      const cards = await computeUpNext();
      c.upNext = { at: started, cards };
      // Prochains épisodes de séries plus affichées depuis une semaine : oubliés.
      for (const [k, v] of Object.entries(c.showNext)) if (started - v.at > 7 * DAY) delete c.showNext[k];
      cache.save();
      return c.upNext;
    })().finally(() => { upNextJob = null; });
    return upNextJob;
  }
  const upNextCurrent = () => c.upNext && c.upNext.at > upNextEdit && Date.now() - c.upNext.at < 60_000;

  async function upNext({ wait = false } = {}) {
    // Modifiée depuis le dernier calcul (coche, ajout…) : l'ancienne liste serait fausse, on attend.
    const edited = c.upNext && c.upNext.at <= upNextEdit;
    if ((wait || edited) && upNextJob) await upNextJob.catch(() => {});
    if (!c.upNext || ((wait || edited) && !upNextCurrent())) await refreshUpNext();
    else if (!upNextCurrent()) refreshUpNext().catch((err) => log.error?.(`À voir : ${err.message}`));
    return { at: c.upNext.at, cards: c.upNext.cards, refreshing: Boolean(upNextJob) };
  }

  async function computeUpNext() {
    await loadWatchLog(60_000).catch(() => {}); // chaque série dira ce qui lui manque
    const [inProgress, movieList, completedTv] = await Promise.all([
      yt.apiAll('media/?status=1'),
      yt.apiAll('media/movie/?status=0'),
      yt.apiAll('media/tv/?status=3').catch(() => []),
    ]);
    // Séries « Terminé » dans Yamtrack mais pas finies (suite prévue) : cachées dans
    // « À voir » tant que tout est vu, elles réapparaissent dès qu'un épisode sort.
    const airing = await tvStatus(completedTv.map((m) => `${m.item.source}/${m.item.media_id}`));
    const continuing = completedTv.filter((m) => airing[`${m.item.source}/${m.item.media_id}`]?.ended === false);
    // Films : en cours + ceux de « Ma liste » (à voir).
    const byKey = new Map();
    for (const m of [...inProgress.filter((x) => ['tv', 'anime', 'manga', 'movie'].includes(x.item?.media_type)),
      ...movieList.map((x) => ({ ...x, status: x.status ?? 0 })), ...continuing]) {
      const k = keyOf(m.item.media_type, m.item.source, m.item.media_id);
      if (!byKey.has(k)) byKey.set(k, m);
    }
    const wanted = [...byKey.values()];
    const cards = [];
    await pool(wanted, 6, async (m) => {
      try { cards.push(await card(m)); } catch (err) {
        log.warn?.(`À voir : ${m.item?.title} : ${err.message}`);
        cards.push({ key: keyOf(m.item.media_type, m.item.source, m.item.media_id), type: m.item.media_type,
          source: m.item.source, id: m.item.media_id, title: m.item.title, image: m.item.image, error: true });
      }
    });
    cards.sort((a, b) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0));
    return cards;
  }

  async function refreshCard(type, source, id) {
    const m = await yt.api('GET', `media/${type}/${source}/${id}/`);
    return card({
      item: { media_type: type, source, media_id: id, title: m.title, image: m.image },
      progress: m.consumptions?.[0]?.progress ?? 0,
      progressed_at: m.consumptions?.[0]?.progressed_at,
    });
  }

  // ---------- Coches ----------
  // Nombre de visionnages enregistrés pour un épisode (historique Yamtrack).
  const watchCount = async (source, id, season, episode) =>
    (await yt.apiAll(`media/tv/${source}/${id}/${season}/${episode}/history/`)).length;

  // date : horodatage (ms) du visionnage.
  async function watchEpisode(source, id, season, episode, date = Date.now()) {
    await ensureStarted('tv', source, id);
    if (await yt.moderne()) {
      // API publiée (0.27.0) : un seul appel, qui renvoie le visionnage créé.
      const made = await yt.api('POST', 'media/episode/', {
        source, media_id: String(id), season_number: Number(season), episode_number: Number(episode), end_date: new Date(date).toISOString(),
      });
      forget(source, id);
      if (!made?.consumption_id) throw new YamtrackError(`Yamtrack n'a pas enregistré S${season}É${episode}`, 502);
      noteWatch(source, id, season, episode, 1);
      c.activity[keyOf('tv', source, id)] = Date.now();
      cache.save();
      return;
    }
    const endDate = localDateTime(date);
    const before = await watchCount(source, id, season, episode);
    const res = await yt.webPost('/episode_save', {
      media_id: String(id), source, season_number: String(season), episode_number: String(episode),
      end_date: endDate, notes: '',
    });
    forget(source, id);
    // Vérifie que Yamtrack a vraiment créé le visionnage (sinon l'écran mentirait).
    const after = await watchCount(source, id, season, episode);
    const where = `HTTP ${res.status}${res.headers.get('location') ? ` → ${res.headers.get('location')}` : ''}`;
    if (after <= before) {
      log.error(`episode_save tv/${source}/${id} S${season}E${episode} : réponse ${where}, mais historique ${before} → ${after}`);
      throw new YamtrackError(`Yamtrack n'a pas enregistré S${season}É${episode} (${where})`, 502);
    }
    log.info(`vu tv/${source}/${id} S${season}E${episode} (${where}, visionnages ${before} → ${after})`);
    noteWatch(source, id, season, episode, after - before);
    c.activity[keyOf('tv', source, id)] = Date.now();
    cache.save();
  }

  // Annule la dernière coche d'un épisode (dernière entrée de son historique).
  async function unwatchEpisode(source, id, season, episode) {
    const base = `media/tv/${source}/${id}/${season}/${episode}`;
    const hist = await yt.apiAll(`${base}/history/`);
    if (hist.length > 1) {
      const last = hist.reduce((a, b) => (Date.parse(b.end_date ?? b.created ?? 0) > Date.parse(a.end_date ?? a.created ?? 0) ? b : a));
      await yt.api('DELETE', `${base}/history/${last.consumption_id}/`);
    } else {
      await yt.api('DELETE', `${base}/`);
    }
    noteWatch(source, id, season, episode, hist.length > 1 ? -1 : -hist.length);
    forget(source, id);
  }

  // anime / manga : progression = nombre d'épisodes / de chapitres.
  async function setProgress(type, source, id, progress) {
    const body = { progress: Math.max(0, progress) };
    const max = c.meta[keyOf(type, source, id)]?.max;
    await ensureStarted(type, source, id);
    const map = c.tracked.value;
    const k = keyOf(type, source, id);
    if (max && progress >= max) body.status = 3;
    else if (max && map[k] === 3) body.status = 1; // dernier épisode annulé
    await yt.api('PATCH', `media/${type}/${source}/${id}/`, body);
    if (body.status) { map[k] = body.status; edits++; }
    c.activity[keyOf(type, source, id)] = Date.now();
    upNextEdit = Date.now();
    cache.save();
  }

  // ---------- Statistiques ----------
  let statsJob = null;
  let lastStats = c.stats ?? null;

  async function runtimeFor(key, fetcher) {
    if (key in c.runtime) return c.runtime[key] || null;
    let minutes = null;
    try { minutes = await fetcher(); } catch (err) { log.warn?.(`durée ${key} : ${err.message}`); return null; }
    c.runtime[key] = minutes || 0;
    cache.save();
    return minutes;
  }

  async function computeStats() {
    const started = Date.now();
    const [episodes, shows, movies, animes, mangas] = await Promise.all([
      yt.apiAll('media/episode/', 200),
      yt.apiAll('media/tv/'),
      yt.apiAll('media/movie/?status=3'),
      yt.apiAll('media/anime/'),
      yt.apiAll('media/manga/'),
    ]);
    const showTitle = new Map(shows.map((s) => [keyOf('tv', s.item.source, s.item.media_id), s.item.title]));
    const showImage = new Map(shows.map((s) => [keyOf('tv', s.item.source, s.item.media_id), s.item.image]));
    const byShow = new Map();
    const byMonth = {};
    let missing = 0;
    const totals = { tv: 0, movie: 0, anime: 0 };
    const counts = { episodes: 0, movies: 0, animeEpisodes: 0 };
    const addMonth = (date, min) => {
      if (!date || !min) return;
      const k = String(date).slice(0, 7);
      byMonth[k] = (byMonth[k] ?? 0) + min;
    };

    await pool(episodes, 4, async (ep) => {
      const it = ep.item;
      const k = `tv/${it.source}/${it.media_id}/${it.season_number}/${it.episode_number}`;
      const min = await runtimeFor(k, async () => parseRuntime(
        (await episodeDetail(it.source, it.media_id, it.season_number, it.episode_number))?.details?.runtime));
      counts.episodes++;
      const showKey = keyOf('tv', it.source, it.media_id);
      const row = byShow.get(showKey) ?? { title: showTitle.get(showKey) ?? it.title, image: showImage.get(showKey) ?? null,
        type: 'tv', source: it.source, id: String(it.media_id), minutes: 0, episodes: 0 };
      row.episodes++;
      if (min) { totals.tv += min; row.minutes += min; addMonth(ep.end_date, min); } else missing++;
      byShow.set(showKey, row);
    });

    await pool(movies, 4, async (mv) => {
      const it = mv.item;
      const k = keyOf('movie', it.source, it.media_id);
      const min = await runtimeFor(k, async () =>
        parseRuntime((await yt.api('GET', `media/movie/${it.source}/${it.media_id}/`))?.details?.runtime));
      counts.movies++;
      if (min) { totals.movie += min; addMonth(mv.end_date, min); } else missing++;
    });

    await pool(animes, 4, async (an) => {
      const it = an.item;
      const progress = an.progress ?? 0;
      if (!progress) return;
      const k = keyOf('anime', it.source, it.media_id);
      const per = await runtimeFor(k, async () =>
        parseRuntime((await yt.api('GET', `media/anime/${it.source}/${it.media_id}/`))?.details?.runtime));
      counts.animeEpisodes += progress;
      if (per) { totals.anime += per * progress; addMonth(an.end_date ?? an.progressed_at, per * progress); } else missing++;
    });

    const chapters = mangas.reduce((sum, m) => sum + (m.progress ?? 0), 0);
    const stats = {
      computedAt: new Date().toISOString(),
      seconds: Math.round((Date.now() - started) / 1000),
      totalMinutes: totals.tv + totals.movie + totals.anime,
      byType: totals,
      counts,
      missingRuntime: missing,
      byShow: [...byShow.values()].sort((a, b) => b.minutes - a.minutes),
      byMonth: Object.entries(byMonth).sort(([a], [b]) => a.localeCompare(b)).map(([month, minutes]) => ({ month, minutes })),
      manga: { chapters, entries: mangas.length },
      mangas: mangas.filter((m) => (m.progress ?? 0) > 0).sort((x, y) => (y.progress ?? 0) - (x.progress ?? 0)).slice(0, 20)
        .map((m) => ({ type: 'manga', source: m.item.source, id: String(m.item.media_id), title: m.item.title, image: m.item.image, progress: m.progress })),
      movies: movies
        .sort((x, y) => (Date.parse(y.end_date ?? 0) || 0) - (Date.parse(x.end_date ?? 0) || 0))
        .slice(0, 20)
        .map((m) => ({ type: 'movie', source: m.item.source, id: String(m.item.media_id), title: m.item.title, image: m.item.image })),
      animes: animes.filter((a2) => (a2.progress ?? 0) > 0)
        .sort((x, y) => (y.progress ?? 0) - (x.progress ?? 0)).slice(0, 20)
        .map((m) => ({ type: 'anime', source: m.item.source, id: String(m.item.media_id), title: m.item.title, image: m.item.image, progress: m.progress })),
    };
    c.stats = stats;
    cache.save();
    return stats;
  }

  function stats({ refresh = false } = {}) {
    // Recalcul si ancien (1 h) ou calculé par une version sans les affiches (movies).
    const stale = !lastStats || !lastStats.movies || !lastStats.mangas || Date.now() - Date.parse(lastStats.computedAt) > 3_600_000;
    if ((refresh || stale) && !statsJob) {
      statsJob = computeStats()
        .then((s) => { lastStats = s; })
        .catch((err) => log.error?.(`stats : ${err.message}`))
        .finally(() => { statsJob = null; });
    }
    return { running: Boolean(statsJob), stats: lastStats };
  }

  // ---------- Suivi : ce qui est déjà dans Yamtrack ----------
  // Une seule lecture complète (media/) sert au suivi et à l'index de la bibliothèque.
  // edits : numéro de la dernière modification. Une lecture commencée avant n'est pas gardée.
  let edits = 0;
  let trackedAt = 0;
  let forYouCache = null;
  let libIndex = null; // { at, value } : titres, images, statuts, progression
  let libJob = null;
  function readLibrary() {
    libJob ??= (async () => {
      for (;;) {
        const edit = edits;
        const all = await yt.apiAll('media/');
        if (edit !== edits) continue;
        const value = new Map(all.filter((m) => m.item && m.tracked !== false)
          .map((m) => [keyOf(m.item.media_type, m.item.source, m.item.media_id), m]));
        libIndex = { at: Date.now(), value };
        c.tracked = { at: Date.now(), value: Object.fromEntries([...value].map(([k, m]) => [k, m.status ?? 0])) };
        trackedAt = Date.now();
        cache.save();
        return;
      }
    })().finally(() => { libJob = null; });
    return libJob;
  }
  // stale : accepte la dernière liste gardée sur disque (démarrage), relue en arrière-plan.
  async function tracked({ stale = false } = {}) {
    if (c.tracked && Date.now() - trackedAt < 60_000) return c.tracked.value;
    if (stale && c.tracked && !dirty) {
      readLibrary().catch((err) => log.warn?.(`suivi : ${err.message}`));
      return c.tracked.value;
    }
    await readLibrary();
    dirty = false;
    return c.tracked.value;
  }
  let dirty = false;
  const touch = () => { edits++; trackedAt = 0; dirty = true; forYouCache = null; libIndex = null; upNextEdit = Date.now(); };

  async function library() {
    if (!libIndex || Date.now() - libIndex.at > 2 * 60_000) await readLibrary();
    return libIndex.value;
  }

  // Bibliothèque d'un type : tout d'un coup, trié et filtré sur l'appareil.
  async function shelfOf(type) {
    const out = [];
    for (const m of (await library()).values()) {
      const it = m.item;
      if (it.media_type !== type) continue;
      out.push({ type, source: it.source, id: String(it.media_id), title: it.title, image: it.image, status: m.status ?? 0,
        progress: m.progress ?? 0, score: m.score ?? null,
        added: Date.parse(m.created_at ?? 0) || 0,
        activity: Math.max(c.activity[keyOf(type, it.source, it.media_id)] ?? 0, Date.parse(m.progressed_at ?? 0) || 0, Date.parse(m.end_date ?? 0) || 0) });
    }
    return out;
  }

  // Tout ce qu'il faut pour le premier écran, en une réponse. wait : données relues.
  async function boot({ wait = false } = {}) {
    const [value, next] = await Promise.all([tracked({ stale: !wait }), upNext({ wait })]);
    return { tracked: value, upNext: next };
  }

  // Note de 1 à 10 (null : retirée). Le titre est ajouté au suivi s'il n'y est pas.
  async function rate(type, source, id, score) {
    if (!(keyOf(type, source, id) in await tracked())) await add(type, source, id, 0, 'note');
    await yt.api('PATCH', `media/${type}/${source}/${id}/`, { score });
    touch();
  }

  // Activité récente : épisodes vus, films vus, progression animé / manga.
  async function activity(limit = 40) {
    const [lib] = await Promise.all([library(), loadWatchLog()]);
    const out = [];
    for (const r of watchLog?.recent ?? []) {
      const m = lib.get(keyOf('tv', r.source, r.id));
      out.push({ kind: 'episode', type: 'tv', source: r.source, id: r.id, title: m?.item?.title ?? r.title,
        image: m?.item?.image ?? null, season: r.season, episode: r.episode, date: r.date });
    }
    for (const m of lib.values()) {
      const it = m.item;
      const base = { type: it.media_type, source: it.source, id: String(it.media_id), title: it.title, image: it.image };
      if (it.media_type === 'movie' && m.status === 3 && m.end_date) out.push({ ...base, kind: 'movie', date: Date.parse(m.end_date) });
      if (['anime', 'manga'].includes(it.media_type) && m.progress && m.progressed_at) {
        out.push({ ...base, kind: 'progress', progress: m.progress, date: Date.parse(m.progressed_at) });
      }
    }
    return out.filter((x) => x.date).sort((a, b) => b.date - a.date).slice(0, limit);
  }

  // Où en est cet utilisateur sur un titre (pour « Vu par » sur les fiches).
  async function titleStatus(type, source, id) {
    const m = (await library()).get(keyOf(type, source, id));
    if (!m) return null;
    const out = { status: m.status ?? 0, progress: m.progress ?? 0, score: m.score ?? null };
    if (type === 'tv') {
      const seen = await watchedOf(source, id);
      out.episodes = seen.size;
      let last = null;
      for (const [k, v] of seen) if (!last || v.last > last.at) last = { k, at: v.last };
      if (last) {
        const [s, e] = last.k.split('/').map(Number);
        out.last = { season: s, episode: e };
      }
    }
    return out;
  }

  // Ajoute (ou fait avancer le statut d'un élément déjà suivi).
  async function add(type, source, id, status = 0, why = 'app') {
    const map = await tracked();
    const k = keyOf(type, source, id);
    log.info?.(`suivi ${k} → statut ${status} (${why}${k in map ? `, avant ${map[k]}` : ', nouveau'})`);
    if (k in map) {
      if (status !== map[k]) await yt.api('PATCH', `media/${type}/${source}/${id}/`, { status });
    } else {
      // « progress » est obligatoire dans les formulaires Yamtrack (sauf séries).
      await yt.api('POST', `media/${type}/`, { source, media_id: String(id), status, progress: 0 });
    }
    touch();
    return { key: k, status };
  }

  // Première coche d'un élément pas commencé : l'ajoute / le passe « En cours ».
  async function ensureStarted(type, source, id) {
    const map = await tracked();
    const k = keyOf(type, source, id);
    if (!(k in map)) await add(type, source, id, 1, 'première coche');
    else if (map[k] === 0 || map[k] === 2) {
      await yt.api('PATCH', `media/${type}/${source}/${id}/`, { status: 1 });
      touch();
    }
  }

  // ---------- Manga : chapitres disponibles en français ----------
  async function frChapters(source, id, title, progress) {
    if (!mangadex) return null;
    try {
      const fr = await mangadex.latestFr(source, id, title);
      if (!fr) return null;
      return { latest: fr.chapter, unread: Math.max(0, Math.floor(fr.chapter) - (progress ?? 0)), url: fr.url };
    } catch (err) {
      log.warn?.(`MangaDex ${title} : ${err.message}`);
      return null;
    }
  }

  // ---------- Fiche complète ----------
  async function details(type, source, id) {
    // Yamtrack et TMDB en parallèle (avant : l'un après l'autre).
    const tmdbP = source === 'tmdb'
      ? tmdb.details(type, id).catch((err) => { log.warn?.(`TMDB ${type}/${id} : ${err.message}`); return null; })
      : Promise.resolve(null);
    const y = await yt.api('GET', `media/${type}/${source}/${id}/`);
    const cons = y.consumptions?.[0] ?? {};
    const out = {
      key: keyOf(type, source, id), type, source, id: String(id),
      title: y.title, image: y.image, synopsis: y.synopsis || null, genres: y.genres ?? [],
      score: y.score ?? null, maxProgress: y.max_progress ?? null, sourceUrl: y.source_url ?? null,
      details: y.details ?? {},
      tracked: Boolean(y.tracked), status: y.tracked ? cons.status ?? 0 : null, progress: cons.progress ?? 0,
      myScore: cons.score ?? null, notes: cons.notes || null, endDate: cons.end_date ?? null,
      link: links.data[keyOf(type, source, id)] ?? null,
      tmdb: null, similar: [], fr: null,
    };
    out.tmdb = await tmdbP;
    if (out.tmdb?.similar?.length) out.similar = out.tmdb.similar;
    else {
      try {
        out.similar = ((await yt.api('GET', `media/${type}/${source}/${id}/recommendations/`)) ?? [])
          .slice(0, 20).map((r) => ({ type: r.media_type, source: r.source, id: String(r.media_id), title: r.title, image: r.image }));
      } catch { /* pas de recommandations */ }
    }
    if (type === 'manga') out.fr = await frChapters(source, id, y.title, out.progress);
    out.age = out.tmdb?.age ?? null;
    if (!out.age && source === 'mal' && ages) out.age = await ages.forMal(type, id).catch(() => null);
    return out;
  }

  // Épisodes d'une saison : état Yamtrack + titres / résumés FR de TMDB.
  async function episodes(source, id, season) {
    const [eps, fr, seen] = await Promise.all([
      yt.apiAll(`media/tv/${source}/${id}/${season}/episodes/`, 200),
      source === 'tmdb' ? tmdb.season(id, season).catch(() => null) : null,
      watchedOf(source, id),
    ]);
    const frBy = new Map((fr ?? []).map((e) => [e.episode, e]));
    return eps.map((e) => {
      const n = e.item.episode_number;
      const f = frBy.get(n) ?? {};
      return {
        episode: n, name: f.name || e.item.title, overview: f.overview ?? null, still: f.still ?? e.item.image,
        runtime: f.runtime ?? null, airDate: f.airDate ?? null,
        watched: seen.has(`${season}/${n}`), views: seen.get(`${season}/${n}`)?.count ?? 0,
      };
    }).sort((a, b) => a.episode - b.episode);
  }

  // ---------- Saisons : compteurs vus / total ----------
  const isFuture = (d) => d && new Date(d) > new Date();

  async function seasonsSummary(source, id) {
    const k = keyOf('tv', source, id);
    const hit = seasonsCache.get(k);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
    // Rapide (TMDB) : une seule réponse donne les saisons et leur nombre d'épisodes ; les
    // épisodes vus viennent du journal en mémoire. Seule la saison en cours de diffusion
    // est détaillée (épisodes déjà sortis). Avant : chaque saison demandée à Yamtrack.
    if (source === 'tmdb' && tmdb?.enabled) {
      try {
        const [t, seen] = await Promise.all([tmdb.details('tv', id), watchedOf(source, id)]);
        if (t?.seasonList?.length) {
          const today = new Date();
          const list = [];
          for (const x of t.seasonList) {
            let aired = x.airDate && new Date(x.airDate) <= today ? x.count : 0;
            if (t.lastAired && x.season === t.lastAired.season) {
              const eps = await tmdb.season(id, x.season).catch(() => null);
              if (eps) aired = eps.filter((e) => !isFuture(e.airDate)).length;
            } else if (t.lastAired && x.season > t.lastAired.season && x.season !== 0) aired = 0;
            const watched = [...seen.keys()].filter((k) => k.startsWith(`${x.season}/`)).length;
            list.push({ season: x.season, title: x.title, total: x.count, aired, watched: Math.min(watched, x.count || watched) });
          }
          list.sort((a, b) => (a.season || 999) - (b.season || 999));
          seasonsCache.set(k, { at: Date.now(), value: list });
          return list;
        }
      } catch (err) {
        log.warn?.(`saisons TMDB ${id} : ${err.message}`);
      }
    }
    const list = (await yt.apiAll(`media/tv/${source}/${id}/seasons/`))
      .map((x) => ({ season: x.item.season_number, title: x.item.title, tracked: Boolean(x.tracked) }))
      .filter((x) => Number.isInteger(x.season))
      .sort((a, b) => (a.season || 999) - (b.season || 999));
    await pool(list, 3, async (row) => {
      try {
        const eps = await episodes(source, id, row.season);
        row.total = eps.length;
        row.watched = eps.filter((e) => e.watched).length;
        row.aired = eps.filter((e) => !isFuture(e.airDate)).length;
      } catch (err) {
        log.warn?.(`saison ${row.season} : ${err.message}`);
      }
    });
    seasonsCache.set(k, { at: Date.now(), value: list });
    return list;
  }

  // Épisodes sortis et pas vus avant S/E (saisons 1..S, hors spéciaux),
  // ou toute la saison S si episode est null.
  async function unwatchedBefore(source, id, season, episode) {
    const seasons = (await seasonsSummary(source, id)).map((x) => x.season)
      .filter((n) => n > 0 && n <= season);
    if (season === 0) seasons.push(0);
    const out = [];
    for (const s of seasons.sort((a, b) => a - b)) {
      if (episode === null && s !== season) continue;
      const eps = await episodes(source, id, s);
      for (const e of eps) {
        if (e.watched || isFuture(e.airDate)) continue;
        if (episode !== null && s === season && e.episode >= episode) continue;
        out.push({ season: s, episode: e.episode });
      }
    }
    return out;
  }

  async function watchMany(source, id, list) {
    let done = 0;
    const failed = [];
    for (const { season, episode } of list) {
      let ok = false;
      for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
        try {
          await watchEpisode(source, id, season, episode);
          ok = true;
        } catch (err) {
          log.warn?.(`coche S${season}E${episode} de tv/${source}/${id} (essai ${attempt}/3) : ${err.message}`);
          await new Promise((r) => setTimeout(r, 400 * attempt));
        }
      }
      if (ok) done++; else failed.push(`S${season}E${episode}`);
    }
    log.info?.(`tv/${source}/${id} : ${done} épisode(s) cochés en série${failed.length ? `, échecs : ${failed.join(' ')}` : ''}`);
    return { done, failed };
  }

  // Import d'un historique (Netflix) validé : coche les épisodes pas encore vus, à leur date
  // de visionnage, et marque les films vus. Un épisode déjà coché n'est pas recoché.
  async function importWatched(items, onProgress = () => {}) {
    const total = items.reduce((n, it) => n + (it.type === 'movie' ? 1 : it.episodes.length), 0);
    let step = 0;
    let done = 0;
    let skipped = 0;
    const failed = [];
    const map = await tracked();
    for (const it of items) {
      if (it.type === 'movie') {
        try {
          if (map[keyOf('movie', it.source, it.id)] === 3) skipped++;
          else { await add('movie', it.source, it.id, 3, 'import netflix'); done++; }
        } catch (err) {
          log.warn?.(`import movie/${it.source}/${it.id} : ${err.message}`);
          failed.push(it.title);
        }
        onProgress(++step, total);
        continue;
      }
      const seen = await watchedOf(it.source, it.id).catch(() => new Map());
      const eps = [...it.episodes].sort((x, y) => x.date.localeCompare(y.date) || x.season - y.season || x.episode - y.episode);
      for (const e of eps) {
        if (seen.has(`${e.season}/${e.episode}`)) skipped++;
        else {
          let ok = false;
          for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
            try {
              await watchEpisode(it.source, it.id, e.season, e.episode, new Date(`${e.date}T20:00:00`).getTime());
              ok = true;
            } catch (err) {
              log.warn?.(`import tv/${it.source}/${it.id} S${e.season}E${e.episode} (essai ${attempt}/2) : ${err.message}`);
            }
          }
          if (ok) done++; else failed.push(`${it.title} S${e.season}É${e.episode}`);
        }
        onProgress(++step, total);
      }
    }
    touch();
    log.info?.(`import : ${done} ajout(s), ${skipped} déjà vu(s), ${failed.length} échec(s)`);
    return { done, skipped, failed };
  }

  // Retire un titre de Yamtrack (et tout son historique).
  async function remove(type, source, id) {
    await yt.api('DELETE', `media/${type}/${source}/${id}/`);
    touch();
    if (type === 'tv') { watchLog = null; forget(source, id); }
    delete c.activity[keyOf(type, source, id)];
    cache.save();
  }

  // Saison : retire UN visionnage de chaque épisode vu (comme « retirer » sur un épisode :
  // vu 3 fois → 2 fois ; vu 1 fois → plus vu).
  async function unwatchSeason(source, id, season) {
    const eps = (await episodes(source, id, season)).filter((e) => e.watched);
    let done = 0;
    const failed = [];
    for (const e of eps) {
      try {
        await unwatchEpisode(source, id, season, e.episode);
        done++;
      } catch (err) {
        log.warn?.(`décoche S${season}E${e.episode} de tv/${source}/${id} : ${err.message}`);
        failed.push(`S${season}E${e.episode}`);
      }
    }
    forget(source, id);
    log.info?.(`tv/${source}/${id} : saison ${season}, un visionnage retiré sur ${done} épisodes`);
    return { done, failed };
  }

  // Saison revue : un visionnage de plus pour chaque épisode sorti.
  async function rewatchSeason(source, id, season) {
    const eps = (await episodes(source, id, season)).filter((e) => !isFuture(e.airDate));
    return watchMany(source, id, eps.map((e) => ({ season, episode: e.episode })));
  }

  // ---------- Épisodes à venir (calendrier Yamtrack) ----------
  async function upcoming(days = 60) {
    const day = (d) => d.toISOString().slice(0, 10);
    const start = new Date();
    const end = new Date(Date.now() + days * DAY);
    const events = await yt.apiAll(`calendar/?start_date=${day(start)}&end_date=${day(end)}`, 200);
    const now = Date.now() - 6 * 3_600_000;
    return events
      .filter((e) => e.item && Date.parse(e.datetime) >= now)
      .map((e) => {
        const it = e.item;
        const type = it.media_type === 'season' || it.media_type === 'episode' ? 'tv' : it.media_type;
        return {
          date: e.datetime, type, source: it.source, id: String(it.media_id), title: it.title, image: it.image,
          season: it.season_number ?? null, number: e.content_number ?? it.episode_number ?? null,
        };
      })
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  }

  // ---------- Pour vous ----------
  async function forYou() {
    if (forYouCache && Date.now() - forYouCache.at < 12 * 3_600_000) return forYouCache.value;
    const all = [...(await library()).values()];
    const map = await tracked();
    const when = (m) => Date.parse(m.end_date ?? m.created_at ?? 0) || 0;
    const seeds = all
      .filter((m) => ['tv', 'movie', 'anime', 'manga'].includes(m.item?.media_type))
      .filter((m) => (m.score ?? 0) >= 7 || m.status === 3 || m.status === 1)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || when(b) - when(a))
      .slice(0, 15);
    const tally = new Map();
    await pool(seeds, 4, async (m) => {
      const it = m.item;
      let recs = [];
      try { recs = (await yt.api('GET', `media/${it.media_type}/${it.source}/${it.media_id}/recommendations/`)) ?? []; } catch { return; }
      const weight = 1 + Math.max(0, (m.score ?? 7) - 7) / 3;
      for (const r of recs.slice(0, 15)) {
        const k = keyOf(r.media_type, r.source, r.media_id);
        if (k in map) continue;
        const row = tally.get(k) ?? { type: r.media_type, source: r.source, id: String(r.media_id), title: r.title, image: r.image, score: 0, because: [] };
        row.score += weight;
        if (row.because.length < 2 && !row.because.includes(it.title)) row.because.push(it.title);
        tally.set(k, row);
      }
    });
    const value = [...tally.values()].sort((a, b) => b.score - a.score).slice(0, 80);
    forYouCache = { at: Date.now(), value };
    return value;
  }

  // ---------- Explorer ----------
  async function explore() {
    const safe = (p) => p.catch((err) => { log.warn?.(`Explorer : ${err.message}`); return []; });
    const [mine, tv, movie, anime, manga] = await Promise.all([
      safe(forYou()), safe(tmdb.trending('tv')), safe(tmdb.trending('movie')),
      safe(anilist.trending('ANIME')), safe(anilist.trending('MANGA')),
    ]);
    // La lecture (manga) n'est pas mélangée à la vidéo.
    return {
      tmdb: tmdb.enabled,
      forYou: mine.filter((x) => x.type !== 'manga').slice(0, 40),
      forYouManga: mine.filter((x) => x.type === 'manga').slice(0, 40),
      tv, movie, anime, manga,
    };
  }

  // ---------- Rangées d'Explorer (pages de 20 à 30 titres) ----------
  // kind : trending | genre | foryou ; type : tv | movie | anime | manga.
  async function shelf(kind, type, genre, page, mode = 'and') {
    if (kind === 'foryou') {
      const all = (await forYou()).filter((x) => (type === 'video' ? x.type !== 'manga' : x.type === type));
      const size = 20;
      return { items: all.slice((page - 1) * size, page * size), more: all.length > page * size };
    }
    if (kind === 'trending') {
      if (type === 'tv' || type === 'movie') return tmdb.trendingPage(type, page);
      return anilist.trendingPage(type === 'anime' ? 'ANIME' : 'MANGA', page);
    }
    if (kind === 'genre') {
      const keys = String(genre).split(',').filter((k) => GENRES.some((g) => g.key === k)).slice(0, 6);
      const filters = keys.map((k) => genreFilter(k, type));
      const one = (f) => (type === 'tv' || type === 'movie'
        ? tmdb.discover(type, f, page)
        : anilist.discoverFilter(type === 'anime' ? 'ANIME' : 'MANGA', f, page));
      if (!keys.length) return { items: [], more: false };
      // ET : tous les genres doivent exister pour ce type.
      if (mode !== 'or') return filters.every(Boolean) ? one(filters) : { items: [], more: false };
      // OU : une recherche par genre, résultats entremêlés sans doublon.
      const pages = await Promise.all(filters.filter(Boolean).map((f) => one([f]).catch(() => ({ items: [], more: false }))));
      const seen = new Set();
      const items = [];
      for (let i = 0; pages.some((p) => i < p.items.length); i++) {
        for (const p of pages) {
          const it = p.items[i];
          if (it && !seen.has(it.id)) { seen.add(it.id); items.push(it); }
        }
      }
      return { items, more: pages.some((p) => p.more) };
    }
    return { items: [], more: false };
  }

  // ---------- Parcourir par genre ----------
  async function genres() {
    const safe = (p) => p.catch(() => []);
    const [tv, movie] = await Promise.all([safe(tmdb.genres('tv')), safe(tmdb.genres('movie'))]);
    return { tv, movie, anime: anilist.genres(), manga: anilist.genres() };
  }

  async function discover(type, genre, page) {
    if (type === 'tv' || type === 'movie') return tmdb.discover(type, genre, page);
    return anilist.discover(type === 'anime' ? 'ANIME' : 'MANGA', genre, page);
  }

  return {
    upNext, refreshCard, showNext, watchEpisode, unwatchEpisode, setProgress, stats,
    boot, shelfOf, rate, tracked, add, details, episodes, forYou, explore, touch,
    seasonsSummary, unwatchedBefore, watchMany, upcoming, genres, discover, shelf, genreList,
    remove, unwatchSeason, rewatchSeason, tvStatus, activity, titleStatus, importWatched,
  };
}
