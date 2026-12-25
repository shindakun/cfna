import type { Direction, MarchMode, Order, ReachableHex, SeatId, UnitId } from '../engine/index';

/** What the order screens ask the rules engine. The app layer answers from the engine worker. */
export interface Planner {
  /** The hexes that a unit can enter in the next window, with the day of arrival. */
  reachable(unit: UnitId, mode: MarchMode): Promise<readonly ReachableHex[]>;
  /** The path that starts with `path` and then goes to the hex `to`. Null when no path exists. */
  route(request: RouteRequest): Promise<Route | null>;
  /** Checks the orders of a seat. The result follows the list order. */
  review(seat: SeatId, orders: readonly Order[]): Promise<readonly ReviewedOrder[]>;
}

export interface RouteRequest {
  readonly unit: UnitId;
  readonly mode: MarchMode;
  readonly path: readonly Direction[];
  readonly to: number;
}

export interface Route {
  readonly path: readonly Direction[];
  /** The day of arrival. 1 is the first day of the next window. It can be after the window. */
  readonly days: number;
}

export interface ReviewedOrder {
  readonly order: Order;
  /** Why the engine drops the order, in plain words. Null for a legal order. */
  readonly issue: string | null;
  /** The day of arrival of a move, or null. */
  readonly days: number | null;
}
