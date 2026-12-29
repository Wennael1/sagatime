// Applique le thème choisi (sombre, clair ou automatique) avant l'affichage, sans flash.
// Réglage gardé sur l'appareil ; « sombre » par défaut.
(function () {
  let theme = 'dark';
  try {
    const s = JSON.parse(localStorage.getItem('ytui-settings') || '{}');
    if (s.theme === 'light' || s.theme === 'auto') theme = s.theme;
  } catch (e) { /* stockage indisponible */ }
  document.documentElement.dataset.theme = theme;
}());
