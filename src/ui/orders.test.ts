import { describe, expect, it } from 'vitest';
import { OrderType, decodeOrders, encodeOrders, marchModes, postures } from '../engine/index';
import type { MoveOrder, Order } from '../engine/index';
import { MarchMode, Posture } from '../engine/types';
import {
  BATTLE_WEEK,
  MOVE,
  POSTURE,
  TRANSFER,
  cancelMove,
  dropOrder,
  idleUnits,
  orderLines,
  pathHexes,
  plannedMove,
  plannedPosture,
  putMove,
  putPosture,
} from './orders';
import { MARCH_NAMES, POSTURE_NAMES } from './text';

const standing: Order[] = [{ type: MOVE, unit: 1, path: [0, 0], mode: MarchMode.March }];
const unit = (id: number, hex = 5) => ({ id, hex, posture: Posture.Hold });

describe('the draft orders', () => {
  it('use the order ids and the names of the engine', () => {
    expect([MOVE, POSTURE, TRANSFER, BATTLE_WEEK]).toEqual([
      OrderType.Move,
      OrderType.Posture,
      OrderType.Transfer,
      OrderType.BattleWeek,
    ]);
    for (const { id, name } of marchModes) expect(MARCH_NAMES[id]).toBe(name);
    for (const { id, name } of postures) expect(POSTURE_NAMES[id]).toBe(name);
  });

  it('replace the order of the same unit and type', () => {
    let draft = putMove([], standing, 2, MarchMode.Tactical, [1]);
    draft = putMove(draft, standing, 2, MarchMode.March, [2, 2]);
    draft = putPosture(draft, unit(2), Posture.Screen);
    expect(draft).toHaveLength(2);
    expect(plannedMove(draft, standing, 2)?.path).toEqual([2, 2]);
    expect(plannedPosture(draft, unit(2))).toBe(Posture.Screen);
    expect(plannedPosture(draft, unit(3))).toBe(Posture.Hold);
  });

  it('hold no order that changes nothing', () => {
    let draft = putMove([], standing, 1, MarchMode.March, [3]);
    draft = putMove(draft, standing, 1, MarchMode.March, [0, 0]);
    expect(draft).toEqual([]);
    draft = putPosture(putPosture([], unit(1), Posture.Assault), unit(1), Posture.Hold);
    expect(draft).toEqual([]);
  });

  it('cancel a standing move with an empty path, and delete a new move', () => {
    const cancelled = cancelMove([], standing, 1);
    expect(cancelled).toEqual([{ type: MOVE, unit: 1, path: [] }]);
    expect(plannedMove(cancelled, standing, 1)).toBeNull();
    expect(cancelMove(putMove([], standing, 2, MarchMode.March, [1]), standing, 2)).toEqual([]);
    // The player takes the cancel order back.
    expect(plannedMove(dropOrder(cancelled, '1.1'), standing, 1)?.path).toEqual([0, 0]);
  });

  it('give one line for each order with its state', () => {
    let draft = putMove([], standing, 2, MarchMode.March, [1]);
    draft = cancelMove(draft, standing, 1);
    const states = orderLines(draft, standing, new Set([1, 2])).map((line) => [
      line.key,
      line.state,
      (line.order as MoveOrder).path.length,
    ]);
    expect(states).toEqual([
      ['1.2', 'new', 1],
      ['1.1', 'cancelled', 2],
    ]);
    expect(orderLines([], standing, new Set([1]))[0]!.state).toBe('standing');
    // Another seat of the side owns unit 1. Its orders do not show.
    expect(orderLines([], standing, new Set([2]))).toEqual([]);
  });

  it('count the units with no orders', () => {
    const units = [unit(1), unit(2), unit(3), unit(4, -1)];
    const draft = putPosture([], unit(3), Posture.Probe);
    expect(idleUnits(units, draft, standing).map((item) => item.id)).toEqual([2]);
    expect(idleUnits(units, cancelMove([], standing, 1), standing).map((u) => u.id)).toEqual([
      1, 2, 3,
    ]);
  });

  it('go through the codec of the engine', () => {
    const draft: Order[] = [
      ...putMove([], [], 7, MarchMode.Forced, [0, 1, 2, 3]),
      { type: TRANSFER, formation: 3, seat: 1 },
      { type: BATTLE_WEEK },
    ];
    expect(decodeOrders(encodeOrders({ orders: draft })).orders).toEqual(draft);
  });

  it('give the hexes of a path up to the edge of the map', () => {
    const grid = { cols: 4, rows: 2 };
    expect(pathHexes(grid, 0, [0, 0])).toEqual([0, 1, 2]);
    expect(pathHexes(grid, 2, [0, 0, 0])).toEqual([2, 3]);
  });
});
