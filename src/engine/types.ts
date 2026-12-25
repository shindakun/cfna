/**
 * The game state model. See docs/rules/00-kernel.md section 5.
 *
 * All numbers are integers. Entities have stable numeric ids. Except for seats, id 0 means
 * "none". A later milestone adds its data as a new field of GameState with its own section in
 * serialize.ts. It does not change the records below.
 */
import type { Calendar } from './calendar';
import type { MapRef } from './map';
import type { Order } from './orders';

export const Side = { Axis: 1, Allies: 2 } as const;
export type Side = (typeof Side)[keyof typeof Side];
export const SIDES: readonly Side[] = [Side.Axis, Side.Allies];

export const Nation = {
  Italy: 1,
  Germany: 2,
  Commonwealth: 3,
  UnitedStates: 4,
  France: 5,
} as const;
export type Nation = (typeof Nation)[keyof typeof Nation];

export const Echelon = {
  Army: 1,
  Corps: 2,
  Division: 3,
  Brigade: 4,
  Regiment: 5,
  Battalion: 6,
  Company: 7,
  Battery: 8,
} as const;
export type Echelon = (typeof Echelon)[keyof typeof Echelon];

export const UnitKind = {
  Headquarters: 1,
  Infantry: 2,
  Armour: 3,
  Reconnaissance: 4,
  Artillery: 5,
  AntiTank: 6,
  AntiAircraft: 7,
  Engineer: 8,
  Supply: 9,
} as const;
export type UnitKind = (typeof UnitKind)[keyof typeof UnitKind];

/** Conduct between order points. Design section 8.3. */
export const Posture = {
  Assault: 1,
  Probe: 2,
  Hold: 3,
  HoldAtAllCosts: 4,
  Screen: 5,
  FallBackIfPressed: 6,
} as const;
export type Posture = (typeof Posture)[keyof typeof Posture];

/** Staff functions that a command can hold. Design section 8.4. */
export const CommandFunction = { Supply: 1, Air: 2, Sea: 3 } as const;
export type CommandFunction = (typeof CommandFunction)[keyof typeof CommandFunction];

/** True when a value is in one of the id tables above. */
export function isMember<T extends number>(
  table: Readonly<Record<string, T>>,
  value: number,
): value is T {
  for (const key in table) if (table[key] === value) return true;
  return false;
}

/** 0 to 9. Seat order is id order. */
export type SeatId = number;
export type CommandId = number;
export type FormationId = number;
export type UnitId = number;

export const MIN_SEATS = 2;
export const MAX_SEATS = 10;

/** Position of a unit that is not on the map. */
export const OFF_MAP = -1;
/** Control value of a hex that no side controls. Other values are Side ids. */
export const NO_SIDE = 0;

export interface Seat {
  id: SeatId;
  side: Side;
  /** True for the one commander-in-chief of the side. */
  commanderInChief: boolean;
}

export interface Command {
  id: CommandId;
  name: string;
  side: Side;
  /** The seat that holds the command. */
  seat: SeatId;
  /** Ascending ids. */
  functions: CommandFunction[];
}

export interface Formation {
  id: FormationId;
  name: string;
  side: Side;
  nation: Nation;
  echelon: Echelon;
  /** The parent formation, or 0. */
  parent: FormationId;
  /** The headquarters unit, or 0. */
  headquarters: UnitId;
  owner: SeatId;
}

/** The identity and position of a ground unit. Strength, loads and condition are not here. */
export interface Unit {
  id: UnitId;
  name: string;
  side: Side;
  nation: Nation;
  kind: UnitKind;
  echelon: Echelon;
  /** The formation the unit belongs to. */
  formation: FormationId;
  /** The formation the unit serves with by order, or 0. */
  attachedTo: FormationId;
  /** The only seat that can give orders to the unit. */
  owner: SeatId;
  /** Hex index, or OFF_MAP. */
  hex: number;
  posture: Posture;
}

export interface GameState {
  rulesVersion: number;
  scenarioId: string;
  map: MapRef;
  /** The next free ids. An id never comes back after its entity is gone. */
  nextFormationId: FormationId;
  nextUnitId: UnitId;
  calendar: Calendar;
  seats: Map<SeatId, Seat>;
  commands: Map<CommandId, Command>;
  formations: Map<FormationId, Formation>;
  units: Map<UnitId, Unit>;
  /** One entry for each hex: NO_SIDE or a Side id. */
  control: Uint8Array;
  /** Orders that stay in force, in canonical order. Design section 8.3. */
  standing: Order[];
}
