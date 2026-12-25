import { describe, expect, test } from 'vitest';
import { RandomPurpose, chacha20Block, draw, drawInt, drawVariance } from './rng';

const purpose = RandomPurpose.KernelTest;
const seed = Uint8Array.from({ length: 32 }, (_, i) => i);

test('the block function gives the vector of RFC 8439 section 2.3.2', () => {
  const key = new Uint32Array([
    0x03020100, 0x07060504, 0x0b0a0908, 0x0f0e0d0c, 0x13121110, 0x17161514, 0x1b1a1918, 0x1f1e1d1c,
  ]);
  expect([...chacha20Block(key, [1, 0x09000000, 0x4a000000, 0])]).toEqual([
    0xe4e7f110, 0x15593bd1, 0x1fdd0f50, 0xc47120a3, 0xc7f4d1c7, 0x0368c033, 0x9aaa2204, 0x4e6cd4c3,
    0x466482d2, 0x09aa9f07, 0x05d7c214, 0xa2028bd9, 0xd19c12b5, 0xb94e16de, 0xe883d0cb, 0x4e3c50a2,
  ]);
});

describe('keys', () => {
  test('a draw does not depend on other draws', () => {
    const first = draw(seed, 3, purpose, 10, 20);
    draw(seed, 3, purpose, 10, 21);
    drawInt(seed, 9, purpose, [1], 0, 5);
    expect(draw(seed, 3, purpose, 10, 20)).toBe(first);
  });

  test('each part of the key changes the value', () => {
    const other = seed.slice();
    other[31] = 0;
    const values = [
      draw(seed, 1, purpose),
      draw(other, 1, purpose),
      draw(seed, 2, purpose),
      // A list with extra zero ids is a different key.
      draw(seed, 1, purpose, 0),
      draw(seed, 1, purpose, 0, 0),
      draw(seed, 1, purpose, 0, 0, 0, 0, 0),
      draw(seed, 1, purpose, 1, 2),
      draw(seed, 1, purpose, 2, 1),
      draw(seed, 1, 2 as RandomPurpose),
    ];
    expect(new Set(values).size).toBe(values.length);
  });

  test('bad keys throw', () => {
    expect(() => draw(new Uint8Array(31), 0, purpose)).toThrow(RangeError);
    expect(() => draw(seed, -1, purpose)).toThrow(RangeError);
    expect(() => draw(seed, 0, purpose, 1.5)).toThrow(RangeError);
    expect(() => draw(seed, 0, purpose, 2 ** 32)).toThrow(RangeError);
  });
});

describe('drawInt', () => {
  test('it is uniform', () => {
    const counts = new Array<number>(10).fill(0);
    const total = 50_000;
    for (let id = 0; id < total; id++) counts[drawInt(seed, 1, purpose, [id], 0, 9)]! += 1;
    const expected = total / 10;
    const chiSquare = counts.reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
    // 9 degrees of freedom. The seed is fixed, so the value never changes.
    expect(chiSquare).toBeLessThan(27.9);
  });

  test('a size of 3 * 2^30 shows no modulo bias', () => {
    // A plain modulo would put half of the values below 2^30.
    let low = 0;
    for (let id = 0; id < 6000; id++) {
      if (drawInt(seed, 2, purpose, [id], 0, 3 * 2 ** 30 - 1) < 2 ** 30) low += 1;
    }
    expect(low).toBeGreaterThan(1800);
    expect(low).toBeLessThan(2200);
  });

  test('the range includes both ends and can be negative', () => {
    const seen = new Set<number>();
    for (let id = 0; id < 200; id++) seen.add(drawInt(seed, 1, purpose, [id], -2, 1));
    expect([...seen].sort((a, b) => a - b)).toEqual([-2, -1, 0, 1]);
    expect(drawInt(seed, 1, purpose, [], 7, 7)).toBe(7);
    expect(drawInt(seed, 1, purpose, [], 0, 2 ** 32 - 1)).toBe(draw(seed, 1, purpose));
  });

  test('a bad range throws', () => {
    expect(() => drawInt(seed, 1, purpose, [], 2, 1)).toThrow(RangeError);
    expect(() => drawInt(seed, 1, purpose, [], 0, 2 ** 32)).toThrow(RangeError);
    expect(() => drawInt(seed, 1, purpose, [], 0.5, 2)).toThrow(RangeError);
  });
});

test('drawVariance stays in its bounds, reaches them, and has a mean near 100', () => {
  let sum = 0;
  let [low, high] = [200, 0];
  const total = 20_000;
  for (let id = 0; id < total; id++) {
    const value = drawVariance(seed, 1, purpose, [id], 20);
    sum += value;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  expect([low, high]).toEqual([80, 120]);
  expect(Math.abs(sum - 100 * total)).toBeLessThan(total / 5);
  expect(drawVariance(seed, 1, purpose, [], 0)).toBe(100);
  expect(() => drawVariance(seed, 1, purpose, [], 101)).toThrow(RangeError);
});
