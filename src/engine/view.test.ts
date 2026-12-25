import { expect, test } from 'vitest';
import { OrderType, orderUnit } from './orders';
import { createGame } from './scenario';
import { buildTestScenario } from './testScenario';
import { resolveWindow } from './resolve';
import { MarchMode, SIDES, Side, UnitKind } from './types';
import { viewFor, visibleEvents } from './view';
import { makeGame, makeMap } from './testWorld';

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
    expect(view.standing.map(orderUnit)).toEqual([side === Side.Axis ? 3 : 103]);
    expect(view.seats).toHaveLength(10);
    expect(view.enemyContacts).toEqual([]);
    expect([...view.conditions.keys()]).toEqual(view.units.map((unit) => unit.id));
  }
});

test('a side sees its own moves, and enemy moves only as sightings', () => {
  const map = makeMap({ cols: 12, rows: 9 });
  const state = makeGame(map, [
    { id: 1, side: Side.Axis, hex: 48, kind: UnitKind.Armour },
    { id: 2, side: Side.Allies, hex: 57 },
  ]);
  const path = [0, 0, 0, 0, 0, 0, 0, 0] as const;
  const orders = [{ type: OrderType.Move, unit: 1, path, mode: MarchMode.March }];
  const { events } = resolveWindow(state, new Map([[0, { orders }]]), new Uint8Array(32));
  const types = (side: Side) =>
    new Set(
      visibleEvents(events, state, side)
        .map((event) => event.type)
        .filter((type) => !/^(window|day)-/.test(type)),
    );
  expect([...types(Side.Axis)].sort()).toEqual([
    'contact',
    'control-changed',
    'move-completed',
    'move-ordered',
    'unit-moved',
    'unit-sighted',
  ]);
  expect([...types(Side.Allies)].sort()).toEqual(['control-changed', 'unit-sighted']);
});
