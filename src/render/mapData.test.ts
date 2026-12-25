import { describe, expect, it } from 'vitest';
import { Terrain, decodeMap, hexIndex } from '../engine/index';
import { buildFields, seaDistance } from './fields';
import { hexToWorld } from './geometry';
import { buildMapLines, cornerGraph, lowSide } from './mapLines';
import { NATIONS, UNKNOWN_NATION, contrast } from './palette';
import { buildPaths } from './paths';
import { readAreas, readPlaces } from './places';

// The browser code has no Node types, so the import has a type here.
const moduleName: string = 'node:fs';
const { readFileSync } = (await import(moduleName)) as {
  readFileSync: (path: string) => Uint8Array;
};
const map = decodeMap(new Uint8Array(readFileSync('public/map/theatre.bin')));
const json = JSON.parse(
  new TextDecoder().decode(readFileSync('public/map/theatre.json')),
) as unknown;

describe('the real map in the view', () => {
  it('draws the centre of each land hex as land and of each sea hex as sea', () => {
    const { bounds, width, height, data } = buildFields(map);
    let wrong = 0;
    map.terrain.forEach((terrain, index) => {
      const { x, y } = hexToWorld({ col: index % map.cols, row: Math.floor(index / map.cols) });
      const i = Math.floor(((x - bounds.minX) / (bounds.maxX - bounds.minX)) * width);
      const j = Math.floor(((bounds.maxY - y) / (bounds.maxY - bounds.minY)) * height);
      const isLand = data[(j * width + i) * 4]! > 127;
      if (isLand !== (terrain !== Terrain.Sea)) wrong += 1;
    });
    expect(wrong).toBe(0);
  });

  it('measures the distance from land', () => {
    const distance = seaDistance(map, 9);
    expect(distance[hexIndex(map, { col: 141, row: 76 })]).toBe(0);
    expect(distance[hexIndex(map, { col: 97, row: 43 })]).toBe(9);
  });

  it('visits each hexside one time', () => {
    for (const layer of ['escarpment', 'watercourse'] as const) {
      const bits = map[layer].reduce(
        (sum, b) => sum + [0, 1, 2, 3, 4, 5].filter((d) => (b >> d) & 1).length,
        0,
      );
      const edges = new Set([...cornerGraph(map, layer).values()].flatMap((c) => c.edges));
      expect(edges.size).toBe(bits / 2);
    }
  });

  it('puts the low side of an escarpment at the lower band', () => {
    let checked = 0;
    map.escarpment.forEach((bits, index) => {
      if (!(bits & 1)) return;
      const step = map.elevation[index]! - map.elevation[index + 1]!;
      if (step === 0) return;
      expect(lowSide(map, index, 0)).toBe(Math.sign(step));
      checked += 1;
    });
    expect(checked).toBeGreaterThan(100);
  });

  it('separates the canal from the Nile', () => {
    const places = readPlaces(json);
    const ends = ['port-said', 'suez'].map((id) =>
      hexToWorld(places.find((p) => p.id === id)!.hex),
    );
    const styles = (points: typeof ends) => {
      const param = buildMapLines(map, points).build().getAttribute('aParam');
      const counts = [0, 0];
      for (let i = 0; i < param.count; i++) {
        const style = param.getW(i);
        if (style < 2) counts[style]! += 1;
      }
      return counts;
    };
    const [river, canal] = styles(ends);
    expect(canal).toBeGreaterThan(0);
    expect(river).toBeGreaterThan(canal!);
    expect(styles([])[1]).toBe(0);
  });

  it('reads all places, and ranks two names of one hex', () => {
    const places = readPlaces(json);
    expect(places).toHaveLength(107);
    expect(places.find((p) => p.id === 'tobruk')).toMatchObject({
      symbol: 'fortress',
      extras: ['port'],
      stack: 0,
    });
    const malta = places.filter((p) => p.hex.col === 51 && p.hex.row === 27);
    expect(malta.map((p) => p.stack)).toEqual(malta.map((_, i) => i));
    expect(readAreas(json).some((a) => a.name === 'Great Sand Sea')).toBe(true);
  });

  it('accepts json without places', () => {
    expect(readPlaces(null)).toEqual([]);
    expect(readAreas({ names: 'x' })).toEqual([]);
  });
});

describe('counters and paths', () => {
  it('has text on each counter colour with a contrast of 4.5 or more', () => {
    for (const { body, ink } of [...Object.values(NATIONS), UNKNOWN_NATION]) {
      expect(contrast(body, ink)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('draws nothing for a path with one hex', () => {
    const at = (col: number) => ({ col, row: 3 });
    expect(buildPaths([{ id: 1, style: 'move', hexes: [at(1)] }]).empty).toBe(true);
    expect(buildPaths([{ id: 1, style: 'move', hexes: [at(1), at(2)] }]).empty).toBe(false);
  });
});
