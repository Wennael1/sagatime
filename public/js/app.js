// Démarrage : l'écran gardé sur l'appareil d'abord, le serveur ensuite.
import { $ } from './outils.js';
import { S, settings, applyTheme, restoreBoot } from './etat.js';
import { toast } from './interface.js';
import { route } from './navigation.js';
import { updateBadge, syncQueue } from './reseau.js';
import { loadBoot } from './vues/a-voir.js';

applyTheme();
window.matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (settings.theme === 'auto') applyTheme(); });
document.documentElement.classList.toggle('no-spoil', settings.noSpoil);
history.scrollRestoration = 'manual';
$('#back').onclick = () => { if (history.length > 1) history.back(); else location.hash = `#/${S.lastTab}`; };
window.addEventListener('hashchange', route);

restoreBoot();
updateBadge();
route();
// Autre écran que « À voir » : la session et le suivi sont relus en arrière-plan.
if (S.tracked && !/^#?\/?(up-next)?$/.test(location.hash)) loadBoot().catch(() => {});
syncQueue();

if ('serviceWorker' in navigator) {
  const known = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    let last = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - last > 3_600_000) { last = Date.now(); reg.update().catch(() => {}); }
    });
  }).catch(() => {});
  // Nouvelle version installée pendant l'utilisation : proposée, jamais imposée.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (known) toast('Nouvelle version prête', { action: 'Recharger', onAction: () => location.reload(), ms: 15_000 });
  });
}
