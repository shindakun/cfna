import type { OrderSource } from './crypto';
import type { GameSetup, SeatId } from './messages';

/** A game state as the rules engine writes it. The protocol does not read the bytes. */
export interface RulesState {
  readonly state: Uint8Array;
  /** SHA-256 of the canonical state, 32 bytes. */
  readonly hash: Uint8Array;
  /**
   * True when the game ended with this state. The session then opens no new window. It must be a pure
   * function of the state, because each client must stop at the same window.
   */
  readonly over?: boolean;
}

export interface SeatOrders {
  readonly source: OrderSource;
  /** Changes only. Empty bytes keep all standing orders. */
  readonly orders: Uint8Array;
}

export interface WindowInput {
  readonly window: number;
  readonly state: Uint8Array;
  readonly orders: ReadonlyMap<SeatId, SeatOrders>;
  readonly seed: Uint8Array;
}

/**
 * The rules engine, as the protocol sees it. Each method must be a pure function of its input.
 * `resolve` must accept any order bytes. It must ignore bad orders in the same way on each client.
 */
export interface RulesPort {
  initial(setup: GameSetup): RulesState | Promise<RulesState>;
  resolve(input: WindowInput): RulesState | Promise<RulesState>;
}
