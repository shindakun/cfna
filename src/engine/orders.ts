/** Orders, their binary codec and their checks. See docs/rules/00-kernel.md section 7. */
import { ByteReader, ByteWriter, DecodeError } from './bytes';
import { type Direction, isDirection, neighbourIndex } from './hex';
import { type GameState, OFF_MAP, Posture, type SeatId, type UnitId, isMember } from './types';

/** Order type ids. They are permanent. They go out in one byte up to id 127. */
export const OrderType = { Move: 1, Posture: 2 } as const;
export type OrderType = (typeof OrderType)[keyof typeof OrderType];

/**
 * Moves a unit along a path. The path starts at the current hex of the unit.
 * The order stays in force until the unit ends its path. An empty path cancels it.
 */
export interface MoveOrder {
  readonly type: typeof OrderType.Move;
  readonly unit: UnitId;
  readonly path: readonly Direction[];
}

export interface PostureOrder {
  readonly type: typeof OrderType.Posture;
  readonly unit: UnitId;
  readonly posture: Posture;
}

export type Order = MoveOrder | PostureOrder;

/**
 * The orders of one seat for one window. It holds only the changes from the standing orders.
 * A unit has at most one order of each type.
 */
export interface Orders {
  readonly orders: readonly Order[];
}

export const NO_ORDERS: Orders = { orders: [] };

export const ORDERS_VERSION = 1;
export const MAX_PATH_LENGTH = 1024;

/** Canonical order: by type, then by unit id. */
export function compareOrders(a: Order, b: Order): number {
  return a.type - b.type || a.unit - b.unit;
}

/** True when the order goes into the standing orders. False when it acts one time. */
export function staysInForce(order: Order): boolean {
  return order.type === OrderType.Move && order.path.length > 0;
}

/** Same orders, in canonical order. Throws when a unit has two orders of one type. */
function canonicalOrders(orders: readonly Order[]): Order[] {
  const sorted = [...orders].sort(compareOrders);
  for (let i = 1; i < sorted.length; i++) {
    if (compareOrders(sorted[i - 1]!, sorted[i]!) === 0) {
      throw new RangeError(`Unit ${sorted[i]!.unit} has two orders of type ${sorted[i]!.type}.`);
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
    case OrderType.Move:
      writePath(writer, order.path);
      break;
    case OrderType.Posture:
      if (!isMember(Posture, order.posture)) throw new RangeError('An order has a bad posture.');
      writer.u8(order.posture);
      break;
    default: {
      const unknown: never = order;
      throw new RangeError(`Unknown order: ${JSON.stringify(unknown)}.`);
    }
  }
}

function readOrderBody(reader: ByteReader, type: OrderType, unit: UnitId): Order {
  switch (type) {
    case OrderType.Move:
      return { type, unit, path: readPath(reader) };
    case OrderType.Posture: {
      const posture = reader.u8();
      if (!isMember(Posture, posture)) {
        throw new DecodeError('bad-value', `Unknown posture: ${posture}.`);
      }
      return { type, unit, posture };
    }
  }
}

/** Writes orders in groups: one group for each type, with ascending unit ids as differences. */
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
      if (order.unit < 1) throw new RangeError(`Bad unit id: ${order.unit}.`);
      writer.uvarint(order.unit - previous);
      previous = order.unit;
      writeOrderBody(writer, order);
    });
  });
}

export function readOrders(reader: ByteReader): Order[] {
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
    let unit = 0;
    for (let i = 0; i < count; i++) {
      const step = reader.uvarint();
      if (step === 0) throw new DecodeError('not-canonical', 'Unit ids do not ascend.');
      unit += step;
      if (!Number.isSafeInteger(unit)) throw new DecodeError('bad-value', 'Bad unit id.');
      orders.push(readOrderBody(reader, type, unit));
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
  const orders = readOrders(reader);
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
  | 'path-leaves-map'
  | 'bad-posture';

export interface OrderIssue {
  readonly code: OrderIssueCode;
  /** Index in `orders.orders`, or -1 when the issue is about the whole set. */
  readonly index: number;
  /** Unit id, or 0. */
  readonly unit: UnitId;
}

/** Checks a set of orders. An order with no issue is legal. The result follows the list order. */
export function validateOrders(state: GameState, seat: SeatId, orders: Orders): OrderIssue[] {
  if (!state.seats.has(seat)) return [{ code: 'unknown-seat', index: -1, unit: 0 }];
  const issues: OrderIssue[] = [];
  const seen = new Set<string>();
  orders.orders.forEach((order, index) => {
    const code = checkOrder(state, seat, order, seen);
    if (code !== null) issues.push({ code, index, unit: order.unit });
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
  const unit = state.units.get(order.unit);
  if (!unit) return 'unknown-unit';
  if (unit.owner !== seat) return 'not-owner';
  const key = `${order.type}.${order.unit}`;
  if (seen.has(key)) return 'duplicate-order';
  seen.add(key);
  switch (order.type) {
    case OrderType.Move:
      return checkMove(state, unit.hex, order.path);
    case OrderType.Posture:
      return isMember(Posture, order.posture) ? null : 'bad-posture';
  }
}

function checkMove(
  state: GameState,
  start: number,
  path: readonly Direction[],
): OrderIssueCode | null {
  if (path.length === 0) return null;
  if (start === OFF_MAP) return 'unit-off-map';
  if (path.length > MAX_PATH_LENGTH) return 'path-too-long';
  let hex = start;
  for (const direction of path) {
    if (!isDirection(direction)) return 'bad-direction';
    hex = neighbourIndex(state.map, hex, direction);
    if (hex < 0) return 'path-leaves-map';
  }
  return null;
}

/** The first standing order of a type for a unit, or undefined. */
export function findStanding(state: GameState, type: OrderType, unit: UnitId): Order | undefined {
  return state.standing.find((order) => order.type === type && order.unit === unit);
}

/** The standing orders after a set of changes. A change replaces the order with the same key. */
export function mergeStanding(standing: readonly Order[], changes: readonly Order[]): Order[] {
  const key = (order: Order): string => `${order.type}.${order.unit}`;
  const merged = new Map(standing.map((order) => [key(order), order]));
  for (const order of changes) {
    if (staysInForce(order)) merged.set(key(order), order);
    else merged.delete(key(order));
  }
  return [...merged.values()].sort(compareOrders);
}
