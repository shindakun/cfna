import { expect, test } from 'vitest';
import { NO_ORDERS, OrderType, type Orders, findStanding } from './orders';
import { resolveWindow } from './resolve';
import { createGame } from './scenario';
import { hashState } from './serialize';
import { buildTestScenario } from './testScenario';
import { type GameState, MarchMode, Posture, type SeatId } from './types';

const seed = new Uint8Array(32).fill(7);
const newGame = (battleWeek = false) =>
  createGame(buildTestScenario(), { seatCount: 3, battleWeek });
const run = (state: GameState, ...orders: [SeatId, Orders][]) =>
  resolveWindow(state, new Map(orders), seed);

test('an empty window advances the calendar and hashes each day', () => {
  const state = newGame();
  const { state: after, dayHashes, events } = run(state, [0, NO_ORDERS]);
  expect(after.calendar).toMatchObject({ dayIndex: 7, windowIndex: 1 });
  expect(dayHashes).toHaveLength(7);
  expect(new Set(dayHashes.map(String)).size).toBe(7);
  expect(dayHashes.at(-1)).toEqual(hashState(after));
  expect(events.at(0)).toEqual({ type: 'window-started', day: 0, window: 0 });
  expect(events.at(-1)).toEqual({ type: 'window-ended', day: 6, window: 0 });
  // Each day has 2 events. The units take the hexes around them on the first day.
  expect(events.filter((event) => event.type !== 'control-changed')).toHaveLength(16);
});

test('it does not change its arguments and gives the same result again', () => {
  const state = newGame();
  const before = hashState(state);
  const orders: Orders = {
    orders: [{ type: OrderType.Posture, unit: 3, posture: Posture.Assault }],
  };
  const first = run(state, [0, orders]);
  expect(hashState(state)).toEqual(before);
  expect(run(state, [0, orders])).toEqual(first);
});

test('orders stay in force until the seat changes them', () => {
  // Foot units need 250 minutes for each hex and march 360 in a day: 10 hexes in a week.
  const path = [0, 0, 5, 5, 4, 4, 5, 5, 3, 3, 3, 3] as const;
  const first = run(newGame(), [
    0,
    {
      orders: [
        { type: OrderType.Move, unit: 3, path },
        { type: OrderType.Posture, unit: 3, posture: Posture.Probe },
      ],
    },
  ]);
  expect(first.events.slice(1, 3)).toEqual([
    { type: 'move-ordered', day: 0, unit: 3, path, mode: MarchMode.Tactical },
    { type: 'posture-changed', day: 0, unit: 3, from: Posture.Hold, to: Posture.Probe },
  ]);
  // No seat sends orders. Each seat keeps its standing orders.
  const second = run(first.state);
  expect(findStanding(second.state, OrderType.Move, 3)).toBeUndefined();
  expect(second.state.units.get(3)!.posture).toBe(Posture.Probe);
  expect(findStanding(first.state, OrderType.Move, 3)).toMatchObject({ path: [3, 3] });

  const third = run(first.state, [0, { orders: [{ type: OrderType.Move, unit: 3, path: [] }] }]);
  expect(third.state.standing).toEqual([]);
});

test('an illegal order has no effect and gives an event', () => {
  const orders: Orders = {
    orders: [
      { type: OrderType.Posture, unit: 106, posture: Posture.Assault },
      { type: OrderType.Posture, unit: 103, posture: Posture.Assault },
    ],
  };
  const { state, events } = run(newGame(), [1, orders]);
  expect(state.units.get(106)!.posture).toBe(Posture.Hold);
  expect(state.units.get(103)!.posture).toBe(Posture.Assault);
  expect(events[1]).toEqual({
    type: 'order-rejected',
    day: 0,
    seat: 1,
    orderType: OrderType.Posture,
    unit: 106,
    formation: 0,
    code: 'not-owner',
  });
});

test('the insertion order of the seats does not change the result', () => {
  const a: [SeatId, Orders] = [
    0,
    { orders: [{ type: OrderType.Posture, unit: 1, posture: Posture.Screen }] },
  ];
  const b: [SeatId, Orders] = [2, { orders: [{ type: OrderType.Move, unit: 106, path: [3] }] }];
  expect(run(newGame(), a, b)).toEqual(run(newGame(), b, a));
});

test('a battle week has windows of 2, 2 and 3 days', () => {
  let state = newGame(true);
  const lengths: number[] = [];
  for (let i = 0; i < 4; i++) {
    const resolution = run(state);
    lengths.push(resolution.dayHashes.length);
    state = resolution.state;
  }
  expect(lengths).toEqual([2, 2, 3, 7]);
});

test('bad calls throw', () => {
  expect(() => run(newGame(), [5, NO_ORDERS])).toThrow(/no seat 5/);
  expect(() => resolveWindow(newGame(), new Map(), new Uint8Array(8))).toThrow(/32 bytes/);
  expect(() => run({ ...newGame(), rulesVersion: 99 })).toThrow(/rules version 99/);
  const over = newGame();
  over.calendar.dayIndex = over.calendar.endDay;
  expect(() => run(over)).toThrow(/over/);
});
