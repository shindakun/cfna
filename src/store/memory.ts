import type {
  GameChange,
  GameRecord,
  GameStore,
  SavedGame,
  StoredDraft,
  StoredMessage,
  StoredSnapshot,
} from './store';

interface Slot {
  game: GameRecord;
  messages: Map<string, StoredMessage>;
  snapshots: Map<number, StoredSnapshot>;
  drafts: Map<number, StoredDraft>;
}

/** Keeps games in memory. Tests use it. The app uses it when the browser blocks IndexedDB. */
export class MemoryStore implements GameStore {
  private readonly slots = new Map<string, Slot>();

  save(change: GameChange): Promise<void> {
    // The copy keeps the store safe from later changes to the arrays of the caller.
    const { game, messages, snapshot, dropSnapshotsFrom, replaceMessages, drafts } =
      structuredClone(change);
    const slot = this.slots.get(game.gameId) ?? {
      game,
      messages: new Map(),
      snapshots: new Map(),
      drafts: new Map(),
    };
    this.slots.set(game.gameId, slot);
    slot.game = game;
    if (replaceMessages === true) slot.messages.clear();
    for (const message of messages ?? []) {
      if (!slot.messages.has(message.id)) slot.messages.set(message.id, message);
    }
    if (dropSnapshotsFrom !== undefined) {
      for (const window of [...slot.snapshots.keys()]) {
        if (window >= dropSnapshotsFrom) slot.snapshots.delete(window);
      }
    }
    if (snapshot !== undefined) slot.snapshots.set(snapshot.window, snapshot);
    if (drafts !== undefined) slot.drafts = new Map(drafts.map((draft) => [draft.seat, draft]));
    return Promise.resolve();
  }

  listGames(): Promise<GameRecord[]> {
    const games = [...this.slots.values()].map((slot) => slot.game);
    return Promise.resolve(structuredClone(games.sort((a, b) => b.updatedAt - a.updatedAt)));
  }

  getGame(gameId: string): Promise<GameRecord | null> {
    return Promise.resolve(structuredClone(this.slots.get(gameId)?.game ?? null));
  }

  async getMessages(gameId: string): Promise<StoredMessage[]> {
    return [...((await this.load(gameId))?.messages ?? [])];
  }

  getSnapshot(gameId: string, window: number): Promise<StoredSnapshot | null> {
    return Promise.resolve(structuredClone(this.slots.get(gameId)?.snapshots.get(window) ?? null));
  }

  async latestSnapshot(gameId: string): Promise<StoredSnapshot | null> {
    return (await this.load(gameId))?.snapshots.at(-1) ?? null;
  }

  async getDrafts(gameId: string): Promise<StoredDraft[]> {
    return [...((await this.load(gameId))?.drafts ?? [])];
  }

  saveDraft(gameId: string, draft: StoredDraft): Promise<void> {
    this.slots.get(gameId)?.drafts.set(draft.seat, structuredClone(draft));
    return Promise.resolve();
  }

  deleteDrafts(gameId: string, seat?: number): Promise<void> {
    const drafts = this.slots.get(gameId)?.drafts;
    if (seat === undefined) drafts?.clear();
    else drafts?.delete(seat);
    return Promise.resolve();
  }

  load(gameId: string): Promise<SavedGame | null> {
    const slot = this.slots.get(gameId);
    if (slot === undefined) return Promise.resolve(null);
    return Promise.resolve(
      structuredClone({
        game: slot.game,
        messages: [...slot.messages.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
        snapshots: [...slot.snapshots.values()].sort((a, b) => a.window - b.window),
        drafts: [...slot.drafts.values()].sort((a, b) => a.seat - b.seat),
      }),
    );
  }

  deleteGame(gameId: string): Promise<void> {
    this.slots.delete(gameId);
    return Promise.resolve();
  }

  close(): void {
    // Memory needs no close.
  }
}
