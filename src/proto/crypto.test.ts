import { describe, expect, it } from 'vitest';
import { concat, fromHex, toHex, utf8 } from './bytes';
import {
  commitHash,
  gameIdOf,
  makeKeyPair,
  positionHash,
  publicKeyOf,
  signBytes,
  verifyBytes,
  windowSeed,
} from './crypto';
import type { SeedEntry } from './crypto';
import * as ed from '@noble/ed25519';
import { sha256 } from '@noble/hashes/sha2.js';
import { testRandom } from './testkit';

const random = testRandom('crypto');

describe('signatures', () => {
  it('matches RFC 8032 section 7.1 test 1', () => {
    const secret = fromHex('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60');
    expect(toHex(publicKeyOf(secret))).toBe(
      'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    );
    expect(toHex(ed.sign(new Uint8Array(0), secret))).toBe(
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    );
  });

  it('agrees with Web Crypto in both directions', async () => {
    const keys = makeKeyPair(random);
    const text = utf8('orders');
    const signed = concat(Uint8Array.of(10), utf8('CFNA/sig/1'), text);
    const publicKey = await crypto.subtle.importKey(
      'raw',
      keys.publicKey as BufferSource,
      'Ed25519',
      false,
      ['verify'],
    );
    const signature = signBytes(text, keys.privateKey);
    expect(
      await crypto.subtle.verify(
        'Ed25519',
        publicKey,
        signature as BufferSource,
        signed as BufferSource,
      ),
    ).toBe(true);
    const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
    const { publicKey: nativeKey, privateKey } = pair;
    const native = await crypto.subtle.sign('Ed25519', privateKey, signed as BufferSource);
    const raw = await crypto.subtle.exportKey('raw', nativeKey);
    expect(verifyBytes(text, new Uint8Array(native), new Uint8Array(raw))).toBe(true);
  });

  it('rejects a changed message, a wrong key, a short signature and a small-order key', () => {
    const keys = makeKeyPair(random);
    const signature = signBytes(utf8('a'), keys.privateKey);
    expect(verifyBytes(utf8('a'), signature, keys.publicKey)).toBe(true);
    expect(verifyBytes(utf8('b'), signature, keys.publicKey)).toBe(false);
    expect(verifyBytes(utf8('a'), signature, makeKeyPair(random).publicKey)).toBe(false);
    expect(verifyBytes(utf8('a'), signature.slice(1), keys.publicKey)).toBe(false);
    // The identity point, with R = identity and S = 0, passes a check without the strict option.
    const identity = new Uint8Array(32);
    identity[0] = 1;
    expect(verifyBytes(utf8('a'), concat(identity, new Uint8Array(32)), identity)).toBe(false);
  });
});

describe('hash layouts', () => {
  const gameId = new Uint8Array(16).fill(0x11);
  const salt = new Uint8Array(32).fill(0x22);
  const label = (text: string) => concat(Uint8Array.of(text.length), utf8(text));

  it('follows the documented commit layout', () => {
    const expected = sha256(
      concat(
        label('CFNA/commit/1'),
        gameId,
        fromHex('03000000'),
        fromHex('05'),
        salt,
        fromHex('02000000'),
        fromHex('abcd'),
      ),
    );
    expect(commitHash({ gameId, window: 3, seat: 5, salt, orders: fromHex('abcd') })).toEqual(
      expected,
    );
  });

  it('follows the documented seed layout and uses seat order', () => {
    const entries: SeedEntry[] = [
      { seat: 1, source: 'proxy', salt, orders: fromHex('ff') },
      { seat: 0, source: 'own', salt, orders: new Uint8Array(0) },
    ];
    const expected = sha256(
      concat(
        label('CFNA/seed/1'),
        gameId,
        fromHex('03000000'),
        fromHex('02'),
        fromHex('0000'),
        salt,
        fromHex('00000000'),
        fromHex('0101'),
        salt,
        fromHex('01000000'),
        fromHex('ff'),
      ),
    );
    expect(windowSeed(gameId, 3, entries)).toEqual(expected);
    expect(windowSeed(gameId, 3, [...entries].reverse())).toEqual(expected);
  });

  it('changes the commit, the seed and the position with each input', () => {
    const base = { gameId, window: 3, seat: 5, salt, orders: fromHex('abcd') };
    const hashes = [
      commitHash(base),
      commitHash({ ...base, window: 4 }),
      commitHash({ ...base, seat: 6 }),
      commitHash({ ...base, salt: random(32) }),
      commitHash({ ...base, orders: fromHex('abce') }),
      commitHash({ ...base, gameId: random(16) }),
      positionHash(gameId, 3, salt, salt),
      positionHash(gameId, 4, salt, salt),
      gameIdOf(1, utf8('x')),
      gameIdOf(2, utf8('x')),
    ];
    expect(new Set(hashes.map(toHex)).size).toBe(hashes.length);
  });
});
