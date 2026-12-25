/** The fog-of-war filter. Design section 12.7. */
import { sortedValues } from './bytes';
import type { Calendar } from './calendar';
import type { Order } from './orders';
import type { Command, Formation, GameState, Seat, Side, Unit, UnitId } from './types';

/** What a side knows about one enemy unit. M10 adds the intelligence fields. */
export interface EnemyContact {
  readonly unit: UnitId;
  /** Last known hex index. */
  readonly hex: number;
  /** Day index of the last sighting. */
  readonly day: number;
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
  /** Standing orders of the side's own units. */
  readonly standing: readonly Order[];
  /**
   * Known enemy units. Placeholder: the list is empty in M1, because no rule finds an enemy.
   * The movement, air and intelligence rules fill it.
   */
  readonly enemyContacts: readonly EnemyContact[];
}

/** The records are the records of the state, not copies. Do not change them. */
export function viewFor(state: GameState, side: Side): SideView {
  const isOwn = (record: { readonly side: Side }): boolean => record.side === side;
  return {
    side,
    calendar: state.calendar,
    seats: sortedValues(state.seats),
    commands: sortedValues(state.commands).filter(isOwn),
    formations: sortedValues(state.formations).filter(isOwn),
    units: sortedValues(state.units).filter(isOwn),
    standing: state.standing.filter((order) => state.units.get(order.unit)?.side === side),
    enemyContacts: [],
  };
}
