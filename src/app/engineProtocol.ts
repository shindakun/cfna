import type { MarchMode, Order, ReachableHex, SeatId, Side, UnitId } from '../engine/index';
import type { GameSetup, RulesState, SignatureCheck, WindowInput } from '../proto/index';
import type { GameView, ScenarioInfo } from '../ui/model';
import type { ReviewedOrder, Route, RouteRequest } from '../ui/planning';
import type { Ending, ReplayData } from '../ui/replay';

/** The messages between the page and the engine worker. See docs/rules/14-ui.md section 3. */

/** A state and its hash in hex. The worker keeps the decoded state of the last few keys. */
export interface Position {
  readonly state: Uint8Array;
  readonly key: string;
}

/** Each call of the engine: its argument and its result. */
export interface EngineCalls {
  /** Registers a map file. The result is the SHA-256 of the file. */
  registerMap: { argument: Uint8Array; result: Uint8Array };
  scenarios: { argument: null; result: readonly ScenarioInfo[] };
  initial: { argument: GameSetup; result: RulesState };
  resolve: { argument: WindowInput; result: RulesState };
  view: { argument: { readonly state: Uint8Array; readonly side: Side }; result: GameView };
  /** The file of the map that a state uses. */
  mapFile: { argument: Uint8Array; result: Uint8Array };
  encodeOrders: { argument: readonly Order[]; result: Uint8Array };
  decodeOrders: { argument: Uint8Array; result: readonly Order[] };
  reachable: {
    argument: { readonly at: Position; readonly unit: UnitId; readonly mode: MarchMode };
    result: readonly ReachableHex[];
  };
  route: {
    argument: { readonly at: Position; readonly request: RouteRequest };
    result: Route | null;
  };
  review: {
    argument: { readonly at: Position; readonly seat: SeatId; readonly orders: readonly Order[] };
    result: readonly ReviewedOrder[];
  };
  /** Resolves a closed window again and gives what one side saw. */
  replay: {
    argument: { readonly input: WindowInput; readonly side: Side };
    result: ReplayData;
  };
  /** Checks signatures. The worker keeps this work off the page thread. */
  verify: { argument: readonly SignatureCheck[]; result: readonly boolean[] };
  ending: { argument: Uint8Array; result: Ending | null };
}

export type EngineCall = keyof EngineCalls;

export type EngineRequest = {
  [K in EngineCall]: {
    readonly id: number;
    readonly call: K;
    readonly argument: EngineCalls[K]['argument'];
  };
}[EngineCall];

export type EngineResponse =
  | { readonly id: number; readonly ok: true; readonly result: EngineCalls[EngineCall]['result'] }
  | { readonly id: number; readonly ok: false; readonly error: string };
