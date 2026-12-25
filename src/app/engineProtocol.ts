import type { GameEvent, Side } from '../engine/index';
import type { GameSetup, RulesState, WindowInput } from '../proto/index';
import type { GameView, ScenarioInfo } from '../ui/model';

/** The messages between the page and the engine worker. See docs/rules/14-ui.md section 3. */

export interface ResolvedState extends RulesState {
  readonly events: readonly GameEvent[];
}

/** Each call of the engine: its argument and its result. */
export interface EngineCalls {
  /** Registers a map file. The result is the SHA-256 of the file. */
  registerMap: { argument: Uint8Array; result: Uint8Array };
  scenarios: { argument: null; result: readonly ScenarioInfo[] };
  initial: { argument: GameSetup; result: RulesState };
  resolve: { argument: WindowInput; result: ResolvedState };
  view: { argument: { readonly state: Uint8Array; readonly side: Side }; result: GameView };
  /** The file of the map that a state uses. */
  mapFile: { argument: Uint8Array; result: Uint8Array };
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
