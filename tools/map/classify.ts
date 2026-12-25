/** Turns the source data into one terrain record for each hex. */
import { hexAt, hexIndex, hexToMap, inGrid, mapToLonLat, neighbour } from './grid';
import { FIELD, RECORD_BYTES, terrainId, type Terrain } from './format';
import {
  buildHexOfCell,
  bilinear,
  cellLat,
  cellLon,
  fillPolygons,
  HEIGHT,
  HEXES,
  nearest,
  WIDTH,
} from './lib/raster';
import {
  readAsciiGrid,
  readDods,
  readGeoJson,
  readShapefile,
  readTiffInt16,
  type Grid,
  type VectorFeature,
} from './lib/readers';
import { walk } from './lib/walk';
import { traceRivers } from './rivers';
import { readSource } from './sources';

/** Every threshold of the classifier. docs/rules/01-map.md states the reasons. */
export const LIMITS = {
  /** Below this land share, a hex is sea. */
  seaShare: 0.2,
  /** Below this land share, a land hex is coast. */
  coastShare: 0.8,
  /** Share of the hex area that HYDE 3.2.1 calls built-up in 1940. */
  urbanShare: 0.05,
  deltaShare: 0.5,
  saltShare: 0.5,
  /** Height between the 5th and the 95th percentile of the hex, in metres. */
  mountainRelief: 500,
  hillRelief: 250,
  roughRelief: 120,
  sandShare: 0.5,
  /** A smaller group of sandy hexes is not a sand sea. */
  sandHexes: 30,
  /** Share of the hex area that HYDE 3.2.1 calls cropland in 1940. */
  cropShare: 0.25,
  stonyShare: 0.5,
  /** Drop in metres across 2.5 km that makes an escarpment hexside. */
  escarpmentDrop: 90,
} as const;

/** Lower edge in metres of elevation bands 1 to 15. Band 0 is below the first edge. */
export const BAND_EDGES = [
  0, 50, 100, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1250, 1500, 2000,
] as const;

/** SoilGrids class numbers, from MostProbable.rat.json of the publisher. */
const SOIL = { arenosols: 4, leptosols: 16, solonchaks: 25 } as const;
const SOIL_CLASSES = 30;

export function elevationBand(metres: number): number {
  return BAND_EDGES.filter((edge) => metres >= edge).length;
}

export interface Classified {
  readonly records: Uint8Array;
  readonly landShare: Float32Array;
  /** Hexes that a modern road or railway of Natural Earth crosses. */
  readonly roadGuide: Uint8Array;
  readonly railGuide: Uint8Array;
}

const DEG = Math.PI / 180;

function classMask(grid: Grid, wanted: number): Float32Array {
  const mask = new Float32Array(WIDTH * HEIGHT);
  for (let row = 0; row < HEIGHT; row++) {
    for (let col = 0; col < WIDTH; col++) {
      if (nearest(grid, cellLon(col), cellLat(row)) === wanted) mask[row * WIDTH + col] = 1;
    }
  }
  return mask;
}

/** HYDE gives km2 in each cell. This gives the share of the cell area. */
function hydeShare(text: string): Float32Array {
  const grid = readAsciiGrid(text);
  const share = new Float32Array(WIDTH * HEIGHT);
  for (let row = 0; row < HEIGHT; row++) {
    const lat = cellLat(row);
    const area = (6371 * grid.stepX * DEG) ** 2 * Math.cos(lat * DEG);
    for (let col = 0; col < WIDTH; col++) {
      share[row * WIDTH + col] = nearest(grid, cellLon(col), lat) / area;
    }
  }
  return share;
}

function guide(features: readonly VectorFeature[]): Uint8Array {
  const mask = new Uint8Array(HEXES);
  for (const line of features.flatMap((feature) => feature.lines)) {
    for (const point of walk(line, 1)) {
      const hex = point.hex;
      if (inGrid(hex)) mask[hexIndex(hex)] = 1;
    }
  }
  return mask;
}

/** Hexes at or above the limit that form connected groups of the given size or more. */
function largeGroups(share: Float32Array, limit: number, size: number): Set<number> {
  const result = new Set<number>();
  const seen = new Set<number>();
  for (let start = 0; start < HEXES; start++) {
    if (share[start]! < limit || seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (const index of group) {
      for (let side = 0; side < 6; side++) {
        const other = neighbour(hexAt(index), side);
        const otherIndex = hexIndex(other);
        if (!inGrid(other) || seen.has(otherIndex) || share[otherIndex]! < limit) continue;
        seen.add(otherIndex);
        group.push(otherIndex);
      }
    }
    if (group.length >= size) for (const index of group) result.add(index);
  }
  return result;
}

export function classify(): Classified {
  const hexOfCell = buildHexOfCell();
  const cells = new Float64Array(HEXES);
  for (const hex of hexOfCell) if (hex >= 0) cells[hex]!++;

  /** Mean of a raster in each hex. With a weight mask, the mean covers only those cells. */
  const mean = (raster: ArrayLike<number>, weight?: Uint8Array): Float32Array => {
    const sum = new Float64Array(HEXES);
    const total = new Float64Array(HEXES);
    hexOfCell.forEach((hex, cell) => {
      if (hex < 0 || (weight && weight[cell] === 0)) return;
      sum[hex]! += raster[cell]!;
      total[hex]!++;
    });
    return Float32Array.from(sum, (value, hex) => (total[hex]! > 0 ? value / total[hex]! : 0));
  };

  // Land and water.
  const landMask = fillPolygons(readGeoJson(readSource('land')).flatMap((f) => f.polygons));
  fillPolygons(
    readGeoJson(readSource('minorIslands')).flatMap((f) => f.polygons),
    landMask,
  );
  const lakes = fillPolygons(readGeoJson(readSource('lakes')).flatMap((f) => f.polygons));
  lakes.forEach((lake, cell) => {
    if (lake === 1) landMask[cell] = 0;
  });
  const landShare = mean(landMask);

  // Regions from Natural Earth and the geology map.
  const regions = readGeoJson(readSource('regions'));
  const deltaShare = mean(
    fillPolygons(
      regions.filter((f) => f.properties['FEATURECLA'] === 'Delta').flatMap((f) => f.polygons),
    ),
  );
  const playaShare = mean(
    fillPolygons(readGeoJson(readSource('playas')).flatMap((f) => f.polygons)),
  );
  const holocene = fillPolygons(
    readShapefile(readSource('geologyShapes'), readSource('geologyTable'), 'GLG', 'Qe'),
  );

  // Soil. The service marks water with a number that is not a class.
  const soil = readTiffInt16(readSource('soil'));
  const known = new Uint8Array(WIDTH * HEIGHT);
  for (let row = 0; row < HEIGHT; row++) {
    for (let col = 0; col < WIDTH; col++) {
      const value = nearest(soil, cellLon(col), cellLat(row));
      if (value >= 0 && value < SOIL_CLASSES) known[row * WIDTH + col] = 1;
    }
  }
  const arenosols = classMask(soil, SOIL.arenosols);
  const sandShare = mean(
    arenosols.map((value, cell) => value * holocene[cell]!),
    known,
  );
  const stonyShare = mean(classMask(soil, SOIL.leptosols), known);
  const saltShare = mean(classMask(soil, SOIL.solonchaks), known);

  // Land use in 1940.
  const cropShare = mean(hydeShare(readSource('cropland').toString('latin1')));
  const urbanShare = mean(hydeShare(readSource('builtUp').toString('latin1')));

  // Relief.
  const dem = readDods(readSource('elevation'));
  const heights: number[][] = Array.from({ length: HEXES }, () => []);
  for (let row = 0; row < dem.rows; row++) {
    const lat = dem.y0 - row * dem.stepY;
    const cellRow = Math.floor((cellLat(0) - lat) / 0.01 + 0.5);
    if (cellRow < 0 || cellRow >= HEIGHT) continue;
    for (let col = 0; col < dem.cols; col++) {
      const lon = dem.x0 + col * dem.stepX;
      const cellCol = Math.floor((lon - cellLon(0)) / 0.01 + 0.5);
      if (cellCol < 0 || cellCol >= WIDTH) continue;
      const cell = cellRow * WIDTH + cellCol;
      const hex = hexOfCell[cell]!;
      if (hex >= 0 && landMask[cell] === 1) heights[hex]!.push(dem.data[row * dem.cols + col]!);
    }
  }
  const meanHeight = new Float32Array(HEXES);
  const relief = new Float32Array(HEXES);
  heights.forEach((list, hex) => {
    if (list.length === 0) return;
    list.sort((a, b) => a - b);
    meanHeight[hex] = list.reduce((sum, value) => sum + value, 0) / list.length;
    const at = (part: number): number => list[Math.floor(part * (list.length - 1))]!;
    relief[hex] = at(0.95) - at(0.05);
  });

  const isLand = (hex: number): boolean => landShare[hex]! >= LIMITS.seaShare;
  const records = new Uint8Array(HEXES * RECORD_BYTES);

  // Escarpment hexsides. Mountains and broken hill country state their slope as terrain.
  // So one of the two hexes must have less relief than a hill hex.
  for (let index = 0; index < HEXES; index++) {
    if (!isLand(index) || relief[index]! >= LIMITS.mountainRelief) continue;
    const hex = hexAt(index);
    for (let side = 0; side < 3; side++) {
      const other = neighbour(hex, side);
      if (!inGrid(other)) continue;
      const otherIndex = hexIndex(other);
      if (!isLand(otherIndex) || relief[otherIndex]! >= LIMITS.mountainRelief) continue;
      if (Math.min(relief[index]!, relief[otherIndex]!) >= LIMITS.hillRelief) continue;
      if (Math.abs(steepestDrop(dem, index, otherIndex)) < LIMITS.escarpmentDrop) continue;
      records[index * RECORD_BYTES + FIELD.escarpment]! |= 1 << side;
      records[otherIndex * RECORD_BYTES + FIELD.escarpment]! |= 1 << (side + 3);
    }
  }

  const sandSea = largeGroups(sandShare, LIMITS.sandShare, LIMITS.sandHexes);
  const pick = (hex: number): Terrain => {
    if (!isLand(hex)) return 'sea';
    if (urbanShare[hex]! >= LIMITS.urbanShare) return 'urban';
    if (landShare[hex]! < LIMITS.coastShare) return 'coast';
    if (deltaShare[hex]! >= LIMITS.deltaShare) return 'delta';
    if (saltShare[hex]! >= LIMITS.saltShare || playaShare[hex]! >= LIMITS.saltShare) {
      return 'salt marsh';
    }
    if (relief[hex]! >= LIMITS.mountainRelief) return 'mountains';
    if (relief[hex]! >= LIMITS.hillRelief) return 'hills';
    if (cropShare[hex]! >= LIMITS.cropShare) return 'cultivated';
    if (records[hex * RECORD_BYTES + FIELD.escarpment] !== 0) return 'escarpment edge';
    if (sandSea.has(hex)) return 'sand sea';
    if (relief[hex]! >= LIMITS.roughRelief) return 'rough';
    if (stonyShare[hex]! >= LIMITS.stonyShare) return 'stony desert';
    return 'flat desert';
  };
  for (let hex = 0; hex < HEXES; hex++) {
    records[hex * RECORD_BYTES + FIELD.terrain] = terrainId(pick(hex));
    records[hex * RECORD_BYTES + FIELD.elevation] = isLand(hex)
      ? elevationBand(meanHeight[hex]!)
      : 0;
  }

  const barriers = readGeoJson(readSource('rivers')).filter((feature) =>
    ['Nile', 'Rosetta Branch', 'Damietta Branch', 'Suez Canal'].includes(
      String(feature.properties['name']),
    ),
  );
  traceRivers(
    barriers.flatMap((feature) => feature.lines),
    records,
    isLand,
  );

  return {
    records,
    landShare,
    roadGuide: guide(readGeoJson(readSource('roads'))),
    railGuide: guide(readGeoJson(readSource('railroads'))),
  };
}

/**
 * Median over 5 parallel profiles of the largest drop within 2.5 km.
 * The profiles go from hex centre to hex centre. The sign shows the direction.
 */
function steepestDrop(dem: Grid, from: number, to: number): number {
  const a = hexToMap(hexAt(from));
  const b = hexToMap(hexAt(to));
  const [ux, uy] = [(b.x - a.x) / 10, (b.y - a.y) / 10];
  const drops = [-2.4, -1.2, 0, 1.2, 2.4].map((side) => {
    const profile = Array.from({ length: 21 }, (_, k) => {
      const point = { x: a.x + ux * k * 0.5 - uy * side, y: a.y + uy * k * 0.5 + ux * side };
      const { lon, lat } = mapToLonLat(point);
      return bilinear(dem, lon, lat);
    });
    let steepest = 0;
    for (let k = 0; k + 5 < profile.length; k++) {
      const drop = profile[k + 5]! - profile[k]!;
      if (Math.abs(drop) > Math.abs(steepest)) steepest = drop;
    }
    return steepest;
  });
  return drops.sort((x, y) => x - y)[2]!;
}
