import type { EnemyContact, GameEvent, MarchMode, SideView, UnitId } from '../engine/index';
import type { FlashKind } from '../render/api';
import type { GameView, SeatId } from './model';
import { MARCH_NAMES, POSTURE_NAMES, contactName, count } from './text';

/**
 * The turn replay. It turns the events of one window into frames. A frame is one beat of the
 * march (docs/rules/03-movement.md section 5) in which the player can see a change.
 */

/** What one side saw in one closed window. The app layer takes the hidden events out. */
export interface ReplayData {
  readonly window: number;
  readonly before: GameView;
  readonly after: GameView;
  readonly events: readonly GameEvent[];
  /** Each enemy unit that the side saw before, in or after the window. */
  readonly contacts: readonly EnemyContact[];
}

/** The end of the scenario. The game is over, so the numbers come from both sides. */
export interface Ending {
  readonly seats: readonly {
    readonly seat: SeatId;
    readonly units: number;
    readonly formations: number;
  }[];
}

export interface ReplayLine {
  /** 1 is the first day of the window. */
  readonly day: number;
  readonly text: string;
  readonly kind: 'order' | 'move' | 'stop' | 'contact' | 'control' | 'note';
  /** Hex index for the map, or null. */
  readonly hex: number | null;
}

export interface Frame {
  readonly day: number;
  /** 1 to 4. 0 is the start of the day. */
  readonly pulse: number;
  readonly moves: readonly { readonly unit: UnitId; readonly to: number }[];
  readonly marks: readonly { readonly hex: number; readonly kind: FlashKind }[];
  readonly lines: readonly ReplayLine[];
  /** New control of hexes: 0 none, 1 Axis, 2 Allies. */
  readonly control: readonly { readonly hex: number; readonly to: number }[];
  /** Enemy units that the side saw, and contacts that it lost. */
  readonly seen: readonly { readonly unit: UnitId; readonly hex: number }[];
  readonly lost: readonly UnitId[];
}

type MutableFrame = {
  -readonly [K in keyof Frame]: Frame[K] extends readonly (infer T)[] ? T[] : Frame[K];
};

/** The map at one moment of the replay. */
export interface Scene {
  /** Hex index of each own unit and each contact that shows. */
  readonly positions: ReadonlyMap<UnitId, number>;
  readonly control: Uint8Array;
}

const STOP_TEXT = {
  contact: 'stops. It is in contact with the enemy',
  'enemy-in-path': 'stops. An enemy is in the next hex',
  meeting: 'stops. An enemy tried to enter the same hex',
  'enemy-zone': 'stops. The enemy covers the next hex',
} as const;

export class Replay {
  readonly data: ReplayData;
  readonly frames: readonly Frame[];
  readonly days: number;
  private readonly names = new Map<UnitId, string>();
  /** Enemy units that the side knows at the event that the code reads. */
  private readonly known = new Set<UnitId>();
  private readonly placeName: (hex: number) => string;

  constructor(data: ReplayData, placeName: (hex: number) => string) {
    this.data = data;
    this.placeName = placeName;
    this.days = data.before.windowDays;
    for (const contact of data.contacts) this.names.set(contact.unit, contactName(contact));
    for (const unit of data.before.side.units) this.names.set(unit.id, unit.name);
    for (const contact of data.before.side.enemyContacts) this.known.add(contact.unit);
    this.frames = this.build();
  }

  /** True for a unit of the side that looks at the replay. */
  isOwn(unit: UnitId): boolean {
    return this.data.before.side.units.some((item) => item.id === unit);
  }

  /** The map after frame `at`. -1 is the moment before the first frame. */
  scene(at: number): Scene {
    const { side } = this.data.before;
    const { control } = side;
    const positions = new Map<UnitId, number>();
    for (const unit of side.units) if (unit.hex >= 0) positions.set(unit.id, unit.hex);
    for (const contact of side.enemyContacts) positions.set(contact.unit, contact.hex);
    const now = control.slice();
    for (const frame of this.frames.slice(0, at + 1)) {
      for (const { unit, to } of frame.moves) positions.set(unit, to);
      for (const { unit, hex } of frame.seen) positions.set(unit, hex);
      for (const unit of frame.lost) positions.delete(unit);
      for (const { hex, to } of frame.control) now[hex] = to;
    }
    return { positions, control: now };
  }

  /** The last frame of a day. Day 0 gives -1. */
  endOfDay(day: number): number {
    return this.frames.findLastIndex((frame) => frame.day <= day);
  }

  /** The frame for a step of one day forward or back. */
  stepDay(at: number, step: 1 | -1): number {
    const day = this.frames[at]?.day ?? 0;
    if (step === 1) {
      // In the middle of a day, the step goes to the end of that day.
      const end = this.endOfDay(day);
      return at < end ? end : this.endOfDay(Math.min(day + 1, this.days));
    }
    return this.endOfDay(day - 1);
  }

  private name(unit: UnitId): string {
    return this.names.get(unit) ?? 'An enemy unit';
  }

  private build(): Frame[] {
    const first = this.data.before.side.calendar.dayIndex;
    const frames: MutableFrame[] = [];
    let beat = '';
    const frame = (day: number, pulse: number, key: string): MutableFrame => {
      if (key !== beat) {
        beat = key;
        frames.push({
          day,
          pulse,
          moves: [],
          marks: [],
          lines: [],
          control: [],
          seen: [],
          lost: [],
        });
      }
      return frames.at(-1)!;
    };
    /** Hexes that a unit entered in the open day. One line tells the full march. */
    let marches = new Map<UnitId, { steps: number; last: MutableFrame; mode: MarchMode }>();
    const closeDay = (day: number): void => {
      for (const [unit, { steps, last, mode }] of marches) {
        const to = last.moves.find((move) => move.unit === unit)!.to;
        last.lines.unshift({
          day,
          kind: 'move',
          hex: to,
          text: `${this.name(unit)} marches ${count(steps, 'hex', 'hexes')}, to ${this.placeName(to)}. ${MARCH_NAMES[mode]}.`,
        });
      }
      marches = new Map();
    };

    for (const event of this.data.events) {
      const day = Math.max(1, event.day - first + 1);
      const at =
        'pulse' in event
          ? frame(day, event.pulse + 1, `${event.day}.${event.pulse}.${event.beat}`)
          : frame(day, 0, `${event.day}`);
      const say = (kind: ReplayLine['kind'], text: string, hex: number | null = null): void => {
        at.lines.push({ day, kind, text, hex });
      };
      switch (event.type) {
        case 'unit-moved': {
          at.moves.push({ unit: event.unit, to: event.to });
          const march = marches.get(event.unit);
          marches.set(event.unit, {
            steps: (march?.steps ?? 0) + 1,
            last: at,
            mode: event.mode,
          });
          break;
        }
        case 'contact':
          at.marks.push({ hex: event.hex, kind: 'contact' });
          say(
            'contact',
            `${this.name(event.unit)} meets ${this.list(event.enemies)} at ${this.placeName(event.hex)}.`,
            event.hex,
          );
          break;
        case 'move-stopped':
          // The contact line tells it already.
          if (event.reason === 'contact') break;
          at.marks.push({ hex: event.hex, kind: 'stop' });
          say(
            'stop',
            `${this.name(event.unit)} ${STOP_TEXT[event.reason]}. Position: ${this.placeName(event.hex)}.`,
            event.hex,
          );
          break;
        case 'move-delayed':
          say(
            'stop',
            `${this.name(event.unit)} waits at ${this.placeName(event.hex)}. The next hex is full.`,
            event.hex,
          );
          break;
        case 'move-completed':
          say(
            'move',
            `${this.name(event.unit)} ends its move at ${this.placeName(event.hex)}.`,
            event.hex,
          );
          break;
        case 'move-cancelled':
          at.marks.push({ hex: event.hex, kind: 'stop' });
          say('stop', `${this.name(event.unit)} cannot continue. Its move order ends.`, event.hex);
          break;
        case 'control-changed':
          for (const hex of event.hexes) {
            at.control.push({ hex, to: event.to });
            at.marks.push({ hex, kind: 'control' });
          }
          break;
        case 'unit-sighted':
          if (this.isOwn(event.unit)) break;
          at.seen.push({ unit: event.unit, hex: event.hex });
          if (!this.known.has(event.unit)) {
            this.known.add(event.unit);
            say(
              'contact',
              `Your side sees ${lower(this.name(event.unit))} at ${this.placeName(event.hex)}.`,
              event.hex,
            );
          }
          break;
        case 'contact-lost':
          if (this.isOwn(event.unit)) break;
          at.lost.push(event.unit);
          this.known.delete(event.unit);
          say('note', `Your side loses sight of ${lower(this.name(event.unit))}.`, event.hex);
          break;
        case 'posture-changed':
          say(
            'order',
            `${this.name(event.unit)} changes its posture to ${POSTURE_NAMES[event.to].toLowerCase()}.`,
          );
          break;
        case 'formation-transferred':
          say('order', `Seat ${event.to + 1} now commands ${this.formation(event.formation)}.`);
          break;
        case 'battle-week-declared':
          say(
            'note',
            `Seat ${event.seat + 1} declared a battle week. The next week has 3 windows.`,
          );
          break;
        case 'order-rejected':
          say(
            'order',
            `The rules dropped an order of seat ${event.seat + 1}${event.unit ? ` for ${this.name(event.unit)}` : ''}.`,
          );
          break;
        case 'day-ended':
          closeDay(day);
          break;
        default:
          break;
      }
    }
    // The calendar moves on after the last day. An event after it stays in the last day.
    return frames.map((item) => ({ ...item, day: Math.min(item.day, this.days) }));
  }

  private formation(id: number): string {
    return this.data.before.side.formations.find((item) => item.id === id)?.name ?? 'a formation';
  }

  private list(units: readonly UnitId[]): string {
    const names = units.map((unit) => lower(this.name(unit)));
    return names.length > 2
      ? count(names.length, 'enemy unit')
      : names.join(' and ') || 'the enemy';
  }
}

/** Unit names keep their capital. The words for an unknown enemy do not. */
function lower(name: string): string {
  return /^(An?|Enemy) /.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name;
}

/** The side view of a scene, for the counters of the map. */
export function sceneSide(replay: Replay, { positions, control }: Scene): SideView {
  const { before, contacts } = replay.data;
  const place = <T extends { readonly hex: number }>(item: T, id: UnitId): T => ({
    ...item,
    hex: positions.get(id) ?? -1,
  });
  return {
    ...before.side,
    control,
    units: before.side.units.map((unit) => place(unit, unit.id)),
    enemyContacts: contacts
      .filter((contact) => positions.has(contact.unit))
      .map((contact) => place(contact, contact.unit)),
  };
}
