import { expect, test } from 'vitest';
import { DIRECTIONS } from './hex';
import {
  HexFlag,
  Terrain,
  decodeMap,
  elevationAt,
  findMap,
  hasFlag,
  hasHexside,
  mapRef,
  registerMap,
  terrainAt,
} from './map';
import { type HexRecord, TEST_GRID, buildMapFile, buildTestMap } from './testScenario';

const SEA: HexRecord = [0, 0, 0, 0, 0, 0, 0, 0];

test('it decodes a file written by hand', () => {
  const file = Uint8Array.of(
    ...[0x43, 0x46, 0x4e, 0x41, 1, 0, 2, 0, 1, 0],
    ...[13, 15, 1, 2, 4, 8, 16, 32],
    ...[0, 0, 0, 0, 0, 0, 0, 3],
  );
  const map = decodeMap(file);
  expect([map.cols, map.rows]).toEqual([2, 1]);
  expect(terrainAt(map, 0)).toBe(Terrain.Wadi);
  expect(elevationAt(map, 0)).toBe(15);
  const layers = ['escarpment', 'watercourse', 'road', 'track', 'rail'] as const;
  layers.forEach((layer, bit) => {
    expect(DIRECTIONS.filter((d) => hasHexside(map, layer, 0, d))).toEqual([bit]);
  });
  expect(hasFlag(map, 0, HexFlag.Impassable)).toBe(true);
  expect(hasFlag(map, 0, HexFlag.Port)).toBe(false);
  expect(hasFlag(map, 1, HexFlag.Port) && hasFlag(map, 1, HexFlag.Airfield)).toBe(true);
  expect(() => terrainAt(map, 2)).toThrow(RangeError);
});

test('the test map has its size', () => {
  const map = buildTestMap();
  expect(map.terrain).toHaveLength(TEST_GRID.cols * TEST_GRID.rows);
  expect(map.id).toHaveLength(32);
});

test('bad files fail with a clear code', () => {
  const good = buildMapFile({ cols: 2, rows: 2 }, () => SEA);
  const change = (at: number, value: number): Uint8Array => {
    const bytes = good.slice();
    bytes[at] = value;
    return bytes;
  };
  const code = (value: string) => expect.objectContaining({ code: value }) as Error;
  expect(() => decodeMap(change(0, 0))).toThrow(code('bad-magic'));
  expect(() => decodeMap(change(4, 2))).toThrow(code('unknown-version'));
  expect(() => decodeMap(change(6, 0))).toThrow(code('bad-value'));
  expect(() => decodeMap(change(10, 14))).toThrow(code('bad-value'));
  expect(() => decodeMap(change(11, 16))).toThrow(code('bad-value'));
  expect(() => decodeMap(change(14, 64))).toThrow(code('bad-value'));
  expect(() => decodeMap(good.slice(0, -1))).toThrow(code('truncated'));
  expect(() => decodeMap(Uint8Array.of(...good, 0))).toThrow(code('trailing-bytes'));
});

test('findMap gives only the map with the same hash', () => {
  const map = decodeMap(buildMapFile({ cols: 3, rows: 1 }, () => SEA));
  expect(() => findMap(map)).toThrow(/not loaded/);
  registerMap(map);
  expect(findMap(mapRef(map))).toBe(map);
});
