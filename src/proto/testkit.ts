import { sha256 } from '@noble/hashes/sha2.js';
import { ByteWriter, utf8 } from './bytes';
import type { RandomBytes } from './crypto';
import type { GameSetup, SeatId, SeatSpec, SignedMessage } from './messages';
import type { RulesPort } from './rules';
import { Session } from './session';
import type { ClientPorts, Report } from './session';

/** Test helpers. The app does not import this file. */

export const TEST_RULES_VERSION = 7;

/** A seeded generator for repeatable tests. It is not secure. */
export function testRandom(label: string): RandomBytes {
  let counter = 0;
  return (length) => {
    const out = new Uint8Array(length);
    for (let at = 0; at < length; at += 32) {
      const block = sha256(utf8(`${label}/${counter++}`));
      out.set(block.subarray(0, Math.min(32, length - at)), at);
    }
    return out;
  };
}

export function shuffle<T>(items: readonly T[], random: RandomBytes): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const [low = 0, high = 0] = random(2);
    const j = (low + high * 256) % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** A stub engine. The new state is a hash of all inputs, so any difference shows. */
export const stubRules: RulesPort = {
  initial(setup) {
    const state = utf8(`initial/${setup.scenarioId}/${setup.seats.length}`);
    return { state, hash: sha256(state) };
  },
  resolve({ window, state, orders, seed }) {
    const writer = new ByteWriter().u32(window).blob(state).raw(seed);
    for (const seat of [...orders.keys()].sort((a, b) => a - b)) {
      const item = orders.get(seat);
      if (item) writer.u8(seat).text(item.source).blob(item.orders);
    }
    const next = sha256(writer.finish());
    return { state: next, hash: sha256(next) };
  },
};

export class TestClock {
  time = 1_000_000;
  readonly now = (): number => this.time;
  addHours(hours: number): void {
    this.time += hours * 3_600_000;
  }
}

/** Seats alternate between the sides. Seats 0 and 1 are the commanders-in-chief. */
export function testSetup(seatCount: number, options: Partial<GameSetup> = {}): GameSetup {
  const seats = Array.from({ length: seatCount }, (_, seat): SeatSpec => ({
    side: seat % 2 === 0 ? 'axis' : 'allies',
    commander: seat < 2,
    command: `command-${seat}`,
  }));
  return {
    gameName: 'Test game',
    scenarioId: 'empty',
    proxyWaitHours: 48,
    soleSideStanding: false,
    engineOptions: new Uint8Array(0),
    seats,
    ...options,
  };
}

export interface TestGame {
  readonly clients: Session[];
  readonly clock: TestClock;
  readonly ports: (label: string) => ClientPorts;
  /** Each message that a client posted, in order. */
  readonly thread: Uint8Array[];
}

export function post(game: TestGame, report: Pick<Report, 'outgoing'>): SignedMessage[] {
  for (const message of report.outgoing) game.thread.push(message.bytes);
  return [...report.outgoing];
}

/** Gives messages to a client one at a time. New reveals go to the thread. */
export async function deliver(
  game: TestGame,
  client: Session,
  messages: readonly Uint8Array[],
): Promise<Report[]> {
  const reports: Report[] = [];
  for (const bytes of messages) {
    const report = await client.receive(bytes);
    post(game, report);
    reports.push(report);
  }
  return reports;
}

/** Gives the full thread to each client until no client posts a new message. */
export async function sync(
  game: TestGame,
  clients: readonly Session[] = game.clients,
  arrange: (messages: readonly Uint8Array[]) => readonly Uint8Array[] = (messages) => messages,
): Promise<void> {
  for (let size = -1; size !== game.thread.length;) {
    size = game.thread.length;
    for (const client of clients) await deliver(game, client, arrange([...game.thread]));
  }
}

/** Runs the lobby. Client i holds seat i. Client 0 is the host. */
export async function startGame(
  seatCount: number,
  options: Partial<GameSetup> = {},
): Promise<TestGame> {
  const clock = new TestClock();
  const ports = (label: string): ClientPorts => ({
    rules: stubRules,
    rulesVersion: TEST_RULES_VERSION,
    now: clock.now,
    random: testRandom(`${seatCount}/${label}`),
  });
  const host = Session.create(testSetup(seatCount, options), ports('host'));
  const game: TestGame = { clients: [host], clock, ports, thread: [host.inviteMessage().bytes] };
  for (let seat = 1; seat < seatCount; seat++) {
    game.clients.push(await Session.open(host.inviteMessage().bytes, ports(`client-${seat}`)));
  }
  game.clients.forEach((client, seat) => {
    game.thread.push(client.createJoin(seat, `Player ${seat}`).bytes);
  });
  await deliver(game, host, [...game.thread]);
  post(game, await host.createRoster());
  await sync(game);
  return game;
}

export function client(game: TestGame, seat: SeatId): Session {
  const found = game.clients[seat];
  if (found === undefined) throw new RangeError(`no client ${seat}`);
  return found;
}

/** Each listed seat commits to its orders and posts the message. */
export async function commitAll(
  game: TestGame,
  seats: readonly SeatId[],
  orders: (seat: SeatId) => Uint8Array = () => new Uint8Array(0),
): Promise<void> {
  for (const seat of seats) post(game, await client(game, seat).createCommit(seat, orders(seat)));
}
