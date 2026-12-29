// Sources externes : TMDB (où regarder, résumés FR, sagas, tendances),
// MangaDex (chapitres disponibles en français), AniList (animés / manga populaires).

const UA = 'sagatime (interface pour Yamtrack)';

// Adresses remplaçables (démonstration et tests, sans Internet).
const TMDB_API = process.env.TMDB_API_URL ?? 'https://api.themoviedb.org/3';
const TMDB_IMG = process.env.TMDB_IMAGE_URL ?? 'https://image.tmdb.org/t/p/';
const ANILIST_API = process.env.ANILIST_API_URL ?? 'https://graphql.anilist.co';
const MANGADEX_API = process.env.MANGADEX_API_URL ?? 'https://api.mangadex.org';
const JIKAN_API = process.env.JIKAN_API_URL ?? 'https://api.jikan.moe/v4';
const PAYS = (process.env.WATCH_REGION ?? 'FR').toUpperCase(); // « Où regarder »

// Cache mémoire avec durée de vie ; les promesses en cours sont partagées.
function ttlCache() {
  const m = new Map();
  return async (key, ttlMs, fn) => {
    const hit = m.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = fn();
    m.set(key, { at: Date.now(), value });
    try {
      return await value;
    } catch (err) {
      m.delete(key);
      throw err;
    }
  };
}

async function getJson(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, Accept: 'application/json', ...init.headers }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} : HTTP ${res.status}`);
  return res.json();
}

const HOUR = 3_600_000;

// Classification d'âge : { label, level (0 = tous publics), source }.
// France (CSA) : U / TP → Tous publics, 10 / 12 / 16 / 18 → -10…-18. Sinon, États-Unis.
const US = { G: 0, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, PG: 10, 'TV-PG': 10, 'PG-13': 13, 'TV-14': 14, R: 17, 'TV-MA': 17, 'NC-17': 18 };
function ageLabel(cert, country) {
  const c = String(cert ?? '').trim();
  if (!c) return null;
  if (country === 'FR') {
    if (/^(U|TP|0|Tous publics)$/i.test(c)) return { label: 'Tous publics', level: 0, source: 'CSA' };
    const n = parseInt(c.replace(/\D/g, ''), 10);
    return Number.isFinite(n) ? { label: `-${n}`, level: n, source: 'CSA' } : null;
  }
  if (c in US) return { label: US[c] ? `${US[c]}+` : 'Tous publics', level: US[c], source: `US ${c}` };
  return null;
}
function ageFromTmdb(type, d) {
  const pick = (country) => {
    if (type === 'movie') {
      const rel = (d.release_dates?.results ?? []).find((r) => r.iso_3166_1 === country);
      const cert = (rel?.release_dates ?? []).map((x) => x.certification).find(Boolean);
      return ageLabel(cert, country);
    }
    const r = (d.content_ratings?.results ?? []).find((x) => x.iso_3166_1 === country);
    return ageLabel(r?.rating, country);
  };
  return pick('FR') ?? pick('US');
}
const IMG = TMDB_IMG;
const year = (d) => (d ? String(d).slice(0, 4) : null);

// ---------------- TMDB ----------------
export function createTmdb(key) {
  const cache = ttlCache();
  const enabled = Boolean(key);
  const v4 = key && key.length > 40; // jeton « lecture » v4, sinon clé v3

  async function tmdb(path, params = {}, ttl = 12 * HOUR) {
    if (!enabled) return null;
    const q = new URLSearchParams({ language: 'fr-FR', ...params });
    if (!v4) q.set('api_key', key);
    const url = `${TMDB_API}/${path}?${q}`;
    return cache(url, ttl, () => getJson(url, v4 ? { headers: { Authorization: `Bearer ${key}` } } : {}));
  }

  const card = (type, r) => ({
    type, source: 'tmdb', id: String(r.id), title: r.title ?? r.name,
    image: r.poster_path ? `${IMG}w342${r.poster_path}` : null,
    year: year(r.release_date ?? r.first_air_date),
  });

  function providers(wp) {
    const fr = wp?.results?.[PAYS];
    if (!fr) return null;
    const list = (arr) => (arr ?? []).sort((a, b) => a.display_priority - b.display_priority)
      .map((p) => ({ name: p.provider_name, logo: p.logo_path ? `${IMG}w92${p.logo_path}` : null }));
    const out = { link: fr.link ?? null, stream: list(fr.flatrate), free: list([...(fr.free ?? []), ...(fr.ads ?? [])]), rent: list(fr.rent), buy: list(fr.buy) };
    return out.stream.length || out.free.length || out.rent.length || out.buy.length ? out : null;
  }

  function trailer(videos) {
    const v = (videos?.results ?? []).find((x) => x.site === 'YouTube' && x.type === 'Trailer')
      ?? (videos?.results ?? []).find((x) => x.site === 'YouTube');
    return v ? `https://www.youtube.com/watch?v=${encodeURIComponent(v.key)}` : null;
  }

  async function details(type, id) {
    if (!enabled || !['tv', 'movie'].includes(type)) return null;
    const d = await tmdb(`${type}/${id}`, {
      append_to_response: `recommendations,watch/providers,videos,${type === 'movie' ? 'release_dates' : 'content_ratings'}`,
      include_video_language: 'fr,en',
    });
    if (!d) return null;
    const out = {
      overview: d.overview || null,
      tagline: d.tagline || null,
      backdrop: d.backdrop_path ? `${IMG}w780${d.backdrop_path}` : null,
      genres: (d.genres ?? []).map((g) => g.name),
      vote: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
      providers: providers(d['watch/providers']),
      trailer: trailer(d.videos),
      age: ageFromTmdb(type, d),
      similar: (d.recommendations?.results ?? []).slice(0, 20).map((r) => card(type, r)),
    };
    if (type === 'tv') {
      Object.assign(out, {
        seasons: d.number_of_seasons ?? null,
        episodes: d.number_of_episodes ?? null,
        // Saisons (nombre d'épisodes, date) et dernier épisode diffusé : compteurs sans
        // demander chaque saison à Yamtrack.
        seasonList: (d.seasons ?? []).map((x) => ({
          season: x.season_number, title: x.name, count: x.episode_count ?? 0, airDate: x.air_date ?? null,
        })),
        lastAired: d.last_episode_to_air ? {
          season: d.last_episode_to_air.season_number, episode: d.last_episode_to_air.episode_number,
        } : null,
        networks: (d.networks ?? []).map((n) => n.name),
        runtime: d.episode_run_time?.[0] ?? null,
        status: d.status ?? null,
        firstYear: year(d.first_air_date),
        lastYear: d.in_production ? null : year(d.last_air_date),
        nextEpisode: d.next_episode_to_air ? {
          season: d.next_episode_to_air.season_number, episode: d.next_episode_to_air.episode_number,
          airDate: d.next_episode_to_air.air_date,
        } : null,
      });
    } else {
      Object.assign(out, {
        runtime: d.runtime ?? null,
        releaseDate: d.release_date ?? null,
        collection: null,
      });
      if (d.belongs_to_collection?.id) {
        try {
          const c = await tmdb(`collection/${d.belongs_to_collection.id}`);
          out.collection = {
            name: c.name,
            parts: (c.parts ?? []).sort((a, b) => String(a.release_date || '9999').localeCompare(String(b.release_date || '9999')))
              .map((r) => card('movie', r)),
          };
        } catch { /* saga indisponible */ }
      }
    }
    return out;
  }

  async function season(id, n, language = 'fr-FR') {
    if (!enabled) return null;
    const s = await tmdb(`tv/${id}/season/${n}`, { language }, 6 * HOUR);
    return (s?.episodes ?? []).map((e) => ({
      episode: e.episode_number, name: e.name, overview: e.overview || null,
      still: e.still_path ? `${IMG}w300${e.still_path}` : null, runtime: e.runtime ?? null, airDate: e.air_date ?? null,
    }));
  }

  async function trending(type) {
    if (!enabled) return [];
    const pages = await Promise.all([1, 2].map((page) => tmdb(`trending/${type}/week`, { page: String(page) }, 3 * HOUR)));
    const seen = new Set();
    return pages.flatMap((r) => r?.results ?? []).filter((x) => !seen.has(x.id) && seen.add(x.id)).map((x) => card(type, x));
  }

  async function genres(type) {
    if (!enabled) return [];
    const r = await tmdb(`genre/${type}/list`, {}, 24 * HOUR);
    return (r?.genres ?? []).map((g) => ({ id: String(g.id), name: g.name }));
  }

  // Une page de tendances (20 titres).
  async function trendingPage(type, page = 1) {
    if (!enabled) return { items: [], more: false };
    const r = await tmdb(`trending/${type}/week`, { page: String(page) }, 3 * HOUR);
    return { items: (r?.results ?? []).map((x) => card(type, x)), more: (r?.page ?? 1) < Math.min(r?.total_pages ?? 1, 25) };
  }

  // Titres populaires ayant TOUS les genres (« g:<id> ») et mots-clés (« k:<id> ») donnés, 20 par page.
  async function discover(type, filters, page = 1) {
    const list = [].concat(filters);
    if (!enabled || !list.length || !list.every((f) => /^[gk]:\d+$/.test(f))) return { items: [], more: false };
    const ids = (m) => list.filter((f) => f[0] === m).map((f) => f.slice(2)).join(',');
    const params = { sort_by: 'popularity.desc', page: String(page), 'vote_count.gte': type === 'movie' ? '100' : '30', include_adult: 'false' };
    if (ids('g')) params.with_genres = ids('g');
    if (ids('k')) params.with_keywords = ids('k');
    const r = await tmdb(`discover/${type}`, params, 6 * HOUR);
    return { items: (r?.results ?? []).map((x) => card(type, x)), more: (r?.page ?? 1) < Math.min(r?.total_pages ?? 1, 50) };
  }

  // Recherche par titre (import Netflix) : 5 premiers résultats.
  async function search(type, query) {
    if (!enabled || !['tv', 'movie'].includes(type) || !String(query ?? '').trim()) return [];
    const r = await tmdb(`search/${type}`, { query: String(query).slice(0, 200), include_adult: 'false' }, 24 * HOUR);
    return (r?.results ?? []).slice(0, 5).map((x) => ({
      ...card(type, x), original: x.original_title ?? x.original_name ?? null,
    }));
  }

  return { enabled, details, season, search, trending, trendingPage, genres, discover };
}

// ---------------- MangaDex (chapitres FR) ----------------
export function createMangadex() {
  const cache = ttlCache();
  const api = MANGADEX_API;

  // Retrouve le manga MangaDex correspondant à l'entrée Yamtrack (lien MAL ou MangaUpdates).
  async function find(source, id, title) {
    const q = new URLSearchParams({ title, limit: '10' });
    const r = await getJson(`${api}/manga?${q}`);
    const list = r?.data ?? [];
    const byLink = list.find((m) => {
      const l = m.attributes?.links ?? {};
      return (source === 'mal' && String(l.mal) === String(id)) || (source === 'mangaupdates' && String(l.mu) === String(id));
    });
    if (byLink) return byLink.id;
    const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const exact = list.find((m) => Object.values(m.attributes?.title ?? {}).some((t) => norm(t) === norm(title)));
    return exact?.id ?? null;
  }

  // Dernier chapitre disponible en français (nombre), ou null.
  async function latestFr(source, id, title) {
    return cache(`fr:${source}/${id}`, 6 * HOUR, async () => {
      const mdId = await find(source, id, title);
      if (!mdId) return null;
      const agg = await getJson(`${api}/manga/${mdId}/aggregate?translatedLanguage[]=fr`);
      let max = null;
      for (const vol of Object.values(agg?.volumes ?? {})) {
        for (const ch of Object.values(vol.chapters ?? {})) {
          const n = parseFloat(ch.chapter);
          if (Number.isFinite(n) && (max === null || n > max)) max = n;
        }
      }
      return max === null ? null : { chapter: max, url: `https://mangadex.org/title/${mdId}` };
    });
  }

  return { latestFr };
}

// ---------------- Classification animés / manga ----------------
// Animés : classification MAL via Jikan (API publique) ; repli : indicateur « adulte » d'AniList.
export function createAgeRatings() {
  const cache = ttlCache();
  const MAL = [
    [/^Rx/, { label: '18+', level: 18 }], [/^R\+/, { label: '17+', level: 17 }], [/^R /, { label: '17+', level: 17 }],
    [/^PG-13/, { label: '13+', level: 13 }], [/^PG/, { label: 'Tous publics', level: 0 }], [/^G/, { label: 'Tous publics', level: 0 }],
  ];
  async function anilistAdult(kind, malId) {
    const r = await getJson(ANILIST_API, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `query { Media(idMal: ${Number(malId)}, type: ${kind}) { isAdult } }` }),
    });
    const adult = r?.data?.Media?.isAdult;
    return adult === true ? { label: '18+', level: 18, source: 'AniList' } : null;
  }
  async function forMal(type, malId) {
    if (!/^\d+$/.test(String(malId))) return null;
    return cache(`age:${type}:${malId}`, 7 * 24 * HOUR, async () => {
      if (type === 'anime') {
        try {
          const r = await getJson(`${JIKAN_API}/anime/${malId}`);
          const rating = r?.data?.rating ?? '';
          const hit = MAL.find(([re]) => re.test(rating));
          if (hit) return { ...hit[1], source: `MAL ${rating.split(' - ')[0]}` };
        } catch { /* Jikan indisponible : repli AniList */ }
      }
      return anilistAdult(type === 'anime' ? 'ANIME' : 'MANGA', malId).catch(() => null);
    });
  }
  return { forMal };
}

// ---------------- AniList (populaires) ----------------
export function createAnilist() {
  const cache = ttlCache();
  async function trending(kind) { // 'ANIME' | 'MANGA'
    return cache(`trend:${kind}`, 3 * HOUR, async () => {
      const query = `query { Page(perPage: 50) { media(type: ${kind}, sort: TRENDING_DESC, isAdult: false) {
        idMal title { romaji english } coverImage { large } startDate { year } } } }`;
      const r = await getJson(ANILIST_API, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
      });
      const type = kind === 'ANIME' ? 'anime' : 'manga';
      return (r?.data?.Page?.media ?? []).filter((m) => m.idMal).map((m) => ({
        type, source: 'mal', id: String(m.idMal), title: m.title.english || m.title.romaji,
        image: m.coverImage?.large ?? null, year: m.startDate?.year ? String(m.startDate.year) : null,
      }));
    });
  }
  async function trendingPage(kind, page = 1) {
    return cache(`trendp:${kind}:${page}`, 3 * HOUR, () => anilistPage(kind, 'TRENDING_DESC', '', page));
  }

  async function anilistPage(kind, sort, filter, page) {
    const query = `query { Page(page: ${Number(page)}, perPage: 30) { pageInfo { hasNextPage }
      media(type: ${kind}, sort: ${sort}, isAdult: false${filter ? `, ${filter}` : ''}) {
      idMal title { romaji english } coverImage { large } startDate { year } } } }`;
    const r = await getJson(ANILIST_API, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
    });
    const type = kind === 'ANIME' ? 'anime' : 'manga';
    const items = (r?.data?.Page?.media ?? []).filter((m) => m.idMal).map((m) => ({
      type, source: 'mal', id: String(m.idMal), title: m.title.english || m.title.romaji,
      image: m.coverImage?.large ?? null, year: m.startDate?.year ? String(m.startDate.year) : null,
    }));
    return { items, more: Boolean(r?.data?.Page?.pageInfo?.hasNextPage) && page < 30 };
  }

  // Titres ayant TOUS les genres (« g:<nom> ») et thèmes (« t:<nom> ») donnés (genre_in et
  // tag_in d'AniList exigent tous les éléments, vérifié le 2026-11-06).
  async function discoverFilter(kind, filters, page = 1) {
    const list = [].concat(filters);
    if (!list.length || !list.every((f) => /^[gt]:[A-Za-z -]{1,30}$/.test(f))) return { items: [], more: false };
    const vals = (m) => list.filter((f) => f[0] === m).map((f) => `"${f.slice(2)}"`);
    const parts = [];
    if (vals('g').length) parts.push(`genre_in: [${vals('g').join(',')}]`);
    if (vals('t').length) parts.push(`tag_in: [${vals('t').join(',')}]`);
    return cache(`discf:${kind}:${list.join('|')}:${page}`, 6 * HOUR, () => anilistPage(kind, 'POPULARITY_DESC', parts.join(', '), page));
  }

  // Genres AniList (et un thème « tag ») avec libellé français.
  const GENRES = [
    ['g:Action', 'Action'], ['g:Adventure', 'Aventure'], ['g:Comedy', 'Comédie'], ['g:Drama', 'Drame'],
    ['g:Fantasy', 'Fantastique'], ['t:Martial Arts', 'Arts martiaux'], ['t:Isekai', 'Isekai'],
    ['g:Horror', 'Horreur'], ['g:Mystery', 'Mystère'], ['g:Psychological', 'Psychologique'], ['g:Romance', 'Romance'],
    ['g:Sci-Fi', 'Science-fiction'], ['g:Slice of Life', 'Tranche de vie'], ['g:Sports', 'Sport'],
    ['g:Supernatural', 'Surnaturel'], ['g:Thriller', 'Thriller'], ['g:Mecha', 'Mecha'], ['t:School', 'École'],
    ['t:Revenge', 'Vengeance'], ['t:Survival', 'Survie'],
  ];
  const genres = () => GENRES.map(([id, name]) => ({ id, name }));

  async function discover(kind, genre, page = 1) {
    const found = GENRES.find(([id]) => id === genre);
    if (!found) return { items: [], more: false };
    const [mode, value] = [genre.slice(0, 1), genre.slice(2)];
    const filter = mode === 't' ? `tag_in: ["${value}"]` : `genre_in: ["${value}"]`;
    return cache(`disc:${kind}:${genre}:${page}`, 6 * HOUR, async () => {
      const query = `query { Page(page: ${Number(page)}, perPage: 30) { pageInfo { hasNextPage }
        media(type: ${kind}, sort: POPULARITY_DESC, isAdult: false, ${filter}) {
        idMal title { romaji english } coverImage { large } startDate { year } } } }`;
      const r = await getJson(ANILIST_API, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
      });
      const type = kind === 'ANIME' ? 'anime' : 'manga';
      const items = (r?.data?.Page?.media ?? []).filter((m) => m.idMal).map((m) => ({
        type, source: 'mal', id: String(m.idMal), title: m.title.english || m.title.romaji,
        image: m.coverImage?.large ?? null, year: m.startDate?.year ? String(m.startDate.year) : null,
      }));
      return { items, more: Boolean(r?.data?.Page?.pageInfo?.hasNextPage) && page < 30 };
    });
  }

  return { trending, trendingPage, genres, discover, discoverFilter };
}
