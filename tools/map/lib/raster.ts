/** The sample raster: 0.01 degree cells that cover the map box and a margin. */
import { hexIndex, inGrid, lonLatToHex, COLS, ROWS } from '../grid';
import type { Grid, Polygon } from './readers';

export const STEP = 0.01;
export const WEST = 8.5;
export const NORTH = 38.5;
export const WIDTH = 2500;
export const HEIGHT = 1100;
export const HEXES = COLS * ROWS;

export function cellLon(col: number): number {
  return WEST + (col + 0.5) * STEP;
}

export function cellLat(row: number): number {
  return NORTH - (row + 0.5) * STEP;
}

/** Hex index for each sample cell. -1 is outside the grid. */
export function buildHexOfCell(): Int32Array {
  const map = new Int32Array(WIDTH * HEIGHT);
  for (let row = 0; row < HEIGHT; row++) {
    for (let col = 0; col < WIDTH; col++) {
      const hex = lonLatToHex({ lon: cellLon(col), lat: cellLat(row) });
      map[row * WIDTH + col] = inGrid(hex) ? hexIndex(hex) : -1;
    }
  }
  return map;
}

/** Sets each cell whose centre is inside a polygon. */
export function fillPolygons(polygons: readonly Polygon[], mask = new Uint8Array(WIDTH * HEIGHT)) {
  for (const polygon of polygons) {
    const crossings: number[][] = Array.from({ length: HEIGHT }, () => []);
    let used = false;
    for (const ring of polygon) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[j]!;
        const [bx, by] = ring[i]!;
        if (ay === by) continue;
        const top = Math.max(ay, by);
        const bottom = Math.min(ay, by);
        const first = Math.max(0, Math.ceil((NORTH - top) / STEP - 0.5));
        for (let row = first; row < HEIGHT; row++) {
          const lat = cellLat(row);
          if (lat <= bottom) break;
          if (lat > top) continue;
          crossings[row]!.push(ax + ((lat - ay) / (by - ay)) * (bx - ax));
          used = true;
        }
      }
    }
    if (!used) continue;
    crossings.forEach((xs, row) => {
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil((xs[k]! - WEST) / STEP - 0.5));
        const to = Math.min(WIDTH - 1, Math.ceil((xs[k + 1]! - WEST) / STEP - 0.5) - 1);
        if (to >= from) mask.fill(1, row * WIDTH + from, row * WIDTH + to + 1);
      }
    });
  }
  return mask;
}

/** Returns the grid cell that contains the point. */
export function nearest(grid: Grid, lon: number, lat: number): number {
  const col = Math.round((lon - grid.x0) / grid.stepX);
  const row = Math.round((grid.y0 - lat) / grid.stepY);
  if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return Number.NaN;
  return grid.data[row * grid.cols + col]!;
}

export function bilinear(grid: Grid, lon: number, lat: number): number {
  const x = Math.min(Math.max((lon - grid.x0) / grid.stepX, 0), grid.cols - 1.001);
  const y = Math.min(Math.max((grid.y0 - lat) / grid.stepY, 0), grid.rows - 1.001);
  const col = Math.floor(x);
  const row = Math.floor(y);
  const at = row * grid.cols + col;
  const [fx, fy] = [x - col, y - row];
  const north = grid.data[at]! * (1 - fx) + grid.data[at + 1]! * fx;
  const south = grid.data[at + grid.cols]! * (1 - fx) + grid.data[at + grid.cols + 1]! * fx;
  return north * (1 - fy) + south * fy;
}
