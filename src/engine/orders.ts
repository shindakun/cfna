/** Orders, their binary codec and their checks. See docs/rules/00-kernel.md section 7. */
import { ByteReader, ByteWriter, DecodeError } from './bytes';
import { DAYS_PER_TURN, windowLength } from './calendar';
import { type Direction, isDirection, neighbourIndex } from './hex';
import { findMap } from './map';
import { type StepProblem, measureStep } from './marchTable';
import {
  type FormationId,
  type GameState,
  MarchMode,
  OFF_MAP,
  Posture,
  type SeatId,
  type Unit,
  type UnitId,
  isMember,
} from './types';
import { conditionOf } from './units';

/** Order type ids. They are permanent. They go out in one byte up to id 127. */
export const OrderType = { Move: 1, Posture: 2, Transfer: 3, BattleWeek: 4 } as const;
export type OrderType = (typeof OrderType)[keyof typeof OrderType];

/**
 * Moves a unit along a path. The path starts at the current hex of the unit.
 * The order stays in force until the unit ends its path. An empty path cancels it.
 */
export interface MoveOrder {
  readonly type: typeof OrderType.Move;
  readonly unit: UnitId;
  readonly path: readonly Direction[];
  /** The default is Tactical. The codec and the state always hold a mode. */
  readonly mode?: MarchMode;
}

export interface PostureOrder {
  readonly type: typeof OrderType.Posture;
  readonly unit: UnitId;
  readonly posture: Posture;
}

/** Gives a formation to another seat of the side after the window. Commander-in-chief only. */
export interface TransferOrder {
  readonly type: typeof OrderType.Transfer;
  readonly formation: FormationId;
  readonly seat: SeatId;
}

/** Declares the next week a battle week. Commander-in-chief only. */
export interface BattleWeekOrder {
  readonly type: typeof OrderType.BattleWeek;
}

export type Order = MoveOrder | PostureOrder | TransferOrder | BattleWeekOrder;

/**
 * The orders of one seat for one window. It holds only the changes from the standing orders.
 * A unit or a formation has at most one order of each type.
 */
export interface Orders {
  readonly orders: readonly Order[];
}

export const NO_ORDERS: Orders = { orders: [] };

export const ORDERS_VERSION = 2;
export const MAX_PATH_LENGTH = 1024;

/** The subject of an order that has no unit and no formation. */
const NO_SUBJECT = 1;

/** The id that an order is about: a unit id, a formation id, or 1. The type tells which one. */
export function orderSubject(order: Order): number {
  switch (order.type) {
    case OrderType.Transfer:
      return order.formation;
    case OrderType.BattleWeek:
      return NO_SUBJECT;
    default:
      return order.unit;
  }
}

/** The unit of an order, or 0. */
export function orderUnit(order: Order): UnitId {
  return 'unit' in order ? order.unit : 0;
}

/** Canonical order: by type, then by subject id. */
export function compareOrders(a: Order, b: Order): number {
  return a.type - b.type || orderSubject(a) - orderSubject(b);
}

/** True when the order goes into the standing orders. False when it acts one time. */
export function staysInForce(order: Order): order is MoveOrder {
  return order.type === OrderType.Move && order.path.length > 0;
}

/** Same orders, in canonical order. Throws when a subject has two orders of one type. */
function canonicalOrders(orders: readonly Order[]): Order[] {
  const sorted = [...orders].sort(compareOrders);
  for (let i = 1; i < sorted.length; i++) {
    if (compareOrders(sorted[i - 1]!, sorted[i]!) === 0) {
      const { type } = sorted[i]!;
      throw new RangeError(`Subject ${orderSubject(sorted[i]!)} has two orders of type ${type}.`);
    }
  }
  return sorted;
}

/** Writes 3 directions in each byte, in base 6. The first direction is the lowest digit. */
function writePath(writer: ByteWriter, path: readonly Direction[]): void {
  if (path.length > MAX_PATH_LENGTH) throw new RangeError(`A path has ${path.length} steps.`);
  if (!path.every(isDirection)) throw new RangeError('A path has a bad direction.');
  writer.uvarint(path.length);
  for (let i = 0; i < path.length; i += 3) {
    writer.u8(path[i]! + 6 * (path[i + 1] ?? 0) + 36 * (path[i + 2] ?? 0));
  }
}

function readPath(reader: ByteReader): Direction[] {
  const length = reader.uvarint();
  if (length > MAX_PATH_LENGTH) throw new DecodeError('bad-value', `A path has ${length} steps.`);
  const path: Direction[] = [];
  while (path.length < length) {
    let code = reader.u8();
    for (let i = 0; i < 3 && path.length < length; i++) {
      const digit = code % 6;
      path.push(digit as Direction);
      code = (code - digit) / 6;
    }
    if (code !== 0) throw new DecodeError('bad-value', 'A path has a bad direction.');
  }
  return path;
}

function writeOrderBody(writer: ByteWriter, order: Order): void {
  switch (order.type) {
    case OrderType.Move: {
      const mode = order.mode ?? MarchMode.Tactical;
      if (!isMember(MarchMode, mode)) throw new RangeError('An order has a bad march mode.');
      writer.u8(mode);
      writePath(writer, order.path);
      break;
    }
    case OrderType.Posture:
      if (!isMember(Posture, order.posture)) throw new RangeError('An order has a bad posture.');
      writer.u8(order.posture);
      break;
    case OrderType.Transfer:
      writer.uvarint(order.seat);
      break;
    case OrderType.BattleWeek:
      break;
    default: {
      const unknown: never = order;
      throw new RangeError(`Unknown order: ${JSON.stringify(unknown)}.`);
    }
  }
}

function readOrderBody(
  reader: ByteReader,
  type: OrderType,
  subject: number,
  version: number,
): Order {
  switch (type) {
    case OrderType.Move: {
      const mode = version === 1 ? MarchMode.Tactical : reader.u8();
      if (!isMember(MarchMode, mode)) {
        throw new DecodeError('bad-value', `Unknown march mode: ${mode}.`);
      }
      return { type, unit: subject, path: readPath(reader), mode };
    }
    case OrderType.Posture: {
      const posture = reader.u8();
      if (!isMember(Posture, posture)) {
        throw new DecodeError('bad-value', `Unknown posture: ${posture}.`);
      }
      return { type, unit: subject, posture };
    }
    case OrderType.Transfer:
      return { type, formation: subject, seat: reader.uvarint() };
    case OrderType.BattleWeek:
      if (subject !== NO_SUBJECT) {
        throw new DecodeError('bad-value', `A battle week order has the subject ${subject}.`);
      }
      return { type };
  }
}

/** Writes orders in groups: one group for each type, with ascending subject ids as differences. */
export function writeOrders(writer: ByteWriter, orders: readonly Order[]): void {
  const sorted = canonicalOrders(orders);
  const groups: Order[][] = [];
  for (const order of sorted) {
    const group = groups.at(-1);
    if (group?.[0]?.type === order.type) group.push(order);
    else groups.push([order]);
  }
  writer.list(groups, (group) => {
    writer.uvarint(group[0]!.type);
    let previous = 0;
    writer.list(group, (order) => {
      const subject = orderSubject(order);
      if (subject < 1) throw new RangeError(`Bad subject id: ${subject}.`);
      writer.uvarint(subject - previous);
      previous = subject;
      writeOrderBody(writer, order);
    });
  });
}

/** `version` is the orders version of the bytes: 1 or ORDERS_VERSION. */
export function readOrders(reader: ByteReader, version: number): Order[] {
  const orders: Order[] = [];
  let previousType = 0;
  for (let groups = reader.count(); groups > 0; groups--) {
    const type = reader.uvarint();
    if (!isMember(OrderType, type)) {
      throw new DecodeError(
        'unknown-order-type',
        `Order type ${type} is unknown. A different build made these orders.`,
      );
    }
    if (type <= previousType) {
      throw new DecodeError('not-canonical', `Order type ${type} follows type ${previousType}.`);
    }
    previousType = type;
    const count = reader.count();
    if (count === 0) throw new DecodeError('not-canonical', 'An order group is empty.');
    let subject = 0;
    for (let i = 0; i < count; i++) {
      const step = reader.uvarint();
      if (step === 0) throw new DecodeError('not-canonical', 'Subject ids do not ascend.');
      subject += step;
      if (!Number.isSafeInteger(subject)) throw new DecodeError('bad-value', 'Bad subject id.');
      orders.push(readOrderBody(reader, type, subject, version));
    }
  }
  return orders;
}

/** Canonical bytes: the same orders in any sequence give the same bytes. */
export function encodeOrders(orders: Orders): Uint8Array {
  const writer = new ByteWriter();
  writer.uvarint(ORDERS_VERSION);
  writeOrders(writer, orders.orders);
  return writer.finish();
}

/** Returns the orders in canonical order. Throws DecodeError on bad input. */
export function decodeOrders(bytes: Uint8Array): Orders {
  const reader = new ByteReader(bytes);
  const version = reader.uvarint();
  if (version !== ORDERS_VERSION) {
    throw new DecodeError('unknown-version', `Orders version ${version} is not ${ORDERS_VERSION}.`);
  }
  const orders = readOrders(reader, version);
  reader.finish();
  return { orders };
}

/** Issue codes are stable. The UI maps them to text. */
export type OrderIssueCode =
  | 'unknown-seat'
  | 'unknown-order-type'
  | 'unknown-unit'
  | 'not-owner'
  | 'duplicate-order'
  | 'unit-off-map'
  | 'bad-direction'
  | 'path-too-long'
  | StepProblem
  | 'bad-march-mode'
  | 'bad-posture'
  | 'unknown-formation'
  | 'not-commander-in-chief'
  | 'bad-target-seat'
  | 'already-owner'
  | 'not-last-window'
  | 'no-next-week';

export interface OrderIssue {
  readonly code: OrderIssueCode;
  /** Index in `orders.orders`, or -1 when the issue is about the whole set. */
  readonly index: number;
  /** Unit id, or 0. */
  readonly unit: UnitId;
  /** Formation id of a transfer, or 0. */
  readonly formation: FormationId;
}

/** The formation of an order, or 0. */
export function orderFormation(order: Order): FormationId {
  return 'formation' in order ? order.formation : 0;
}

/** Checks a set of orders. An order with no issue is legal. The result follows the list order. */
export function validateOrders(state: GameState, seat: SeatId, orders: Orders): OrderIssue[] {
  if (!state.seats.has(seat)) return [{ code: 'unknown-seat', index: -1, unit: 0, formation: 0 }];
  const issues: OrderIssue[] = [];
  const seen = new Set<string>();
  orders.orders.forEach((order, index) => {
    const code = checkOrder(state, seat, order, seen);
    if (code !== null) {
      issues.push({ code, index, unit: orderUnit(order), formation: orderFormation(order) });
    }
  });
  return issues;
}

function checkOrder(
  state: GameState,
  seat: SeatId,
  order: Order,
  seen: Set<string>,
): OrderIssueCode | null {
  if (!isMember(OrderType, order.type)) return 'unknown-order-type';
  const key = `${order.type}.${orderSubject(order)}`;
  const isDuplicate = seen.has(key);
  const code = checkSubject(state, seat, order);
  if (code !== null) return code;
  // Only an order for a legal subject counts for the duplicate check.
  if (isDuplicate) return 'duplicate-order';
  seen.add(key);
  switch (order.type) {
    case OrderType.Move:
      return checkMove(state, state.units.get(order.unit)!, order);
    case OrderType.Posture:
      return isMember(Posture, order.posture) ? null : 'bad-posture';
    case OrderType.Transfer:
      return checkTransfer(state, order);
    case OrderType.BattleWeek:
      return checkBattleWeek(state);
  }
}

/** Checks that the subject exists and that the seat has the authority over it. */
function checkSubject(state: GameState, seat: SeatId, order: Order): OrderIssueCode | null {
  const { side, commanderInChief } = state.seats.get(seat)!;
  switch (order.type) {
    case OrderType.Transfer:
      if (!commanderInChief) return 'not-commander-in-chief';
      return state.formations.get(order.formation)?.side === side ? null : 'unknown-formation';
    case OrderType.BattleWeek:
      return commanderInChief ? null : 'not-commander-in-chief';
    default: {
      const unit = state.units.get(order.unit);
      if (!unit) return 'unknown-unit';
      return unit.owner === seat ? null : 'not-owner';
    }
  }
}

function checkMove(state: GameState, unit: Unit, order: MoveOrder): OrderIssueCode | null {
  const { path, mode = MarchMode.Tactical } = order;
  if (!isMember(MarchMode, mode)) return 'bad-march-mode';
  if (path.length === 0) return null;
  if (unit.hex === OFF_MAP) return 'unit-off-map';
  if (path.length > MAX_PATH_LENGTH) return 'path-too-long';
  const map = findMap(state.map);
  const { mobility } = conditionOf(state, unit);
  let hex = unit.hex;
  for (const direction of path) {
    if (!isDirection(direction)) return 'bad-direction';
    // A step is legal in each mode or in none.
    const cost = measureStep(map, mobility, false, hex, direction);
    if (typeof cost === 'string') return cost;
    hex = neighbourIndex(map, hex, direction);
  }
  return null;
}

function checkTransfer(state: GameState, order: TransferOrder): OrderIssueCode | null {
  const formation = state.formations.get(order.formation)!;
  if (state.seats.get(order.seat)?.side !== formation.side) return 'bad-target-seat';
  return formation.owner === order.seat ? 'already-owner' : null;
}

function checkBattleWeek({ calendar }: GameState): OrderIssueCode | null {
  const windowEnd = calendar.dayIndex + windowLength(calendar);
  if (windowEnd >= calendar.endDay) return 'no-next-week';
  return (windowEnd - calendar.startDay) % DAYS_PER_TURN === 0 ? null : 'not-last-window';
}

/** Cancels the move of a unit. A rule calls it when it moves the unit in a different way. */
export function cancelMove(state: GameState, unit: UnitId): void {
  state.standing = state.standing.filter(
    (order) => order.type !== OrderType.Move || order.unit !== unit,
  );
  state.marchMinutes.delete(unit);
}

/** The first standing order of a type for a unit, or undefined. */
export function findStanding(state: GameState, type: OrderType, unit: UnitId): Order | undefined {
  return state.standing.find((order) => order.type === type && orderUnit(order) === unit);
}

/** The move in force of a unit, or undefined. */
export function findMove(state: GameState, unit: UnitId): MoveOrder | undefined {
  const order = findStanding(state, OrderType.Move, unit);
  return order?.type === OrderType.Move ? order : undefined;
}

/** The standing orders after a set of changes. A change replaces the order with the same key. */
export function mergeStanding(standing: readonly Order[], changes: readonly Order[]): Order[] {
  const key = (order: Order): string => `${order.type}.${orderSubject(order)}`;
  const merged = new Map(standing.map((order) => [key(order), order]));
  for (const order of changes) {
    if (staysInForce(order)) merged.set(key(order), order);
    else merged.delete(key(order));
  }
  return [...merged.values()].sort(compareOrders);
}
