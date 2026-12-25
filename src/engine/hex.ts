/**
 * Hex geometry for a pointy-top grid. See docs/rules/00-kernel.md section 1.
 *
 * Row 0 is the north edge. Odd rows shift east by half a hex (odd-r).
 * Axial q grows to the east. Axial r grows to the south-east and equals the row.
 */

export interface Axial {
  readonly q: number;
  readonly r: number;
}

export interface Offset {
  readonly col: number;
  readonly row: number;
}

export interface GridSize {
  readonly cols: number;
  readonly rows: number;
}

/**
 * Direction code. The codes start at east and run counter-clockwise.
 * Bit n of a hexside byte in the map file is direction n. Order paths use the same codes.
 */
export type Direction = 0 | 1 | 2 | 3 | 4 | 5;

export const EAST = 0;
export const NORTH_EAST = 1;
export const NORTH_WEST = 2;
export const WEST = 3;
export const SOUTH_WEST = 4;
export const SOUTH_EAST = 5;

export const DIRECTIONS: readonly Direction[] = [0, 1, 2, 3, 4, 5];

const DIRECTION_VECTORS: readonly [Axial, Axial, Axial, Axial, Axial, Axial] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export function isDirection(value: number): value is Direction {
  return Number.isInteger(value) && value >= 0 && value <= 5;
}

export function oppositeDirection(direction: Direction): Direction {
  return ((direction + 3) % 6) as Direction;
}

export function axialToOffset({ q, r }: Axial): Offset {
  return { col: q + (r - (r & 1)) / 2, row: r };
}

export function offsetToAxial({ col, row }: Offset): Axial {
  return { q: col - (row - (row & 1)) / 2, r: row };
}

export function neighbour(hex: Axial, direction: Direction): Axial {
  const vector = DIRECTION_VECTORS[direction];
  return { q: hex.q + vector.q, r: hex.r + vector.r };
}

/** The six neighbours in direction order. */
export function neighbours(hex: Axial): Axial[] {
  return DIRECTIONS.map((direction) => neighbour(hex, direction));
}

/** The direction from a hex to an adjacent hex, or null when the two are not adjacent. */
export function directionTo(from: Axial, to: Axial): Direction | null {
  const q = to.q - from.q;
  const r = to.r - from.r;
  return (
    DIRECTIONS.find((d) => DIRECTION_VECTORS[d].q === q && DIRECTION_VECTORS[d].r === r) ?? null
  );
}

export function distance(a: Axial, b: Axial): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

function floorDiv(a: number, b: number): number {
  const rest = a % b;
  return (a - rest) / b - (rest < 0 ? 1 : 0);
}

/**
 * The hexes on the straight line from a to b, both ends included.
 * The line has distance(a, b) + 1 hexes. line(b, a) is the exact reverse of line(a, b).
 *
 * The samples lie on the segment, moved by a constant small offset. The offset removes all
 * ties, so integer rounding gives one answer.
 */
export function line(a: Axial, b: Axial): Axial[] {
  const steps = distance(a, b);
  if (steps === 0) return [{ q: a.q, r: a.r }];
  // The sample coordinates are numerators over `unit`.
  const unit = 8 * steps;
  const round = (n: number): number => floorDiv(2 * n + unit, 2 * unit);
  const result: Axial[] = [];
  for (let i = 0; i <= steps; i++) {
    const q = 8 * (a.q * (steps - i) + b.q * i) + 1;
    const r = 8 * (a.r * (steps - i) + b.r * i) + 2;
    const s = -q - r;
    let hexQ = round(q);
    let hexR = round(r);
    const hexS = round(s);
    const errorQ = Math.abs(hexQ * unit - q);
    const errorR = Math.abs(hexR * unit - r);
    const errorS = Math.abs(hexS * unit - s);
    if (errorQ > errorR && errorQ > errorS) hexQ = -hexR - hexS;
    else if (errorR > errorS) hexR = -hexQ - hexS;
    // Adding 0 changes -0 to 0.
    result.push({ q: hexQ + 0, r: hexR + 0 });
  }
  return result;
}

/**
 * The hexes at exactly `radius` from the centre. The list starts at the east corner and runs
 * counter-clockwise.
 */
export function ring(center: Axial, radius: number): Axial[] {
  checkRadius(radius);
  if (radius === 0) return [{ q: center.q, r: center.r }];
  const result: Axial[] = [];
  let hex: Axial = { q: center.q + radius, r: center.r };
  for (const direction of [NORTH_WEST, WEST, SOUTH_WEST, SOUTH_EAST, EAST, NORTH_EAST] as const) {
    for (let i = 0; i < radius; i++) {
      result.push(hex);
      hex = neighbour(hex, direction);
    }
  }
  return result;
}

/** All hexes within `radius` of the centre, in row order: r first, then q. */
export function range(center: Axial, radius: number): Axial[] {
  checkRadius(radius);
  const result: Axial[] = [];
  for (let r = -radius; r <= radius; r++) {
    const first = Math.max(-radius, -radius - r);
    const last = Math.min(radius, radius - r);
    for (let q = first; q <= last; q++) result.push({ q: center.q + q, r: center.r + r });
  }
  return result;
}

function checkRadius(radius: number): void {
  if (!Number.isSafeInteger(radius) || radius < 0) throw new RangeError(`Bad radius: ${radius}.`);
}

export function hexCount(grid: GridSize): number {
  return grid.cols * grid.rows;
}

export function inBounds(grid: GridSize, { col, row }: Offset): boolean {
  return col >= 0 && col < grid.cols && row >= 0 && row < grid.rows;
}

/** Index of a hex in row order: row * cols + col. Throws when the hex is off the grid. */
export function hexIndex(grid: GridSize, offset: Offset): number {
  const { col, row } = offset;
  if (!Number.isInteger(col) || !Number.isInteger(row) || !inBounds(grid, offset)) {
    throw new RangeError(`Hex (${col}, ${row}) is off the ${grid.cols} x ${grid.rows} grid.`);
  }
  return row * grid.cols + col;
}

export function indexToOffset(grid: GridSize, index: number): Offset {
  if (!Number.isInteger(index) || index < 0 || index >= hexCount(grid)) {
    throw new RangeError(`Hex index ${index} is off the ${grid.cols} x ${grid.rows} grid.`);
  }
  const col = index % grid.cols;
  return { col, row: (index - col) / grid.cols };
}

export function indexToAxial(grid: GridSize, index: number): Axial {
  return offsetToAxial(indexToOffset(grid, index));
}

/** Index of the neighbour in a direction, or -1 when that neighbour is off the grid. */
export function neighbourIndex(grid: GridSize, index: number, direction: Direction): number {
  const offset = axialToOffset(neighbour(indexToAxial(grid, index), direction));
  return inBounds(grid, offset) ? offset.row * grid.cols + offset.col : -1;
}
