/** Canonical binary writer and reader. See docs/rules/00-kernel.md section 4. */

export type DecodeErrorCode =
  | 'truncated'
  | 'trailing-bytes'
  | 'not-canonical'
  | 'bad-value'
  | 'bad-magic'
  | 'unknown-version'
  | 'unknown-section'
  | 'missing-section'
  | 'unknown-order-type';

/** The input bytes are not a valid encoding. `code` is stable. */
export class DecodeError extends Error {
  readonly code: DecodeErrorCode;

  constructor(code: DecodeErrorCode, message: string) {
    super(message);
    this.name = 'DecodeError';
    this.code = code;
  }
}

/** Limit of a zigzag value. The zigzag code must stay a safe integer. */
const MAX_SIGNED = (Number.MAX_SAFE_INTEGER - 1) / 2;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function checkRange(value: number, min: number, max: number, type: string): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${value} does not fit ${type}.`);
  }
}

/** Map keys in ascending numeric order. */
export function sortedKeys(map: ReadonlyMap<number, unknown>): number[] {
  return [...map.keys()].sort((a, b) => a - b);
}

/** Map values in ascending order of their numeric keys. */
export function sortedValues<V>(map: ReadonlyMap<number, V>): V[] {
  return sortedKeys(map).map((key) => map.get(key) as V);
}

export class ByteWriter {
  private buffer: Uint8Array;
  private length = 0;

  constructor(capacity = 256) {
    this.buffer = new Uint8Array(Math.max(16, capacity));
  }

  /** A copy of the bytes written. */
  finish(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }

  u8(value: number): void {
    checkRange(value, 0, 0xff, 'u8');
    this.reserve(1);
    this.buffer[this.length++] = value;
  }

  /** Little-endian. */
  u16(value: number): void {
    checkRange(value, 0, 0xffff, 'u16');
    this.reserve(2);
    this.buffer[this.length++] = value;
    this.buffer[this.length++] = value >>> 8;
  }

  /** Little-endian. */
  u32(value: number): void {
    checkRange(value, 0, 0xffffffff, 'u32');
    this.reserve(4);
    this.buffer[this.length++] = value;
    this.buffer[this.length++] = value >>> 8;
    this.buffer[this.length++] = value >>> 16;
    this.buffer[this.length++] = value >>> 24;
  }

  bool(value: boolean): void {
    this.u8(value ? 1 : 0);
  }

  /** Unsigned varint: 7 bits in each byte, low bits first. */
  uvarint(value: number): void {
    checkRange(value, 0, Number.MAX_SAFE_INTEGER, 'uvarint');
    this.reserve(8);
    let rest = value;
    while (rest >= 0x80) {
      const low = rest % 0x80;
      this.buffer[this.length++] = low + 0x80;
      rest = (rest - low) / 0x80;
    }
    this.buffer[this.length++] = rest;
  }

  /** Signed varint with zigzag code: 0, -1, 1, -2, 2 become 0, 1, 2, 3, 4. */
  svarint(value: number): void {
    checkRange(value, -MAX_SIGNED, MAX_SIGNED, 'svarint');
    this.uvarint(value < 0 ? -2 * value - 1 : 2 * value);
  }

  /** Bytes with no length prefix. */
  raw(bytes: Uint8Array): void {
    this.reserve(bytes.length);
    this.buffer.set(bytes, this.length);
    this.length += bytes.length;
  }

  /** Bytes with a uvarint length prefix. */
  bytes(bytes: Uint8Array): void {
    this.uvarint(bytes.length);
    this.raw(bytes);
  }

  /** UTF-8 text with a uvarint length prefix. Throws when the text has a lone surrogate. */
  string(text: string): void {
    const bytes = utf8Encoder.encode(text);
    // One byte for each UTF-16 unit means ASCII. Only other text can hold a surrogate.
    if (bytes.length !== text.length && utf8Decoder.decode(bytes) !== text) {
      throw new RangeError('The text has a lone surrogate.');
    }
    this.bytes(bytes);
  }

  list<T>(items: readonly T[], write: (item: T) => void): void {
    this.uvarint(items.length);
    for (const item of items) write(item);
  }

  /** A map with non-negative integer keys. Entries go out in ascending key order. */
  map<V>(map: ReadonlyMap<number, V>, writeValue: (value: V, key: number) => void): void {
    this.uvarint(map.size);
    for (const key of sortedKeys(map)) {
      this.uvarint(key);
      writeValue(map.get(key) as V, key);
    }
  }

  private reserve(count: number): void {
    const needed = this.length + count;
    if (needed <= this.buffer.length) return;
    const bigger = new Uint8Array(Math.max(needed, this.buffer.length * 2));
    bigger.set(this.buffer.subarray(0, this.length));
    this.buffer = bigger;
  }
}

/** Reads what ByteWriter wrote. It rejects each input that ByteWriter cannot make. */
export class ByteReader {
  private readonly buffer: Uint8Array;
  private position = 0;

  constructor(bytes: Uint8Array) {
    this.buffer = bytes;
  }

  get remaining(): number {
    return this.buffer.length - this.position;
  }

  /** Call this after the last read. Throws when bytes are left. */
  finish(): void {
    if (this.remaining > 0) {
      throw new DecodeError(
        'trailing-bytes',
        `Unread bytes after the end of the data: ${this.remaining}.`,
      );
    }
  }

  u8(): number {
    this.need(1);
    return this.buffer[this.position++]!;
  }

  u16(): number {
    this.need(2);
    return this.u8() | (this.u8() << 8);
  }

  u32(): number {
    this.need(4);
    return (this.u8() | (this.u8() << 8) | (this.u8() << 16) | (this.u8() << 24)) >>> 0;
  }

  bool(): boolean {
    const value = this.u8();
    if (value > 1) throw new DecodeError('bad-value', `${value} is not a boolean.`);
    return value === 1;
  }

  uvarint(): number {
    let value = 0;
    let factor = 1;
    // 8 bytes hold 56 bits. A sum above 2^53 can lose its low bits, but it stays above the limit.
    for (let i = 0; i < 8; i++) {
      const byte = this.u8();
      value += (byte & 0x7f) * factor;
      if (byte < 0x80) {
        if (byte === 0 && i > 0) throw new DecodeError('not-canonical', 'A varint is too long.');
        if (value > Number.MAX_SAFE_INTEGER) break;
        return value;
      }
      factor *= 0x80;
    }
    throw new DecodeError('bad-value', 'A varint is larger than 2^53 - 1.');
  }

  svarint(): number {
    const code = this.uvarint();
    if (code === Number.MAX_SAFE_INTEGER) {
      throw new DecodeError('bad-value', 'A signed varint is out of range.');
    }
    return code % 2 === 0 ? code / 2 : -(code + 1) / 2;
  }

  /** A copy of the next `length` bytes. */
  raw(length: number): Uint8Array {
    this.need(length);
    this.position += length;
    return this.buffer.slice(this.position - length, this.position);
  }

  bytes(): Uint8Array {
    return this.raw(this.uvarint());
  }

  string(): string {
    const bytes = this.bytes();
    try {
      return utf8Decoder.decode(bytes);
    } catch {
      throw new DecodeError('bad-value', 'The text is not valid UTF-8.');
    }
  }

  /** An item count. Each item takes one byte or more, so a count above `remaining` is wrong. */
  count(): number {
    const count = this.uvarint();
    if (count > this.remaining) {
      throw new DecodeError('truncated', `${count} items do not fit in ${this.remaining} bytes.`);
    }
    return count;
  }

  list<T>(read: () => T): T[] {
    const count = this.count();
    const items: T[] = [];
    for (let i = 0; i < count; i++) items.push(read());
    return items;
  }

  map<V>(readValue: (key: number) => V): Map<number, V> {
    const count = this.count();
    const map = new Map<number, V>();
    let previous = -1;
    for (let i = 0; i < count; i++) {
      const key = this.uvarint();
      if (key <= previous) {
        throw new DecodeError('not-canonical', `Map key ${key} follows key ${previous}.`);
      }
      previous = key;
      map.set(key, readValue(key));
    }
    return map;
  }

  private need(count: number): void {
    if (count > this.remaining) {
      throw new DecodeError(
        'truncated',
        `The data ends early: ${count} bytes needed, ${this.remaining} left.`,
      );
    }
  }
}
