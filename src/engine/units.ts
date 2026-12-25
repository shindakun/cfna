/** Unit condition, stacking and formations. See docs/rules/02-units.md. */
import { sortedValues } from './bytes';
import {
  Echelon,
  type Formation,
  type FormationId,
  type GameState,
  Mobility,
  type SeatId,
  type Unit,
  type UnitCondition,
  type UnitId,
  UnitKind,
} from './types';

/** Stacking points that one hex holds. */
export const STACK_LIMIT = 48;

const BATTALION_POINTS = 3;
const SMALL_UNIT_POINTS = 1;
const LARGE_UNIT_POINTS = 9;

export function stackPoints(unit: Pick<Unit, 'kind' | 'echelon'>): number {
  if (unit.kind === UnitKind.Headquarters) return SMALL_UNIT_POINTS;
  switch (unit.echelon) {
    case Echelon.Company:
    case Echelon.Battery:
      return SMALL_UNIT_POINTS;
    case Echelon.Battalion:
      return BATTALION_POINTS;
    default:
      return LARGE_UNIT_POINTS;
  }
}

export function defaultMobility(kind: UnitKind): Mobility {
  switch (kind) {
    case UnitKind.Infantry:
      return Mobility.Foot;
    case UnitKind.Armour:
      return Mobility.Tracked;
    case UnitKind.Reconnaissance:
      return Mobility.ArmouredCar;
    default:
      return Mobility.Motorised;
  }
}

export function defaultCondition(kind: UnitKind): UnitCondition {
  return { mobility: defaultMobility(kind), strength: 100, cohesion: 100, fatigue: 0 };
}

/** The condition of a unit. Do not change the result: it can be a default. */
export function conditionOf(state: GameState, unit: Unit): Readonly<UnitCondition> {
  return state.conditions.get(unit.id) ?? defaultCondition(unit.kind);
}

/** The formation that a unit serves with: its attachment, or its own formation. */
export function servingFormation(unit: Unit): FormationId {
  return unit.attachedTo || unit.formation;
}

export interface Transfer {
  readonly formation: FormationId;
  readonly seat: SeatId;
}

/** The units and formations that change their owner in one transfer. */
export interface TransferResult extends Transfer {
  readonly from: SeatId;
  readonly units: UnitId[];
}

/**
 * Gives formations to other seats. A part goes with the nearest named formation up the tree that
 * has the same owner. All owners are read before the first change, so the sequence of the
 * transfers has no effect. Rules file 02 section 3.3.
 */
export function applyTransfers(state: GameState, transfers: readonly Transfer[]): TransferResult[] {
  if (transfers.length === 0) return [];
  const results = new Map<FormationId, TransferResult>();
  for (const { formation, seat } of transfers) {
    const from = state.formations.get(formation)!.owner;
    results.set(formation, { formation, seat, from, units: [] });
  }
  const find = (id: FormationId, owner: SeatId): TransferResult | undefined => {
    for (let at = state.formations.get(id); at; at = state.formations.get(at.parent)) {
      const result = results.get(at.id);
      if (result && result.from === owner) return result;
    }
    return undefined;
  };
  const changes: { readonly part: Formation | Unit; readonly seat: SeatId }[] = [];
  for (const part of sortedValues(state.formations)) {
    const result = find(part.id, part.owner);
    if (result) changes.push({ part, seat: result.seat });
  }
  for (const part of sortedValues(state.units)) {
    const result = find(servingFormation(part), part.owner);
    if (!result) continue;
    changes.push({ part, seat: result.seat });
    result.units.push(part.id);
  }
  for (const { part, seat } of changes) part.owner = seat;
  return transfers.map(({ formation }) => results.get(formation)!);
}
