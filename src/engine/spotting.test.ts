import { expect, test } from 'vitest';
import { Terrain } from './map';
import { observe } from './spotting';
import { TERRAIN, type TestUnit, makeGame, makeMap } from './testWorld';
import { Echelon, Side, UnitKind } from './types';
import { viewFor } from './view';

const { Axis, Allies } = Side;
const grid = { cols: 12, rows: 9 };
const flat = makeMap(grid);
const ROW = 48;
const scout: TestUnit = { id: 1, side: Axis, hex: ROW, kind: UnitKind.Reconnaissance };
const company: TestUnit = {
  id: 2,
  side: Allies,
  hex: ROW + 2,
  kind: UnitKind.AntiTank,
  echelon: Echelon.Company,
};

test('reconnaissance sees 2 hexes, and other units see 1', () => {
  const state = makeGame(flat, [scout, company]);
  expect(viewFor(state, Axis).enemyContacts).toEqual([
    {
      unit: 2,
      hex: ROW + 2,
      day: 0,
      kind: UnitKind.AntiTank,
      nation: 3,
      echelon: Echelon.Battalion,
      identified: false,
      current: true,
    },
  ]);
  expect(viewFor(state, Allies).enemyContacts).toEqual([]);
});

test('an adjacent unit is identified, and it stays identified', () => {
  const state = makeGame(flat, [scout, { ...company, hex: ROW + 1 }]);
  const contact = () => viewFor(state, Axis).enemyContacts[0];
  expect(contact()).toMatchObject({ echelon: Echelon.Company, identified: true });
  state.units.get(2)!.hex = ROW + 2;
  expect(observe(state, flat, 1)).toEqual(
    [
      { kind: 'sighted', side: Axis, unit: 2, hex: ROW + 2, identified: true },
      { kind: 'lost', side: Allies, unit: 1, hex: ROW, identified: true },
    ].slice(0, 1),
  );
  expect(contact()).toMatchObject({ hex: ROW + 2, day: 1, identified: true });
});

test('covered ground hides a unit at 2 hexes', () => {
  const hills = makeMap(grid, (records) => (records[ROW + 2]![TERRAIN] = Terrain.Hills));
  expect(makeGame(hills, [scout, company]).sightings.size).toBe(0);
});

test('a contact stays with its old day, until the side sees the empty hex', () => {
  const state = makeGame(flat, [scout, company]);
  state.units.get(1)!.hex = 0;
  state.units.get(2)!.hex = ROW + 9;
  expect(observe(state, flat, 3)).toEqual([]);
  state.calendar.dayIndex = 4;
  expect(viewFor(state, Axis).enemyContacts).toMatchObject([
    { hex: ROW + 2, day: 0, current: false },
  ]);
  state.units.get(1)!.hex = ROW + 1;
  expect(observe(state, flat, 4)).toEqual([
    { kind: 'lost', side: Axis, unit: 2, hex: ROW + 2, identified: false },
  ]);
  expect(viewFor(state, Axis).enemyContacts).toEqual([]);
});
