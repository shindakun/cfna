# A Call for North Africa

CFNA is a wargame of the desert war in North Africa, 1940 to 1943. It has two
teams, Axis and Allies, and 2 to 10 players. It runs in a web browser on phones
and desktops. The players play by mail: each player posts a link, or a file, to
one shared thread. GitHub Pages hosts the game as static files. There is no
game server.

The project is in development. The current page shows a placeholder map.

## Originality

CFNA is an original design, and its data comes from public geography, published
history and its own playtests. Do not copy rules, tables, maps, counters or
scenarios from any published wargame.

## Run

You need Node 26.

```
npm install
npm run dev
```

Open the address that Vite prints. The path is `/cfna/`.

## Test and build

| Command             | Result                                    |
| ------------------- | ----------------------------------------- |
| `npm run check`     | Type check, lint, unit tests and build    |
| `npm test`          | Unit tests                                |
| `npm run e2e`       | Browser tests on the built app in `dist/` |
| `npm run build`     | Production build in `dist/`               |
| `npm run preview`   | Local server for the production build     |
| `npm run typecheck` | Type check with TypeScript 7              |
| `npm run lint`      | ESLint and a format check                 |
| `npm run format`    | Prettier writes the format                |

Install the test browser one time: `npx playwright install chromium`.
Run `npm run build` before `npm run e2e`.

## TypeScript versions

The type check uses TypeScript 7. The package name is `@typescript/native`.
typescript-eslint needs the TypeScript 6 API. The `typescript` package name is
an alias for `@typescript/typescript6`, which supplies that API.

## Optional: keep caches on another drive

The main development machine keeps all caches and temp files on drive Z:. Set
these values in PowerShell before you install, build or test:

```
$env:npm_config_cache = 'Z:\cache\npm'
$env:PLAYWRIGHT_BROWSERS_PATH = 'Z:\cache\ms-playwright'
$env:TEMP = 'Z:\tmp'
$env:TMP = 'Z:\tmp'
```

## Documents

- [Design](docs/DESIGN.md)
- [Milestones](docs/MILESTONES.md)
- [Build log](docs/BUILDLOG.md)
- [Rules for contributors and agents](docs/AGENTS.md)
- [Data sources and licences](docs/SOURCES.md)
- Rules: [kernel](docs/rules/00-kernel.md), [map](docs/rules/01-map.md),
  [units](docs/rules/02-units.md), [movement](docs/rules/03-movement.md),
  [mail](docs/rules/12-mail.md), [map view](docs/rules/13-map-view.md),
  [user interface](docs/rules/14-ui.md)

## Map build

`node tools/map/build.mjs` builds `public/map/theatre.bin` and
`public/map/theatre.json` from public geographic data. It downloads the raw
data to the folder in `CFNA_GEO_CACHE`. See [the map rules](docs/rules/01-map.md).
