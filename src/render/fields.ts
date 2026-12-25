/**
 * Smooth fields for the terrain shader, made from the hex data one time for each map.
 * The coastline, the relief shade and the sea tint come from them.
 */
import { DIRECTIONS, Terrain, type TheatreMap, neighbourIndex } from '../engine/index';
import { type Bounds, ROW_STEP, mapBounds } from './geometry';

/** Samples in one hex width. */
const SAMPLES_PER_HEX = 5;
/** A sample mixes the hexes with a centre inside this radius. 2 / sqrt(3) keeps it continuous. */
const KERNEL_RADIUS = 1.15;
/** Mostly land, so that the centre of a coast hex is always land and a sea centre always sea. */
const COAST_LAND = 0.85;
/** The sea tint reaches its deep colour at this distance from land, in hexes. */
export const SEA_REACH = 9;

/** Middle height of each elevation band in metres. docs/rules/01-map.md section 3.2. */
export const BAND_METRES = [
  -20, 25, 75, 125, 175, 225, 275, 350, 450, 550, 700, 900, 1125, 1375, 1750, 2200,
] as const;

/** Small relief that the hex data cannot show, in metres. It is decoration only. */
const ROUGHNESS: Readonly<Partial<Record<number, number>>> = {
  [Terrain.Rough]: 70,
  [Terrain.Hills]: 150,
  [Terrain.Mountains]: 330,
  [Terrain.EscarpmentEdge]: 45,
};

export interface Fields {
  readonly width: number;
  readonly height: number;
  /** World rectangle of the texture. The first row is the north edge. */
  readonly bounds: Bounds;
  /**
   * Four bytes for each sample: land (128 is the shoreline), relief shade (128 is flat ground),
   * height, distance from land.
   */
  readonly data: Uint8Array;
}

/** Distance to the nearest land hex, in hexes, up to a limit. Land has 0. */
export function seaDistance(map: TheatreMap, limit: number): Uint8Array {
  const result = new Uint8Array(map.terrain.length).fill(limit);
  let front: number[] = [];
  map.terrain.forEach((terrain, index) => {
    if (terrain === Terrain.Sea) return;
    result[index] = 0;
    front.push(index);
  });
  for (let step = 1; step < limit && front.length > 0; step++) {
    const next: number[] = [];
    for (const index of front) {
      for (const direction of DIRECTIONS) {
        const other = neighbourIndex(map, index, direction);
        if (other < 0 || result[other]! <= step) continue;
        result[other] = step;
        next.push(other);
      }
    }
    front = next;
  }
  return result;
}

/** A repeatable random value from 0 to 1 for a lattice point. */
export function lattice(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = lattice(x0, y0, seed);
  const b = lattice(x0 + 1, y0, seed);
  const c = lattice(x0, y0 + 1, seed);
  const d = lattice(x0 + 1, y0 + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Ridges: high along thin lines, low between them. Values from 0 to 1. */
function ridgeNoise(x: number, y: number): number {
  const ridge = (n: number): number => 1 - Math.abs(2 * n - 1);
  return 0.65 * ridge(valueNoise(x, y, 11)) + 0.35 * ridge(valueNoise(x * 2.1, y * 2.1, 12));
}

/** Marks the inner hexes that have the same values as all hexes that the kernel can reach. */
function evenHexes(cols: number, rows: number, layers: readonly ArrayLike<number>[]): Uint8Array {
  const even = new Uint8Array(cols * rows);
  for (let row = 1; row < rows - 1; row++) {
    for (let col = 2; col < cols - 2; col++) {
      const at = row * cols + col;
      let same = true;
      for (let i = row - 1; i <= row + 1 && same; i++) {
        for (let j = col - 2; j <= col + 2 && same; j++) {
          for (const layer of layers) if (layer[i * cols + j] !== layer[at]) same = false;
        }
      }
      if (same) even[at] = 1;
    }
  }
  return even;
}

export function buildFields(map: TheatreMap): Fields {
  const bounds = mapBounds(map);
  const width = Math.ceil((bounds.maxX - bounds.minX) * SAMPLES_PER_HEX);
  const height = Math.ceil((bounds.maxY - bounds.minY) * SAMPLES_PER_HEX);
  const stepX = (bounds.maxX - bounds.minX) / width;
  const stepY = (bounds.maxY - bounds.minY) / height;
  const { cols, rows } = map;
  const distance = seaDistance(map, SEA_REACH);
  const land = Float32Array.from(map.terrain, (t) =>
    t === Terrain.Sea ? 0 : t === Terrain.Coast ? COAST_LAND : 1,
  );
  const metres = Float32Array.from(map.elevation, (band, index) =>
    map.terrain[index] === Terrain.Sea ? 0 : BAND_METRES[band]!,
  );
  const rough = Float32Array.from(map.terrain, (t) => ROUGHNESS[t] ?? 0);

  const even = evenHexes(cols, rows, [land, metres, rough, distance]);
  const relief = new Float32Array(width * height);
  const data = new Uint8Array(width * height * 4);
  const reach = KERNEL_RADIUS * KERNEL_RADIUS;
  // This loop makes no objects: it runs about one million times.
  for (let j = 0; j < height; j++) {
    const y = bounds.maxY - (j + 0.5) * stepY;
    const middleRow = Math.round(-y / ROW_STEP);
    for (let i = 0; i < width; i++) {
      const x = bounds.minX + (i + 0.5) * stepX;
      let weight = 0;
      let sumLand = 0;
      let sumMetres = 0;
      let sumRough = 0;
      let sumDistance = 0;
      const homeRow = Math.min(Math.max(middleRow, 0), rows - 1);
      const home = homeRow * cols + Math.round(x - (middleRow & 1) / 2);
      const isEven = even[home] === 1 && middleRow === homeRow;
      if (isEven) {
        // All hexes of the kernel are the same, so their mean is the value of one hex.
        weight = 1;
        sumLand = land[home]!;
        sumMetres = metres[home]!;
        sumRough = rough[home]!;
        sumDistance = distance[home]!;
      }
      // The kernel reaches 3 rows and 3 hexes in each row.
      for (let row = middleRow - 1; row <= middleRow + 1 && !isEven; row++) {
        const dy = y + row * ROW_STEP;
        const shift = (row & 1) / 2;
        const middleCol = Math.round(x - shift);
        for (let col = middleCol - 1; col <= middleCol + 1; col++) {
          const dx = x - col - shift;
          const near = 1 - (dx * dx + dy * dy) / reach;
          if (near <= 0) continue;
          const w = near * near;
          // A sample beyond the edge repeats the edge hex.
          const index =
            Math.min(Math.max(row, 0), rows - 1) * cols + Math.min(Math.max(col, 0), cols - 1);
          weight += w;
          sumLand += w * land[index]!;
          sumMetres += w * metres[index]!;
          sumRough += w * rough[index]!;
          sumDistance += w * distance[index]!;
        }
      }
      const at = j * width + i;
      const roughness = sumRough / weight;
      relief[at] =
        sumMetres / weight + (roughness > 1 ? roughness * ridgeNoise(x * 1.3, y * 1.3) : 0);
      data[at * 4] = Math.round((255 * sumLand) / weight);
      data[at * 4 + 2] = Math.round(
        255 * Math.sqrt(Math.min(Math.max(sumMetres / weight, 0) / 2200, 1)),
      );
      data[at * 4 + 3] = Math.round((255 * sumDistance) / weight / SEA_REACH);
    }
  }

  // The light comes from the north-west.
  for (let j = 0; j < height; j++) {
    const up = Math.max(j - 1, 0) * width;
    const down = Math.min(j + 1, height - 1) * width;
    for (let i = 0; i < width; i++) {
      const east = relief[j * width + Math.min(i + 1, width - 1)]!;
      const west = relief[j * width + Math.max(i - 1, 0)]!;
      const slopeX = (east - west) / (2 * stepX);
      const slopeY = (relief[up + i]! - relief[down + i]!) / (2 * stepY);
      const light = (slopeX - slopeY) / 420;
      // Weak slopes stay visible and strong slopes stay inside the range.
      data[(j * width + i) * 4 + 1] = Math.round(128 + (127 * light) / (1 + Math.abs(light)));
    }
  }
  return { width, height, bounds, data };
}

/** Size of the repeating noise texture. */
export const NOISE_SIZE = 256;

/**
 * Repeating noise in 4 bytes: two smooth values that bend borders, a broad mottle and a fine
 * paper grain.
 */
export function buildNoise(): Uint8Array {
  const size = NOISE_SIZE;
  const data = new Uint8Array(size * size * 4);
  const octave = (i: number, j: number, cells: number, seed: number): number => {
    const x = (i / size) * cells;
    const y = (j / size) * cells;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const at = (dx: number, dy: number) => lattice((x0 + dx) % cells, (y0 + dy) % cells, seed);
    const top = at(0, 0) + (at(1, 0) - at(0, 0)) * u;
    const bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * u;
    return top + (bottom - top) * v;
  };
  const cloud = (i: number, j: number, cells: number, seed: number): number =>
    0.55 * octave(i, j, cells, seed) +
    0.3 * octave(i, j, cells * 2, seed + 1) +
    0.15 * octave(i, j, cells * 4, seed + 2);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const at = (j * size + i) * 4;
      data[at] = 255 * cloud(i, j, 16, 1);
      data[at + 1] = 255 * cloud(i, j, 16, 5);
      data[at + 2] = 255 * cloud(i, j, 8, 9);
      data[at + 3] = 255 * (0.5 * lattice(i, j, 20) + 0.5 * octave(i, j, 128, 21));
    }
  }
  return data;
}
