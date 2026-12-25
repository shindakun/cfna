import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { sha256 } from '@noble/hashes/sha2.js';
import { describe, expect, it } from 'vitest';
import { concat, equalBytes, toHex, utf8 } from '../proto/bytes';
import { compress, expand } from '../proto/envelope';
import { decodeMessage } from '../proto/messages';
import { decodeSecrets, decodeSnapshot, encodeSecrets, encodeSnapshot } from '../proto/records';
import { Session } from '../proto/session';
import { client, commitAll, startGame, sync, testRandom } from '../proto/testkit';
import { IndexedDbStore, StoreVersionError } from './indexeddb';
import { MemoryStore } from './memory';
import { GameExistsError, decodeSave, encodeSave, exportSave, importSave } from './store';
import type { GameRecord, GameStore } from './store';

const random = testRandom('store');
const record = (gameId: string, updatedAt = 1): GameRecord => ({
  gameId,
  name: `Game ${gameId}`,
  rulesVersion: 1,
  updatedAt,
  secrets: random(40),
});
const message = (id: string) => ({ id, bytes: random(30) });
const draft = (seat: number, position = 'p1') => ({ seat, position, bytes: random(20) });
const openFake = (factory = new IDBFactory()): Promise<IndexedDbStore> =>
  IndexedDbStore.open({ factory, keyRange: IDBKeyRange });

const kinds: [string, () => Promise<GameStore>][] = [
  ['MemoryStore', () => Promise.resolve(new MemoryStore())],
  ['IndexedDbStore', () => openFake()],
];

describe.each(kinds)('%s', (_, open) => {
  it('saves and loads each part of a game', async () => {
    const store = await open();
    const game = record('aa');
    const messages = [message('02'), message('01')];
    const snapshot = { window: 3, bytes: random(100) };
    await store.save({ game, messages, snapshot });
    expect(await store.getGame('aa')).toEqual(game);
    expect(await store.getMessages('aa')).toEqual([messages[1], messages[0]]);
    expect(await store.getSnapshot('aa', 3)).toEqual(snapshot);
    expect(await store.getSnapshot('aa', 4)).toBeNull();
    expect(await store.load('aa')).toEqual({
      game,
      messages: [messages[1], messages[0]],
      snapshots: [snapshot],
      drafts: [],
    });
    store.close();
  });

  it('returns nothing for an unknown game', async () => {
    const store = await open();
    expect(await store.getGame('aa')).toBeNull();
    expect(await store.load('aa')).toBeNull();
    expect(await store.getMessages('aa')).toEqual([]);
    expect(await store.latestSnapshot('aa')).toBeNull();
    expect(await store.listGames()).toEqual([]);
  });

  it('keeps one copy of each message', async () => {
    const store = await open();
    const item = message('01');
    await store.save({ game: record('aa'), messages: [item, item] });
    await store.save({ game: record('aa'), messages: [item, message('02')] });
    expect((await store.getMessages('aa')).map(({ id }) => id)).toEqual(['01', '02']);
    await store.save({ game: record('aa'), messages: [message('03')], replaceMessages: true });
    expect((await store.getMessages('aa')).map(({ id }) => id)).toEqual(['03']);
  });

  it('orders snapshots by number and drops them from a window onward', async () => {
    const store = await open();
    for (const window of [10, 2, 9]) {
      await store.save({ game: record('aa'), snapshot: { window, bytes: random(4) } });
    }
    expect((await store.latestSnapshot('aa'))?.window).toBe(10);
    expect((await store.load('aa'))?.snapshots.map(({ window }) => window)).toEqual([2, 9, 10]);
    await store.save({
      game: record('aa'),
      dropSnapshotsFrom: 9,
      snapshot: { window: 9, bytes: random(4) },
    });
    expect((await store.load('aa'))?.snapshots.map(({ window }) => window)).toEqual([2, 9]);
  });

  it('keeps games apart and deletes one game', async () => {
    const store = await open();
    for (const [gameId, time] of [
      ['aa', 1],
      ['aab', 3],
      ['ab', 2],
    ] as const) {
      const snapshot = { window: 0, bytes: random(4) };
      await store.save({ game: record(gameId, time), messages: [message('01')], snapshot });
    }
    expect((await store.listGames()).map(({ gameId }) => gameId)).toEqual(['aab', 'ab', 'aa']);
    await store.deleteGame('aa');
    expect(await store.load('aa')).toBeNull();
    expect(await store.getMessages('aa')).toEqual([]);
    expect(await store.getMessages('aab')).toHaveLength(1);
    expect(await store.latestSnapshot('ab')).not.toBeNull();
  });

  it('keeps one draft for each seat', async () => {
    const store = await open();
    await store.save({ game: record('aa'), messages: [message('01')] });
    await store.save({ game: record('aab'), drafts: [draft(1)] });
    const [first, second, later] = [draft(2), draft(0), draft(2, 'p2')];
    await store.saveDraft('aa', first);
    await store.saveDraft('aa', second);
    expect(await store.getDrafts('aa')).toEqual([second, first]);
    await store.saveDraft('aa', later);
    // A change with no drafts leaves them alone.
    await store.save({ game: record('aa', 2), messages: [message('02')] });
    expect(await store.getDrafts('aa')).toEqual([second, later]);
    expect((await store.load('aa'))?.drafts).toEqual([second, later]);
    await store.deleteDrafts('aa', 0);
    expect(await store.getDrafts('aa')).toEqual([later]);
    await store.save({ game: record('aa', 3), drafts: [draft(5), second] });
    expect((await store.getDrafts('aa')).map(({ seat }) => seat)).toEqual([0, 5]);
    await store.deleteDrafts('aa');
    expect(await store.getDrafts('aa')).toEqual([]);
    expect(await store.getDrafts('aab')).toHaveLength(1);
  });

  it('keeps no draft of a game that it does not hold', async () => {
    const store = await open();
    await store.saveDraft('aa', draft(0));
    expect(await store.getDrafts('aa')).toEqual([]);
    await store.save({ game: record('aa'), drafts: [draft(0)] });
    await store.deleteGame('aa');
    await store.saveDraft('aa', draft(1));
    await store.save({ game: record('aa') });
    expect(await store.getDrafts('aa')).toEqual([]);
  });

  it('continues a real game after a restart and a move to a new device', async () => {
    const game = await startGame(3);
    await commitAll(game, [0, 1, 2]);
    await sync(game);
    await commitAll(game, [0], () => utf8('orders'));
    const session = client(game, 0);
    const snapshot = session.snapshot();
    if (snapshot === null) throw new Error('no snapshot');
    const store = await open();
    const gameId = toHex(session.gameId);
    await store.save({
      game: { ...record(gameId), secrets: encodeSecrets(session.secrets()) },
      messages: session.exportLog().map((bytes) => ({ id: decodeMessage(bytes).id, bytes })),
      snapshot: { window: snapshot.window, bytes: encodeSnapshot(snapshot) },
    });

    const device = new MemoryStore();
    await importSave(device, await exportSave(store, gameId));
    const saved = await device.load(gameId);
    const last = saved?.snapshots.at(-1);
    if (!saved || !last) throw new Error('no save');
    const restored = await Session.restore(
      {
        messages: saved.messages.map(({ bytes }) => bytes),
        secrets: decodeSecrets(saved.game.secrets),
        snapshot: decodeSnapshot(last.bytes),
      },
      game.ports('restored'),
    );
    expect(restored.status()).toEqual(session.status());
    await commitAll(game, [1, 2]);
    const report = await restored.receiveMany(game.thread);
    expect(report.outgoing.map(({ message: { kind } }) => kind)).toEqual(['REVEAL']);
  });
});

describe('IndexedDbStore', () => {
  it('keeps data after a close and a new open', async () => {
    const factory = new IDBFactory();
    const first = await openFake(factory);
    await first.save({ game: record('aa'), messages: [message('01')] });
    first.close();
    const second = await openFake(factory);
    expect(await second.getMessages('aa')).toHaveLength(1);
  });

  it('writes no part of a change that fails', async () => {
    const store = await openFake();
    // A function cannot go into IndexedDB, so the second message stops the change.
    const bad = { id: '02', bytes: (() => 0) as unknown as Uint8Array };
    await expect(
      store.save({ game: record('aa'), messages: [message('01'), bad] }),
    ).rejects.toThrow();
    expect(await store.load('aa')).toBeNull();
  });

  it('closes its connection when a newer build opens the database', async () => {
    const factory = new IDBFactory();
    await openFake(factory);
    const upgraded = await new Promise<boolean>((resolve, reject) => {
      const request = factory.open('cfna', 3);
      request.onsuccess = () => {
        resolve(true);
      };
      request.onblocked = () => {
        reject(new Error('blocked'));
      };
    });
    expect(upgraded).toBe(true);
  });
});

describe('the database of M3', () => {
  /** Makes a version 1 database, as the M3 build made it. */
  const openM3 = (factory: IDBFactory) =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('cfna', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore('games', { keyPath: 'gameId' });
        db.createObjectStore('messages', { keyPath: ['gameId', 'id'] });
        db.createObjectStore('snapshots', { keyPath: ['gameId', 'window'] });
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(new Error('open failed'));
      };
    });

  it('keeps its games in an upgrade and then takes drafts', async () => {
    const factory = new IDBFactory();
    const game = record('aa');
    const item = message('01');
    const snapshot = { window: 2, bytes: random(9) };
    const old = await openM3(factory);
    const transaction = old.transaction(['games', 'messages', 'snapshots'], 'readwrite');
    transaction.objectStore('games').put(game);
    transaction.objectStore('messages').put({ gameId: 'aa', ...item });
    transaction.objectStore('snapshots').put({ gameId: 'aa', ...snapshot });
    await new Promise((resolve) => {
      transaction.oncomplete = resolve;
    });
    old.close();
    const store = await openFake(factory);
    const all = { game, messages: [item], snapshots: [snapshot] };
    expect(await store.load('aa')).toEqual({ ...all, drafts: [] });
    const mine = draft(0);
    await store.saveDraft('aa', mine);
    expect(await store.load('aa')).toEqual({ ...all, drafts: [mine] });
  });
});

describe('save file', () => {
  const setUp = async () => {
    const store = new MemoryStore();
    const messages = [message('01'), message('02')];
    await store.save({
      game: record('aa', 5),
      messages,
      snapshot: { window: 1, bytes: random(9) },
      drafts: [draft(0), draft(3, 'p\u00e9')],
    });
    await store.save({ game: record('aa', 6), snapshot: { window: 2, bytes: random(9) } });
    return { store, file: await exportSave(store, 'aa') };
  };

  it('round-trips all parts', async () => {
    const { store, file } = await setUp();
    for (const target of [new MemoryStore(), await openFake()]) {
      expect((await importSave(target, file)).gameId).toBe('aa');
      expect(await target.load('aa')).toEqual(await store.load('aa'));
    }
  });

  it('reads a save file of version 1, which has no drafts', async () => {
    const { store } = await setUp();
    const saved = await store.load('aa');
    if (saved === null) throw new Error('no game');
    // Version 2 only adds the list of drafts. An empty list is one zero byte at the end.
    const body = expand(encodeSave({ ...saved, drafts: [] }).slice(37), 1e6);
    const old = body.slice(0, -1);
    const file = concat(utf8('CFNS'), Uint8Array.of(1), sha256(old), compress(old));
    expect(decodeSave(file)).toEqual({ ...saved, drafts: [] });
    const target = new MemoryStore();
    await importSave(target, file);
    expect(await target.load('aa')).toEqual({ ...saved, drafts: [] });
  });

  it('replaces the drafts of the old game in an import', async () => {
    const { store, file } = await setUp();
    await store.saveDraft('aa', draft(7));
    await importSave(store, file, { replace: true });
    expect((await store.getDrafts('aa')).map(({ seat }) => seat)).toEqual([0, 3]);
  });

  it('does not replace a game without permission', async () => {
    const { store, file } = await setUp();
    await store.save({ game: record('aa', 9), messages: [message('03')] });
    await expect(importSave(store, file)).rejects.toBeInstanceOf(GameExistsError);
    await importSave(store, file, { replace: true });
    expect((await store.getMessages('aa')).map(({ id }) => id)).toEqual(['01', '02']);
  });

  it('rejects a damaged file, and an export of an unknown game', async () => {
    const { store, file } = await setUp();
    const code = (bytes: Uint8Array): unknown => {
      try {
        decodeSave(bytes);
      } catch (error) {
        return (error as { code?: string }).code;
      }
      return 'no error';
    };
    expect(code(utf8('CFNM'))).toBe('wrong-magic');
    expect(code(file.slice(0, 20))).toBe('truncated');
    expect(code(file.slice(0, 60))).toBe('truncated');
    expect(code(concat(utf8('CFNS'), Uint8Array.of(3), file.slice(5)))).toBe('wrong-wire-version');
    const changed = file.slice();
    changed[10] = (changed[10] ?? 0) ^ 1;
    expect(equalBytes(changed, file)).toBe(false);
    expect(code(changed)).toBe('malformed');
    await expect(exportSave(store, 'zz')).rejects.toThrow('no game');
  });
});

describe('hostile and old data', () => {
  it('keeps two copies of one message id under their keys', async () => {
    const store = await openFake();
    const game = record('aa');
    const id = 'ab'.repeat(32);
    const messages = [message(id), message(`${id}:${'cd'.repeat(16)}`)];
    await store.save({ game, messages });
    const other = await openFake();
    await importSave(other, await exportSave(store, 'aa'));
    expect(await other.getMessages('aa')).toEqual(messages);
  });

  it('exports and imports a game with a name that the wire format refuses', () => {
    const game = { ...record('aa'), name: `a\u202eb\n${'\u00e9'.repeat(200)}` };
    const { game: read } = decodeSave(encodeSave({ game, messages: [], snapshots: [] }));
    expect(read.name).toBe(`ab${'\u00e9'.repeat(127)}`);
  });

  it('refuses a game id that is not hex, and a time that is not a number', () => {
    const save = (change: Partial<GameRecord>) =>
      encodeSave({ game: { ...record('aa'), ...change }, messages: [], snapshots: [] });
    expect(() => decodeSave(save({ gameId: '../x' }))).toThrow('game id');
    expect(() => decodeSave(save({ updatedAt: Number.NaN }))).toThrow('time');
  });

  it('says so when a newer build made the database', async () => {
    const factory = new IDBFactory();
    await new Promise((resolve) => {
      const request = factory.open('cfna', 99);
      request.onsuccess = () => {
        request.result.close();
        resolve(null);
      };
    });
    await expect(openFake(factory)).rejects.toThrow(StoreVersionError);
  });
});
