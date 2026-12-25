import { expect, test } from 'vitest';
import { type Scenario, ScenarioError, createGame } from './scenario';
import { TEST_GRID, buildTestScenario } from './testScenario';
import { OFF_MAP, Posture, SIDES, Side } from './types';

const scenario = buildTestScenario();
const owners = (seatCount: number) =>
  [...createGame(scenario, { seatCount }).units.values()].map((unit) => unit.owner);

test.each([2, 3, 10])(
  'a game with %i seats has a chief on each side and an owner for each unit',
  (seatCount) => {
    const state = createGame(scenario, { seatCount });
    expect([...state.seats.keys()]).toEqual(Array.from({ length: seatCount }, (_, i) => i));
    for (const side of SIDES) {
      const seats = [...state.seats.values()].filter((seat) => seat.side === side);
      expect(seats.filter((seat) => seat.commanderInChief)).toHaveLength(1);
    }
    for (const unit of state.units.values())
      expect(state.seats.get(unit.owner)?.side).toBe(unit.side);
  },
);

test('the command lists set the owners', () => {
  // Units 1 to 8 of the Axis, then units 101 to 108 of the Allies.
  expect(owners(2)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
  expect(owners(3)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 1]);
  expect(owners(10)).toEqual([0, 1, 1, 1, 2, 2, 2, 3, 5, 6, 6, 6, 7, 7, 7, 8]);
});

test('the start state', () => {
  const state = createGame(scenario, { seatCount: 2 });
  const unit = state.units.get(3)!;
  expect(unit).toMatchObject({
    side: Side.Axis,
    hex: 2 * TEST_GRID.cols + 7,
    posture: Posture.Hold,
  });
  expect(state.control[unit.hex]).toBe(Side.Axis);
  expect(state.control[2 * TEST_GRID.cols + 19]).toBe(Side.Allies);
  expect(state.nextUnitId).toBe(109);
  expect(state.calendar).toMatchObject({ dayIndex: 0, windowIndex: 0, battleWeek: false });
});

test('a unit can start off the map', () => {
  const units = scenario.units.map((unit) => ({ ...unit, hex: null }));
  const state = createGame({ ...scenario, units }, { seatCount: 2 });
  expect(state.units.get(1)!.hex).toBe(OFF_MAP);
});

test.each<[string, Partial<Scenario>, RegExp]>([
  ['two units with one id', { units: [scenario.units[0]!, scenario.units[0]!] }, /Two units/],
  [
    'a formation loop',
    { formations: scenario.formations.map((f) => (f.id === 1 ? { ...f, parent: 2 } : f)) },
    /loop/,
  ],
  [
    'a unit with no formation',
    { units: scenario.units.map((unit) => ({ ...unit, formation: 77 })) },
    /not one of its units|no formation/,
  ],
  [
    'two sides in one hex',
    { units: scenario.units.map((unit) => ({ ...unit, hex: { col: 4, row: 4 } })) },
    /Two sides/,
  ],
  [
    'a formation with no command',
    { commands: scenario.commands.map((c) => (c.id === 1 ? { ...c, formations: [] } : c)) },
    /No command holds formation 1/,
  ],
  [
    'a side with no chief',
    { seatLists: [scenario.seatLists[0]!.map((seat) => ({ ...seat, commanderInChief: false }))] },
    /commander-in-chief/,
  ],
  [
    'a command with no seat',
    { seatLists: [scenario.seatLists[0]!.map((seat) => ({ ...seat, commands: [] }))] },
    /No seat holds command/,
  ],
  ['no days', { endDay: 0 }, /one day/],
])('%s throws', (_, change, message) => {
  const create = () => createGame({ ...scenario, ...change }, { seatCount: 2 });
  expect(create).toThrow(ScenarioError);
  expect(create).toThrow(message);
});

test('a seat count without a seat list throws', () => {
  for (const seatCount of [1, 4, 11]) {
    expect(() => createGame(scenario, { seatCount })).toThrow(ScenarioError);
  }
});
