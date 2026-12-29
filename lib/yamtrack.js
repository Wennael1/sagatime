// Client Yamtrack : API REST (jeton), et session web pour ce que l'API ne sait pas faire
// (export, imports, création de comptes, coche sur les images antérieures à la 0.27.0).

export class YamtrackError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

// Sources que l'API de Yamtrack accepte pour chaque type (VALID_SOURCES de src/api/helpers.py).
// « anilist » est accepté depuis la 0.27.0. Avant, tout appel sur un tel titre était refusé
// (HTTP 400) : ces titres sont alors retirés des listes.
const SOURCES_API = {
  tv: ['tmdb', 'manual'], season: ['tmdb', 'manual'], episode: ['tmdb', 'manual'],
  movie: ['tmdb', 'manual'], anime: ['mal', 'anilist', 'manual'], manga: ['mal', 'mangaupdates', 'anilist', 'manual'],
};
const signales = new Set();

export function sourceGeree(type, source, moderne = true) {
  if (source === 'anilist' && !moderne) return false;
  return !SOURCES_API[type] || SOURCES_API[type].includes(source);
}

// Entrées de liste dont la source est refusée par l'API : retirées (signalées une fois au journal).
export function sansSourcesNonGerees(results, log = console, moderne = true) {
  return results.filter((r) => {
    const it = r?.item;
    if (!it?.media_type || sourceGeree(it.media_type, it.source, moderne)) return true;
    const cle = `${it.media_type}/${it.source}/${it.media_id}`;
    if (!signales.has(cle)) {
      signales.add(cle);
      log.warn?.(`Ignoré (source non gérée par l'API Yamtrack) : ${cle} ${it.title ?? ''}`);
    }
    return false;
  });
}

export function createYamtrack({ baseUrl, token, username, password, log = console }) {
  const root = baseUrl.replace(/\/+$/, '');

  // ---------- API REST ----------
  async function api(method, path, body) {
    const res = await fetch(`${root}/api/v1/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = { detail: text.slice(0, 300) }; }
    }
    // 401 est réservé à la session de l'app : relayé tel quel, il renverrait à l'écran de connexion.
    if (res.status === 401) throw new YamtrackError('Jeton Yamtrack refusé : vérifier YAMTRACK_TOKEN', 502);
    if (!res.ok) {
      throw new YamtrackError(
        `Yamtrack ${method} ${path} : HTTP ${res.status} ${data?.detail ?? ''}`.trim(),
        res.status,
        data,
      );
    }
    return data;
  }

  // API publiée (0.27.0) ou image « :api » d'avant ? L'ancienne refuse la source AniList
  // (400 ou 500 selon la version) et ne sait pas cocher un épisode. Demandé une fois, puis gardé
  // en mémoire ; après une erreur 5xx, redemandé 10 min plus tard (ce peut être une panne).
  let moderneP = null;
  function moderne() {
    moderneP ??= fetch(`${root}/api/v1/media/anime/anilist/0/`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
    }).then((r) => {
      if (r.status >= 500) setTimeout(() => { moderneP = null; }, 600_000).unref();
      return r.status !== 400 && r.status < 500;
    }).catch(() => { moderneP = null; return false; });
    return moderneP;
  }

  // Toutes les pages d'une liste paginée (200 lignes au plus par page) : la première dit
  // combien il en reste, les autres sont demandées en parallèle.
  async function apiAll(path, pageSize = 200) {
    const sep = path.includes('?') ? '&' : '?';
    const get = (offset) => api('GET', `${path}${sep}limit=${pageSize}&offset=${offset}`);
    const first = await get(0);
    const pages = [first?.results ?? []];
    const total = first?.pagination?.total ?? 0;
    const offsets = [];
    if (first?.pagination?.next) for (let o = pageSize; o < total; o += pageSize) offsets.push(o);
    for (let i = 0; i < offsets.length; i += 4) {
      pages.push(...(await Promise.all(offsets.slice(i, i + 4).map(get))).map((p) => p?.results ?? []));
    }
    return sansSourcesNonGerees(pages.flat(), log, await moderne());
  }

  // ---------- Session web (Django + allauth) ----------
  const jar = new Map();

  function keepCookies(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

  async function web(method, path, form) {
    const res = await fetch(`${root}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        Cookie: cookieHeader(),
        Referer: `${root}${path}`,
        ...(form ? {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-CSRFToken': jar.get('csrftoken') ?? '',
        } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    keepCookies(res);
    res.bodyText = await res.text().catch(() => '');
    return res;
  }

  let loginPromise = null;
  async function login() {
    if (!username || !password) {
      throw new YamtrackError('YAMTRACK_USERNAME / YAMTRACK_PASSWORD manquants', 500);
    }
    jar.clear();
    await web('GET', '/accounts/login/');
    const res = await web('POST', '/accounts/login/', {
      csrfmiddlewaretoken: jar.get('csrftoken') ?? '',
      login: username,
      password,
    });
    const loc = res.headers.get('location') ?? '';
    if (res.status !== 302 || loc.includes('/accounts/login') || !jar.has('sessionid')) {
      throw new YamtrackError(`Connexion web à Yamtrack refusée (HTTP ${res.status})`, 502);
    }
    log.info?.('session web Yamtrack ouverte');
  }
  function ensureLogin(force = false) {
    if (!force && jar.has('sessionid')) return Promise.resolve();
    loginPromise ??= login().finally(() => { loginPromise = null; });
    return loginPromise;
  }

  // POST d'un formulaire du site, avec reconnexion si la session a expiré.
  async function webPost(path, fields) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await ensureLogin(attempt > 0);
      const res = await web('POST', path, { csrfmiddlewaretoken: jar.get('csrftoken') ?? '', ...fields });
      const loc = res.headers.get('location') ?? '';
      const expired = res.status === 403 || loc.includes('/accounts/login');
      if (expired && attempt === 0) continue;
      if (res.status >= 400 || expired) {
        throw new YamtrackError(`Yamtrack ${path} : HTTP ${res.status}`, res.status);
      }
      return res;
    }
  }

  // GET d'une page du site (texte HTML), avec reconnexion si la session a expiré.
  async function webGet(path) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await ensureLogin(attempt > 0);
      const res = await web('GET', path);
      const loc = res.headers.get('location') ?? '';
      if (loc.includes('/accounts/login') && attempt === 0) continue;
      if (res.status >= 400 || loc.includes('/accounts/login')) throw new YamtrackError(`Yamtrack ${path} : HTTP ${res.status}`, res.status);
      return res;
    }
  }

  // POST multipart (envoi de fichier) d'un formulaire du site, session et CSRF compris.
  async function webPostFile(path, fields, file) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await ensureLogin(attempt > 0);
      const form = new FormData();
      form.append('csrfmiddlewaretoken', jar.get('csrftoken') ?? '');
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      form.append(file.field, new Blob([file.data], { type: file.type ?? 'text/csv' }), file.name);
      const res = await fetch(`${root}${path}`, {
        method: 'POST', redirect: 'manual', body: form,
        headers: { Cookie: cookieHeader(), Referer: `${root}${path}`, 'X-CSRFToken': jar.get('csrftoken') ?? '' },
        signal: AbortSignal.timeout(120_000),
      });
      keepCookies(res);
      res.bodyText = await res.text().catch(() => '');
      const loc = res.headers.get('location') ?? '';
      const expired = res.status === 403 || loc.includes('/accounts/login');
      if (expired && attempt === 0) continue;
      if (res.status >= 400 || expired) throw new YamtrackError(`Yamtrack ${path} : HTTP ${res.status}`, res.status);
      return res;
    }
  }

  return { api, apiAll, moderne, webPost, webGet, webPostFile };
}

// Crée un compte Yamtrack par l'admin du site (session d'un superutilisateur) et renvoie
// son jeton API (champ « token » de sa fiche d'admin). Formulaire d'ajout de Yamtrack :
// username, password1, password2 (users/admin.py, CustomUserCreationForm).
export async function createYamtrackUser(adminYt, username, password) {
  const res = await adminYt.webPost('/admin/users/user/add/', {
    username, password1: password, password2: password, _save: 'Save',
  });
  const loc = res.headers.get('location') ?? '';
  const m = /\/admin\/users\/user\/(\d+)\/change\//.exec(loc);
  if (res.status !== 302 || !m) {
    const err = /class="errorlist[^"]*"[^>]*>\s*<li>([^<]+)/.exec(res.bodyText ?? '')?.[1];
    throw new YamtrackError(`Compte Yamtrack refusé${err ? ` : ${err.trim()}` : ' (nom déjà pris ?)'}`, 409);
  }
  const page = await adminYt.webGet(`/admin/users/user/${m[1]}/change/`);
  const html = page.bodyText ?? '';
  const input = /<input[^>]*name="token"[^>]*>/.exec(html)?.[0] ?? '';
  const token = /value="([^"]+)"/.exec(input)?.[1];
  if (!token) throw new YamtrackError('Jeton du nouveau compte introuvable dans l’admin Yamtrack', 502);
  return { yamtrackId: Number(m[1]), token };
}
