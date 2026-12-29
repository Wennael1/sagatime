![Sagatime : trois écrans de l'application](docs/banniere.png)

# Sagatime

Une application de téléphone pour suivre ses séries, films, animés et manga, posée sur [Yamtrack](https://github.com/FuzzyGrim/Yamtrack). Tout reste sur votre serveur : ni publicité, ni abonnement, ni limite.

[English](README.en.md) · [Essayer sans rien installer](#essayer) · [Installer](#installer)

| À voir | Épisodes | À venir | Explorer |
|---|---|---|---|
| ![Liste À voir](docs/a-voir.png) | ![Épisodes d'une série](docs/episodes.png) | ![Calendrier](docs/a-venir.png) | ![Explorer](docs/explorer.png) |

| Bibliothèque | Fiche | Statistiques |
|---|---|---|
| ![Bibliothèque](docs/bibliotheque.png) | ![Fiche d'un film](docs/fiche.png) | ![Statistiques](docs/stats.png) |

![Sagatime sur ordinateur](docs/ordinateur.png)

*Titres et affiches inventés pour la démonstration.*

## Ce que fait l'application

- **À voir** : le prochain épisode de chaque série, à cocher d'un geste, avec annulation. La bande montre où vous en êtes dans la saison.
- **Rattrapage** : cocher l'épisode 8 propose de cocher aussi les précédents, saisons d'avant comprises. Les revisionnages sont comptés.
- **À venir** : les sorties des 60 prochains jours pour les titres suivis.
- **Explorer** : recommandations, tendances, genres combinables, recherche pendant la frappe.
- **Fiches** : où regarder, résumé, saga, classification d'âge, note sur 10, lien de lecture qui suit le chapitre en cours.
- **Hors ligne** : la liste s'ouvre sans réseau ; les coches partent au retour de la connexion.
- **Plusieurs comptes** : chacun son suivi ; statistiques partagées seulement entre personnes qui l'ont accepté.
- **Imports** : Netflix (avec aperçu avant validation), IMDb, AniList, MyAnimeList, CSV Yamtrack. Export CSV complet.
- **Spoilers** : titres et images des épisodes pas encore vus masqués sur demande.

Thème sombre, clair ou automatique. L'interface est en français.

## Essayer

Avec [Node.js](https://nodejs.org) 22 ou plus. Rien d'autre à installer, pas même Yamtrack :

```bash
git clone https://github.com/Wennael1/sagatime.git
cd sagatime
npm run demo
```

Ouvrir http://localhost:3000, nom `demo`, mot de passe `demo`.

## Installer

Il faut Docker. Le fichier `compose.yml` lance Yamtrack, Redis et Sagatime.

1. Préparer la configuration, et remplir `SECRET` et `APP_PASSWORD` dans `.env` :

   ```bash
   cp .env.example .env
   ```

2. Lancer Yamtrack, puis créer son compte sur http://adresse-du-serveur:8000 :

   ```bash
   docker compose up -d yamtrack
   ```

3. Dans Yamtrack, copier le jeton affiché dans **Settings → Integrations**. Reporter le nom, le mot de passe et le jeton dans `.env`, et y ajouter `REGISTRATION=False` pour fermer les inscriptions.

4. Lancer le tout, puis ouvrir http://adresse-du-serveur:3000 :

   ```bash
   docker compose up -d --build
   ```

Sur le téléphone, « Ajouter à l'écran d'accueil » installe l'application. Cette installation et le mode hors ligne demandent une adresse en **HTTPS** (règle des navigateurs) : passer par un reverse proxy comme Caddy, Traefik ou Nginx Proxy Manager. Dans ce cas, ajouter aussi l'adresse publique de Yamtrack à sa variable `CSRF`.

**Yamtrack déjà installé ?** Version 0.27.0 ou plus, avec `API_ENABLED=True`. Indiquer son adresse dans `YAMTRACK_URL` et lancer `docker compose -f compose.app-seule.yml up -d --build`.

### Réglages

| Variable | Rôle |
|---|---|
| `YAMTRACK_URL` | Adresse de Yamtrack (par défaut `http://yamtrack:8000`) |
| `YAMTRACK_TOKEN` | Jeton du compte propriétaire |
| `YAMTRACK_USERNAME`, `YAMTRACK_PASSWORD` | Compte Yamtrack, pour les imports, l'export et la création de comptes |
| `APP_PASSWORD` | Mot de passe du propriétaire dans Sagatime |
| `APP_USERNAME` | Nom de connexion à Sagatime (par défaut celui de Yamtrack) |
| `TMDB_API_KEY` | Clé gratuite [TMDB](https://www.themoviedb.org/settings/api) : plateformes, tendances, sagas. Sans elle, ces parties sont absentes |
| `WATCH_REGION` | Pays des plateformes (`FR` par défaut) |

Pour créer d'autres comptes depuis Sagatime, le compte propriétaire doit être administrateur dans Yamtrack :

```bash
docker compose exec yamtrack python manage.py shell -c "from users.models import User; User.objects.filter(username='NOM').update(is_staff=True, is_superuser=True)"
```

### Sauvegarde

Deux volumes suffisent : `yamtrack` (tout le suivi) et `sagatime` (comptes, réglages, liens). Ils contiennent des mots de passe et des jetons : garder ces copies en lieu sûr.

## Rapidité

Mesuré sur Chrome avec un réseau simulé (150 ms de latence, 1,6 Mbit/s) et un processeur ralenti quatre fois, entre la version précédente et celle-ci :

| Réouverture de l'application | Avant | Maintenant |
|---|---|---|
| Première carte affichée | 1,85 s | 0,6 s |
| Données échangées avant l'affichage | 175 Ko | 3 Ko |

L'écran gardé sur le téléphone s'affiche d'abord, le serveur le met à jour ensuite. À refaire chez soi : `node dev/mesure.mjs http://localhost:3000 demo demo`.

## Développer

Pas d'étape de compilation, aucune dépendance en production : `server.js` et `lib/` pour le serveur, `public/` pour l'application.

```bash
npm install      # seulement pour les tests et les captures (Chrome requis)
npm test
npm run captures
```

Les règles de style sont dans [DESIGN.md](DESIGN.md). Les idées et corrections sont bienvenues dans les *issues*. Pistes ouvertes : interface en anglais, import TV Time.

## Licence et crédits

Sagatime est sous licence [MIT](LICENSE). Projet indépendant, sans lien avec l'équipe de Yamtrack, sans qui rien de tout ceci n'existerait. Éléments tiers : [NOTICE.md](NOTICE.md).

This product uses the TMDB API but is not endorsed or certified by TMDB. Plateformes de streaming : JustWatch.
