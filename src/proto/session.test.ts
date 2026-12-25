import { afterAll, describe, expect, it } from 'vitest';
import { fromHex, toHex, utf8 } from './bytes';
import { commitHash, makeKeyPair } from './crypto';
import { MESSAGE_CODES, ProtoError } from './errors';
import type { ProtoCode } from './errors';
import { HOST, decodeBundle, decodeMessage, encodeBundle, signMessage } from './messages';
import type { Body, Message, SignedMessage } from './messages';
import { decodeSecrets, decodeSnapshot, encodeSecrets, encodeSnapshot } from './records';
import { Session } from './session';
import type { ReceiveResult } from './session';
import {
  TEST_RULES_VERSION,
  client,
  commitAll,
  deliver,
  post,
  shuffle,
  startGame,
  sync,
  testRandom,
  testSetup,
} from './testkit';
import type { TestGame } from './testkit';

const random = testRandom('session');
const seen = new Set<ProtoCode>();

/** Records each code, so the last test can check that all codes have a test. */
function codeOf(result: ReceiveResult | undefined): string {
  if (result?.code === undefined) return result?.status ?? 'no result';
  expect(result.explanation).toBeTruthy();
  seen.add(result.code);
  return `${result.status}:${result.code}`;
}

async function give(session: Session, message: SignedMessage | Uint8Array): Promise<string> {
  const bytes = message instanceof Uint8Array ? message : message.bytes;
  return codeOf((await session.receive(bytes)).results[0]);
}

async function refusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ProtoError) return error.code;
    throw error;
  }
  return 'no error';
}

/** Signs a message with the key of a seat, outside the rules of the session. */
function forge(game: TestGame, seat: number, body: Body, change: Partial<Message> = {}) {
  const session = client(game, seat);
  const key = session.secrets().seatKeys.find((item) => item.seat === seat);
  if (key === undefined) throw new Error('no key');
  const header = {
    gameId: session.gameId,
    rulesVersion: TEST_RULES_VERSION,
    window: session.currentWindow,
    sender: seat,
  };
  return signMessage({ ...header, ...body, ...change } as Message, key.privateKey);
}

const hashes = (game: TestGame, sessions = game.clients) =>
  new Set(sessions.map((s) => `${s.currentWindow}:${toHex(s.stateHash)}`));

function expectSame(sessions: readonly Session[], window: number): void {
  expect(sessions.map((session) => session.currentWindow)).toEqual(sessions.map(() => window));
  expect(new Set(sessions.map((session) => toHex(session.stateHash))).size).toBe(1);
  expect(new Set(sessions.map((s) => toHex(s.rulesState?.hash ?? new Uint8Array())))).toHaveLength(
    1,
  );
}

const last = (messages: SignedMessage[]): SignedMessage => {
  const found = messages.at(-1);
  if (found === undefined) throw new Error('no message');
  return found;
};

describe('full protocol', () => {
  it.each([2, 3, 10])(
    'finishes 3 empty windows with %i seats, shuffled and with duplicates',
    async (seatCount) => {
      const game = await startGame(seatCount);
      const seats = game.clients.map((_, seat) => seat);
      const mix = (messages: readonly Uint8Array[]) =>
        shuffle([...messages, ...messages.filter((_, i) => i % 3 === 0)], random);
      for (let window = 0; window < 3; window++) {
        await commitAll(game, shuffle(seats, random));
        await sync(game, shuffle(game.clients, random), mix);
        expectSame(game.clients, window + 1);
      }
      const history = game.clients.map((session) =>
        session.resolvedWindows.map((entry) => toHex(entry.seed)).join(),
      );
      expect(new Set(history).size).toBe(1);
      // Invite, joins and roster, then 2 messages for each seat in each window.
      expect(game.thread).toHaveLength(2 + seatCount + 3 * 2 * seatCount);
    },
    60_000,
  );

  it('accepts the whole game in any order, in one bundle or one by one', async () => {
    const game = await startGame(3);
    for (let window = 0; window < 3; window++) {
      await commitAll(game, [0, 1, 2], (seat) => utf8(`w${window} s${seat}`));
      await sync(game);
    }
    const invite = client(game, 0).inviteMessage().bytes;
    for (let i = 0; i < 5; i++) {
      const watcher = await Session.open(invite, game.ports(`watch-${i}`));
      await deliver(game, watcher, shuffle(game.thread, random));
      expectSame([client(game, 0), watcher], 3);
    }
    const resync = await Session.open(client(game, 1).exportBundle(), game.ports('resync'));
    expectSame([client(game, 0), resync], 3);
    expect(resync.exportLog()).toEqual(client(game, 1).exportLog());
  });

  it('holds its own reveal until it holds all commits', async () => {
    const game = await startGame(3);
    const [first, second, third] = [client(game, 0), client(game, 1), client(game, 2)];
    const a = last(post(game, await first.createCommit(0, utf8('a'))));
    const b = last(post(game, await second.createCommit(1, utf8('b'))));
    expect((await first.receive(b.bytes)).outgoing).toHaveLength(0);
    expect(first.status()).toMatchObject({ phase: 'commit', waitingOn: [2] });
    // The third seat holds two commits. Its own commit completes the set.
    await deliver(game, third, [a.bytes, b.bytes]);
    const report = await third.createCommit(2, utf8('c'));
    expect(report.outgoing.map((m) => m.message.kind)).toEqual(['COMMIT', 'REVEAL']);
    const reveal = last([...report.outgoing]);
    expect(codeOf((await first.receive(reveal.bytes)).results[0])).toBe('held');
    expect(first.status().phase).toBe('commit');
  });

  it('gives the orders and the source of each seat to the rules engine', async () => {
    const game = await startGame(2);
    const seen: string[] = [];
    const ports = game.ports('spy');
    const spy = await Session.open(client(game, 0).exportBundle(), {
      ...ports,
      rules: {
        initial: (setup) => ports.rules.initial(setup),
        resolve: (input) => {
          for (const [seat, item] of input.orders) {
            seen.push(`${seat}:${item.source}:${new TextDecoder().decode(item.orders)}`);
          }
          return Promise.resolve(ports.rules.resolve(input));
        },
      },
    });
    await commitAll(game, [0, 1], (seat) => utf8(`orders ${seat}`));
    await sync(game);
    await deliver(game, spy, game.thread);
    expect(seen).toEqual(['0:own:orders 0', '1:own:orders 1']);
  });

  it('plays all seats in one session', async () => {
    const ports = (await startGame(2)).ports('hot-seat');
    const session = Session.create(testSetup(3), ports);
    for (const seat of [0, 1, 2]) session.createJoin(seat, `Player ${seat}`);
    await session.createRoster();
    await session.createCommit(0, utf8('a'));
    await session.createCommit(1, utf8('b'));
    const report = await session.createCommit(2, utf8('c'));
    expect(report.outgoing).toHaveLength(4);
    expect(report.resolved).toHaveLength(1);
    expect(session.currentWindow).toBe(1);
  });
});

describe('lobby', () => {
  it('lets the host choose between two players for one seat', async () => {
    const game = await startGame(2);
    const host = Session.create(testSetup(2), game.ports('lobby'));
    const open = () => Session.open(host.inviteMessage().bytes, game.ports(`j${random(2).join()}`));
    const [early, late] = [await open(), await open()];
    const own = host.createJoin(0, 'Host');
    expect(host.status().seats.map((seat) => seat.waitingFor)).toEqual(['roster', 'join']);
    expect(await refusal(host.createRoster())).toBe('seat-open');
    expect(await give(host, early.createJoin(1, 'Early'))).toBe('accepted');
    const join = late.createJoin(1, 'Late');
    expect(await give(host, join)).toBe('held:seat-taken');
    const report = await host.createRoster(new Map([[1, join.id]]));
    const roster = last([...report.outgoing]);
    for (const session of [early, late]) await session.receive(roster.bytes);
    expect(early.status().seats[1]).toMatchObject({ name: 'Late', own: false });
    expect(late.status().seats[1]).toMatchObject({ name: 'Late', own: true });
    expect(await refusal(early.createCommit(1, utf8('x')))).toBe('not-your-seat');
    expect(await refusal(host.createRoster())).toBe('roster-exists');
    expect(await refusal(late.createRoster())).toBe('not-your-seat');
    expect(own.message.sender).toBe(0);
  });

  it('refuses turn actions before the roster', async () => {
    const game = await startGame(2);
    const host = Session.create(testSetup(2), game.ports('early'));
    host.createJoin(0, 'Host');
    expect(await refusal(host.createCommit(0, utf8('x')))).toBe('no-roster');
    expect(host.status().phase).toBe('lobby');
    expect(host.snapshot()).toBeNull();
  });
});

describe('rejections', () => {
  const commitBody = (session: Session): Body => ({
    kind: 'COMMIT',
    stateHash: session.stateHash,
    commit: random(32),
  });

  it('rejects a message for a different game, rules version or window', async () => {
    const game = await startGame(2);
    const session = client(game, 0);
    const body = commitBody(session);
    expect(await give(session, forge(game, 1, body, { gameId: random(16) }))).toBe(
      'rejected:wrong-game',
    );
    expect(await give(session, encodeBundle(random(16), []))).toBe('rejected:wrong-game');
    expect(await give(session, forge(game, 1, body, { rulesVersion: 8 }))).toBe(
      'rejected:wrong-rules-version',
    );
    expect(await give(session, forge(game, 1, body, { window: 5000 }))).toBe(
      'rejected:wrong-window',
    );
    await expect(
      Session.open(session.inviteMessage().bytes, { ...game.ports('x'), rulesVersion: 8 }),
    ).rejects.toMatchObject({ code: 'wrong-rules-version' });
  });

  it('rejects a message for a closed window', async () => {
    const game = await startGame(2);
    await commitAll(game, [0, 1]);
    await sync(game);
    const old = forge(game, 1, { ...commitBody(client(game, 0)), stateHash: random(32) } as Body, {
      window: 0,
    });
    expect(await give(client(game, 0), old)).toBe('rejected:wrong-window');
  });

  it('rejects a changed invite', async () => {
    const game = await startGame(2);
    const bytes = client(game, 0).inviteMessage().bytes.slice();
    bytes[bytes.length - 70] = (bytes.at(-70) ?? 0) ^ 1;
    expect(await give(client(game, 1), bytes)).toBe('rejected:bad-game-id');
  });

  it('rejects a bad signature and a key of a different seat', async () => {
    const game = await startGame(3);
    const session = client(game, 0);
    const good = forge(game, 1, commitBody(session));
    const bytes = good.bytes.slice();
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;
    expect(await give(session, bytes)).toBe('rejected:bad-signature');
    expect(await give(session, forge(game, 1, commitBody(session), { sender: 2 }))).toBe(
      'rejected:bad-signature',
    );
    // The damaged copy does not block the good copy.
    expect(await give(session, good)).toBe('accepted');
  });

  it('rejects an unknown seat', async () => {
    const game = await startGame(3);
    const session = client(game, 0);
    expect(await give(session, forge(game, 1, commitBody(session), { sender: 7 }))).toBe(
      'rejected:unknown-seat',
    );
    expect(await give(session, forge(game, 1, commitBody(session), { sender: 12 }))).toBe(
      'rejected:unknown-seat',
    );
  });

  it('rejects a roster with a seat that nobody signed for', async () => {
    const game = await startGame(2);
    const host = Session.create(testSetup(2), game.ports('bad-host'));
    const guest = await Session.open(host.inviteMessage().bytes, game.ports('guest'));
    const joins = [host.createJoin(0, 'Host'), guest.createJoin(1, 'Guest')];
    const entries = joins.map(({ message, signature }) => ({
      name: 'Changed',
      publicKey: message.kind === 'JOIN' ? message.publicKey : random(32),
      joinSignature: signature,
    }));
    const header = { gameId: host.gameId, rulesVersion: TEST_RULES_VERSION, window: 0 };
    const key = host.secrets().hostKey ?? random(32);
    const bad = signMessage({ ...header, sender: HOST, kind: 'ROSTER', entries }, key);
    expect(await give(guest, bad)).toBe('rejected:bad-roster');
    expect(guest.status().phase).toBe('lobby');
  });

  it('rejects a second commit for one window, keeps the proof and stops the reveal', async () => {
    const game = await startGame(2);
    const session = client(game, 0);
    await commitAll(game, [0]);
    // Both copies arrive in one bundle, before this client can reveal.
    const pair = [forge(game, 1, commitBody(session)), forge(game, 1, commitBody(session))];
    const bundle = encodeBundle(
      session.gameId,
      pair.map((item) => item.bytes),
    );
    const report = await session.receive(bundle);
    expect(report.results.map(codeOf).sort()).toEqual(['accepted', 'rejected:equivocation']);
    expect(report.outgoing).toHaveLength(0);
    expect(session.status()).toMatchObject({ evidence: 1, waitingOn: [1] });
    expect(session.status().seats[1]).toMatchObject({ commit: 'disputed', waitingFor: 'dispute' });
    const log = session.exportLog().map((bytes) => decodeMessage(bytes).id);
    expect(log).toEqual(expect.arrayContaining(pair.map((item) => item.id)));
  });

  it('ignores a second commit for a closed window', async () => {
    const game = await startGame(2);
    const position = client(game, 0).stateHash;
    await commitAll(game, [0, 1]);
    await sync(game);
    const second = forge(
      game,
      1,
      { kind: 'COMMIT', stateHash: position, commit: random(32) },
      { window: 0 },
    );
    expect(await give(client(game, 0), second)).toBe('rejected:equivocation');
    expect(client(game, 0).status()).toMatchObject({ evidence: 1, changedWindows: [] });
    expectSame([client(game, 0), await client(game, 0).rebuild()], 1);
  });

  it('accepts a second signature on the same content as a duplicate', async () => {
    const game = await startGame(2);
    const commit = last(post(game, await client(game, 1).createCommit(1, utf8('x'))));
    expect(await give(client(game, 0), commit)).toBe('accepted');
    const again = commit.bytes.slice();
    again.set(random(64), again.length - 64);
    expect(await give(client(game, 0), again)).toBe('duplicate');
  });

  it('rejects a reveal that does not match its commit, in both orders', async () => {
    for (const revealFirst of [false, true]) {
      const game = await startGame(2);
      const session = client(game, 0);
      const { stateHash } = session;
      await commitAll(game, [0]);
      const commit = forge(game, 1, commitBody(session));
      const reveal = forge(game, 1, {
        kind: 'REVEAL',
        stateHash,
        proxiedMask: 0,
        salt: random(32),
        orders: utf8('other'),
      });
      if (revealFirst) {
        expect(await give(session, reveal)).toBe('held');
        expect(await give(session, commit)).toBe('accepted');
      } else {
        expect(await give(session, commit)).toBe('accepted');
        expect(await give(session, reveal)).toBe('rejected:reveal-mismatch');
      }
      expect(session.status()).toMatchObject({ phase: 'reveal', evidence: 1, waitingOn: [1] });
      expect(session.currentWindow).toBe(0);
    }
  });

  it('shows a commit from a different game state as a desync', async () => {
    const game = await startGame(2);
    const session = client(game, 0);
    const bad = forge(game, 1, { ...commitBody(session), stateHash: random(32) } as Body);
    expect(await give(session, bad)).toBe('held:state-mismatch');
    expect(session.status().seats[1]).toMatchObject({
      commit: 'state-mismatch',
      waitingFor: 'resync',
    });
  });

  it('reports a full log to a new player with the final result of each message', async () => {
    const game = await startGame(3);
    for (let window = 0; window < 2; window++) {
      await commitAll(game, [0, 1, 2]);
      await sync(game);
    }
    await commitAll(game, [1]);
    await sync(game);
    const session = await Session.open(
      client(game, 0).inviteMessage().bytes,
      game.ports('late player'),
    );
    const { results, resolved } = await session.receiveMany(game.thread);
    expect(resolved).toHaveLength(2);
    expect(session.status().seats[1]?.commit).toBe('held');
    // The session holds the invite from the start.
    expect(results.map(codeOf)).toEqual(['duplicate', ...results.slice(1).map(() => 'accepted')]);
  });

  it('still reports a real state mismatch in a full log', async () => {
    const game = await startGame(2);
    const wrong = (seat: number) =>
      forge(game, seat, { ...commitBody(client(game, seat)), stateHash: random(32) } as Body);
    const first = wrong(1);
    await commitAll(game, [0, 1]);
    await sync(game);
    const second = wrong(1);
    // A commit for a window that did not open yet waits.
    const later = forge(game, 1, commitBody(client(game, 1)), { window: 2 });
    const invite = client(game, 0).inviteMessage().bytes;
    const session = await Session.open(invite, game.ports('late player'));
    const { results } = await session.receiveMany([
      first.bytes,
      second.bytes,
      later.bytes,
      ...game.thread.slice(1),
    ]);
    expect(results.slice(0, 3).map(codeOf)).toEqual([
      'held:state-mismatch',
      'held:state-mismatch',
      'held',
    ]);
    expect(results.slice(3).every((result) => result.status === 'accepted')).toBe(true);
    expect(session.status().seats[1]).toMatchObject({
      commit: 'state-mismatch',
      waitingFor: 'resync',
    });
  });

  it('gives the final result of proxies, consents and reveals in one batch', async () => {
    const game = await startGame(3);
    await commitAll(game, [0, 1]);
    game.clock.addHours(48);
    await sync(game, [client(game, 0), client(game, 1)]);
    const proxy = last(post(game, await client(game, 0).createProxy(2, utf8('proxy'))));
    await client(game, 1).receive(proxy.bytes);
    post(game, await client(game, 1).createConsent(proxy.id));
    await sync(game, [client(game, 0), client(game, 1)]);
    const late = last([...(await client(game, 2).createCommit(2, utf8('late'))).outgoing]);
    const invite = client(game, 0).inviteMessage().bytes;
    const session = await Session.open(invite, game.ports('late player'));
    const { results } = await session.receiveMany([late.bytes, ...game.thread.slice(1)]);
    expect(session.currentWindow).toBe(1);
    expect(results.map(codeOf)).toEqual([
      'rejected:proxy-counts',
      ...results.slice(1).map(() => 'accepted'),
    ]);
  });

  it('rejects an action without authority', async () => {
    const game = await startGame(5);
    const session = client(game, 0);
    const proxy: Body = {
      kind: 'PROXY',
      stateHash: session.stateHash,
      target: 2,
      mode: 'orders',
      salt: random(32),
      orders: utf8('x'),
    };
    // Seat 4 is not a commander. Seat 1 commands the other side.
    expect(await give(session, forge(game, 4, proxy))).toBe('rejected:not-allowed');
    expect(await give(session, forge(game, 1, proxy))).toBe('rejected:not-allowed');
    const good = forge(game, 0, proxy);
    expect(await give(session, good)).toBe('held');
    const targetId = fromHex(good.id);
    const consent: Body = { kind: 'CONSENT', stateHash: session.stateHash, targetId };
    expect(await give(session, forge(game, 3, consent))).toBe('rejected:not-allowed');
    expect(await refusal(client(game, 4).createProxy(2, utf8('x')))).toBe('too-early');
    game.clock.addHours(48);
    expect(await refusal(client(game, 4).createProxy(2, utf8('x')))).toBe('not-your-seat');
  });
});

describe('absent players', () => {
  it('counts proxy orders after consent, and refuses the late commit', async () => {
    const game = await startGame(4);
    const [axis, allies, absent] = [client(game, 0), client(game, 1), client(game, 2)];
    const present = [axis, allies, client(game, 3)];
    await commitAll(game, [0]);
    expect(await refusal(axis.createProxy(2, utf8('hold')))).toBe('too-early');
    game.clock.addHours(48);
    expect(await refusal(axis.createProxy(2, utf8('hold')))).toBe('seats-missing');
    await commitAll(game, [1, 3]);
    await sync(game, present);
    expect(axis.status().waitingOn).toEqual([2]);

    const proxy = last(post(game, await axis.createProxy(2, utf8('hold'))));
    await sync(game, present);
    expect(allies.currentWindow).toBe(0);
    expect(allies.status().seats[2]).toMatchObject({
      proposals: [{ id: proxy.id, consentFrom: 1 }],
      waitingFor: 'consent',
    });
    expect(await refusal(client(game, 3).createConsent(proxy.id))).toBe('not-your-seat');
    post(game, await allies.createConsent(proxy.id));
    await sync(game, present);
    expectSame(present, 1);
    expect(axis.resolvedWindows[0]?.counted[2]).toBe(`proxy:${proxy.id}`);

    // The absent player comes back with a commit for the closed window.
    const late = last([...(await absent.createCommit(2, utf8('attack'))).outgoing]);
    expect(await give(axis, late)).toBe('rejected:proxy-counts');
    game.thread.push(late.bytes);
    await sync(game);
    expectSame(game.clients, 1);
    await commitAll(game, [0, 1, 2, 3]);
    await sync(game);
    expectSame(game.clients, 2);
    expectSame([axis, await absent.rebuild()], 2);
  });

  it('gives one result in each order of a commit, a proxy and a consent', async () => {
    const game = await startGame(3);
    const [axis, allies, absent] = [client(game, 0), client(game, 1), client(game, 2)];
    await commitAll(game, [0, 1]);
    await sync(game, [axis, allies]);
    game.clock.addHours(48);
    // The real commit is on its way when the two commanders agree on the proxy.
    const late = last([...(await absent.createCommit(2, utf8('late'))).outgoing]);
    const proxy = last(post(game, await axis.createProxy(2, null)));
    await allies.receive(proxy.bytes);
    post(game, await allies.createConsent(proxy.id));
    game.thread.push(late.bytes);
    await sync(game);
    expectSame(game.clients, 1);
    expect(absent.resolvedWindows[0]?.counted[2]).toBe(`standing:${proxy.id}`);
    for (let i = 0; i < 12; i++) {
      const watcher = await Session.open(axis.inviteMessage().bytes, game.ports(`race-${i}`));
      await deliver(game, watcher, shuffle(game.thread, random));
      expectSame([axis, watcher], 1);
    }
  });

  it('waits for a proxy that a commander counted in its reveal', async () => {
    const game = await startGame(3);
    const [axis, allies, absent] = [client(game, 0), client(game, 1), client(game, 2)];
    await commitAll(game, [0, 1]);
    await sync(game, [axis, allies]);
    game.clock.addHours(48);
    const late = last([...(await absent.createCommit(2, utf8('late'))).outgoing]);
    const proxy = last(post(game, await axis.createProxy(2, null)));
    await allies.receive(proxy.bytes);
    const report = await allies.createConsent(proxy.id);
    const [consent, reveal] = report.outgoing;
    expect(reveal?.message).toMatchObject({ kind: 'REVEAL', proxiedMask: 4 });
    // The absent player holds all commits and all reveals, but not the consent.
    await deliver(game, absent, game.thread);
    await axis.receive(late.bytes);
    await axis.receive(consent?.bytes ?? new Uint8Array());
    await axis.receive(reveal?.bytes ?? new Uint8Array());
    await absent.receive(reveal?.bytes ?? new Uint8Array());
    for (const message of axis.ownMessages(0)) await absent.receive(message.bytes);
    expect(absent.currentWindow).toBe(0);
    expect(absent.status().seats[2]).toMatchObject({ waitingFor: 'consent' });
    await absent.receive(consent?.bytes ?? new Uint8Array());
    expectSame([axis, absent], 1);
  });

  it('voids a consent that its sender signs after a reveal', async () => {
    const game = await startGame(3);
    const [axis, allies] = [client(game, 0), client(game, 1)];
    await commitAll(game, [0, 1, 2]);
    await sync(game, [allies]);
    const { stateHash } = axis;
    const proxy = forge(game, 0, {
      kind: 'PROXY',
      stateHash,
      target: 2,
      mode: 'orders',
      salt: random(32),
      orders: utf8('changed plan'),
    });
    game.clock.addHours(48);
    await allies.receive(proxy.bytes);
    expect(await refusal(allies.createConsent(proxy.id))).toBe('reveals-out');
    const consent = forge(game, 1, {
      kind: 'CONSENT',
      stateHash,
      targetId: fromHex(proxy.id),
    });
    const revealed = allies.ownMessages(0).filter((m) => m.message.kind === 'REVEAL');
    await axis.receive(last(revealed).bytes);
    await axis.receive(proxy.bytes);
    expect(await give(axis, consent)).toBe('rejected:consent-too-late');
    game.thread.push(proxy.bytes, consent.bytes);
    await sync(game);
    expectSame(game.clients, 1);
    expect(axis.resolvedWindows[0]?.counted[2]).toMatch(/^own:/);
  });

  it('uses standing orders for a seat that does not reveal', async () => {
    const game = await startGame(3);
    const [axis, allies] = [client(game, 0), client(game, 1)];
    await commitAll(game, [0, 1, 2]);
    await sync(game, [axis, allies]);
    expect(axis.status()).toMatchObject({ phase: 'reveal', waitingOn: [2] });
    game.clock.addHours(48);
    expect(await refusal(axis.createProxy(2, utf8('new orders')))).toBe('reveals-out');
    const proxy = last(post(game, await axis.createProxy(2, null)));
    expect(proxy.message).toMatchObject({ kind: 'PROXY', mode: 'withheld' });
    await allies.receive(proxy.bytes);
    post(game, await allies.createConsent(proxy.id));
    await sync(game, [axis, allies]);
    expectSame([axis, allies], 1);
    await sync(game);
    expectSame(game.clients, 1);
  });

  it('settles a disputed commit with standing orders', async () => {
    const game = await startGame(3);
    const [axis, allies] = [client(game, 0), client(game, 1)];
    await commitAll(game, [0, 1]);
    const { stateHash } = axis;
    for (let i = 0; i < 2; i++) {
      const body: Body = { kind: 'COMMIT', stateHash, commit: random(32) };
      game.thread.push(forge(game, 2, body).bytes);
    }
    for (const session of [axis, allies]) {
      await session.receive(encodeBundle(session.gameId, game.thread));
    }
    game.clock.addHours(48);
    const proxy = last(post(game, await axis.createProxy(2, null)));
    await allies.receive(proxy.bytes);
    post(game, await allies.createConsent(proxy.id));
    await sync(game, [axis, allies]);
    expectSame([axis, allies], 1);
  });

  it('lets the next seat of the side act for an absent commander-in-chief', async () => {
    const game = await startGame(3);
    const [absent, allies, deputy] = [client(game, 0), client(game, 1), client(game, 2)];
    await commitAll(game, [1, 2]);
    await sync(game, [allies, deputy]);
    game.clock.addHours(48);
    const proxy = last(post(game, await deputy.createProxy(0, utf8('deputy orders'))));
    await allies.receive(proxy.bytes);
    post(game, await allies.createConsent(proxy.id));
    await sync(game, [allies, deputy]);
    expectSame([allies, deputy], 1);
    await sync(game);
    expect(absent.currentWindow).toBe(1);
  });

  it('proxies two absent seats in one window', async () => {
    const game = await startGame(6);
    const present = [0, 1, 4, 5].map((seat) => client(game, seat));
    const [axis, allies] = [client(game, 0), client(game, 1)];
    await commitAll(game, [0, 1, 4, 5]);
    await sync(game, present);
    game.clock.addHours(48);
    expect(await refusal(axis.createProxy(2, null))).toBe('seats-missing');
    const first = last(post(game, await axis.createProxy(2, utf8('a'), [3])));
    await sync(game, present);
    const second = last(post(game, await allies.createProxy(3, utf8('b'), [2])));
    await sync(game, present);
    post(game, await allies.createConsent(first.id));
    post(game, await axis.createConsent(second.id));
    await sync(game, present);
    expectSame(present, 1);
  });

  it('waits for a side with one seat, unless the options permit standing orders', async () => {
    for (const soleSideStanding of [false, true]) {
      const game = await startGame(2, { soleSideStanding });
      const axis = client(game, 0);
      await commitAll(game, [0]);
      game.clock.addHours(48);
      expect(await refusal(axis.createProxy(1, utf8('surrender')))).toBe('not-your-seat');
      if (soleSideStanding) {
        post(game, await axis.createProxy(1, null));
        await sync(game);
        expectSame(game.clients, 1);
      } else {
        expect(await refusal(axis.createProxy(1, null))).toBe('not-your-seat');
      }
    }
  });

  it('rejects two proposals by one author, and the consent selects one', async () => {
    const game = await startGame(3);
    const [axis, allies] = [client(game, 0), client(game, 1)];
    await commitAll(game, [0, 1]);
    await sync(game, [axis, allies]);
    game.clock.addHours(48);
    const first = last(post(game, await axis.createProxy(2, utf8('a'))));
    const second = last([...(await axis.createProxy(2, utf8('b'))).outgoing]);
    await allies.receive(first.bytes);
    expect(await give(allies, second)).toBe('rejected:equivocation');
    game.thread.push(second.bytes);
    post(game, await allies.createConsent(second.id));
    await sync(game);
    expectSame(game.clients, 1);
    expect(axis.resolvedWindows[0]?.counted[2]).toBe(`proxy:${second.id}`);
  });
});

describe('reseat', () => {
  async function takeSeat(game: TestGame, seat: number): Promise<{ next: Session; join: string }> {
    const next = await Session.open(client(game, 0).exportBundle(), game.ports('new player'));
    const join = next.createJoin(seat, 'New player');
    game.thread.push(join.bytes);
    return { next, join: join.id };
  }

  it('gives a seat to a new player with both consents', async () => {
    const game = await startGame(4);
    const [axis, allies, former, other] = game.clients as [Session, Session, Session, Session];
    await commitAll(game, [0, 1, 2, 3]);
    await sync(game);
    await commitAll(game, [0, 1, 3]);
    const { next, join } = await takeSeat(game, 2);
    const present = [axis, allies, other, next];
    await sync(game, present);
    const reseat = last(post(game, await axis.createReseat(join)));
    await sync(game, present);
    expect(next.status().seats[2]?.own).toBe(false);
    post(game, await axis.createConsent(reseat.id));
    await sync(game, present);
    expect(next.status().seats[2]?.own).toBe(false);
    post(game, await allies.createConsent(reseat.id));
    await sync(game, present);
    expect(next.status().seats[2]).toMatchObject({ own: true, name: 'New player' });

    const old = last([...(await former.createCommit(2, utf8('old'))).outgoing]);
    expect(await give(axis, old)).toBe('rejected:seat-replaced');
    post(game, await next.createCommit(2, utf8('new')));
    await sync(game, present);
    expectSame(present, 2);

    await sync(game);
    expectSame([axis, former], 2);
    for (let i = 0; i < 8; i++) {
      const watcher = await Session.open(axis.inviteMessage().bytes, game.ports(`w${i}`));
      await deliver(game, watcher, shuffle(game.thread, random));
      expectSame([axis, watcher], 2);
    }
  });

  it('starts at the next window when the former holder sent a commit', async () => {
    const game = await startGame(3);
    const [axis, allies, former] = game.clients as [Session, Session, Session];
    post(game, await former.createCommit(2, utf8('last orders')));
    const { next, join } = await takeSeat(game, 2);
    await sync(game, [axis, allies, next]);
    const reseat = last(post(game, await axis.createReseat(join)));
    expect(reseat.message).toMatchObject({ kind: 'RESEAT', fromWindow: 1 });
    await sync(game);
    post(game, await axis.createConsent(reseat.id));
    post(game, await allies.createConsent(reseat.id));
    await commitAll(game, [0, 1]);
    await sync(game);
    expectSame(game.clients, 1);
    expect(former.status().seats[2]?.own).toBe(false);
    await commitAll(game, [0, 1]);
    await deliver(game, next, game.thread);
    post(game, await next.createCommit(2, utf8('first orders')));
    await sync(game, [axis, allies, next, former]);
    expectSame([axis, allies, next, former], 2);
  });

  it('replaces a lost key in a game with two seats, for the host and for the guest', async () => {
    for (const lost of [0, 1]) {
      const game = await startGame(2);
      const stays = client(game, 1 - lost);
      const next = await Session.open(stays.exportBundle(), game.ports('new phone'));
      const join = next.createJoin(lost, 'Same person');
      await stays.receive(join.bytes);
      const reseat = last(post(game, await stays.createReseat(join.id)));
      post(game, await stays.createConsent(reseat.id));
      await deliver(game, next, game.thread);
      post(game, await stays.createCommit(1 - lost, utf8('a')));
      post(game, await next.createCommit(lost, utf8('b')));
      await sync(game, [stays, next]);
      expectSame([stays, next], 1);
    }
  });

  it('refuses consent when the current holder is active', async () => {
    const game = await startGame(3);
    const [axis, allies, active] = game.clients as [Session, Session, Session];
    const { join } = await takeSeat(game, 2);
    await sync(game);
    const reseat = last(post(game, await axis.createReseat(join)));
    await allies.receive(reseat.bytes);
    await allies.receive(last([...(await active.createCommit(2, utf8('x'))).outgoing]).bytes);
    expect(await refusal(allies.createConsent(reseat.id))).toBe('seat-active');
  });
});

describe('recovery', () => {
  it('opens the last window again after a late agreement', async () => {
    const game = await startGame(3);
    const [axis, allies, slow] = game.clients as [Session, Session, Session];
    await commitAll(game, [0, 1, 2]);
    await sync(game, [axis, allies]);
    game.clock.addHours(48);
    // The commanders agree on standing orders while the late reveal is on its way.
    const proxy = last(post(game, await axis.createProxy(2, null)));
    await allies.receive(proxy.bytes);
    const consent = last(post(game, await allies.createConsent(proxy.id)));
    const others = game.thread.filter((bytes) => {
      const { id } = decodeMessage(bytes);
      return id !== proxy.id && id !== consent.id;
    });
    await deliver(game, slow, others);
    expect(slow.currentWindow).toBe(1);
    await sync(game, [axis, allies]);
    expect(hashes(game).size).toBe(2);

    expect(await give(slow, consent)).toBe('rejected:wrong-window');
    const report = await slow.receive(proxy.bytes);
    expect(codeOf(report.results[0])).toBe('held:history-changed');
    expect(report.rewound).toBe(0);
    expect(slow.status().changedWindows).toEqual([]);
    expectSame([axis, allies, slow], 1);
    await commitAll(game, [0, 1, 2]);
    await sync(game);
    expectSame(game.clients, 2);
  });

  it('rebuilds after an agreement about an older window', async () => {
    const game = await startGame(3);
    const { stateHash } = client(game, 0);
    for (let window = 0; window < 2; window++) {
      await commitAll(game, [0, 1, 2]);
      await sync(game);
    }
    const proxy = forge(
      game,
      0,
      {
        kind: 'PROXY',
        stateHash,
        target: 2,
        mode: 'withheld',
        salt: new Uint8Array(32),
        orders: new Uint8Array(0),
      },
      { window: 0 },
    );
    const consent = forge(
      game,
      1,
      { kind: 'CONSENT', stateHash, targetId: fromHex(proxy.id) },
      { window: 0 },
    );
    for (const session of game.clients) {
      await session.receiveMany([proxy.bytes, consent.bytes]);
      expect(session.currentWindow).toBe(2);
      expect(session.status().changedWindows).toEqual([0]);
    }
    const rebuilt = await Promise.all(game.clients.map((session) => session.rebuild()));
    expectSame(rebuilt, 1);
    expect(rebuilt[0]?.status().changedWindows).toEqual([]);
    // The old commits for window 1 use the old state. They do not count.
    expect(rebuilt[0]?.status().waitingOn).toEqual([0, 1, 2]);
  });

  it('restores from a log, secrets and a snapshot', async () => {
    const game = await startGame(3);
    await commitAll(game, [0, 1, 2]);
    await sync(game);
    await commitAll(game, [0]);
    const axis = client(game, 0);
    const saved = {
      messages: axis.exportLog(),
      secrets: decodeSecrets(encodeSecrets(axis.secrets())),
    };
    const snapshot = axis.snapshot();
    if (snapshot === null) throw new Error('no snapshot');
    const fast = await Session.restore(
      { ...saved, snapshot: decodeSnapshot(encodeSnapshot(snapshot)) },
      game.ports('fast'),
    );
    const full = await Session.restore(saved, game.ports('full'));
    expect(fast.status()).toEqual(axis.status());
    expectSame([axis, fast, full], 1);
    await commitAll(game, [1, 2]);
    await sync(game, [client(game, 1), client(game, 2)]);
    for (const session of [fast, full, axis]) {
      // The restored client still has the salt, so it can reveal.
      const reports = await deliver(game, session, [...game.thread]);
      expect(reports.flatMap((report) => report.outgoing)).toHaveLength(1);
    }
    await sync(game);
    expectSame([...game.clients, fast, full], 2);
  });

  it('checks all signatures of a log that comes without a snapshot', async () => {
    const game = await startGame(2);
    await commitAll(game, [0, 1]);
    await sync(game);
    const axis = client(game, 0);
    const messages = axis.exportLog();
    const at = messages.findIndex((bytes) => decodeMessage(bytes).message.kind === 'REVEAL');
    const damaged = messages[at]?.slice() ?? new Uint8Array();
    damaged[damaged.length - 1] = (damaged.at(-1) ?? 0) ^ 1;
    messages[at] = damaged;
    const session = await Session.restore({ messages }, game.ports('strict'));
    expect(session.currentWindow).toBe(0);
    expect(session.status().unverified).toBe(1);
  });

  it('keeps its window when the rules engine fails, and continues later', async () => {
    const game = await startGame(2);
    const ports = game.ports('fails');
    let broken = true;
    const session = await Session.open(client(game, 0).exportBundle(), {
      ...ports,
      rules: {
        initial: (setup) => ports.rules.initial(setup),
        resolve: (input) => {
          if (broken) throw new Error('engine');
          return ports.rules.resolve(input);
        },
      },
    });
    await commitAll(game, [0, 1]);
    await sync(game);
    await expect(session.receiveMany(game.thread)).rejects.toThrow('engine');
    expect(session.currentWindow).toBe(0);
    broken = false;
    await session.receiveMany([]);
    expectSame([client(game, 0), session], 1);
  });

  it('exports a bundle from one window onward', async () => {
    const game = await startGame(2);
    await commitAll(game, [0, 1]);
    await sync(game);
    await commitAll(game, [0]);
    const bundle = decodeBundle(client(game, 0).exportBundle(1));
    expect(bundle.messages.map((bytes) => decodeMessage(bytes).message.kind)).toEqual(['COMMIT']);
  });

  it('does not put private data in a bundle', async () => {
    const game = await startGame(2);
    const axis = client(game, 0);
    await axis.createCommit(0, utf8('secret plan'));
    const bundle = toHex(axis.exportBundle());
    const secrets = axis.secrets();
    expect(bundle).not.toContain(toHex(utf8('secret plan')));
    for (const key of secrets.seatKeys) expect(bundle).not.toContain(toHex(key.privateKey));
    for (const item of secrets.pending) expect(bundle).not.toContain(toHex(item.salt));
  });
});

it('checks a commit with the documented function', async () => {
  const game = await startGame(2);
  const axis = client(game, 0);
  const commit = last([...(await axis.createCommit(0, utf8('x'))).outgoing]).message;
  const pending = axis.secrets().pending[0];
  if (commit.kind !== 'COMMIT' || pending === undefined) throw new Error('no commit');
  expect(commit.commit).toEqual(commitHash({ gameId: axis.gameId, ...pending }));
  expect(makeKeyPair(random).publicKey).toHaveLength(32);
});

afterAll(() => {
  // Each rejection code has a negative test in this file. hostile.test.ts tests the last two.
  expect(MESSAGE_CODES.filter((code) => !seen.has(code))).toEqual(['game-over', 'log-full']);
});
