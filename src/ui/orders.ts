import type {
  Direction,
  GridSize,
  MarchMode,
  MoveOrder,
  Order,
  OrderType,
  Posture,
  PostureOrder,
  Unit,
  UnitId,
} from '../engine/index';
import { neighbourIndex } from '../engine/hex';

/**
 * The draft orders of one seat. A draft holds only the changes from the standing orders, as the
 * message does. The functions give a new list and change nothing.
 */

// The page does not load the order codec of the engine. The types keep these ids correct.
export const MOVE: typeof OrderType.Move = 1;
export const POSTURE: typeof OrderType.Posture = 2;
export const TRANSFER: typeof OrderType.Transfer = 3;
export const BATTLE_WEEK: typeof OrderType.BattleWeek = 4;

export type Draft = readonly Order[];

/** Two orders with the same key replace each other. */
export function orderKey(order: Order): string {
  const subject = 'unit' in order ? order.unit : 'formation' in order ? order.formation : 0;
  return `${order.type}.${subject}`;
}

export function putOrders(draft: Draft, orders: readonly Order[]): Draft {
  const keys = new Set(orders.map(orderKey));
  return [...draft.filter((order) => !keys.has(orderKey(order))), ...orders];
}

export function dropOrder(draft: Draft, key: string): Draft {
  return draft.filter((order) => orderKey(order) !== key);
}

const isMove = (order: Order): order is MoveOrder => order.type === MOVE;
const isPosture = (order: Order): order is PostureOrder => order.type === POSTURE;

const samePath = (a: readonly Direction[], b: readonly Direction[]): boolean =>
  a.length === b.length && a.every((step, at) => step === b[at]);

/** Orders a move. A move that is equal to the standing move needs no order. */
export function putMove(
  draft: Draft,
  standing: readonly Order[],
  unit: UnitId,
  mode: MarchMode,
  path: readonly Direction[],
): Draft {
  const order: MoveOrder = { type: MOVE, unit, path, mode };
  const before = standing.filter(isMove).find((item) => item.unit === unit);
  return before && before.mode === mode && samePath(before.path, path)
    ? dropOrder(draft, orderKey(order))
    : putOrders(draft, [order]);
}

/** Takes the move away: the draft move goes, and a standing move gets a cancel order. */
export function cancelMove(draft: Draft, standing: readonly Order[], unit: UnitId): Draft {
  const order: MoveOrder = { type: MOVE, unit, path: [] };
  const rest = dropOrder(draft, orderKey(order));
  const stands = standing.some((item) => isMove(item) && item.unit === unit);
  return stands ? [...rest, order] : rest;
}

/** Orders a posture. The posture that the unit has now needs no order. */
export function putPosture(
  draft: Draft,
  unit: Pick<Unit, 'id' | 'posture'>,
  posture: Posture,
): Draft {
  const order: PostureOrder = { type: POSTURE, unit: unit.id, posture };
  return posture === unit.posture ? dropOrder(draft, orderKey(order)) : putOrders(draft, [order]);
}

/** The move that is in force after the draft, or null. */
export function plannedMove(
  draft: Draft,
  standing: readonly Order[],
  unit: UnitId,
): MoveOrder | null {
  const own = (order: Order): order is MoveOrder => isMove(order) && order.unit === unit;
  const move = draft.find(own) ?? standing.find(own);
  return move && move.path.length > 0 ? move : null;
}

export function plannedPosture(draft: Draft, unit: Pick<Unit, 'id' | 'posture'>): Posture {
  return draft.filter(isPosture).find((order) => order.unit === unit.id)?.posture ?? unit.posture;
}

export interface OrderLine {
  readonly key: string;
  /** The order that the list shows. For a cancelled move it is the standing move. */
  readonly order: Order;
  readonly state: 'new' | 'standing' | 'changed' | 'cancelled';
}

/** Each order of the seat: first the new orders and the changes, then the standing orders. */
export function orderLines(
  draft: Draft,
  standing: readonly Order[],
  units: ReadonlySet<UnitId>,
): OrderLine[] {
  const old = new Map(
    standing
      .filter((order) => 'unit' in order && units.has(order.unit))
      .map((order) => [orderKey(order), order]),
  );
  const lines = draft.map((order): OrderLine => {
    const key = orderKey(order);
    const before = old.get(key);
    if (isMove(order) && order.path.length === 0) {
      return { key, order: before ?? order, state: 'cancelled' };
    }
    return { key, order, state: before ? 'changed' : 'new' };
  });
  const changed = new Set(lines.map((line) => line.key));
  return [
    ...lines,
    ...[...old]
      .filter(([key]) => !changed.has(key))
      .map(([key, order]): OrderLine => ({ key, order, state: 'standing' })),
  ];
}

/** Units on the map with no move in force and no new posture. They hold their hex. */
export function idleUnits<T extends Pick<Unit, 'id' | 'hex'>>(
  units: readonly T[],
  draft: Draft,
  standing: readonly Order[],
): T[] {
  return units.filter(
    ({ id, hex }) =>
      hex >= 0 &&
      plannedMove(draft, standing, id) === null &&
      !draft.some((order) => isPosture(order) && order.unit === id),
  );
}

/** The hex indexes of a path, with its first hex. The list stops at the edge of the map. */
export function pathHexes(grid: GridSize, from: number, path: readonly Direction[]): number[] {
  const hexes = [from];
  for (const direction of path) {
    const next = neighbourIndex(grid, hexes.at(-1)!, direction);
    if (next < 0) break;
    hexes.push(next);
  }
  return hexes;
}
