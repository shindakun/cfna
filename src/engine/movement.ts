/** Ground movement of one day-step. See docs/rules/03-movement.md sections 4 to 8. */
import { sortedValues } from './bytes';
import { type ControlChange, takeHex, takeZones } from './control';
import type { MoveStopReason } from './events';
import { type Direction, hexCount } from './hex';
import type { TheatreMap } from './map';
import {
  BEATS_PER_PULSE,
  NO_STEP,
  PULSES_PER_DAY,
  beatMinutes,
  costTable,
  neighbourTable,
} from './marchTable';
import { type MoveOrder, OrderType } from './orders';
import { RandomPurpose, draw } from './rng';
import { observe } from './spotting';
import type { StepContext } from './steps';
import { MarchMode, OFF_MAP, type Side, type Unit, type UnitId, enemyOf } from './types';
import { STACK_LIMIT, conditionOf, defaultCondition, stackPoints } from './units';
import { ZoneField, type ZoneLevel, zoneLevel } from './zones';

/** Extra minutes to leave a full enemy zone. */
export const DISENGAGE_COST = 60;
/** Extra minutes to enter a hex in a light enemy zone. */
export const SCREEN_COST = 60;
/** Fatigue of a day with a forced march. */
export const FORCED_MARCH_FATIGUE = 10;

/** A unit with a move order, for the time of one day-step. */
interface Mover {
  readonly unit: Unit;
  readonly enemy: Side;
  readonly order: MoveOrder;
  readonly mode: MarchMode;
  readonly beat: number;
  readonly costs: Uint16Array;
  readonly points: number;
  readonly zone: ZoneLevel;
  /** Index in the path of the next step. */
  next: number;
  /** Saved minutes. */
  saved: number;
  /** False after a stop, after the end of the path and after a cancel. */
  active: boolean;
  /** True when the order is not in force any more. */
  done: boolean;
  marched: boolean;
  delayed: boolean;
  /** True when the unit was in a full enemy zone at the start of the beat. */
  wasInZone: boolean;
}

/** A try to enter a hex in the current beat. */
interface Entry {
  readonly mover: Mover;
  readonly from: number;
  readonly to: number;
  /** Minutes that stay after the step. */
  readonly spare: number;
  state: 'open' | 'refused' | 'meeting';
}

/** The movement of all units in one day-step. */
export class DayMovement {
  private readonly map: TheatreMap;
  private readonly neighbours: Int32Array;
  private readonly movers: Mover[];
  private readonly zones: ZoneField;
  private readonly unitsAt = new Map<number, Unit[]>();
  /** Stacking points in each hex. One side holds a hex, so one value is enough. */
  private readonly points: Uint16Array;
  /** The side of the units in each hex, or 0. */
  private readonly holder: Uint8Array;
  private pulse = 0;
  private beat = 0;

  constructor(private readonly context: StepContext) {
    const { state } = context;
    this.map = context.map();
    this.neighbours = neighbourTable(this.map);
    this.zones = new ZoneField(this.map);
    this.points = new Uint16Array(hexCount(this.map));
    this.holder = new Uint8Array(hexCount(this.map));
    for (const unit of sortedValues(state.units)) {
      if (unit.hex !== OFF_MAP)
        this.place(unit, unit.hex, stackPoints(unit), zoneLevel(state, unit));
    }
    this.movers = [];
    for (const order of state.standing) {
      if (order.type === OrderType.Move) this.movers.push(this.makeMover(order));
    }
  }

  /** Runs one pulse, 0 to 3. */
  runPulse(pulse: number): void {
    this.pulse = pulse;
    for (this.beat = 0; this.beat < BEATS_PER_PULSE; this.beat++) this.runBeat();
    this.beat = BEATS_PER_PULSE - 1;
    const { context } = this;
    for (const { kind, side, unit, hex, identified } of observe(
      context.state,
      this.map,
      context.day,
    )) {
      if (kind === 'lost') context.emit({ type: 'contact-lost', ...this.time(), side, unit, hex });
      else context.emit({ type: 'unit-sighted', ...this.time(), side, unit, hex, identified });
    }
  }

  /** Ends the day-step: control, standing orders, saved minutes, fatigue. */
  finish(): void {
    const { state } = this.context;
    const isOccupied = (hex: number, side: Side): boolean => this.holder[hex] === side;
    for (const change of takeZones(state, this.map, this.zones, isOccupied)) {
      this.emitControl(change, 0);
    }
    const movers = new Map(this.movers.map((mover) => [mover.unit.id, mover]));
    state.standing = state.standing.flatMap((order) => {
      const mover = order.type === OrderType.Move ? movers.get(order.unit) : undefined;
      if (!mover) return [order];
      if (mover.done) return [];
      return mover.next === 0
        ? [order]
        : [{ ...mover.order, path: mover.order.path.slice(mover.next) }];
    });
    for (const mover of this.movers) {
      const { id, kind } = mover.unit;
      if (!mover.done && mover.saved > 0) state.marchMinutes.set(id, mover.saved);
      else state.marchMinutes.delete(id);
      if (mover.mode === MarchMode.Forced && mover.marched) {
        const condition = state.conditions.get(id) ?? defaultCondition(kind);
        condition.fatigue = Math.min(100, condition.fatigue + FORCED_MARCH_FATIGUE);
        state.conditions.set(id, condition);
      }
    }
  }

  private makeMover(order: MoveOrder): Mover {
    const { state } = this.context;
    const unit = state.units.get(order.unit)!;
    const { mobility } = conditionOf(state, unit);
    const mode = order.mode ?? MarchMode.Tactical;
    const mover: Mover = {
      unit,
      enemy: enemyOf(unit.side),
      order,
      mode,
      beat: beatMinutes(mobility, mode),
      costs: costTable(this.map, mobility, mode),
      points: stackPoints(unit),
      zone: zoneLevel(state, unit),
      next: 0,
      saved: state.marchMinutes.get(unit.id) ?? 0,
      active: true,
      done: false,
      marched: false,
      delayed: false,
      wasInZone: false,
    };
    if (unit.hex === OFF_MAP) this.cancel(mover, 'off-map');
    return mover;
  }

  private runBeat(): void {
    const entries: Entry[] = [];
    const waiting: Entry[] = [];
    for (const mover of this.movers) {
      if (mover.active) this.advance(mover, entries, waiting);
    }
    if (entries.length > 0) {
      findMeetings(entries);
      this.refuseOverflow(entries);
      for (const entry of entries) if (entry.state === 'open') this.enter(entry);
      for (const entry of entries) this.settle(entry, entries);
    }
    for (const { mover, to } of waiting) {
      if (this.holder[to] !== mover.enemy) continue;
      this.emitContact(mover, this.enemyIds(to));
      this.stop(mover, 'enemy-in-path', to);
    }
    this.checkContact(entries);
  }

  /** Parts 1 and 2 of the beat. It reads only the positions at the start of the beat. */
  private advance(mover: Mover, entries: Entry[], waiting: Entry[]): void {
    const { unit, enemy, order } = mover;
    const from = unit.hex;
    const step = from * 6 + order.path[mover.next]!;
    const base = mover.costs[step]!;
    if (base === NO_STEP) {
      this.cancel(mover, 'illegal-step');
      return;
    }
    const to = this.neighbours[step]!;
    mover.wasInZone = this.zones.isFull(from, enemy);
    const intoZone = this.zones.isFull(to, enemy);
    if (mover.wasInZone && intoZone && this.holder[to] !== enemy) {
      this.stop(mover, 'enemy-zone', to);
      return;
    }
    let cost = base;
    if (mover.wasInZone) cost += DISENGAGE_COST;
    if (!intoZone && this.zones.isLight(to, enemy)) cost += SCREEN_COST;
    mover.marched = true;
    mover.saved += mover.beat;
    if (mover.saved < cost) return;
    const entry: Entry = { mover, from, to, spare: mover.saved - cost, state: 'open' };
    // A unit that cannot enter now can enter with the minutes of its next beat.
    mover.saved = Math.max(0, cost - mover.beat);
    if (this.holder[to] === enemy) waiting.push(entry);
    else entries.push(entry);
  }

  /** Rule 5.3. A refused unit stays in its hex and can fill it, so the test repeats. */
  private refuseOverflow(entries: readonly Entry[]): void {
    const groups = new Map<number, Entry[]>();
    const leaving = new Map<number, number>();
    for (const entry of entries) {
      if (entry.state !== 'open') continue;
      const group = groups.get(entry.to);
      if (group) group.push(entry);
      else groups.set(entry.to, [entry]);
      leaving.set(entry.from, (leaving.get(entry.from) ?? 0) + entry.mover.points);
    }
    for (let changed = true; changed;) {
      changed = false;
      // All hexes of one round use the same counts, so their sequence has no effect.
      const refused: Entry[] = [];
      for (const [hex, group] of groups) {
        const staying = this.points[hex]! - (leaving.get(hex) ?? 0);
        let total = staying;
        for (const entry of group) total += entry.mover.points;
        if (total <= STACK_LIMIT) continue;
        let used = staying;
        const accepted: Entry[] = [];
        for (const entry of this.byArrival(group)) {
          const { points } = entry.mover;
          if (used + points <= STACK_LIMIT) {
            used += points;
            accepted.push(entry);
          } else {
            entry.state = 'refused';
            refused.push(entry);
          }
        }
        groups.set(hex, accepted);
      }
      for (const { from, mover } of refused) {
        leaving.set(from, leaving.get(from)! - mover.points);
        changed = true;
      }
    }
  }

  /** First the unit that arrived first in the beat. A draw breaks a tie. */
  private byArrival(entries: readonly Entry[]): Entry[] {
    const { seed, day } = this.context;
    const beatOfDay = this.pulse * BEATS_PER_PULSE + this.beat;
    const lots = new Map<UnitId, number>();
    const lot = (id: UnitId): number => {
      let value = lots.get(id);
      if (value === undefined) {
        value = draw(seed, day, RandomPurpose.EntryPriority, id, beatOfDay);
        lots.set(id, value);
      }
      return value;
    };
    return [...entries].sort((a, b) => {
      const early = b.spare * a.mover.beat - a.spare * b.mover.beat;
      if (early !== 0) return early;
      const [idA, idB] = [a.mover.unit.id, b.mover.unit.id];
      return lot(idA) - lot(idB) || idA - idB;
    });
  }

  private enter({ mover, from, to, spare }: Entry): void {
    const { unit, points, zone, mode } = mover;
    const old = this.unitsAt.get(from)!;
    old.splice(old.indexOf(unit), 1);
    this.points[from] = this.points[from]! - points;
    if (old.length === 0) this.holder[from] = 0;
    this.zones.change(from, unit.side, zone, -1);
    this.place(unit, to, points, zone);
    unit.hex = to;
    mover.saved = spare;
    mover.next += 1;
    this.context.emit({ type: 'unit-moved', ...this.time(), unit: unit.id, from, to, mode });
    const change = takeHex(this.context.state, to, unit.side);
    if (change) this.emitControl(change, unit.id);
  }

  /** Events and stops of the units that did not enter. */
  private settle(entry: Entry, entries: readonly Entry[]): void {
    const { mover, to } = entry;
    if (entry.state === 'meeting') {
      const enemies = entries
        .filter((other) => other.to === to && other.mover.unit.side === mover.enemy)
        .map((other) => other.mover.unit.id);
      this.emitContact(mover, enemies);
      this.stop(mover, 'meeting', to);
    } else if (entry.state === 'refused' && !mover.delayed) {
      mover.delayed = true;
      const { id: unit, hex } = mover.unit;
      const reason = 'stacking';
      this.context.emit({ type: 'move-delayed', ...this.time(), unit, hex, toward: to, reason });
    }
  }

  /** Rule 6.2: contact stops movement. It also ends the finished moves. */
  private checkContact(entries: readonly Entry[]): void {
    const entered = new Set<Mover>();
    for (const entry of entries) if (entry.state === 'open') entered.add(entry.mover);
    for (const mover of this.movers) {
      if (!mover.active) continue;
      const { hex, id: unit } = mover.unit;
      const isNew = entered.has(mover) || !mover.wasInZone;
      const inContact = isNew && this.zones.isFull(hex, mover.enemy);
      if (inContact) this.emitContact(mover, this.adjacentEnemies(mover));
      if (mover.next === mover.order.path.length) {
        mover.active = false;
        mover.done = true;
        this.context.emit({ type: 'move-completed', ...this.time(), unit, hex });
      } else if (inContact) {
        const toward = this.neighbours[hex * 6 + mover.order.path[mover.next]!]!;
        this.stop(mover, 'contact', toward);
      }
    }
  }

  private place(unit: Unit, hex: number, points: number, zone: ZoneLevel): void {
    const stack = this.unitsAt.get(hex);
    if (stack) stack.push(unit);
    else this.unitsAt.set(hex, [unit]);
    this.points[hex] = this.points[hex]! + points;
    this.holder[hex] = unit.side;
    this.zones.change(hex, unit.side, zone, 1);
  }

  private enemyIds(hex: number): UnitId[] {
    return (this.unitsAt.get(hex) ?? []).map((unit) => unit.id).sort((a, b) => a - b);
  }

  private adjacentEnemies({ unit, enemy }: Mover): UnitId[] {
    const ids: UnitId[] = [];
    for (let direction = 0; direction < 6; direction++) {
      const hex = this.neighbours[unit.hex * 6 + direction]!;
      if (hex >= 0 && this.holder[hex] === enemy) ids.push(...this.enemyIds(hex));
    }
    return ids.sort((a, b) => a - b);
  }

  private stop(mover: Mover, reason: MoveStopReason, toward: number): void {
    mover.active = false;
    const { id: unit, hex } = mover.unit;
    this.context.emit({ type: 'move-stopped', ...this.time(), unit, hex, toward, reason });
  }

  private cancel(mover: Mover, reason: 'illegal-step' | 'off-map'): void {
    mover.active = false;
    mover.done = true;
    const { id: unit, hex } = mover.unit;
    this.context.emit({ type: 'move-cancelled', ...this.time(), unit, hex, reason });
  }

  private emitContact({ unit, mode }: Mover, enemies: readonly UnitId[]): void {
    const { id, hex } = unit;
    this.context.emit({ type: 'contact', ...this.time(), unit: id, hex, mode, enemies });
  }

  private emitControl({ from, to, hexes }: ControlChange, unit: UnitId): void {
    this.context.emit({ type: 'control-changed', ...this.time(), from, to, hexes, unit });
  }

  private time(): { readonly day: number; readonly pulse: number; readonly beat: number } {
    return { day: this.context.day, pulse: this.pulse, beat: this.beat };
  }
}

/** Rule 5.2. Entries of both sides into one hex stop each other. */
function findMeetings(entries: readonly Entry[]): void {
  const sides = new Map<number, number>();
  for (const { mover, to } of entries) sides.set(to, (sides.get(to) ?? 0) | mover.unit.side);
  for (const entry of entries) if (sides.get(entry.to) === 3) entry.state = 'meeting';
}

/** Step 5 of the day: 4 pulses, then control and the records of the orders. */
export function moveUnits(context: StepContext): void {
  const movement = new DayMovement(context);
  for (let pulse = 0; pulse < PULSES_PER_DAY; pulse++) movement.runPulse(pulse);
  movement.finish();
}

/** The hexes of a path, without the start hex. Stops at the edge of the map. */
export function pathHexes(map: TheatreMap, from: number, path: readonly Direction[]): number[] {
  const neighbours = neighbourTable(map);
  const hexes: number[] = [];
  let hex = from;
  for (const direction of path) {
    hex = neighbours[hex * 6 + direction]!;
    if (hex < 0) break;
    hexes.push(hex);
  }
  return hexes;
}
