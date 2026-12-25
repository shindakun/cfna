import { expect, test } from 'vitest';
import { ByteReader, ByteWriter, DecodeError } from './bytes';
import { toHex } from './golden';
import { OrderType } from './orders';
import { createGame } from './scenario';
import { cloneState, deserialize, hashState, serialize } from './serialize';
import { buildTestScenario } from './testScenario';
import { type GameState, MarchMode, OFF_MAP } from './types';

function sampleState(): GameState {
  const state = createGame(buildTestScenario(), { seatCount: 10, battleWeek: true });
  state.units.get(7)!.hex = OFF_MAP;
  state.units.get(7)!.attachedTo = 2;
  state.standing = [{ type: OrderType.Move, unit: 3, path: [0, 5, 4], mode: MarchMode.March }];
  state.marchMinutes.set(3, 77);
  state.conditions.get(3)!.fatigue = 20;
  state.sightings.set(103, { hex: 44, day: 5, identified: true });
  return state;
}

interface RawSection {
  tag: number;
  version: number;
  payload: Uint8Array;
}

/** Changes the sections of a serialized state. */
function editSections(bytes: Uint8Array, edit: (sections: RawSection[]) => RawSection[]) {
  const reader = new ByteReader(bytes);
  const magic = reader.raw(4);
  const format = reader.uvarint();
  const sections = reader.list(() => ({
    tag: reader.uvarint(),
    version: reader.uvarint(),
    payload: reader.bytes(),
  }));
  const writer = new ByteWriter();
  writer.raw(magic);
  writer.uvarint(format);
  writer.list(edit(sections), (section) => {
    writer.uvarint(section.tag);
    writer.uvarint(section.version);
    writer.bytes(section.payload);
  });
  return writer.finish();
}

test('a state converts both ways', () => {
  const state = sampleState();
  const bytes = serialize(state);
  const copy = deserialize(bytes);
  expect(copy).toEqual(state);
  expect(serialize(copy)).toEqual(bytes);
  expect(cloneState(state).units.get(1)).not.toBe(state.units.get(1));
});

test('states with different insertion orders give the same bytes', () => {
  const state = sampleState();
  const reversed = <V>(map: Map<number, V>) => new Map([...map].reverse());
  const other: GameState = {
    ...state,
    seats: reversed(state.seats),
    commands: reversed(state.commands),
    formations: reversed(state.formations),
    units: reversed(state.units),
  };
  expect([...other.units.keys()]).not.toEqual([...state.units.keys()]);
  expect(serialize(other)).toEqual(serialize(state));
  expect(toHex(hashState(other))).toBe(toHex(hashState(state)));

  const scenario = buildTestScenario();
  const shuffled = {
    ...scenario,
    units: [...scenario.units].reverse(),
    formations: [...scenario.formations].reverse(),
    commands: [...scenario.commands].reverse(),
  };
  const options = { seatCount: 10 };
  expect(serialize(createGame(shuffled, options))).toEqual(
    serialize(createGame(scenario, options)),
  );
});

test('each change of the state changes the hash', () => {
  const base = toHex(hashState(sampleState()));
  const changes: ((state: GameState) => void)[] = [
    (s) => (s.units.get(1)!.hex += 1),
    (s) => (s.control[0] = 1),
    (s) => (s.calendar.nextBattleWeek = true),
    (s) => (s.nextUnitId += 1),
    (s) => (s.standing = []),
    (s) => (s.conditions.get(1)!.strength = 50),
    (s) => s.marchMinutes.set(3, 78),
    (s) => (s.sightings.get(103)!.identified = false),
    (s) => (s.seats.get(1)!.commanderInChief = true),
  ];
  for (const change of changes) {
    const state = sampleState();
    change(state);
    expect(toHex(hashState(state))).not.toBe(base);
  }
});

test('a state from before a section existed loads with the default and keeps its hash', () => {
  const state = sampleState();
  const old = editSections(serialize(state), (all) => all.filter((section) => section.tag !== 8));
  const loaded = deserialize(old);
  expect(loaded.standing).toEqual([]);
  expect(serialize(loaded)).toEqual(old);
});

test('standing orders of version 1 load as tactical moves', () => {
  // One group of moves: unit 3 with 3 steps. Version 1 has no march mode.
  const old = { tag: 8, version: 1, payload: Uint8Array.of(1, 1, 1, 3, 3, 0 + 6 * 5 + 36 * 4) };
  const bytes = editSections(serialize(sampleState()), (all) =>
    all.map((section) => (section.tag === 8 ? old : section)),
  );
  const state = deserialize(bytes);
  expect(state.standing).toEqual([
    { type: OrderType.Move, unit: 3, path: [0, 5, 4], mode: MarchMode.Tactical },
  ]);
  expect(cloneState(state)).toEqual(state);
});

test('bad input fails with a clear code', () => {
  const good = serialize(sampleState());
  const code = (value: string) => expect.objectContaining({ code: value }) as Error;
  const load = (edit: (sections: RawSection[]) => RawSection[]) => () =>
    deserialize(editSections(good, edit));
  const extra = { tag: 9999, version: 1, payload: Uint8Array.of(1) };

  expect(load((all) => [...all, extra])).toThrow(code('unknown-section'));
  expect(load((all) => all.filter((s) => s.tag !== 2))).toThrow(code('missing-section'));
  expect(load(([first, second, ...rest]) => [second!, first!, ...rest])).toThrow(
    code('not-canonical'),
  );
  expect(load((all) => all.map((s) => (s.tag === 6 ? { ...s, version: 2 } : s)))).toThrow(
    code('unknown-version'),
  );
  expect(
    load((all) => all.map((s) => (s.tag === 6 ? { ...s, payload: Uint8Array.of(0) } : s))),
  ).toThrow(code('not-canonical'));
  expect(() => deserialize(good.slice(1))).toThrow(code('bad-magic'));
  expect(() => deserialize(Uint8Array.of(...good, 0))).toThrow(code('trailing-bytes'));
  for (let length = 0; length < good.length; length += 97) {
    expect(() => deserialize(good.slice(0, length))).toThrow(DecodeError);
  }
});
