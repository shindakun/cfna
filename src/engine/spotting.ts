/** Observation of enemy units. See docs/rules/03-movement.md section 9. */
import { sortedKeys, sortedValues } from './bytes';
import { hexCount } from './hex';
import { Terrain, type TheatreMap } from './map';
import { neighbourTable } from './marchTable';
import { type GameState, OFF_MAP, Side, type Unit, type UnitId, UnitKind, enemyOf } from './types';

/** A new or changed sighting, or a contact that the side lost. */
export interface SightingChange {
  readonly kind: 'sighted' | 'lost';
  /** The side that sees or loses the unit. */
  readonly side: Side;
  readonly unit: UnitId;
  readonly hex: number;
  readonly identified: boolean;
}

const OPEN_TERRAIN: ReadonlySet<number> = new Set([
  Terrain.Coast,
  Terrain.FlatDesert,
  Terrain.StonyDesert,
  Terrain.SaltMarsh,
  Terrain.EscarpmentEdge,
]);

/** Bits of the watch array: the side id for adjacent hexes, and the same bits moved by 2. */
const FAR_SHIFT = 2;

function watchedHexes(units: readonly Unit[], map: TheatreMap): Uint8Array {
  const neighbours = neighbourTable(map);
  const watch = new Uint8Array(hexCount(map));
  const mark = (hex: number, bit: number): void => {
    watch[hex] = watch[hex]! | bit;
  };
  for (const { hex, side, kind } of units) {
    if (hex === OFF_MAP) continue;
    mark(hex, side);
    for (let i = 0; i < 6; i++) {
      const near = neighbours[hex * 6 + i]!;
      if (near < 0) continue;
      mark(near, side);
      if (kind !== UnitKind.Reconnaissance) continue;
      for (let j = 0; j < 6; j++) {
        const far = neighbours[near * 6 + j]!;
        if (far >= 0 && OPEN_TERRAIN.has(map.terrain[far]!)) mark(far, side << FAR_SHIFT);
      }
    }
  }
  return watch;
}

/** Updates the sightings of both sides. Returns the changes that a replay shows. */
export function observe(state: GameState, map: TheatreMap, day: number): SightingChange[] {
  const units = sortedValues(state.units);
  const watch = watchedHexes(units, map);
  const changes: SightingChange[] = [];
  const isNear = (hex: number, side: Side): boolean => (watch[hex]! & side) !== 0;
  const isWatched = (hex: number, side: Side): boolean =>
    (watch[hex]! & (side | (side << FAR_SHIFT))) !== 0;

  for (const { id, side: ownSide, hex } of units) {
    const side = enemyOf(ownSide);
    const old = state.sightings.get(id);
    if (hex !== OFF_MAP && isWatched(hex, side)) {
      const identified = isNear(hex, side) || (old?.identified ?? false);
      state.sightings.set(id, { hex, day, identified });
      if (old?.hex !== hex || old.identified !== identified) {
        changes.push({ kind: 'sighted', side, unit: id, hex, identified });
      }
    } else if (old && isWatched(old.hex, side)) {
      state.sightings.delete(id);
      changes.push({ kind: 'lost', side, unit: id, hex: old.hex, identified: old.identified });
    }
  }
  // A unit that left the game leaves no contact.
  for (const id of sortedKeys(state.sightings)) {
    if (!state.units.has(id)) state.sightings.delete(id);
  }
  return changes;
}
