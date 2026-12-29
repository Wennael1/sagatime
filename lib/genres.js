// Genres communs à tous les types (un seul filtre dans Explorer). Pour chaque type :
//   TMDB (films / séries) : « g:<id genre> » ou « k:<id mot-clé> » ;
//   AniList (animés / manga) : « g:<genre> » ou « t:<thème> ».
// Un genre sans valeur pour un type n'existe pas pour ce type (rangée masquée).
export const GENRES = [
  { key: 'action', name: 'Action', movie: 'g:28', tv: 'g:10759', ani: 'g:Action' },
  { key: 'aventure', name: 'Aventure', movie: 'g:12', tv: 'g:10759', ani: 'g:Adventure' },
  { key: 'comedie', name: 'Comédie', movie: 'g:35', tv: 'g:35', ani: 'g:Comedy' },
  { key: 'drame', name: 'Drame', movie: 'g:18', tv: 'g:18', ani: 'g:Drama' },
  { key: 'fantastique', name: 'Fantastique', movie: 'g:14', tv: 'g:10765', ani: 'g:Fantasy' },
  { key: 'sf', name: 'Science-fiction', movie: 'g:878', tv: 'g:10765', ani: 'g:Sci-Fi' },
  { key: 'arts-martiaux', name: 'Arts martiaux', movie: 'k:779', tv: 'k:779', ani: 't:Martial Arts' },
  { key: 'horreur', name: 'Horreur', movie: 'g:27', ani: 'g:Horror' },
  { key: 'thriller', name: 'Thriller', movie: 'g:53', ani: 'g:Thriller' },
  { key: 'mystere', name: 'Mystère', movie: 'g:9648', tv: 'g:9648', ani: 'g:Mystery' },
  { key: 'romance', name: 'Romance', movie: 'g:10749', ani: 'g:Romance' },
  { key: 'policier', name: 'Policier', movie: 'g:80', tv: 'g:80' },
  { key: 'psychologique', name: 'Psychologique', ani: 'g:Psychological' },
  { key: 'surnaturel', name: 'Surnaturel', ani: 'g:Supernatural' },
  { key: 'isekai', name: 'Isekai', ani: 't:Isekai' },
  { key: 'tranche-de-vie', name: 'Tranche de vie', ani: 'g:Slice of Life' },
  { key: 'sport', name: 'Sport', ani: 'g:Sports' },
  { key: 'ecole', name: 'École', ani: 't:School' },
  { key: 'vengeance', name: 'Vengeance', ani: 't:Revenge' },
  { key: 'survie', name: 'Survie', ani: 't:Survival' },
  { key: 'mecha', name: 'Mecha', ani: 'g:Mecha' },
  { key: 'animation', name: 'Animation', movie: 'g:16', tv: 'g:16' },
  { key: 'familial', name: 'Familial', movie: 'g:10751', tv: 'g:10751' },
  { key: 'guerre', name: 'Guerre', movie: 'g:10752', tv: 'g:10768' },
  { key: 'histoire', name: 'Histoire', movie: 'g:36' },
  { key: 'western', name: 'Western', movie: 'g:37', tv: 'g:37' },
  { key: 'documentaire', name: 'Documentaire', movie: 'g:99', tv: 'g:99' },
  { key: 'musique', name: 'Musique', movie: 'g:10402', ani: 'g:Music' },
];

// Filtre source d'un genre pour un type, ou null s'il n'existe pas pour ce type.
export function genreFilter(key, type) {
  const g = GENRES.find((x) => x.key === key);
  if (!g) return null;
  return (type === 'anime' || type === 'manga' ? g.ani : g[type]) ?? null;
}

// Liste envoyée au navigateur : clé, nom et types disponibles.
export const genreList = () => GENRES.map((g) => ({
  key: g.key, name: g.name,
  types: ['tv', 'movie', 'anime', 'manga'].filter((t) => genreFilter(g.key, t)),
}));
