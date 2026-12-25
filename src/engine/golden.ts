/**
 * The golden record. See docs/rules/00-kernel.md section 10.
 *
 * It plays fixed games and returns plain data. The module uses no Node API, so a browser test
 * can call runGolden() and compare the result with golden.fixture.json.
 */
import { hexCount } from './hex';
import {
  type Order,
  type Orders,
  OrderType,
  encodeOrders,
  orderFormation,
  orderUnit,
} from './orders';
import { marchModes, orderableUnits, planPath } from './planning';
import { resolveWindow } from './resolve';
import { RandomPurpose, draw, drawInt, drawVariance } from './rng';
import { createGame } from './scenario';
import { hashState } from './serialize';
import { testRandom } from './testRandom';
import { buildTestScenario } from './testScenario';
import { makeGame, makeRandomMap, randomUnits } from './testWorld';
import { type GameState, MarchMode, Posture, type SeatId } from './types';

export interface GoldenGame {
  readonly name: string;
  readonly startHash: string;
  /** The encoded orders of each window, in seat order. */
  readonly orders: readonly string[];
  /** One hash for each day-step. */
  readonly dayHashes: readonly string[];
}

export interface GoldenRecord {
  readonly draws: Readonly<Record<string, number>>;
  readonly games: readonly GoldenGame[];
}

export function toHex(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += byte.toString(16).padStart(2, '0');
  return text;
}

/** 32 fixed bytes for window `window`. */
function goldenSeed(window: number): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + window * 31 + 1) & 0xff);
}

/** Three windows. The game sorts the orders by seat (goldenSeat). */
const GOLDEN_WINDOWS: readonly Orders[] = [
  {
    orders: [
      { type: OrderType.Move, unit: 3, path: [0, 0, 0, 5] },
      { type: OrderType.Posture, unit: 3, posture: Posture.Probe },
      { type: OrderType.Move, unit: 106, path: [3, 3, 2, 3, 4, 3, 3], mode: MarchMode.March },
      { type: OrderType.Move, unit: 2, path: [0, 0, 0, 0], mode: MarchMode.Forced },
      { type: OrderType.Transfer, formation: 3, seat: 1 },
      { type: OrderType.Transfer, formation: 103, seat: 6 },
      { type: OrderType.Posture, unit: 107, posture: Posture.Screen },
    ],
  },
  {
    orders: [
      { type: OrderType.Move, unit: 3, path: [] },
      { type: OrderType.Move, unit: 6, path: [0, 1, 0, 1] },
      { type: OrderType.Posture, unit: 102, posture: Posture.HoldAtAllCosts },
    ],
  },
  {
    orders: [
      { type: OrderType.Move, unit: 106, path: [0, 0] },
      { type: OrderType.Posture, unit: 6, posture: Posture.Assault },
      { type: OrderType.BattleWeek },
      { type: OrderType.Posture, unit: 8, posture: Posture.FallBackIfPressed },
    ],
  },
];

/**
 * The seat that sends an order. Seat 0 is a commander-in-chief. An Allied transfer goes to the
 * other one. Some orders are illegal in some games, so the record also covers the refusal.
 */
function goldenSeat(state: GameState, order: Order): SeatId {
  const unit = state.units.get(orderUnit(order));
  if (unit) return unit.owner;
  const side = state.formations.get(orderFormation(order))?.side;
  if (side === undefined) return 0;
  for (const seat of state.seats.values()) {
    if (seat.side === side && seat.commanderInChief) return seat.id;
  }
  return 0;
}

function runGame(seatCount: number, battleWeek: boolean): GoldenGame {
  let state = createGame(buildTestScenario(), { seatCount, battleWeek });
  const startHash = toHex(hashState(state));
  const orders: string[] = [];
  const dayHashes: string[] = [];
  GOLDEN_WINDOWS.forEach((window, index) => {
    const bySeat = new Map<SeatId, Orders>();
    for (const seat of state.seats.keys()) {
      const own = window.orders.filter((order) => goldenSeat(state, order) === seat);
      bySeat.set(seat, { orders: own });
      orders.push(toHex(encodeOrders({ orders: own })));
    }
    const resolution = resolveWindow(state, bySeat, goldenSeed(index));
    dayHashes.push(...resolution.dayHashes.map(toHex));
    state = resolution.state;
  });
  const name = `${seatCount} seats, ${battleWeek ? 'battle week' : 'normal weeks'}`;
  return { name, startHash, orders, dayHashes };
}

/** A crowded game on a random map: contacts, full hexes and draws. */
function runCrowdedGame(): GoldenGame {
  const random = testRandom(11);
  const map = makeRandomMap({ cols: 13, rows: 11 }, random);
  let state = makeGame(map, randomUnits(map, 160, random, true));
  const startHash = toHex(hashState(state));
  const orders: string[] = [];
  const dayHashes: string[] = [];
  const modes = marchModes.map((mode) => mode.id);
  for (let window = 0; window < 2; window++) {
    const bySeat = new Map<SeatId, Orders>();
    for (const seat of state.seats.keys()) {
      const moves = orderableUnits(state, seat).flatMap((unit): Order[] => {
        const mode = modes[random(0, modes.length - 1)]!;
        const goal = random(0, hexCount(map) - 1);
        const plan = planPath(state, unit, state.units.get(unit)!.hex, goal, mode);
        return plan ? [{ type: OrderType.Move, unit, path: plan.path, mode }] : [];
      });
      bySeat.set(seat, { orders: moves });
      orders.push(toHex(encodeOrders({ orders: moves })));
    }
    const resolution = resolveWindow(state, bySeat, goldenSeed(window));
    dayHashes.push(...resolution.dayHashes.map(toHex));
    state = resolution.state;
  }
  return { name: 'crowded random map', startHash, orders, dayHashes };
}

export function runGolden(): GoldenRecord {
  const seed = goldenSeed(0);
  const purpose = RandomPurpose.KernelTest;
  return {
    draws: {
      'draw day 0': draw(seed, 0, purpose),
      'draw day 1 id 7': draw(seed, 1, purpose, 7),
      'draw day 1 ids 7 8 9': draw(seed, 1, purpose, 7, 8, 9),
      'drawInt day 2 id 3, 1 to 1000': drawInt(seed, 2, purpose, [3], 1, 1000),
      'drawVariance day 2 id 3, 30': drawVariance(seed, 2, purpose, [3], 30),
    },
    games: [runGame(2, false), runGame(3, false), runGame(10, true), runCrowdedGame()],
  };
}
