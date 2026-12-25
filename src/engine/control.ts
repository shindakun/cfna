/** Hex control. See docs/rules/03-movement.md section 7. */
import { type TheatreMap, Terrain } from './map';
import { type GameState, NO_SIDE, SIDES, type Side, enemyOf } from './types';
import type { ZoneField } from './zones';

/** Hexes that change from one owner to another at the same time. */
export interface ControlChange {
  readonly from: Side | typeof NO_SIDE;
  readonly to: Side;
  /** Ascending hex indices. */
  readonly hexes: readonly number[];
}

/**
 * The control overlay of the map view: one byte for each hex, in hex index order. 0 is no side,
 * 1 is Axis and 2 is Allies. The result is a copy.
 */
export function controlOverlay(state: GameState): Uint8Array {
  return state.control.slice();
}

/** Gives the hex to the side. Returns the change, or null when the side already has it. */
export function takeHex(state: GameState, hex: number, side: Side): ControlChange | null {
  const from = state.control[hex]! as ControlChange['from'];
  if (from === side) return null;
  state.control[hex] = side;
  return { from, to: side, hexes: [hex] };
}

/** The change after the pulses: a side takes the hexes that only it influences. */
export function takeZones(
  state: GameState,
  map: TheatreMap,
  zones: ZoneField,
  isOccupied: (hex: number, side: Side) => boolean,
): ControlChange[] {
  const changes: ControlChange[] = [];
  for (const side of SIDES) {
    const enemy = enemyOf(side);
    const taken: Record<number, number[]> = { [NO_SIDE]: [], [enemy]: [] };
    for (let hex = 0; hex < state.control.length; hex++) {
      const from = state.control[hex]!;
      if (from === side || !zones.isFull(hex, side)) continue;
      if (map.terrain[hex] === Terrain.Sea || isOccupied(hex, enemy)) continue;
      if (zones.isFull(hex, enemy) || zones.isLight(hex, enemy)) continue;
      state.control[hex] = side;
      taken[from]!.push(hex);
    }
    for (const from of [NO_SIDE, enemy] as const) {
      const hexes = taken[from]!;
      if (hexes.length > 0) changes.push({ from, to: side, hexes });
    }
  }
  return changes;
}
