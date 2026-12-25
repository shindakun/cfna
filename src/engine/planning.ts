/**
 * The planning interface: what the order screens ask before the player sends orders.
 * See docs/rules/02-units.md and docs/rules/03-movement.md. All functions are pure. They read
 * the full state, so the app calls them for units of its own side only.
 */
import { sortedValues } from './bytes';
import { windowLength } from './calendar';
import { divInt } from './fixed';
import { type Direction, hexCount } from './hex';
import { findMap } from './map';
import {
  BEATS_PER_DAY,
  NO_STEP,
  beatMinutes,
  canStandIn,
  costTable,
  dayMinutes,
  lowestStepCost,
  neighbourTable,
} from './marchTable';
import { pathHexes } from './movement';
import { type OrderIssue, type OrderIssueCode, findMove } from './orders';
import { type Search, findPath, firstStepCost, floodCosts } from './pathfinder';
import {
  type Echelon,
  type FormationId,
  MarchMode,
  type Nation,
  type GameState,
  type Mobility,
  OFF_MAP,
  Posture,
  type SeatId,
  type Side,
  type Unit,
  type UnitId,
  type UnitKind,
} from './types';
import { conditionOf, servingFormation } from './units';

export interface Choice<T> {
  readonly id: T;
  readonly name: string;
}

export const marchModes: readonly Choice<MarchMode>[] = [
  { id: MarchMode.Tactical, name: 'Tactical move' },
  { id: MarchMode.March, name: 'March column' },
  { id: MarchMode.Forced, name: 'Forced march' },
];

export const postures: readonly Choice<Posture>[] = [
  { id: Posture.Assault, name: 'Assault' },
  { id: Posture.Probe, name: 'Probe' },
  { id: Posture.Hold, name: 'Hold' },
  { id: Posture.HoldAtAllCosts, name: 'Hold at all costs' },
  { id: Posture.Screen, name: 'Screen' },
  { id: Posture.FallBackIfPressed, name: 'Fall back if pressed' },
];

export interface ReachableHex {
  /** Hex index. */
  readonly index: number;
  /** The day-step of arrival. 1 is the first day of the next window. */
  readonly days: number;
}

export interface PlannedPath {
  readonly path: Direction[];
  /** The day-step of arrival. 1 is the first day of the next window. It can be after the window. */
  readonly days: number;
  /** Movement points: minutes of march. */
  readonly cost: number;
}

export interface UnitSummary {
  readonly id: UnitId;
  readonly name: string;
  readonly kind: UnitKind;
  readonly echelon: Echelon;
  readonly nation: Nation;
  readonly side: Side;
  readonly owner: SeatId;
  /** The formation that the unit serves with. */
  readonly formation: FormationId;
  readonly formationName: string;
  /** Percent of full strength, 0 to 100. */
  readonly strength: number;
  readonly cohesion: number;
  readonly fatigue: number;
  readonly mobility: Mobility;
  readonly posture: Posture;
  /** Hex index, or -1 when the unit is off the map. */
  readonly hex: number;
  /** The move in force, or null. */
  readonly standingMove: StandingMove | null;
}

export interface StandingMove {
  readonly mode: MarchMode;
  readonly path: readonly Direction[];
  /** Hex index of the end of the path. */
  readonly destination: number;
  /** The day-step of arrival with no enemy action, or null when a step is not legal any more. */
  readonly days: number | null;
}

const ISSUE_TEXT: Readonly<Record<OrderIssueCode, string>> = {
  'unknown-seat': 'This game does not have that seat.',
  'unknown-order-type': 'This build does not know that order.',
  'unknown-unit': 'That unit is not in the game.',
  'not-owner': 'Another seat commands this unit.',
  'duplicate-order': 'There is already an order of this type for the same subject.',
  'unit-off-map': 'The unit is not on the map, so it cannot move.',
  'bad-direction': 'The path has a step in an unknown direction.',
  'path-too-long': 'The path has too many steps.',
  'path-leaves-map': 'The path goes off the map.',
  'terrain-forbidden': 'The unit cannot enter a hex on this path.',
  'hexside-forbidden': 'A cliff or a river without a road blocks this path.',
  'bad-march-mode': 'That march mode does not exist.',
  'bad-posture': 'That posture does not exist.',
  'unknown-formation': 'That formation is not on your side.',
  'not-commander-in-chief': 'Only the commander-in-chief can give this order.',
  'bad-target-seat': 'The new seat must be on the same side.',
  'already-owner': 'That seat already commands this formation.',
  'not-last-window': 'You can declare a battle week only in the last window of a week.',
  'no-next-week': 'The scenario ends with this week, so there is no next week.',
};

/** One plain sentence for the player. */
export function describeOrderIssue(issue: Pick<OrderIssue, 'code'>): string {
  return ISSUE_TEXT[issue.code];
}

function requireUnit(state: GameState, unitId: UnitId): Unit {
  const unit = state.units.get(unitId);
  if (!unit) throw new RangeError(`The game has no unit ${unitId}.`);
  return unit;
}

/** The minutes that the unit keeps when the new move starts in the same direction. */
function savedMinutes(state: GameState, unit: Unit): Search['saved'] {
  const minutes = state.marchMinutes.get(unit.id) ?? 0;
  const direction = findMove(state, unit.id)?.path[0];
  return minutes > 0 && direction !== undefined ? { direction, minutes } : null;
}

function searchFrom(state: GameState, unit: Unit, from: number, mode: MarchMode): Search {
  const map = findMap(state.map);
  const { mobility } = conditionOf(state, unit);
  const saved = from === unit.hex ? savedMinutes(state, unit) : null;
  return { map, costs: costTable(map, mobility, mode), from, saved };
}

function daysFor(state: GameState, unit: Unit, mode: MarchMode, cost: number): number {
  const { mobility } = conditionOf(state, unit);
  const beats = divInt(cost, beatMinutes(mobility, mode), 'ceil');
  return Math.max(1, divInt(beats, BEATS_PER_DAY, 'ceil'));
}

/**
 * The hexes that a unit can enter in the days left in the next window, without enemy action. The
 * hex of the unit is not in the list. The nearest hex comes first.
 */
export function reachableHexes(
  state: GameState,
  unitId: UnitId,
  marchMode: MarchMode,
): ReachableHex[] {
  const unit = requireUnit(state, unitId);
  if (unit.hex === OFF_MAP) return [];
  const { mobility } = conditionOf(state, unit);
  const limit = dayMinutes(mobility, marchMode) * Math.max(0, windowLength(state.calendar));
  const result: ReachableHex[] = [];
  floodCosts(searchFrom(state, unit, unit.hex, marchMode), limit, (index, cost) => {
    result.push({ index, days: daysFor(state, unit, marchMode, cost) });
  });
  return result;
}

/**
 * The cheapest legal path. `fromIndex` can be a waypoint: then the days count from a new day.
 * Null when no path exists.
 */
export function planPath(
  state: GameState,
  unitId: UnitId,
  fromIndex: number,
  toIndex: number,
  marchMode: MarchMode,
): PlannedPath | null {
  const unit = requireUnit(state, unitId);
  const count = hexCount(state.map);
  const isHex = (index: number): boolean => Number.isInteger(index) && index >= 0 && index < count;
  if (!isHex(fromIndex) || !isHex(toIndex)) return null;
  if (fromIndex === toIndex) return { path: [], days: 0, cost: 0 };
  const { mobility } = conditionOf(state, unit);
  const search = searchFrom(state, unit, fromIndex, marchMode);
  if (!canStandIn(search.map, mobility, toIndex)) return null;
  const path = findPath(search, toIndex, lowestStepCost(mobility, marchMode));
  return path && measurePath(state, unit, search, path, marchMode);
}

/**
 * Measures a complete path from the hex of the unit, for example the joined parts of a plan with
 * waypoints. Null when a step is not legal.
 */
export function pathPlan(
  state: GameState,
  unitId: UnitId,
  path: readonly Direction[],
  marchMode: MarchMode,
): PlannedPath | null {
  const unit = requireUnit(state, unitId);
  if (unit.hex === OFF_MAP) return null;
  const search = searchFrom(state, unit, unit.hex, marchMode);
  return measurePath(state, unit, search, path, marchMode);
}

function measurePath(
  state: GameState,
  unit: Unit,
  search: Search,
  path: readonly Direction[],
  mode: MarchMode,
): PlannedPath | null {
  const neighbours = neighbourTable(search.map);
  let hex = search.from;
  let cost = 0;
  for (let i = 0; i < path.length; i++) {
    const step = hex * 6 + path[i]!;
    const stepCost = search.costs[step]!;
    if (stepCost === NO_STEP) return null;
    cost += i === 0 ? firstStepCost(stepCost, path[i]!, search.saved) : stepCost;
    hex = neighbours[step]!;
  }
  const days = path.length === 0 ? 0 : daysFor(state, unit, mode, cost);
  return { path: [...path], days, cost };
}

export function unitSummary(state: GameState, unitId: UnitId): UnitSummary {
  const unit = requireUnit(state, unitId);
  const { id, name, kind, echelon, nation, side, owner, posture, hex } = unit;
  const formation = servingFormation(unit);
  const { strength, cohesion, fatigue, mobility } = conditionOf(state, unit);
  return {
    id,
    name,
    kind,
    echelon,
    nation,
    side,
    owner,
    formation,
    formationName: state.formations.get(formation)?.name ?? '',
    strength,
    cohesion,
    fatigue,
    mobility,
    posture,
    hex,
    standingMove: standingMove(state, unit),
  };
}

function standingMove(state: GameState, unit: Unit): StandingMove | null {
  const order = findMove(state, unit.id);
  if (!order || unit.hex === OFF_MAP) return null;
  const { path, mode = MarchMode.Tactical } = order;
  const plan = pathPlan(state, unit.id, path, mode);
  const destination = pathHexes(findMap(state.map), unit.hex, path).at(-1) ?? unit.hex;
  return { mode, path, destination, days: plan?.days ?? null };
}

/** Units on the map that take orders from the seat, in id order. */
export function orderableUnits(state: GameState, seat: SeatId): UnitId[] {
  return sortedValues(state.units)
    .filter((unit) => unit.owner === seat && unit.hex !== OFF_MAP)
    .map((unit) => unit.id);
}
