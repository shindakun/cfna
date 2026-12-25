import * as ed from '@noble/ed25519';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { ByteWriter, concat, utf8 } from './bytes';

ed.hashes.sha512 = sha512;

export const HASH_BYTES = 32;
export const KEY_BYTES = 32;
export const SIGNATURE_BYTES = 64;
export const SALT_BYTES = 32;
export const GAME_ID_BYTES = 16;

export type RandomBytes = (length: number) => Uint8Array;

export const secureRandom: RandomBytes = (length) =>
  globalThis.crypto.getRandomValues(new Uint8Array(length));

/** One u8 length, then the ASCII label. The label separates the uses of a hash or a key. */
function domain(label: string): Uint8Array {
  const text = utf8(label);
  return concat(Uint8Array.of(text.length), text);
}

const DOMAIN = {
  game: domain('CFNA/game/1'),
  id: domain('CFNA/id/1'),
  signature: domain('CFNA/sig/1'),
  commit: domain('CFNA/commit/1'),
  seed: domain('CFNA/seed/1'),
  position: domain('CFNA/position/1'),
} as const;

export interface KeyPair {
  readonly privateKey: Uint8Array;
  readonly publicKey: Uint8Array;
}

export function makeKeyPair(random: RandomBytes = secureRandom): KeyPair {
  const privateKey = random(KEY_BYTES);
  return { privateKey, publicKey: ed.getPublicKey(privateKey) };
}

export function publicKeyOf(privateKey: Uint8Array): Uint8Array {
  return ed.getPublicKey(privateKey);
}

/** Signs the domain label and the unsigned message bytes. */
export function signBytes(unsigned: Uint8Array, privateKey: Uint8Array): Uint8Array {
  return ed.sign(concat(DOMAIN.signature, unsigned), privateKey);
}

/** Strict check: `zip215: false` rejects small-order public keys. */
export function verifyBytes(
  unsigned: Uint8Array,
  signature: Uint8Array,
  publicKey: Uint8Array,
): boolean {
  if (signature.length !== SIGNATURE_BYTES || publicKey.length !== KEY_BYTES) return false;
  try {
    return ed.verify(signature, concat(DOMAIN.signature, unsigned), publicKey, { zip215: false });
  } catch {
    return false;
  }
}

/** The id covers the unsigned bytes only. A second signature on the same content keeps the id. */
export function messageIdOf(unsigned: Uint8Array): Uint8Array {
  return sha256(concat(DOMAIN.id, unsigned));
}

/** The game id binds the rules version and the full body of the invite. */
export function gameIdOf(rulesVersion: number, inviteBody: Uint8Array): Uint8Array {
  const input = new ByteWriter().raw(DOMAIN.game).u32(rulesVersion).raw(inviteBody).finish();
  return sha256(input).slice(0, GAME_ID_BYTES);
}

export interface CommitInput {
  readonly gameId: Uint8Array;
  readonly window: number;
  readonly seat: number;
  readonly salt: Uint8Array;
  readonly orders: Uint8Array;
}

export function commitHash(input: CommitInput): Uint8Array {
  return sha256(
    new ByteWriter()
      .raw(DOMAIN.commit)
      .fixed(input.gameId, GAME_ID_BYTES)
      .u32(input.window)
      .u8(input.seat)
      .fixed(input.salt, SALT_BYTES)
      .u32(input.orders.length)
      .raw(input.orders)
      .finish(),
  );
}

/** Where the orders of a seat come from. The number goes into the seed. */
export const ORDER_SOURCE = { own: 0, proxy: 1, standing: 2 } as const;
export type OrderSource = keyof typeof ORDER_SOURCE;

export interface SeedEntry {
  readonly seat: number;
  readonly source: OrderSource;
  readonly salt: Uint8Array;
  readonly orders: Uint8Array;
}

/** The entries can come in any order. The hash uses seat order. */
export function windowSeed(
  gameId: Uint8Array,
  window: number,
  entries: readonly SeedEntry[],
): Uint8Array {
  const writer = new ByteWriter()
    .raw(DOMAIN.seed)
    .fixed(gameId, GAME_ID_BYTES)
    .u32(window)
    .u8(entries.length);
  for (const entry of [...entries].sort((a, b) => a.seat - b.seat)) {
    writer
      .u8(entry.seat)
      .u8(ORDER_SOURCE[entry.source])
      .fixed(entry.salt, SALT_BYTES)
      .u32(entry.orders.length)
      .raw(entry.orders);
  }
  return sha256(writer.finish());
}

/** The state hash that messages carry. It binds the engine hash to the game, window and roster. */
export function positionHash(
  gameId: Uint8Array,
  window: number,
  rosterId: Uint8Array,
  engineHash: Uint8Array,
): Uint8Array {
  return sha256(
    new ByteWriter()
      .raw(DOMAIN.position)
      .fixed(gameId, GAME_ID_BYTES)
      .u32(window)
      .fixed(rosterId, HASH_BYTES)
      .fixed(engineHash, HASH_BYTES)
      .finish(),
  );
}
