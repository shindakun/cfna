# Build Log

Newest entry last. Each entry states what changed, what was checked, and
what is open.

## 2026-12-25 Project start

Checked:

- `github.com/shindakun/cfna` is public and empty. `Z:\Code\cfna` was empty.
- No published game has the title "A Call for North Africa" (web search).
- Tool versions read from npm: three 0.188.0, TypeScript 7.1.2, Vite 8.4.6,
  Vitest 5.1.2, Playwright 1.66.1, fflate 0.8.4, @noble/hashes 2.5.1.
- GitHub Action tags read from GitHub: checkout v7.0.1, setup-node v7.2.0,
  configure-pages v6.0.0, upload-pages-artifact v5.0.1, deploy-pages v5.0.1.
- Local: Node 26.13.1, git 2.56.0, `gh` signed in with `repo` and `workflow`
  scopes.

Decided with the owner:

- Original rules and content. The 1978 SPI game sets the target for scale
  and depth only. No copied text, tables, map or counters.
- Monster scale: full theatre, battalion units.
- Turn exchange by link. File when the link is too long.

Decided in design:

- Simultaneous orders, 7 day-steps per weekly turn.
- Commit and reveal protocol. One message per player per window.
- Integer-only deterministic engine in a Web Worker.
- 10 km pointy-top hexes. Map from public geographic data.

Written: `docs/DESIGN.md`, `docs/MILESTONES.md`, `docs/AGENTS.md`.

Open: M0.

## 2026-12-25 Change: 2 to 10 players

The owner set the player count at up to 10.

Changed in `docs/DESIGN.md`:

- Two teams, 2 to 10 seats. Section 8.4 defines seats, commands and the
  commander-in-chief seat.
- Section 12.4: all players commit, then all players reveal, in one shared
  thread. Two messages per player per window. Bundles let a player catch up.
- Section 12.5: Ed25519 signature on each message.
- Section 12.6: proxy orders and reseat for absent players.
- Engine interface: orders are keyed by seat.

Changed in `docs/MILESTONES.md`: M1 and M3 exit tests use 3 and 10 seats.

## 2026-12-25 Correction: player count applied everywhere

The first pass of the 10-player change missed files. A search of the repo
for two-player wording found them. All are now changed.

- `README.md`, `package.json` description.
- `docs/DESIGN.md`: goal 6, non-goals (no team chat), 5.3, 8.1, 8.2 (the
  commander-in-chief declares a battle week), 11.6 (team victory), 12.3,
  13.3, 13.4, 13.5 (setup, lobby, command screen, unit marking by owner),
  14 (three-seat e2e test).
- `docs/MILESTONES.md`: M2 (setup and lobby), M3 (seats in the engine, mail
  status), M8 (commander-in-chief functions), M9 (command lists per seat
  count).

The first run of the edit script did nothing: a shell quoting error. The
search after it still showed 7 stale lines. The second run applied all
edits with no missed replacement.

Checked after the second run: the search for two-player wording in
`README.md`, `package.json`, `docs`, `src`, `tools`, `data` matches only
this log entry. The entry "One message per player per window" in the first
log entry is history and stays.

Rule from now on: after each design change, search the whole repo for the
old wording before the change is reported as done.

## 2026-12-25 M0 Foundation built

One Opus agent built M0. The orchestrator ran the checks again.

Built: package setup, strict TypeScript, Vite, Vitest, Playwright (desktop
and phone projects), ESLint with the engine layer rule, Prettier, the CI and
deploy workflow, a Preact shell, a placeholder three.js hex view with pan
and zoom, layer READMEs.

Checked by the orchestrator:

- `npm run check`: exit 0.
- `npm run e2e`: 2 passed (desktop, phone).

Changes to the design from M0 findings:

- TypeScript: 7.1.2 runs the type check. ESLint uses the 6.0.2 API, because
  typescript-eslint 8.77.0 does not accept TypeScript 7. Section 5.2 states
  this.
- Section 5.1: only `app` imports `ui`.

Known problems:

- One `npm view` call by the agent wrote a log and a cache entry to
  `C:\Users\layto\AppData\Local\npm-cache`. The files are still there.
- Playwright's headless shell draws a dark band under an overlay. The config
  uses `channel: 'chromium'`. Keep it.
- `npm audit` reports 6 findings (4 moderate, 2 high) in a dev-only parser
  chain under `@preact/preset-vite`. No runtime code ships from it.
- The JS bundle is 552 kB (139 kB gzip). M2 splits it.
- ESLint enforces the layer rule for `engine` only.
- Not tested: Firefox, WebKit, a physical phone.
- No licence file. The owner has not chosen a licence.

## 2026-12-25 M0 exit met; M1 started

- First commit `0f35671` pushed to `main`.
- GitHub Pages turned on with build type `workflow` through the GitHub API.
- CI run 51832389916: job `check` passed, job `deploy` passed.
- `https://shindakun.github.io/cfna/` returns status 200 with the page
  title "A Call for North Africa". Checked with a direct request.

M1 started with three Opus agents in parallel:

- Track A: `src/engine` kernel.
- Track B: `src/proto` and `src/store`.
- Track C: `tools/map`, `data/map`, `public/map`.

Shared conventions sent to tracks A and C: direction 0 is east, then
counter-clockwise; row 0 is north; odd rows shift east; terrain ids follow
the list order in design 6.2; flag bits follow the table order in 6.4; the
map file header is 10 bytes.

## 2026-12-25 Drive C: cleanup

The owner ordered: no more use of drive C:, and delete the npm files there.

- Deleted `C:\Users\layto\AppData\Local\npm-cache`: 34,188 files, 2,610.7 MB
  by file size. Free space on C: rose by 1,824.7 MB.
- Set the npm user config: `cache=Z:\cache\npm` in `C:\Users\layto\.npmrc`.
- The command that set the config wrote one more log to the old folder.
  Deleted it. Two more npm calls did not create the folder again.
- Sent the drive rule again to the three running M1 agents, with the Git
  Bash temp variables. `docs/AGENTS.md` now states them.

Checked and not from this project, left in place:

- 153 Visual Studio installer folders in the C: temp folder, 23.0 GB.
- Scratch folders of other Claude sessions in the C: temp folder, 1.2 GB.
- Firefox and WebKit builds in `C:\Users\layto\AppData\Local\ms-playwright`.

Cannot move: Claude Code writes its own task output files to the C: temp
folder. This project's scratch folder there does not exist.

## 2026-12-25 Drive C: cleanup, part 2

The owner ordered both deletions.

- Deleted 136 Visual Studio installer folders from the C: temp folder. No
  deletion failed. A check found none of the 136 still present.
- Kept 17 folders with the same name pattern. They hold only small JSON
  files and no installer files.
- Deleted `C:\Users\layto\AppData\Local\ms-playwright` (Firefox, WebKit,
  helper files, about 532 MB). No process ran from it. The Chromium build
  for this project in `Z:\cache\ms-playwright` is in place.
- Free space on C: is 35.8 GB. It was 12.0 GB before these two deletions.
- On the owner's order, deleted the 17 JSON-only folders too. No deletion
  failed. None is still present. They held under 1 KB in total.

## 2026-12-25 M1 built: kernel, mail protocol, map

Three Opus agents built M1 in parallel. The orchestrator checked the
combined result.

Track A, engine kernel (`src/engine`): hex math, fixed-point math, keyed
random draws (ChaCha20 core, checked against the RFC 8439 vector), byte
codec, map decoder, calendar, state model with tagged sections, orders by
seat, serialization, state hash, `resolveWindow` with all day-steps named,
golden replay fixture. Rules: `docs/rules/00-kernel.md`.

Track B, mail (`src/proto`, `src/store`): all message types, link and file
envelope, commit and reveal, Ed25519 signatures, session state machine,
proxy, consent, reseat, bundles, IndexedDB store. Rules and evidence:
`docs/rules/12-mail.md`. New packages: `@noble/ed25519` 3.3.0,
`fake-indexeddb` 6.2.9 (tests only).

Track C, map (`tools/map`, `data/map`, `public/map`): pipeline from Natural
Earth, ETOPO 2022, SoilGrids, HYDE 3.2.1, a USGS report and GeoNames. Grid
227 by 129. `theatre.bin` is 234,274 bytes, 14,295 with gzip. 107 places
and 15 routes. Sources: `docs/SOURCES.md`. Rules: `docs/rules/01-map.md`.

Checked by the orchestrator:

- `npm run check`: exit 0. 27 test files, 251 tests passed, 1 skipped (the
  map rebuild test, which needs the raw data).
- `npm run e2e`: 2 passed.
- New test `tools/map/engineDecode.test.ts`: the engine decoder reads the
  real `theatre.bin`. Grid size matches. Each port is on land with the port
  flag. The road out of Tobruk has matching bits in the next hex. 3 passed.
- Looked at the preview image of the full theatre. Sicily, Malta, Crete,
  Greece, the Gulf of Sirte, the Cyrenaica bulge, the Nile and its delta,
  and the coast road are in the correct places.

Measured: serialize and hash of a state with 3,016 units and 29,056 hexes
takes 7.4 ms on this PC. A commit link has 242 characters.

Design changes adopted (all in `docs/DESIGN.md`):

- Grid is 227 by 129 rows.
- Absent seats need a signed proxy with consent; see section 12.6.
- Link budget 1,900 characters.
- Battle week is an order by a commander-in-chief.
- The engine drops illegal orders the same way on every client.
- `proto` imports `engine` through `src/engine/index`.

Open after M1:

- The M1 exit test with the real engine behind the protocol does not exist
  yet. The protocol tests use a stub engine. M2 Track B builds the adapter
  and the test.
- Two byte codecs exist: `src/engine/bytes.ts` and `src/proto/bytes.ts`.
- Golden replay ran in Node and Chromium only. Firefox and WebKit are not
  installed.
- IndexedDB store ran only against the fake package.
- No link went through a real mail or chat carrier. Limits for Gmail, Apple
  Mail, WhatsApp and SMS are not verified.
- Map gaps for M9: no wadis, tracks, secondary roads or water sources; no
  port capacities; 12 airfields; 6 places without a verified position.
- The app needs a credits screen for GeoNames, SoilGrids and HYDE.
- Zero-byte `.tmp` files appeared in the C: temp folder during the agent
  runs. Their origin is not known.

## 2026-12-25 M1 pushed; M2 started

- Commit `3966efa` pushed. CI run 51836270958 passed, with deploy.
- Wrote `src/render/api.ts`: the type contract between the map view and the
  app. Both M2 tracks build against it.

M2 started with two Opus agents in parallel:

- Track A: `src/render`, the three.js map view on the real theatre map.
- Track B: `src/ui` and `src/app`: UI shell, engine worker, the adapter
  from the mail protocol to the real engine, and the M1 exit test that was
  still open.

## 2026-12-25 M2 built: map view and UI shell

Two Opus agents built M2 in parallel. The orchestrator checked the combined
result.

Track A, map view (`src/render`): the full theatre in 5 draw calls. One
shader draws all terrain. Roads, railways, escarpments, rivers, place
symbols and names. Counters from a canvas atlas with different marks for
own seat, same side and enemy. Three levels of detail. Pan, wheel zoom,
pinch zoom, tap, long press, hover. Picking by math. Rules:
`docs/rules/13-map-view.md`.

Track B, app and UI (`src/app`, `src/ui`): the adapter from the mail
protocol to the real engine, the engine worker, hash routing, home, game
setup, lobby, game screen with desktop panels and the phone bottom sheet,
mail screen, settings, credits, service worker and manifest. Rules:
`docs/rules/14-ui.md`.

Checked by the orchestrator:

- `npm run check`: exit 0. 43 test files, 415 tests passed, 1 skipped.
- `npm run e2e`: 45 passed, 3 skipped (phone-only cases on the desktop
  project).
- The M1 exit test with the real engine now exists and passes: 2, 3 and 10
  seats reach the same state hash after 3 windows.
- Screenshots of the map lab page and the home page at 1280 by 800 and at
  390 by 844: no console errors. The map shows relief, coast, roads, place
  names and counters. The home page layout is clean on the phone size.

Measured by Track A on this PC (RTX 3070, Chromium, phone viewport, 3,000
counters): 16.7 ms median frame interval. First frame after `setMap`: 270
to 755 ms; 2.4 s with the CPU slowed 6 times. No physical phone measured.

Bundle: the home page chunk is 152 kB (55 kB gzip). The three.js and map
chunk is 604 kB (157 kB gzip) and loads only for the game screen.

Orchestrator changes: deleted the M0 placeholder
`src/render/hexFieldView.ts`. Renamed `docs/rules/13-ui.md` to
`14-ui.md`, because two documents had number 13, and changed the 6
references.

Open after M2, for M3:

- The keyboard cannot pick a hex on the map.
- Order entry, proxy, consent and reseat have no screens. Seats post empty
  orders.
- `UnitSprite` has no formation name. `UnitEchelon` has no army or battery.
  `EnemyContact` has no kind or nation, so enemy counters show "?".
- The protocol has no end-of-game message. The adapter keeps the last state.
- `Session.exportLog()` leaves out messages that wait for verification.
- Signature checks run on the main thread.
- The map needs a loading state.
- Far zoom: names cover some markers on the coast road.
- `render-lab.html` ships to the site as a development page.
- Not tested: Firefox, Safari, iOS, a screen reader, a physical phone.

## 2026-12-25 M2 pushed and live; M3 started

- Commit `89bfd09` pushed. CI run 51840499530 passed: 45 browser tests
  passed on GitHub, 3 skipped. Deploy passed.
- `https://shindakun.github.io/cfna/` returns status 200 and now serves the
  M2 app (the page links the web app manifest). The map lab page
  `render-lab.html` returns status 200.

M3 started with three Opus agents in parallel:

- Track A, `src/engine`: unit and movement rules, seats and commands, the
  frontier test scenario on the real map.
- Track B, `src/ui` and `src/app`: order entry, seal and mail for real
  orders, proxy, consent and reseat screens, turn replay, fog-of-war view.
- Track C, `src/render`, `src/proto`, `src/store`: keyboard hex cursor,
  label layout, replay animation, first-frame time, protocol additions, a
  hostile-input review of the protocol.

## 2026-12-25 M3 built: movement and the mail loop

Three Opus agents built M3 in parallel. The orchestrator checked the
combined result.

Track A, engine: unit model, seats and commands for 2 to 10 seats, transfer
of formations, battle week order, movement in 4 pulses of 6 beats, march
modes, terrain and hexside costs, contact, zones, stacking, hex control,
spotting, path planner, replay events. Scenario `m3-frontier`: 30 test
units on the real map, 8 weeks. Rules: `docs/rules/02-units.md`,
`03-movement.md`. `RULES_VERSION` is 2. `ORDERS_VERSION` is 2. The golden
fixture is new, because movement now changes the state.

Track B, UI: order entry by pointer, touch and keyboard, reach display with
arrival day, path preview with waypoints, postures, group orders, orders
list with validation text, seal summary, mail for real orders, proxy,
consent and reseat dialogs, turn replay with a text log, fog-of-war view,
"pass the device" screen for hot-seat, end screen, loading and error
screens.

Track C, map view and protocol: keyboard hex cursor, formation plates and
leader lines at far zoom, `fitHexes`, `moveUnits`, `flash`, `onReady`,
smooth rivers, typed WebGL error. Protocol: end of game, log with
unverified messages, injected signature verifier, real IndexedDB test in
Chromium. A hostile-input review found 11 faults; the agent reports all 11
fixed with tests in `src/proto/hostile.test.ts`. A fuzz test with 46,000
inputs gives no untyped error and no hang.

Checked by the orchestrator:

- `npm run check`: exit 0. 60 test files, 551 tests passed, 1 skipped.
- `npm run e2e`: 87 passed, 5 skipped (cases for one project only).
  Includes the M3 exit test: three browser contexts, 3 seats, 3 turns by
  real links, equal position codes after each turn.
- Looked at the order entry screenshots at desktop and phone size. The
  reach display, the next step and the confirm control are clear.

Measured by the agents on this PC:

- `resolveWindow`, 7 days, 2,992 moving units, full map: 445 ms.
- `planPath` across the theatre: 1.9 ms. `reachableHexes`: 6.1 ms.
- Zoom with the CPU slowed 6 times: longest frame 167 ms. It was 33 ms in
  M2. The new label layout is the cause. This is a regression.
- `setMap` to ready with the CPU slowed 6 times: 1.8 to 3.7 s. Not proven
  faster than M2.

Open after M3:

- `src/proto/session.ts` `takeBatch`: a new player who opens a full log
  reads a false "different game state" text. The order still counts.
- Both sides see all hex control. The tint and the control flash can show
  a hidden enemy move.
- Arrival-day numbers cover place names on the map during a move.
- The zoom regression under a slow CPU.
- Draft orders are in localStorage. A save file does not carry them.
- Proxy orders are public in the message.
- Wadi and river share one map bit. The rules treat it as a river.
- The eastern Nile mouth and a hexside near Port Said lack the watercourse
  bit in `theatre.bin`.
- Two byte codecs remain. The switch needs more engine exports.
- Reserve reaction is not built. Units in contact stay locked until M4.
- Not tested: Firefox, Safari, iOS, a screen reader, a physical phone.
- The harness writes command output files to drive C:. Agents cannot
  redirect it.

## 2026-12-25 M3 pushed; CI failed; M4 started

- Commit `9e2819e` pushed. CI run 51848936485 failed in the browser tests.
  The deploy did not run. The live site still serves M2.
- Failure 1: `tests/e2e/orders.spec.ts` line 94. After "Go to the end" the
  replay still shows "Day 1 of 7" after 5 s.
- Failure 2: `tests/e2e/render.spec.ts` line 333, the `moveUnits` test. It
  expects more than 5 frames in a slide and gets 3.
- Both pass on this PC. GitHub runners have no GPU and draw WebGL in
  software. The local run did not find this. The tests assumed fast frames.
- Sent both faults to the M4 agents that own the files, as their first
  task, with the order to reproduce with software WebGL and a slow CPU.

M4 started with four Opus agents:

- Track A, `src/engine`: combat, reserve reaction, victory, control
  knowledge by side.
- Track D, `data`: 1940 equipment data and the scenario "Sidi Barrani,
  December 1940", from history sources only.
- Track B, `src/ui`, `src/app`: attack orders, combat reports, unit detail,
  victory panel, open M3 items.
- Track C, `src/render`, `src/proto`, `src/store`, map tool: zoom
  regression, start time, the false state text in the protocol, draft
  orders in the store, missing map places.

Rule from now on: before a push, run the browser tests one time with
software WebGL and a slowed CPU, because CI has no GPU.

## 2026-12-25 M3 CI fixed; M3 live

- Both M4 agents reproduced their failure with software WebGL and a slowed
  CPU before the fix.
- Replay: a real fault. An old autoplay timer fired after "Go to the end"
  and set the replay back. Old build: wrong in 11 of 60 tries. Fixed build:
  0 of 60.
- `moveUnits`: a real fault. The promise did not resolve when the browser
  drew no frames, as in a hidden tab. It now resolves at most 500 ms after
  its duration.
- The orchestrator built the fix in a separate work copy at
  `Z:\tmp\cfna-hotfix`, because the main folder held unfinished M4 work.
  One lint error in `tests/e2e/render.spec.ts` line 390 was fixed there.
- Checked in the work copy: `npm run check` exit 0 (561 tests passed, 1
  skipped). All browser tests with `CFNA_SOFTWARE_GL=1` and `CI=1`: 93
  passed, 5 skipped.
- Commit `7ee9ae7` pushed. CI run 51853347521 passed: 93 browser tests on
  GitHub. Deploy passed. The live site serves a new bundle.
- `playwright.config.ts` now reads `CFNA_E2E_PORT` and `CFNA_SOFTWARE_GL`.

M4 Track D (data) reported: 44 equipment models, the scenario "Sidi
Barrani, December 1940" with 222 units. Open points from its report:

- The Italian order of battle rests on one thesis (Christie 1999, appendix
  C). The appendix names no source. The thesis bibliography lists two
  wargame magazine articles. The agent did not open them. The originality
  rule needs a second source: the Italian army historical office volumes.
- Most unit strengths are derived from handbooks of 1942 and 1943.
- British tanks by regiment are divided by a stated rule, not from a
  source.
- Many weapon values are stand-ins. Four guns have no penetration value.

## 2026-12-25 M9 backlog written

The owner ordered: record the deferred items for M9. `docs/MILESTONES.md`
now has the section "M9 backlog". It holds every item that M1, M3 and M4
deferred to M9: 2 decisions for the owner, the combat model, the movement
model, equipment and unit data, and the map.

M4 Track A (combat) reported complete. Its report states that the model
does not match history yet. The backlog holds each point.

Rule from now on: when a milestone defers an item to M9, the orchestrator
adds it to that section in the same step.
