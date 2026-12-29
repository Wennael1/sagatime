// État partagé entre les écrans, et réglages de l'appareil.

export const ALL_TYPES = [['tv', 'Séries'], ['movie', 'Films'], ['anime', 'Animés'], ['manga', 'Manga']];
export const TYPE_LABEL = { tv: 'Série', movie: 'Film', anime: 'Animé', manga: 'Manga' };
export const STATUS = [
  { v: 1, label: 'En cours' }, { v: 0, label: 'Ma liste' }, { v: 2, label: 'En pause' },
  { v: 3, label: 'Terminé' }, { v: 4, label: 'Abandonné' },
];

export const S = {
  user: null,          // nom de connexion (minuscules)
  types: ALL_TYPES,    // types affichés (réglage gardé sur le serveur)
  tracked: null,       // "type/source/id" → statut Yamtrack
  cards: null,         // liste « À voir »
  upEdits: 0,          // modifications locales : une réponse demandée avant est périmée
  bootAt: 0,           // dernière lecture du premier écran
  token: 0,            // écran affiché (une réponse arrivée trop tard est ignorée)
  lastTab: 'up-next',
  offline: !navigator.onLine,
  offlineShown: false, // l'écran affiché vient du cache
  users: null,
  me: null,
  statsUser: null,
  scroll: null,        // position à retrouver après un retour en arrière
};
export const isOn = (t) => S.types.some(([x]) => x === t);
export const setTypes = (types) => {
  const list = ALL_TYPES.filter(([t]) => types?.includes(t));
  S.types = list.length ? list : ALL_TYPES;
};

const read = (key) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } };
const write = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; } };
const drop = (key) => { try { localStorage.removeItem(key); } catch { /* stockage indisponible */ } };
export const stored = { read, write, drop };

export const settings = (() => {
  const s = read('ytui-settings') ?? {};
  return {
    readMinutes: Number(s.readMinutes) || 0,
    theme: ['dark', 'light', 'auto'].includes(s.theme) ? s.theme : 'dark',
    noSpoil: Boolean(s.noSpoil),
    sort: s.sort ?? 'activity',
    save() { write('ytui-settings', { readMinutes: this.readMinutes, theme: this.theme, noSpoil: this.noSpoil, sort: this.sort }); },
  };
})();

// Thème (posé aussi avant l'affichage par theme.js) et couleur de la barre du navigateur.
export function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
}

// Premier écran gardé sur l'appareil : affiché avant toute réponse du serveur.
const BOOT = 'ytui-boot';
export const keepBoot = () => write(BOOT, { user: S.user, types: S.types.map(([t]) => t), tracked: S.tracked, cards: S.cards });
// Modification acceptée par le serveur depuis la dernière liste reçue : la réponse gardée par
// le service worker est alors plus ancienne que la liste de l'appareil.
export const edited = (on) => (on ? write('ytui-edited', 1) : drop('ytui-edited'));
export const isEdited = () => Boolean(read('ytui-edited'));
export const forgetBoot = () => { drop(BOOT); drop('ytui-edited'); drop('ytui-upnext'); };
export function restoreBoot() {
  const b = read(BOOT);
  if (!b?.tracked) return false;
  S.user = b.user ?? null;
  S.tracked = b.tracked;
  S.cards = b.cards ?? null;
  setTypes(b.types);
  return true;
}
