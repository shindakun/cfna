import {
  type GameState,
  NO_ORDERS,
  type Orders,
  RULES_VERSION,
  type Scenario,
  Side,
  buildTestScenario,
  createGame,
  decodeOrders,
  deserialize,
  hashState,
  parseScenario,
  resolveWindow,
  serialize,
  windowLength,
} from '../engine/index';
import type { GameSetup, RulesPort, RulesState, SeatSpec, WindowInput } from '../proto/index';

import { decodeEngineOptions } from './engineOptions';

/** The scenario files of the build. The first one is the default of a new game. */
const FILES = import.meta.glob<unknown>('../../data/scenarios/*.json', {
  eager: true,
  import: 'default',
});

/** The rules engine behind the mail protocol. See docs/rules/14-ui.md section 3. */

/** Id of the small scenario with an invented map. */
export const TEST_SCENARIO = 'test';

let scenarios: readonly Scenario[] | null = null;

/** The scenarios of this build. The first call also registers the map of the test scenario. */
export function allScenarios(): readonly Scenario[] {
  return (scenarios ??= [...Object.values(FILES).map(parseScenario), buildTestScenario()]);
}

/** The engine uses numbers for the sides. The protocol uses names. */
export function protoSide(side: Side): SeatSpec['side'] {
  return side === Side.Axis ? 'axis' : 'allies';
}

/**
 * Builds the first state. The seats of the invite must agree with the seat list of the scenario,
 * because the protocol reads the sides from the invite and the engine reads them from the list.
 */
export function initialState(setup: GameSetup): GameState {
  const scenario = allScenarios().find((item) => item.id === setup.scenarioId);
  if (!scenario) throw new Error(`This build does not have the scenario "${setup.scenarioId}".`);
  const state = createGame(scenario, {
    seatCount: setup.seats.length,
    ...decodeEngineOptions(setup.engineOptions),
  });
  setup.seats.forEach((spec, id) => {
    const seat = state.seats.get(id);
    if (seat?.commanderInChief !== spec.commander || protoSide(seat.side) !== spec.side) {
      throw new Error(`Seat ${id + 1} of the invite does not agree with the scenario.`);
    }
  });
  return state;
}

/**
 * Decodes the orders of one seat. A player can sign any bytes. Bytes that do not decode count as
 * no orders, on each client. Standing orders have no bytes.
 */
export function ordersFromBytes(bytes: Uint8Array): Orders {
  if (bytes.length === 0) return NO_ORDERS;
  try {
    return decodeOrders(bytes);
  } catch {
    // The decoder is deterministic, so each client drops the same bytes.
    return NO_ORDERS;
  }
}

/** `over` ends the game for the mail protocol. The engine refuses a window after the last day. */
export function pack(state: GameState): RulesState {
  return { state: serialize(state), hash: hashState(state), over: isOver(state) };
}

/** True when the engine has no more days to resolve. */
export function isOver(state: GameState): boolean {
  return windowLength(state.calendar) <= 0;
}

/** The orders of all seats of a window, as the engine takes them. */
export function windowOrders(input: WindowInput): Map<number, Orders> {
  return new Map(
    [...input.orders].map(([seat, item]) => [seat, ordersFromBytes(item.orders)] as const),
  );
}

/** The engine on the thread of the caller. The app uses the worker (engineHost.ts). */
export const engineRules: RulesPort = {
  initial: (setup) => pack(initialState(setup)),
  resolve(input) {
    const before = deserialize(input.state);
    if (before.calendar.windowIndex !== input.window) {
      throw new Error(
        `The state is for window ${before.calendar.windowIndex}, not ${input.window}.`,
      );
    }
    return pack(resolveWindow(before, windowOrders(input), input.seed).state);
  },
};

export { RULES_VERSION };
