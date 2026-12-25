import { expect, it } from 'vitest';
import { concat, equalBytes, toHex, utf8 } from './bytes';
import { ProtoError } from './errors';
import {
  compress,
  decodeFile,
  decodeLink,
  encodeFile,
  encodeLink,
  encodePayload,
} from './envelope';
import { decodeBundle, decodeMessage, encodeBundle, signMessage } from './messages';
import type { Message } from './messages';
import { decodeSecrets, decodeSnapshot, encodeSecrets, encodeSnapshot } from './records';
import { Session } from './session';
import { client, commitAll, shuffle, startGame, sync, testRandom } from './testkit';
import type { TestGame } from './testkit';

/**
 * A hostile player posts any bytes. A decoder and a session must answer each input with a result or
 * with a ProtoError, and they must not hang. The generator is deterministic.
 */

const random = testRandom('fuzz');
/** Far above a normal time, so that a busy machine does not fail the test. */
const LIMIT_MS = 10_000;

/** A small fast generator (xorshift32). The hash generator of the testkit makes the bytes. */
let word = 0x1234_5678;
function pick(limit: number): number {
  word ^= word << 13;
  word ^= word >>> 17;
  word ^= word << 5;
  return (word >>> 0) % limit;
}

const EDGES = [0, 1, 2, 9, 10, 15, 63, 64, 127, 128, 255];

/** Changes bytes, cuts, repeats, inserts, or puts a very large varint in the data. */
function mutate(source: Uint8Array, others: readonly Uint8Array[]): Uint8Array {
  let bytes: Uint8Array = source.slice();
  for (let round = 1 + pick(3); round > 0; round--) {
    const at = pick(bytes.length + 1);
    switch (pick(7)) {
      case 0:
        if (at < bytes.length) bytes[at]! ^= 1 << pick(8);
        break;
      case 1:
        if (at < bytes.length) bytes[at] = EDGES[pick(EDGES.length)]!;
        break;
      case 2:
        bytes = bytes.slice(0, at);
        break;
      case 3:
        bytes = concat(bytes.subarray(0, at), random(pick(20)), bytes.subarray(at));
        break;
      case 4:
        bytes = concat(bytes, bytes.subarray(at));
        break;
      case 5:
        bytes = concat(
          bytes.subarray(0, at),
          Uint8Array.of(255, 255, 255, 255, 15),
          bytes.subarray(at + pick(6)),
        );
        break;
      default: {
        const other = others[pick(others.length)]!;
        bytes = concat(bytes.subarray(0, at), other.subarray(pick(other.length)));
      }
    }
  }
  return bytes;
}

/** Runs a decoder. Any error that is not a ProtoError fails the test. */
function run(work: () => unknown): 'ok' | 'refused' {
  const start = performance.now();
  try {
    work();
    return 'ok';
  } catch (error) {
    if (!(error instanceof ProtoError)) throw error;
    return 'refused';
  } finally {
    expect(performance.now() - start).toBeLessThan(LIMIT_MS);
  }
}

async function playedGame(): Promise<TestGame> {
  const game = await startGame(3);
  await commitAll(game, [0, 1, 2], (seat) => utf8(`orders of seat ${seat}`));
  await sync(game);
  await commitAll(game, [0, 1]);
  return game;
}

it('decodes 40,000 mutated messages, links, files and records with no unexpected error', async () => {
  const game = await playedGame();
  const session = client(game, 0);
  const snapshot = session.snapshot();
  if (snapshot === null) throw new Error('no snapshot');
  const bundle = session.exportBundle();
  const sources = [...game.thread, bundle];
  const count = { ok: 0, refused: 0 };
  for (let i = 0; i < 20_000; i++) {
    const bytes = mutate(sources[pick(sources.length)]!, sources);
    count[run(() => decodeMessage(bytes))] += 1;
    count[run(() => decodeBundle(bytes))] += 1;
    // A message that decodes has one encoding.
    if (run(() => decodeMessage(bytes)) === 'ok') {
      expect(equalBytes(decodeMessage(bytes).bytes, bytes)).toBe(true);
    }
  }
  for (let i = 0; i < 12_000; i++) {
    const source = sources[pick(sources.length)]!;
    // A change before and after the compression.
    count[run(() => decodeFile(mutate(encodeFile(source), sources)))] += 1;
    const link = utf8(encodeLink('https://example.org/', source));
    const text = new TextDecoder().decode(mutate(link, [link]));
    count[run(() => decodeLink(text))] += 1;
  }
  const secrets = encodeSecrets(session.secrets());
  const records = [secrets, encodeSnapshot(snapshot)];
  for (let i = 0; i < 8000; i++) {
    const bytes = mutate(records[i % 2]!, records);
    count[run(() => decodeSecrets(bytes))] += 1;
    count[run(() => decodeSnapshot(bytes))] += 1;
  }
  expect(count.refused).toBeGreaterThan(30_000);
  expect(count.ok).toBeGreaterThan(100);
}, 120_000);

it('stops a payload that expands without end', () => {
  const bomb = compress(new Uint8Array(200 * 1024 * 1024));
  const start = performance.now();
  expect(run(() => decodeFile(concat(utf8('CFNM'), Uint8Array.of(1), bomb)))).toBe('refused');
  expect(run(() => decodeLink(`#m=${encodePayload(new Uint8Array(20 * 1024 * 1024))}`))).toBe(
    'refused',
  );
  expect(performance.now() - start).toBeLessThan(40_000);
}, 60_000);

/** Changes one field of a real message and signs it again with the key of the seat. */
function resign(game: TestGame, bytes: Uint8Array): Uint8Array {
  const { message } = decodeMessage(bytes);
  const seat = pick(3);
  const key = client(game, seat)
    .secrets()
    .seatKeys.find((item) => item.seat === seat);
  const change: Record<string, unknown> = { ...message, sender: pick(8) === 0 ? pick(16) : seat };
  const names = Object.keys(change).filter((name) => name !== 'kind' && name !== 'gameId');
  for (let round = pick(3); round > 0; round--) {
    const name = names[pick(names.length)]!;
    const value = change[name];
    if (typeof value === 'number') change[name] = [0, 1, 2, 3, 9, 4095, 4096][pick(7)];
    if (value instanceof Uint8Array) {
      const same = Object.values(message).filter(
        (item): item is Uint8Array => item instanceof Uint8Array && item.length === value.length,
      );
      change[name] = pick(2) === 0 ? random(value.length) : same[pick(same.length)];
    }
    if (name === 'mode') change[name] = (['orders', 'standing', 'withheld'] as const)[pick(3)];
  }
  try {
    return signMessage(change as unknown as Message, key!.privateKey).bytes;
  } catch (error) {
    // The encoder refuses a value that has no encoding. That is not an attack.
    if (error instanceof RangeError || error instanceof ProtoError) return bytes;
    throw error;
  }
}

it('keeps a session alive and consistent under 6,000 hostile messages', async () => {
  const game = await playedGame();
  const invite = client(game, 0).inviteMessage().bytes;
  const honest = await Session.open(invite, game.ports('honest'));
  await honest.receiveMany(game.thread);
  const posted: Uint8Array[] = [];
  const known = [...game.thread];
  let longest = 0;
  for (let batch = 0; batch < 120; batch++) {
    const messages = Array.from({ length: 50 }, () => {
      const source = known[pick(known.length)]!;
      return pick(3) === 0 ? mutate(source, known) : resign(game, source);
    });
    posted.push(...messages);
    // The next batches also change messages that the session keeps.
    const next = messages[pick(messages.length)]!;
    if (run(() => decodeMessage(next)) === 'ok') known.push(next);
    const start = performance.now();
    const report =
      batch % 2 === 0
        ? await honest.receiveMany(messages)
        : await honest.receive(
            encodeBundle(
              honest.gameId,
              // One message of a different game stops a bundle. A test in hostile.test.ts shows it.
              messages.filter((bytes) => equalBytes(bytes.subarray(2, 18), honest.gameId)),
            ),
          );
    longest = Math.max(longest, performance.now() - start);
    for (const result of report.results) expect(result.status).toBeTruthy();
    honest.status();
  }
  expect(longest).toBeLessThan(20_000);
  expect(honest.exportLog().length).toBeLessThan(600);

  // The log of the session gives the same state again, and in a different order.
  const settle = async (messages: readonly Uint8Array[], label: string) => {
    let session = await Session.restore({ messages: [invite, ...messages] }, game.ports(label));
    if (session.status().changedWindows.length > 0) session = await session.rebuild();
    return `${session.currentWindow}:${toHex(session.stateHash)}`;
  };
  const log = honest.exportLog();
  const first = await settle(log, 'log');
  for (let i = 0; i < 3; i++) expect(await settle(shuffle(log, random), `mix-${i}`)).toBe(first);
  expect(posted.length).toBe(6000);
}, 120_000);
