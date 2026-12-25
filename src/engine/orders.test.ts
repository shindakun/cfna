import { describe, expect, test } from 'vitest';
import { DecodeError } from './bytes';
import type { Direction } from './hex';
import {
  MAX_PATH_LENGTH,
  NO_ORDERS,
  type Order,
  OrderType,
  compareOrders,
  decodeOrders,
  encodeOrders,
  mergeStanding,
  validateOrders,
} from './orders';
import { createGame } from './scenario';
import { testRandom } from './testRandom';
import { buildTestScenario } from './testScenario';
import { MarchMode, OFF_MAP, Posture } from './types';

const move = (unit: number, path: readonly Direction[]): Order => ({
  type: OrderType.Move,
  unit,
  path,
  mode: MarchMode.March,
});
const posture = (unit: number, value: Posture): Order => ({
  type: OrderType.Posture,
  unit,
  posture: value,
});

describe('codec', () => {
  test('random orders convert both ways, and their sequence does not change the bytes', () => {
    const random = testRandom(6);
    for (let i = 0; i < 300; i++) {
      const orders: Order[] = [];
      for (let unit = random(1, 50); unit < 3000; unit += random(1, 400)) {
        const path = Array.from({ length: random(0, 30) }, () => random(0, 5) as Direction);
        if (random(0, 1)) orders.push(move(unit, path));
        if (random(0, 1)) orders.push(posture(unit, random(1, 6) as Posture));
      }
      const bytes = encodeOrders({ orders });
      const decoded = decodeOrders(bytes);
      expect(decoded.orders).toEqual([...orders].sort(compareOrders));
      expect(encodeOrders(decoded)).toEqual(bytes);
      expect(encodeOrders({ orders: orders.reverse() })).toEqual(bytes);
    }
  });

  test('known bytes', () => {
    expect([...encodeOrders(NO_ORDERS)]).toEqual([2, 0]);
    // Version, 1 group, type 1, 1 order, unit 9, mode 2, 4 steps, 1 + 6*2 + 36*3, 4.
    expect([...encodeOrders({ orders: [move(9, [1, 2, 3, 4])] })]).toEqual([
      2, 1, 1, 1, 9, 2, 4, 121, 4,
    ]);
  });

  test.each<[string, string, number[]]>([
    ['an unknown order type', 'unknown-order-type', [2, 1, 99, 1, 1, 0]],
    ['an unknown version', 'unknown-version', [1, 0]],
    ['short input', 'truncated', [2, 1, 1, 1, 9, 2, 4, 121]],
    ['extra input', 'trailing-bytes', [2, 0, 0]],
    ['an empty group', 'not-canonical', [2, 1, 1, 0]],
    ['a repeated unit', 'not-canonical', [2, 1, 2, 2, 5, 3, 0, 3]],
    ['a repeated type', 'not-canonical', [2, 2, 2, 1, 5, 3, 2, 1, 6, 3]],
    ['a path byte above 215', 'bad-value', [2, 1, 1, 1, 9, 2, 3, 216]],
    ['bits after the path', 'bad-value', [2, 1, 1, 1, 9, 2, 1, 6]],
    ['an unknown posture', 'bad-value', [2, 1, 2, 1, 9, 7]],
    ['an unknown march mode', 'bad-value', [2, 1, 1, 1, 9, 4, 0]],
    ['a battle week with a subject', 'bad-value', [2, 1, 4, 1, 2]],
  ])('%s fails with %s', (_, code, bytes) => {
    const decode = () => decodeOrders(Uint8Array.from(bytes));
    expect(decode).toThrow(DecodeError);
    expect(decode).toThrow(expect.objectContaining({ code }));
  });

  test('illegal orders do not encode', () => {
    expect(() => encodeOrders({ orders: [move(1, [0]), move(1, [])] })).toThrow(RangeError);
    expect(() => encodeOrders({ orders: [move(0, [])] })).toThrow(RangeError);
    const unknown = { type: 77, unit: 1 } as unknown as Order;
    expect(() => encodeOrders({ orders: [unknown] })).toThrow(RangeError);
  });
});

test('validateOrders gives a stable code for each problem', () => {
  const state = createGame(buildTestScenario(), { seatCount: 3 });
  state.units.get(4)!.hex = OFF_MAP;
  const orders = [
    move(3, [0, 0, 5]),
    move(3, [0]),
    move(999, []),
    move(103, [3]),
    move(4, [0]),
    move(4, []),
    move(5, [9 as Direction]),
    move(6, new Array<Direction>(MAX_PATH_LENGTH + 1).fill(0)),
    move(1, [3, 3]),
    posture(1, 9 as Posture),
    { type: 77, unit: 1 } as unknown as Order,
    posture(3, Posture.Screen),
  ];
  expect(validateOrders(state, 0, { orders })).toEqual([
    { code: 'duplicate-order', index: 1, unit: 3, formation: 0 },
    { code: 'unknown-unit', index: 2, unit: 999, formation: 0 },
    { code: 'not-owner', index: 3, unit: 103, formation: 0 },
    { code: 'unit-off-map', index: 4, unit: 4, formation: 0 },
    { code: 'duplicate-order', index: 5, unit: 4, formation: 0 },
    { code: 'bad-direction', index: 6, unit: 5, formation: 0 },
    { code: 'path-too-long', index: 7, unit: 6, formation: 0 },
    { code: 'path-leaves-map', index: 8, unit: 1, formation: 0 },
    { code: 'bad-posture', index: 9, unit: 1, formation: 0 },
    { code: 'unknown-order-type', index: 10, unit: 1, formation: 0 },
  ]);
  expect(validateOrders(state, 3, NO_ORDERS)).toEqual([
    { code: 'unknown-seat', index: -1, unit: 0, formation: 0 },
  ]);
});

test('a seat cannot order a unit of another seat on the same side', () => {
  const state = createGame(buildTestScenario(), { seatCount: 3 });
  const orders = { orders: [move(106, [3])] };
  expect(validateOrders(state, 1, orders)).toEqual([
    { code: 'not-owner', index: 0, unit: 106, formation: 0 },
  ]);
  expect(validateOrders(state, 2, orders)).toEqual([]);
});

test('mergeStanding replaces, cancels and sorts', () => {
  const standing = [move(2, [1]), move(5, [2])];
  const changes = [move(5, []), move(1, [0]), move(2, [3]), posture(7, Posture.Hold)];
  expect(mergeStanding(standing, changes)).toEqual([move(1, [0]), move(2, [3])]);
});
