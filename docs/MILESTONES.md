# Milestones

Each milestone ends with: tests pass, the build deploys, the build log has an
entry. Each rules milestone writes `docs/rules/NN-*.md` before its code.

Tracks inside a milestone own separate folders. They run in parallel.

## M0 Foundation

- Repo layout, TypeScript, Vite, Vitest, Playwright, lint, format.
- GitHub Actions: check, build, deploy to GitHub Pages.
- Page shows a three.js canvas and the build version.
- Exit: `npm run check` passes. The Pages URL serves the page.

## M1 Kernel, protocol, map data

- Track A, `src/engine/`: hex math, fixed-point math, seeded generator,
  state model, canonical serialization, state hash, order schema, the
  `resolveWindow` loop with empty steps, golden test harness.
- Track B, `src/proto/`, `src/store/`: message formats, binary codec,
  DEFLATE and base64url, commit and reveal, signatures, bundles, seats, proxy and reseat, link and file
  export, IndexedDB store. Link budget evidence in `docs/rules/12-mail.md`.
- Track C, `tools/map/`, `data/map/`, `public/map/`: map pipeline, feature
  file, `theatre.bin`, `theatre.json`, `docs/SOURCES.md`.
- Exit: round-trip tests pass. The map file loads. Simulated clients (2, 3 and 10 seats)
  finish 3 empty windows through the full protocol in a test. A proxy and a
  reseat pass in a test.

## M2 Map view and UI shell

- Track A, `src/render/`: terrain mesh, roads, labels, camera, input for
  mouse and touch, picking, unit counter atlas, levels of detail.
- Track B, `src/ui/`, `src/app/`: Preact shell, responsive layout, bottom
  sheet, home screen, game setup, lobby, settings, worker host, service
  worker.
- Exit: the full map renders on desktop and phone viewports. Frame time
  target met in a recorded measurement.

## M3 Movement and the mail loop

- Rules: `02-units.md`, `03-movement.md`.
- Movement costs, march modes, pulses, contact, stacking, control.
- Seats and commands in the engine: unit ownership, order checks by seat.
- Order UI: select, path preview, order list, validation messages. Own-seat,
  same-side and enemy units look different.
- Mail screen: status of each seat, bundle, proxy and consent.
- Hot-seat mode. Full mail loop in the UI: send link, open link, resolve,
  replay.
- A test scenario with about 30 units and command lists for 2, 3 and 10
  seats.
- Exit: three browser contexts (3 seats) play 3 turns by link in an e2e test.

## M4 Combat

- Rules: `04-combat.md`.
- Equipment data for the first scenario. Fire rounds, losses by item,
  cohesion, retreat, pursuit, capture, recovery of damaged tanks.
- Combat report UI with full breakdown.
- Exit: the first historical scenario plays to an end with combat.

## M5 Logistics

- Rules: `05-logistics.md`.
- Commodities, ports, depots, dumps, truck columns, rail, water sources,
  consumption, wastage, shortage effects.
- Logistics ledger UI and supply overlays.
- Exit: a scenario where supply decides the result plays to an end.

## M6 Vehicles, engineering, weather

- Rules: `06-vehicles.md`, `07-engineering.md`, `08-weather.md`.
- Breakdown, repair, recovery, workshops. Mines, field works, demolition,
  repair, construction. Daily weather by region.

## M7 Air

- Rules: `09-air.md`.
- Squadrons, airframes, pilots, airfields, missions, air combat.
- Air planner UI.

## M8 Sea and strategic layer

- Rules: `10-sea.md`, `11-strategic.md`.
- Shipping, lanes, interdiction, Malta, port unloading.
- Reinforcement, replacement and withdrawal schedules. Theatre events.
- Commander-in-chief functions: allotments of supply, air and shipping
  between seats, and transfers of formations.
- Sea planner UI. Command screen.

## M9 Content

- Full map feature pass. Full order of battle, 1940 to 1943.
- Scenarios: 4 short scenarios and the full campaign. Each scenario has
  command lists for each seat count it supports, 2 to 10.
- Source entries for all data. Balance pass from recorded test games.

### M9 backlog

Earlier milestones put these items here. Each line names the milestone that
found it. Add to this list when a milestone defers an item to M9. Remove a
line only when the item is done.

Decisions for the owner:

- Combat luck (M4). Most match-ups give the same winner in almost every
  seed. Only the losses change. Decide if combat needs more chance.
- Italian order of battle at Sidi Barrani (M4). It rests on one thesis
  (Christie 1999, appendix C). The appendix names no source. The thesis
  bibliography lists two wargame magazine articles. Confirm the order of
  battle against the Italian army historical office volumes, or replace it.
  The originality rule (design section 2) requires this.

Combat model (M4, `docs/rules/04-combat.md`):

- Tune against history. The scripted Sidi Barrani game ends as an Axis win,
  75 to 25. Sidi Barrani and Sollum stay Italian.
- British losses are too high: 561 killed and 1,646 wounded in the scripted
  game. The source gives 56 lost at Nibeiwa.
- No rule for surprise. No rule for an attack from the rear.
- Entrenchment level 2 stops a brigade without tanks on the first day.
- All combat numbers but three are initial values. Give each a source or a
  recorded tuning reason.
- High-explosive fire does not hurt vehicles.
- One gun has one shell and one range. Some guns need separate AP and HE.
- Write a better scripted player for the balance games: orders each day,
  not one time each week.
- The mirror test does not cover attack orders or reserve tasks. The
  forecast is not tested against real results.

Movement model (M3, `docs/rules/03-movement.md`):

- Initial values with no source: most terrain costs, zone costs,
  forced-march fatigue, stacking points, spotting ranges.

Equipment and unit data (M4, `docs/rules/20-data.md`):

- Most unit strengths are derived from handbooks of 1942 and 1943. Find
  records for 1940.
- British tanks by regiment are divided by a rule (57 Matildas, 80
  cruisers, 138 light tanks). Find war diaries or returns.
- Disputed numbers: Matildas 57 or 47. M11/39 at Nibeiwa 22, 23, 28 or 35.
  British casualties.
- Stand-in values marked `initial`: many gun crews, rates of fire, basic
  loads. Breakdown rate is unknown for every vehicle.
- No penetration data: 75/27, 77/28, 100/17, 18-pounder. Computed, not
  from a source: 25-pounder, 37 mm Bofors, 65/17, the M11/39 gun.
- Many vehicle and gun figures rest on Wikipedia only. Replace with primary
  or technical sources.
- Missing models: Marmon-Herrington, AB 40, AB 41, Universal Carrier,
  trucks, British submachine guns.
- Units left out of Sidi Barrani: the RAF armoured car squadron, the
  Central India Horse vehicles, the 20 mm guns of 106th RHA, the guns of
  the anti-aircraft battery of Selby Force.
- Schema lacks: muzzle velocity, armour slope, engine power, fuel
  capacity; kinds for carriers, trucks with payload and single machine
  guns.
- A longer Compass scenario to Beda Fomm.

Map (M1 and M4, `docs/rules/01-map.md`):

- Terrain: no wadis. No impassable hexes. Only the north part of the
  Qattara floor is salt marsh. Small dune belts are missing (the GSDS30
  dune map is a possible source). Check stony desert against period going
  maps.
- Features: no water sources, tracks or secondary roads. 12 airfields and
  2 fortresses only. No railways in Tunisia or the Nile Delta.
- Null values: port capacity, airfield size, water yield.
- Places with no verified position: Fort Capuzzo, Buerat, Similla,
  Belhamed, Vertice 31, Alam el Iktufa, Ras el Dai, Azziziya, Bir el
  Allaquiya, El Samn, Gabr du Fares. Sofafi has two candidate hexes.
- The map has one fixed date. The Egyptian railway stops at Matruh. The
  road class from Sidi Barrani to Matruh in 1940 has no source.
- Wadi and river share one bit in the map file.
- Replace Wikipedia as a history source for map features.

## M10 Finish

- Fog-of-war view and intelligence reports. Full turn replay.
- Rules reference in the app. Tutorial scenario.
- Performance, accessibility, offline, rules-version hosting.
- Exit: version 1.0 tag.
