import { describe, expect, it } from 'vitest';
import {
  EDGE_MARGIN_PX,
  clampCamera,
  fromViewState,
  moveCamera,
  screenToWorld,
  toViewState,
  worldToScreen,
  zoomLimits,
} from './camera';
import { hexCorner, hexToWorld, mapBounds, worldToHex } from './geometry';

const BOUNDS = mapBounds({ cols: 227, rows: 129 });
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

describe('camera', () => {
  it('goes from the screen to the hex and back at each zoom', () => {
    for (const viewport of [PHONE, DESKTOP]) {
      const { min, max } = zoomLimits(viewport, BOUNDS);
      for (const pixelsPerHex of [min, 5, 24, 60, max]) {
        for (const hex of [
          { col: 0, row: 0 },
          { col: 141, row: 76 },
          { col: 226, row: 128 },
        ]) {
          const camera = clampCamera({ ...hexToWorld(hex), pixelsPerHex }, viewport, BOUNDS);
          const centre = worldToScreen(camera, viewport, hexToWorld(hex));
          expect(worldToHex(screenToWorld(camera, viewport, centre))).toEqual(hex);
          for (let i = 0; i < 6; i++) {
            const corner = worldToScreen(camera, viewport, hexCorner(hex, i));
            const inside = {
              x: centre.x + (corner.x - centre.x) * 0.98,
              y: centre.y + (corner.y - centre.y) * 0.98,
            };
            expect(worldToHex(screenToWorld(camera, viewport, inside))).toEqual(hex);
          }
        }
      }
    }
  });

  it('shows the whole theatre at the far limit and about 12 hexes at the near limit', () => {
    const { min, max } = zoomLimits(DESKTOP, BOUNDS);
    expect((BOUNDS.maxX - BOUNDS.minX) * min).toBeLessThan(DESKTOP.width);
    expect((BOUNDS.maxY - BOUNDS.minY) * min).toBeLessThan(DESKTOP.height);
    expect(DESKTOP.width / max).toBeCloseTo(12, 5);
    expect(zoomLimits(PHONE, BOUNDS).max).toBe(96);
  });

  it('keeps the point under the pointer in place when it zooms', () => {
    const camera = { ...hexToWorld({ col: 120, row: 70 }), pixelsPerHex: 30 };
    const at = { x: 100, y: 650 };
    const before = screenToWorld(camera, DESKTOP, at);
    const after = screenToWorld(moveCamera(camera, DESKTOP, BOUNDS, at, at, 1.7), DESKTOP, at);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it('stops at the edge margin and centres a small map', () => {
    const far = clampCamera({ x: -500, y: 500, pixelsPerHex: 40 }, DESKTOP, BOUNDS);
    const corner = worldToScreen(far, DESKTOP, { x: BOUNDS.minX, y: BOUNDS.maxY });
    expect(corner.x).toBeCloseTo(EDGE_MARGIN_PX, 6);
    expect(corner.y).toBeCloseTo(EDGE_MARGIN_PX, 6);
    const small = clampCamera({ x: 0, y: 0, pixelsPerHex: 0.1 }, PHONE, BOUNDS);
    expect(small.y).toBeCloseTo((BOUNDS.minY + BOUNDS.maxY) / 2, 9);
  });

  it('converts to the view state of the contract and back', () => {
    const camera = { ...hexToWorld({ col: 141, row: 77 }), pixelsPerHex: 44 };
    const view = toViewState(camera);
    expect(view.centerCol).toBeCloseTo(141, 9);
    expect(view.centerRow).toBeCloseTo(77, 9);
    const back = fromViewState(view);
    expect(back.x).toBeCloseTo(camera.x, 9);
    expect(back.y).toBeCloseTo(camera.y, 9);
  });
});
