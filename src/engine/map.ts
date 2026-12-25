/** Decoder for public/map/theatre.bin. The format is in docs/DESIGN.md section 6.4. */
import { sha256 } from '@noble/hashes/sha2.js';
import { ByteReader, DecodeError } from './bytes';
import { type Direction, type GridSize, hexCount } from './hex';

export const MAP_VERSION = 1;
export const MAP_RECORD_BYTES = 8;
export const MAX_ELEVATION = 15;

/** Terrain ids, in the order of design section 6.2. */
export const Terrain = {
  Sea: 0,
  Coast: 1,
  FlatDesert: 2,
  StonyDesert: 3,
  SandSea: 4,
  SaltMarsh: 5,
  Rough: 6,
  Hills: 7,
  Mountains: 8,
  EscarpmentEdge: 9,
  Cultivated: 10,
  Urban: 11,
  Delta: 12,
  Wadi: 13,
} as const;
export type Terrain = (typeof Terrain)[keyof typeof Terrain];
export const TERRAIN_COUNT = 14;

/** Bit masks of the flags byte, in the order of design section 6.4. */
export const HexFlag = {
  Port: 1,
  Airfield: 2,
  Water: 4,
  Town: 8,
  Fortress: 16,
  Impassable: 32,
} as const;
export type HexFlag = (typeof HexFlag)[keyof typeof HexFlag];

/** Names one map file. The game state holds this value, not the map data. */
export interface MapRef extends GridSize {
  /** SHA-256 of the map file. */
  readonly id: Uint8Array;
}

/** The static map. Each array has one entry for each hex, in hex index order. */
export interface TheatreMap extends MapRef {
  readonly terrain: Uint8Array;
  readonly elevation: Uint8Array;
  /** Hexside bits. Bit n is direction n. */
  readonly escarpment: Uint8Array;
  /** Wadi or river hexside bits. */
  readonly watercourse: Uint8Array;
  readonly road: Uint8Array;
  readonly track: Uint8Array;
  readonly rail: Uint8Array;
  readonly flags: Uint8Array;
}

/** The hexside layers of the map file. */
export type HexsideLayer = 'escarpment' | 'watercourse' | 'road' | 'track' | 'rail';

export function decodeMap(bytes: Uint8Array): TheatreMap {
  const reader = new ByteReader(bytes);
  // The magic is "CFNA".
  for (const letter of [0x43, 0x46, 0x4e, 0x41]) {
    if (reader.u8() !== letter) throw new DecodeError('bad-magic', 'This is not a CFNA map file.');
  }
  const version = reader.u16();
  if (version !== MAP_VERSION) {
    throw new DecodeError('unknown-version', `Map version ${version} is not ${MAP_VERSION}.`);
  }
  const cols = reader.u16();
  const rows = reader.u16();
  if (cols === 0 || rows === 0) throw new DecodeError('bad-value', 'The map has no hexes.');
  const count = hexCount({ cols, rows });
  const records = reader.raw(count * MAP_RECORD_BYTES);
  reader.finish();

  const column = (byte: number, limit: number, name: string): Uint8Array => {
    const values = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const value = records[i * MAP_RECORD_BYTES + byte]!;
      if (value >= limit) throw new DecodeError('bad-value', `Hex ${i} has bad ${name}: ${value}.`);
      values[i] = value;
    }
    return values;
  };

  return {
    id: sha256(bytes),
    cols,
    rows,
    terrain: column(0, TERRAIN_COUNT, 'terrain'),
    elevation: column(1, MAX_ELEVATION + 1, 'elevation'),
    escarpment: column(2, 64, 'escarpment bits'),
    watercourse: column(3, 64, 'wadi or river bits'),
    road: column(4, 64, 'road bits'),
    track: column(5, 64, 'track bits'),
    rail: column(6, 64, 'rail bits'),
    flags: column(7, 64, 'flags'),
  };
}

export function mapRef(map: MapRef): MapRef {
  return { id: map.id.slice(), cols: map.cols, rows: map.rows };
}

function valueAt(values: Uint8Array, index: number): number {
  const value = values[index];
  if (value === undefined) throw new RangeError(`Hex index ${index} is off the map.`);
  return value;
}

export function terrainAt(map: TheatreMap, index: number): Terrain {
  return valueAt(map.terrain, index) as Terrain;
}

export function elevationAt(map: TheatreMap, index: number): number {
  return valueAt(map.elevation, index);
}

/** True when the record of the hex has the feature on the side in that direction. */
export function hasHexside(
  map: TheatreMap,
  layer: HexsideLayer,
  index: number,
  direction: Direction,
): boolean {
  return ((valueAt(map[layer], index) >>> direction) & 1) === 1;
}

export function hasFlag(map: TheatreMap, index: number, flag: HexFlag): boolean {
  return (valueAt(map.flags, index) & flag) !== 0;
}

/**
 * Loaded maps by content hash. The state names its map by hash, so a lookup can give only the
 * map that the game started with. A missing map is an error, never a different result.
 */
const loadedMaps = new Map<string, TheatreMap>();

/** Makes a map available to the rules. Call it one time after the map file loads. */
export function registerMap(map: TheatreMap): void {
  loadedMaps.set(map.id.join('.'), map);
}

export function findMap(ref: MapRef): TheatreMap {
  const map = loadedMaps.get(ref.id.join('.'));
  if (!map) throw new Error('The map of this game is not loaded. Call registerMap first.');
  return map;
}
