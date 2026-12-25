/** Puts data/map/features.json on the grid: flags, roads, tracks and rail. */
import { FIELD, FLAG, RECORD_BYTES } from './format';
import {
  HEX_KM,
  hexAt,
  hexIndex,
  hexToMap,
  inGrid,
  lonLatToHex,
  neighbour,
  opposite,
  type Hex,
} from './grid';
import type { Classified } from './classify';

export type PlaceKind = 'port' | 'airfield' | 'town' | 'fortress' | 'water' | 'named';

export interface Place {
  readonly id: string;
  readonly name: string;
  readonly modernName: string;
  readonly lon: number;
  readonly lat: number;
  readonly kinds: readonly PlaceKind[];
  readonly positionSource: string;
  readonly evidence: readonly string[];
  readonly portKgPerDay: number | null;
  readonly airfieldSize: number | null;
  readonly waterKgPerDay: number | null;
}

export type RouteMode = 'road' | 'track' | 'rail';

export interface Route {
  readonly id: string;
  readonly name: string;
  readonly mode: RouteMode;
  /** Place ids in order. */
  readonly via: readonly string[];
  /** The tool prefers hexes where Natural Earth shows a modern line. */
  readonly modernGuide: boolean;
  readonly evidence: readonly string[];
  readonly note?: string;
}

export interface Region {
  readonly id: string;
  readonly name: string;
  readonly lon: number;
  readonly lat: number;
  readonly positionSource: string;
}

export interface FeatureFile {
  readonly version: number;
  readonly sources: Readonly<Record<string, string>>;
  readonly places: readonly Place[];
  readonly routes: readonly Route[];
  readonly regions: readonly Region[];
}

export interface PlacedFeature {
  readonly id: string;
  readonly name: string;
  readonly kinds: readonly PlaceKind[];
  readonly col: number;
  readonly row: number;
  readonly lon: number;
  readonly lat: number;
  readonly portKgPerDay: number | null;
  readonly airfieldSize: number | null;
  readonly waterKgPerDay: number | null;
}

export interface MapName {
  readonly id: string;
  readonly name: string;
  readonly modernName?: string;
  readonly kind: 'place' | 'region';
  readonly col: number;
  readonly row: number;
}

const SIDES = [0, 1, 2, 3, 4, 5] as const;

/** Sets the flags and the line bits in the records. Returns the lists for theatre.json. */
export function applyFeatures(
  file: FeatureFile,
  map: Classified,
  log: (line: string) => void,
): { features: PlacedFeature[]; names: MapName[] } {
  const { records } = map;
  const isLand = (hex: Hex): boolean =>
    inGrid(hex) && records[hexIndex(hex) * RECORD_BYTES + FIELD.terrain] !== 0;

  /** A place on a small cape can fall in a sea hex. It moves to the adjacent hex with most land. */
  const landHex = (place: Place): Hex => {
    const hex = lonLatToHex(place);
    if (isLand(hex)) return hex;
    const best = SIDES.map((side) => neighbour(hex, side))
      .filter(isLand)
      .sort((a, b) => map.landShare[hexIndex(b)]! - map.landShare[hexIndex(a)]!)[0];
    if (!best) throw new Error(`${place.id} is in the sea.`);
    log(`moved ${place.id} from sea hex ${hex.col},${hex.row} to ${best.col},${best.row}`);
    return best;
  };

  const hexOf = new Map<string, Hex>();
  const features = file.places.map((place): PlacedFeature => {
    if (hexOf.has(place.id)) throw new Error(`Two places have the id ${place.id}.`);
    const hex = landHex(place);
    hexOf.set(place.id, hex);
    for (const kind of place.kinds) {
      if (kind !== 'named') records[hexIndex(hex) * RECORD_BYTES + FIELD.flags]! |= FLAG[kind];
    }
    const { id, name, kinds, lon, lat, portKgPerDay, airfieldSize, waterKgPerDay } = place;
    return { id, name, kinds, ...hex, lon, lat, portKgPerDay, airfieldSize, waterKgPerDay };
  });

  for (const route of file.routes) {
    const guide = !route.modernGuide ? null : route.mode === 'rail' ? map.railGuide : map.roadGuide;
    const field = FIELD[route.mode];
    let length = 0;
    for (let i = 1; i < route.via.length; i++) {
      const [from, to] = [hexOf.get(route.via[i - 1]!), hexOf.get(route.via[i]!)];
      if (!from || !to) throw new Error(`Route ${route.id} names an unknown place.`);
      for (const [hex, side] of findPath(from, to, isLand, guide)) {
        records[hexIndex(hex) * RECORD_BYTES + field]! |= 1 << side;
        records[hexIndex(neighbour(hex, side)) * RECORD_BYTES + field]! |= 1 << opposite(side);
        length += HEX_KM;
      }
    }
    log(`route ${route.id}: ${length} km on the grid`);
  }

  const names = [
    ...file.places.map((place): MapName => ({
      id: place.id,
      name: place.name,
      modernName: place.modernName,
      kind: 'place',
      ...hexOf.get(place.id)!,
    })),
    ...file.regions.map(({ id, name, lon, lat }): MapName => ({
      id,
      name,
      kind: 'region',
      ...lonLatToHex({ lon, lat }),
    })),
  ];
  return { features, names };
}

/** Cheapest land path. The cost of a hex grows with its distance from the straight line. */
function findPath(
  from: Hex,
  to: Hex,
  isLand: (hex: Hex) => boolean,
  guide: Uint8Array | null,
): [Hex, number][] {
  const start = hexToMap(from);
  const end = hexToMap(to);
  const span = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const cost = (hex: Hex): number => {
    const { x, y } = hexToMap(hex);
    const off =
      Math.abs((end.x - start.x) * (y - start.y) - (end.y - start.y) * (x - start.x)) / span;
    const base = guide && guide[hexIndex(hex)] === 0 ? 20 : 10;
    return base + off / 20;
  };
  const best = new Map<number, number>([[hexIndex(from), 0]]);
  const cameBy = new Map<number, [Hex, number]>();
  const open = new Set([hexIndex(from)]);
  while (open.size > 0) {
    let at = -1;
    for (const index of open) {
      if (at < 0 || best.get(index)! < best.get(at)!) at = index;
    }
    open.delete(at);
    if (at === hexIndex(to)) break;
    const hex = hexAt(at);
    for (const side of SIDES) {
      const next = neighbour(hex, side);
      if (!isLand(next)) continue;
      const total = best.get(at)! + cost(next);
      const index = hexIndex(next);
      if (total >= (best.get(index) ?? Infinity) - 1e-9) continue;
      best.set(index, total);
      cameBy.set(index, [hex, side]);
      open.add(index);
    }
  }
  const path: [Hex, number][] = [];
  for (let at = hexIndex(to); at !== hexIndex(from);) {
    const step = cameBy.get(at);
    if (!step) throw new Error(`No land path from ${from.col},${from.row} to ${to.col},${to.row}.`);
    path.unshift(step);
    at = hexIndex(step[0]);
  }
  return path;
}
