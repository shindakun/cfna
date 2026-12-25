import { describe, expect, it } from 'vitest';
import { fromBase64url, toBase64url } from './base64url';
import { ByteReader, ByteWriter, concat, fromHex, toHex, utf8 } from './bytes';
import { ProtoError } from './errors';
import { testRandom } from './testkit';

export function codeOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    if (error instanceof ProtoError) return error.code;
    throw error;
  }
  return 'no error';
}

describe('bytes', () => {
  it('round-trips varints in the shortest form', () => {
    for (const value of [0, 1, 127, 128, 300, 16383, 16384, 2 ** 31, 2 ** 32 - 1]) {
      const bytes = new ByteWriter().varint(value).finish();
      const reader = new ByteReader(bytes);
      expect(reader.varint()).toBe(value);
      expect(reader.remaining).toBe(0);
    }
    expect(toHex(new ByteWriter().varint(300).finish())).toBe('ac02');
  });

  it('rejects a long varint, a varint above 32 bits, and short input', () => {
    expect(codeOf(() => new ByteReader(fromHex('8000')).varint())).toBe('malformed');
    expect(codeOf(() => new ByteReader(fromHex('ffffffff7f')).varint())).toBe('malformed');
    expect(codeOf(() => new ByteReader(fromHex('ffffffffffff01')).varint())).toBe('malformed');
    expect(codeOf(() => new ByteReader(fromHex('80')).varint())).toBe('truncated');
    expect(codeOf(() => new ByteReader(fromHex('0501')).blob())).toBe('truncated');
  });

  it('writes u32 in little-endian order', () => {
    expect(toHex(new ByteWriter().u32(0x01020304).finish())).toBe('04030201');
  });

  it('rejects bad UTF-8, control characters and long text', () => {
    const read = (bytes: Uint8Array) =>
      new ByteReader(new ByteWriter().blob(bytes).finish()).text(8);
    expect(read(utf8('Bir H\u00e9'))).toBe('Bir H\u00e9');
    expect(codeOf(() => read(fromHex('ff')))).toBe('malformed');
    expect(codeOf(() => read(utf8('a\nb')))).toBe('malformed');
    expect(codeOf(() => read(utf8('123456789')))).toBe('malformed');
  });
});

describe('base64url', () => {
  it('matches the RFC 4648 section 10 vectors without padding', () => {
    const vectors = ['', 'Zg', 'Zm8', 'Zm9v', 'Zm9vYg', 'Zm9vYmE', 'Zm9vYmFy'];
    vectors.forEach((text, length) => {
      const bytes = utf8('foobar'.slice(0, length));
      expect(toBase64url(bytes)).toBe(text);
      expect(fromBase64url(text)).toEqual(bytes);
    });
    expect(toBase64url(fromHex('fbff'))).toBe('-_8');
  });

  it('round-trips random bytes of each length', () => {
    const random = testRandom('base64');
    for (let length = 0; length < 100; length++) {
      const bytes = concat(random(length));
      expect(fromBase64url(toBase64url(bytes))).toEqual(bytes);
    }
  });

  it('rejects other characters, a bad length, and end bits that are not zero', () => {
    for (const text of ['Zm9+', 'Zm9/', 'Zg==', 'Zm9v YmFy', 'Z', 'Zh']) {
      expect(codeOf(() => fromBase64url(text))).toBe('bad-base64');
    }
  });
});
