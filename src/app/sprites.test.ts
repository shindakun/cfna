import { describe, expect, it } from 'vitest';
import { Echelon, Nation, Side, UnitKind, createGame, viewFor } from '../engine/index';
import { TEST_SCENARIO, allScenarios } from './rulesPort';
import { buildSprites, shortLabel } from './sprites';

const state = createGame(
  allScenarios().find((item) => item.id === TEST_SCENARIO)!,
  { seatCount: 3 },
);

describe('the counters', () => {
  it('marks the units of the own seat and of the same side', () => {
    const sprites = buildSprites(viewFor(state, Side.Allies), state.map, 1);
    expect(sprites).toHaveLength(8);
    const relations = new Map(sprites.map((sprite) => [sprite.id, sprite.relation]));
    // Seat 1 holds the north division. Seat 2 holds the south division.
    expect(relations.get(103)).toBe('own-seat');
    expect(relations.get(106)).toBe('same-side');
    expect([...relations.values()]).not.toContain('enemy');
  });

  it('gives the hex, the kind and the nation of a unit', () => {
    const sprites = buildSprites(viewFor(state, Side.Axis), state.map, 0);
    expect(sprites.find((sprite) => sprite.id === 6)).toEqual({
      id: 6,
      hex: { col: 7, row: 7 },
      kind: 'armour',
      echelon: 'battalion',
      nation: 'it',
      relation: 'own-seat',
      label: 'ASA',
      strength: 100,
      formation: 3,
      formationLabel: 'ASD',
    });
  });

  it('leaves out a unit that is not on the map', () => {
    const view = viewFor(state, Side.Axis);
    const units = view.units.map((unit) => (unit.id === 6 ? { ...unit, hex: -1 } : unit));
    expect(buildSprites({ ...view, units }, state.map, 0)).toHaveLength(7);
  });

  it('shows a known enemy unit with no more data than the contact has', () => {
    const view = {
      ...viewFor(state, Side.Axis),
      enemyContacts: [
        {
          unit: 103,
          hex: 25,
          day: 2,
          kind: UnitKind.Armour,
          nation: Nation.Commonwealth,
          echelon: Echelon.Battalion,
          identified: false,
          current: true,
        },
      ],
    };
    const enemy = buildSprites(view, state.map, 0).filter((sprite) => sprite.relation === 'enemy');
    expect(enemy).toMatchObject([
      { id: 103, hex: { col: 5, row: 1 }, kind: 'armour', nation: 'uk', label: '?', formation: 0 },
    ]);
  });

  it('makes a short label', () => {
    expect(shortLabel('2 RTR')).toBe('2 RTR');
    expect(shortLabel('1st Axis Infantry Battalion (test)')).toBe('1st AIB');
    expect(shortLabel('62 Infantry Regiment')).toBe('62 IR');
    expect(shortLabel('Axis Army Headquarters')).toBe('AAH');
  });
});
