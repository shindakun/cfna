import { expect, test } from 'vitest';
import { type Direction, hexCount } from './hex';
import { costTable, neighbourTable } from './marchTable';
import { type OrderIssueCode, OrderType } from './orders';
import {
  describeOrderIssue,
  marchModes,
  orderableUnits,
  pathPlan,
  planPath,
  postures,
  reachableHexes,
  unitSummary,
} from './planning';
import { resolveWindow } from './resolve';
import { testRandom } from './testRandom';
import { ESCARPMENT, makeGame, makeMap, makeRandomMap, randomUnits, setSide } from './testWorld';
import { type GameState, MarchMode, OFF_MAP, Posture, Side } from './types';
import { conditionOf } from './units';

const seed = new Uint8Array(32);
const grid = { cols: 12, rows: 9 };
const { Axis } = Side;
const { March } = MarchMode;

/** Bellman-Ford: slow and simple. It checks the search of the planner. */
function trueCosts(state: GameState, unitId: number, from: number, mode: MarchMode): number[] {
  const unit = state.units.get(unitId)!;
  const map = mapOf(state);
  const costs = costTable(map, conditionOf(state, unit).mobility, mode);
  const next = neighbourTable(map);
  const best = new Array<number>(hexCount(map)).fill(Infinity);
  best[from] = 0;
  for (let changed = true; changed;) {
    changed = false;
    for (let step = 0; step < costs.length; step++) {
      const hex = Math.floor(step / 6);
      if (costs[step] === 0 || best[hex] === Infinity) continue;
      const total = best[hex]! + costs[step]!;
      if (total < best[next[step]!]!) {
        best[next[step]!] = total;
        changed = true;
      }
    }
  }
  return best;
}

const maps = new Map<string, ReturnType<typeof makeMap>>();
const mapOf = (state: GameState) => maps.get(String(state.map.id))!;
const remember = <T extends ReturnType<typeof makeMap>>(map: T): T => {
  maps.set(String(map.id), map);
  return map;
};

test('the paths and the reach are the cheapest ones', () => {
  for (let game = 1; game <= 12; game++) {
    const random = testRandom(game);
    const map = remember(makeRandomMap(grid, random));
    const state = makeGame(map, randomUnits(map, 4, random));
    for (const unit of state.units.values()) {
      for (const { id: mode } of marchModes) {
        const best = trueCosts(state, unit.id, unit.hex, mode);
        const wrong: number[] = [];
        const reach = new Map(reachableHexes(state, unit.id, mode).map((r) => [r.index, r.days]));
        for (let to = 0; to < best.length; to++) {
          if (to === unit.hex) continue;
          const plan = planPath(state, unit.id, unit.hex, to, mode);
          const days = plan && plan.days <= 7 ? plan.days : undefined;
          if ((plan?.cost ?? Infinity) !== best[to] || reach.get(to) !== days) wrong.push(to);
        }
        expect(wrong).toEqual([]);
      }
    }
  }
}, 60_000);

test('with no enemy a unit arrives on the planned day, also after a stop between windows', () => {
  let checked = 0;
  for (let game = 30; game < 50; game++) {
    const random = testRandom(game);
    const map = remember(makeRandomMap(grid, random));
    const [unit] = randomUnits(map, 1, random);
    let state = makeGame(map, [unit!]);
    const mode = marchModes[random(0, 2)]!.id;
    const far = reachableHexes({ ...state, calendar: { ...state.calendar } }, unit!.id, mode).at(
      -1,
    );
    if (!far) continue;
    // The second window starts with saved minutes.
    for (let window = 0; window < 2; window++) {
      const target = window === 0 ? far.index : random(0, hexCount(map) - 1);
      const from = state.units.get(unit!.id)!.hex;
      const plan = planPath(state, unit!.id, from, target, mode);
      if (!plan || plan.path.length === 0 || plan.days > 7) continue;
      const orders = [{ type: OrderType.Move, unit: unit!.id, path: plan.path, mode }];
      const start = state.calendar.dayIndex;
      const result = resolveWindow(
        state,
        new Map([[state.units.get(unit!.id)!.owner, { orders }]]),
        seed,
      );
      const done = result.events.find((event) => event.type === 'move-completed');
      expect(done).toMatchObject({ hex: target, day: start + plan.days - 1 });
      state = result.state;
      checked += 1;
    }
  }
  expect(checked).toBeGreaterThan(20);
});

test('a standing move shows in the summary and keeps its saved minutes', () => {
  const map = makeMap(grid);
  const start = makeGame(map, [{ id: 1, side: Axis, hex: 48 }]);
  const path = new Array<Direction>(11).fill(0);
  const orders = { orders: [{ type: OrderType.Move, unit: 1, path, mode: March }] };
  const { state } = resolveWindow(start, new Map([[0, orders]]), seed);
  expect(unitSummary(state, 1)).toEqual({
    id: 1,
    name: 'Unit 1',
    kind: 2,
    echelon: 6,
    nation: 1,
    side: Axis,
    owner: 0,
    formation: 1,
    formationName: 'Formation 1',
    strength: 100,
    cohesion: 100,
    fatigue: 0,
    mobility: 1,
    posture: Posture.Hold,
    hex: 58,
    standingMove: { mode: March, path: [0], destination: 59, days: 1 },
  });
  // 20 of 250 minutes are saved for the hex in the east only.
  expect(planPath(state, 1, 58, 59, March)).toEqual({ path: [0], days: 1, cost: 230 });
  expect(planPath(state, 1, 58, 57, March)?.cost).toBe(250);
  // From a waypoint the plan has no saved minutes.
  expect(planPath(state, 1, 57, 59, March)?.cost).toBe(500);
  expect(pathPlan(state, 1, [0], March)?.cost).toBe(230);
});

test('impossible plans give null', () => {
  const map = makeMap(grid, (records) => {
    for (const direction of [0, 1, 2, 3, 4, 5] as const) {
      setSide(grid, records, ESCARPMENT, 40, direction);
    }
  });
  const state = makeGame(map, [{ id: 1, side: Axis, hex: 48, mobility: 2 }]);
  expect(planPath(state, 1, 48, 40, March)).toBeNull();
  expect(planPath(state, 1, 48, 9999, March)).toBeNull();
  expect(planPath(state, 1, 48, 48, March)).toEqual({ path: [], days: 0, cost: 0 });
  expect(pathPlan(state, 1, [3], March)).toBeNull();
  expect(() => unitSummary(state, 5)).toThrow(/no unit 5/);
  state.units.get(1)!.hex = OFF_MAP;
  expect(reachableHexes(state, 1, March)).toEqual([]);
  expect(pathPlan(state, 1, [3], March)).toBeNull();
  expect(orderableUnits(state, 0)).toEqual([]);
});

test('the lists for the screens', () => {
  expect(marchModes.map((mode) => mode.id)).toEqual(Object.values(MarchMode));
  expect(postures.map((posture) => posture.id)).toEqual(Object.values(Posture));
  const map = makeMap(grid);
  const state = makeGame(map, [
    { id: 2, side: Axis, hex: 1 },
    { id: 1, side: Axis, hex: 1 },
    { id: 3, side: Side.Allies, hex: 20 },
  ]);
  expect(orderableUnits(state, 0)).toEqual([1, 2]);
  expect(orderableUnits(state, 1)).toEqual([3]);
});

test('each issue has a sentence', () => {
  const codes: OrderIssueCode[] = ['not-owner', 'hexside-forbidden', 'no-next-week'];
  for (const code of codes) expect(describeOrderIssue({ code })).toMatch(/^[A-Z].*\.$/);
});
