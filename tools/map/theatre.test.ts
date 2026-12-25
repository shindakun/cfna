import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { assemble } from './pipeline';
import { BAND_EDGES, classify, elevationBand } from './classify';
import { applyFeatures, type FeatureFile, type MapName, type PlacedFeature } from './features';
import {
  decodeTheatre,
  encodeTheatre,
  FLAG,
  HEADER_BYTES,
  readField,
  RECORD_BYTES,
  terrainId,
  TERRAINS,
} from './format';
import {
  COLS,
  hexAt,
  hexIndex,
  inGrid,
  lonLatToHex,
  neighbour,
  opposite,
  ROWS,
  type Hex,
} from './grid';

const ROOT = join(import.meta.dirname, '..', '..');
const bin = readFileSync(join(ROOT, 'public', 'map', 'theatre.bin'));
const text = readFileSync(join(ROOT, 'public', 'map', 'theatre.json'), 'utf8');
const json = JSON.parse(text) as {
  version: number;
  cols: number;
  rows: number;
  hexKm: number;
  features: PlacedFeature[];
  names: MapName[];
};
const source = JSON.parse(
  readFileSync(join(ROOT, 'data', 'map', 'features.json'), 'utf8'),
) as FeatureFile;
const map = decodeTheatre(bin);
const terrain = (hex: Hex): string => TERRAINS[readField(map, hexIndex(hex), 'terrain')]!;
const at = (lon: number, lat: number): string => terrain(lonLatToHex({ lon, lat }));
const placed = (id: string): PlacedFeature => json.features.find((f) => f.id === id)!;

describe('theatre.bin', () => {
  it('has the header and the size of design section 6.4', () => {
    expect(bin.toString('latin1', 0, 4)).toBe('CFNA');
    expect([bin.readUInt16LE(4), bin.readUInt16LE(6), bin.readUInt16LE(8)]).toEqual([1, 227, 129]);
    expect(bin.length).toBe(10 + COLS * ROWS * 8);
    expect(HEADER_BYTES).toBe(10);
    expect(RECORD_BYTES).toBe(8);
  });

  it('survives a decode and encode round trip', () => {
    expect(Buffer.from(encodeTheatre(map)).equals(bin)).toBe(true);
  });

  it('holds only legal values', () => {
    for (let index = 0; index < COLS * ROWS; index++) {
      expect(readField(map, index, 'terrain')).toBeLessThan(TERRAINS.length);
      expect(readField(map, index, 'elevation')).toBeLessThan(16);
      for (const field of ['escarpment', 'river', 'road', 'track', 'rail', 'flags'] as const) {
        expect(readField(map, index, field)).toBeLessThan(64);
      }
    }
  });

  it('has the same hexside bits on both sides, and none in the sea', () => {
    for (let index = 0; index < COLS * ROWS; index++) {
      for (const field of ['escarpment', 'river', 'road', 'track', 'rail'] as const) {
        const value = readField(map, index, field);
        if (value !== 0) expect(terrain(hexAt(index))).not.toBe('sea');
        for (let side = 0; side < 6; side++) {
          if ((value & (1 << side)) === 0) continue;
          const other = neighbour(hexAt(index), side);
          expect(inGrid(other)).toBe(true);
          expect(readField(map, hexIndex(other), field) & (1 << opposite(side))).not.toBe(0);
        }
      }
    }
  });
});

describe('geography', () => {
  it.each([
    ['tobruk', 141, 76],
    ['alexandria', 197, 87],
    ['tripoli', 39, 65],
    ['benghazi', 104, 75],
    ['valletta', 51, 27],
  ])('puts %s in hex %i,%i on land', (id, col, row) => {
    expect(placed(id)).toMatchObject({ col, row });
    expect(terrain({ col, row })).not.toBe('sea');
  });

  it.each([
    ['Gulf of Sirte', 18.5, 31.8],
    ['between Crete and Cyrenaica', 23, 34],
    ['between Malta and Tripoli', 14, 34.3],
    ['Gulf of Gabes', 11, 34.2],
    ['Gulf of Suez', 32.6, 29.6],
  ])('has sea in the %s', (_, lon, lat) => {
    expect(at(lon, lat)).toBe('sea');
  });

  it('has the main landforms', () => {
    expect(at(31.0, 31.0)).toBe('delta');
    expect(at(24.0, 28.5)).toBe('sand sea');
    const qattara = hexIndex(lonLatToHex({ lon: 27.3, lat: 29.9 }));
    expect(readField(map, qattara, 'elevation')).toBe(0);
    const jebel = hexIndex(lonLatToHex({ lon: 21.7, lat: 32.6 }));
    expect(readField(map, jebel, 'elevation')).toBeGreaterThanOrEqual(8);
  });

  it('has a river bit on the Nile at Cairo', () => {
    const hex = lonLatToHex({ lon: 31.23, lat: 30.04 });
    const near = [hex, ...[0, 1, 2, 3, 4, 5].map((side) => neighbour(hex, side))];
    expect(near.some((h) => readField(map, hexIndex(h), 'river') !== 0)).toBe(true);
  });
});

describe('features', () => {
  it('has each place on land with its flags', () => {
    expect(json.features).toHaveLength(source.places.length);
    for (const feature of json.features) {
      expect(terrain(feature)).not.toBe('sea');
      const flags = readField(map, hexIndex(feature), 'flags');
      for (const kind of feature.kinds) {
        if (kind !== 'named') expect(flags & FLAG[kind]).not.toBe(0);
      }
    }
  });

  it('has each port on the coast or beside the sea', () => {
    for (const port of json.features.filter((f) => f.kinds.includes('port'))) {
      const beside = [0, 1, 2, 3, 4, 5]
        .map((side) => neighbour(port, side))
        .some((hex) => inGrid(hex) && terrain(hex) === 'sea');
      expect(beside || terrain(port) === 'coast', port.id).toBe(true);
    }
  });

  it('names a source for each place and route', () => {
    for (const place of source.places) {
      expect(place.positionSource).toMatch(/^geonames:\d+$/);
      expect(place.evidence.length, place.id).toBeGreaterThan(0);
    }
    for (const entry of [...source.places, ...source.routes]) {
      for (const id of entry.evidence) expect(source.sources).toHaveProperty(id);
    }
  });

  it('joins Tunis to Alexandria by road and Alexandria to Mersa Matruh by rail', () => {
    const joined = (field: 'road' | 'rail', from: string, to: string): boolean => {
      const start = hexIndex(placed(from));
      const seen = new Set([start]);
      for (const index of seen) {
        for (let side = 0; side < 6; side++) {
          if (readField(map, index, field) & (1 << side)) {
            seen.add(hexIndex(neighbour(hexAt(index), side)));
          }
        }
      }
      return seen.has(hexIndex(placed(to)));
    };
    expect(joined('road', 'tunis', 'alexandria')).toBe(true);
    expect(joined('rail', 'alexandria', 'mersa-matruh')).toBe(true);
    expect(joined('rail', 'benghazi', 'barce')).toBe(true);
    expect(joined('rail', 'benghazi', 'tripoli')).toBe(false);
  });

  it('puts features on a blank map the same way two times', () => {
    const run = (): string => {
      const records = new Uint8Array(COLS * ROWS * RECORD_BYTES);
      for (let i = 0; i < records.length; i += RECORD_BYTES) records[i] = terrainId('flat desert');
      const guide = new Uint8Array(COLS * ROWS);
      const landShare = new Float32Array(COLS * ROWS).fill(1);
      const map = { records, landShare, roadGuide: guide, railGuide: guide };
      const lists = applyFeatures(source, map, () => undefined);
      return Buffer.from(records).toString('hex') + JSON.stringify(lists);
    };
    expect(run()).toBe(run());
  });
});

describe('elevation bands', () => {
  it('has 16 bands with documented edges', () => {
    expect(BAND_EDGES).toHaveLength(15);
    expect(elevationBand(-1)).toBe(0);
    expect(elevationBand(0)).toBe(1);
    expect(elevationBand(49.9)).toBe(1);
    expect(elevationBand(2000)).toBe(15);
  });
});

// This test needs the source files. Set CFNA_GEO_TEST=1 after a build.
describe.runIf(process.env['CFNA_GEO_TEST'] === '1')('full rebuild', () => {
  it('gives the committed files again', { timeout: 300_000 }, () => {
    const output = assemble(classify(), () => undefined);
    expect(Buffer.from(output.bin).equals(bin)).toBe(true);
    expect(output.json).toBe(text);
  });
});
