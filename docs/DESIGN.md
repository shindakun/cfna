# A Call for North Africa: Design Document

Status: approved baseline, version 1.0, 2026-12-25.
Short name: CFNA.

## 1. Purpose

CFNA is a wargame of the desert war in North Africa, 1940 to 1943.
It has two teams, Axis and Allies, and 2 to 10 players.
It runs in a web browser. It renders the map with three.js.
GitHub Pages hosts it as static files. No game server exists.
The players play by mail: each player posts a link, or a file, to the others.

The game has the size and the depth of a "monster" board wargame.
The computer does all the bookkeeping. The players make the decisions.

## 2. Originality rule

CFNA is an original design. This rule binds every contributor and every agent.

- SPI's The Campaign for North Africa (1978) is an inspiration for scale and
  depth only.
- Do not copy its rule text, rule structure, tables, numbers, charts, map,
  hex layout, counter mix, counter art, or scenario setups.
- Do not transcribe or paraphrase the scanned rulebook into code, data or docs.
- Every number in CFNA comes from a historical or geographic source, or from
  CFNA playtest tuning. `docs/SOURCES.md` records each source.
- The map comes from public geographic data. The order of battle comes from
  published military history.
- All art is original: generated in code or drawn for this project.

## 3. Goals and non-goals

Goals:

1. Full theatre, Tunis to the Nile, at battalion scale.
2. Deep logistics: fuel, water, ammunition, stores, spares, trucks, ports.
3. Individual tracking of tanks by model, guns by model, aircraft and pilots.
4. Play by mail for 2 to 10 players, with two short messages per player per
   turn, posted to one shared thread.
5. One code base for phone, tablet and desktop.
6. Deterministic rules engine. Every player's browser computes the same
   result.
7. Offline play after first load.

Non-goals for version 1:

- No computer opponent.
- No real-time play. No server. No accounts.
- No private team chat in the app. Team members use their own channel.
- No cryptographic fog of war (see section 12.7).

## 4. Scale

| Item | Value |
|---|---|
| Hex | 10 km centre to centre, pointy-top |
| Map box | 9.0 E to 33.0 E, 28.0 N to 38.0 N |
| Grid | 227 columns by 129 rows, 29,283 hexes |
| Turn | 1 week |
| Day-step | 1 day; 7 day-steps in a turn |
| Campaign | 9 September 1940 to 13 May 1943, about 140 turns |
| Ground unit | battalion; some companies and batteries |
| Air unit | squadron (Staffel, squadriglia), with each airframe and pilot tracked |
| Supply unit | kilogram, integer, for every commodity |
| Sides | Axis (Italy, Germany), Allies (Commonwealth, later United States, France) |

The map box includes Malta, Crete and the south coast of Sicily. They hold air
bases and convoy routes. Ground play there is out of scope.

## 5. Architecture

### 5.1 Layers

```
tools/        offline build tools (map pipeline, data checks). Node only.
src/engine/   rules engine. Pure TypeScript. No DOM. Deterministic.
src/proto/    play-by-mail messages: encode, decode, commit, reveal, hash.
src/store/    IndexedDB persistence of games and message logs.
src/render/   three.js map view.
src/ui/       DOM user interface (Preact).
src/app/      wiring: worker host, router, service worker registration.
data/         scenario source files (JSON), checked by tools.
public/       static assets and generated map binaries.
tests/        unit tests sit beside code; e2e tests are in tests/e2e.
docs/         this document, milestones, build log, rules, sources.
```

Dependency rule: `engine` imports nothing from the other layers. `proto`
imports from `engine` only through `src/engine/index`. `render` and `ui` read engine state through the
app layer. Only `app` imports `ui`.

### 5.2 Toolchain

Versions verified on npm and GitHub on 2026-12-25.

| Tool | Version |
|---|---|
| three | 0.188.0 |
| TypeScript | 7.1.2 for the type check; 6.0.2 API for ESLint (see note) |
| Vite | 8.4.6 |
| Vitest | 5.1.2 |
| Playwright | 1.66.1 |
| fflate | 0.8.4 |
| @noble/hashes | 2.5.1 |
| Node (local) | 26.13.1 |
| Preact | 11.3.0 |

Note: typescript-eslint 8.77.0 accepts only TypeScript below 6.1. The repo
installs TypeScript 7.1.2 as `@typescript/native` for `tsc`, and
`@typescript/typescript6` 6.0.2 under the name `typescript` for ESLint.

### 5.3 Determinism

Every player's browser must compute the same state from the same inputs.

- The engine uses integers only. No floating point in any rule.
- Ratios use fixed-point integers with a stated scale.
- The engine never calls `Math.random`, `Date`, or any locale function.
- Random numbers come from one seeded generator (section 12.4). Each draw
  names its purpose so that the draw order is stable.
- The engine iterates collections in sorted id order.
- The engine hashes the full state after each day-step (SHA-256 of the
  canonical serialization). The hash travels in each message.
- A golden test replays recorded games in Node and in three browser engines
  and compares the hashes.

### 5.4 Engine interface

```ts
createGame(scenario: Scenario, options: GameOptions): GameState
validateOrders(state: GameState, seat: SeatId, orders: Orders): OrderIssue[]
resolveWindow(state: GameState, orders: ReadonlyMap<SeatId, Orders>, seed: Uint8Array): Resolution
viewFor(state: GameState, side: Side): SideView      // fog-of-war filter
serialize(state: GameState): Uint8Array               // canonical bytes
deserialize(bytes: Uint8Array): GameState
hashState(state: GameState): Uint8Array               // SHA-256
```

The app registers the map with the engine one time (`registerMap`). The
state holds the SHA-256 of the map file, so every client uses the same map.

The engine never fails on bad order bytes. It drops each illegal order in
the same way on every client and records an `order-rejected` event.

`Resolution` holds the new state and an ordered event list. The UI plays the
event list as the turn replay. `resolveWindow` is a pure function.

The engine runs in a Web Worker. The UI thread never blocks on the rules.

### 5.5 Rules versioning

Each release of the rules has a `rulesVersion` integer. A game records the
`rulesVersion` at creation. A client refuses a message from a different
`rulesVersion` and tells the player which build to open. Each tagged release
stays available under `/cfna/v/<rulesVersion>/` on GitHub Pages so that a
long game can finish on its starting rules.

## 6. Map

### 6.1 Grid

- Pointy-top hexes. Rows run east to west.
- Storage uses offset coordinates (odd-r). Rules use axial coordinates (q, r).
- The projection is equirectangular with the standard parallel at 32 N.
  The map tool records the exact formula in `docs/rules/01-map.md`.

### 6.2 Hex data

Each hex has:

- terrain: sea, coast, flat desert, stony desert, sand sea, salt marsh,
  rough, hills, mountains, escarpment edge, cultivated, urban, delta, wadi.
- elevation band (integer, 0 to 15).
- hexside features: escarpment, wadi, river, impassable.
- transport: coastal road, secondary road, track, railway (per hexside pair).
- features: port (with capacity), airfield (with size), water source
  (with daily yield), town, fortress, named location.
- owner and state fields live in game state, not in the map file.

### 6.3 Sources and pipeline

`tools/map` builds the map from public data:

- Coastline, lakes, rivers: Natural Earth (public domain).
- Elevation: a public-domain global elevation grid.
- Roads, tracks, railways, ports, airfields, wells, towns as of 1940 to 1943:
  hand-authored in `data/map/features.json` from military history sources.

The tool verifies each licence and lists it in `docs/SOURCES.md`.
Raw downloads go to `Z:\cache\cfna-geo`. They do not enter the repo.
The tool writes `public/map/theatre.bin` and `public/map/theatre.json`.

### 6.4 Map file format

`theatre.json`: `{ version, cols, rows, hexKm, projection, features[], names[] }`.

`theatre.bin`: little-endian. Header: magic `CFNA`, u16 version, u16 cols,
u16 rows. Then `cols * rows` records in row order, 8 bytes each:

| Byte | Content |
|---|---|
| 0 | terrain id |
| 1 | elevation band |
| 2 | hexside bits: escarpment, 6 sides |
| 3 | hexside bits: wadi or river, 6 sides |
| 4 | road bits: 6 sides |
| 5 | track bits: 6 sides |
| 6 | rail bits: 6 sides |
| 7 | flags: port, airfield, water, town, fortress, impassable |

## 7. Units

### 7.1 Organisation

Army, corps, division, brigade or regiment, battalion. The battalion is the
map unit. A formation has a headquarters unit. Units have a parent formation
and can attach to another formation by order.

### 7.2 Unit state

A ground unit holds:

- personnel count.
- equipment list: each tank and each gun is a record with model and state
  (running, broken down, damaged, destroyed).
- vehicles: trucks by class, with running and broken-down counts.
- loads: fuel, water, ammunition, stores carried, in kilograms.
- training, experience, cohesion, fatigue, each an integer 0 to 100.
- posture, entrenchment level, orders.

### 7.3 Equipment data

`data/equipment/*.json` holds each model: weapon values by range band,
armour, speed, fuel use per kilometre, breakdown rate, crew, weight.
Each value has a source entry.

## 8. Turn structure

### 8.1 Simultaneous orders

CFNA is a simultaneous-orders game. All players write orders for the same
week. The engine resolves all sets together in 7 day-steps.

### 8.2 Orders window

An orders window is a run of day-steps between two order points. The normal
window is 7 days. Either commander-in-chief can declare a battle week. The declaration is an
order in that seat's orders for the last window of a week. It applies to the
next week. A
battle week has 3 windows: days 1 to 2, days 3 to 4, days 5 to 7. A battle
week costs 3 mail rounds in place of 1.

### 8.3 Order types

Ground: move (path, march mode), attack (objective, intensity), defend,
hold in reserve (reaction radius), delay, withdraw, dig in, refit, attach,
detach, split, merge.

Postures drive conduct between order points: assault, probe, hold, hold at
all costs, screen, fall back if pressed. A reserve reacts by rule to enemy
moves inside its radius.

Logistics: set convoy routes, assign trucks, set dump stock levels, set
priority by formation, ration levels.

Engineering: lay mines, clear mines, build field works, repair road or port,
build airstrip, demolish.

Air: assign squadrons to missions by day and target.

Sea: set convoy schedules and port destinations inside allotted shipping.

Orders persist. A message carries only the changes.

### 8.4 Seats and commands

A game has 2 to 10 seats. Each seat belongs to one side. A side has 1 to 9
seats. One person can hold more than one seat.

- A command is a set of formations, air units or functions. The scenario
  file lists the commands for each seat count. Examples: theatre commander,
  an army, a corps, the air force, the supply service.
- Each unit and each resource has one owner seat. The engine accepts an
  order for a unit only from its owner seat.
- Each side has one commander-in-chief seat. That seat owns the strategic
  layer: shipping, reinforcements, supply allotments between commands, air
  allotments, and transfers of formations between seats. A transfer takes
  effect at the next orders window.
- Seats on one side share the same view of the map (section 12.7).
- With 2 seats, each seat holds all commands of its side.

### 8.5 Day-step sequence

1. Weather.
2. Air: reconnaissance, then air combat, then strikes.
3. Sea: convoy movement, interdiction, port unloading.
4. Supply distribution: depots to dumps to units.
5. Ground movement in 4 pulses. Units move together; contact stops movement.
6. Reaction by reserves.
7. Combat.
8. Retreat, pursuit, capture.
9. Consumption, wastage, breakdown, repair, fatigue, recovery.
10. Engineering progress.
11. State hash.

Detailed rules for each step are in `docs/rules/`. Each milestone writes its
rules file before its code.

## 9. Combat

Combat happens when hostile units are adjacent and one side has an attack or
probe order, or when movement makes contact.

Each combat resolves in fire rounds:

1. Artillery and air support fire. Counter-battery fire.
2. Anti-tank and tank fire at range bands from long to short.
3. Infantry assault and close combat.
4. Cohesion checks. A side that fails breaks off or retreats.

The engine computes expected losses from weapon values, target type, terrain,
entrenchment, mines, visibility, training, cohesion, fatigue and ammunition
state. A seeded random factor changes each result inside a bounded range.
Losses apply to individual tanks, guns and personnel. A hit tank becomes
damaged or destroyed. The side that holds the field recovers damaged tanks.

Combat uses ammunition and fuel. A unit with no ammunition cannot fire.

## 10. Logistics

### 10.1 Commodities

Fuel, water, ammunition, stores (food and general), spares. All in kilograms.

### 10.2 Network

Source to port to depot to dump to unit.

- Ports have a daily capacity in kilograms. Air attack and demolition lower
  it. Engineers repair it.
- Depots and dumps are map objects. They hold stock. The enemy can capture
  or destroy them.
- Truck columns, the railway, coastal shipping and pipelines move stock.
  Each has a capacity and a cost. Trucks burn fuel on the round trip.
- Water sources have a daily yield. Units draw from sources in range.

### 10.3 Consumption

Each day a unit uses water and stores by personnel count, fuel by distance
moved and by vehicle type, and ammunition by combat. Heat raises water use.

### 10.4 Wastage

Stored fuel and water lose a fraction each day. The fraction depends on the
container type and the nation's equipment in that period. The numbers come
from historical sources.

### 10.5 Shortage effects

Shortage lowers movement, combat value and cohesion. A long water shortage
causes personnel losses and surrender.

### 10.6 Vehicles

Vehicles break down by distance moved and terrain. Workshops repair them and
use spares. Recovery units tow broken vehicles. A unit that retreats abandons
vehicles it cannot move.

## 11. Air, sea, weather, engineering, strategic layer

### 11.1 Air

- Each squadron holds airframe records (model, state) and pilot records
  (name, experience, fatigue, state).
- Airfields have capacity, stocks of fuel and bombs, and repair state.
- Missions: reconnaissance, fighter sweep, patrol, escort, ground attack,
  bombing (port, airfield, dump, road), sea strike, transport.
- Air combat resolves by flight. Pilots gain experience and are lost.

### 11.2 Sea

The sea layer is abstract. No ship counters move on the map.

- Each side has shipping capacity per turn from the historical schedule.
- Convoys run on fixed lanes to named ports.
- Enemy air and naval forces interdict a lane. Malta's state drives Allied
  interdiction of Axis lanes.
- Losses remove cargo and shipping.

### 11.3 Weather

Daily weather by region: clear, hot, sandstorm, rain. Weather changes
movement, air operations, water use and visibility.

### 11.4 Engineering

Minefields, field works, fortresses, demolitions, road and port repair,
airstrip construction, water point development.

### 11.5 Strategic layer

Reinforcements, replacements and withdrawals arrive by historical schedule.
Events outside the theatre (Greece, Crete, Russia, Torch) move forces and
shipping in and out. Scenario files hold the schedule.

### 11.6 Victory

Each scenario states its victory conditions: control of named locations by
date, and loss ratios. A side wins or loses as a team. The end screen also
shows the record of each seat's command.

## 12. Play by mail

### 12.1 Principle

A message is a link. The link opens the game and carries the data in the URL
fragment: `https://shindakun.github.io/cfna/#m=<payload>`. A browser does not
send the fragment to the web server (RFC 3986 section 3.5, RFC 9110
section 7.1). `docs/rules/12-mail.md` cites the full evidence.

### 12.2 Payload

1. Encode the message as compact binary (varints, hex paths as direction
   codes, changes only).
2. Compress with raw DEFLATE (fflate).
3. Encode as base64url.

### 12.3 Link or file

The app measures the link. Under the link budget, it offers the link (copy,
system share sheet). Over the budget, it offers a `.cfna` file with the same
bytes. The other players open the file in the app.

The link budget is a setting. The default is 1,900 characters. The lowest
documented limits found are 2,000 characters (Discord) and 2,084 (old
Outlook). A commit link has 242 characters. A reveal with 1 kB of orders
fits in a link. A reveal with 4 kB of orders fits only when the orders
compress well. The app always offers the file as an alternative.

The fragment stays out of the HTTP request. The carrier of the link, and
link-rewriting mail filters, still see it.

The app saves the player's secrets before it shows a commit link.

### 12.4 Turn protocol

The players use one shared thread: a group mail, or a group chat. Every
player posts each message to the thread. Messages have no required order
inside a phase. A player opens each link; the app collects them.

Setup:

1. The host creates the game and posts `INVITE`: game id, scenario, options,
   seat list.
2. Each player opens the invite, picks a free seat, and posts `JOIN`: seat,
   name, public key. The app makes the key pair on the device.
3. The host posts `ROSTER`: the final seat list with all public keys. The
   roster starts the game.

For window k, with N seats:

1. Commit phase. Each player plans orders and posts `COMMIT(k)`: the SHA-256
   of that seat's orders and a secret salt. A commit link is short.
2. Reveal phase. When a player holds all N commits, that player posts
   `REVEAL(k)`: the orders and the salt.
3. When a client holds all N reveals, it checks each reveal against its
   commit and resolves window k.

Steady state: two messages from each player for each window.

The random seed for window k is `SHA-256(gameId, k, all reveals in seat
order)`. Each player fixes orders and salt before any reveal is public. No
player can choose the seed.

A bundle is one link or file that holds many messages. Any player can post
a bundle of all messages that player holds. A player who missed messages
opens one bundle and catches up.

### 12.5 Integrity

- Each message carries: game id, rules version, window number, seat, and the
  sender's state hash before the window.
- Each player signs each message with the seat's private key (Ed25519).
  The library is `@noble/ed25519` 3.3.0: one implementation on every
  client, and an exportable key for the save file. Its README states that
  version 3 has no independent audit.
- The client rejects a message with a bad signature, a wrong window, or a
  second different message for the same seat and phase. It explains why.
- A state hash mismatch is a desync. The client shows it and offers a full
  log exchange by file to find the first different day-step.

### 12.6 Absent players and faults

A game with many players must survive a player who stops. Clients cannot
agree that a seat is absent without a signed message. Every remedy is
therefore a signed message with consent.

Authority: each side's commander-in-chief. If that seat is the absent one,
the next seat on that side acts for it.

- `PROXY(k, seat)`: the side's authority posts orders for an absent seat for
  window k. A proxy can state "standing orders only". The other side's
  authority must post `CONSENT` before the proxy counts.
- An agreed proxy wins over a late commit from the real seat. The proxy is
  void if the consenting seat had already revealed without it. Each reveal
  carries a mask of the proxies it accepts, so that every client decides
  the same way.
- A seat that commits and then refuses to reveal gets standing orders only,
  with consent from both sides.
- A second, different commit from one seat in an open window blocks that
  seat until the authorities agree on a proxy. The client keeps both
  commits as evidence.
- `RESEAT`: a new public key for a seat, with consent from both authorities.
  Either authority can post it, so a lost host key does not end the game.
- The game options set a waiting time before a proxy is permitted. Only the
  acting clients enforce it, because clocks differ.
- A side with one seat: the game waits. An invite option permits the other
  side's commander to declare standing orders alone.
- A game with 2 seats: one player alone can replace the other player's key.
  Without this rule a lost device ends the game. The rule also lets a
  dishonest player take the other seat. The victim sees the `RESEAT`
  message. The lobby states this before the game starts.
- If both authorities stop at the same time, the game waits.

The state hash in a message also binds the roster. Message ids do not cover
the signature, because some browsers make a different signature each time.

`docs/rules/12-mail.md` holds the byte layouts, the rejection codes and the
evidence for each limit.

### 12.7 Fog of war

The UI shows each player only what that side knows: own side's units, and
enemy units that reconnaissance or contact found. All seats of one side see
the same view. Every browser holds the full state, because every browser
must resolve the turn. A player who changes the client can read it. CFNA
states this limit in the game setup screen. It is an honour system, the same
as a board game played by mail.

### 12.8 Persistence

- IndexedDB holds each game: the message log, state snapshots, own secrets.
- The app exports and imports a full save file.
- A player who loses local data asks any other player for a resync bundle.
  The bundle holds the full message log. The log rebuilds the state. The
  lost private key needs a `RESEAT`.

### 12.9 Other modes

- Hot-seat: all seats on one device. Used for learning and for tests.
- Replay: step through any past window from the event list.

## 13. User interface

### 13.1 Principles

- One responsive code base. Layout changes at 720 px width.
- Every action works by touch alone and by mouse and keyboard alone.
- Touch targets are at least 44 by 44 CSS pixels.
- The map is always visible. Panels overlay it.
- The UI never hides a rule result. Every number has a breakdown view.

### 13.2 Map view (three.js)

- Orthographic camera, top-down. Pan, zoom, optional rotate.
- Terrain: one instanced mesh of hexes with a terrain atlas. Hillshade from
  elevation. Roads, tracks and rail as line geometry.
- Units: instanced quads with counter faces drawn on a canvas atlas. Symbols
  follow the standard military map symbol shapes, drawn in code.
- Levels of detail: far zoom shows formations; middle zoom shows brigades and
  stacks; near zoom shows battalions.
- Overlays: supply network, supply range, control, air range, movement
  preview, planned orders, weather.
- Input: drag to pan, wheel or pinch to zoom, tap or click to select, long
  press or right click for the context menu.
- Target: 60 frames per second on a mid-range phone at full map size.

### 13.3 Desktop layout

Top bar (date, phase, own seat, mail status by seat). Left: order of battle
tree with the owner seat of each formation. Right:
selected unit or hex inspector. Bottom: orders list and turn replay
controls. Keyboard shortcuts for all common actions.

### 13.4 Mobile layout

Top bar (compact: date, own seat, count of seats still to post). Full-screen
map. Bottom sheet with tabs: Unit, Orders, Formation, Supply, Air, Mail. The sheet has three heights: peek, half, full.
Portrait and landscape both work.

### 13.5 Screens

Home (games list, new game, open link or file), game setup (scenario, seat
count, commands), lobby (invite link, seats taken, roster), map, order of
battle, logistics ledger, air planner, sea planner, command screen for the
commander-in-chief (allotments, transfers, proxy, consent), turn replay,
mail (post, open, bundle, status of each seat, history), rules reference,
settings.

The map marks units of the player's own seat, units of other seats on the
same side, and known enemy units, each in a different way. A player can
select and inspect any unit of the same side. A player can give orders only
to units of the player's own seat.

### 13.6 Accessibility

Colour is never the only signal. Text contrast meets WCAG AA. All controls
have labels. The UI honours reduced-motion settings.

### 13.7 Offline

A service worker caches the app and the map. The game works with no network
after the first load.

## 14. Testing

- Unit tests (Vitest) beside each engine module.
- Property tests for hex math, serialization round trip, and order encoding.
- Golden replay tests for determinism (section 5.3).
- End-to-end tests (Playwright) on a desktop viewport and a phone viewport:
  new game, three seats join in three browser contexts, each gives orders,
  posts commit and reveal links, and resolves to the same state hash.
- CI runs lint, type check, unit tests, build and e2e on each push.

## 15. Deployment

- GitHub Actions builds on push to `main` and deploys to GitHub Pages.
- Vite `base` is `/cfna/`.
- Tagged rules releases also publish under `/cfna/v/<rulesVersion>/`.

## 16. Local build rules

- Drive C: holds no caches, temp files or build output. Use Z:.
- `npm_config_cache=Z:\cache\npm`
- `PLAYWRIGHT_BROWSERS_PATH=Z:\cache\ms-playwright`
- `TEMP` and `TMP` = `Z:\tmp`
- Geographic downloads: `Z:\cache\cfna-geo`

## 17. Writing rules

All docs, comments, logs and commit messages use ASD-STE100 style: short
sentences, active voice, one idea per sentence, facts only. No em dashes.

## 18. Milestones

See `docs/MILESTONES.md`. The build log is `docs/BUILDLOG.md`.
