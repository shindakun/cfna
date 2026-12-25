import { ByteReader, ByteWriter, concat, equalBytes, utf8 } from '../proto/bytes';
import { compress, expand } from '../proto/envelope';
import { ProtoError } from '../proto/errors';
import { sha256 } from '@noble/hashes/sha2.js';

export interface GameRecord {
  /** Hex of the game id. */
  readonly gameId: string;
  readonly name: string;
  readonly rulesVersion: number;
  /** Local time in milliseconds of the last change. */
  readonly updatedAt: number;
  /** Encoded secrets: private keys, salts and pending orders. Never post them. */
  readonly secrets: Uint8Array;
}

export interface StoredMessage {
  /** The `key` of the LogEntry: the id, and for an unverified message also its signature. */
  readonly id: string;
  readonly bytes: Uint8Array;
}

export interface StoredSnapshot {
  readonly window: number;
  readonly bytes: Uint8Array;
}

/**
 * Orders that a seat did not seal yet. A draft belongs to one position. The caller compares
 * `position` with the position of the game and ignores an old draft.
 */
export interface StoredDraft {
  readonly seat: number;
  readonly position: string;
  /** The caller chooses the format. The store does not read it. */
  readonly bytes: Uint8Array;
}

/** One change of a game. The store writes all parts, or none. */
export interface GameChange {
  readonly game: GameRecord;
  /** New messages. The store ignores ids that it holds. */
  readonly messages?: readonly StoredMessage[];
  readonly snapshot?: StoredSnapshot;
  /** Deletes snapshots from this window onward first. Use it after a rewind or a rebuild. */
  readonly dropSnapshotsFrom?: number;
  /** Deletes all messages first. Use it to adopt the log of a different player. */
  readonly replaceMessages?: boolean;
  /** Replaces the drafts of all seats. Without it the drafts stay. */
  readonly drafts?: readonly StoredDraft[];
}

export interface SavedGame {
  readonly game: GameRecord;
  readonly messages: readonly StoredMessage[];
  readonly snapshots: readonly StoredSnapshot[];
  /** One for each seat, sorted by seat. `load` always sets this field. */
  readonly drafts?: readonly StoredDraft[];
}

/**
 * Keeps games on the device. Save each change before you show a link or a file to the player.
 * A lost salt stops a reveal, and a lost private key needs a reseat.
 */
export interface GameStore {
  save(change: GameChange): Promise<void>;
  /** Sorted by last change, newest first. */
  listGames(): Promise<GameRecord[]>;
  getGame(gameId: string): Promise<GameRecord | null>;
  /** Sorted by id. */
  getMessages(gameId: string): Promise<StoredMessage[]>;
  getSnapshot(gameId: string, window: number): Promise<StoredSnapshot | null>;
  latestSnapshot(gameId: string): Promise<StoredSnapshot | null>;
  /** Sorted by seat. */
  getDrafts(gameId: string): Promise<StoredDraft[]>;
  /** Replaces the draft of one seat. It writes nothing when the store does not hold the game. */
  saveDraft(gameId: string, draft: StoredDraft): Promise<void>;
  /** Deletes the draft of one seat, or the drafts of all seats. */
  deleteDrafts(gameId: string, seat?: number): Promise<void>;
  /** All parts from one moment. Snapshots come in window order. */
  load(gameId: string): Promise<SavedGame | null>;
  deleteGame(gameId: string): Promise<void>;
  close(): void;
}

export const SAVE_EXTENSION = '.cfnasave';
export const MAX_SAVE_BYTES = 256 * 1024 * 1024;
const SAVE_MAGIC = utf8('CFNS');
/** Version 2 adds the drafts at the end of the body. This build also reads version 1. */
const SAVE_VERSION = 2;
const CHECK_BYTES = 32;
const MAX_NAME_BYTES = 256;
const MAX_KEY_BYTES = 200;
const MAX_POSITION_BYTES = 1024;

/** A game name with no control or direction marks, cut to the limit of the save file. */
function plainName(name: string): string {
  let text = name.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, '');
  while (utf8(text).length > MAX_NAME_BYTES) text = [...text].slice(0, -1).join('');
  return text;
}

/** Encodes a full save file. It holds the private keys, so the player must not share it. */
export function encodeSave(saved: SavedGame): Uint8Array {
  const { game, messages, snapshots, drafts = [] } = saved;
  const writer = new ByteWriter()
    .text(game.gameId)
    .text(plainName(game.name))
    .varint(game.rulesVersion)
    .text(String(game.updatedAt))
    .blob(game.secrets)
    .varint(messages.length);
  for (const message of messages) writer.text(message.id).blob(message.bytes);
  writer.varint(snapshots.length);
  for (const snapshot of snapshots) writer.varint(snapshot.window).blob(snapshot.bytes);
  writer.varint(drafts.length);
  for (const draft of drafts) writer.varint(draft.seat).text(draft.position).blob(draft.bytes);
  const body = writer.finish();
  return concat(SAVE_MAGIC, Uint8Array.of(SAVE_VERSION), sha256(body), compress(body));
}

export function decodeSave(file: Uint8Array, limit = MAX_SAVE_BYTES): SavedGame {
  const head = new ByteReader(file.subarray(0, SAVE_MAGIC.length + 1 + CHECK_BYTES));
  if (!equalBytes(file.subarray(0, SAVE_MAGIC.length), SAVE_MAGIC)) {
    throw new ProtoError('wrong-magic');
  }
  head.fixed(SAVE_MAGIC.length);
  const version = head.u8();
  if (version < 1 || version > SAVE_VERSION) throw new ProtoError('wrong-wire-version');
  const check = head.fixed(CHECK_BYTES);
  const body = expand(file.subarray(head.offset), limit);
  if (!equalBytes(sha256(body), check)) throw new ProtoError('malformed', 'checksum');
  const reader = new ByteReader(body);
  const game: GameRecord = {
    gameId: reader.text(64),
    // The name is for the player only. A bad name must not stop the rescue of a game.
    name: plainName(new TextDecoder().decode(reader.blob(64 * 1024))),
    rulesVersion: reader.varint(),
    updatedAt: Number(reader.text(32)),
    secrets: reader.blob(),
  };
  if (!/^(?:[0-9a-f]{2})+$/.test(game.gameId)) throw new ProtoError('malformed', 'game id');
  if (!Number.isFinite(game.updatedAt)) throw new ProtoError('malformed', 'time');
  const messages: StoredMessage[] = [];
  for (let left = reader.varint(); left > 0; left--) {
    messages.push({ id: reader.text(MAX_KEY_BYTES), bytes: reader.blob() });
  }
  const snapshots: StoredSnapshot[] = [];
  for (let left = reader.varint(); left > 0; left--) {
    snapshots.push({ window: reader.varint(), bytes: reader.blob() });
  }
  const drafts: StoredDraft[] = [];
  for (let left = version < 2 ? 0 : reader.varint(); left > 0; left--) {
    const seat = reader.varint();
    drafts.push({ seat, position: reader.text(MAX_POSITION_BYTES), bytes: reader.blob() });
  }
  reader.end();
  return { game, messages, snapshots, drafts };
}

export async function exportSave(store: GameStore, gameId: string): Promise<Uint8Array> {
  const saved = await store.load(gameId);
  if (saved === null) throw new Error(`no game ${gameId}`);
  return encodeSave(saved);
}

/** Thrown when an import would replace a game on this device. */
export class GameExistsError extends Error {
  readonly gameId: string;

  constructor(gameId: string) {
    super('This device already holds this game. An import replaces its data.');
    this.name = 'GameExistsError';
    this.gameId = gameId;
  }
}

/** Reads a save file into the store. It replaces an existing game only with `replace: true`. */
export async function importSave(
  store: GameStore,
  file: Uint8Array,
  options: { readonly replace?: boolean } = {},
): Promise<GameRecord> {
  const { game, messages, snapshots, drafts = [] } = decodeSave(file);
  if ((await store.getGame(game.gameId)) !== null && options.replace !== true) {
    throw new GameExistsError(game.gameId);
  }
  // The messages, the secrets, the drafts and the last snapshot go in as one change.
  const last = snapshots.at(-1);
  await store.save({
    game,
    messages,
    drafts,
    replaceMessages: true,
    dropSnapshotsFrom: 0,
    ...(last === undefined ? {} : { snapshot: last }),
  });
  for (const snapshot of snapshots.slice(0, -1)) await store.save({ game, snapshot });
  return game;
}
