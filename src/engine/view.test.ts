import { expect, test } from 'vitest';
import { OrderType } from './orders';
import { createGame } from './scenario';
import { buildTestScenario } from './testScenario';
import { SIDES, Side } from './types';
import { viewFor } from './view';

test('a side sees its own units, formations, commands and orders only', () => {
  const state = createGame(buildTestScenario(), { seatCount: 10 });
  state.standing = [
    { type: OrderType.Move, unit: 3, path: [0] },
    { type: OrderType.Move, unit: 103, path: [3] },
  ];
  for (const side of SIDES) {
    const view = viewFor(state, side);
    expect(view.units).toHaveLength(8);
    for (const record of [...view.units, ...view.formations, ...view.commands]) {
      expect(record.side).toBe(side);
    }
    expect(view.standing.map((order) => order.unit)).toEqual([side === Side.Axis ? 3 : 103]);
    expect(view.seats).toHaveLength(10);
    expect(view.enemyContacts).toEqual([]);
  }
});
