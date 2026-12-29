// Fichiers de l'interface : gardés en mémoire, compressés une fois, avec une empreinte.
// - La version (empreinte de tout le dossier) est écrite dans index.html et sw.js à la place
//   de __VERSION__ : aucune version à changer à la main.
// - Adresse avec ?v=… : gardée un an par le navigateur. Sans : revalidée (304 si inchangée).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, join, relative, sep } from 'node:path';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};
const TEXT = new Set(['.html', '.js', '.css', '.svg', '.txt', '.webmanifest', '.json']);
const brotli = (buf, quality) => brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } });

// Réponse JSON compressée si le navigateur l'accepte et que ça en vaut la peine.
export function compress(body, accept = '') {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(body);
  if (data.length < 1024) return { data };
  if (/\bbr\b/.test(accept)) return { data: brotli(data, 4), encoding: 'br' };
  if (/\bgzip\b/.test(accept)) return { data: gzipSync(data), encoding: 'gzip' };
  return { data };
}

const walk = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])).sort();

export function createStatic(root, headers) {
  let files = new Map();
  let stamp = '';
  function load() {
    const paths = walk(root);
    const now = paths.map((p) => `${p}:${statSync(p).mtimeMs}`).join('|');
    if (now === stamp) return;
    const raw = new Map(paths.map((p) => [`/${relative(root, p).split(sep).join('/')}`, readFileSync(p)]));
    const hash = createHash('sha256');
    for (const [name, body] of raw) hash.update(name).update(body);
    const version = hash.digest('hex').slice(0, 10);
    const modules = [...raw.keys()].filter((n) => n.startsWith('/js/'));
    const next = new Map();
    for (const [name, original] of raw) {
      const ext = extname(name);
      let body = original;
      if (name === '/index.html' || name === '/sw.js') {
        body = Buffer.from(original.toString('utf8').replaceAll('__VERSION__', version)
          .replace("'__MODULES__'", () => JSON.stringify(modules))
          .replace('<!-- __PRELOAD__ -->', () => modules.map((m) => `<link rel="modulepreload" href="${m}">`).join('\n  ')));
      }
      const text = TEXT.has(ext);
      next.set(name, {
        body, br: text ? brotli(body, 9) : null, gz: text ? gzipSync(body) : null, ext,
        etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 16)}"`,
      });
    }
    files = next;
    stamp = now;
  }
  load();
  let checked = Date.now();

  return function serve(req, res, url) {
    // Développement (NODE_ENV absent) : les fichiers modifiés sont relus.
    if (process.env.NODE_ENV !== 'production' && Date.now() - checked > 500) { load(); checked = Date.now(); }
    let name = '';
    try { name = decodeURIComponent(url.pathname); } catch { /* adresse invalide */ }
    if (name === '/' || (name && !extname(name))) name = '/index.html'; // routes de la PWA
    const f = files.get(name);
    if (!f) { res.writeHead(404, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Introuvable'); }
    const out = {
      ...headers, 'Content-Type': MIME[f.ext] ?? 'application/octet-stream', ETag: f.etag, Vary: 'Accept-Encoding',
      'Cache-Control': url.searchParams.has('v') || f.ext === '.woff2' ? 'public, max-age=31536000, immutable'
        : f.ext === '.png' ? 'public, max-age=86400' : 'no-cache',
      // Le service worker télécharge les affiches (https) pour l'usage hors ligne.
      ...(name === '/sw.js' ? { 'Content-Security-Policy': "default-src 'self'; connect-src 'self' https:" } : {}),
    };
    if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, out); return res.end(); }
    const accept = req.headers['accept-encoding'] ?? '';
    const enc = f.br && /\bbr\b/.test(accept) ? 'br' : f.gz && /\bgzip\b/.test(accept) ? 'gzip' : null;
    const body = enc === 'br' ? f.br : enc === 'gzip' ? f.gz : f.body;
    if (enc) out['Content-Encoding'] = enc;
    out['Content-Length'] = body.length;
    res.writeHead(200, out);
    return res.end(req.method === 'HEAD' ? undefined : body);
  };
}
