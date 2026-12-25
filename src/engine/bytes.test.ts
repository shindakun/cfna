import { describe, expect, test } from 'vitest';
import { ByteReader, ByteWriter, DecodeError, type DecodeErrorCode, sortedValues } from './bytes';
import { testRandom } from './testRandom';

function write(action: (writer: ByteWriter) => void): Uint8Array {
  const writer = new ByteWriter();
  action(writer);
  return writer.finish();
}

function expectCode(code: DecodeErrorCode, action: () => unknown): void {
  expect(action).toThrow(DecodeError);
  expect(action).toThrow(expect.objectContaining({ code }));
}

test('fixed-size integers are little-endian', () => {
  const bytes = write((w) => {
    w.u8(0xfe);
    w.u16(0x1234);
    w.u32(0xdeadbeef);
  });
  expect([...bytes]).toEqual([0xfe, 0x34, 0x12, 0xef, 0xbe, 0xad, 0xde]);
  const reader = new ByteReader(bytes);
  expect([reader.u8(), reader.u16(), reader.u32()]).toEqual([0xfe, 0x1234, 0xdeadbeef]);
  reader.finish();
});

describe('varints', () => {
  test('known encodings', () => {
    expect([...write((w) => w.uvarint(127))]).toEqual([0x7f]);
    expect([...write((w) => w.uvarint(300))]).toEqual([0xac, 0x02]);
    expect([0, -1, 1, -2, 2].map((v) => write((w) => w.svarint(v))[0])).toEqual([0, 1, 2, 3, 4]);
  });

  test('values of each size convert both ways', () => {
    const random = testRandom(5);
    const values = [0, 1, 127, 128, 2 ** 31, 2 ** 32, 2 ** 52 - 1];
    for (let i = 0; i < 2000; i++) values.push(random(0, 2 ** 31) * 2 ** random(0, 20));
    for (const value of values) {
      expect(new ByteReader(write((w) => w.uvarint(value))).uvarint()).toBe(value);
      expect(new ByteReader(write((w) => w.svarint(value))).svarint()).toBe(value);
      if (value > 0) {
        expect(new ByteReader(write((w) => w.svarint(-value))).svarint()).toBe(-value);
      }
    }
    const max = Number.MAX_SAFE_INTEGER;
    expect(new ByteReader(write((w) => w.uvarint(max))).uvarint()).toBe(max);
  });

  test('a long form and a value above 2^53 - 1 fail', () => {
    expectCode('not-canonical', () => new ByteReader(Uint8Array.of(0x80, 0)).uvarint());
    const large = [255, 255, 255, 255, 255, 255, 255];
    expectCode('bad-value', () => new ByteReader(Uint8Array.of(...large, 0x7f)).uvarint());
    expectCode('bad-value', () => new ByteReader(Uint8Array.of(...large, 0xff, 1)).uvarint());
    expectCode('bad-value', () => new ByteReader(Uint8Array.of(...large, 0x0f)).svarint());
  });
});

test('text converts both ways and bad text fails', () => {
  for (const text of ['', 'Tobruk', 'Sīdī Barrānī', '\uFEFFx', '\u{1F42A}']) {
    expect(new ByteReader(write((w) => w.string(text))).string()).toBe(text);
  }
  expect(() => write((w) => w.string('\uD800'))).toThrow(RangeError);
  expectCode('bad-value', () => new ByteReader(Uint8Array.of(1, 0xff)).string());
});

describe('maps', () => {
  test('entries are in key order for any insertion order', () => {
    const a = new Map([
      [10, 'x'],
      [9, 'y'],
      [200, 'z'],
    ]);
    const b = new Map([...a].reverse());
    const bytes = write((w) => w.map(a, (v) => w.string(v)));
    expect(write((w) => w.map(b, (v) => w.string(v)))).toEqual(bytes);
    const reader = new ByteReader(bytes);
    expect([...reader.map(() => reader.string())]).toEqual([
      [9, 'y'],
      [10, 'x'],
      [200, 'z'],
    ]);
    expect(sortedValues(a)).toEqual(['y', 'x', 'z']);
  });

  test('keys that do not ascend fail', () => {
    expectCode('not-canonical', () => new ByteReader(Uint8Array.of(2, 5, 5)).map(() => 0));
    expectCode('not-canonical', () => new ByteReader(Uint8Array.of(2, 5, 4)).map(() => 0));
  });
});

test('short input and extra input fail', () => {
  const short: ((r: ByteReader) => unknown)[] = [
    (r) => r.u32(),
    (r) => r.raw(4),
    (r) => r.list(() => r.u8()),
  ];
  for (const read of short) {
    expectCode('truncated', () => read(new ByteReader(Uint8Array.of(9, 1, 1))));
  }
  expectCode('truncated', () => new ByteReader(Uint8Array.of(0x80)).uvarint());
  expectCode('trailing-bytes', () => new ByteReader(Uint8Array.of(1)).finish());
  expectCode('bad-value', () => new ByteReader(Uint8Array.of(2)).bool());
});

test('the writer rejects values out of range', () => {
  const bad: ((w: ByteWriter) => void)[] = [
    (w) => w.u8(256),
    (w) => w.u8(-1),
    (w) => w.u16(65536),
    (w) => w.u32(1.5),
    (w) => w.uvarint(-1),
    (w) => w.uvarint(2 ** 53),
    (w) => w.svarint(NaN),
  ];
  for (const action of bad) expect(() => write(action)).toThrow(RangeError);
});
