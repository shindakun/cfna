/**
 * Hex grid of the CFNA map. Pure module: no input, no output, no imports.
 * The file docs/rules/01-map.md states the same formulas.
 * M2 can move this file into src/.
 *
 * Storage uses odd-r offset coordinates. Row 0 is the north edge.
 * Odd rows shift east by half a hex. Map x grows east and map y grows south.
 */

/** Distance between the centres of two adjacent hexes, in km. */
export const HEX_KM = 10;

/** Map box in degrees, WGS 84. */
export const BOX = { west: 9, east: 33, south: 28, north: 38 } as const;

export const COLS = 227;
export const ROWS = 129;

/** Earth radius in km. The two scale factors below come from this radius. */
export const EARTH_RADIUS_KM = 6371;
export const STANDARD_PARALLEL = 32;

/** 6371 * pi / 180, rounded to 6 decimals. */
export const KM_PER_DEG_LAT = 111.194927;
/** 6371 * pi / 180 * cos(32 degrees), rounded to 6 decimals. */
export const KM_PER_DEG_LON = 94.298646;

/** Distance between two rows: 10 * sqrt(3) / 2, rounded to 6 decimals. */
export const ROW_KM = 8.660254;

export interface Hex {
  readonly col: number;
  readonly row: number;
}

export interface LonLat {
  readonly lon: number;
  readonly lat: number;
}

export interface MapPoint {
  /** Km east of the west edge of the map box. */
  readonly x: number;
  /** Km south of the north edge of the map box. */
  readonly y: number;
}

/** Side and direction numbers. The numbers go counter-clockwise from east. */
export const DIRECTIONS = [
  'east',
  'north-east',
  'north-west',
  'west',
  'south-west',
  'south-east',
] as const;

const EVEN_ROW = [
  [1, 0],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
] as const;

const ODD_ROW = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 1],
] as const;

export function inGrid(hex: Hex): boolean {
  return hex.col >= 0 && hex.col < COLS && hex.row >= 0 && hex.row < ROWS;
}

export function hexIndex(hex: Hex): number {
  return hex.row * COLS + hex.col;
}

export function hexAt(index: number): Hex {
  return { col: index % COLS, row: Math.floor(index / COLS) };
}

/** Direction from a neighbour back to the first hex. */
export function opposite(direction: number): number {
  return (direction + 3) % 6;
}

/** Returns the adjacent hex. The result can be outside the grid. */
export function neighbour(hex: Hex, direction: number): Hex {
  const step = (hex.row % 2 === 0 ? EVEN_ROW : ODD_ROW)[direction];
  if (!step) throw new RangeError(`Direction ${direction} is not 0 to 5.`);
  return { col: hex.col + step[0], row: hex.row + step[1] };
}

export function lonLatToMap(point: LonLat): MapPoint {
  return {
    x: (point.lon - BOX.west) * KM_PER_DEG_LON,
    y: (BOX.north - point.lat) * KM_PER_DEG_LAT,
  };
}

export function mapToLonLat(point: MapPoint): LonLat {
  return {
    lon: BOX.west + point.x / KM_PER_DEG_LON,
    lat: BOX.north - point.y / KM_PER_DEG_LAT,
  };
}

export function hexToMap(hex: Hex): MapPoint {
  const shift = hex.row % 2 === 0 ? 0 : 0.5;
  return { x: HEX_KM * (hex.col + shift), y: ROW_KM * hex.row };
}

/** Returns the hex that contains the point. The result can be outside the grid. */
export function mapToHex(point: MapPoint): Hex {
  const r = point.y / ROW_KM;
  const q = point.x / HEX_KM - r / 2;
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  const odd = ((rr % 2) + 2) % 2;
  // Plus 0 turns -0 into 0.
  return { col: rq + (rr - odd) / 2 + 0, row: rr + 0 };
}

export function hexToLonLat(hex: Hex): LonLat {
  return mapToLonLat(hexToMap(hex));
}

export function lonLatToHex(point: LonLat): Hex {
  return mapToHex(lonLatToMap(point));
}
