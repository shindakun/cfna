/** Resolution of one orders window. See docs/rules/00-kernel.md section 9. */
import { sortedKeys } from './bytes';
import { advanceDay, windowLength } from './calendar';
import type { GameEvent } from './events';
import { findMap } from './map';
import {
  type MoveOrder,
  type Order,
  OrderType,
  type Orders,
  findMove,
  mergeStanding,
  orderFormation,
  orderUnit,
  validateOrders,
} from './orders';
import { SEED_BYTES } from './rng';
import { cloneState, hashState } from './serialize';
import { DAY_STEPS, type StepContext } from './steps';
import { type GameState, MarchMode, type SeatId } from './types';
import { type Transfer, applyTransfers } from './units';
import { RULES_VERSION } from './version';

export interface Resolution {
  /** The state after the window. */
  readonly state: GameState;
  readonly events: readonly GameEvent[];
  /**
   * The state hash after each day of the window. The last one is hashState(state).
   */
  readonly dayHashes: readonly Uint8Array[];
}

/**
 * Resolves the next window. It does not change its arguments. A seat with no entry in `orders`
 * keeps its standing orders. The mail layer decides when a seat can have no entry (design
 * section 12.6). An illegal order has no effect and gives an event.
 */
export function resolveWindow(
  before: GameState,
  orders: ReadonlyMap<SeatId, Orders>,
  seed: Uint8Array,
): Resolution {
  if (before.rulesVersion !== RULES_VERSION) {
    throw new Error(`The game has rules version ${before.rulesVersion}, not ${RULES_VERSION}.`);
  }
  if (seed.length !== SEED_BYTES) throw new RangeError(`The seed must have ${SEED_BYTES} bytes.`);
  const days = windowLength(before.calendar);
  if (days <= 0) throw new Error('The scenario is over. There is no window to resolve.');
  for (const seat of orders.keys()) {
    if (!before.seats.has(seat)) throw new RangeError(`The game has no seat ${seat}.`);
  }

  // The copy goes through the canonical bytes. Data outside the bytes cannot change a result.
  const state = cloneState(before);
  const events: GameEvent[] = [];
  const emit = (event: GameEvent): void => {
    events.push(event);
  };
  const dayHashes: Uint8Array[] = [];
  const { calendar } = state;
  const window = calendar.windowIndex;

  emit({ type: 'window-started', day: calendar.dayIndex, window });
  const transfers = applyOrders(state, orders, emit);

  for (let i = 1; i <= days; i++) {
    const day = calendar.dayIndex;
    const context: StepContext = { state, seed, day, emit, map: () => findMap(state.map) };
    emit({ type: 'day-started', day });
    for (const step of DAY_STEPS) step(context);
    advanceDay(calendar);
    if (i === days) {
      calendar.windowIndex += 1;
      for (const { formation, from, seat: to, units } of applyTransfers(state, transfers)) {
        emit({ type: 'formation-transferred', day, formation, from, to, units });
      }
    }
    dayHashes.push(hashState(state));
    emit({ type: 'day-ended', day });
  }

  emit({ type: 'window-ended', day: calendar.dayIndex - 1, window });
  return { state, events, dayHashes };
}

/**
 * Puts the legal orders of all seats into the state, in seat order. Returns the transfers. They
 * take effect after the last day of the window.
 */
function applyOrders(
  state: GameState,
  ordersBySeat: ReadonlyMap<SeatId, Orders>,
  emit: (event: GameEvent) => void,
): Transfer[] {
  const day = state.calendar.dayIndex;
  const legal: Order[] = [];
  const transfers: Transfer[] = [];
  for (const seat of sortedKeys(ordersBySeat)) {
    const orders = ordersBySeat.get(seat)!;
    const issues = new Map(
      validateOrders(state, seat, orders).map((issue) => [issue.index, issue.code]),
    );
    orders.orders.forEach((order, index) => {
      const code = issues.get(index);
      if (code !== undefined) {
        const { type: orderType } = order;
        const [unit, formation] = [orderUnit(order), orderFormation(order)];
        emit({ type: 'order-rejected', day, seat, orderType, unit, formation, code });
      } else if (order.type === OrderType.BattleWeek) {
        state.calendar.nextBattleWeek = true;
        emit({ type: 'battle-week-declared', day, seat });
      } else if (order.type === OrderType.Transfer) transfers.push(order);
      else if (order.type === OrderType.Move) {
        legal.push({ ...order, mode: order.mode ?? MarchMode.Tactical });
      } else legal.push(order);
    });
  }

  for (const order of legal) if (order.type === OrderType.Move) keepMinutes(state, order);
  state.standing = mergeStanding(state.standing, legal);
  for (const order of legal) {
    switch (order.type) {
      case OrderType.Move: {
        const { unit, path, mode = MarchMode.Tactical } = order;
        emit({ type: 'move-ordered', day, unit, path, mode });
        break;
      }
      case OrderType.Posture: {
        const unit = state.units.get(order.unit)!;
        if (unit.posture !== order.posture) {
          emit({
            type: 'posture-changed',
            day,
            unit: unit.id,
            from: unit.posture,
            to: order.posture,
          });
          unit.posture = order.posture;
        }
        break;
      }
    }
  }
  return transfers;
}

/** A unit keeps its saved minutes only when the new move starts in the same direction. */
function keepMinutes(state: GameState, order: MoveOrder): void {
  if (findMove(state, order.unit)?.path[0] !== order.path[0]) state.marchMinutes.delete(order.unit);
}
