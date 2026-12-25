import type {
  GameChange,
  GameRecord,
  GameStore,
  SavedGame,
  StoredDraft,
  StoredMessage,
  StoredSnapshot,
} from './store';

const DATABASE = 'cfna';
const VERSION = 2;
const GAMES = 'games';
const MESSAGES = 'messages';
const SNAPSHOTS = 'snapshots';
const DRAFTS = 'drafts';
const ALL = [GAMES, MESSAGES, SNAPSHOTS, DRAFTS];

type MessageRow = StoredMessage & { readonly gameId: string };
type SnapshotRow = StoredSnapshot & { readonly gameId: string };
type DraftRow = StoredDraft & { readonly gameId: string };

const toDraft = ({ seat, position, bytes }: DraftRow): StoredDraft => ({ seat, position, bytes });

export interface IndexedDbPorts {
  readonly factory: IDBFactory;
  readonly keyRange: typeof IDBKeyRange;
  readonly name: string;
}

/** The caller names the row type, because the DOM types give no type to stored values. */
function resultOf<T>(request: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result as T);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB request failed'));
    };
  });
}

/** Resolves when the transaction is complete. A full disk stops it with `QuotaExceededError`. */
function done(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve();
    };
    transaction.onabort = () => {
      reject(transaction.error ?? new Error('IndexedDB transaction stopped'));
    };
  });
}

/** A newer build of the game made the database, so this build cannot read it. */
export class StoreVersionError extends Error {
  constructor(cause?: unknown) {
    super('A newer version of the game made the data on this device. Reload the page to get it.', {
      cause,
    });
    this.name = 'StoreVersionError';
  }
}

/** Keeps games in IndexedDB. Each `save` is one transaction. */
export class IndexedDbStore implements GameStore {
  private readonly db: IDBDatabase;
  private readonly keyRange: typeof IDBKeyRange;

  private constructor(db: IDBDatabase, keyRange: typeof IDBKeyRange) {
    this.db = db;
    this.keyRange = keyRange;
    // A newer build in a different tab needs this connection closed.
    db.onversionchange = () => {
      db.close();
    };
  }

  static async open(ports: Partial<IndexedDbPorts> = {}): Promise<IndexedDbStore> {
    const factory = ports.factory ?? globalThis.indexedDB;
    const request = factory.open(ports.name ?? DATABASE, VERSION);
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      // Add a step for each new version. A step never changes the steps before it.
      if (oldVersion < 1) {
        db.createObjectStore(GAMES, { keyPath: 'gameId' });
        db.createObjectStore(MESSAGES, { keyPath: ['gameId', 'id'] });
        db.createObjectStore(SNAPSHOTS, { keyPath: ['gameId', 'window'] });
      }
      if (oldVersion < 2) db.createObjectStore(DRAFTS, { keyPath: ['gameId', 'seat'] });
    };
    let db: IDBDatabase;
    try {
      db = await resultOf<IDBDatabase>(request);
    } catch (error) {
      if (error instanceof Error && error.name === 'VersionError') {
        throw new StoreVersionError(error);
      }
      throw error;
    }
    return new IndexedDbStore(db, ports.keyRange ?? globalThis.IDBKeyRange);
  }

  async save(change: GameChange): Promise<void> {
    const { game, messages = [], snapshot, dropSnapshotsFrom, replaceMessages, drafts } = change;
    const { gameId } = game;
    await this.write((transaction) => {
      transaction.objectStore(GAMES).put(game);
      const messageStore = transaction.objectStore(MESSAGES);
      if (replaceMessages === true) messageStore.delete(this.all(gameId));
      // The id fixes the content, so a second write of one id is safe.
      for (const message of messages) {
        messageStore.put({ gameId, ...message } satisfies MessageRow);
      }
      const snapshotStore = transaction.objectStore(SNAPSHOTS);
      if (dropSnapshotsFrom !== undefined) {
        snapshotStore.delete(this.keyRange.bound([gameId, dropSnapshotsFrom], [gameId, []]));
      }
      if (snapshot !== undefined) snapshotStore.put({ gameId, ...snapshot } satisfies SnapshotRow);
      if (drafts !== undefined) {
        const draftStore = transaction.objectStore(DRAFTS);
        draftStore.delete(this.all(gameId));
        for (const draft of drafts) draftStore.put({ gameId, ...draft } satisfies DraftRow);
      }
    });
  }

  async listGames(): Promise<GameRecord[]> {
    const games = await resultOf<GameRecord[]>(this.read(GAMES).getAll());
    return games.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getGame(gameId: string): Promise<GameRecord | null> {
    return (await resultOf<GameRecord | undefined>(this.read(GAMES).get(gameId))) ?? null;
  }

  async getMessages(gameId: string): Promise<StoredMessage[]> {
    const rows = await resultOf<MessageRow[]>(this.read(MESSAGES).getAll(this.all(gameId)));
    return rows.map(({ id, bytes }) => ({ id, bytes }));
  }

  async getSnapshot(gameId: string, window: number): Promise<StoredSnapshot | null> {
    const row = await resultOf<SnapshotRow | undefined>(this.read(SNAPSHOTS).get([gameId, window]));
    return row === undefined ? null : { window: row.window, bytes: row.bytes };
  }

  async latestSnapshot(gameId: string): Promise<StoredSnapshot | null> {
    const request = this.read(SNAPSHOTS).openCursor(this.all(gameId), 'prev');
    const cursor = await resultOf<IDBCursorWithValue | null>(request);
    if (cursor === null) return null;
    const { window, bytes } = cursor.value as SnapshotRow;
    return { window, bytes };
  }

  async getDrafts(gameId: string): Promise<StoredDraft[]> {
    const rows = await resultOf<DraftRow[]>(this.read(DRAFTS).getAll(this.all(gameId)));
    return rows.map(toDraft);
  }

  async saveDraft(gameId: string, draft: StoredDraft): Promise<void> {
    await this.write((transaction) => {
      // The player can delete the game in a different tab. A draft must not stay alone.
      const known = transaction.objectStore(GAMES).getKey(gameId);
      known.onsuccess = () => {
        if (known.result === undefined) return;
        transaction.objectStore(DRAFTS).put({ gameId, ...draft } satisfies DraftRow);
      };
    });
  }

  async deleteDrafts(gameId: string, seat?: number): Promise<void> {
    await this.write((transaction) => {
      const key = seat === undefined ? this.all(gameId) : [gameId, seat];
      transaction.objectStore(DRAFTS).delete(key);
    });
  }

  async load(gameId: string): Promise<SavedGame | null> {
    // One transaction gives one moment. All requests start before the first wait.
    const transaction = this.db.transaction(ALL, 'readonly');
    const range = this.all(gameId);
    const [game, messages, snapshots, drafts] = await Promise.all([
      resultOf<GameRecord | undefined>(transaction.objectStore(GAMES).get(gameId)),
      resultOf<MessageRow[]>(transaction.objectStore(MESSAGES).getAll(range)),
      resultOf<SnapshotRow[]>(transaction.objectStore(SNAPSHOTS).getAll(range)),
      resultOf<DraftRow[]>(transaction.objectStore(DRAFTS).getAll(range)),
    ]);
    if (game === undefined) return null;
    return {
      game,
      messages: messages.map(({ id, bytes }) => ({ id, bytes })),
      snapshots: snapshots.map(({ window, bytes }) => ({ window, bytes })),
      drafts: drafts.map(toDraft),
    };
  }

  async deleteGame(gameId: string): Promise<void> {
    await this.write((transaction) => {
      transaction.objectStore(GAMES).delete(gameId);
      for (const name of [MESSAGES, SNAPSHOTS, DRAFTS]) {
        transaction.objectStore(name).delete(this.all(gameId));
      }
    });
  }

  close(): void {
    this.db.close();
  }

  private read(name: string): IDBObjectStore {
    return this.db.transaction(name, 'readonly').objectStore(name);
  }

  /** `strict` asks the browser to put the data on the disk before it reports success. */
  private async write(change: (transaction: IDBTransaction) => void): Promise<void> {
    const transaction = this.db.transaction(ALL, 'readwrite', { durability: 'strict' });
    const finished = done(transaction);
    try {
      change(transaction);
    } catch (error) {
      // A value that IndexedDB cannot store throws here. Without the abort, the first part stays.
      transaction.abort();
      await finished.catch(() => undefined);
      throw error;
    }
    await finished;
  }

  /** All keys of one game. An array sorts after each string and number in a key. */
  private all(gameId: string): IDBKeyRange {
    return this.keyRange.bound([gameId], [gameId, []]);
  }
}
