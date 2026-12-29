// Service worker : ouverture immédiate et usage hors ligne.
// - Interface : servie depuis l'appareil. Une nouvelle version (__VERSION__ change) est
//   téléchargée en arrière-plan puis utilisée à l'ouverture suivante.
// - Données (GET /app/…) : réseau d'abord ; hors ligne, dernière réponse reçue. Effacées à
//   la connexion et à la déconnexion (clearOfflineData).
// - Affiches : appareil d'abord, 400 au plus.
// Jamais gardés : écritures, /api/, exports, imports, comptes.
const CACHE = 'sagatime-__VERSION__';
const DATA = 'ytui-data';
const IMAGES = 'ytui-images';
const SHELL = ['/', '/theme.js', '/style.css?v=__VERSION__', '/fonts/sofia-sans-condensed.woff2', '/icon.svg', '/icon-192.png',
  '/manifest.webmanifest', ...'__MODULES__'];
const NO_DATA = /^\/app\/(export|import\/|users|me\b)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'no-cache' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => ![CACHE, DATA, IMAGES].includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Garde au plus max entrées (les plus anciennes retirées), vérifié toutes les 40 écritures.
const writes = {};
async function keep(name, req, res, max) {
  const c = await caches.open(name);
  await c.put(req, res);
  writes[name] = (writes[name] ?? 0) + 1;
  if (writes[name] % 40 !== 1) return;
  const keys = await c.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => c.delete(k)));
}

async function shell(req, url) {
  const c = await caches.open(CACHE);
  // Routes de la PWA : toutes servies par la même page.
  const hit = await c.match(req.mode === 'navigate' ? '/' : req);
  if (hit) return hit;
  try { return await fetch(req); } catch {
    return (/\.\w+$/.test(url.pathname) ? null : await c.match('/')) ?? Response.error();
  }
}

async function data(req, e) {
  try {
    const res = await fetch(req);
    if (res.ok) e.waitUntil(keep(DATA, req, res.clone(), 600).catch(() => {}));
    return res;
  } catch {
    const hit = await caches.match(req, { cacheName: DATA });
    if (!hit) {
      return new Response(JSON.stringify({ detail: 'Hors ligne : cet écran n’a pas encore été ouvert avec le réseau' }), {
        status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Offline': '1' },
      });
    }
    // Réponse marquée comme venant de l'appareil (indication « Hors ligne »).
    const headers = new Headers(hit.headers);
    headers.set('X-Offline', '1');
    return new Response(await hit.blob(), { status: hit.status, headers });
  }
}

// Seules les réponses lisibles (CORS, comme image.tmdb.org) sont gardées : une réponse
// opaque compte environ 7 Mo dans le quota.
const noCors = new Set();
async function image(req, e) {
  const hit = await caches.match(req.url, { cacheName: IMAGES });
  if (hit) return hit;
  const { host } = new URL(req.url);
  if (noCors.has(host)) return fetch(req);
  let res;
  try { res = await fetch(req.url, { mode: 'cors', credentials: 'omit' }); } catch {
    if (navigator.onLine) noCors.add(host);
    return fetch(req);
  }
  if (!res.ok) return fetch(req);
  e.waitUntil(keep(IMAGES, req.url, res.clone(), 400).catch(() => {}));
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) {
    if (req.destination === 'image' && url.protocol === 'https:') e.respondWith(image(req, e));
    return;
  }
  if (url.pathname.startsWith('/app/')) {
    if (!NO_DATA.test(url.pathname)) e.respondWith(data(req, e));
    return;
  }
  if (/^\/(api|auth|healthz)\b/.test(url.pathname)) return;
  e.respondWith(shell(req, url));
});
