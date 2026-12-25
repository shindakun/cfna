import { expect, test } from 'vitest';
import { Echelon, Nation, Posture, UnitKind, isMember } from './types';

test('isMember accepts only the ids of a table', () => {
  expect([0, 1, 6, 7, 1.5, NaN].map((value) => isMember(Posture, value))).toEqual([
    false,
    true,
    true,
    false,
    false,
    false,
  ]);
});

test('each id table has unique ids', () => {
  for (const table of [Nation, Echelon, UnitKind, Posture]) {
    const ids = Object.values(table);
    expect(new Set(ids).size).toBe(ids.length);
  }
});
