/** The view state and its math. This file has no DOM and no three.js. */
import type { ViewState } from './api';
import { type Bounds, type Point, clamp, hexToWorld, worldToOffset } from './geometry';

/** Space round the map that the camera can show, in CSS pixels. */
export const EDGE_MARGIN_PX = 80;
/** The nearest zoom shows about this many hexes across the screen. */
const NEAR_HEXES_ACROSS = 12;
/** A phone zooms in further, so that a hex is a good touch target and counter text is legible. */
const NEAR_PX_MIN = 96;
const NEAR_PX_MAX = 160;
/** Hexes of empty table round the whole theatre at the far limit. */
const FAR_MARGIN_HEXES = 1.5;

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** The camera. x and y are the world point at the middle of the screen. */
export interface CameraState {
  readonly x: number;
  readonly y: number;
  /** CSS pixels in one hex width. */
  readonly pixelsPerHex: number;
}

export function zoomLimits(viewport: Viewport, bounds: Bounds): { min: number; max: number } {
  const width = bounds.maxX - bounds.minX + 2 * FAR_MARGIN_HEXES;
  const height = bounds.maxY - bounds.minY + 2 * FAR_MARGIN_HEXES;
  const min = Math.min(viewport.width / width, viewport.height / height);
  const max = clamp(viewport.width / NEAR_HEXES_ACROSS, NEAR_PX_MIN, NEAR_PX_MAX);
  return { min: Math.min(min, max), max };
}

function clampAxis(value: number, min: number, max: number, half: number, margin: number): number {
  const low = min - margin + half;
  const high = max + margin - half;
  // The map is smaller than the screen on this axis. Centre it.
  return low > high ? (min + max) / 2 : clamp(value, low, high);
}

/** Holds the zoom inside its limits and the map on the screen. */
export function clampCamera(camera: CameraState, viewport: Viewport, bounds: Bounds): CameraState {
  const { min, max } = zoomLimits(viewport, bounds);
  const pixelsPerHex = clamp(camera.pixelsPerHex, min, max);
  const margin = EDGE_MARGIN_PX / pixelsPerHex;
  const halfWidth = viewport.width / 2 / pixelsPerHex;
  const halfHeight = viewport.height / 2 / pixelsPerHex;
  return {
    x: clampAxis(camera.x, bounds.minX, bounds.maxX, halfWidth, margin),
    y: clampAxis(camera.y, bounds.minY, bounds.maxY, halfHeight, margin),
    pixelsPerHex,
  };
}

/** Screen points are CSS pixels from the top left corner of the canvas. */
export function screenToWorld(camera: CameraState, viewport: Viewport, screen: Point): Point {
  return {
    x: camera.x + (screen.x - viewport.width / 2) / camera.pixelsPerHex,
    y: camera.y - (screen.y - viewport.height / 2) / camera.pixelsPerHex,
  };
}

export function worldToScreen(camera: CameraState, viewport: Viewport, world: Point): Point {
  return {
    x: viewport.width / 2 + (world.x - camera.x) * camera.pixelsPerHex,
    y: viewport.height / 2 - (world.y - camera.y) * camera.pixelsPerHex,
  };
}

/** Zooms by a factor. The map point under `from` moves to `to`. */
export function moveCamera(
  camera: CameraState,
  viewport: Viewport,
  bounds: Bounds,
  from: Point,
  to: Point,
  factor = 1,
): CameraState {
  const { min, max } = zoomLimits(viewport, bounds);
  const world = screenToWorld(camera, viewport, from);
  const pixelsPerHex = clamp(camera.pixelsPerHex * factor, min, max);
  const moved = {
    x: world.x - (to.x - viewport.width / 2) / pixelsPerHex,
    y: world.y + (to.y - viewport.height / 2) / pixelsPerHex,
    pixelsPerHex,
  };
  return clampCamera(moved, viewport, bounds);
}

export function toViewState(camera: CameraState): ViewState {
  const { col, row } = worldToOffset(camera);
  return { centerCol: col, centerRow: row, pixelsPerHex: camera.pixelsPerHex };
}

export function fromViewState(view: ViewState): CameraState {
  const { x, y } = hexToWorld({ col: view.centerCol, row: view.centerRow });
  return { x, y, pixelsPerHex: view.pixelsPerHex };
}

export function sameCamera(a: CameraState, b: CameraState): boolean {
  return a.x === b.x && a.y === b.y && a.pixelsPerHex === b.pixelsPerHex;
}
