import { expect, test } from 'vitest';
import type { Direction } from './hex';
import { decodeMap, registerMap } from './map';
import { canStandIn } from './marchTable';
import { OrderType, type Orders } from './orders';
import { planPath, reachableHexes } from './planning';
import { resolveWindow } from './resolve';
import { testRandom } from './testRandom';
import { type TestUnit, makeGame } from './testWorld';
import { MarchMode, Mobility, Side, UnitKind } from './types';

const moduleName: string = 'node:fs';
// eslint-disable-next-line no-restricted-syntax -- A test reads the map file. The rules do not.
const { readFileSync } = (await import(moduleName)) as {
  readFileSync: (path: string) => Uint8Array;
};
const map = decodeMap(new Uint8Array(readFileSync('public/map/theatre.bin')));
registerMap(map);

function median(count: number, action: (i: number) => unknown): number {
  const times = Array.from({ length: count }, (_, i) => {
    const start = performance.now();
    action(i);
    return performance.now() - start;
  });
  return times.sort((a, b) => a - b)[count >> 1]!;
}

const KINDS = [UnitKind.Infantry, UnitKind.Armour, UnitKind.Reconnaissance, UnitKind.Artillery];

/** 3,000 units from Tunis to the Nile. The sides mix in all areas, so contacts are frequent. */
function stressUnits(): TestUnit[] {
  const random = testRandom(5);
  const units: TestUnit[] = [];
  const used = new Set<number>();
  while (units.length < 3000) {
    const hex = random(60, 128) * map.cols + random(0, map.cols - 1);
    if (used.has(hex) || !canStandIn(map, Mobility.Motorised, hex)) continue;
    used.add(hex);
    const id = units.length + 1;
    // Bands of 20 columns: one side has a band to itself.
    const side = Math.floor((hex % map.cols) / 20) % 2 ? Side.Axis : Side.Allies;
    units.push({ id, hex, side, kind: KINDS[id % 4]!, mobility: Mobility.Motorised });
  }
  return units;
}

// The limits are far above the measured times. They stop a change of order of magnitude only.
test('a window with 3,000 moving units, and the plans of one unit', () => {
  const state = makeGame(map, stressUnits());
  const random = testRandom(6);
  const orders = new Map<number, Orders>(
    [0, 1].map((seat) => [
      seat,
      {
        orders: [...state.units.values()]
          .filter((unit) => unit.owner === seat)
          .flatMap((unit) => {
            let path: readonly Direction[] = [];
            for (let tries = 0; path.length === 0 && tries < 20; tries++) {
              const goal = unit.hex + random(-15, 15) + map.cols * random(-10, 10);
              path = planPath(state, unit.id, unit.hex, goal, MarchMode.March)?.path ?? [];
            }
            if (path.length === 0) return [];
            return [{ type: OrderType.Move, unit: unit.id, path, mode: MarchMode.March }];
          }),
      },
    ]),
  );
  const seed = new Uint8Array(32);
  const moving = orders.get(0)!.orders.length + orders.get(1)!.orders.length;
  let steps = 0;
  const window = median(5, () => {
    const { events } = resolveWindow(state, orders, seed);
    steps = events.filter((event) => event.type === 'unit-moved').length;
  });

  // From Tripoli to El Alamein.
  const [from, to] = [66 * map.cols + 40, 92 * map.cols + 188];
  const unit = state.units.get(2)!;
  unit.hex = from;
  // Desert hexes 10 to 30 hexes from the start of the short plans.
  const nearby = (i: number): number => (95 + (i % 9)) * map.cols + 150 + i;
  const far = median(21, () => planPath(state, 2, from, to, MarchMode.March));
  const near = median(21, (i) =>
    planPath(state, 2, 95 * map.cols + 140, nearby(i), MarchMode.March),
  );
  const tactical = median(21, () => planPath(state, 2, from, to, MarchMode.Tactical));
  const reach = median(21, () => reachableHexes(state, 2, MarchMode.Forced));
  const count = reachableHexes(state, 2, MarchMode.Forced).length;
  console.info(
    `Window: ${moving} moves, ${steps} steps, ${window.toFixed(0)} ms. Medians: ` +
      `planPath across the map ${far.toFixed(1)} ms, near ${near.toFixed(1)} ms, ` +
      `tactical ${tactical.toFixed(1)} ms, reachableHexes ${reach.toFixed(1)} ms (${count} hexes).`,
  );
  expect(planPath(state, 2, from, to, MarchMode.March)!.path.length).toBeGreaterThan(140);
  expect(planPath(state, 2, 95 * map.cols + 140, nearby(20), MarchMode.March)).not.toBeNull();
  expect(moving).toBeGreaterThan(2900);
  expect(window).toBeLessThan(5000);
  expect(far).toBeLessThan(250);
  expect(reach).toBeLessThan(250);
}, 60_000);
