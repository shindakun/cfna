import { expect, test } from 'vitest';
import type { Direction } from './hex';
import { HexFlag, Terrain } from './map';
import {
  BEATS_PER_DAY,
  NO_STEP,
  beatMinutes,
  canStandIn,
  costTable,
  dayMinutes,
  lowestStepCost,
  measureStep,
  neighbourTable,
} from './marchTable';
import { testRandom } from './testRandom';
import {
  ELEVATION,
  ESCARPMENT,
  FLAGS,
  RAIL,
  ROAD,
  TERRAIN,
  TRACK,
  WATERCOURSE,
  makeMap,
  makeRandomMap,
  setSide,
} from './testWorld';
import { MarchMode, Mobility } from './types';

const grid = { cols: 9, rows: 7 };
const { Foot, Motorised, ArmouredCar, Tracked } = Mobility;
const CLASSES = Object.values(Mobility);
const MODES = Object.values(MarchMode);
const EAST = 0;

test('the minutes of a day divide into 24 beats', () => {
  for (const mobility of CLASSES) {
    for (const mode of MODES) {
      expect(beatMinutes(mobility, mode) * BEATS_PER_DAY).toBe(dayMinutes(mobility, mode));
    }
  }
});

test('no step costs less than one beat, and the lowest cost is a lower limit', () => {
  const map = makeRandomMap({ cols: 40, rows: 40 }, testRandom(3));
  for (const mobility of CLASSES) {
    for (const mode of MODES) {
      const costs = [...costTable(map, mobility, mode)].filter((cost) => cost !== NO_STEP);
      const lowest = lowestStepCost(mobility, mode);
      expect(costs.length).toBeGreaterThan(1000);
      expect(Math.min(...costs)).toBe(lowest);
      expect(lowest).toBeGreaterThanOrEqual(beatMinutes(mobility, mode));
    }
  }
});

test('the table agrees with measureStep, and all modes permit the same steps', () => {
  const map = makeRandomMap(grid, testRandom(8));
  for (const mobility of CLASSES) {
    for (const mode of MODES) {
      const table = costTable(map, mobility, mode);
      for (let step = 0; step < table.length; step++) {
        const from = Math.floor(step / 6);
        if (map.terrain[from] === Terrain.Sea) continue;
        const column = mode !== MarchMode.Tactical;
        const cost = measureStep(map, mobility, column, from, (step % 6) as Direction);
        expect(table[step]).toBe(typeof cost === 'number' ? cost : NO_STEP);
        expect(table[step] === NO_STEP).toBe(
          costTable(map, mobility, MarchMode.Tactical)[step] === NO_STEP,
        );
        if (table[step] !== NO_STEP) {
          expect(canStandIn(map, mobility, neighbourTable(map)[step]!)).toBe(true);
        }
      }
    }
  }
});

test('terrain, roads and climb', () => {
  const map = makeMap(grid, (records) => {
    setSide(grid, records, ROAD, 10, EAST);
    setSide(grid, records, TRACK, 20, EAST);
    records[31]![TERRAIN] = Terrain.Mountains;
    records[41]![ELEVATION] = 4;
    records[51]![FLAGS] = HexFlag.Impassable;
    setSide(grid, records, ROAD, 50, EAST);
  });
  const cost = (mobility: Mobility, column: boolean, from: number) =>
    measureStep(map, mobility, column, from, EAST);
  expect(CLASSES.map((mobility) => cost(mobility, true, 0))).toEqual([250, 47, 37, 47]);
  expect(CLASSES.map((mobility) => cost(mobility, true, 10))).toEqual([150, 25, 25, 31]);
  expect(CLASSES.map((mobility) => cost(mobility, false, 10))).toEqual([250, 47, 37, 47]);
  expect(cost(Motorised, true, 20)).toBe(36);
  expect(CLASSES.map((mobility) => cost(mobility, true, 30))).toEqual([
    480,
    'terrain-forbidden',
    'terrain-forbidden',
    'terrain-forbidden',
  ]);
  // Band 2 to band 4 is a climb of 100 m: 20 minutes. The way down is free.
  expect(cost(Motorised, true, 40)).toBe(67);
  expect(measureStep(map, Motorised, true, 41, 3)).toBe(47);
  expect(cost(Foot, true, 50)).toBe('terrain-forbidden');
  expect(cost(Foot, true, 8)).toBe('path-leaves-map');
});

test('cliffs and rivers', () => {
  const map = makeMap(grid, (records) => {
    for (const hex of [0, 10, 20]) setSide(grid, records, ESCARPMENT, hex, EAST);
    setSide(grid, records, ROAD, 10, EAST);
    setSide(grid, records, RAIL, 20, EAST);
    for (const hex of [30, 40, 50]) setSide(grid, records, WATERCOURSE, hex, EAST);
    setSide(grid, records, TRACK, 40, EAST);
    setSide(grid, records, RAIL, 50, EAST);
  });
  const cost = (mobility: Mobility, from: number) => measureStep(map, mobility, true, from, EAST);
  expect(cost(Foot, 0)).toBe(370);
  expect(cost(Tracked, 0)).toBe('hexside-forbidden');
  expect(cost(Tracked, 10)).toBe(31);
  expect(cost(ArmouredCar, 20)).toBe(37);
  expect(cost(Foot, 30)).toBe('hexside-forbidden');
  expect(cost(Motorised, 40)).toBe(36);
  expect(cost(Motorised, 50)).toBe(47);
});
