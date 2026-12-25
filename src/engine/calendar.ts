/** Game calendar. See docs/rules/00-kernel.md section 5.2. */
import { assertInt, divInt } from './fixed';

export const DAYS_PER_TURN = 7;
/** Lengths of the three windows of a battle week. Design section 8.2. */
export const BATTLE_WEEK_WINDOWS: readonly number[] = [2, 2, 3];

export interface CalendarDate {
  readonly year: number;
  /** 1 to 12. */
  readonly month: number;
  /** 1 to 31. */
  readonly day: number;
}

export interface Calendar {
  /** Day index of the first day of the scenario. */
  startDay: number;
  /** Day index of the first day after the scenario. */
  endDay: number;
  /** The next day to resolve. */
  dayIndex: number;
  /** Count of windows resolved. It is also the index k of the next window. */
  windowIndex: number;
  /** True when the current turn is a battle week. */
  battleWeek: boolean;
  /** True when the next turn is a battle week. */
  nextBattleWeek: boolean;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** The Gregorian date of a day index. Day 0 is 1940-09-09. */
export function dateOf(dayIndex: number): CalendarDate {
  if (assertInt(dayIndex, 'dayIndex') < 0) {
    throw new RangeError(`Day ${dayIndex} is before 1940-09-09.`);
  }
  let year = 1940;
  let month = 9;
  let day = 9 + dayIndex;
  for (let length = daysInMonth(year, month); day > length; length = daysInMonth(year, month)) {
    day -= length;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return { year, month, day };
}

/** The day index of a Gregorian date on or after 1940-09-09. */
export function dayIndexOf({ year, month, day }: CalendarDate): number {
  const isDate =
    [year, month, day].every(Number.isSafeInteger) &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month);
  const isInRange = year > 1940 || (year === 1940 && (month > 9 || (month === 9 && day >= 9)));
  if (!isDate || !isInRange) {
    throw new RangeError(`${year}-${month}-${day} is not a date on or after 1940-09-09.`);
  }
  let index = day - 9;
  let y = 1940;
  let m = 9;
  while (y !== year || m !== month) {
    index += daysInMonth(y, m);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return index;
}

/** Index of the current turn. The first turn of the scenario is 0. */
export function turnIndex(calendar: Calendar): number {
  return divInt(calendar.dayIndex - calendar.startDay, DAYS_PER_TURN, 'floor');
}

/** Count of days in the next window. It is 0 when the scenario is over. */
export function windowLength(calendar: Calendar): number {
  const dayOfTurn = (calendar.dayIndex - calendar.startDay) % DAYS_PER_TURN;
  const windows = calendar.battleWeek ? BATTLE_WEEK_WINDOWS : [DAYS_PER_TURN];
  let windowEnd = 0;
  for (const days of windows) {
    windowEnd += days;
    if (dayOfTurn < windowEnd) break;
  }
  return Math.min(windowEnd - dayOfTurn, calendar.endDay - calendar.dayIndex);
}

/** Moves the calendar one day on. A new turn takes the battle week declared for it. */
export function advanceDay(calendar: Calendar): void {
  calendar.dayIndex += 1;
  if ((calendar.dayIndex - calendar.startDay) % DAYS_PER_TURN === 0) {
    calendar.battleWeek = calendar.nextBattleWeek;
    calendar.nextBattleWeek = false;
  }
}
