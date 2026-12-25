/**
 * World space of the map view. See docs/rules/13-map-view.md section 2.
 *
 * One world unit is one hex width (10 km). x grows to the east. y grows to the north, so rows
 * have negative y. The centre of hex (0, 0) is the origin.
 */
import { type GridSize, axialToOffset, inBounds } from '../engine/index';
import type { HexRef } from './api';

/** Distance between two rows of centres. */
export const ROW_STEP = Math.sqrt(3) / 2;
/** Distance from a hex centre to a corner. */
export const CORNER_RADIUS = 1 / Math.sqrt(3);

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Bounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/** The shift of a row to the east. It is exact on whole rows and linear between them. */
export function rowShift(row: number): number {
  const phase = ((row % 2) + 2) % 2;
  return (phase <= 1 ? phase : 2 - phase) / 2;
}

/** World point of an offset position. Fractional columns and rows are permitted. */
export function hexToWorld({ col, row }: HexRef): Point {
  return { x: col + rowShift(row), y: 0 - row * ROW_STEP };
}

/** The exact inverse of hexToWorld. The result is fractional. */
export function worldToOffset({ x, y }: Point): HexRef {
  const row = 0 - y / ROW_STEP;
  return { col: x - rowShift(row), row };
}

/** The hex that contains a world point. The hex can be off the grid. */
export function worldToHex({ x, y }: Point): HexRef {
  const r = -y / ROW_STEP;
  const q = x - r / 2;
  const s = -q - r;
  let roundQ = Math.round(q);
  let roundR = Math.round(r);
  const roundS = Math.round(s);
  const errorQ = Math.abs(roundQ - q);
  const errorR = Math.abs(roundR - r);
  const errorS = Math.abs(roundS - s);
  if (errorQ > errorR && errorQ > errorS) roundQ = -roundR - roundS;
  else if (errorR > errorS) roundR = -roundQ - roundS;
  // Adding 0 changes -0 to 0.
  const { col, row } = axialToOffset({ q: roundQ, r: roundR });
  return { col: col + 0, row: row + 0 };
}

/** The hex on the grid that contains a world point, or null. */
export function worldToGridHex(grid: GridSize, point: Point): HexRef | null {
  const hex = worldToHex(point);
  return inBounds(grid, hex) ? hex : null;
}

/** Corner n of a hex. Corner n and corner n + 1 are the ends of the side in direction n. */
export function hexCorner(hex: HexRef, corner: number): Point {
  const centre = hexToWorld(hex);
  const angle = ((60 * corner - 30) * Math.PI) / 180;
  return {
    x: centre.x + Math.cos(angle) * CORNER_RADIUS,
    y: centre.y + Math.sin(angle) * CORNER_RADIUS,
  };
}

/** Unit vector from a hex centre to the neighbour in a direction. */
export function directionVector(direction: number): Point {
  const angle = (direction * Math.PI) / 3;
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

/** The rectangle that the map fills. It touches the outer corners of the edge hexes. */
export function mapBounds({ cols, rows }: GridSize): Bounds {
  return {
    minX: -0.5,
    maxX: cols - 0.5 + (rows > 1 ? 0.5 : 0),
    minY: -(rows - 1) * ROW_STEP - CORNER_RADIUS,
    maxY: CORNER_RADIUS,
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
