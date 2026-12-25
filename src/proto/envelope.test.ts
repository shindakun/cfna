import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { toBase64url } from './base64url';
import { concat, equalBytes, utf8 } from './bytes';
import {
  DEFAULT_LINK_BUDGET,
  chooseCarrier,
  compress,
  decodeFile,
  decodeLink,
  decodePayload,
  encodeFile,
  encodeLink,
  encodePayload,
  expand,
} from './envelope';
import { ProtoError } from './errors';
import { testRandom } from './testkit';

const BASE = 'https://shindakun.github.io/cfna/';
const code = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof ProtoError) return error.code;
    throw error;
  }
  return 'no error';
};

describe('envelope', () => {
  const random = testRandom('envelope');
  const samples = [utf8('x'), random(500), new Uint8Array(300_000), random(100_000)];

  it('round-trips a link and a file', () => {
    for (const sample of samples) {
      expect(equalBytes(decodeLink(encodeLink(BASE, sample)), sample)).toBe(true);
      expect(equalBytes(decodeFile(encodeFile(sample)), sample)).toBe(true);
    }
  });

  it('puts the data in the fragment only', () => {
    const url = new URL(encodeLink(BASE, random(100)));
    expect(url.pathname + url.search).toBe('/cfna/');
    expect(url.hash).toMatch(/^#m=[A-Za-z0-9_-]+$/);
  });

  it('reads a link that a mail program broke into lines', () => {
    const sample = random(300);
    const broken = encodeLink(BASE, sample).replace(/(.{70})/g, '$1\r\n');
    expect(decodeLink(` ${broken}\n`)).toEqual(sample);
    expect(decodeLink(`${encodeLink(BASE, sample)}&utm_source=mail`)).toEqual(sample);
  });

  it('gives a code for each kind of bad input', () => {
    const payload = encodePayload(random(200));
    expect(code(() => decodeLink(BASE))).toBe('no-payload');
    expect(code(() => decodeLink(`${BASE}#m=`))).toBe('no-payload');
    expect(code(() => decodeLink(`${BASE}#m=***`))).toBe('bad-base64');
    // Block type 3 does not exist (RFC 1951 section 3.2.3).
    expect(code(() => decodePayload(toBase64url(Uint8Array.of(7, 0, 0))))).toBe('bad-inflate');
    expect(code(() => decodePayload(payload.slice(0, 100)))).toBe('truncated');
    expect(code(() => decodeFile(utf8('PNG!')))).toBe('wrong-magic');
    expect(code(() => decodeFile(new Uint8Array(0)))).toBe('truncated');
    expect(code(() => decodeFile(utf8('CFNM')))).toBe('truncated');
    expect(code(() => decodeFile(concat(utf8('CFNM'), Uint8Array.of(9, 1))))).toBe(
      'wrong-wire-version',
    );
    const file = encodeFile(random(20_000));
    expect(code(() => decodeFile(file.subarray(0, 12_000)))).toBe('truncated');
  });

  it('stops a decompression bomb at the limit', () => {
    const bomb = deflateSync(new Uint8Array(50_000_000), { level: 9 });
    expect(bomb.length).toBeLessThan(60_000);
    expect(code(() => expand(bomb, 1_000_000))).toBe('too-large');
    expect(code(() => decodeFile(concat(utf8('CFNM'), Uint8Array.of(1), bomb), 1_000_000))).toBe(
      'too-large',
    );
  });

  it('accepts output at the exact limit', () => {
    const sample = random(10_000);
    expect(expand(compress(sample), 10_000)).toEqual(sample);
    expect(code(() => expand(compress(sample), 9_999))).toBe('too-large');
  });

  it('selects a file above the budget', () => {
    const small = chooseCarrier(BASE, random(150));
    expect(small.kind).toBe('link');
    expect(small.length).toBeLessThanOrEqual(DEFAULT_LINK_BUDGET);
    expect(chooseCarrier(BASE, random(2000)).kind).toBe('file');
    expect(chooseCarrier(BASE, random(2000), 8000).kind).toBe('link');
  });
});
