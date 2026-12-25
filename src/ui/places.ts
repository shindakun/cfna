import type { MapSource } from '../render/api';
import { distance, indexToAxial, indexToOffset } from '../engine/hex';
import type { GridSize } from '../engine/hex';
import { hexText } from './text';

/** A town, a port or a different named point of the map file. */
export interface Place {
  readonly name: string;
  readonly kinds: readonly string[];
  readonly index: number;
}

/** A place this near names a hex. */
const NEAR_HEXES = 2;

/** Names hexes for the player: "Tobruk (141.76)", "hex 142.76 near Tobruk" or "hex 142.90". */
export class Places {
  readonly grid: GridSize;
  readonly all: readonly Place[];

  constructor(grid: GridSize, source: MapSource | null) {
    this.grid = grid;
    const json = source?.json as { features?: RawFeature[] } | null | undefined;
    this.all = (json?.features ?? []).map(({ name, kinds = [], col, row }) => ({
      name,
      kinds,
      index: row * grid.cols + col,
    }));
  }

  name(index: number): string {
    const digits = hexText(indexToOffset(this.grid, index));
    const at = indexToAxial(this.grid, index);
    let best: Place | null = null;
    let nearest = NEAR_HEXES + 1;
    for (const place of this.all) {
      const away = distance(at, indexToAxial(this.grid, place.index));
      if (away < nearest) {
        best = place;
        nearest = away;
      }
    }
    if (best === null) return `hex ${digits}`;
    return nearest === 0 ? `${best.name} (${digits})` : `hex ${digits} near ${best.name}`;
  }
}

interface RawFeature {
  readonly name: string;
  readonly kinds?: readonly string[];
  readonly col: number;
  readonly row: number;
}
