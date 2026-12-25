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
| `steps.ts`        | Day-step sequence                                     |
| `resolve.ts`      | `resolveWindow`                                       |
| `events.ts`       | Event list for the turn replay                        |
| `view.ts`         | `viewFor`                                             |
| `golden.ts`       | Golden record. Its data is in `golden.fixture.json`   |
| `testScenario.ts` | Synthetic map and scenario                            |
| `testRandom.ts`   | Test case generator. Rules do not use it              |
