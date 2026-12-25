# engine

The rules engine. Pure TypeScript. It uses no DOM and gives the same result in each browser.

Import rule: import nothing from the other layers. Do not use `Math.random` or `Date`. ESLint enforces this rule.

`index.ts` is the public interface. `docs/rules/00-kernel.md` describes the formats and tells how to add a state section, an order type, a random purpose or a day-step rule.

| File              | Content                                               |
| ----------------- | ----------------------------------------------------- |
| `hex.ts`          | Coordinates, directions, distance, line, ring, range  |
| `fixed.ts`        | Integer division, fixed-point ratios, overflow checks |
| `rng.ts`          | Keyed random draws                                    |
| `bytes.ts`        | Canonical binary writer and reader                    |
| `map.ts`          | Decoder for `theatre.bin`, map lookup                 |
| `calendar.ts`     | Dates, turns, window lengths                          |
| `types.ts`        | State model and id tables                             |
| `orders.ts`       | Orders, codec, checks, standing orders                |
| `serialize.ts`    | State sections, state hash                            |
| `scenario.ts`     | Scenario type, `createGame`                           |
| `scenarioFile.ts` | Reader for `data/scenarios/*.json`                    |
| `units.ts`        | Condition, stacking points, transfers                 |
| `marchTable.ts`   | March rates, cost of each step                        |
| `movement.ts`     | Movement of one day-step                              |
| `zones.ts`        | Zones of influence                                    |
| `control.ts`      | Hex control, control overlay                          |
| `spotting.ts`     | Sightings of enemy units                              |
| `pathfinder.ts`   | Cheapest paths, for planning only                     |
| `planning.ts`     | Planning interface for the order screens              |
| `steps.ts`        | Day-step sequence                                     |
| `resolve.ts`      | `resolveWindow`                                       |
| `events.ts`       | Event list for the turn replay                        |
| `view.ts`         | `viewFor`, `visibleEvents`                            |
| `golden.ts`       | Golden record. Its data is in `golden.fixture.json`   |
| `testScenario.ts` | Synthetic map and scenario                            |
| `testWorld.ts`    | Maps and games for the movement tests                 |
| `testRandom.ts`   | Test case generator. Rules do not use it              |
