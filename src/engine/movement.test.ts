import { describe, expect, test } from 'vitest';
import type { GameEvent } from './events';
import { DIRECTIONS, type Direction, hexCount } from './hex';
import { Terrain, type TheatreMap } from './map';
import { canStandIn, costTable, neighbourTable } from './marchTable';
import { type MoveOrder, type Order, OrderType, type Orders, findMove } from './orders';
import { type Resolution, resolveWindow } from './resolve';
import { hashState } from './serialize';
import { testRandom } from './testRandom';
import {
  ESCARPMENT,
  ROAD,
  TERRAIN,
  type TestUnit,
  makeGame,
  makeMap,
  makeRandomMap,
  randomUnits,
  setSide,
} from './testWorld';
import { Echelon, type GameState, MarchMode, Posture, type SeatId, Side, UnitKind } from './types';
import { STACK_LIMIT, conditionOf, stackPoints } from './units';

const { Axis, Allies } = Side;
const seed = new Uint8Array(32).fill(9);
const grid = { cols: 12, rows: 9 };
const flat = makeMap(grid);
/** Row 4 of the grid runs from hex 48 to hex 59. */
const ROW = 48;

const east = (count: number): Direction[] => new Array<Direction>(count).fill(0);
const west = (count: number): Direction[] => new Array<Direction>(count).fill(3);
const move = (
  unit: number,
  path: readonly Direction[],
  mode: MarchMode = MarchMode.March,
): MoveOrder => ({ type: OrderType.Move, unit, path, mode });

function run(state: GameState, ...orders: Order[]): Resolution {
  const bySeat = new Map<SeatId, Orders>(
    [...state.seats.keys()].map((seat) => [
      seat,
      {
        orders: orders.filter(
          (order) => 'unit' in order && state.units.get(order.unit)?.owner === seat,
        ),
      },
    ]),
  );
  return resolveWindow(state, bySeat, seed);
}

type EventOf<T extends GameEvent['type']> = Extract<GameEvent, { type: T }>;
function eventsOf<T extends GameEvent['type']>(result: Resolution, type: T): EventOf<T>[] {
  return result.events.filter((event): event is EventOf<T> => event.type === type);
}
const hexOf = (result: Resolution, unit: number) => result.state.units.get(unit)!.hex;

describe('march', () => {
  test('a foot battalion marches 360 minutes in a day and saves the rest', () => {
    const state = makeGame(flat, [{ id: 1, side: Axis, hex: ROW }], 7);
    const result = run(state, move(1, east(11)));
    // 7 days of 360 minutes are 2520. Each hex costs 250.
    expect(hexOf(result, 1)).toBe(ROW + 10);
    expect(result.state.marchMinutes.get(1)).toBe(20);
    expect(findMove(result.state, 1)?.path).toEqual([0]);
    const steps = eventsOf(result, 'unit-moved');
    expect(steps).toHaveLength(10);
    // 250 minutes are 17 beats of 15 minutes.
    expect(steps[0]).toEqual({
      type: 'unit-moved',
      day: 0,
      pulse: 2,
      beat: 4,
      unit: 1,
      from: ROW,
      to: ROW + 1,
      mode: MarchMode.March,
    });
    // An early hex of the path belongs to the side.
    expect(result.state.control[ROW + 3]).toBe(Axis);
  });

  test('a completed move leaves the standing orders', () => {
    const result = run(makeGame(flat, [{ id: 1, side: Axis, hex: ROW }]), move(1, east(2)));
    expect(result.state.standing).toEqual([]);
    expect(result.state.marchMinutes.size).toBe(0);
    expect(eventsOf(result, 'move-completed')).toMatchObject([{ unit: 1, hex: ROW + 2 }]);
  });

  test('a new order keeps the saved minutes only in the same direction', () => {
    const first = run(makeGame(flat, [{ id: 1, side: Axis, hex: ROW }]), move(1, east(11))).state;
    const minutesAfter = (path: readonly Direction[]) => {
      const state = structuredClone(first);
      state.calendar.endDay = state.calendar.dayIndex + 1;
      return run(state, move(1, path));
    };
    expect(hexOf(minutesAfter([0]), 1)).toBe(ROW + 11);
    expect(eventsOf(minutesAfter([0]), 'unit-moved')[0]).toMatchObject({ pulse: 2, beat: 3 });
    expect(eventsOf(minutesAfter([1]), 'unit-moved')[0]).toMatchObject({ pulse: 2, beat: 4 });
  });

  test('a forced march adds fatigue on each day of march', () => {
    const units: TestUnit[] = [
      { id: 1, side: Axis, hex: ROW },
      { id: 2, side: Axis, hex: ROW },
    ];
    const { state } = run(
      makeGame(flat, units),
      move(1, east(3), MarchMode.Forced),
      move(2, east(3)),
    );
    // 750 minutes at 480 a day.
    expect(state.conditions.get(1)!.fatigue).toBe(20);
    expect(state.conditions.get(2)!.fatigue).toBe(0);
  });

  test('a step that is not legal any more cancels the order', () => {
    const cliff = makeMap(grid, (records) => setSide(grid, records, ESCARPMENT, ROW + 1, 0));
    const state = makeGame(cliff, [{ id: 1, side: Axis, hex: ROW, kind: UnitKind.Armour }]);
    state.standing = [move(1, east(4))];
    const result = run(state);
    expect(hexOf(result, 1)).toBe(ROW + 1);
    expect(result.state.standing).toEqual([]);
    expect(eventsOf(result, 'move-cancelled')).toMatchObject([
      { unit: 1, hex: ROW + 1, reason: 'illegal-step' },
    ]);
  });

  test('a unit off the map loses its order', () => {
    const state = makeGame(flat, [{ id: 1, side: Axis, hex: ROW }]);
    state.standing = [move(1, [0])];
    state.units.get(1)!.hex = -1;
    const result = run(state);
    expect(eventsOf(result, 'move-cancelled')).toMatchObject([{ reason: 'off-map' }]);
    expect(result.state.standing).toEqual([]);
  });
});

describe('contact', () => {
  test('contact stops movement, and the order tries again on each day', () => {
    const state = makeGame(flat, [
      { id: 1, side: Axis, hex: ROW, kind: UnitKind.Armour },
      { id: 2, side: Allies, hex: ROW + 5 },
    ]);
    const result = run(state, move(1, east(9)));
    expect(hexOf(result, 1)).toBe(ROW + 4);
    expect(eventsOf(result, 'contact')[0]).toMatchObject({ unit: 1, hex: ROW + 4, enemies: [2] });
    const stops = eventsOf(result, 'move-stopped');
    expect(stops.map((stop) => [stop.day, stop.reason])).toEqual([
      [0, 'contact'],
      ...[1, 2, 3, 4, 5, 6].map((day) => [day, 'enemy-in-path']),
    ]);
    expect(findMove(result.state, 1)?.path).toHaveLength(5);
  });

  test('a unit does not move from zone to zone', () => {
    // The enemy is north-east of the unit, so the next hex to the east is also in its zone.
    const state = makeGame(flat, [
      { id: 1, side: Axis, hex: ROW + 2 },
      { id: 2, side: Allies, hex: 3 * grid.cols + 2 },
    ]);
    const enemyRow = 3 * grid.cols;
    expect(neighbourTable(flat)[(enemyRow + 2) * 6 + 5]).toBe(ROW + 3);
    const result = run(state, move(1, east(3)));
    expect(hexOf(result, 1)).toBe(ROW + 2);
    expect(eventsOf(result, 'move-stopped').every((stop) => stop.reason === 'enemy-zone')).toBe(
      true,
    );
  });

  test('to leave a zone costs 60 minutes', () => {
    const arrival = (units: readonly TestUnit[]) => {
      const [step] = eventsOf(run(makeGame(flat, units), move(1, west(1))), 'unit-moved');
      return step!.day * 24 + step!.pulse * 6 + step!.beat + 1;
    };
    const unit: TestUnit = { id: 1, side: Axis, hex: ROW + 5, kind: UnitKind.Artillery };
    const enemy: TestUnit = { id: 2, side: Allies, hex: ROW + 6 };
    // 47 minutes at 20 a beat, then 107 minutes.
    expect(arrival([unit])).toBe(3);
    expect(arrival([unit, enemy])).toBe(6);
    // A headquarters has no zone. A screen has a light zone, and a light zone does not hold.
    expect(arrival([unit, { ...enemy, kind: UnitKind.Headquarters }])).toBe(3);
    expect(arrival([unit, { ...enemy, posture: Posture.Screen }])).toBe(3);
  });

  test('a screen delays a march and does not stop it', () => {
    const screen: TestUnit = {
      id: 2,
      side: Allies,
      hex: 2 * grid.cols + 5,
      posture: Posture.Screen,
    };
    const unit: TestUnit = { id: 1, side: Axis, hex: 3 * grid.cols, kind: UnitKind.Armour };
    const free = run(makeGame(flat, [unit]), move(1, east(10)));
    const slow = run(makeGame(flat, [unit, screen]), move(1, east(10)));
    expect(hexOf(slow, 1)).toBe(3 * grid.cols + 10);
    expect(eventsOf(slow, 'move-stopped')).toEqual([]);
    const beats = (result: Resolution) => {
      const { day, pulse, beat } = eventsOf(result, 'move-completed')[0]!;
      return day * 24 + pulse * 6 + beat;
    };
    // The path crosses 2 hexes of the light zone: 120 minutes at 15 a beat.
    expect(beats(slow) - beats(free)).toBe(8);
  });

  test('a cliff stops a zone', () => {
    const cliff = makeMap(grid, (records) => setSide(grid, records, ESCARPMENT, ROW + 4, 0));
    const units: TestUnit[] = [
      { id: 1, side: Axis, hex: ROW },
      { id: 2, side: Allies, hex: ROW + 5 },
    ];
    expect(eventsOf(run(makeGame(cliff, units), move(1, east(4))), 'contact')).toEqual([]);
    expect(eventsOf(run(makeGame(flat, units), move(1, east(4))), 'contact')).toHaveLength(1);
  });

  test('two enemies do not enter one hex, and do not change places', () => {
    const units = (gap: number): TestUnit[] => [
      { id: 1, side: Axis, hex: ROW + 2, kind: UnitKind.Headquarters },
      { id: 2, side: Allies, hex: ROW + 2 + gap, kind: UnitKind.Headquarters },
    ];
    // No zones here: the units are headquarters.
    const meeting = run(makeGame(flat, units(2)), move(1, east(3)), move(2, west(3)));
    expect([hexOf(meeting, 1), hexOf(meeting, 2)]).toEqual([ROW + 2, ROW + 4]);
    expect(eventsOf(meeting, 'move-stopped').slice(0, 2)).toMatchObject([
      { unit: 1, toward: ROW + 3, reason: 'meeting' },
      { unit: 2, toward: ROW + 3, reason: 'meeting' },
    ]);
    const swap = run(makeGame(flat, units(1)), move(1, east(1)), move(2, west(1)));
    expect([hexOf(swap, 1), hexOf(swap, 2)]).toEqual([ROW + 2, ROW + 3]);
    expect(eventsOf(swap, 'move-stopped')[0]).toMatchObject({ reason: 'enemy-in-path' });
  });

  test('a unit enters a hex in the beat after its enemy left', () => {
    const units: TestUnit[] = [
      { id: 1, side: Axis, hex: ROW + 2, kind: UnitKind.Headquarters },
      { id: 2, side: Allies, hex: ROW + 3, kind: UnitKind.Headquarters },
    ];
    const result = run(makeGame(flat, units), move(1, east(1)), move(2, east(1)));
    const [first, second] = eventsOf(result, 'unit-moved');
    expect(first).toMatchObject({ unit: 2, pulse: 0, beat: 2 });
    expect(second).toMatchObject({ unit: 1, pulse: 0, beat: 3 });
    expect(eventsOf(result, 'move-stopped')).toEqual([]);
  });
});

describe('stacking', () => {
  const brigade = (id: number, hex: number): TestUnit => ({
    id,
    side: Axis,
    hex,
    echelon: Echelon.Brigade,
  });

  test('a full hex refuses the units that arrive last', () => {
    // 5 brigades have 45 points. The first of two more battalions finds room.
    const units: TestUnit[] = [
      ...[1, 2, 3, 4, 5].map((id) => brigade(id, ROW + 2)),
      { id: 6, side: Axis, hex: ROW + 1 },
      { id: 7, side: Axis, hex: ROW + 3 },
    ];
    const result = run(makeGame(flat, units), move(6, east(1)), move(7, west(1)));
    const inside = [6, 7].filter((id) => hexOf(result, id) === ROW + 2);
    expect(inside).toHaveLength(1);
    const outside = inside[0] === 6 ? 7 : 6;
    expect(eventsOf(result, 'move-delayed').map((event) => event.unit)).toEqual(
      new Array(eventsOf(result, 'move-delayed').length).fill(outside),
    );
    expect(findMove(result.state, outside)).toBeDefined();
  });

  test('a unit that must stay keeps its hex full for the unit behind it', () => {
    const units: TestUnit[] = [
      ...[1, 2, 3, 4, 5].map((id) => brigade(id, ROW + 3)),
      ...[11, 12, 13, 14, 15].map((id) => brigade(id, ROW + 2)),
      brigade(20, ROW + 1),
    ];
    const result = run(makeGame(flat, units), move(11, east(1)), move(20, east(1)));
    expect(hexOf(result, 11)).toBe(ROW + 2);
    expect(hexOf(result, 20)).toBe(ROW + 1);
  });

  test('a unit can enter a full hex when another unit leaves in the same beat', () => {
    const units = [1, 2, 3, 4, 5].map((id) => brigade(id, ROW + 2));
    const result = run(
      makeGame(flat, [...units, brigade(6, ROW + 1)]),
      move(1, east(1)),
      move(6, east(1)),
    );
    expect(hexOf(result, 6)).toBe(ROW + 2);
    expect(eventsOf(result, 'move-delayed')).toEqual([]);
  });
});

describe('control', () => {
  test('a side takes the hexes that only it influences', () => {
    const state = makeGame(flat, [
      { id: 1, side: Axis, hex: ROW + 3 },
      { id: 2, side: Allies, hex: ROW + 5 },
    ]);
    const { control } = run(state).state;
    expect([2, 3, 4, 5, 6].map((col) => control[ROW + col])).toEqual([
      Axis,
      Axis,
      0,
      Allies,
      Allies,
    ]);
    expect(control[ROW]).toBe(0);
  });
});

/** Mirrors a hex index north to south. The count of rows is odd, so the shift of rows stays. */
const flipHex = (map: TheatreMap, hex: number): number =>
  (map.rows - 1 - Math.floor(hex / map.cols)) * map.cols + (hex % map.cols);
const FLIP: readonly Direction[] = [0, 5, 4, 3, 2, 1];

function flipMap(map: TheatreMap): TheatreMap {
  const bits = (value: number): number =>
    DIRECTIONS.reduce<number>((sum, d) => sum | (((value >>> d) & 1) << FLIP[d]!), 0);
  return makeMap(map, (records) => {
    records.forEach((_, hex) => {
      const at = flipHex(map, hex);
      records[hex] = [
        map.terrain[at]!,
        map.elevation[at]!,
        bits(map.escarpment[at]!),
        bits(map.watercourse[at]!),
        bits(map.road[at]!),
        bits(map.track[at]!),
        bits(map.rail[at]!),
        map.flags[at]!,
      ];
    });
  });
}

/** Random legal paths. Each unit gets an order in most windows. */
function randomOrders(
  state: GameState,
  map: TheatreMap,
  random: ReturnType<typeof testRandom>,
): MoveOrder[] {
  const orders: MoveOrder[] = [];
  const modes = Object.values(MarchMode);
  for (const unit of state.units.values()) {
    if (random(0, 3) === 0) continue;
    const costs = costTable(map, conditionOf(state, unit).mobility, MarchMode.March);
    const path: Direction[] = [];
    let hex = unit.hex;
    const heading = random(0, 5);
    for (let length = random(1, 12); length > 0; length--) {
      const direction = ((heading + random(-1, 1) + 6) % 6) as Direction;
      if (costs[hex * 6 + direction] === 0) continue;
      path.push(direction);
      hex = neighbourTable(map)[hex * 6 + direction]!;
    }
    orders.push(move(unit.id, path, modes[random(0, 2)]));
  }
  return orders;
}

/** The units that break a rule of position. One expect for each unit is slow. */
function badPositions(state: GameState, map: TheatreMap): number[] {
  const stacks = new Map<number, { side: Side; points: number }>();
  const bad: number[] = [];
  for (const unit of state.units.values()) {
    const stack = stacks.get(unit.hex) ?? { side: unit.side, points: 0 };
    stack.points += stackPoints(unit);
    stacks.set(unit.hex, stack);
    const isLegal =
      canStandIn(map, conditionOf(state, unit).mobility, unit.hex) &&
      stack.side === unit.side &&
      stack.points <= STACK_LIMIT &&
      state.control[unit.hex] === unit.side;
    if (!isLegal) bad.push(unit.id);
  }
  return bad;
}

describe('random games', () => {
  const size = { cols: 13, rows: 11 };

  test('no unit ends in an illegal hex, with an enemy, or over the stacking limit', () => {
    let steps = 0;
    const reasons = new Set<string>();
    for (let game = 1; game <= 40; game++) {
      const random = testRandom(game);
      const map = makeRandomMap(size, random);
      let state = makeGame(map, randomUnits(map, random(10, 300), random, game % 2 === 0));
      expect(badPositions(state, map)).toEqual([]);
      for (let window = 0; window < 3; window++) {
        const result = run(state, ...randomOrders(state, map, random));
        expect(eventsOf(result, 'order-rejected')).toEqual([]);
        state = result.state;
        expect(badPositions(state, map)).toEqual([]);
        steps += eventsOf(result, 'unit-moved').length;
        for (const { reason } of eventsOf(result, 'move-stopped')) reasons.add(reason);
        for (const { reason } of eventsOf(result, 'move-delayed')) reasons.add(reason);
      }
    }
    expect(steps).toBeGreaterThan(1000);
    // The random games reach each kind of stop.
    expect([...reasons].sort()).toEqual([
      'contact',
      'enemy-in-path',
      'enemy-zone',
      'meeting',
      'stacking',
    ]);
  }, 60_000);

  test('the mirrored game with the sides exchanged gives the mirrored result', () => {
    for (let game = 100; game < 125; game++) {
      const random = testRandom(game);
      const map = makeRandomMap(size, random);
      const mirror = flipMap(map);
      const units = randomUnits(map, 80, random);
      let state = makeGame(map, units);
      let other = makeGame(
        mirror,
        units.map((unit) => ({
          ...unit,
          side: unit.side === Axis ? Allies : Axis,
          hex: flipHex(map, unit.hex),
        })),
      );
      for (let window = 0; window < 3; window++) {
        const orders = randomOrders(state, map, random);
        const mirrored = orders.map((order) => ({
          ...order,
          path: order.path.map((direction) => FLIP[direction]!),
        }));
        state = run(state, ...orders).state;
        other = run(other, ...mirrored).state;
      }
      for (const [id, unit] of state.units) {
        expect(other.units.get(id)!.hex).toBe(flipHex(map, unit.hex));
      }
      expect(other.marchMinutes).toEqual(state.marchMinutes);
      expect(other.conditions).toEqual(state.conditions);
      for (let hex = 0; hex < hexCount(map); hex++) {
        const owner = state.control[hex]!;
        expect(other.control[flipHex(map, hex)]).toBe(owner === 0 ? 0 : 3 - owner);
      }
      const seen = [...other.sightings].map(([id, sighting]) => [
        id,
        { ...sighting, hex: flipHex(map, sighting.hex) },
      ]);
      expect(seen).toEqual([...state.sightings]);
    }
  }, 60_000);

  test('the sequence of the orders does not change the result', () => {
    const random = testRandom(77);
    const map = makeRandomMap(size, random);
    const state = makeGame(map, randomUnits(map, 100, random));
    const orders = randomOrders(state, map, random);
    const first = run(state, ...orders);
    const second = run(state, ...orders.reverse());
    expect(second.dayHashes).toEqual(first.dayHashes);
    expect(hashState(second.state)).toEqual(hashState(first.state));
  });
});

test('a road crosses a cliff and a mountain', () => {
  const map = makeMap(grid, (records) => {
    records[ROW + 2]![TERRAIN] = Terrain.Mountains;
    setSide(grid, records, ESCARPMENT, ROW + 1, 0);
    setSide(grid, records, ROAD, ROW + 1, 0);
    setSide(grid, records, ROAD, ROW + 2, 0);
  });
  const state = makeGame(map, [{ id: 1, side: Axis, hex: ROW, kind: UnitKind.Armour }]);
  expect(hexOf(run(state, move(1, east(4))), 1)).toBe(ROW + 4);
});
