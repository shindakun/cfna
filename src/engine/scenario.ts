/** Scenario definition and game creation. See docs/rules/00-kernel.md section 8. */
import { type Offset, hexCount, hexIndex } from './hex';
import { type MapRef, Terrain, findMap, mapRef } from './map';
import { canStandIn } from './marchTable';
import { observe } from './spotting';
import {
  type Command,
  type CommandFunction,
  type CommandId,
  type Echelon,
  type Formation,
  type FormationId,
  type GameState,
  type Mobility,
  MAX_SEATS,
  MIN_SEATS,
  type Nation,
  OFF_MAP,
  Posture,
  type Seat,
  type SeatId,
  SIDES,
  type Side,
  type Unit,
  type UnitCondition,
  type UnitId,
  type UnitKind,
} from './types';
import { STACK_LIMIT, defaultCondition, stackPoints } from './units';
import { RULES_VERSION } from './version';

export interface ScenarioFormation {
  readonly id: FormationId;
  readonly name: string;
  readonly side: Side;
  readonly nation: Nation;
  readonly echelon: Echelon;
  /** 0 when the formation has no parent. */
  readonly parent: FormationId;
  /** 0 when the formation has no headquarters unit. */
  readonly headquarters: UnitId;
}

export interface ScenarioUnit {
  readonly id: UnitId;
  readonly name: string;
  readonly kind: UnitKind;
  readonly echelon: Echelon;
  /** The unit takes its side and its nation from the formation. */
  readonly formation: FormationId;
  /** Null when the unit starts off the map. */
  readonly hex: Offset | null;
  /** The default is Hold. */
  readonly posture?: Posture;
  /** The default is the class of the kind. */
  readonly mobility?: Mobility;
  /** 0 to 100. The defaults are strength 100, cohesion 100 and fatigue 0. */
  readonly strength?: number;
  readonly cohesion?: number;
  readonly fatigue?: number;
}

/** A box of hexes. Each pair holds the first and the last number. */
export interface ControlBox {
  readonly side: Side;
  readonly cols: readonly [number, number];
  readonly rows: readonly [number, number];
}

/** A set of formations, single units and functions that one seat holds. */
export interface ScenarioCommand {
  readonly id: CommandId;
  readonly name: string;
  readonly side: Side;
  /** A formation brings its subordinate formations and units, unless another command names them. */
  readonly formations: readonly FormationId[];
  readonly units: readonly UnitId[];
  readonly functions: readonly CommandFunction[];
}

export interface ScenarioSeat {
  readonly side: Side;
  readonly commanderInChief: boolean;
  readonly commands: readonly CommandId[];
}

export interface Scenario {
  readonly id: string;
  readonly name: string;
  readonly map: MapRef;
  /** Day index of the first day. */
  readonly startDay: number;
  /** Day index of the first day after the scenario. */
  readonly endDay: number;
  readonly formations: readonly ScenarioFormation[];
  readonly units: readonly ScenarioUnit[];
  readonly commands: readonly ScenarioCommand[];
  /** One seat list for each seat count that the scenario supports. The index is the seat id. */
  readonly seatLists: readonly (readonly ScenarioSeat[])[];
  /** Land in these boxes belongs to a side at the start. A later box wins over an earlier one. */
  readonly controlBoxes?: readonly ControlBox[];
  /** Hexes that a side controls at the start. Each unit also controls its own hex. */
  readonly control: readonly { readonly side: Side; readonly hexes: readonly Offset[] }[];
}

export interface GameOptions {
  /** 2 to 10. The scenario must have a seat list of this length. */
  readonly seatCount: number;
  /** True when the first turn is a battle week. The default is false. */
  readonly battleWeek?: boolean;
}

/** The scenario data or the options are wrong. */
export class ScenarioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScenarioError';
  }
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new ScenarioError(message);
}

/** Indexes records by id. Ids are positive and unique. */
function byId<T extends { readonly id: number }>(
  records: readonly T[],
  name: string,
): Map<number, T> {
  const map = new Map<number, T>();
  for (const record of [...records].sort((a, b) => a.id - b.id)) {
    check(Number.isSafeInteger(record.id) && record.id > 0, `Bad ${name} id: ${record.id}.`);
    check(!map.has(record.id), `Two ${name}s have id ${record.id}.`);
    map.set(record.id, record);
  }
  return map;
}

/** Builds the first state. Call registerMap with the map of the scenario first. */
export function createGame(scenario: Scenario, options: GameOptions): GameState {
  const { startDay, endDay } = scenario;
  check(
    Number.isSafeInteger(startDay) && Number.isSafeInteger(endDay) && startDay >= 0,
    'The scenario days must be integers from 0.',
  );
  check(endDay > startDay, 'The scenario must have one day or more.');

  const formationData = byId(scenario.formations, 'formation');
  const unitData = byId(scenario.units, 'unit');
  const commandData = byId(scenario.commands, 'command');
  checkFormations(formationData, unitData);
  const seatList = findSeatList(scenario, options.seatCount);
  const seats = new Map<SeatId, Seat>(
    seatList.map(({ side, commanderInChief }, id) => [id, { id, side, commanderInChief }]),
  );
  const commandSeats = assignCommands(seatList, commandData);

  // The seat of each formation and unit that a command names.
  const formationSeats = new Map<FormationId, SeatId>();
  const unitSeats = new Map<UnitId, SeatId>();
  for (const command of commandData.values()) {
    const seat = commandSeats.get(command.id)!;
    for (const id of command.formations) {
      check(formationData.get(id)?.side === command.side, `${command.name}: bad formation ${id}.`);
      check(!formationSeats.has(id), `Two commands hold formation ${id}.`);
      formationSeats.set(id, seat);
    }
    for (const id of command.units) {
      const formation = formationData.get(unitData.get(id)?.formation ?? 0);
      check(formation?.side === command.side, `${command.name}: bad unit ${id}.`);
      check(!unitSeats.has(id), `Two commands hold unit ${id}.`);
      unitSeats.set(id, seat);
    }
  }
  /** The seat of the nearest formation up the tree that a command names. */
  const formationOwner = (id: FormationId): SeatId => {
    for (let at = id; at !== 0; at = formationData.get(at)!.parent) {
      const seat = formationSeats.get(at);
      if (seat !== undefined) return seat;
    }
    throw new ScenarioError(`No command holds formation ${id}.`);
  };

  const formations = new Map<FormationId, Formation>();
  for (const [id, data] of formationData) {
    const { name, side, nation, echelon, parent, headquarters } = data;
    const owner = formationOwner(id);
    formations.set(id, { id, name, side, nation, echelon, parent, headquarters, owner });
  }

  const map = findMap(scenario.map);
  const control = new Uint8Array(hexCount(map));
  for (const { side, cols, rows } of scenario.controlBoxes ?? []) {
    for (let row = rows[0]; row <= rows[1]; row++) {
      for (let col = cols[0]; col <= cols[1]; col++) {
        const hex = hexIndex(map, { col, row });
        if (map.terrain[hex] !== Terrain.Sea) control[hex] = side;
      }
    }
  }
  for (const area of scenario.control) {
    for (const hex of area.hexes) control[hexIndex(scenario.map, hex)] = area.side;
  }
  const units = new Map<UnitId, Unit>();
  const conditions = new Map<UnitId, UnitCondition>();
  const stacks = new Map<number, number>();
  const holders = new Map<number, Side>();
  for (const [id, data] of unitData) {
    const formation = formations.get(data.formation)!;
    const hex = data.hex === null ? OFF_MAP : hexIndex(scenario.map, data.hex);
    const condition = startCondition(data);
    conditions.set(id, condition);
    if (hex !== OFF_MAP) {
      check(canStandIn(map, condition.mobility, hex), `Unit ${id} cannot be in hex ${hex}.`);
      const stack = (stacks.get(hex) ?? 0) + stackPoints(data);
      check(stack <= STACK_LIMIT, `Hex ${hex} holds more than ${STACK_LIMIT} stacking points.`);
      stacks.set(hex, stack);
      check((holders.get(hex) ?? formation.side) === formation.side, `Two sides hold hex ${hex}.`);
      holders.set(hex, formation.side);
      control[hex] = formation.side;
    }
    units.set(id, {
      id,
      name: data.name,
      side: formation.side,
      nation: formation.nation,
      kind: data.kind,
      echelon: data.echelon,
      formation: data.formation,
      attachedTo: 0,
      owner: unitSeats.get(id) ?? formation.owner,
      hex,
      posture: data.posture ?? Posture.Hold,
    });
  }

  const commands = new Map<CommandId, Command>();
  for (const { id, name, side, functions } of commandData.values()) {
    const seat = commandSeats.get(id)!;
    commands.set(id, { id, name, side, seat, functions: [...functions].sort((a, b) => a - b) });
  }

  const state: GameState = {
    rulesVersion: RULES_VERSION,
    scenarioId: scenario.id,
    map: mapRef(scenario.map),
    nextFormationId: Math.max(0, ...formations.keys()) + 1,
    nextUnitId: Math.max(0, ...units.keys()) + 1,
    calendar: {
      startDay,
      endDay,
      dayIndex: startDay,
      windowIndex: 0,
      battleWeek: options.battleWeek ?? false,
      nextBattleWeek: false,
    },
    seats,
    commands,
    formations,
    units,
    control,
    standing: [],
    conditions,
    marchMinutes: new Map(),
    sightings: new Map(),
  };
  observe(state, map, startDay);
  return state;
}

function startCondition(unit: ScenarioUnit): UnitCondition {
  const base = defaultCondition(unit.kind);
  const percent = (value: number, name: string): number => {
    const isPercent = Number.isInteger(value) && value >= 0 && value <= 100;
    check(isPercent, `Unit ${unit.id}: ${name} must be an integer from 0 to 100.`);
    return value;
  };
  return {
    mobility: unit.mobility ?? base.mobility,
    strength: percent(unit.strength ?? base.strength, 'strength'),
    cohesion: percent(unit.cohesion ?? base.cohesion, 'cohesion'),
    fatigue: percent(unit.fatigue ?? base.fatigue, 'fatigue'),
  };
}

function checkFormations(
  formations: ReadonlyMap<FormationId, ScenarioFormation>,
  units: ReadonlyMap<UnitId, ScenarioUnit>,
): void {
  for (const formation of formations.values()) {
    let depth = 0;
    for (let at = formation; at.parent !== 0;) {
      const parent = formations.get(at.parent);
      check(parent !== undefined, `Formation ${at.id} has no parent ${at.parent}.`);
      check(parent.side === at.side, `Formation ${at.id} and its parent have different sides.`);
      check(++depth <= formations.size, `Formation ${formation.id} is in a loop.`);
      at = parent;
    }
    const { id, headquarters } = formation;
    check(
      headquarters === 0 || units.get(headquarters)?.formation === id,
      `The headquarters of formation ${id} is not one of its units.`,
    );
  }
  for (const unit of units.values()) {
    check(formations.has(unit.formation), `Unit ${unit.id} has no formation ${unit.formation}.`);
  }
}

function findSeatList(scenario: Scenario, seatCount: number): readonly ScenarioSeat[] {
  check(
    Number.isInteger(seatCount) && seatCount >= MIN_SEATS && seatCount <= MAX_SEATS,
    `A game has ${MIN_SEATS} to ${MAX_SEATS} seats, not ${seatCount}.`,
  );
  const seatList = scenario.seatLists.find((list) => list.length === seatCount);
  check(seatList !== undefined, `${scenario.name} has no seat list for ${seatCount} seats.`);
  for (const side of SIDES) {
    const chiefs = seatList.filter((seat) => seat.side === side && seat.commanderInChief);
    check(chiefs.length === 1, `Side ${side} must have one commander-in-chief.`);
  }
  return seatList;
}

/** The seat of each command. Each command has exactly one seat, on its own side. */
function assignCommands(
  seatList: readonly ScenarioSeat[],
  commands: ReadonlyMap<CommandId, ScenarioCommand>,
): Map<CommandId, SeatId> {
  const result = new Map<CommandId, SeatId>();
  seatList.forEach((seat, seatId) => {
    for (const id of seat.commands) {
      check(commands.get(id)?.side === seat.side, `Seat ${seatId} cannot hold command ${id}.`);
      check(!result.has(id), `Two seats hold command ${id}.`);
      result.set(id, seatId);
    }
  });
  for (const id of commands.keys()) check(result.has(id), `No seat holds command ${id}.`);
  return result;
}
