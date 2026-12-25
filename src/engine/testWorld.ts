/** Small maps and games for the movement tests. All content is invented. */
import { DIRECTIONS, type GridSize, hexCount, neighbourIndex, oppositeDirection } from './hex';
import {
  MAX_ELEVATION,
  TERRAIN_COUNT,
  Terrain,
  type TheatreMap,
  decodeMap,
  registerMap,
} from './map';
import { canStandIn } from './marchTable';
import { createGame } from './scenario';
import { type HexRecord, buildMapFile } from './testScenario';
import type { testRandom } from './testRandom';
import {
  Echelon,
  type GameState,
  type Mobility,
  Nation,
  type Posture,
  SIDES,
  Side,
  UnitKind,
} from './types';
import { STACK_LIMIT, defaultMobility, stackPoints } from './units';

type Random = ReturnType<typeof testRandom>;

export const TERRAIN = 0;
export const ELEVATION = 1;
export const ESCARPMENT = 2;
export const WATERCOURSE = 3;
export const ROAD = 4;
export const TRACK = 5;
export const RAIL = 6;
export const FLAGS = 7;

export type HexBytes = [number, number, number, number, number, number, number, number];

/** A flat desert map. `change` edits the records before the map is made. */
export function makeMap(
  grid: GridSize,
  change: (records: HexBytes[]) => void = () => {},
): TheatreMap {
  const records = Array.from({ length: hexCount(grid) }, (): HexBytes => [
    Terrain.FlatDesert,
    2,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
  change(records);
  const map = decodeMap(buildMapFile(grid, (index) => records[index] as HexRecord));
  registerMap(map);
  return map;
}

/** Sets a hexside bit in both hexes. */
export function setSide(
  grid: GridSize,
  records: HexBytes[],
  layer: number,
  hex: number,
  direction: (typeof DIRECTIONS)[number],
): void {
  const other = neighbourIndex(grid, hex, direction);
  if (other < 0) return;
  records[hex]![layer]! |= 1 << direction;
  records[other]![layer]! |= 1 << oppositeDirection(direction);
}

/** A map with random terrain, cliffs, rivers, roads and heights. */
export function makeRandomMap(grid: GridSize, random: Random): TheatreMap {
  return makeMap(grid, (records) => {
    records.forEach((record, hex) => {
      record[TERRAIN] = random(0, 2) > 0 ? Terrain.StonyDesert : random(0, TERRAIN_COUNT - 1);
      record[ELEVATION] = random(0, 2) > 0 ? 2 : random(0, MAX_ELEVATION);
      if (random(0, 40) === 0) record[FLAGS] = 32;
      for (const direction of DIRECTIONS) {
        if (random(0, 12) === 0) setSide(grid, records, ESCARPMENT, hex, direction);
        if (random(0, 25) === 0) setSide(grid, records, WATERCOURSE, hex, direction);
        if (random(0, 8) === 0) setSide(grid, records, ROAD, hex, direction);
        if (random(0, 12) === 0) setSide(grid, records, TRACK, hex, direction);
        if (random(0, 25) === 0) setSide(grid, records, RAIL, hex, direction);
      }
    });
  });
}

export interface TestUnit {
  readonly id: number;
  readonly side: Side;
  readonly hex: number;
  readonly kind?: UnitKind;
  readonly echelon?: Echelon;
  readonly posture?: Posture;
  readonly mobility?: Mobility;
  readonly strength?: number;
}

/** A game of 2 seats, 28 days. Seat 0 is the Axis and seat 1 is the Allies. */
export function makeGame(map: TheatreMap, units: readonly TestUnit[], days = 28): GameState {
  return createGame(
    {
      id: 'world',
      name: 'Test World',
      map,
      startDay: 0,
      endDay: days,
      formations: SIDES.map((side) => ({
        id: side,
        name: `Formation ${side}`,
        side,
        nation: side === Side.Axis ? Nation.Italy : Nation.Commonwealth,
        echelon: Echelon.Division,
        parent: 0,
        headquarters: 0,
      })),
      units: units.map(({ side, hex, kind, echelon, ...rest }) => ({
        ...rest,
        name: `Unit ${rest.id}`,
        kind: kind ?? UnitKind.Infantry,
        echelon: echelon ?? Echelon.Battalion,
        formation: side,
        hex: { col: hex % map.cols, row: Math.floor(hex / map.cols) },
      })),
      commands: SIDES.map((side) => ({
        id: side,
        name: `Command ${side}`,
        side,
        formations: [side],
        units: [],
        functions: [],
      })),
      seatLists: [SIDES.map((side) => ({ side, commanderInChief: true, commands: [side] }))],
      control: [],
    },
    { seatCount: 2 },
  );
}

/**
 * Random units in legal hexes. Units of two sides never share a hex. A crowded game has large units,
 * with the Axis in the west and the Allies in the east.
 */
export function randomUnits(
  map: TheatreMap,
  count: number,
  random: Random,
  isCrowded = false,
): TestUnit[] {
  const units: TestUnit[] = [];
  const stacks = new Map<number, { side: Side; points: number }>();
  const kinds = Object.values(UnitKind);
  for (let tries = 0; units.length < count && tries < count * 50; tries++) {
    const hex = random(0, hexCount(map) - 1);
    const isWest = isCrowded ? (hex % map.cols) * 2 < map.cols : random(0, 1) === 1;
    const side = isWest ? Side.Axis : Side.Allies;
    const kind = kinds[random(0, kinds.length - 1)]!;
    const echelon = isCrowded || random(0, 5) === 0 ? Echelon.Brigade : Echelon.Battalion;
    if (!canStandIn(map, defaultMobility(kind), hex)) continue;
    const stack = stacks.get(hex) ?? { side, points: 0 };
    const points = stack.points + stackPoints({ kind, echelon });
    if (stack.side !== side || points > STACK_LIMIT) continue;
    stacks.set(hex, { side, points });
    units.push({
      id: units.length + 1,
      side,
      hex,
      kind,
      echelon,
      posture: random(1, 6) as Posture,
    });
  }
  return units;
}
