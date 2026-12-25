/** Encoder and decoder for theatre.bin. Design section 6.4 is the authority. */

/** Terrain ids. The order is the order of the list in design section 6.2. */
export const TERRAINS = [
  'sea',
  'coast',
  'flat desert',
  'stony desert',
  'sand sea',
  'salt marsh',
  'rough',
  'hills',
  'mountains',
  'escarpment edge',
  'cultivated',
  'urban',
  'delta',
  'wadi',
] as const;

export type Terrain = (typeof TERRAINS)[number];

export function terrainId(terrain: Terrain): number {
  return TERRAINS.indexOf(terrain);
}

/** Flag bits of byte 7. */
export const FLAG = {
  port: 1,
  airfield: 2,
  water: 4,
  town: 8,
  fortress: 16,
  impassable: 32,
} as const;

export const MAGIC = 'CFNA';
export const FORMAT_VERSION = 1;
export const HEADER_BYTES = 10;
export const RECORD_BYTES = 8;

/** The byte offset of each field in a record. */
export const FIELD = {
  terrain: 0,
  elevation: 1,
  escarpment: 2,
  river: 3,
  road: 4,
  track: 5,
  rail: 6,
  flags: 7,
} as const;

export type Field = keyof typeof FIELD;

export interface Theatre {
  readonly version: number;
  readonly cols: number;
  readonly rows: number;
  /** cols * rows records of 8 bytes. */
  readonly records: Uint8Array;
}

export function readField(theatre: Theatre, index: number, field: Field): number {
  const value = theatre.records[index * RECORD_BYTES + FIELD[field]];
  if (value === undefined) throw new RangeError(`Hex index ${index} is outside the map.`);
  return value;
}

export function encodeTheatre(theatre: Theatre): Uint8Array {
  const size = theatre.cols * theatre.rows * RECORD_BYTES;
  if (theatre.records.length !== size) throw new Error('The record block has a wrong size.');
  const bytes = new Uint8Array(HEADER_BYTES + size);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 4; i++) bytes[i] = MAGIC.charCodeAt(i);
  view.setUint16(4, theatre.version, true);
  view.setUint16(6, theatre.cols, true);
  view.setUint16(8, theatre.rows, true);
  bytes.set(theatre.records, HEADER_BYTES);
  return bytes;
}

export function decodeTheatre(bytes: Uint8Array): Theatre {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== MAGIC) throw new Error('Bad magic.');
  const cols = view.getUint16(6, true);
  const rows = view.getUint16(8, true);
  if (bytes.length !== HEADER_BYTES + cols * rows * RECORD_BYTES) throw new Error('Bad size.');
  return {
    version: view.getUint16(4, true),
    cols,
    rows,
    records: bytes.slice(HEADER_BYTES),
  };
}
