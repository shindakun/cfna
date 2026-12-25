import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  decodeMap,
  hasFlag,
  hasHexside,
  hexIndex,
  HexFlag,
  neighbourIndex,
  oppositeDirection,
  Terrain,
  terrainAt,
  type Direction,
} from '../../src/engine/index';

// Integration test. The engine decoder reads the map file that the map tool wrote.

interface Place {
  readonly id: string;
  readonly kinds: readonly string[];
  readonly col: number;
  readonly row: number;
}

const root = new URL('../../public/map/', import.meta.url);
const bytes = new Uint8Array(readFileSync(fileURLToPath(new URL('theatre.bin', root))));
const json = JSON.parse(readFileSync(fileURLToPath(new URL('theatre.json', root)), 'utf8')) as {
  cols: number;
  rows: number;
  features: Place[];
};
const map = decodeMap(bytes);
const DIRECTIONS: readonly Direction[] = [0, 1, 2, 3, 4, 5];

describe('engine decoder with the real theatre map', () => {
  it('reads the same grid size as theatre.json', () => {
    expect(map.cols).toBe(json.cols);
    expect(map.rows).toBe(json.rows);
    expect(bytes.length).toBe(10 + map.cols * map.rows * 8);
  });

  it('finds each port on a land hex with the port flag', () => {
    const ports = json.features.filter((place) => place.kinds.includes('port'));
    expect(ports.length).toBeGreaterThan(5);
    for (const port of ports) {
      const index = hexIndex(map, { col: port.col, row: port.row });
      expect(terrainAt(map, index), port.id).not.toBe(Terrain.Sea);
      expect(hasFlag(map, index, HexFlag.Port), port.id).toBe(true);
    }
  });

  it('finds a road out of Tobruk, with the same bit in the next hex', () => {
    const tobruk = json.features.find((place) => place.id === 'tobruk');
    expect(tobruk).toBeDefined();
    if (tobruk === undefined) return;
    const index = hexIndex(map, { col: tobruk.col, row: tobruk.row });
    const roads = DIRECTIONS.filter((direction) => hasHexside(map, 'road', index, direction));
    expect(roads.length).toBeGreaterThan(0);
    for (const direction of roads) {
      const next = neighbourIndex(map, index, direction);
      expect(hasHexside(map, 'road', next, oppositeDirection(direction))).toBe(true);
    }
  });
});
