import { describe, expect, it } from 'vitest';
import { hexToWorld, worldToHex } from '../render/geometry';
import { hexAtPoint } from './hexPoint';

describe('the hex at a point', () => {
  it('agrees with the picking of the map view', () => {
    const grid = { cols: 60, rows: 40 };
    // No test point is exactly on the line between two hexes.
    const pixelsPerHex = 33.7;
    const center = { col: 20.3, row: 11.6 };
    const middle = hexToWorld(center);
    const view = {
      getView: () => ({ centerCol: center.col, centerRow: center.row, pixelsPerHex }),
      hexToScreen: (hex: { col: number; row: number }) => {
        const point = hexToWorld(hex);
        return {
          x: 195 + (point.x - middle.x) * pixelsPerHex,
          y: 300 - (point.y - middle.y) * pixelsPerHex,
        };
      },
    };
    for (let x = 1; x < 390; x += 7) {
      for (let y = 1; y < 600; y += 7) {
        const expected = worldToHex({
          x: middle.x + (x - 195) / pixelsPerHex,
          y: middle.y - (y - 300) / pixelsPerHex,
        });
        const inside = expected.col >= 0 && expected.row >= 0;
        expect(hexAtPoint(view, grid, x, y)).toEqual(inside ? expected : null);
      }
    }
  });
});
