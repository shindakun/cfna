import { ProtoError } from './errors';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

export function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || /[^0-9a-f]/.test(hex)) throw new ProtoError('malformed', 'hex');
  return Uint8Array.from({ length: hex.length / 2 }, (_, i) =>
    Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16),
  );
}

/** Builds a byte string. All fixed-size integers are little-endian. */
export class ByteWriter {
  private readonly parts: Uint8Array[] = [];

  u8(value: number): this {
    if (!Number.isInteger(value) || value < 0 || value > 0xff) throw new RangeError('u8');
    this.parts.push(Uint8Array.of(value));
    return this;
  }

  u32(value: number): this {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new RangeError('u32');
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, value, true);
    this.parts.push(out);
    return this;
  }

  /** Unsigned LEB128, shortest form, 0 to 2^32 - 1. */
  varint(value: number): this {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new RangeError('varint');
    const out: number[] = [];
    let rest = value;
    while (rest > 0x7f) {
      out.push((rest % 0x80) + 0x80);
      rest = Math.floor(rest / 0x80);
    }
    out.push(rest);
    this.parts.push(Uint8Array.from(out));
    return this;
  }

  raw(bytes: Uint8Array): this {
    this.parts.push(bytes);
    return this;
  }

  /** Bytes with an exact length. */
  fixed(bytes: Uint8Array, length: number): this {
    if (bytes.length !== length) throw new RangeError(`expected ${length} bytes`);
    return this.raw(bytes);
  }

  /** Varint length, then the bytes. */
  blob(bytes: Uint8Array): this {
    return this.varint(bytes.length).raw(bytes);
  }

  text(value: string): this {
    return this.blob(utf8(value));
  }

  finish(): Uint8Array {
    return concat(...this.parts);
  }
}

/** Reads a byte string. It rejects short input and values that are not in the shortest form. */
export class ByteReader {
  private at = 0;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get offset(): number {
    return this.at;
  }

  get remaining(): number {
    return this.bytes.length - this.at;
  }

  /** Returns a copy, so the result does not keep a large input alive. */
  fixed(length: number): Uint8Array {
    if (length > this.remaining) throw new ProtoError('truncated');
    const out = this.bytes.slice(this.at, this.at + length);
    this.at += length;
    return out;
  }

  u8(): number {
    const value = this.bytes[this.at];
    if (value === undefined) throw new ProtoError('truncated');
    this.at += 1;
    return value;
  }

  varint(): number {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < 5; i++) {
      const byte = this.u8();
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) {
        if (byte === 0 && i > 0) throw new ProtoError('malformed', 'long varint');
        if (value > 0xffffffff) throw new ProtoError('malformed', 'varint range');
        return value;
      }
      scale *= 0x80;
    }
    throw new ProtoError('malformed', 'varint range');
  }

  /** A longer blob gives `too-large` before the reader copies it. */
  blob(maxBytes = Infinity): Uint8Array {
    const length = this.varint();
    if (length > this.remaining) throw new ProtoError('truncated');
    if (length > maxBytes) throw new ProtoError('too-large');
    return this.fixed(length);
  }

  text(maxBytes: number): string {
    const length = this.varint();
    if (length > this.remaining) throw new ProtoError('truncated');
    if (length > maxBytes) throw new ProtoError('malformed', 'long text');
    const bytes = this.fixed(length);
    let value: string;
    try {
      value = decoder.decode(bytes);
    } catch {
      throw new ProtoError('malformed', 'text');
    }
    // Line ends and direction marks can make one text look like another text.
    if (/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value)) {
      throw new ProtoError('malformed', 'control character');
    }
    return value;
  }

  end(): void {
    if (this.remaining > 0) throw new ProtoError('malformed', 'extra bytes');
  }
}
