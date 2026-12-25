/**
 * The events of a resolution, in the sequence in which they happened. The UI plays them as the
 * turn replay. Events are not part of the state and have no binary format: each client makes
 * them again when it resolves the window.
 */
import type { Direction } from './hex';
import type { OrderIssueCode, OrderType } from './orders';
import type { Posture, SeatId, UnitId } from './types';

/** `day` is the day index. For an order event it is the first day of the window. */
export type GameEvent =
  | { readonly type: 'window-started'; readonly day: number; readonly window: number }
  /** The order was illegal. It has no effect. */
  | {
      readonly type: 'order-rejected';
      readonly day: number;
      readonly seat: SeatId;
      readonly orderType: OrderType;
      readonly unit: UnitId;
      readonly code: OrderIssueCode;
    }
  /** An empty path means that the seat cancelled the move. */
  | {
      readonly type: 'move-ordered';
      readonly day: number;
      readonly unit: UnitId;
      readonly path: readonly Direction[];
    }
  | {
      readonly type: 'posture-changed';
      readonly day: number;
      readonly unit: UnitId;
      readonly from: Posture;
      readonly to: Posture;
    }
  | { readonly type: 'day-started'; readonly day: number }
  | { readonly type: 'day-ended'; readonly day: number }
  | { readonly type: 'window-ended'; readonly day: number; readonly window: number };
