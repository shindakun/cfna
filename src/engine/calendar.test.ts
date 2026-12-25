import { expect, test } from 'vitest';
import { type Calendar, advanceDay, dateOf, dayIndexOf, turnIndex, windowLength } from './calendar';

function calendar(changes: Partial<Calendar> = {}): Calendar {
  return {
    startDay: 10,
    endDay: 200,
    dayIndex: 10,
    windowIndex: 0,
    battleWeek: false,
    nextBattleWeek: false,
    ...changes,
  };
}

test('known dates', () => {
  expect(dateOf(0)).toEqual({ year: 1940, month: 9, day: 9 });
  expect(dateOf(22)).toEqual({ year: 1940, month: 10, day: 1 });
  expect(dateOf(114)).toEqual({ year: 1941, month: 1, day: 1 });
  // The campaign ends on 13 May 1943, about 140 turns after its start.
  expect(dayIndexOf({ year: 1943, month: 5, day: 13 })).toBe(976);
  // 1944 is a leap year.
  const leap = dayIndexOf({ year: 1944, month: 2, day: 29 });
  expect(dateOf(leap + 1)).toEqual({ year: 1944, month: 3, day: 1 });
});

test('each day index converts both ways and dates ascend', () => {
  let previous = 0;
  for (let day = 0; day < 2000; day++) {
    const date = dateOf(day);
    expect(dayIndexOf(date)).toBe(day);
    const code = date.year * 10_000 + date.month * 100 + date.day;
    expect(code).toBeGreaterThan(previous);
    previous = code;
  }
});

test('bad dates throw', () => {
  expect(() => dateOf(-1)).toThrow(RangeError);
  for (const [year, month, day] of [
    [1940, 9, 8],
    [1939, 12, 1],
    [1941, 2, 29],
    [1941, 13, 1],
    [1941, 1, 0],
  ] as const) {
    expect(() => dayIndexOf({ year, month, day })).toThrow(RangeError);
  }
});

function windows(start: Calendar, count: number): number[] {
  return Array.from({ length: count }, () => {
    const days = windowLength(start);
    for (let i = 0; i < days; i++) advanceDay(start);
    return days;
  });
}

test('a normal week has one window and a battle week has three', () => {
  expect(windows(calendar(), 3)).toEqual([7, 7, 7]);
  const battle = calendar({ battleWeek: true });
  expect(windows(battle, 4)).toEqual([2, 2, 3, 7]);
  expect(turnIndex(battle)).toBe(2);
  expect(windows(calendar({ nextBattleWeek: true }), 5)).toEqual([7, 2, 2, 3, 7]);
});

test('the last window stops at the end of the scenario', () => {
  expect(windows(calendar({ endDay: 20 }), 3)).toEqual([7, 3, 0]);
  expect(windows(calendar({ endDay: 13, battleWeek: true }), 3)).toEqual([2, 1, 0]);
});
