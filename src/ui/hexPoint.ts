import { axialToOffset, inBounds } from '../engine/hex';
import type { GridSize } from '../engine/hex';
import type { HexRef, MapView } from '../render/api';

/** Rows are this far apart, in hex widths. */
const ROW_STEP = Math.sqrt(3) / 2;

/**
 * The hex at a point of the canvas, or null off the map. The map view gives the point of a hex.
 * This is the inverse. A finger that draws a path needs it before the map view gets the event.
 */
export function hexAtPoint(
  view: Pick<MapView, 'getView' | 'hexToScreen'>,
  grid: GridSize,
  x: number,
  y: number,
): HexRef | null {
  const { centerCol, centerRow, pixelsPerHex } = view.getView();
  const clamp = (value: number, size: number): number =>
    Math.min(Math.max(Math.round(value), 0), size - 1);
  // The hex nearest to the centre is on the screen, so the view gives its point.
  const known = { col: clamp(centerCol, grid.cols), row: clamp(centerRow, grid.rows) };
  const point = view.hexToScreen(known);
  if (point === null) return null;
  const r = known.row + (y - point.y) / (pixelsPerHex * ROW_STEP);
  const left = known.col + (known.row & 1) / 2 + (x - point.x) / pixelsPerHex;
  const q = left - r / 2;
  const s = -q - r;
  let [roundQ, roundR] = [Math.round(q), Math.round(r)];
  const roundS = Math.round(s);
  const [offQ, offR, offS] = [Math.abs(roundQ - q), Math.abs(roundR - r), Math.abs(roundS - s)];
  if (offQ > offR && offQ > offS) roundQ = -roundR - roundS;
  else if (offR > offS) roundR = -roundQ - roundS;
  const hex = axialToOffset({ q: roundQ, r: roundR });
  return inBounds(grid, hex) ? { col: hex.col + 0, row: hex.row + 0 } : null;
}
