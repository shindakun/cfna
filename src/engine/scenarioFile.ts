/** Reads a scenario from parsed JSON. See docs/rules/02-units.md section 5. */
import { DAYS_PER_TURN, dayIndexOf } from './calendar';
import type { MapRef } from './map';
import {
  type ControlBox,
  type Scenario,
  type ScenarioCommand,
  ScenarioError,
  type ScenarioFormation,
  type ScenarioSeat,
  type ScenarioUnit,
} from './scenario';
import { CommandFunction, Echelon, Mobility, Nation, Posture, Side, UnitKind } from './types';

export const SCENARIO_FORMAT = 1;

/** The names of the file are the names of the id tables, with a small first letter. */
function names<T extends number>(table: Readonly<Record<string, T>>): ReadonlyMap<string, T> {
  return new Map(
    Object.entries(table).map(([name, id]) => [name.charAt(0).toLowerCase() + name.slice(1), id]),
  );
}

const SIDE_NAMES = names(Side);
const NATION_NAMES = names(Nation);
const ECHELON_NAMES = names(Echelon);
const KIND_NAMES = names(UnitKind);
const POSTURE_NAMES = names(Posture);
const MOBILITY_NAMES = names(Mobility);
const FUNCTION_NAMES = names(CommandFunction);

/** One value of the file and its place, for the error text. */
class Node {
  constructor(
    private readonly value: unknown,
    private readonly path: string,
  ) {}

  fail(message: string): never {
    throw new ScenarioError(`${this.path || 'scenario'}: ${message}`);
  }

  private show(): string {
    return JSON.stringify(this.value) ?? 'nothing';
  }

  text(): string {
    if (typeof this.value !== 'string' || this.value === '') this.fail('expected a text.');
    return this.value;
  }

  int(min = 0, max = Number.MAX_SAFE_INTEGER): number {
    const { value } = this;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
      const limit = max === Number.MAX_SAFE_INTEGER ? `from ${min}` : `from ${min} to ${max}`;
      this.fail(`expected an integer ${limit}, not ${this.show()}.`);
    }
    return value;
  }

  bool(): boolean {
    if (typeof this.value !== 'boolean') this.fail('expected true or false.');
    return this.value;
  }

  oneOf<T>(table: ReadonlyMap<string, T>): T {
    const id = typeof this.value === 'string' ? table.get(this.value) : undefined;
    if (id === undefined)
      this.fail(`${this.show()} is not one of: ${[...table.keys()].join(', ')}.`);
    return id;
  }

  list<T>(read: (item: Node) => T): T[] {
    if (!Array.isArray(this.value)) this.fail('expected a list.');
    return this.value.map((item: unknown, i) => read(new Node(item, `${this.path}[${i}]`)));
  }

  pair(readItem: (item: Node) => number): readonly [number, number] {
    const items = this.list(readItem);
    if (items.length !== 2) this.fail('expected a list of 2 numbers.');
    return [items[0]!, items[1]!];
  }

  /** An object with these keys only. A missing key fails when a reader asks for it. */
  record(keys: readonly string[]): (key: string) => Node {
    const { value } = this;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      this.fail('expected an object.');
    }
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) this.fail(`unknown key "${key}".`);
    }
    const prefix = this.path && `${this.path}.`;
    return (key) => new Node((value as Record<string, unknown>)[key], prefix + key);
  }

  get isMissing(): boolean {
    return this.value === undefined;
  }

  get isNull(): boolean {
    return this.value === null;
  }
}

/** The scenario of a file. Throws ScenarioError with the place of the first problem. */
export function parseScenario(json: unknown): Scenario {
  const field = new Node(json, '').record([
    'format',
    'id',
    'name',
    'map',
    'start',
    'weeks',
    'formations',
    'units',
    'commands',
    'seatLists',
    'control',
  ]);
  field('format').int(SCENARIO_FORMAT, SCENARIO_FORMAT);
  const map = readMap(field('map'));
  const startDay = readDate(field('start'));
  return {
    id: field('id').text(),
    name: field('name').text(),
    map,
    startDay,
    endDay: startDay + field('weeks').int(1, 1000) * DAYS_PER_TURN,
    formations: field('formations').list(readFormation),
    units: field('units').list((node) => readUnit(node, map)),
    commands: field('commands').list(readCommand),
    seatLists: field('seatLists').list((node) => node.list(readSeat)),
    controlBoxes: field('control').list((node) => readBox(node, map)),
    control: [],
  };
}

function readMap(node: Node): MapRef {
  const field = node.record(['sha256', 'cols', 'rows']);
  const hash = field('sha256');
  const text = hash.text();
  if (!/^[0-9a-f]{64}$/.test(text)) hash.fail('expected 64 hexadecimal digits.');
  const id = Uint8Array.from({ length: 32 }, (_, i) => parseInt(text.slice(i * 2, i * 2 + 2), 16));
  return { id, cols: field('cols').int(1, 0xffff), rows: field('rows').int(1, 0xffff) };
}

function readDate(node: Node): number {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(node.text());
  if (!parts) node.fail('expected a date, for example 1940-09-09.');
  try {
    return dayIndexOf({ year: Number(parts[1]), month: Number(parts[2]), day: Number(parts[3]) });
  } catch (error) {
    return node.fail(error instanceof RangeError ? error.message : 'bad date.');
  }
}

function readFormation(node: Node): ScenarioFormation {
  const field = node.record(['id', 'name', 'side', 'nation', 'echelon', 'parent', 'headquarters']);
  return {
    id: field('id').int(1),
    name: field('name').text(),
    side: field('side').oneOf(SIDE_NAMES),
    nation: field('nation').oneOf(NATION_NAMES),
    echelon: field('echelon').oneOf(ECHELON_NAMES),
    parent: field('parent').int(),
    headquarters: field('headquarters').int(),
  };
}

function readUnit(node: Node, map: MapRef): ScenarioUnit {
  const field = node.record([
    'id',
    'name',
    'kind',
    'echelon',
    'formation',
    'hex',
    'mobility',
    'posture',
    'strength',
    'cohesion',
    'fatigue',
  ]);
  const optional = <T>(key: string, read: (item: Node) => T): Partial<Record<string, T>> =>
    field(key).isMissing ? {} : { [key]: read(field(key)) };
  const percent = (item: Node): number => item.int(0, 100);
  return {
    id: field('id').int(1),
    name: field('name').text(),
    kind: field('kind').oneOf(KIND_NAMES),
    echelon: field('echelon').oneOf(ECHELON_NAMES),
    formation: field('formation').int(1),
    hex: field('hex').isNull ? null : readHex(field('hex'), map),
    ...optional('mobility', (item) => item.oneOf(MOBILITY_NAMES)),
    ...optional('posture', (item) => item.oneOf(POSTURE_NAMES)),
    ...optional('strength', percent),
    ...optional('cohesion', percent),
    ...optional('fatigue', percent),
  };
}

function readHex(node: Node, map: MapRef): { readonly col: number; readonly row: number } {
  const [col, row] = node.pair((item) => item.int());
  if (col >= map.cols || row >= map.rows) node.fail(`hex ${col}, ${row} is off the map.`);
  return { col, row };
}

function readCommand(node: Node): ScenarioCommand {
  const field = node.record(['id', 'name', 'side', 'formations', 'units', 'functions']);
  return {
    id: field('id').int(1),
    name: field('name').text(),
    side: field('side').oneOf(SIDE_NAMES),
    formations: field('formations').list((item) => item.int(1)),
    units: field('units').list((item) => item.int(1)),
    functions: field('functions').list((item) => item.oneOf(FUNCTION_NAMES)),
  };
}

function readSeat(node: Node): ScenarioSeat {
  const field = node.record(['side', 'chief', 'commands']);
  return {
    side: field('side').oneOf(SIDE_NAMES),
    commanderInChief: field('chief').bool(),
    commands: field('commands').list((item) => item.int(1)),
  };
}

function readBox(node: Node, map: MapRef): ControlBox {
  const field = node.record(['side', 'cols', 'rows']);
  const span = (key: string, size: number): readonly [number, number] => {
    const [first, last] = field(key).pair((item) => item.int(0, size - 1));
    if (first > last) field(key).fail('the first number is above the last one.');
    return [first, last];
  };
  return {
    side: field('side').oneOf(SIDE_NAMES),
    cols: span('cols', map.cols),
    rows: span('rows', map.rows),
  };
}
