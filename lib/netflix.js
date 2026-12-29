// Import de l'« Activité de visionnage » Netflix (CSV « Title,Date »).
// Netflix ne donne que le titre affiché et le jour : « Série: Saison 2: Titre de l'épisode »,
// « Série: Partie 4: … », « Série: Mini-série: Épisode 9 », « Film ». L'analyse regroupe les
// lignes par série, retrouve chaque série / film dans TMDB, puis chaque épisode par son titre
// (français ou anglais) ou son numéro. Rien n'est coché sans validation de l'aperçu.

// ---------- Lecture du CSV ----------
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// « 11/6/26 » (mois/jour/année, format du fichier Netflix) → « 2026-11-06 ».
function isoDate(d) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(String(d ?? '').trim());
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const mo = Number(m[1]);
  const da = Number(m[2]);
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
}

const clean = (t) => String(t ?? '').replace(/[  \s]+/g, ' ').trim();

// Comparaison de titres : minuscules, sans accents ni ponctuation.
export const norm = (t) => clean(t).normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[’`]/g, "'").replace(/&/g, ' et ').replace(/[^a-z0-9]+/g, ' ').trim();

// Segment « saison » : Saison 2, Season 2, Partie 4, Volume 3, Niveau 2, 2nd Saison, Mini-série…
function seasonOf(seg) {
  const s = clean(seg);
  let m = /^(?:saison|season|partie|part|volume|vol\.?|niveau|livre|book|collection|s[ée]rie)\s*(\d+)$/i.exec(s);
  if (m) return Number(m[1]);
  m = /^(\d+)\s*(?:e|ème|eme|er|re|ère|nd|rd|th|st)?\s+(?:saison|season)$/i.exec(s);
  if (m) return Number(m[1]);
  if (/^(?:mini-?s[ée]rie|s[ée]rie limit[ée]e|limited series)$/i.test(s)) return 1;
  return null;
}
// « Épisode 9 », « Episode 12 », « Chapitre 8 » → numéro.
const ROMAN = { i: 1, v: 5, x: 10, l: 50 };
function roman(t) {
  if (!/^[ivxl]+$/i.test(t)) return null;
  let n = 0;
  const d = t.toLowerCase().split('').map((c) => ROMAN[c]);
  d.forEach((v, i) => { n += v < (d[i + 1] ?? 0) ? -v : v; });
  return n || null;
}
// « Épisode 9 », « Episode 12 », « Chapitre 8 », « Épisode V » → numéro (exact = rien après).
function numberOf(label, exact = true) {
  const m = (exact ? /^(?:[ée]pisode|ep\.?|[ée]p\.?|chapitre|chapter)\s*(\d+|[ivxl]+)$/i
    : /^(?:[ée]pisode|ep\.?|[ée]p\.?|chapitre|chapter)\s*(\d+|[ivxl]+)\b/i).exec(clean(label));
  if (!m) return null;
  return /^\d+$/.test(m[1]) ? Number(m[1]) : roman(m[1]);
}

// Lignes → groupes (séries ou titres isolés à résoudre).
export function analyze(text) {
  const table = parseCsv(text);
  const head = (table[0] ?? []).map((h) => clean(h).toLowerCase());
  const ti = head.indexOf('title');
  const di = head.indexOf('date');
  if (ti < 0 || di < 0) throw new Error('Fichier non reconnu : colonnes « Title » et « Date » attendues (Activité de visionnage Netflix)');
  const rows = [];
  let skipped = 0;
  for (const r of table.slice(1)) {
    const title = clean(r[ti]);
    const date = isoDate(r[di]);
    const segs = title.split(/\s*:\s+/).map(clean);
    // Ligne vide ou sans nom de série (« : Épisode 17 ») : inutilisable.
    if (!title || !segs[0] || !date) { if (r.length > 1 || title) skipped++; continue; }
    rows.push({ title, date, segs });
  }

  // Préfixes (1…n-1 segments) partagés par plusieurs lignes aux suites différentes : nom de série.
  const prefixes = new Map();
  for (const r of rows) {
    for (let k = 1; k < r.segs.length; k++) {
      const p = norm(r.segs.slice(0, k).join(': '));
      if (!prefixes.has(p)) prefixes.set(p, new Set());
      prefixes.get(p).add(norm(r.segs.slice(k).join(': ')));
    }
  }

  const groups = new Map();
  const put = (key, base) => {
    if (!groups.has(key)) groups.set(key, { ...base, rows: [] });
    return groups.get(key);
  };
  for (const r of rows) {
    const { segs } = r;
    const mi = segs.findIndex((s, i) => i > 0 && seasonOf(s) !== null);
    if (mi > 0) {
      // « Série: Saison N[: Partie M]: Épisode » : nom avant le premier repère de saison.
      let end = mi + 1;
      while (end < segs.length - 1 && seasonOf(segs[end]) !== null) end++;
      const name = segs.slice(0, mi).join(': ');
      const label = segs.slice(end).join(': ');
      put(`tv:${norm(name)}`, { kind: 'show', name }).rows.push({ season: seasonOf(segs[mi]), label, number: numberOf(label), date: r.date, title: r.title });
      continue;
    }
    let k = 0;
    for (let i = segs.length - 1; i >= 1; i--) {
      if ((prefixes.get(norm(segs.slice(0, i).join(': ')))?.size ?? 0) >= 2) { k = i; break; }
    }
    if (k) {
      const name = segs.slice(0, k).join(': ');
      const label = segs.slice(k).join(': ');
      put(`tv:${norm(name)}`, { kind: 'show', name }).rows.push({ season: null, label, number: numberOf(label), date: r.date, title: r.title });
    } else {
      // Titre isolé : film (« Interstellar », « Glass Onion : Une histoire… ») ou épisode unique.
      put(`one:${norm(r.title)}`, { kind: 'single', name: r.title, segs }).rows.push({ season: null, label: segs.slice(1).join(': '), number: numberOf(segs.slice(1).join(': ')), date: r.date, title: r.title });
    }
  }
  return { groups: [...groups.values()], lines: rows.length, skipped };
}

// ---------- Correspondance TMDB ----------
const pickBest = (results, query) => {
  const q = norm(query);
  const exact = results.find((r) => norm(r.title) === q || norm(r.original) === q);
  if (exact) return { ...exact, sure: true };
  return results[0] ? { ...results[0], sure: false } : null;
};

async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  }));
}

// Index des épisodes d'une série TMDB : titre normalisé → épisodes, numéro absolu → épisode.
async function episodeIndex(tmdb, id) {
  const d = await tmdb.details('tv', id);
  const seasons = (d?.seasonList ?? []).filter((s) => s.count > 0).sort((a, b) => a.season - b.season);
  const byName = new Map();
  const bySeason = new Map();
  const absolute = [];
  await pool(seasons, 3, async (s) => {
    const [fr, en] = await Promise.all([
      tmdb.season(id, s.season).catch(() => []),
      tmdb.season(id, s.season, 'en-US').catch(() => []),
    ]);
    bySeason.set(s.season, new Set([...(fr ?? []), ...(en ?? [])].map((e) => e.episode)));
    for (const e of [...(fr ?? []), ...(en ?? [])]) {
      const n = norm(e.name);
      if (!n || /^(episode|episodes?) \d+$/.test(n)) continue;
      if (!byName.has(n)) byName.set(n, []);
      const list = byName.get(n);
      if (!list.some((x) => x.season === s.season && x.episode === e.episode)) list.push({ season: s.season, episode: e.episode });
    }
  });
  for (const s of seasons) {
    if (s.season === 0) continue;
    for (const ep of [...(bySeason.get(s.season) ?? [])].sort((a, b) => a - b)) absolute.push({ season: s.season, episode: ep });
  }
  return { byName, bySeason, absolute, seasons: seasons.length };
}

function matchEpisode(idx, row) {
  const has = (s, e) => idx.bySeason.get(s)?.has(e);
  const byNumber = (num) => {
    if (row.season && has(row.season, num)) return { season: row.season, episode: num };
    if (!row.season) {
      // Numérotation continue (One Piece « Épisode 1155 ») : TMDB la garde parfois telle quelle.
      const big = [...idx.bySeason].find(([s, eps]) => s > 0 && eps.has(num) && num > 99);
      if (big) return { season: big[0], episode: num };
      if (idx.absolute[num - 1]) return idx.absolute[num - 1];
    }
    if (has(1, num)) return { season: 1, episode: num };
    return null;
  };
  if (row.number) {
    const hit = byNumber(row.number);
    if (hit) return hit;
  }
  const n = norm(row.label);
  if (!n) return null;
  let list = idx.byName.get(n);
  if (!list) {
    // Titre légèrement différent (« Chapitre 1 : … », ponctuation) : inclusion de l'un dans l'autre.
    if (n.length >= 6) {
      for (const [k, v] of idx.byName) {
        if (k.length >= 6 && (k.includes(n) || n.includes(k))) { list = v; break; }
      }
    }
  }
  if (!list?.length) {
    // « Épisode 5: En-cas / Sorbets » sans titre reconnu : le numéro du début.
    const num = numberOf(row.label, false);
    return num ? byNumber(num) : null;
  }
  return list.find((x) => x.season === row.season) ?? list.find((x) => x.season > 0) ?? list[0];
}

// Résout les groupes : { shows, movies, unmatched } (aperçu à valider).
export async function resolve(groups, tmdb, onProgress = () => {}) {
  const shows = new Map();
  const movies = new Map();
  const unmatched = [];
  let done = 0;

  const addShow = async (hit, name, rows) => {
    const key = String(hit.id);
    if (!shows.has(key)) {
      shows.set(key, { type: 'tv', source: 'tmdb', id: key, title: hit.title, year: hit.year, image: hit.image, sure: hit.sure, netflix: name, episodes: new Map(), unmatched: [] });
    }
    const show = shows.get(key);
    let idx = null;
    try { idx = await episodeIndex(tmdb, hit.id); } catch { /* sans liste d'épisodes */ }
    for (const r of rows) {
      const m = idx && matchEpisode(idx, r);
      if (!m) { show.unmatched.push(r.title); continue; }
      const k = `${m.season}/${m.episode}`;
      const prev = show.episodes.get(k);
      if (!prev || prev.date > r.date) show.episodes.set(k, { season: m.season, episode: m.episode, date: r.date });
    }
  };

  await pool(groups, 4, async (g) => {
    try {
      if (g.kind === 'show') {
        let hit = pickBest(await tmdb.search('tv', g.name), g.name);
        // « One Piece: Egghead Arc ② », « Demon Slayer: Kimetsu no Yaiba: Le Village… » : série du 1er segment.
        const first = g.name.split(/\s*:\s+/)[0];
        if (!hit?.sure && first !== g.name) {
          const alt = pickBest(await tmdb.search('tv', first), first);
          if (alt && (alt.sure || !hit)) hit = alt;
        }
        if (hit) await addShow(hit, g.name, g.rows);
        else unmatched.push(...g.rows.map((r) => r.title));
      } else {
        // Titre isolé : film au titre complet, sinon série (1er segment), sinon film au 1er segment.
        const full = pickBest(await tmdb.search('movie', g.name), g.name);
        const first = g.segs.length > 1 ? g.segs[0] : null;
        if (full?.sure || (full && !first)) {
          movies.set(String(full.id), { type: 'movie', source: 'tmdb', id: String(full.id), title: full.title, year: full.year, image: full.image, sure: full.sure, netflix: g.name, date: g.rows.map((r) => r.date).sort()[0] });
        } else {
          const tv = first ? pickBest(await tmdb.search('tv', first), first) : null;
          if (tv?.sure) await addShow(tv, first, g.rows.map((r) => ({ ...r, label: g.segs.slice(1).join(': ') })));
          else {
            const alt = first ? pickBest(await tmdb.search('movie', first), first) : null;
            const m = full ?? alt;
            if (m) movies.set(String(m.id), { type: 'movie', source: 'tmdb', id: String(m.id), title: m.title, year: m.year, image: m.image, sure: false, netflix: g.name, date: g.rows.map((r) => r.date).sort()[0] });
            else unmatched.push(...g.rows.map((r) => r.title));
          }
        }
      }
    } catch (err) {
      unmatched.push(...g.rows.map((r) => r.title));
    }
    onProgress(++done, groups.length);
  });

  const showList = [...shows.values()].map((s) => {
    const episodes = [...s.episodes.values()].sort((a, b) => a.season - b.season || a.episode - b.episode);
    return { ...s, episodes, last: episodes.reduce((d, e) => (e.date > d ? e.date : d), '') };
  }).sort((a, b) => b.last.localeCompare(a.last));
  const movieList = [...movies.values()].sort((a, b) => b.date.localeCompare(a.date));
  return { shows: showList, movies: movieList, unmatched };
}
