/**
 * Keyed random draws. See docs/rules/00-kernel.md section 3.
 *
 * A draw is a pure function of the seed, the day, the purpose and the ids. No draw changes
 * another draw. The core is the ChaCha20 block function of RFC 8439 section 2.3.
 */

/**
 * Registered purposes. An id is permanent: do not change it and do not use it again.
 * Rules file NN owns the ids NN * 100 to NN * 100 + 99.
 */
export const RandomPurpose = {
  /** Test vectors and the golden record. No rule uses it. */
  KernelTest: 1,
  /** Order of entry into a full hex. Ids: unit id, beat of the day. Rules file 03 section 5.3. */
  EntryPriority: 300,
} as const;
export type RandomPurpose = (typeof RandomPurpose)[keyof typeof RandomPurpose];

export const SEED_BYTES = 32;
const MAX_IDS = 255;
const UINT32_RANGE = 0x1_0000_0000;

function quarterRound(x: Uint32Array, ia: number, ib: number, ic: number, id: number): void {
  let a = x[ia]!;
  let b = x[ib]!;
  let c = x[ic]!;
  let d = x[id]!;
  a = (a + b) | 0;
  d ^= a;
  d = (d << 16) | (d >>> 16);
  c = (c + d) | 0;
  b ^= c;
  b = (b << 12) | (b >>> 20);
  a = (a + b) | 0;
  d ^= a;
  d = (d << 8) | (d >>> 24);
  c = (c + d) | 0;
  b ^= c;
  b = (b << 7) | (b >>> 25);
  x[ia] = a;
  x[ib] = b;
  x[ic] = c;
  x[id] = d;
}

/** The start state: four constants, eight key words, four input words. */
function startState(key: Uint32Array, input: ArrayLike<number>): Uint32Array {
  const x = new Uint32Array(16);
  x[0] = 0x61707865;
  x[1] = 0x3320646e;
  x[2] = 0x79622d32;
  x[3] = 0x6b206574;
  x.set(key, 4);
  x.set(input, 12);
  return x;
}

function twentyRounds(x: Uint32Array): void {
  for (let i = 0; i < 10; i++) {
    quarterRound(x, 0, 4, 8, 12);
    quarterRound(x, 1, 5, 9, 13);
    quarterRound(x, 2, 6, 10, 14);
    quarterRound(x, 3, 7, 11, 15);
    quarterRound(x, 0, 5, 10, 15);
    quarterRound(x, 1, 6, 11, 12);
    quarterRound(x, 2, 7, 8, 13);
    quarterRound(x, 3, 4, 9, 14);
  }
}

/** The ChaCha20 block function. `input` holds the counter word and the three nonce words. */
export function chacha20Block(key: Uint32Array, input: ArrayLike<number>): Uint32Array {
  const start = startState(key, input);
  const x = start.slice();
  twentyRounds(x);
  for (let i = 0; i < 16; i++) x[i] = x[i]! + start[i]!;
  return x;
}

/** Derives a new key from four input words. This is the HChaCha20 construction. */
function deriveKey(key: Uint32Array, input: ArrayLike<number>): Uint32Array {
  const x = startState(key, input);
  twentyRounds(x);
  const derived = new Uint32Array(8);
  derived.set(x.subarray(0, 4), 0);
  derived.set(x.subarray(12, 16), 4);
  return derived;
}

function seedKey(seed: Uint8Array): Uint32Array {
  if (seed.length !== SEED_BYTES) {
    throw new RangeError(`The seed must have ${SEED_BYTES} bytes. It has ${seed.length}.`);
  }
  const key = new Uint32Array(8);
  for (let i = 0; i < 8; i++) {
    const at = i * 4;
    key[i] = seed[at]! | (seed[at + 1]! << 8) | (seed[at + 2]! << 16) | (seed[at + 3]! << 24);
  }
  return key;
}

function checkWord(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value >= UINT32_RANGE) {
    throw new RangeError(`${name} must be an integer from 0 to 2^32 - 1. It is ${value}.`);
  }
  return value;
}

/** The word stream of one draw. */
class DrawWords {
  private readonly key: Uint32Array;
  private readonly message: Uint32Array;
  private block: Uint32Array;
  private position = 0;
  private attempt = 0;

  constructor(seed: Uint8Array, day: number, purpose: RandomPurpose, ids: readonly number[]) {
    if (ids.length > MAX_IDS) throw new RangeError(`A draw takes at most ${MAX_IDS} ids.`);
    this.key = seedKey(seed);
    // The words are day, purpose, header and ids, with zeros up to a multiple of 4.
    // The header holds the id count, so two different draws never give the same words.
    const length = 3 + ids.length;
    this.message = new Uint32Array(length + ((4 - (length % 4)) % 4));
    this.message[0] = checkWord(day, 'day');
    this.message[1] = checkWord(purpose, 'purpose');
    this.message[2] = ids.length;
    ids.forEach((id, i) => (this.message[3 + i] = checkWord(id, 'id')));
    this.block = this.makeBlock();
  }

  next(): number {
    if (this.position === 16) {
      this.attempt += 1;
      this.message[2] = (this.message[2]! & 0xff) | (this.attempt << 8);
      this.block = this.makeBlock();
      this.position = 0;
    }
    return this.block[this.position++]!;
  }

  /** A uniform integer from 0 to size - 1. It rejects the biased tail of the word range. */
  below(size: number): number {
    const limit = UINT32_RANGE - (UINT32_RANGE % size);
    let word = this.next();
    while (word >= limit) word = this.next();
    return word % size;
  }

  private makeBlock(): Uint32Array {
    let key = this.key;
    const last = this.message.length - 4;
    for (let at = 0; at < last; at += 4) key = deriveKey(key, this.message.subarray(at, at + 4));
    return chacha20Block(key, this.message.subarray(last));
  }
}

/** A uniform 32-bit unsigned integer. The same arguments always give the same value. */
export function draw(
  seed: Uint8Array,
  day: number,
  purpose: RandomPurpose,
  ...ids: readonly number[]
): number {
  return new DrawWords(seed, day, purpose, ids).next();
}

/** A uniform integer from min to max, both included. It has no modulo bias. */
export function drawInt(
  seed: Uint8Array,
  day: number,
  purpose: RandomPurpose,
  ids: readonly number[],
  min: number,
  max: number,
): number {
  const size = max - min + 1;
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || size < 1 || size > UINT32_RANGE) {
    throw new RangeError(`Bad draw range: ${min} to ${max}.`);
  }
  return min + new DrawWords(seed, day, purpose, ids).below(size);
}

/**
 * An integer percent from 100 - spread to 100 + spread. The mean is 100. Values near 100 are
 * more frequent: the value is the sum of two uniform integers (a triangular distribution).
 */
export function drawVariance(
  seed: Uint8Array,
  day: number,
  purpose: RandomPurpose,
  ids: readonly number[],
  spread: number,
): number {
  if (!Number.isInteger(spread) || spread < 0 || spread > 100) {
    throw new RangeError(`The spread must be an integer from 0 to 100. It is ${spread}.`);
  }
  const words = new DrawWords(seed, day, purpose, ids);
  return 100 - spread + words.below(spread + 1) + words.below(spread + 1);
}
