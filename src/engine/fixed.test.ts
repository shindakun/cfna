import { describe, expect, test } from 'vitest';
import {
  FIXED_ONE,
  type Rounding,
  addExact,
  clamp,
  divInt,
  mulDiv,
  mulExact,
  mulFixed,
  percentOf,
  toFixedPoint,
} from './fixed';
import { testRandom } from './testRandom';

const MODES: readonly Rounding[] = ['floor', 'ceil', 'trunc', 'halfAway', 'halfEven'];

test.each<[number, number, number[]]>([
  [7, 2, [3, 4, 3, 4, 4]],
  [5, 2, [2, 3, 2, 3, 2]],
  [-5, 2, [-3, -2, -2, -3, -2]],
  [5, -2, [-3, -2, -2, -3, -2]],
  [-7, -2, [3, 4, 3, 4, 4]],
  [7, 3, [2, 3, 2, 2, 2]],
  [-8, 3, [-3, -2, -2, -3, -3]],
  [6, 3, [2, 2, 2, 2, 2]],
  [-1, 3, [-1, 0, 0, 0, 0]],
  [0, -3, [0, 0, 0, 0, 0]],
])('divInt(%i, %i) in modes floor, ceil, trunc, halfAway, halfEven', (a, b, expected) => {
  expect(MODES.map((mode) => divInt(a, b, mode))).toEqual(expected);
});

test('mulDiv agrees with BigInt arithmetic', () => {
  const random = testRandom(4);
  for (let i = 0; i < 5000; i++) {
    const a = random(-90_000_000, 90_000_000);
    const b = random(-90_000_000, 90_000_000);
    const divisor = random(1, 1_000_000) * (random(0, 1) ? 1 : -1);
    const product = BigInt(a) * BigInt(b);
    expect(BigInt(mulDiv(a, b, divisor, 'trunc'))).toBe(product / BigInt(divisor));
    const floor = mulDiv(a, b, divisor, 'floor');
    const ceil = mulDiv(a, b, divisor, 'ceil');
    expect(ceil - floor).toBe(product % BigInt(divisor) === 0n ? 0 : 1);
    for (const mode of ['halfAway', 'halfEven'] as const) {
      const error = BigInt(mulDiv(a, b, divisor, mode)) * BigInt(divisor) - product;
      const size = error < 0n ? -error : error;
      expect(size * 2n <= BigInt(Math.abs(divisor))).toBe(true);
    }
  }
});

describe('overflow and bad input', () => {
  test('the largest safe product passes and the next one throws', () => {
    expect(mulExact(Number.MAX_SAFE_INTEGER, 1)).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => mulExact(2 ** 27, 2 ** 26)).toThrow(/overflow/);
    expect(() => mulDiv(2 ** 40, 2 ** 40, 2 ** 40, 'floor')).toThrow(/overflow/);
    expect(() => addExact(Number.MAX_SAFE_INTEGER, 1)).toThrow(/overflow/);
  });

  test('a fraction, a NaN and a zero divisor throw', () => {
    expect(() => mulDiv(1.5, 2, 1, 'floor')).toThrow(RangeError);
    expect(() => divInt(NaN, 2, 'floor')).toThrow(RangeError);
    expect(() => divInt(1, 0, 'floor')).toThrow(/zero/);
  });
});

test('fixed-point ratios and percents', () => {
  expect(toFixedPoint(1, 3, 'floor')).toBe(3333);
  expect(mulFixed(200, FIXED_ONE / 4, 'floor')).toBe(50);
  expect(percentOf(250, 90, 'floor')).toBe(225);
  expect(percentOf(5, 50, 'halfEven')).toBe(2);
});

test('clamp', () => {
  expect([-5, 3, 50].map((value) => clamp(value, 0, 10))).toEqual([0, 3, 10]);
  expect(() => clamp(1, 2, 0)).toThrow(RangeError);
});
