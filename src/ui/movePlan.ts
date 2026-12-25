import type { MarchMode, UnitId } from '../engine/index';
import type { Planner, Route } from './planning';

/** The move that the player draws now. One stage holds one path for each unit. */
export type Stage = ReadonlyMap<UnitId, Route | null>;

export interface MoveState {
  readonly units: readonly UnitId[];
  readonly mode: MarchMode;
  /** Hex indexes that the player selected, in sequence. */
  readonly waypoints: readonly number[];
  /** Paths to the last waypoint. Null before the first waypoint. */
  readonly planned: Stage | null;
  /** Hex under the pointer, the finger or the cursor, and the paths to it. */
  readonly target: number | null;
  readonly preview: Stage | null;
  /** Hexes that all units can enter in the window, with the day when the last unit arrives. */
  readonly reach: ReadonlyMap<number, number> | null;
  readonly error: string | null;
}

/**
 * Asks the engine for paths while the player selects the hexes of a move. Answers come later than
 * the questions, so each answer checks that its question is still the newest one.
 */
export class MovePlan {
  state: MoveState;
  private readonly planner: Planner;
  private readonly changed: () => void;
  private stages: Stage[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private modeRun = 0;
  private hoverBusy = false;
  private closed = false;

  constructor(planner: Planner, units: readonly UnitId[], mode: MarchMode, changed: () => void) {
    this.planner = planner;
    this.changed = changed;
    this.state = {
      units,
      mode,
      waypoints: [],
      planned: null,
      target: null,
      preview: null,
      reach: null,
      error: null,
    };
    this.setMode(mode);
  }

  close(): void {
    this.closed = true;
  }

  /** Resolves when all questions have an answer. */
  async settled(): Promise<void> {
    for (let queue; queue !== this.queue;) {
      queue = this.queue;
      await queue;
    }
  }

  /** Changes the march mode. The waypoints stay and get new paths. */
  setMode(mode: MarchMode): void {
    const run = ++this.modeRun;
    this.set({ mode, reach: null, preview: null, error: null });
    void this.enqueue(async () => {
      const lists = await Promise.all(
        this.state.units.map((unit) => this.planner.reachable(unit, mode)),
      );
      if (run === this.modeRun) this.set({ reach: commonReach(lists) });
    });
    void this.enqueue(async () => {
      if (run !== this.modeRun) return;
      const { waypoints } = this.state;
      this.stages = [];
      for (const hex of waypoints) this.stages.push(await this.extend(this.stages.at(-1), hex));
      if (run === this.modeRun) this.set({ planned: this.stages.at(-1) ?? null });
    });
  }

  /** Previews the path to a hex. Null takes the preview away. */
  aim(hex: number | null): void {
    if (hex === this.state.target) return;
    this.set({ target: hex, ...(hex === null ? { preview: null } : {}) });
    if (hex === null || this.hoverBusy) return;
    this.hoverBusy = true;
    void this.enqueue(
      async () => {
        // The pointer can cross many hexes during one answer. Only the newest hex counts.
        for (let asked: number | null = null; asked !== this.state.target;) {
          asked = this.state.target;
          if (asked === null || asked === this.state.waypoints.at(-1)) {
            this.set({ preview: null });
            continue;
          }
          const preview = await this.extend(this.stages.at(-1), asked);
          if (asked === this.state.target) this.set({ preview });
        }
      },
      () => {
        this.hoverBusy = false;
      },
    );
  }

  /** Adds a waypoint. A hex that no unit can reach gives an error and changes nothing. */
  add(hex: number): Promise<boolean> {
    return this.enqueue(async () => {
      if (hex === this.state.waypoints.at(-1)) return false;
      const stage = await this.extend(this.stages.at(-1), hex);
      if ([...stage.values()].every((route) => route === null)) {
        this.set({ error: 'No path goes to this hex. Select a different hex.' });
        return false;
      }
      this.stages.push(stage);
      this.set({
        waypoints: [...this.state.waypoints, hex],
        planned: stage,
        target: null,
        preview: null,
        error: null,
      });
      return true;
    });
  }

  undo(): void {
    void this.enqueue(() => {
      this.stages.pop();
      this.set({
        waypoints: this.state.waypoints.slice(0, -1),
        planned: this.stages.at(-1) ?? null,
        target: null,
        preview: null,
        error: null,
      });
      return Promise.resolve();
    });
  }

  clear(): void {
    void this.enqueue(() => {
      this.stages = [];
      this.set({ waypoints: [], planned: null, target: null, preview: null, error: null });
      return Promise.resolve();
    });
  }

  /** The next paths of all units. A unit that lost its path has no next path. */
  private async extend(from: Stage | undefined, to: number): Promise<Stage> {
    const { units, mode } = this.state;
    const routes = await Promise.all(
      units.map(async (unit) => {
        const before = from?.get(unit);
        return before === null
          ? null
          : this.planner.route({ unit, mode, path: before?.path ?? [], to });
      }),
    );
    return new Map(units.map((unit, at) => [unit, routes[at] ?? null]));
  }

  private enqueue<T>(work: () => Promise<T>, always?: () => void): Promise<T | false> {
    const next = this.queue.then(async () => {
      try {
        return await work();
      } catch (error) {
        this.set({ error: error instanceof Error ? error.message : String(error) });
        return false;
      } finally {
        always?.();
      }
    });
    this.queue = next;
    return next;
  }

  private set(change: Partial<MoveState>): void {
    this.state = { ...this.state, ...change };
    if (!this.closed) this.changed();
  }
}

/** The hexes in all lists. A group arrives with its last unit. */
export function commonReach(
  lists: readonly (readonly { readonly index: number; readonly days: number }[])[],
): Map<number, number> {
  const [first = [], ...others] = lists;
  let common = new Map(first.map(({ index, days }) => [index, days]));
  for (const list of others) {
    const next = new Map<number, number>();
    for (const { index, days } of list) {
      const before = common.get(index);
      if (before !== undefined) next.set(index, Math.max(before, days));
    }
    common = next;
  }
  return common;
}

/** The day when the last unit of a stage arrives, or null. */
export function arrival(stage: Stage | null): number | null {
  const days = [...(stage?.values() ?? [])].flatMap((route) => (route ? [route.days] : []));
  return days.length === 0 ? null : Math.max(...days);
}
