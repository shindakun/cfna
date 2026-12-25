import { describe, expect, it, vi } from 'vitest';
import { concat, fromHex, toHex, utf8 } from './bytes';
import { commitHash, makeKeyPair } from './crypto';
import { ProtoError } from './errors';
import {
  HOST,
  MAX_BUNDLE_MESSAGES,
  MAX_ORDERS_BYTES,
  decodeBundle,
  decodeMessage,
  encodeBundle,
  signMessage,
} from './messages';
import type { Body, Message, SignedMessage } from './messages';
import { decodeSnapshot, encodeSnapshot } from './records';
import { Session } from './session';
import {
  TEST_RULES_VERSION,
  client,
  commitAll,
  deliver,
  post,
  shuffle,
  startGame,
  stubRules,
  sync,
  testRandom,
  testSetup,
} from './testkit';
import type { TestGame } from './testkit';
import { verifyInThread } from './verifier';
import type { SignatureVerifier } from './verifier';

/** Tests for section 8.3 and 13 of docs/rules/12-mail.md: a player who posts any bytes. */

// Signature checks are slow, and other programs can use the processor.
vi.setConfig({ testTimeout: 60_000 });

const random = testRandom('hostile');

function keyOf(session: Session, seat: number): Uint8Array {
  const key = session.secrets().seatKeys.find((item) => item.seat === seat);
  if (key === undefined) throw new Error('no key');
  return key.privateKey;
}

/** Signs a message with a real key, outside the rules of the session. */
function forge(session: Session, seat: number, body: Body, change: Partial<Message> = {}) {
  const header = {
    gameId: session.gameId,
    rulesVersion: TEST_RULES_VERSION,
    window: session.currentWindow,
    sender: seat,
  };
  return signMessage({ ...header, ...body, ...change } as Message, keyOf(session, seat));
}

const last = <T>(items: readonly T[]): T => {
  if (items.length === 0) throw new Error('empty list');
  return items.at(-1)!;
};
const code = async (session: Session, message: SignedMessage) => {
  const result = (await session.receive(message.bytes)).results[0];
  return result?.code ?? result?.status;
};
const stateOf = (session: Session) => `${session.currentWindow}:${toHex(session.stateHash)}`;
const same = (sessions: readonly Session[]) => expect(new Set(sessions.map(stateOf)).size).toBe(1);

/** A commit and its reveal that a test can shape. */
function sealed(session: Session, seat: number, orders: string, proxiedMask = 0) {
  const salt = random(32);
  const bytes = utf8(orders);
  const { stateHash, currentWindow: window, gameId } = session;
  const commit = commitHash({ gameId, window, seat, salt, orders: bytes });
  const reveal = (mask: number) =>
    forge(session, seat, { kind: 'REVEAL', stateHash, proxiedMask: mask, salt, orders: bytes });
  return {
    commit: forge(session, seat, { kind: 'COMMIT', stateHash, commit }),
    reveal: reveal(proxiedMask),
    withMask: reveal,
  };
}

describe('limits', () => {
  it('refuses a bundle with a large count before it makes the messages', () => {
    const count = MAX_BUNDLE_MESSAGES + 1;
    const head = encodeBundle(random(16), []).slice(0, -1);
    const varint = Uint8Array.of((count & 0x7f) | 0x80, ((count >> 7) & 0x7f) | 0x80, count >> 14);
    const bundle = concat(head, varint, new Uint8Array(2 * count));
    expect(() => decodeBundle(bundle)).toThrow(expect.objectContaining({ code: 'too-large' }));
  });

  it('refuses orders above the limit, in a message and in an action', async () => {
    const game = await startGame(2);
    const session = client(game, 0);
    const orders = new Uint8Array(MAX_ORDERS_BYTES + 1);
    const { stateHash } = session;
    const big = forge(session, 0, {
      kind: 'REVEAL',
      stateHash,
      proxiedMask: 0,
      salt: random(32),
      orders,
    });
    expect(() => decodeMessage(big.bytes)).toThrow(expect.objectContaining({ code: 'too-large' }));
    await expect(session.createCommit(0, orders)).rejects.toMatchObject({ code: 'too-large' });
    await session.createCommit(0, orders.subarray(1));
  });

  it('refuses names and options that can deceive or break a screen', () => {
    const ports = { rules: stubRules, rulesVersion: TEST_RULES_VERSION, random };
    const host = Session.create(testSetup(2), ports);
    for (const name of ['\u202egnp', 'a\u2028b', '\u200b\u200b', ' ']) {
      expect(() => host.createJoin(0, name)).toThrow(ProtoError);
    }
    const long = testSetup(2, { proxyWaitHours: 4_000_000_000 });
    expect(() => Session.create(long, ports)).toThrow(ProtoError);
    expect(() => Session.create(testSetup(2, { engineOptions: random(5000) }), ports)).toThrow(
      ProtoError,
    );
  });

  it('keeps few messages from a seat that floods, and still finishes the window', async () => {
    const game = await startGame(3);
    const [honest, , bad] = game.clients as [Session, Session, Session];
    const flood: SignedMessage[] = [];
    for (let i = 0; i < 60; i++) {
      const stateHash = random(32);
      flood.push(forge(bad, 2, { kind: 'COMMIT', stateHash, commit: random(32) }));
      flood.push(forge(bad, 2, { kind: 'CONSENT', stateHash, targetId: random(32) }));
      flood.push(
        forge(bad, 2, {
          kind: 'REVEAL',
          stateHash,
          proxiedMask: 0,
          salt: random(32),
          orders: random(64),
        }),
      );
    }
    const report = await honest.receiveMany(flood.map(({ bytes }) => bytes));
    expect(report.results.filter((result) => result.code === 'log-full').length).toBeGreaterThan(
      140,
    );
    expect(honest.exportLog().length).toBeLessThan(5 + 8 + 8 + 16 + 1);
    // The real messages of the same seat still count.
    await commitAll(game, [0, 1, 2]);
    await sync(game);
    same(game.clients);
    expect(honest.currentWindow).toBe(1);
  });

  it('holds the memory and the time of a bundle with false signatures', async () => {
    const game = await startGame(3);
    const honest = client(game, 0);
    const stranger = makeKeyPair(random);
    const junk = Array.from({ length: 2000 }, () => {
      const body: Body = { kind: 'COMMIT', stateHash: honest.stateHash, commit: random(32) };
      const header = {
        gameId: honest.gameId,
        rulesVersion: TEST_RULES_VERSION,
        window: 0,
        sender: 2,
      };
      return signMessage({ ...header, ...body }, stranger.privateKey).bytes;
    });
    const report = await honest.receive(encodeBundle(honest.gameId, junk));
    expect(report.results.every((result) => result.status === 'rejected')).toBe(true);
    expect(honest.status().unverified).toBe(64);
    // The session checks few of the 2,000 signatures. The others get no check.
    const checked = report.results.filter((result) => result.code === 'bad-signature');
    expect(checked.length).toBeLessThanOrEqual(300);
    // The next message of the honest seat is fine.
    const commit = last(post(game, await client(game, 2).createCommit(2, utf8('x'))));
    expect(await code(honest, commit)).toBe('accepted');
  });

  it('limits the requests for a seat in one bundle, and still takes a single link', async () => {
    const game = await startGame(2);
    const ports = game.ports('flood lobby');
    const host = Session.create(testSetup(2), ports);
    const joins = Array.from({ length: 40 }, (_, i) => {
      const keys = makeKeyPair(random);
      const header = {
        gameId: host.gameId,
        rulesVersion: TEST_RULES_VERSION,
        window: 0,
        sender: 1,
      };
      const body: Body = { kind: 'JOIN', name: `Bot ${i}`, publicKey: keys.publicKey };
      return signMessage({ ...header, ...body }, keys.privateKey).bytes;
    });
    await host.receive(encodeBundle(host.gameId, joins));
    expect(host.joins(1)).toHaveLength(32);
    const player = await Session.open(host.inviteMessage().bytes, game.ports('player'));
    const join = player.createJoin(1, 'Real player');
    expect(await code(host, join)).toBe('seat-taken');
    host.createJoin(0, 'Host');
    const report = await host.createRoster(new Map([[1, join.id]]));
    await player.receive(last(report.outgoing).bytes);
    expect(player.status().seats[1]?.own).toBe(true);
  });
});

describe('messages that wait for verification', () => {
  it('exports them with a mark, and a bundle leaves them out', async () => {
    const game = await startGame(3);
    const commit = last(post(game, await client(game, 2).createCommit(2, utf8('x'))));
    const fresh = await Session.open(client(game, 0).inviteMessage().bytes, game.ports('fresh'));
    expect(await code(fresh, commit)).toBe('held');
    const entries = fresh.logEntries();
    expect(fresh.exportLog()).toEqual(entries.map((entry) => entry.bytes));
    expect(entries.filter((entry) => !entry.verified).map((entry) => entry.id)).toEqual([
      commit.id,
    ]);
    expect(entries.find((entry) => !entry.verified)?.key).toMatch(/^[0-9a-f]{64}:[0-9a-f]{32}$/);
    expect(decodeBundle(fresh.exportBundle()).messages).toHaveLength(1);
    // A restart keeps the message, and the roster makes it count.
    const again = await Session.restore({ messages: fresh.exportLog() }, game.ports('again'));
    await again.receiveMany(game.thread.slice(0, 5));
    expect(again.logEntries().every((entry) => entry.verified)).toBe(true);
    expect(again.status().seats[2]?.commit).toBe('held');
  });

  it('does not let a false copy with the same id replace the real message', async () => {
    const game = await startGame(2);
    const session = client(game, 0);
    const commit = last(post(game, await client(game, 1).createCommit(1, utf8('x'))));
    const copy = commit.bytes.slice();
    copy[copy.length - 40]! ^= 1;
    expect(await code(session, decodeMessage(copy))).toBe('bad-signature');
    const waiting = session.logEntries().find((entry) => !entry.verified);
    expect(waiting?.id).toBe(commit.id);
    expect(waiting?.key).not.toBe(commit.id);
    expect(await code(session, commit)).toBe('accepted');
    expect(session.status().unverified).toBe(0);
    expect(session.logEntries().filter((entry) => entry.id === commit.id)).toEqual([
      { bytes: commit.bytes, id: commit.id, key: commit.id, verified: true },
    ]);
  });

  it('does not trust a false message for a closed window after a restart', async () => {
    const game = await startGame(3);
    const session = client(game, 0);
    const stranger = makeKeyPair(random);
    const { stateHash } = session;
    const header = {
      gameId: session.gameId,
      rulesVersion: TEST_RULES_VERSION,
      window: 0,
      sender: 1,
    };
    // Many ids, so that at least one sorts before the real commit.
    const framed = Array.from(
      { length: 20 },
      () =>
        signMessage(
          { ...header, kind: 'COMMIT', stateHash, commit: random(32) },
          stranger.privateKey,
        ).bytes,
    );
    await session.receiveMany(framed);
    await commitAll(game, [0, 1, 2]);
    await sync(game);
    const snapshot = session.snapshot();
    if (snapshot === null) throw new Error('no snapshot');
    const restored = await Session.restore(
      {
        messages: session.exportLog(),
        secrets: session.secrets(),
        snapshot: decodeSnapshot(encodeSnapshot(snapshot)),
      },
      game.ports('restart'),
    );
    expect(restored.status()).toEqual(session.status());
    expect(restored.status()).toMatchObject({ evidence: 0, unverified: 20 });
    expect(restored.exportBundle()).toEqual(session.exportBundle());
    same([session, restored]);
  });
});

describe('two signed copies', () => {
  it('keeps its roster after a restart when the host signs a second one', async () => {
    const game = await startGame(2);
    const session = client(game, 1);
    const host = client(game, 0);
    const key = host.secrets().hostKey;
    if (key === null) throw new Error('no host key');
    const header = {
      gameId: host.gameId,
      rulesVersion: TEST_RULES_VERSION,
      window: 0,
      sender: HOST,
    };
    const before = stateOf(session);
    // Eight other rosters. Without the rule, one with a lower id wins after a restart.
    for (let i = 0; i < 8; i++) {
      const entries = [0, 1].map((seat) => {
        const keys = makeKeyPair(random);
        const join = signMessage(
          { ...header, sender: seat, kind: 'JOIN', name: `P${i}`, publicKey: keys.publicKey },
          keys.privateKey,
        );
        return { name: `P${i}`, publicKey: keys.publicKey, joinSignature: join.signature };
      });
      const second = signMessage({ ...header, kind: 'ROSTER', entries }, key);
      expect(await code(session, second)).toBe('equivocation');
    }
    expect(session.status().evidence).toBe(8);
    const messages = session.exportLog();
    const restored = await Session.restore({ messages }, game.ports('restart'));
    expect(stateOf(restored)).toBe(before);
  });

  it('gives one result when a commander signs two reveals with different masks', async () => {
    const game = await startGame(3);
    const [axis, allies, slow] = game.clients as [Session, Session, Session];
    const a = sealed(axis, 0, 'a');
    const b = sealed(allies, 1, 'b');
    const c = sealed(slow, 2, 'c');
    const { stateHash } = axis;
    const proxy = forge(axis, 0, {
      kind: 'PROXY',
      stateHash,
      target: 2,
      mode: 'standing',
      salt: new Uint8Array(32),
      orders: new Uint8Array(0),
    });
    const consent = forge(allies, 1, {
      kind: 'CONSENT',
      stateHash,
      targetId: fromHex(proxy.id),
    });
    const all = [a.commit, b.commit, c.commit, a.withMask(4), c.reveal, proxy, consent];
    const pair = [b.withMask(0), b.withMask(4)];
    const invite = axis.exportLog();
    const states = new Set<string>();
    for (let i = 0; i < 24; i++) {
      const watcher = await Session.restore({ messages: invite }, game.ports(`mask-${i}`));
      const order = shuffle([...all, ...pair], random);
      if (i % 2 === 0) await watcher.receiveMany(order.map(({ bytes }) => bytes));
      else for (const message of order) await watcher.receive(message.bytes);
      const settled =
        watcher.status().changedWindows.length > 0 ? await watcher.rebuild() : watcher;
      expect(settled.currentWindow).toBe(1);
      states.add(stateOf(settled));
    }
    expect(states.size).toBe(1);
  });
});

describe('a seat that blocks the game', () => {
  it('lets the commanders continue when a seat reveals before all commits', async () => {
    const game = await startGame(4);
    const [axis, allies, , bad] = game.clients as [Session, Session, Session, Session];
    await commitAll(game, [0, 1]);
    const early = sealed(bad, 3, 'early');
    game.thread.push(early.commit.bytes, early.reveal.bytes);
    const present = [axis, allies, bad];
    await sync(game, present);
    expect(axis.status().waitingOn).toEqual([2]);
    game.clock.addHours(48);
    await expect(axis.createProxy(2, utf8('x'))).rejects.toMatchObject({ code: 'reveals-out' });
    const proxy = last(post(game, await axis.createProxy(2, null)));
    expect(proxy.message).toMatchObject({ mode: 'standing' });
    await allies.receive(proxy.bytes);
    post(game, await allies.createConsent(proxy.id));
    await sync(game, present);
    same(present);
    expect(axis.currentWindow).toBe(1);
  });

  it('gets past a commander who marks a proxy that does not exist', async () => {
    const game = await startGame(4);
    const [axis, bad, deputyAxis, deputy] = game.clients as [Session, Session, Session, Session];
    await commitAll(game, [0, 2, 3]);
    const false_ = sealed(bad, 1, 'plan', 1 << 2);
    game.thread.push(false_.commit.bytes, false_.reveal.bytes);
    const honest = [axis, deputyAxis, deputy];
    await sync(game, honest);
    expect(axis.currentWindow).toBe(0);
    expect(axis.status().seats[2]).toMatchObject({ waitingFor: 'consent' });
    game.clock.addHours(48);
    const proxy = last(post(game, await deputy.createProxy(1, null)));
    expect(proxy.message).toMatchObject({ mode: 'withheld', target: 1 });
    await axis.receive(proxy.bytes);
    post(game, await axis.createConsent(proxy.id));
    await sync(game, honest);
    same(honest);
    expect(axis.currentWindow).toBe(1);
  });

  it('replaces a device lost between commit and reveal in a game with two seats', async () => {
    const game = await startGame(2);
    const stays = client(game, 0);
    post(game, await client(game, 1).createCommit(1, utf8('lost with the phone')));
    post(game, await stays.createCommit(0, utf8('a')));
    await deliver(game, stays, [...game.thread]);
    expect(stays.status().waitingOn).toEqual([1]);
    const next = await Session.open(stays.exportBundle(), game.ports('new phone'));
    const join = next.createJoin(1, 'Same person');
    await stays.receive(join.bytes);
    // Before the waiting time the new key starts at the next window only.
    game.clock.addHours(48);
    const reseat = last(post(game, await stays.createReseat(join.id)));
    expect(reseat.message).toMatchObject({ fromWindow: 0 });
    post(game, await stays.createConsent(reseat.id));
    await deliver(game, next, [...game.thread]);
    post(game, await next.createCommit(1, utf8('again')));
    await sync(game, [stays, next]);
    same([stays, next]);
    expect(stays.currentWindow).toBe(1);
  });
});

it('gives one set of seat holders in each order of two reseats', async () => {
  const game = await startGame(5);
  const [axis, allies] = game.clients as [Session, Session];
  const { stateHash } = axis;
  // Seat 0 consents to a new holder of seat 4. Then a new holder replaces seat 0 itself.
  const joinFor = async (seat: number, label: string) => {
    const next = await Session.open(axis.exportBundle(), game.ports(label));
    return next.createJoin(seat, label);
  };
  const joins = [await joinFor(4, 'new four'), await joinFor(0, 'new zero')];
  const reseats = joins.map(({ message, signature }, i) => {
    if (message.kind !== 'JOIN') throw new Error('no join');
    const entry = {
      name: message.name,
      publicKey: message.publicKey,
      joinSignature: signature,
    };
    const target = message.sender;
    return forge(allies, 1, { kind: 'RESEAT', stateHash, target, fromWindow: i * 0, entry });
  });
  const agree = (seat: number, reseat: SignedMessage) =>
    forge(client(game, seat), seat, {
      kind: 'CONSENT',
      stateHash,
      targetId: fromHex(reseat.id),
    });
  const messages = [
    ...reseats,
    agree(0, reseats[0]!),
    agree(1, reseats[0]!),
    agree(2, reseats[1]!),
    agree(1, reseats[1]!),
  ];
  const log = axis.exportLog();
  const names = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const watcher = await Session.restore({ messages: log }, game.ports(`order-${i}`));
    for (const message of shuffle(messages, random)) await watcher.receive(message.bytes);
    names.add(
      watcher
        .status()
        .seats.map((seat) => seat.name)
        .join(),
    );
    const again = await watcher.rebuild();
    expect(again.status().seats).toEqual(watcher.status().seats);
  }
  expect([...names]).toEqual(['new zero,Player 1,Player 2,Player 3,new four']);
});

it('refuses a bundle whose header names a different game', async () => {
  const game = await startGame(2);
  const { bytes } = client(game, 0).inviteMessage();
  const bundle = encodeBundle(random(16), [bytes]);
  expect(() => decodeBundle(bundle)).toThrow(expect.objectContaining({ code: 'wrong-game' }));
  await expect(Session.open(bundle, game.ports('x'))).rejects.toMatchObject({
    code: 'wrong-game',
  });
});

describe('end of the game', () => {
  const endless = (game: TestGame, label: string, windows: number) => {
    const ports = game.ports(label);
    return {
      ...ports,
      rules: {
        ...stubRules,
        resolve: (input: Parameters<typeof stubRules.resolve>[0]) => {
          const next = stubRules.resolve(input);
          if (next instanceof Promise) throw new Error('the stub is synchronous');
          return { ...next, over: input.window + 1 >= windows };
        },
      },
    };
  };

  it('opens no window after the rules engine reports the end', async () => {
    const game = await startGame(2);
    const log = client(game, 0).exportLog();
    const players: Session[] = [];
    for (const seat of [0, 1]) {
      const secrets = client(game, seat).secrets();
      players.push(
        await Session.restore({ messages: log, secrets }, endless(game, `end-${seat}`, 2)),
      );
    }
    const [first, second] = players as [Session, Session];
    const thread: Uint8Array[] = [];
    for (let window = 0; window < 2; window++) {
      expect(first.status().over).toBe(false);
      for (const [seat, session] of players.entries()) {
        thread.push(
          ...(await session.createCommit(seat, utf8('x'))).outgoing.map(({ bytes }) => bytes),
        );
      }
      for (let i = 0; i < 3; i++) {
        for (const session of players) {
          thread.push(...(await session.receiveMany(thread)).outgoing.map(({ bytes }) => bytes));
        }
      }
    }
    same(players);
    expect(first.isOver).toBe(true);
    expect(first.status()).toMatchObject({ over: true, window: 2, phase: 'commit', waitingOn: [] });
    await expect(first.createCommit(0, utf8('more'))).rejects.toMatchObject({ code: 'game-over' });
    await expect(first.createProxy(1, null)).rejects.toMatchObject({ code: 'game-over' });
    const { stateHash } = first;
    const extra = forge(second, 1, { kind: 'COMMIT', stateHash, commit: random(32) });
    expect(await code(first, extra)).toBe('game-over');

    const snapshot = first.snapshot();
    if (snapshot === null) throw new Error('no snapshot');
    const restored = await Session.restore(
      {
        messages: first.exportLog(),
        secrets: first.secrets(),
        snapshot: decodeSnapshot(encodeSnapshot(snapshot)),
      },
      endless(game, 'restored', 2),
    );
    expect(restored.status()).toEqual(first.status());
  });
});

describe('injected verifier', () => {
  const play = async (verifier: SignatureVerifier) => {
    const game = await startGame(3);
    const log = client(game, 0).exportLog();
    for (let window = 0; window < 2; window++) {
      await commitAll(game, [0, 1, 2]);
      await sync(game);
    }
    const ports = { ...game.ports('worker'), verifier };
    const watcher = await Session.restore({ messages: log }, ports);
    await watcher.receiveMany(game.thread);
    same([client(game, 0), watcher]);
    expect(watcher.currentWindow).toBe(2);
    return game;
  };

  it('gives all signatures of a batch to the verifier', async () => {
    let checked = 0;
    await play(async (checks) => {
      await Promise.resolve();
      checked += checks.length;
      return verifyInThread(checks);
    });
    // 3 joins (as a JOIN and in the roster), the roster, and 12 turn messages.
    expect(checked).toBeGreaterThanOrEqual(12);
  });

  it('continues on its own thread when the verifier fails or gives too few results', async () => {
    await play(() => Promise.reject(new Error('the worker stopped')));
    await play(() => []);
  });

  it('rejects the messages that the verifier refuses', async () => {
    const game = await startGame(2);
    const ports = { ...game.ports('strict'), verifier: verifyInThread };
    const session = await Session.restore({ messages: client(game, 0).exportLog() }, ports);
    const commit = last(post(game, await client(game, 1).createCommit(1, utf8('x'))));
    const damaged = commit.bytes.slice();
    damaged[damaged.length - 1]! ^= 1;
    expect(await code(session, decodeMessage(damaged))).toBe('bad-signature');
    expect(await code(session, commit)).toBe('accepted');
  });
});
