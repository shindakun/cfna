import { beforeAll, describe, expect, it } from 'vitest';
import {
  MarchMode,
  type Order,
  OrderType,
  Side,
  decodeMap,
  encodeOrders,
  indexToAxial,
  distance,
} from '../engine/index';
import type { GameSetup, RulesState, WindowInput } from '../proto/index';
import { MovePlan, arrival } from '../ui/movePlan';
import { pathHexes } from '../ui/orders';
import type { Planner } from '../ui/planning';
import { Replay, sceneSide } from '../ui/replay';
import type { ReplayData } from '../ui/replay';
import { handleRequest } from './engineHandler';
import type { EngineCall, EngineCalls } from './engineProtocol';
import { protoSide, allScenarios } from './rulesPort';
import { buildSprites } from './sprites';

/** The order screen and the replay against the real engine, on the frontier scenario. */

// The browser has no file system, so the types of the page do not know it.
const moduleName: string = 'node:fs';
const { readFileSync } = (await import(moduleName)) as {
  readFileSync: (path: string) => Uint8Array;
};
const mapFile = new Uint8Array(readFileSync('public/map/theatre.bin'));
const grid = decodeMap(mapFile);

async function call<K extends EngineCall>(
  name: K,
  argument: EngineCalls[K]['argument'],
): Promise<EngineCalls[K]['result']> {
  const response = await handleRequest({ id: 1, call: name, argument } as never);
  if ('error' in response) throw new Error(String(response.error));
  return (response as { result: EngineCalls[K]['result'] }).result;
}

function setup(seatCount: number): GameSetup {
  const scenario = allScenarios().find((item) => item.id === 'm3-frontier')!;
  const seats = scenario.seatLists.find((list) => list.length === seatCount)!;
  return {
    gameName: 'Orders',
    scenarioId: scenario.id,
    proxyWaitHours: 48,
    soleSideStanding: false,
    engineOptions: new Uint8Array(0),
    seats: seats.map((seat, id) => ({
      side: protoSide(seat.side),
      commander: seat.commanderInChief,
      command: `Seat ${id}`,
    })),
  };
}

const input = (state: RulesState, orders: Record<number, Order[]>): WindowInput => ({
  window: 0,
  state: state.state,
  seed: new Uint8Array(32),
  orders: new Map(
    [0, 1, 2].map((seat) => [
      seat,
      { source: 'own', orders: encodeOrders({ orders: orders[seat] ?? [] }) },
    ]),
  ),
});

let start: RulesState;
let planner: Planner;
beforeAll(async () => {
  await call('registerMap', mapFile.slice());
  start = await call('initial', setup(3));
  const at = { state: start.state, key: 'start' };
  planner = {
    reachable: (unit, mode) => call('reachable', { at, unit, mode }),
    route: (request) => call('route', { at, request }),
    review: (seat, orders) => call('review', { at, seat, orders }),
  };
});

const index = (col: number, row: number): number => row * grid.cols + col;
const INFANTRY = 3; // 1st Axis Infantry Battalion, at Bardia (152.80).

describe('the move plan with the real engine', () => {
  it('joins the paths of waypoints and gives the arrival of the full path', async () => {
    const plan = new MovePlan(planner, [INFANTRY], MarchMode.Tactical, () => undefined);
    await plan.settled();
    const { reach } = plan.state;
    expect(reach!.size).toBeGreaterThan(20);
    expect(await plan.add(index(150, 80))).toBe(true);
    const first = arrival(plan.state.planned)!;
    expect(first).toBe(reach!.get(index(150, 80)));
    expect(await plan.add(index(150, 82))).toBe(true);
    const route = plan.state.planned!.get(INFANTRY)!;
    const hexes = pathHexes(grid, index(152, 80), route.path);
    expect(hexes).toContain(index(150, 80));
    expect(hexes.at(-1)).toBe(index(150, 82));
    expect(route.days).toBeGreaterThan(first);

    const order: Order = {
      type: OrderType.Move,
      unit: INFANTRY,
      path: route.path,
      mode: MarchMode.Tactical,
    };
    expect(await planner.review(0, [order])).toEqual([{ order, issue: null, days: route.days }]);
  });

  it('refuses the sea and explains an order of a different seat', async () => {
    const plan = new MovePlan(planner, [INFANTRY], MarchMode.March, () => undefined);
    expect(await plan.add(index(156, 76))).toBe(false);
    expect(plan.state.error).toMatch(/No path/);
    const [answer] = await planner.review(1, [{ type: OrderType.Move, unit: INFANTRY, path: [3] }]);
    expect(answer!.issue).toBe('Another seat commands this unit.');
  });
});

describe('the replay with the real engine', () => {
  // The 1st Allied Reconnaissance Battalion is at 152.83. It goes to the east.
  const RECON = 114;
  let axis: ReplayData;
  let allies: ReplayData;
  let next: RulesState;
  let moves: Record<number, Order[]>;
  beforeAll(async () => {
    const at = { state: start.state, key: 'start' };
    const march = async (unit: number, to: number): Promise<Order> => {
      const mode = MarchMode.Tactical;
      const route = await call('route', { at, request: { unit, mode, path: [], to } });
      return { type: OrderType.Move, unit, path: route!.path, mode };
    };
    moves = {
      0: [await march(INFANTRY, index(149, 80))],
      1: [await march(RECON, index(157, 84))],
    };
    next = await call('resolve', input(start, moves));
    axis = await call('replay', { input: input(start, moves), side: Side.Axis });
    allies = await call('replay', { input: input(start, moves), side: Side.Allies });
  });

  it('ends at the position that the game has', async () => {
    const replay = new Replay(axis, (hex) => `hex ${hex}`);
    const { positions } = replay.scene(replay.frames.length - 1);
    const view = await call('view', { state: next.state, side: Side.Axis });
    for (const unit of view.side.units) expect(positions.get(unit.id)).toBe(unit.hex);
    expect(positions.get(INFANTRY)).toBe(index(149, 80));
    const known = view.side.enemyContacts.map((item) => [item.unit, item.hex]);
    expect([...positions].filter(([unit]) => !replay.isOwn(unit))).toEqual(known);
    expect(replay.scene(replay.frames.length - 1).control).toEqual(view.side.control);
  });

  it('steps by day, and moves one hex in each frame', () => {
    const replay = new Replay(axis, (hex) => `hex ${hex}`);
    expect(replay.days).toBe(7);
    let before = replay.scene(-1).positions;
    for (let at = 0; at < replay.frames.length; at++) {
      const now = replay.scene(at).positions;
      for (const { unit } of replay.frames[at]!.moves) {
        const away = distance(
          indexToAxial(grid, before.get(unit)!),
          indexToAxial(grid, now.get(unit)!),
        );
        expect(away).toBe(1);
      }
      before = now;
    }
    const first = replay.stepDay(-1, 1);
    expect(replay.frames[first]!.day).toBe(1);
    expect(replay.stepDay(first, -1)).toBe(-1);
    const lines = replay.frames.flatMap((frame) => frame.lines.map((line) => line.text));
    expect(lines.some((line) => line.includes('1st Axis Infantry Battalion'))).toBe(true);
  });

  it('gives no hidden enemy unit to the page', () => {
    // No axis unit is next to an allied unit at the start, so the axis knows nothing.
    expect(axis.before.side.enemyContacts).toEqual([]);
    const seen = new Set(axis.contacts.map((contact) => contact.unit));
    const text = JSON.stringify(axis);
    expect(text).not.toContain('Allied Reconnaissance');
    for (const event of axis.events) {
      if ('unit' in event && event.unit > 100) expect(seen).toContain(event.unit);
      if (event.type === 'control-changed') expect(event.unit).toBe(0);
    }
    expect(seen.size).toBeLessThan(15);
    // The reconnaissance unit of the allies sees 2 hexes, so the allies know axis units.
    expect(allies.before.side.enemyContacts.map((item) => item.unit)).toEqual([4, 5]);
    const replay = new Replay(allies, String);
    const sprites = buildSprites(sceneSide(replay, replay.scene(-1)), grid, 1);
    const enemies = sprites.filter((sprite) => sprite.relation === 'enemy');
    expect(enemies.map((sprite) => sprite.id)).toEqual([4, 5]);
    expect(enemies[0]).toMatchObject({ kind: 'infantry', nation: 'it', label: '?' });
  });
});

it('supports 2 to 10 seats on the frontier', async () => {
  const scenarios = await call('scenarios', null);
  const frontier = scenarios.find((item) => !item.invented)!;
  expect(frontier.seatLists.map((list) => list.length)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const list of frontier.seatLists) {
    for (const seat of list) expect(seat.commands.length).toBeGreaterThan(0);
  }
  await expect(call('initial', setup(10))).resolves.toMatchObject({ over: false });
});
