import { describe, expect, it } from 'vitest';
import type { EnemyContact, GameEvent, Unit } from '../engine/index';
import { MarchMode, Nation, UnitKind } from '../engine/types';
import type { GameView } from './model';
import { Replay } from './replay';
import type { ReplayData } from './replay';

/** A side with unit 1 and unit 2. The enemy units have the ids 100 and more. */
function data(events: GameEvent[], contacts: EnemyContact[] = []): ReplayData {
  const units = [
    { id: 1, name: '1 RTR', hex: 10 },
    { id: 2, name: '2 RTR', hex: 20 },
  ] as Unit[];
  const view = {
    windowDays: 7,
    side: {
      side: 2,
      units,
      formations: [],
      enemyContacts: [],
      control: new Uint8Array(40),
      calendar: { dayIndex: 14 },
    },
  } as unknown as GameView;
  return { window: 2, before: view, after: view, events, contacts };
}

const contact = (unit: number): EnemyContact => ({
  unit,
  hex: 12,
  day: 14,
  kind: UnitKind.Armour,
  nation: Nation.Italy,
  echelon: 6,
  identified: true,
  current: true,
});
const time = (day: number, pulse: number, beat: number) => ({ day: 13 + day, pulse, beat });
const step = (unit: number, from: number, to: number, when: ReturnType<typeof time>) =>
  ({ type: 'unit-moved', unit, from, to, mode: MarchMode.March, ...when }) as const;
const texts = (replay: Replay): string[] =>
  replay.frames.flatMap((frame) => frame.lines.map((line) => line.text));

describe('the replay sequencer', () => {
  it('puts the steps of one beat in one frame, and one line for the march of a day', () => {
    const replay = new Replay(
      data([
        step(1, 10, 11, time(1, 0, 1)),
        step(2, 20, 21, time(1, 0, 1)),
        step(1, 11, 12, time(1, 0, 2)),
        { type: 'day-ended', day: 14 },
        step(1, 12, 13, time(3, 1, 0)),
        { type: 'day-ended', day: 16 },
      ]),
      (hex) => `hex ${hex}`,
    );
    expect(replay.frames.filter((frame) => frame.moves.length > 0)).toHaveLength(3);
    expect(texts(replay)).toEqual([
      '2 RTR marches 1 hex, to hex 21. March column.',
      '1 RTR marches 2 hexes, to hex 12. March column.',
      '1 RTR marches 1 hex, to hex 13. March column.',
    ]);
    const first = replay.stepDay(-1, 1);
    expect(replay.scene(first).positions.get(1)).toBe(12);
    // Day 2 has no frame, so the map stays as it was.
    expect(replay.endOfDay(2)).toBe(first);
    expect(replay.scene(replay.endOfDay(3)).positions.get(1)).toBe(13);
  });

  it('shows a contact, a stop, a sighting and a lost contact', () => {
    const replay = new Replay(
      data(
        [
          {
            type: 'unit-sighted',
            side: 2,
            unit: 100,
            hex: 12,
            identified: true,
            ...time(1, 0, 5),
          },
          {
            type: 'contact',
            unit: 1,
            hex: 11,
            mode: MarchMode.March,
            enemies: [100],
            ...time(1, 1, 0),
          },
          {
            type: 'move-stopped',
            unit: 1,
            hex: 11,
            toward: 12,
            reason: 'contact',
            ...time(1, 1, 0),
          },
          {
            type: 'move-stopped',
            unit: 2,
            hex: 20,
            toward: 21,
            reason: 'enemy-zone',
            ...time(1, 1, 0),
          },
          { type: 'control-changed', from: 0, to: 2, hexes: [11, 12], unit: 0, ...time(1, 1, 0) },
          { type: 'contact-lost', side: 2, unit: 100, hex: 12, ...time(2, 0, 0) },
        ],
        [contact(100)],
      ),
      (hex) => `hex ${hex}`,
    );
    expect(texts(replay)).toEqual([
      'Your side sees enemy armour (Italy) at hex 12.',
      '1 RTR meets enemy armour (Italy) at hex 11.',
      '2 RTR stops. The enemy covers the next hex. Position: hex 20.',
      'Your side loses sight of enemy armour (Italy).',
    ]);
    const met = replay.frames.findIndex((frame) =>
      frame.marks.some((mark) => mark.kind === 'contact'),
    );
    expect(replay.frames[met]!.marks.map((mark) => mark.kind)).toEqual([
      'contact',
      'stop',
      'control',
      'control',
    ]);
    expect(replay.scene(met).positions.get(100)).toBe(12);
    expect([...replay.scene(met).control.slice(10, 14)]).toEqual([0, 2, 2, 0]);
    expect(replay.scene(met + 1).positions.has(100)).toBe(false);
  });

  it('has no frame for a window in which nothing happened', () => {
    const replay = new Replay(data([]), String);
    expect(replay.frames).toEqual([]);
    expect(replay.scene(-1).positions.get(1)).toBe(10);
  });
});
