/**
 * March rates and the cost of each step. See docs/rules/03-movement.md sections 1 to 3.
 * A cost is in minutes of march. The rules file gives the source of each number.
 */
import { divInt } from './fixed';
import { DIRECTIONS, type Direction, hexCount, neighbourIndex } from './hex';
import { HexFlag, Terrain, type TheatreMap } from './map';
import { MarchMode, Mobility } from './types';

export const PULSES_PER_DAY = 4;
export const BEATS_PER_PULSE = 6;
export const BEATS_PER_DAY = PULSES_PER_DAY * BEATS_PER_PULSE;

/** The cost of a step that the unit cannot make. */
export const NO_STEP = 0;

/** Foot, motorised, armoured car, tracked: the order of the class ids. */
type ByClass = readonly [number, number, number, number];

function forClass(values: ByClass, mobility: Mobility): number {
  return values[mobility - 1]!;
}

/** March minutes in a day-step. Each value is a multiple of BEATS_PER_DAY. */
const DAY_MINUTES: Readonly<Record<MarchMode, ByClass>> = {
  [MarchMode.Tactical]: [360, 240, 240, 240],
  [MarchMode.March]: [360, 480, 480, 360],
  [MarchMode.Forced]: [480, 600, 600, 456],
};

const TERRAIN_COST: Readonly<Record<Terrain, ByClass>> = {
  [Terrain.Sea]: [0, 0, 0, 0],
  [Terrain.Coast]: [250, 60, 48, 52],
  [Terrain.FlatDesert]: [250, 47, 37, 47],
  [Terrain.StonyDesert]: [300, 70, 56, 56],
  [Terrain.SandSea]: [480, 2400, 2400, 2400],
  [Terrain.SaltMarsh]: [400, 240, 240, 240],
  [Terrain.Rough]: [350, 120, 95, 80],
  [Terrain.Hills]: [350, 160, 130, 120],
  [Terrain.Mountains]: [480, 0, 0, 0],
  [Terrain.EscarpmentEdge]: [300, 90, 70, 65],
  [Terrain.Cultivated]: [270, 80, 70, 60],
  [Terrain.Urban]: [250, 60, 50, 60],
  [Terrain.Delta]: [300, 120, 110, 100],
  [Terrain.Wadi]: [400, 140, 120, 90],
};

const ROAD_COST: ByClass = [150, 25, 25, 31];
const TRACK_COST: ByClass = [200, 36, 31, 40];

/** Extra cost of an escarpment hexside on foot. */
const FOOT_ESCARPMENT_COST = 120;

/** Middle height of each elevation band in metres. All values are multiples of 25. */
const BAND_METRES: readonly number[] = [
  -25, 25, 75, 125, 175, 225, 275, 350, 450, 550, 700, 900, 1125, 1375, 1750, 2000,
];
const METRES_PER_CLIMB_MINUTE = 5;

export function dayMinutes(mobility: Mobility, mode: MarchMode): number {
  return forClass(DAY_MINUTES[mode], mobility);
}

export function beatMinutes(mobility: Mobility, mode: MarchMode): number {
  return divInt(dayMinutes(mobility, mode), BEATS_PER_DAY, 'floor');
}

/** True for a mode that uses the full rate of roads and tracks. */
function usesColumn(mode: MarchMode): boolean {
  return mode !== MarchMode.Tactical;
}

function hasBit(bits: Uint8Array, index: number, direction: number): boolean {
  return ((bits[index]! >>> direction) & 1) === 1;
}

export type StepProblem = 'path-leaves-map' | 'terrain-forbidden' | 'hexside-forbidden';

/** The cost of a step in minutes, or the reason why the class cannot make it. */
export function measureStep(
  map: TheatreMap,
  mobility: Mobility,
  column: boolean,
  from: number,
  direction: Direction,
): number | StepProblem {
  const to = neighbourIndex(map, from, direction);
  if (to < 0) return 'path-leaves-map';
  const terrain = map.terrain[to]! as Terrain;
  if (terrain === Terrain.Sea || (map.flags[to]! & HexFlag.Impassable) !== 0) {
    return 'terrain-forbidden';
  }
  const flat = forClass(TERRAIN_COST[Terrain.FlatDesert], mobility);
  if (hasBit(map.road, from, direction)) return column ? forClass(ROAD_COST, mobility) : flat;
  if (hasBit(map.track, from, direction)) return column ? forClass(TRACK_COST, mobility) : flat;

  let cost = forClass(TERRAIN_COST[terrain], mobility);
  if (cost === 0) return 'terrain-forbidden';
  if (!hasBit(map.rail, from, direction)) {
    if (hasBit(map.watercourse, from, direction)) return 'hexside-forbidden';
    if (hasBit(map.escarpment, from, direction)) {
      if (mobility !== Mobility.Foot) return 'hexside-forbidden';
      cost += FOOT_ESCARPMENT_COST;
    }
  }
  const climb = BAND_METRES[map.elevation[to]!]! - BAND_METRES[map.elevation[from]!]!;
  return climb > 0 ? cost + divInt(climb, METRES_PER_CLIMB_MINUTE, 'ceil') : cost;
}

/** No step of the class costs less. Path finding uses it as the estimate for one hex. */
export function lowestStepCost(mobility: Mobility, mode: MarchMode): number {
  return forClass(usesColumn(mode) ? ROAD_COST : TERRAIN_COST[Terrain.FlatDesert], mobility);
}

/** True when a unit of the class can be in the hex. */
export function canStandIn(map: TheatreMap, mobility: Mobility, index: number): boolean {
  const terrain = map.terrain[index]! as Terrain;
  if (terrain === Terrain.Sea || (map.flags[index]! & HexFlag.Impassable) !== 0) return false;
  return (
    forClass(TERRAIN_COST[terrain], mobility) > 0 || (map.road[index]! | map.track[index]!) !== 0
  );
}

/** Tables that depend only on the map. The engine makes each one time for each map object. */
interface MapTables {
  /** Six entries for each hex: the neighbour index, or -1. */
  readonly neighbours: Int32Array;
  /** One byte for each hex: bit n is set when a zone of influence crosses side n. */
  readonly zoneSides: Uint8Array;
  readonly costs: Map<number, Uint16Array>;
}

const tables = new WeakMap<TheatreMap, MapTables>();

function mapTables(map: TheatreMap): MapTables {
  const known = tables.get(map);
  if (known) return known;
  const count = hexCount(map);
  const neighbours = new Int32Array(count * 6);
  const zoneSides = new Uint8Array(count);
  for (let from = 0; from < count; from++) {
    for (const direction of DIRECTIONS) {
      const to = neighbourIndex(map, from, direction);
      neighbours[from * 6 + direction] = to;
      if (to < 0 || map.terrain[to] === Terrain.Sea || map.terrain[from] === Terrain.Sea) continue;
      const barrier = map.watercourse[from]! | map.escarpment[from]!;
      const line = map.road[from]! | map.track[from]! | map.rail[from]!;
      if (((barrier & ~line) >>> direction) & 1) continue;
      zoneSides[from] = zoneSides[from]! | (1 << direction);
    }
  }
  const made: MapTables = { neighbours, zoneSides, costs: new Map() };
  tables.set(map, made);
  return made;
}

export function neighbourTable(map: TheatreMap): Int32Array {
  return mapTables(map).neighbours;
}

export function zoneSides(map: TheatreMap): Uint8Array {
  return mapTables(map).zoneSides;
}

/** The cost of each step: entry `hex * 6 + direction`. NO_STEP marks an illegal step. */
export function costTable(map: TheatreMap, mobility: Mobility, mode: MarchMode): Uint16Array {
  const { costs } = mapTables(map);
  const column = usesColumn(mode);
  const key = mobility * 2 + (column ? 1 : 0);
  let table = costs.get(key);
  if (!table) {
    const count = hexCount(map);
    table = new Uint16Array(count * 6);
    for (let from = 0; from < count; from++) {
      if (map.terrain[from] === Terrain.Sea) continue;
      for (const direction of DIRECTIONS) {
        const cost = measureStep(map, mobility, column, from, direction);
        if (typeof cost === 'number') table[from * 6 + direction] = cost;
      }
    }
    costs.set(key, table);
  }
  return table;
}
