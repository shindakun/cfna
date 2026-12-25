import { expect, test } from 'vitest';
import { type Order, OrderType, validateOrders } from './orders';
import { resolveWindow } from './resolve';
import { createGame } from './scenario';
import { buildTestScenario } from './testScenario';
import { Echelon, Mobility, UnitKind } from './types';
import { applyTransfers, conditionOf, stackPoints } from './units';

const newGame = (seatCount: number) => createGame(buildTestScenario(), { seatCount });
const seed = new Uint8Array(32);
const transfer = (formation: number, seat: number): Order => ({
  type: OrderType.Transfer,
  formation,
  seat,
});
const battleWeek: Order = { type: OrderType.BattleWeek };
const codes = (seatCount: number, seat: number, ...orders: Order[]) =>
  validateOrders(newGame(seatCount), seat, { orders }).map((issue) => issue.code);

test('stacking points and default condition', () => {
  const points = (kind: UnitKind, echelon: Echelon) => stackPoints({ kind, echelon });
  expect(points(UnitKind.Infantry, Echelon.Battalion)).toBe(3);
  expect(points(UnitKind.Infantry, Echelon.Company)).toBe(1);
  expect(points(UnitKind.Headquarters, Echelon.Battalion)).toBe(1);
  expect(points(UnitKind.Armour, Echelon.Regiment)).toBe(9);
  const state = newGame(2);
  state.conditions.clear();
  expect(conditionOf(state, state.units.get(6)!)).toEqual({
    mobility: Mobility.Tracked,
    strength: 100,
    cohesion: 100,
    fatigue: 0,
  });
});

test('a transfer takes effect after the window', () => {
  const state = newGame(3);
  // Seat 1 is the Allied chief and holds the army, the north and the supply. Seat 2 has the south.
  const orders = new Map([[1, { orders: [transfer(102, 2)] }]]);
  const { state: after, events, dayHashes } = resolveWindow(state, orders, seed);
  const owners = (at: typeof state) => [101, 102, 103, 104].map((id) => at.units.get(id)!.owner);
  expect(owners(state)).toEqual([1, 1, 1, 1]);
  expect(owners(after)).toEqual([1, 2, 2, 2]);
  expect(after.formations.get(102)!.owner).toBe(2);
  expect(dayHashes).toHaveLength(7);
  expect(events.filter((event) => event.type === 'formation-transferred')).toEqual([
    {
      type: 'formation-transferred',
      day: 6,
      formation: 102,
      from: 1,
      to: 2,
      units: [102, 103, 104],
    },
  ]);
});

test('a part of another seat stays, and a part can go to its own target', () => {
  // In the 10-seat game seat 5 holds the army, 6 the north, 7 the south, 8 the supply unit.
  const state = newGame(10);
  applyTransfers(state, [{ formation: 101, seat: 9 }]);
  const owner = (id: number) => state.units.get(id)!.owner;
  expect([101, 102, 105, 108].map(owner)).toEqual([9, 6, 7, 8]);

  for (const reversed of [false, true]) {
    const small = newGame(3);
    // Seat 2 already holds formation 103, which is below formation 101.
    const transfers = [
      { formation: 101, seat: 2 },
      { formation: 102, seat: 0 },
      { formation: 103, seat: 1 },
    ];
    applyTransfers(small, reversed ? transfers.reverse() : transfers);
    expect([101, 102, 105, 108].map((id) => small.units.get(id)!.owner)).toEqual([2, 0, 1, 2]);
  }
});

test('an attached unit goes with the formation it serves', () => {
  const state = newGame(3);
  state.units.get(104)!.attachedTo = 101;
  applyTransfers(state, [{ formation: 102, seat: 2 }]);
  expect(state.units.get(104)!.owner).toBe(1);
});

test('the checks of a transfer', () => {
  expect(codes(3, 1, transfer(103, 1))).toEqual([]);
  expect(codes(3, 2, transfer(103, 1))).toEqual(['not-commander-in-chief']);
  expect(codes(3, 1, transfer(3, 2))).toEqual(['unknown-formation']);
  expect(codes(3, 1, transfer(103, 0))).toEqual(['bad-target-seat']);
  expect(codes(3, 1, transfer(103, 9))).toEqual(['bad-target-seat']);
  expect(codes(3, 1, transfer(103, 2))).toEqual(['already-owner']);
  expect(codes(3, 1, transfer(102, 2), transfer(102, 2))).toEqual(['duplicate-order']);
});

test('a battle week starts in the next week', () => {
  const orders = new Map([[1, { orders: [battleWeek] }]]);
  const { state, events } = resolveWindow(newGame(2), orders, seed);
  expect(events[1]).toEqual({ type: 'battle-week-declared', day: 0, seat: 1 });
  expect(state.calendar).toMatchObject({ battleWeek: true, nextBattleWeek: false, dayIndex: 7 });
  expect(resolveWindow(state, new Map(), seed).dayHashes).toHaveLength(2);
  // The first window of a battle week is not the last window of the week.
  const early = { orders: [battleWeek] };
  expect(validateOrders(state, 0, early)[0]!.code).toBe('not-last-window');
});

test('the checks of a battle week', () => {
  expect(codes(3, 2, battleWeek)).toEqual(['not-commander-in-chief']);
  const state = newGame(2);
  state.calendar.dayIndex = 21;
  expect(validateOrders(state, 0, { orders: [battleWeek] })[0]!.code).toBe('no-next-week');
});
