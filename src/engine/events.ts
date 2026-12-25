/**
 * The events of a resolution, in the sequence in which they happened. The UI plays them as the
 * turn replay. Events are not part of the state and have no binary format: each client makes
 * them again when it resolves the window.
 */
import type { Direction } from './hex';
import type { OrderIssueCode, OrderType } from './orders';
import type { FormationId, MarchMode, Posture, SeatId, Side, UnitId } from './types';

/** Why a unit stopped for the day. docs/rules/03-movement.md sections 5 and 6. */
export type MoveStopReason = 'contact' | 'enemy-in-path' | 'meeting' | 'enemy-zone';

/** The time of a movement event. Rules file 03 section 1. */
interface BeatTime {
  readonly day: number;
  /** 0 to 3. */
  readonly pulse: number;
  /** 0 to 5. */
  readonly beat: number;
}

/** `day` is the day index. For an order event it is the first day of the window. */
export type GameEvent =
  | { readonly type: 'window-started'; readonly day: number; readonly window: number }
  /** The order was illegal. It has no effect. */
  | {
      readonly type: 'order-rejected';
      readonly day: number;
      readonly seat: SeatId;
      readonly orderType: OrderType;
      /** 0 when the order is not about a unit. */
      readonly unit: UnitId;
      /** The formation of a transfer, or 0. */
      readonly formation: FormationId;
      readonly code: OrderIssueCode;
    }
  /** An empty path means that the seat cancelled the move. */
  | {
      readonly type: 'move-ordered';
      readonly day: number;
      readonly unit: UnitId;
      readonly path: readonly Direction[];
      readonly mode: MarchMode;
    }
  /** The next week is a battle week. */
  | { readonly type: 'battle-week-declared'; readonly day: number; readonly seat: SeatId }
  | {
      readonly type: 'posture-changed';
      readonly day: number;
      readonly unit: UnitId;
      readonly from: Posture;
      readonly to: Posture;
    }
  | { readonly type: 'day-started'; readonly day: number }
  | (BeatTime & {
      readonly type: 'unit-moved';
      readonly unit: UnitId;
      readonly from: number;
      readonly to: number;
      readonly mode: MarchMode;
    })
  /** A moving unit met enemy units. M4 starts combat from it. */
  | (BeatTime & {
      readonly type: 'contact';
      readonly unit: UnitId;
      readonly hex: number;
      readonly mode: MarchMode;
      /** Ascending unit ids. */
      readonly enemies: readonly UnitId[];
    })
  /** The unit stays in `hex` for the rest of the day. `toward` is the hex that it wanted. */
  | (BeatTime & {
      readonly type: 'move-stopped';
      readonly unit: UnitId;
      readonly hex: number;
      readonly toward: number;
      readonly reason: MoveStopReason;
    })
  /** The unit waits for room and tries again in the next beat. */
  | (BeatTime & {
      readonly type: 'move-delayed';
      readonly unit: UnitId;
      readonly hex: number;
      readonly toward: number;
      readonly reason: 'stacking';
    })
  | (BeatTime & { readonly type: 'move-completed'; readonly unit: UnitId; readonly hex: number })
  | (BeatTime & {
      readonly type: 'move-cancelled';
      readonly unit: UnitId;
      readonly hex: number;
      readonly reason: 'illegal-step' | 'off-map';
    })
  | (BeatTime & {
      readonly type: 'control-changed';
      /** 0 when no side had the hexes. */
      readonly from: Side | 0;
      readonly to: Side;
      readonly hexes: readonly number[];
      /** The unit that entered the hex, or 0 for the change after the pulses. */
      readonly unit: UnitId;
    })
  /** `side` sees an enemy unit that is new, in a new hex, or now identified. */
  | (BeatTime & {
      readonly type: 'unit-sighted';
      readonly side: Side;
      readonly unit: UnitId;
      readonly hex: number;
      readonly identified: boolean;
    })
  /** `side` sees the last known hex of an enemy unit, and the unit is not there. */
  | (BeatTime & {
      readonly type: 'contact-lost';
      readonly side: Side;
      readonly unit: UnitId;
      readonly hex: number;
    })
  /** The seat `to` gives orders to the units from the next window on. */
  | {
      readonly type: 'formation-transferred';
      readonly day: number;
      readonly formation: FormationId;
      readonly from: SeatId;
      readonly to: SeatId;
      readonly units: readonly UnitId[];
    }
  | { readonly type: 'day-ended'; readonly day: number }
  | { readonly type: 'window-ended'; readonly day: number; readonly window: number };
