import { ByteReader, ByteWriter } from './bytes';
import { GAME_ID_BYTES, HASH_BYTES, KEY_BYTES, SALT_BYTES } from './crypto';
import { ProtoError } from './errors';
import type { SeatId } from './messages';

export interface PendingOrders {
  readonly seat: SeatId;
  readonly window: number;
  readonly stateHash: Uint8Array;
  readonly salt: Uint8Array;
  readonly orders: Uint8Array;
}

/** The private data of one client for one game. It must not go into a message. */
export interface Secrets {
  readonly hostKey: Uint8Array | null;
  /** One private key for each JOIN that this client made. */
  readonly seatKeys: readonly { readonly seat: SeatId; readonly privateKey: Uint8Array }[];
  readonly pending: readonly PendingOrders[];
}

/** A resolved window. */
export interface HistoryEntry {
  readonly window: number;
  /** Position hash before the window. */
  readonly position: Uint8Array;
  readonly seed: Uint8Array;
  /** Engine state hash after the window. */
  readonly engineHash: Uint8Array;
  /** What counted for each seat, by seat id: a source letter and a message id. */
  readonly counted: readonly string[];
}

/** The state before `window`. A client restores from it without a full replay. */
export interface Snapshot {
  readonly gameId: Uint8Array;
  readonly window: number;
  readonly state: Uint8Array;
  readonly engineHash: Uint8Array;
  /** Local time in milliseconds when this client opened the window. */
  readonly openedAt: number;
  readonly history: readonly HistoryEntry[];
}

const VERSION = 1;

function readVersion(reader: ByteReader): void {
  if (reader.u8() !== VERSION) throw new ProtoError('wrong-wire-version');
}

export function encodeSecrets(secrets: Secrets): Uint8Array {
  const writer = new ByteWriter().u8(VERSION).blob(secrets.hostKey ?? new Uint8Array(0));
  writer.varint(secrets.seatKeys.length);
  for (const key of secrets.seatKeys) writer.u8(key.seat).fixed(key.privateKey, KEY_BYTES);
  writer.varint(secrets.pending.length);
  for (const item of secrets.pending) {
    writer
      .u8(item.seat)
      .varint(item.window)
      .fixed(item.stateHash, HASH_BYTES)
      .fixed(item.salt, SALT_BYTES)
      .blob(item.orders);
  }
  return writer.finish();
}

export function decodeSecrets(bytes: Uint8Array): Secrets {
  const reader = new ByteReader(bytes);
  readVersion(reader);
  const host = reader.blob();
  if (host.length !== 0 && host.length !== KEY_BYTES) throw new ProtoError('malformed', 'host key');
  const seatKeys: { seat: SeatId; privateKey: Uint8Array }[] = [];
  for (let left = reader.varint(); left > 0; left--) {
    seatKeys.push({ seat: reader.u8(), privateKey: reader.fixed(KEY_BYTES) });
  }
  const pending: PendingOrders[] = [];
  for (let left = reader.varint(); left > 0; left--) {
    pending.push({
      seat: reader.u8(),
      window: reader.varint(),
      stateHash: reader.fixed(HASH_BYTES),
      salt: reader.fixed(SALT_BYTES),
      orders: reader.blob(),
    });
  }
  reader.end();
  return { hostKey: host.length === 0 ? null : host, seatKeys, pending };
}

export function encodeSnapshot(snapshot: Snapshot): Uint8Array {
  const writer = new ByteWriter()
    .u8(VERSION)
    .fixed(snapshot.gameId, GAME_ID_BYTES)
    .varint(snapshot.window)
    .text(String(snapshot.openedAt))
    .blob(snapshot.state)
    .fixed(snapshot.engineHash, HASH_BYTES)
    .varint(snapshot.history.length);
  for (const entry of snapshot.history) {
    writer
      .varint(entry.window)
      .fixed(entry.position, HASH_BYTES)
      .fixed(entry.seed, HASH_BYTES)
      .fixed(entry.engineHash, HASH_BYTES)
      .varint(entry.counted.length);
    for (const item of entry.counted) writer.text(item);
  }
  return writer.finish();
}

export function decodeSnapshot(bytes: Uint8Array): Snapshot {
  const reader = new ByteReader(bytes);
  readVersion(reader);
  const gameId = reader.fixed(GAME_ID_BYTES);
  const window = reader.varint();
  const openedAt = Number(reader.text(32));
  if (!Number.isFinite(openedAt)) throw new ProtoError('malformed', 'time');
  const state = reader.blob();
  const engineHash = reader.fixed(HASH_BYTES);
  const history: HistoryEntry[] = [];
  for (let left = reader.varint(); left > 0; left--) {
    const entry = {
      window: reader.varint(),
      position: reader.fixed(HASH_BYTES),
      seed: reader.fixed(HASH_BYTES),
      engineHash: reader.fixed(HASH_BYTES),
    };
    const counted: string[] = [];
    for (let items = reader.varint(); items > 0; items--) counted.push(reader.text(80));
    history.push({ ...entry, counted });
  }
  reader.end();
  return { gameId, window, state, engineHash, openedAt, history };
}
