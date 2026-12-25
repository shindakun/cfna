/**
 * The day-step sequence of design section 8.5. See docs/rules/00-kernel.md section 9.
 *
 * Each step is a function of the step context. A step changes only `context.state` and adds
 * events with `context.emit`.
 */
import type { GameEvent } from './events';
import type { TheatreMap } from './map';
import { moveUnits } from './movement';
import type { GameState } from './types';

export interface StepContext {
  /** The working state. Steps change it in place. */
  readonly state: GameState;
  /** The seed of the window. Give it to the draw functions of rng.ts. */
  readonly seed: Uint8Array;
  /** The day index that the step resolves. */
  readonly day: number;
  /** The static map. Throws when the app did not register it. */
  map(): TheatreMap;
  emit(event: GameEvent): void;
}

export type DayStep = (context: StepContext) => void;

/** Step 1. No rules yet. M6 adds them. */
export function weather(): void {}

/** Step 2: reconnaissance, then air combat, then strikes. */
export function air(context: StepContext): void {
  for (const part of AIR_PARTS) part(context);
}

/** Step 2, part 1. No rules yet. M7 adds them. */
export function airReconnaissance(): void {}

/** Step 2, part 2. No rules yet. M7 adds them. */
export function airCombat(): void {}

/** Step 2, part 3. No rules yet. M7 adds them. */
export function airStrikes(): void {}

const AIR_PARTS: readonly DayStep[] = [airReconnaissance, airCombat, airStrikes];

/** Step 3: convoy movement, interdiction, port unloading. No rules yet. M8 adds them. */
export function sea(): void {}

/** Step 4. No rules yet. M5 adds them. */
export function supplyDistribution(): void {}

/** Step 5: ground movement in 4 pulses. Rules file 03. */
export function groundMovement(context: StepContext): void {
  moveUnits(context);
}

/** Step 6. No rules yet. M4 adds them. */
export function reserveReaction(): void {}

/** Step 7. No rules yet. M4 adds them. */
export function combat(): void {}

/** Step 8: retreat, pursuit, capture. No rules yet. M4 adds them. */
export function retreatAndPursuit(): void {}

/**
 * Step 9: consumption, wastage, breakdown, repair, fatigue, recovery. No rules yet. M4, M5 and
 * M6 add them.
 */
export function upkeep(): void {}

/** Step 10. No rules yet. M6 adds them. */
export function engineering(): void {}

/** Steps 1 to 10 in sequence. Step 11, the state hash, is in resolve.ts. */
export const DAY_STEPS: readonly DayStep[] = [
  weather,
  air,
  sea,
  supplyDistribution,
  groundMovement,
  reserveReaction,
  combat,
  retreatAndPursuit,
  upkeep,
  engineering,
];
