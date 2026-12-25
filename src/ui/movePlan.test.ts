import { describe, expect, it } from 'vitest';
import { MovePlan, arrival, commonReach } from './movePlan';
import type { Planner, Route } from './planning';

/** A line of hexes 0 to 20. A step goes to the next number. Unit 2 cannot pass hex 10. */
function fakePlanner(log: string[] = []): Planner {
  const last = (unit: number) => (unit === 2 ? 10 : 20);
  return {
    reachable: (unit, mode) =>
      Promise.resolve(
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
          .filter((index) => index <= last(unit))
          .map((index) => ({ index, days: Math.ceil(index / (2 * mode)) })),
      ),
    route: ({ unit, path, to, mode }): Promise<Route | null> => {
      log.push(`${unit}:${path.length}>${to}`);
      if (to > last(unit)) return Promise.resolve(null);
      const steps = Math.abs(to - path.length);
      const full = [...path, ...Array<0>(steps).fill(0)];
      return Promise.resolve({ path: full, days: Math.ceil(full.length / (2 * mode)) });
    },
    review: () => Promise.resolve([]),
  };
}

describe('the move plan', () => {
  it('shows the reach of the march mode', async () => {
    const plan = new MovePlan(fakePlanner(), [1], 1, () => undefined);
    await plan.settled();
    expect(plan.state.reach!.get(12)).toBe(6);
    plan.setMode(2);
    await plan.settled();
    expect(plan.state.reach!.get(12)).toBe(3);
  });

  it('adds waypoints, takes the last one back, and clears the path', async () => {
    const plan = new MovePlan(fakePlanner(), [1], 1, () => undefined);
    await plan.add(3);
    await plan.add(7);
    expect(plan.state.waypoints).toEqual([3, 7]);
    expect(plan.state.planned!.get(1)!.path).toHaveLength(7);
    expect(arrival(plan.state.planned)).toBe(4);
    plan.undo();
    await plan.settled();
    expect(plan.state.waypoints).toEqual([3]);
    expect(plan.state.planned!.get(1)!.path).toHaveLength(3);
    plan.clear();
    await plan.settled();
    expect(plan.state).toMatchObject({ waypoints: [], planned: null });
  });

  it('asks only for the newest hex while the pointer moves', async () => {
    const log: string[] = [];
    const plan = new MovePlan(fakePlanner(log), [1], 1, () => undefined);
    await plan.settled();
    for (const hex of [1, 2, 3, 4, 5, 6]) plan.aim(hex);
    await plan.settled();
    expect(log).toEqual(['1:0>6']);
    expect(plan.state).toMatchObject({ target: 6 });
    expect(plan.state.preview!.get(1)!.path).toHaveLength(6);
    plan.aim(null);
    expect(plan.state.preview).toBeNull();
  });

  it('keeps the waypoints when the march mode changes', async () => {
    const plan = new MovePlan(fakePlanner(), [1], 1, () => undefined);
    await plan.add(8);
    plan.setMode(2);
    await plan.settled();
    expect(plan.state.waypoints).toEqual([8]);
    expect(arrival(plan.state.planned)).toBe(2);
  });

  it('refuses a hex that no unit can enter', async () => {
    const plan = new MovePlan(fakePlanner(), [1], 1, () => undefined);
    expect(await plan.add(99)).toBe(false);
    expect(plan.state.waypoints).toEqual([]);
    expect(plan.state.error).toMatch(/No path/);
    expect(await plan.add(4)).toBe(true);
    expect(plan.state.error).toBeNull();
  });

  it('moves a group, and marks the unit that cannot follow', async () => {
    const plan = new MovePlan(fakePlanner(), [1, 2], 1, () => undefined);
    await plan.settled();
    expect(plan.state.reach!.has(11)).toBe(false);
    await plan.add(12);
    expect(plan.state.planned!.get(1)!.path).toHaveLength(12);
    expect(plan.state.planned!.get(2)).toBeNull();
    // A unit without a path stays without a path.
    await plan.add(8);
    expect(plan.state.planned!.get(2)).toBeNull();
  });

  it('shows an engine error and continues', async () => {
    const planner = fakePlanner();
    let broken = true;
    const plan = new MovePlan(
      {
        ...planner,
        route: (request) =>
          broken ? Promise.reject(new Error('The engine stopped.')) : planner.route(request),
      },
      [1],
      1,
      () => undefined,
    );
    expect(await plan.add(3)).toBe(false);
    expect(plan.state.error).toBe('The engine stopped.');
    broken = false;
    expect(await plan.add(3)).toBe(true);
  });

  it('says nothing after it closed', async () => {
    let calls = 0;
    const plan = new MovePlan(fakePlanner(), [1], 1, () => calls++);
    plan.close();
    const before = calls;
    await plan.settled();
    expect(calls).toBe(before);
  });
});

describe('the reach of a group', () => {
  it('takes the hexes that all units can enter, with the last arrival', () => {
    const reach = commonReach([
      [
        { index: 1, days: 1 },
        { index: 2, days: 1 },
      ],
      [
        { index: 2, days: 3 },
        { index: 5, days: 1 },
      ],
    ]);
    expect([...reach]).toEqual([[2, 3]]);
    expect(commonReach([]).size).toBe(0);
  });
});
