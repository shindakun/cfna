import { describe, expect, test } from 'vitest';
import {
  type Axial,
  DIRECTIONS,
  axialToOffset,
  directionTo,
  distance,
  hexIndex,
  inBounds,
  indexToAxial,
  indexToOffset,
  isDirection,
  line,
  neighbour,
  neighbourIndex,
  neighbours,
  offsetToAxial,
  oppositeDirection,
  range,
  ring,
} from './hex';
import { testRandom } from './testRandom';

const CASES = 2000;

function randomHexes(seed: number): () => Axial {
  const random = testRandom(seed);
  return () => ({ q: random(-60, 60), r: random(-60, 60) });
}

describe('coordinates', () => {
  test('offset and axial convert both ways', () => {
    for (let row = -20; row <= 20; row++) {
      for (let col = -20; col <= 20; col++) {
        expect(axialToOffset(offsetToAxial({ col, row }))).toEqual({ col, row });
      }
    }
  });

  test('the directions are 0 east, then counter-clockwise, with row 0 in the north', () => {
    const around = (col: number, row: number) =>
      neighbours(offsetToAxial({ col, row }))
        .map(axialToOffset)
        .map((o) => [o.col, o.row]);
    // Even row: the upper and lower neighbours have columns col - 1 and col.
    expect(around(5, 4)).toEqual([
      [6, 4],
      [5, 3],
      [4, 3],
      [4, 4],
      [4, 5],
      [5, 5],
    ]);
    // An odd row is half a hex to the east.
    expect(around(5, 5)).toEqual([
      [6, 5],
      [6, 4],
      [5, 4],
      [4, 5],
      [5, 6],
      [6, 6],
    ]);
  });

  test('a step and the opposite step return to the start', () => {
    const next = randomHexes(1);
    for (let i = 0; i < CASES; i++) {
      const hex = next();
      for (const direction of DIRECTIONS) {
        const other = neighbour(hex, direction);
        expect(neighbour(other, oppositeDirection(direction))).toEqual(hex);
        expect(directionTo(hex, other)).toBe(direction);
        expect(distance(hex, other)).toBe(1);
      }
      expect(directionTo(hex, hex)).toBeNull();
    }
  });

  test('isDirection accepts only 0 to 5', () => {
    expect([-1, 0, 5, 6, 1.5, NaN].map(isDirection)).toEqual([
      false,
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});

test('distance is a metric', () => {
  const next = randomHexes(2);
  for (let i = 0; i < CASES; i++) {
    const [a, b, c] = [next(), next(), next()];
    expect(distance(a, a)).toBe(0);
    expect(distance(a, b)).toBe(distance(b, a));
    expect(distance(a, c)).toBeLessThanOrEqual(distance(a, b) + distance(b, c));
  }
});

describe('line', () => {
  test('it is connected, has the shortest length, and reverses exactly', () => {
    const next = randomHexes(3);
    for (let i = 0; i < CASES; i++) {
      const [a, b] = [next(), next()];
      const hexes = line(a, b);
      expect(hexes).toHaveLength(distance(a, b) + 1);
      expect(hexes[0]).toEqual(a);
      expect(hexes.at(-1)).toEqual(b);
      for (let k = 1; k < hexes.length; k++) expect(distance(hexes[k - 1]!, hexes[k]!)).toBe(1);
      expect(line(b, a)).toEqual(hexes.reverse());
    }
  });

  test('it is right for each target near the origin, where ties occur', () => {
    const origin = { q: 0, r: 0 };
    for (const target of range(origin, 14)) {
      const hexes = line(origin, target);
      expect(hexes).toHaveLength(distance(origin, target) + 1);
      for (let k = 1; k < hexes.length; k++) expect(distance(hexes[k - 1]!, hexes[k]!)).toBe(1);
    }
  });
});

describe('ring and range', () => {
  test('a ring holds the hexes at its radius, and rings make a range', () => {
    const center = { q: -3, r: 8 };
    const key = (hex: Axial) => `${hex.q},${hex.r}`;
    for (let radius = 0; radius <= 9; radius++) {
      const hexes = ring(center, radius);
      expect(hexes).toHaveLength(radius === 0 ? 1 : 6 * radius);
      expect(hexes.every((hex) => distance(center, hex) === radius)).toBe(true);
      for (let k = 1; k < hexes.length; k++) expect(distance(hexes[k - 1]!, hexes[k]!)).toBe(1);

      const area = range(center, radius);
      expect(area).toHaveLength(1 + 3 * radius * (radius + 1));
      const rings = Array.from({ length: radius + 1 }, (_, i) => ring(center, i)).flat();
      expect(new Set(area.map(key))).toEqual(new Set(rings.map(key)));
      expect(area).toEqual([...area].sort((a, b) => a.r - b.r || a.q - b.q));
    }
  });

  test('a ring starts at the east corner', () => {
    expect(ring({ q: 0, r: 0 }, 2)[0]).toEqual({ q: 2, r: 0 });
    expect(ring({ q: 0, r: 0 }, 1)).toEqual(neighbours({ q: 0, r: 0 }));
  });

  test('a bad radius throws', () => {
    expect(() => ring({ q: 0, r: 0 }, -1)).toThrow(RangeError);
    expect(() => range({ q: 0, r: 0 }, 1.5)).toThrow(RangeError);
  });
});

describe('grid', () => {
  const grid = { cols: 227, rows: 128 };

  test('each index is row * cols + col and converts both ways', () => {
    let expected = 0;
    for (let row = 0; row < grid.rows; row++) {
      for (let col = 0; col < grid.cols; col++) {
        const index = hexIndex(grid, { col, row });
        if (index !== expected++) throw new Error(`Bad index at ${col}, ${row}.`);
        const back = indexToOffset(grid, index);
        if (back.col !== col || back.row !== row) throw new Error(`Bad offset at ${index}.`);
      }
    }
    expect(expected).toBe(29056);
  });

  test('neighbourIndex agrees with the axial neighbour and gives -1 off the grid', () => {
    const small = { cols: 5, rows: 4 };
    for (let index = 0; index < 20; index++) {
      for (const direction of DIRECTIONS) {
        const offset = axialToOffset(neighbour(indexToAxial(small, index), direction));
        const expected = inBounds(small, offset) ? hexIndex(small, offset) : -1;
        expect(neighbourIndex(small, index, direction)).toBe(expected);
      }
    }
    expect(neighbourIndex(small, 0, 3)).toBe(-1);
  });

  test('positions off the grid throw', () => {
    for (const offset of [
      { col: -1, row: 0 },
      { col: 227, row: 0 },
      { col: 0, row: 128 },
      { col: 0.5, row: 0 },
    ]) {
      expect(() => hexIndex(grid, offset)).toThrow(RangeError);
    }
    expect(() => indexToOffset(grid, 29056)).toThrow(RangeError);
    expect(() => indexToOffset(grid, -1)).toThrow(RangeError);
  });
});
