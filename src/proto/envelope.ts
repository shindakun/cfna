import { Inflate, deflateSync } from 'fflate';
import { fromBase64url, toBase64url } from './base64url';
import { concat, equalBytes, utf8 } from './bytes';
import { ProtoError } from './errors';

/** Default link budget in characters. docs/rules/12-mail.md section 3 gives the evidence. */
export const DEFAULT_LINK_BUDGET = 1900;
/** Size limits after decompression. */
export const MAX_LINK_BYTES = 4 * 1024 * 1024;
export const MAX_FILE_BYTES = 64 * 1024 * 1024;

export const FILE_EXTENSION = '.cfna';
export const FILE_TYPE = 'application/octet-stream';
const FILE_MAGIC = utf8('CFNM');
const FILE_VERSION = 1;
const FRAGMENT = '#m=';
// One DEFLATE byte expands to 1032 bytes at most, so one step adds about 4 MiB at most.
const INFLATE_STEP = 4096;

export function compress(bytes: Uint8Array): Uint8Array {
  return deflateSync(bytes, { level: 9 });
}

/** Expands raw DEFLATE data in steps. It stops when the output passes the limit. */
export function expand(data: Uint8Array, limit: number): Uint8Array {
  if (data.length === 0) throw new ProtoError('truncated');
  const parts: Uint8Array[] = [];
  let size = 0;
  const inflate = new Inflate((chunk) => {
    size += chunk.length;
    if (size > limit) throw new ProtoError('too-large');
    parts.push(chunk);
  });
  try {
    for (let at = 0; at < data.length; at += INFLATE_STEP) {
      const end = at + INFLATE_STEP;
      inflate.push(data.slice(at, end), end >= data.length);
    }
  } catch (error) {
    if (error instanceof ProtoError) throw error;
    const detail = error instanceof Error ? error.message : '';
    throw new ProtoError(detail === 'unexpected EOF' ? 'truncated' : 'bad-inflate', detail);
  }
  return concat(...parts);
}

export function encodePayload(message: Uint8Array): string {
  return toBase64url(compress(message));
}

export function decodePayload(payload: string, limit = MAX_LINK_BYTES): Uint8Array {
  return expand(fromBase64url(payload), limit);
}

export function encodeLink(base: string, message: Uint8Array): string {
  if (base.includes('#')) throw new RangeError('the base must have no fragment');
  return `${base}${FRAGMENT}${encodePayload(message)}`;
}

/**
 * Reads the message from a full link or from a fragment. It removes white space, because mail
 * programs break long lines. It ignores text after `&`.
 */
export function decodeLink(link: string, limit = MAX_LINK_BYTES): Uint8Array {
  const text = link.replace(/\s+/g, '');
  const start = text.indexOf(FRAGMENT);
  const payload = start < 0 ? '' : (text.slice(start + FRAGMENT.length).split('&')[0] ?? '');
  if (payload === '') throw new ProtoError('no-payload');
  return decodePayload(payload, limit);
}

export function encodeFile(message: Uint8Array): Uint8Array {
  return concat(FILE_MAGIC, Uint8Array.of(FILE_VERSION), compress(message));
}

export function decodeFile(file: Uint8Array, limit = MAX_FILE_BYTES): Uint8Array {
  const head = file.subarray(0, FILE_MAGIC.length);
  if (!equalBytes(head, FILE_MAGIC.subarray(0, head.length))) throw new ProtoError('wrong-magic');
  const version = file[FILE_MAGIC.length];
  if (version === undefined) throw new ProtoError('truncated');
  if (version !== FILE_VERSION) throw new ProtoError('wrong-wire-version');
  return expand(file.subarray(FILE_MAGIC.length + 1), limit);
}

export type Carrier =
  | { readonly kind: 'link'; readonly link: string; readonly length: number }
  | { readonly kind: 'file'; readonly length: number };

/** Selects a link or a file. `length` is the link length in both cases. */
export function chooseCarrier(
  base: string,
  message: Uint8Array,
  budget = DEFAULT_LINK_BUDGET,
): Carrier {
  const link = encodeLink(base, message);
  return link.length <= budget
    ? { kind: 'link', link, length: link.length }
    : { kind: 'file', length: link.length };
}
