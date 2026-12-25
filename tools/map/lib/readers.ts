/** Readers for the source formats: ERDDAP .dods, GeoTIFF, shapefile, Esri ASCII grid. */
import { inflateSync } from 'node:zlib';

export type Ring = readonly (readonly [number, number])[];
/** A polygon is its rings. The even-odd rule applies to them together. */
export type Polygon = readonly Ring[];

/** A regular grid of values. Row 0 is the north row. x0 and y0 are the centre of cell (0, 0). */
export interface Grid {
  readonly cols: number;
  readonly rows: number;
  readonly x0: number;
  readonly y0: number;
  readonly stepX: number;
  /** Positive number. Rows go south. */
  readonly stepY: number;
  readonly data: Float32Array;
}

/** Reads a two-dimensional Float32 grid from an ERDDAP DAP2 binary response. */
export function readDods(file: Buffer): Grid {
  const marker = '\nData:\n';
  const start = file.indexOf(marker, 0, 'latin1');
  const header = file.toString('latin1', 0, start);
  const shape = /Float32 \w+\[latitude = (\d+)\]\[longitude = (\d+)\]/.exec(header);
  if (start < 0 || !shape) throw new Error('The .dods file has an unknown layout.');
  const rows = Number(shape[1]);
  const cols = Number(shape[2]);
  let at = start + marker.length;
  const arrayStart = (length: number): void => {
    if (file.readUInt32BE(at) !== length) throw new Error('The .dods file has a wrong length.');
    at += 8;
  };
  arrayStart(rows * cols);
  const data = new Float32Array(rows * cols);
  // The file goes from south to north. The grid goes from north to south.
  for (let row = rows - 1; row >= 0; row--) {
    for (let col = 0; col < cols; col++, at += 4) data[row * cols + col] = file.readFloatBE(at);
  }
  arrayStart(rows);
  const south = file.readDoubleBE(at);
  const north = file.readDoubleBE(at + 8 * (rows - 1));
  at += 8 * rows;
  arrayStart(cols);
  const west = file.readDoubleBE(at);
  const east = file.readDoubleBE(at + 8 * (cols - 1));
  return {
    cols,
    rows,
    x0: west,
    y0: north,
    stepX: (east - west) / (cols - 1),
    stepY: (north - south) / (rows - 1),
    data,
  };
}

/** Reads the one GeoTIFF layout that the SoilGrids service returns: tiled, DEFLATE, Int16. */
export function readTiffInt16(file: Buffer): Grid {
  if (file.toString('latin1', 0, 2) !== 'II') throw new Error('The TIFF is not little-endian.');
  const tags = new Map<number, number[]>();
  const directory = file.readUInt32LE(4);
  for (let i = 0; i < file.readUInt16LE(directory); i++) {
    const at = directory + 2 + i * 12;
    const type = file.readUInt16LE(at + 2);
    const count = file.readUInt32LE(at + 4);
    const size = type === 3 ? 2 : type === 4 ? 4 : type === 12 ? 8 : 0;
    if (size === 0) continue;
    const from = size * count <= 4 ? at + 8 : file.readUInt32LE(at + 8);
    tags.set(
      file.readUInt16LE(at),
      Array.from({ length: count }, (_, k) =>
        size === 2
          ? file.readUInt16LE(from + 2 * k)
          : size === 4
            ? file.readUInt32LE(from + 4 * k)
            : file.readDoubleLE(from + 8 * k),
      ),
    );
  }
  const tag = (id: number): number[] => {
    const value = tags.get(id);
    if (!value) throw new Error(`The TIFF has no tag ${id}.`);
    return value;
  };
  if (tag(258)[0] !== 16 || tag(259)[0] !== 8 || tag(317)[0] !== 2) {
    throw new Error('The TIFF layout is not Int16, DEFLATE, predictor 2.');
  }
  const [cols, rows] = [tag(256)[0]!, tag(257)[0]!];
  const [tileCols, tileRows] = [tag(322)[0]!, tag(323)[0]!];
  const across = Math.ceil(cols / tileCols);
  const data = new Float32Array(cols * rows);
  tag(324).forEach((offset, tile) => {
    const raw = inflateSync(file.subarray(offset, offset + tag(325)[tile]!));
    const left = (tile % across) * tileCols;
    const top = Math.floor(tile / across) * tileRows;
    for (let row = 0; row < tileRows; row++) {
      let value = 0;
      for (let col = 0; col < tileCols; col++) {
        value = (value + raw.readUInt16LE(2 * (row * tileCols + col))) & 0xffff;
        if (left + col < cols && top + row < rows) {
          data[(top + row) * cols + left + col] = value > 0x7fff ? value - 0x10000 : value;
        }
      }
    }
  });
  const [stepX, stepY] = tag(33550) as [number, number];
  const tie = tag(33922);
  return {
    cols,
    rows,
    x0: tie[3]! + stepX / 2,
    y0: tie[4]! - stepY / 2,
    stepX,
    stepY,
    data,
  };
}

/** Reads the polygons of a shapefile whose attribute has the given value. */
export function readShapefile(
  shp: Buffer,
  dbf: Buffer,
  attribute: string,
  value: string,
): Polygon[] {
  const count = dbf.readUInt32LE(4);
  const headerSize = dbf.readUInt16LE(8);
  const recordSize = dbf.readUInt16LE(10);
  let offset = 1;
  let field: { offset: number; size: number } | undefined;
  for (let at = 32; dbf[at] !== 13; at += 32) {
    const name = dbf.toString('latin1', at, at + 11).split('\0')[0];
    const size = dbf[at + 16]!;
    if (name === attribute) field = { offset, size };
    offset += size;
  }
  if (!field) throw new Error(`The table has no column ${attribute}.`);
  const polygons: Polygon[] = [];
  let at = 100;
  for (let record = 0; record < count; record++) {
    const body = at + 8;
    at = body + shp.readInt32BE(at + 4) * 2;
    const cell = headerSize + record * recordSize + field.offset;
    if (dbf.toString('latin1', cell, cell + field.size).trim() !== value) continue;
    const parts = shp.readInt32LE(body + 36);
    const points = shp.readInt32LE(body + 40);
    const first = body + 44 + 4 * parts;
    const rings: Ring[] = [];
    for (let part = 0; part < parts; part++) {
      const from = shp.readInt32LE(body + 44 + 4 * part);
      const to = part + 1 < parts ? shp.readInt32LE(body + 48 + 4 * part) : points;
      const ring: [number, number][] = [];
      for (let i = from; i < to; i++) {
        ring.push([shp.readDoubleLE(first + 16 * i), shp.readDoubleLE(first + 16 * i + 8)]);
      }
      rings.push(ring);
    }
    polygons.push(rings);
  }
  return polygons;
}

/** Reads an Esri ASCII grid of the whole world. NODATA becomes 0. */
export function readAsciiGrid(text: string): Grid {
  const header = new Map<string, number>();
  let at = 0;
  while (/[a-z]/i.test(text[at] ?? '')) {
    const end = text.indexOf('\n', at);
    const [key, value] = text.slice(at, end).trim().split(/\s+/);
    header.set(key!.toLowerCase(), Number(value));
    at = end + 1;
  }
  const cols = header.get('ncols')!;
  const rows = header.get('nrows')!;
  const noData = header.get('nodata_value');
  if (header.get('xllcorner') !== -180 || header.get('yllcorner') !== -90) {
    throw new Error('The ASCII grid does not cover the world.');
  }
  const values = text.slice(at).trim().split(/\s+/);
  if (values.length !== cols * rows) throw new Error('The ASCII grid has a wrong size.');
  const data = Float32Array.from(values, (value) => (Number(value) === noData ? 0 : Number(value)));
  const step = 360 / cols;
  return { cols, rows, x0: -180 + step / 2, y0: 90 - step / 2, stepX: step, stepY: step, data };
}

interface GeoJson {
  features: {
    properties: Record<string, unknown>;
    geometry: { type: string; coordinates: unknown } | null;
  }[];
}

export interface VectorFeature {
  readonly properties: Record<string, unknown>;
  readonly polygons: Polygon[];
  readonly lines: Ring[];
}

export function readGeoJson(file: Buffer): VectorFeature[] {
  const json = JSON.parse(file.toString('utf8')) as GeoJson;
  return json.features.map(({ properties, geometry }) => {
    const polygons: Polygon[] = [];
    const lines: Ring[] = [];
    if (geometry?.type === 'Polygon') polygons.push(geometry.coordinates as Polygon);
    if (geometry?.type === 'MultiPolygon') polygons.push(...(geometry.coordinates as Polygon[]));
    if (geometry?.type === 'LineString') lines.push(geometry.coordinates as Ring);
    if (geometry?.type === 'MultiLineString') lines.push(...(geometry.coordinates as Ring[]));
    return { properties, polygons, lines };
  });
}
