/** The fog-of-war filter. Design section 12.7. */
import { sortedValues } from './bytes';
import type { Calendar } from './calendar';
import { controlOverlay } from './control';
import type { GameEvent } from './events';
import type { Order } from './orders';
import { orderUnit } from './orders';
import {
  type Command,
  Echelon,
  type Formation,
  type GameState,
  type Nation,
  type Seat,
  type Side,
  type Unit,
  type UnitCondition,
  type UnitId,
  type UnitKind,
} from './types';
import { conditionOf } from './units';

/** What a side knows about one enemy unit. docs/rules/03-movement.md section 9. */
export interface EnemyContact {
  readonly unit: UnitId;
  /** Last known hex index. */
  readonly hex: number;
  /** Day index of the last sighting. */
  readonly day: number;
  readonly kind: UnitKind;
  readonly nation: Nation;
  /** An estimate when the contact is not identified. */
  readonly echelon: Echelon;
  /** True when an own unit was adjacent to it at any time. */
  readonly identified: boolean;
  /** True when the last sighting was on the last resolved day, or at the start of the scenario. */
  readonly current: boolean;
}

/** What one side knows. All seats of the side share it. Lists are in ascending id order. */
export interface SideView {
  readonly side: Side;
  readonly calendar: Readonly<Calendar>;
  /** All seats of both sides. The roster is public. */
  readonly seats: readonly Readonly<Seat>[];
  readonly commands: readonly Readonly<Command>[];
  readonly formations: readonly Readonly<Formation>[];
  readonly units: readonly Readonly<Unit>[];
  /** Condition of the side's own units, by unit id. */
  readonly conditions: ReadonlyMap<UnitId, Readonly<UnitCondition>>;
  /** Standing orders of the side's own units. */
  readonly standing: readonly Order[];
  /** Known enemy units. */
  readonly enemyContacts: readonly EnemyContact[];
  /** One byte for each hex: 0 none, 1 Axis, 2 Allies. Both sides see all of it in M3. */
  readonly control: Uint8Array;
}

/** The records are the records of the state, not copies. Do not change them. */
export function viewFor(state: GameState, side: Side): SideView {
  const isOwn = (record: { readonly side: Side }): boolean => record.side === side;
  const units = sortedValues(state.units).filter(isOwn);
  return {
    side,
    calendar: state.calendar,
    seats: sortedValues(state.seats),
    commands: sortedValues(state.commands).filter(isOwn),
    formations: sortedValues(state.formations).filter(isOwn),
    units,
    conditions: new Map(units.map((unit) => [unit.id, conditionOf(state, unit)])),
    standing: state.standing.filter((order) => state.units.get(orderUnit(order))?.side === side),
    enemyContacts: contactsOf(state, side),
    control: controlOverlay(state),
  };
}

function contactsOf(state: GameState, side: Side): EnemyContact[] {
  const contacts: EnemyContact[] = [];
  const lastDay = Math.max(state.calendar.startDay, state.calendar.dayIndex - 1);
  for (const { id, side: unitSide, kind, nation, echelon } of sortedValues(state.units)) {
    const sighting = state.sightings.get(id);
    if (!sighting || unitSide === side) continue;
    const { hex, day, identified } = sighting;
    contacts.push({
      unit: id,
      hex,
      day,
      kind,
      nation,
      echelon: identified ? echelon : Echelon.Battalion,
      identified,
      current: day >= lastDay,
    });
  }
  return contacts;
}

/**
 * The events that one side can see, for the turn replay. `state` is the state before or after the
 * window. Enemy moves show only as `unit-sighted` events.
 */
export function visibleEvents(
  events: readonly GameEvent[],
  state: GameState,
  side: Side,
): GameEvent[] {
  return events.filter((event) => {
    switch (event.type) {
      case 'unit-sighted':
      case 'contact-lost':
        return event.side === side;
      case 'order-rejected':
        return state.seats.get(event.seat)?.side === side;
      case 'formation-transferred':
        return state.formations.get(event.formation)?.side === side;
      case 'move-ordered':
      case 'posture-changed':
      case 'unit-moved':
      case 'contact':
      case 'move-stopped':
      case 'move-delayed':
      case 'move-completed':
      case 'move-cancelled':
        return state.units.get(event.unit)?.side === side;
      case 'control-changed':
      case 'battle-week-declared':
      case 'window-started':
      case 'day-started':
      case 'day-ended':
      case 'window-ended':
        return true;
    }
  });
}
