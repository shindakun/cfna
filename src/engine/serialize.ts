/**
 * Canonical serialization of the game state. See docs/rules/00-kernel.md section 6.
 *
 * Layout: magic "CFNS", format version, section count, sections. A section is a tag, a section
 * version, a byte length and a payload. Tags ascend. A section with default content stays out.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { ByteReader, ByteWriter, DecodeError } from './bytes';
import { hexCount } from './hex';
import { readOrders, staysInForce, writeOrders } from './orders';
import {
  CommandFunction,
  Echelon,
  type GameState,
  Mobility,
  Nation,
  Posture,
  Side,
  UnitKind,
  isMember,
} from './types';

export const STATE_FORMAT_VERSION = 1;
const MAGIC = Uint8Array.of(0x43, 0x46, 0x4e, 0x53);

/**
 * One section of the state. Tags are permanent. The kernel owns tags 1 to 99. Rules file NN
 * owns the tags NN * 100 to NN * 100 + 99.
 */
interface Section {
  readonly tag: number;
  readonly name: string;
  /** Raise it when the payload changes. Then `read` handles each older version. */
  readonly version: number;
  /** True when each state must have the section. */
  readonly required: boolean;
  /** True when the state has only the content of blankState() for this section. */
  isDefault(state: GameState): boolean;
  write(writer: ByteWriter, state: GameState): void;
  /** Fills `state`. Sections with lower tags are already read. */
  read(reader: ByteReader, state: GameState, version: number): void;
}

/** The state before any section is read. Each field has the default value of its section. */
function blankState(): GameState {
  return {
    rulesVersion: 0,
    scenarioId: '',
    map: { id: new Uint8Array(32), cols: 0, rows: 0 },
    nextFormationId: 1,
    nextUnitId: 1,
    calendar: {
      startDay: 0,
      endDay: 0,
      dayIndex: 0,
      windowIndex: 0,
      battleWeek: false,
      nextBattleWeek: false,
    },
    seats: new Map(),
    commands: new Map(),
    formations: new Map(),
    units: new Map(),
    control: new Uint8Array(0),
    standing: [],
    conditions: new Map(),
    marchMinutes: new Map(),
    sightings: new Map(),
  };
}

function readMember<T extends number>(
  reader: ByteReader,
  table: Readonly<Record<string, T>>,
  name: string,
): T {
  const value = reader.u8();
  if (!isMember(table, value)) throw new DecodeError('bad-value', `Unknown ${name}: ${value}.`);
  return value;
}

const PERCENT_FIELDS = ['strength', 'cohesion', 'fatigue'] as const;

function checkPercent(value: number): number {
  if (value > 100) throw new RangeError(`A percent field has the value ${value}.`);
  return value;
}

function percent(reader: ByteReader): number {
  const value = reader.u8();
  if (value > 100) throw new DecodeError('bad-value', `A percent field has the value ${value}.`);
  return value;
}

function knownUnit(state: GameState, id: number): void {
  if (!state.units.has(id)) throw new DecodeError('bad-value', `The state has no unit ${id}.`);
}

const SECTIONS: readonly Section[] = [
  {
    tag: 1,
    name: 'meta',
    version: 1,
    required: true,
    isDefault: () => false,
    write(w, state) {
      w.uvarint(state.rulesVersion);
      w.string(state.scenarioId);
      if (state.map.id.length !== 32) throw new RangeError('The map id must have 32 bytes.');
      w.raw(state.map.id);
      w.u16(state.map.cols);
      w.u16(state.map.rows);
      w.uvarint(state.nextFormationId);
      w.uvarint(state.nextUnitId);
    },
    read(r, state) {
      state.rulesVersion = r.uvarint();
      state.scenarioId = r.string();
      state.map = { id: r.raw(32), cols: r.u16(), rows: r.u16() };
      state.nextFormationId = r.uvarint();
      state.nextUnitId = r.uvarint();
    },
  },
  {
    tag: 2,
    name: 'calendar',
    version: 1,
    required: true,
    isDefault: () => false,
    write(w, { calendar }) {
      w.uvarint(calendar.startDay);
      w.uvarint(calendar.endDay);
      w.uvarint(calendar.dayIndex);
      w.uvarint(calendar.windowIndex);
      w.bool(calendar.battleWeek);
      w.bool(calendar.nextBattleWeek);
    },
    read(r, state) {
      state.calendar = {
        startDay: r.uvarint(),
        endDay: r.uvarint(),
        dayIndex: r.uvarint(),
        windowIndex: r.uvarint(),
        battleWeek: r.bool(),
        nextBattleWeek: r.bool(),
      };
    },
  },
  {
    tag: 3,
    name: 'seats',
    version: 1,
    required: true,
    isDefault: () => false,
    write(w, state) {
      w.map(state.seats, (seat) => {
        w.u8(seat.side);
        w.bool(seat.commanderInChief);
      });
    },
    read(r, state) {
      state.seats = r.map((id) => ({
        id,
        side: readMember(r, Side, 'side'),
        commanderInChief: r.bool(),
      }));
    },
  },
  {
    tag: 4,
    name: 'commands',
    version: 1,
    required: false,
    isDefault: (state) => state.commands.size === 0,
    write(w, state) {
      w.map(state.commands, (command) => {
        w.string(command.name);
        w.u8(command.side);
        w.uvarint(command.seat);
        w.list(command.functions, (id) => w.u8(id));
      });
    },
    read(r, state) {
      state.commands = r.map((id) => ({
        id,
        name: r.string(),
        side: readMember(r, Side, 'side'),
        seat: r.uvarint(),
        functions: r.list(() => readMember(r, CommandFunction, 'command function')),
      }));
    },
  },
  {
    tag: 5,
    name: 'formations',
    version: 1,
    required: false,
    isDefault: (state) => state.formations.size === 0,
    write(w, state) {
      w.map(state.formations, (formation) => {
        w.string(formation.name);
        w.u8(formation.side);
        w.u8(formation.nation);
        w.u8(formation.echelon);
        w.uvarint(formation.parent);
        w.uvarint(formation.headquarters);
        w.uvarint(formation.owner);
      });
    },
    read(r, state) {
      state.formations = r.map((id) => ({
        id,
        name: r.string(),
        side: readMember(r, Side, 'side'),
        nation: readMember(r, Nation, 'nation'),
        echelon: readMember(r, Echelon, 'echelon'),
        parent: r.uvarint(),
        headquarters: r.uvarint(),
        owner: r.uvarint(),
      }));
    },
  },
  {
    tag: 6,
    name: 'units',
    version: 1,
    required: false,
    isDefault: (state) => state.units.size === 0,
    write(w, state) {
      w.map(state.units, (unit) => {
        w.string(unit.name);
        w.u8(unit.side);
        w.u8(unit.nation);
        w.u8(unit.kind);
        w.u8(unit.echelon);
        w.uvarint(unit.formation);
        w.uvarint(unit.attachedTo);
        w.uvarint(unit.owner);
        // OFF_MAP is -1, so the code 0 means "not on the map".
        w.uvarint(unit.hex + 1);
        w.u8(unit.posture);
      });
    },
    read(r, state) {
      const hexes = hexCount(state.map);
      state.units = r.map((id) => {
        const unit = {
          id,
          name: r.string(),
          side: readMember(r, Side, 'side'),
          nation: readMember(r, Nation, 'nation'),
          kind: readMember(r, UnitKind, 'unit kind'),
          echelon: readMember(r, Echelon, 'echelon'),
          formation: r.uvarint(),
          attachedTo: r.uvarint(),
          owner: r.uvarint(),
          hex: r.uvarint() - 1,
          posture: readMember(r, Posture, 'posture'),
        };
        if (unit.hex >= hexes) throw new DecodeError('bad-value', `Unit ${id} is off the grid.`);
        return unit;
      });
    },
  },
  {
    tag: 7,
    name: 'control',
    version: 1,
    required: true,
    isDefault: () => false,
    write(w, state) {
      if (state.control.length !== hexCount(state.map)) {
        throw new RangeError('The control array does not match the map size.');
      }
      w.raw(state.control);
    },
    read(r, state) {
      state.control = r.raw(hexCount(state.map));
      if (state.control.some((side) => side > Side.Allies)) {
        throw new DecodeError('bad-value', 'A hex has an unknown side.');
      }
    },
  },
  {
    tag: 8,
    name: 'standing orders',
    version: 2,
    required: false,
    isDefault: (state) => state.standing.length === 0,
    write: (w, state) => writeOrders(w, state.standing),
    read(r, state, version) {
      // Version 1 has the bodies of orders version 1.
      state.standing = readOrders(r, version);
      if (!state.standing.every(staysInForce)) {
        throw new DecodeError('bad-value', 'A standing order is not of a type that stays.');
      }
    },
  },
  {
    tag: 200,
    name: 'unit condition',
    version: 1,
    required: false,
    isDefault: (state) => state.conditions.size === 0,
    write(w, state) {
      w.map(state.conditions, (condition) => {
        w.u8(condition.mobility);
        for (const field of PERCENT_FIELDS) w.u8(checkPercent(condition[field]));
      });
    },
    read(r, state) {
      state.conditions = r.map((id) => {
        knownUnit(state, id);
        const mobility = readMember(r, Mobility, 'mobility class');
        return { mobility, strength: percent(r), cohesion: percent(r), fatigue: percent(r) };
      });
    },
  },
  {
    tag: 300,
    name: 'march minutes',
    version: 1,
    required: false,
    isDefault: (state) => state.marchMinutes.size === 0,
    write: (w, state) => w.map(state.marchMinutes, (minutes) => w.uvarint(minutes)),
    read(r, state) {
      state.marchMinutes = r.map((id) => {
        knownUnit(state, id);
        const minutes = r.uvarint();
        if (minutes === 0) throw new DecodeError('not-canonical', `Unit ${id} saved 0 minutes.`);
        return minutes;
      });
    },
  },
  {
    tag: 301,
    name: 'sightings',
    version: 1,
    required: false,
    isDefault: (state) => state.sightings.size === 0,
    write(w, state) {
      w.map(state.sightings, (sighting) => {
        w.uvarint(sighting.hex);
        w.uvarint(sighting.day);
        w.bool(sighting.identified);
      });
    },
    read(r, state) {
      const hexes = hexCount(state.map);
      state.sightings = r.map((id) => {
        knownUnit(state, id);
        const sighting = { hex: r.uvarint(), day: r.uvarint(), identified: r.bool() };
        if (sighting.hex >= hexes) {
          throw new DecodeError('bad-value', `The sighting of unit ${id} is off the grid.`);
        }
        return sighting;
      });
    },
  },
];

/** Canonical bytes. Equal states give equal bytes, for any insertion order of their maps. */
export function serialize(state: GameState): Uint8Array {
  const present = SECTIONS.filter((section) => section.required || !section.isDefault(state));
  const writer = new ByteWriter(1 << 16);
  writer.raw(MAGIC);
  writer.uvarint(STATE_FORMAT_VERSION);
  writer.list(present, (section) => {
    const payload = new ByteWriter(1 << 12);
    section.write(payload, state);
    writer.uvarint(section.tag);
    writer.uvarint(section.version);
    writer.bytes(payload.finish());
  });
  return writer.finish();
}

/** Reads canonical bytes. Throws DecodeError on bad input. */
export function deserialize(bytes: Uint8Array): GameState {
  const reader = new ByteReader(bytes);
  for (const letter of MAGIC) {
    if (reader.u8() !== letter) throw new DecodeError('bad-magic', 'This is not a CFNA state.');
  }
  const format = reader.uvarint();
  if (format !== STATE_FORMAT_VERSION) {
    throw new DecodeError(
      'unknown-version',
      `State format ${format} is not ${STATE_FORMAT_VERSION}.`,
    );
  }
  const state = blankState();
  const found = new Set<number>();
  let previousTag = 0;
  for (let count = reader.count(); count > 0; count--) {
    const tag = reader.uvarint();
    if (tag <= previousTag) {
      throw new DecodeError('not-canonical', `Section ${tag} follows section ${previousTag}.`);
    }
    previousTag = tag;
    const section = SECTIONS.find((candidate) => candidate.tag === tag);
    if (!section) {
      throw new DecodeError('unknown-section', `Section ${tag} is unknown. A newer build made it.`);
    }
    const version = reader.uvarint();
    if (version < 1 || version > section.version) {
      throw new DecodeError('unknown-version', `Section ${section.name} has version ${version}.`);
    }
    const payload = new ByteReader(reader.bytes());
    section.read(payload, state, version);
    payload.finish();
    if (!section.required && section.isDefault(state)) {
      throw new DecodeError('not-canonical', `Section ${section.name} is empty.`);
    }
    found.add(tag);
  }
  reader.finish();
  for (const section of SECTIONS) {
    if (section.required && !found.has(section.tag)) {
      throw new DecodeError('missing-section', `Section ${section.name} is missing.`);
    }
  }
  return state;
}

/** SHA-256 of the canonical bytes. */
export function hashState(state: GameState): Uint8Array {
  return sha256(serialize(state));
}

/** A deep copy. It holds exactly what the canonical bytes hold. */
export function cloneState(state: GameState): GameState {
  return deserialize(serialize(state));
}
