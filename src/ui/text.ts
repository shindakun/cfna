// The page takes the id tables only. The rules engine loads in the worker.
import { Echelon, Nation, Posture, UnitKind } from '../engine/types';
import type { Order } from '../engine/index';
import type { CalendarDate, GameModel, GameView, MessageLine, SeatPlan, Side } from './model';

/** Text for the screens. Players read seat and window numbers from 1. */

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function dateText({ year, month, day }: CalendarDate): string {
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

export function shortDate({ year, month, day }: CalendarDate): string {
  return `${day} ${MONTHS[month - 1]!.slice(0, 3)} ${year}`;
}

export const SIDE_NAMES: Record<Side, string> = { axis: 'Axis', allies: 'Allies' };

export const KIND_NAMES: Record<UnitKind, string> = {
  [UnitKind.Headquarters]: 'Headquarters',
  [UnitKind.Infantry]: 'Infantry',
  [UnitKind.Armour]: 'Armour',
  [UnitKind.Reconnaissance]: 'Reconnaissance',
  [UnitKind.Artillery]: 'Artillery',
  [UnitKind.AntiTank]: 'Anti-tank',
  [UnitKind.AntiAircraft]: 'Anti-aircraft',
  [UnitKind.Engineer]: 'Engineer',
  [UnitKind.Supply]: 'Supply',
};

export const ECHELON_NAMES: Record<Echelon, string> = {
  [Echelon.Army]: 'Army',
  [Echelon.Corps]: 'Corps',
  [Echelon.Division]: 'Division',
  [Echelon.Brigade]: 'Brigade',
  [Echelon.Regiment]: 'Regiment',
  [Echelon.Battalion]: 'Battalion',
  [Echelon.Company]: 'Company',
  [Echelon.Battery]: 'Battery',
};

export const NATION_NAMES: Record<Nation, string> = {
  [Nation.Italy]: 'Italy',
  [Nation.Germany]: 'Germany',
  [Nation.Commonwealth]: 'Commonwealth',
  [Nation.UnitedStates]: 'United States',
  [Nation.France]: 'France',
};

export const POSTURE_NAMES: Record<Posture, string> = {
  [Posture.Assault]: 'Assault',
  [Posture.Probe]: 'Probe',
  [Posture.Hold]: 'Hold',
  [Posture.HoldAtAllCosts]: 'Hold at all costs',
  [Posture.Screen]: 'Screen',
  [Posture.FallBackIfPressed]: 'Fall back if pressed',
};

/** The order of docs/rules/00-kernel.md section 1.2. */
export const TERRAIN_NAMES = [
  'Sea',
  'Coast',
  'Flat desert',
  'Stony desert',
  'Sand sea',
  'Salt marsh',
  'Rough',
  'Hills',
  'Mountains',
  'Escarpment edge',
  'Cultivated',
  'Urban',
  'Delta',
  'Wadi',
] as const;

export const FLAG_NAMES = [
  'port',
  'airfield',
  'water source',
  'town',
  'fortress',
  'impassable',
] as const;

/** Height of each elevation band. See docs/rules/01-map.md section 3.2. */
export const BAND_NAMES = [
  'below 0 m',
  '0 to 49 m',
  '50 to 99 m',
  '100 to 149 m',
  '150 to 199 m',
  '200 to 249 m',
  '250 to 299 m',
  '300 to 399 m',
  '400 to 499 m',
  '500 to 599 m',
  '600 to 799 m',
  '800 to 999 m',
  '1000 to 1249 m',
  '1250 to 1499 m',
  '1500 to 1999 m',
  '2000 m and more',
] as const;

export function count(number: number, one: string, many = `${one}s`): string {
  return `${number} ${number === 1 ? one : many}`;
}

/** "seat 2", "seats 1 and 3", "seats 1, 2 and 3". */
export function seatList(seats: readonly number[]): string {
  const names = seats.map((seat) => String(seat + 1));
  if (names.length <= 1) return `seat ${names[0] ?? ''}`;
  return `seats ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

export function hexText(hex: { readonly col: number; readonly row: number }): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${two(hex.col)}.${two(hex.row)}`;
}

export function windowText(model: GameModel): string {
  return `Window ${model.status.window + 1}`;
}

export function weekText(view: GameView): string {
  if (view.over) return `The scenario is over`;
  return `Week ${view.week} of ${view.weeks}, ${count(view.windowDays, 'day')}`;
}

export function phaseText(model: GameModel): string {
  if (model.status.phase === 'lobby') return 'Lobby';
  if (model.view?.over) return 'Scenario over';
  return model.status.phase === 'commit' ? 'Seal orders' : 'Open orders';
}

export function commandsText(plan: SeatPlan): string {
  return plan.commands.join(', ');
}

export function standingText(order: Order): string {
  return 'path' in order
    ? `Move ${count(order.path.length, 'hex', 'hexes')}`
    : `Posture: ${POSTURE_NAMES[order.posture]}`;
}

/** First 16 digits in groups of four. Players read them to each other. */
export function hashText(hex: string): string {
  return hex.slice(0, 16).replace(/(.{4})(?=.)/g, '$1 ');
}

export function messageText(line: MessageLine): string {
  const from = line.sender > 9 ? 'Host' : `Seat ${line.sender + 1}`;
  const names: Record<MessageLine['kind'], string> = {
    INVITE: 'invite',
    JOIN: 'seat request',
    ROSTER: 'roster',
    COMMIT: 'sealed orders',
    REVEAL: 'opened orders',
    PROXY: 'proxy',
    CONSENT: 'consent',
    RESEAT: 'new player',
    BUNDLE: 'bundle',
  };
  return `${from}: ${names[line.kind]}`;
}
