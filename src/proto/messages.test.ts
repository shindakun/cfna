import { describe, expect, it } from 'vitest';
import { concat, toHex } from './bytes';
import { makeKeyPair, verifyBytes } from './crypto';
import { ProtoError } from './errors';
import {
  HOST,
  decodeBundle,
  decodeMessage,
  encodeBundle,
  inviteGameId,
  isBundle,
  signMessage,
} from './messages';
import type { Body, Message } from './messages';
import { decodeSecrets, decodeSnapshot, encodeSecrets, encodeSnapshot } from './records';
import { TEST_RULES_VERSION, testRandom, testSetup } from './testkit';

const random = testRandom('messages');
const keys = makeKeyPair(random);
const stateHash = random(32);
const entry = { name: 'Ren\u00e9', publicKey: keys.publicKey, joinSignature: random(64) };
const setup = testSetup(10, { engineOptions: random(9), soleSideStanding: true });
const invite = { kind: 'INVITE', nonce: random(16), hostKey: keys.publicKey, setup } as const;

const code = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof ProtoError) return error.code;
    throw error;
  }
  return 'no error';
};

const bodies: Body[] = [
  invite,
  { kind: 'JOIN', name: 'Player', publicKey: keys.publicKey },
  { kind: 'ROSTER', entries: [entry, { ...entry, name: 'B' }] },
  { kind: 'COMMIT', stateHash, commit: random(32) },
  { kind: 'REVEAL', stateHash, proxiedMask: 1023, salt: random(32), orders: random(3000) },
  { kind: 'PROXY', stateHash, target: 4, mode: 'orders', salt: random(32), orders: random(20) },
  {
    kind: 'PROXY',
    stateHash,
    target: 4,
    mode: 'withheld',
    salt: new Uint8Array(32),
    orders: new Uint8Array(0),
  },
  { kind: 'CONSENT', stateHash, targetId: random(32) },
  { kind: 'RESEAT', stateHash, target: 9, fromWindow: 400, entry },
];

function build(body: Body): Message {
  const gameId =
    body.kind === 'INVITE' ? inviteGameId(TEST_RULES_VERSION, body) : new Uint8Array(16);
  const sender = body.kind === 'INVITE' || body.kind === 'ROSTER' ? HOST : 3;
  return { gameId, rulesVersion: TEST_RULES_VERSION, window: 0, sender, ...body };
}

describe('message codec', () => {
  it.each(bodies.map((body) => [body.kind, body] as const))('round-trips %s', (_, body) => {
    const message = build(body);
    const signed = signMessage(message, keys.privateKey);
    const decoded = decodeMessage(signed.bytes);
    expect(decoded.message).toEqual(message);
    expect(decoded.id).toBe(signed.id);
    expect(decoded.bytes).toEqual(signed.bytes);
    expect(verifyBytes(decoded.unsigned, decoded.signature, keys.publicKey)).toBe(true);
  });

  it.each(bodies.map((body) => [body.kind, body] as const))(
    'rejects each short form of %s, and extra bytes',
    (_, body) => {
      const { bytes } = signMessage(build(body), keys.privateKey);
      const step = bytes.length > 500 ? 97 : 1;
      for (let length = 0; length < bytes.length; length += step) {
        expect(code(() => decodeMessage(bytes.slice(0, length)))).not.toBe('no error');
      }
      expect(code(() => decodeMessage(concat(bytes, Uint8Array.of(0))))).toBe('malformed');
    },
  );

  it('rejects a wrong wire version, an unknown kind and an unknown sender', () => {
    const { bytes } = signMessage(build(bodies[3] as Body), keys.privateKey);
    const change = (at: number, value: number) => {
      const copy = bytes.slice();
      copy[at] = value;
      return () => decodeMessage(copy);
    };
    expect(code(change(0, 2))).toBe('wrong-wire-version');
    expect(code(change(1, 99))).toBe('malformed');
    expect(code(change(20, 12))).toBe('unknown-seat');
  });

  it('binds the invite to the game id', () => {
    const message = build(invite);
    const changed = { ...message, setup: { ...setup, proxyWaitHours: 1 } } as Message;
    expect(code(() => decodeMessage(signMessage(changed, keys.privateKey).bytes))).toBe(
      'bad-game-id',
    );
  });

  it('requires 2 to 10 seats and one commander on each side', () => {
    const withSeats = (seats: typeof setup.seats) => () =>
      inviteGameId(1, { ...invite, setup: { ...setup, seats } });
    expect(code(withSeats(setup.seats.slice(0, 1)))).toBe('malformed');
    expect(code(withSeats([...setup.seats, ...setup.seats]))).toBe('malformed');
    expect(code(withSeats(setup.seats.map((seat) => ({ ...seat, commander: true }))))).toBe(
      'malformed',
    );
  });

  it('round-trips a bundle and rejects a bundle in a bundle', () => {
    const messages = bodies.map((body) => signMessage(build(body), keys.privateKey));
    const { gameId } = messages.find(({ message }) => message.kind === 'JOIN')!.message;
    const items = messages
      .filter(({ message }) => message.kind !== 'INVITE')
      .map(({ bytes }) => bytes);
    const bundle = encodeBundle(gameId, items);
    expect(isBundle(bundle)).toBe(true);
    expect(decodeBundle(bundle)).toEqual({ gameId, messages: items });
    expect(code(() => decodeBundle(bundle.slice(0, -1)))).toBe('truncated');
    expect(code(() => decodeMessage(bundle))).toBe('malformed');
  });

  it('survives random bytes without an unexpected error', () => {
    for (let i = 0; i < 3000; i++) {
      const bytes = concat(Uint8Array.of(1, i % 11), random(i % 300));
      expect(code(() => decodeMessage(bytes))).not.toBe('');
      expect(code(() => decodeBundle(bytes))).not.toBe('');
    }
  });
});

describe('local records', () => {
  it('round-trips secrets and snapshots', () => {
    const secrets = {
      hostKey: random(32),
      seatKeys: [{ seat: 3, privateKey: random(32) }],
      pending: [{ seat: 3, window: 200, stateHash, salt: random(32), orders: random(50) }],
    };
    expect(decodeSecrets(encodeSecrets(secrets))).toEqual(secrets);
    const empty = { hostKey: null, seatKeys: [], pending: [] };
    expect(decodeSecrets(encodeSecrets(empty))).toEqual(empty);
    const snapshot = {
      gameId: random(16),
      window: 1,
      state: random(500),
      engineHash: random(32),
      openedAt: 1_790_000_000_000,
      history: [
        {
          window: 0,
          position: random(32),
          seed: random(32),
          engineHash: random(32),
          counted: [`own:${toHex(random(32))}`, `standing:${toHex(random(32))}`],
        },
      ],
    };
    expect(decodeSnapshot(encodeSnapshot(snapshot))).toEqual({
      ...snapshot,
      over: false,
      verified: new Uint8Array(0),
    });
    const full = { ...snapshot, over: true, verified: random(48) };
    expect(decodeSnapshot(encodeSnapshot(full))).toEqual(full);
    // Version 1 has no flags and no digests. The M2 build wrote it.
    const old = encodeSnapshot(snapshot).slice(0, -2);
    old[0] = 1;
    expect(decodeSnapshot(old)).toMatchObject({ window: 1, over: false });
  });
});
