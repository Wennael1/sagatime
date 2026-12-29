// Titres inventés pour la démonstration, les tests et les captures.
const C = {
  nuit: ['#17243f', '#3d5a80', '#1f3354', '#0f1c33', '#ffd98a'], braise: ['#ffb36b', '#e4572e', '#9c2f2f', '#4a1530', '#ffe9b8'],
  glace: ['#cfe8ef', '#7fb7cf', '#4b87a8', '#1f4b6b', '#ffffff'], mousse: ['#dfe6b0', '#7fa06a', '#3f6b4f', '#17352c', '#fff3c4'],
  prune: ['#3b1f4f', '#a2437a', '#5b2a68', '#22102f', '#ffc2a1'], sable: ['#fbe3b5', '#eda65c', '#d07a3e', '#93452a', '#fff6dc'],
  menthe: ['#0f3d3e', '#2a8c82', '#145a57', '#082a2c', '#f6e7a1'], rouge: ['#f3dcc6', '#e0a88a', '#b3392f', '#5c1620', '#fff4e2'],
};
export const GENRES = { 18: 'Drame', 9648: 'Mystère', 878: 'Science-fiction', 35: 'Comédie', 80: 'Crime', 12: 'Aventure', 16: 'Animation' };

// [id, titre, décor, palette, genres, année, saisons (épisodes), déjà vus, statut, note, il y a (jours), diffusion]
const tv = [
  [101, 'Les Gardiens du phare', 'phare', C.nuit, [18, 9648], 2024, [8, 8], 11, 1, 9, 0.2, 'encours', 48],
  [102, 'Ligne 14 bis', 'rails', C.prune, [9648, 878], 2025, [10], 4, 1, null, 0.9, 'fini', 42],
  [103, 'Hiver boréal', 'montagnes', C.glace, [80, 18], 2023, [6, 6, 6], 15, 1, 8, 2, 'fini', 55],
  [104, 'La Maison d’en face', 'porte', C.menthe, [9648], 2026, [8], 7, 1, null, 3.1, 'fini', 50],
  [105, 'Orbite basse', 'planete', C.nuit, [878, 12], 2022, [10, 10, 10], 22, 1, 9, 5, 'encours', 52],
  [106, 'Quartier Nord', 'ville', C.prune, [80], 2021, [12, 12], 3, 1, null, 48, 'fini', 45],
  [107, 'Sous les pins', 'foret', C.mousse, [18], 2020, [6], 6, 3, 8, 60, 'fini', 58],
  [108, 'Marée basse', 'vagues', C.sable, [35, 18], 2025, [8, 8], 16, 3, 7, 21, 'encours', 30],
  [109, 'Le Témoin muet', 'oeil', C.rouge, [80, 9648], 2019, [10, 8], 18, 3, 10, 90, 'fini', 54],
  [110, 'Archives froides', 'porte', C.prune, [80], 2026, [10], 0, 0, null, 12, 'encours', 47],
  [111, 'La Vallée des loups', 'foret', C.nuit, [12], 2024, [8], 0, 0, null, 20, 'fini', 51],
  [112, 'Bureau des tempêtes', 'vagues', C.nuit, [35], 2023, [12], 5, 2, 6, 120, 'fini', 25],
  [113, 'Cap Horizon', 'dunes', C.braise, [12, 878], 2026, [8], null, null, null, 0, 'encours', 50],
  [114, 'Minuit moins une', 'ville', C.nuit, [80, 9648], 2025, [8], null, null, null, 0, 'encours', 49],
  [115, 'Les Cartographes', 'montagnes', C.sable, [12], 2024, [10], null, null, null, 0, 'fini', 44],
  [116, 'Petite Ourse', 'planete', C.prune, [35, 18], 2026, [6], null, null, null, 0, 'encours', 33],
  [117, 'Zone de silence', 'oeil', C.menthe, [878], 2025, [8], null, null, null, 0, 'fini', 53],
];
// [id, titre, décor, palette, genres, année, durée, statut, note, il y a (jours)]
const movie = [
  [201, 'Dunes de sel', 'dunes', C.sable, [12, 878], 2025, 142, 3, 9, 4], [202, 'Trois jours d’orage', 'montagnes', C.prune, [18], 2024, 118, 3, 8, 15],
  [203, 'Station Véga', 'planete', C.menthe, [878], 2023, 131, 3, 7, 33], [204, 'L’Archipel', 'vagues', C.glace, [18, 12], 2026, 109, 0, null, 2],
  [205, 'Le Dernier Wagon', 'rails', C.braise, [80], 2025, 124, 0, null, 6], [206, 'Rue des Lampes', 'ville', C.braise, [35], 2022, 97, 3, 8, 70],
  [207, 'La Clairière', 'foret', C.sable, [9648], 2026, 112, 0, null, 9], [208, 'Sentinelle', 'phare', C.prune, [80, 9648], 2024, 105, null, null, 0],
  [209, 'Une porte sur la mer', 'porte', C.glace, [18], 2025, 101, null, null, 0], [210, 'Solstice', 'dunes', C.prune, [878], 2026, 137, null, null, 0],
  [211, 'Point aveugle', 'oeil', C.glace, [80], 2025, 116, null, null, 0],
];
// [id, titre, décor, palette, genres, année, total, progression, statut, note, il y a (jours)]
const anime = [
  [301, 'Les Lames du vent', 'montagnes', C.rouge, [16, 12], 2025, 24, 13, 1, 8, 1.4], [302, 'Le Train des étoiles', 'rails', C.nuit, [16, 878], 2024, 12, 12, 3, 9, 26],
  [303, 'Académie Lunaire', 'planete', C.sable, [16, 35], 2026, 13, 0, 0, null, 7], [304, 'Forêt de papier', 'foret', C.prune, [16], 2023, 26, null, null, null, 0],
  [305, 'Port-Tempête', 'vagues', C.menthe, [16, 12], 2026, 12, null, null, null, 0], [306, 'Mille Lanternes', 'ville', C.sable, [16], 2025, 24, null, null, null, 0],
];
const manga = [
  [401, 'Le Moine et le Renard', 'foret', C.rouge, [16, 12], 2021, null, 84, 1, 9, 0.6], [402, 'Cent Vagues', 'vagues', C.rouge, [16], 2019, 112, 112, 3, 8, 44],
  [403, 'L’Horloger de Kyōri', 'oeil', C.sable, [16, 9648], 2024, null, 0, 0, null, 3], [404, 'Dragon de brume', 'montagnes', C.menthe, [16, 12], 2022, null, null, null, null, 0],
  [405, 'La Nuit des masques', 'porte', C.rouge, [16], 2025, null, null, null, null, 0],
];

const EP = ['La relève', 'Brouillard', 'Ce que dit la mer', 'Fausse alerte', 'Un nom sur la liste', 'Le deuxième homme', 'À contre-courant', 'Dernière lumière', 'Retour', 'Les absents', 'Signal faible', 'Avant l’aube'];
const PITCH = {
  phare: 'Sur une île coupée du continent, trois gardiens reçoivent chaque nuit un signal qui ne devrait plus exister.',
  rails: 'Une rame disparaît entre deux stations. Elle reparaît onze ans plus tard, avec ses passagers et pas une minute de retard.',
  montagnes: 'Au-dessus du cercle polaire, une enquêtrice rouvre une affaire que tout le village préfère oublier.',
  porte: 'Une famille s’installe face à une maison vide où quelqu’un allume la lumière tous les soirs à la même heure.',
  planete: 'L’équipage d’une station vieillissante doit choisir entre rentrer et sauver ceux qui restent.',
  ville: 'Deux inspecteurs que tout oppose suivent une piste qui traverse chaque étage de la ville.',
  foret: 'Un été, une cabane, quatre cousins et un secret qui a pris racine.',
  vagues: 'Une station balnéaire hors saison, ses habitants, et la mer qui rend ce qu’on lui a confié.',
  dunes: 'Pour sauver sa caravane, une guide accepte de traverser le désert que les cartes laissent en blanc.',
  oeil: 'La seule personne à avoir tout vu refuse de parler. Quelqu’un d’autre sait pourquoi.',
};

const base = (type, [id, title, scene, colors, genres, year]) => ({
  type, id: String(id), source: type === 'tv' || type === 'movie' ? 'tmdb' : 'mal', title, scene, colors, genres, year,
  seed: id, pitch: PITCH[scene], vote: 6.8 + (id % 5) * 0.4,
});
export const TITLES = [
  ...tv.map((t) => ({ ...base('tv', t), seasons: t[6], seen: t[7], status: t[8], score: t[9], ago: t[10], airing: t[11] === 'encours', runtime: t[12] })),
  ...movie.map((t) => ({ ...base('movie', t), runtime: t[6], status: t[7], score: t[8], ago: t[9] })),
  ...[['anime', anime], ['manga', manga]].flatMap(([type, list]) => list.map((t) => ({ ...base(type, t), max: t[6], progress: t[7], status: t[8], score: t[9], ago: t[10], runtime: 24 }))),
];
export const episodeTitle = (t, s, e) => EP[(Number(t.id) * 5 + s * 3 + e - 1) % EP.length];
