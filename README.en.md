![Sagatime](docs/banniere.png)

# Sagatime

A fast mobile web app for tracking TV shows, movies, anime and manga, built on top of [Yamtrack](https://github.com/FuzzyGrim/Yamtrack). Self-hosted: no ads, no subscription, no limits. **The interface is in French only for now**; help with an English version is welcome.

[Français](README.md)

- **Up next**: tick the next episode of every show in one tap, with undo and a strip showing season progress.
- **Catch up**: ticking episode 8 offers to tick everything before it. Rewatches are counted.
- **Calendar, discovery, search as you type, ratings, statistics, spoiler hiding.**
- **Offline**: the list opens without a network; ticks are sent when it returns.
- **Several accounts**, with statistics shared only by mutual agreement.
- **Imports**: Netflix (with a preview), IMDb, AniList, MyAnimeList, Yamtrack CSV. Full CSV export.

## Try it

Node.js 22 or later, nothing else (a fake Yamtrack with made-up titles is included):

```bash
git clone https://github.com/Wennael1/sagatime.git
cd sagatime
npm run demo
```

Open http://localhost:3000, user `demo`, password `demo`.

## Install

Docker is required.

1. `cp .env.example .env`, then set `SECRET` and `APP_PASSWORD`.
2. `docker compose up -d yamtrack`, then create your Yamtrack account at http://your-server:8000.
3. Copy the token from Yamtrack's **Settings → Integrations**. Put it in `.env` with your Yamtrack username and password, and add `REGISTRATION=False`.
4. `docker compose up -d --build`, then open http://your-server:3000.

Installing the app on a phone and offline mode need **HTTPS**, so put it behind a reverse proxy. Already running Yamtrack? You need 0.27.0 or later with `API_ENABLED=True`; set `YAMTRACK_URL` and run `docker compose -f compose.app-seule.yml up -d --build`.

A free [TMDB key](https://www.themoviedb.org/settings/api) (`TMDB_API_KEY`) enables streaming platforms, trends and collections. `WATCH_REGION` sets the country.

## Licence

[MIT](LICENSE). An independent project, not affiliated with Yamtrack. Third-party notices: [NOTICE.md](NOTICE.md).

This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming data: JustWatch.
