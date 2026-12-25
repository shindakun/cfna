import { describe, expect, it } from 'vitest';
import {
  CORNER_RADIUS,
  ROW_STEP,
  directionVector,
  hexCorner,
  hexToWorld,
  mapBounds,
  rowShift,
  worldToGridHex,
  worldToHex,
  worldToOffset,
} from './geometry';
import { DIRECTIONS, neighbourIndex, indexToOffset } from '../engine/index';

const GRID = { cols: 227, rows: 129 };

describe('hex and world', () => {
  it('finds each hex of the map from its centre', () => {
    for (let row = 0; row < GRID.rows; row++) {
      for (let col = 0; col < GRID.cols; col++) {
        expect(worldToHex(hexToWorld({ col, row }))).toEqual({ col, row });
      }
    }
  });

  it('finds the hex from points just inside each corner, and not from points just outside', () => {
    for (const hex of [
      { col: 0, row: 0 },
      { col: 226, row: 128 },
      { col: 141, row: 76 },
      { col: 12, row: 15 },
    ]) {
      const centre = hexToWorld(hex);
      for (let i = 0; i < 6; i++) {
        const corner = hexCorner(hex, i);
        const at = (f: number) => ({
          x: centre.x + (corner.x - centre.x) * f,
          y: centre.y + (corner.y - centre.y) * f,
        });
        expect(worldToHex(at(0.999))).toEqual(hex);
        expect(worldToHex(at(1.001))).not.toEqual(hex);
      }
    }
  });

  it('gives null off the map', () => {
    expect(worldToGridHex(GRID, { x: -0.51, y: 0 })).toBeNull();
    expect(worldToGridHex(GRID, { x: 226.49, y: 0 })).toEqual({ col: 226, row: 0 });
    // Row 0 stops half a hex before the odd rows.
    expect(worldToGridHex(GRID, { x: 226.6, y: 0 })).toBeNull();
    expect(worldToGridHex(GRID, { x: 226.6, y: -ROW_STEP })).toEqual({ col: 226, row: 1 });
    expect(worldToGridHex(GRID, { x: 3, y: CORNER_RADIUS + 0.01 })).toBeNull();
  });

  it('agrees with the engine about directions', () => {
    for (const index of [0, 5000, 5227, 29282]) {
      const from = hexToWorld(indexToOffset(GRID, index));
      for (const direction of DIRECTIONS) {
        const other = neighbourIndex(GRID, index, direction);
        if (other < 0) continue;
        const to = hexToWorld(indexToOffset(GRID, other));
        const step = directionVector(direction);
        expect(to.x - from.x).toBeCloseTo(step.x, 9);
        expect(to.y - from.y).toBeCloseTo(step.y, 9);
      }
    }
  });

  it('inverts fractional offsets', () => {
    for (const [col, row] of [
      [3, 4],
      [3, 5],
      [10.25, 7.75],
      [0, 0.5],
    ] as const) {
      const back = worldToOffset(hexToWorld({ col, row }));
      expect(back.col).toBeCloseTo(col, 9);
      expect(back.row).toBeCloseTo(row, 9);
    }
    expect(rowShift(-1)).toBe(0.5);
  });

  it('has bounds that hold each corner', () => {
    const bounds = mapBounds(GRID);
    for (const hex of [
      { col: 0, row: 0 },
      { col: 226, row: 127 },
      { col: 226, row: 128 },
    ]) {
      for (let i = 0; i < 6; i++) {
        const { x, y } = hexCorner(hex, i);
        expect(x).toBeGreaterThanOrEqual(bounds.minX - 1e-9);
        expect(x).toBeLessThanOrEqual(bounds.maxX + 1e-9);
        expect(y).toBeGreaterThanOrEqual(bounds.minY - 1e-9);
        expect(y).toBeLessThanOrEqual(bounds.maxY + 1e-9);
      }
    }
  });
});
