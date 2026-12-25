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

## M10 Finish

- Fog-of-war view and intelligence reports. Full turn replay.
- Rules reference in the app. Tutorial scenario.
- Performance, accessibility, offline, rules-version hosting.
- Exit: version 1.0 tag.
