import { describe, expect, test } from 'vitest';
import frontierText from '../../data/scenarios/m3-frontier.json?raw';
import { windowLength } from './calendar';
import { decodeMap, hexIndex, registerMap } from './index';
import { OrderType } from './orders';
import { planPath, reachableHexes } from './planning';
import { resolveWindow } from './resolve';
import { ScenarioError, createGame } from './scenario';
import { parseScenario } from './scenarioFile';
import { Echelon, MarchMode, SIDES } from './types';
import { viewFor } from './view';

// The browser code has no Node types, so the import has a type here.
const moduleName: string = 'node:fs';
// eslint-disable-next-line no-restricted-syntax -- A test reads the map file. The rules do not.
const { readFileSync } = (await import(moduleName)) as {
  readFileSync: (path: string) => Uint8Array;
};
const map = decodeMap(new Uint8Array(readFileSync('public/map/theatre.bin')));
const theatre = JSON.parse(new TextDecoder().decode(readFileSync('public/map/theatre.json'))) as {
  features: { id: string; col: number; row: number }[];
};
registerMap(map);

interface File {
  units: Record<string, unknown>[];
  [key: string]: unknown;
}
const file = (): File => JSON.parse(frontierText) as File;
const scenario = parseScenario(file());

describe('the frontier scenario', () => {
  test('it has a seat list for 2 to 10 seats, and each seat has units', () => {
    expect(scenario.seatLists.map((list) => list.length)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (let seatCount = 2; seatCount <= 10; seatCount++) {
      const state = createGame(scenario, { seatCount });
      expect(state.units.size).toBe(30);
      const owners = new Set([...state.units.values()].map((unit) => unit.owner));
      expect(owners.size).toBe(seatCount);
      expect(state.calendar).toMatchObject({ startDay: 0, endDay: 56 });
    }
  });

  test('each unit starts in a named place', () => {
    const places = new Set(theatre.features.map(({ col, row }) => hexIndex(map, { col, row })));
    for (const unit of createGame(scenario, { seatCount: 2 }).units.values()) {
      expect(places.has(unit.hex)).toBe(true);
      expect(unit.name).toMatch(/\(test\)$/);
    }
  });

  test('both sides plan and march for 8 weeks', () => {
    let state = createGame(scenario, { seatCount: 2 });
    const place = (id: string): number =>
      hexIndex(
        map,
        theatre.features.find((feature) => feature.id === id)!,
      );
    const goals = new Map([
      [4, place('sidi-barrani')],
      [9, place('siwa')],
      [12, place('misheifa')],
      [109, place('fort-maddalena')],
      [112, place('gambut')],
      [115, place('el-alamein')],
    ]);
    while (windowLength(state.calendar) > 0) {
      const orders = new Map(
        [...state.seats.keys()].map((seat) => {
          const moves = [...goals].flatMap(([id, goal]) => {
            const unit = state.units.get(id)!;
            if (unit.owner !== seat) return [];
            const plan = planPath(state, id, unit.hex, goal, MarchMode.March);
            expect(plan).not.toBeNull();
            return [{ type: OrderType.Move, unit: id, path: plan!.path, mode: MarchMode.March }];
          });
          return [seat, { orders: moves }] as const;
        }),
      );
      const result = resolveWindow(state, orders, new Uint8Array(32).fill(1));
      expect(result.events.some((event) => event.type === 'order-rejected')).toBe(false);
      state = result.state;
    }
    expect(state.units.get(115)!.hex).toBe(place('el-alamein'));
    for (const side of SIDES) expect(viewFor(state, side).enemyContacts.length).toBeGreaterThan(0);
    expect(
      reachableHexes(createGame(scenario, { seatCount: 2 }), 9, MarchMode.March).length,
    ).toBeGreaterThan(500);
  });
});

test.each<[string, (data: File) => unknown, RegExp]>([
  ['a text', () => 'x', /^scenario: expected an object/],
  ['a missing key', (d) => ({ ...d, name: undefined }), /^name: expected a text/],
  ['an unknown key', (d) => ({ ...d, colour: 1 }), /^scenario: unknown key "colour"/],
  ['a new format', (d) => ({ ...d, format: 2 }), /^format: expected an integer from 1 to 1, not 2/],
  ['a bad date', (d) => ({ ...d, start: '1940-02-30' }), /^start: .*not a date/],
  ['a bad hash', (d) => ({ ...d, map: { sha256: 'ab', cols: 1, rows: 1 } }), /^map\.sha256: /],
  [
    'a bad kind',
    (d) => ({ ...d, units: [d.units[0], { ...d.units[1], kind: 'tank' }] }),
    /^units\[1\]\.kind: "tank" is not one of: headquarters, infantry/,
  ],
  [
    'a hex off the map',
    (d) => ({ ...d, units: [{ ...d.units[0], hex: [227, 0] }] }),
    /^units\[0\]\.hex: hex 227, 0 is off the map/,
  ],
  [
    'a wrong box',
    (d) => ({ ...d, control: [{ side: 'axis', cols: [5, 4], rows: [0, 1] }] }),
    /^control\[0\]\.cols: the first number/,
  ],
  [
    'a strength above 100',
    (d) => ({ ...d, units: [{ ...d.units[0], strength: 101 }] }),
    /^units\[0\]\.strength: expected an integer from 0 to 100, not 101/,
  ],
])('%s gives a clear error', (_, change, message) => {
  const parse = () => parseScenario(change(file()));
  expect(parse).toThrow(ScenarioError);
  expect(parse).toThrow(message);
});

test('createGame refuses a unit in the sea and a hex that is too full', () => {
  const create = (hex: { col: number; row: number }, count: number) => () =>
    createGame(
      {
        ...scenario,
        units: scenario.units.map((unit, i) => (i < count ? { ...unit, hex } : unit)),
      },
      { seatCount: 2 },
    );
  expect(create({ col: 0, row: 0 }, 1)).toThrow(/cannot be in hex/);
  // All Axis units as brigades in one hex.
  const units = scenario.units.map((unit) => ({
    ...unit,
    echelon: Echelon.Brigade,
    hex: unit.id < 100 ? { col: 141, row: 76 } : unit.hex,
  }));
  expect(() => createGame({ ...scenario, units }, { seatCount: 2 })).toThrow(/stacking points/);
});
