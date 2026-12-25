import { ProtoError } from './errors';

// The URL and filename safe alphabet of RFC 4648 section 5, with no padding.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const VALUES = new Map([...ALPHABET].map((char, value) => [char, value]));

export function toBase64url(bytes: Uint8Array): string {
  const out: string[] = [];
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out.push(ALPHABET.charAt((buffer >> bits) & 63));
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out.push(ALPHABET.charAt((buffer << (6 - bits)) & 63));
  return out.join('');
}

/** Decodes the canonical form only: no padding, and the unused end bits are zero. */
export function fromBase64url(text: string): Uint8Array {
  if (text.length % 4 === 1) throw new ProtoError('bad-base64', 'length');
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let at = 0;
  for (const char of text) {
    const value = VALUES.get(char);
    if (value === undefined) throw new ProtoError('bad-base64', 'character');
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = buffer >> bits;
      buffer &= (1 << bits) - 1;
    }
  }
  if (buffer !== 0) throw new ProtoError('bad-base64', 'end bits');
  return out;
}
