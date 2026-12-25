import { describe, expect, it } from 'vitest';
import { OrderType, Posture, Side, decodeMap } from '../engine/index';
import { encodeFile, encodeLink } from '../proto/index';
import { testRandom } from '../proto/testkit';
import { MemoryStore } from '../store/memory';
import type { GameHandle, NewGame } from '../ui/services';
import { handleRequest } from './engineHandler';
import { EngineHost } from './engineHost';
import type { EnginePort } from './engineHost';
import { Games } from './games';
import type { GameDeps } from './games';
import { RULES_VERSION } from './rulesPort';

const BASE = 'https://example.test/cfna/';

function memoryNotes(): GameDeps['notes'] {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

/** One device. Two `Games` objects on one device act as two tabs. */
class Device {
  readonly store = new MemoryStore();
  readonly notes = memoryNotes();
  private readonly tails = new Map<string, Promise<unknown>>();
  private readonly label: string;

  constructor(label: string) {
    this.label = label;
  }

  tab(name = 'a'): Games {
    const engine = new EngineHost({
      createWorker: (): EnginePort => {
        const port: EnginePort = {
          onmessage: null,
          onerror: null,
          onmessageerror: null,
          terminate: () => undefined,
          postMessage: (request) => {
            void handleRequest(request).then((data) =>
              port.onmessage?.({ data } as Parameters<NonNullable<EnginePort['onmessage']>>[0]),
            );
          },
        };
        return port;
      },
      loadFallback: () => Promise.resolve(handleRequest),
      onFallback: () => undefined,
    });
    return new Games({
      store: this.store,
      engine,
      rulesVersion: RULES_VERSION,
      now: () => 1000,
      lock: (key, work) => {
        const next = (this.tails.get(key) ?? Promise.resolve()).then(work, work);
        this.tails.set(
          key,
          next.catch(() => undefined),
        );
        return next;
      },
      notes: this.notes,
      announce: () => undefined,
      mapSource: async (state) => ({ bin: await engine.mapFile(state), json: null }),
      buildUrl: (version) => `${BASE}v/${version}/`,
      random: testRandom(`${this.label}/${name}`),
    });
  }
}

async function newGame(games: Games, options: Partial<NewGame> = {}): Promise<GameHandle> {
  const response = await handleRequest({ id: 1, call: 'scenarios', argument: null });
  const list = (response as { result: readonly NewGame['scenario'][] }).result;
  const scenario = list.find((item) => item.invented);
  const id = await games.create({
    name: 'Desert',
    scenario: scenario!,
    seatCount: 3,
    hotSeat: false,
    hostName: 'Ada',
    hostSeat: 0,
    proxyWaitHours: 48,
    soleSideStanding: false,
    battleWeek: false,
    ...options,
  });
  return games.open(id);
}

const link = (message: Uint8Array): string => encodeLink(BASE, message);

/** Posts the outbox of a game and gives the link to the other devices. */
async function mail(from: GameHandle, to: readonly Games[]): Promise<void> {
  if (from.model.outbox.length === 0) return;
  const text = link(from.outboxMessage());
  from.markPosted(from.model.outbox.map((entry) => entry.id));
  for (const games of to) expect((await games.openLink(text)).ok).toBe(true);
}

describe('the games of a device', () => {
  it('plays a hot-seat game with no message', async () => {
    const game = await newGame(new Device('hot').tab(), { hotSeat: true });
    expect(game.model).toMatchObject({ hotSeat: true, ownSeats: [0, 1, 2], outbox: [] });
    for (const window of [0, 1]) {
      for (const seat of [0, 1, 2]) await game.seal(seat);
      expect(game.model.status.window).toBe(window + 1);
    }
    expect(game.model.view!.date).toEqual({ year: 1940, month: 9, day: 23 });
    // A posted message is not necessary, so the player sees none.
    expect(game.model.outbox).toEqual([]);
    expect(decodeMap((await game.mapSource()).bin).cols).toBe(20);
  });

  it('plays a game by links between three devices', async () => {
    const devices = ['one', 'two', 'three'].map((name) => new Device(name).tab());
    const [one, two, three] = devices as [Games, Games, Games];
    const host = await newGame(one);
    expect(host.model.outbox).toEqual([]);

    const invite = link(host.inviteMessage());
    const opened = await two.openLink(`Join us: ${invite}`);
    expect(opened).toMatchObject({ ok: true, title: 'Invite to "Desert" for 3 seats' });
    await three.openLink(invite);
    const guests = [await two.open(host.gameId), await three.open(host.gameId)];
    // The invite carries the request of the host, so the seat shows as taken.
    expect(guests[0]!.model.status.seats[0]!.name).toBe('Ada');
    await guests[0]!.join(1, 'Ben');
    await guests[1]!.join(2, 'Cem');
    for (const guest of guests) await mail(guest, [one]);
    await host.postRoster(new Map());
    await mail(host, [two, three]);

    const games = [host, ...guests];
    expect(games.map((game) => game.model.status.phase)).toEqual(['commit', 'commit', 'commit']);
    expect(guests[1]!.model.view!.side.side).toBe(Side.Allies);
    for (const [seat, game] of games.entries()) await game.seal(seat);
    // Commits, then reveals. The last reveal closes the window and still waits in the outbox.
    for (let round = 0; round < 2; round++) {
      for (const [at, game] of games.entries()) {
        await mail(
          game,
          devices.filter((_, other) => other !== at),
        );
      }
    }
    expect(games.map((game) => game.model.status.window)).toEqual([1, 1, 1]);
    expect(new Set(games.map((game) => game.model.position)).size).toBe(1);
    expect(games.map((game) => game.model.outbox.length)).toEqual([0, 0, 0]);
  });

  it('keeps the salt of a commit when an old tab acts later', async () => {
    const device = new Device('tabs');
    const first = await newGame(device.tab('a'), { seatCount: 2, hotSeat: true });
    const second = await device.tab('b').open(first.gameId);
    await first.seal(0);
    // The second tab loaded the game before the commit.
    await second.seal(1);
    expect(second.model.status.window).toBe(1);
    const saved = await device.tab('c').open(first.gameId);
    expect(saved.model.position).toBe(second.model.position);
    expect(saved.model.position).not.toBe(first.model.position);
  });

  it('keeps a commit that arrives before the roster', async () => {
    const one = new Device('early-1').tab();
    const device = new Device('early-2');
    const two = device.tab('a');
    const host = await newGame(one, { seatCount: 2 });
    await two.openLink(link(host.inviteMessage()));
    const guest = await two.open(host.gameId);
    await guest.join(1, 'Ben');
    await mail(guest, [one]);
    await host.postRoster(new Map());
    const roster = link(host.outboxMessage());
    host.markPosted(host.model.outbox.map((entry) => entry.id));
    await host.seal(0);
    expect(await two.openLink(link(host.outboxMessage()))).toMatchObject({ ok: true });
    // A new tab reads the waiting commit from the store.
    const later = device.tab('b');
    await later.openLink(roster);
    const game = await later.open(host.gameId);
    expect(game.model.status.seats[0]!.commit).toBe('held');
  });

  it('keeps draft orders for a new tab, seals them, and replays the window', async () => {
    const device = new Device('drafts');
    const game = await newGame(device.tab('a'), { seatCount: 2, hotSeat: true });
    const unit = game.model.view!.side.units.find((item) => item.owner === 0)!;
    const order = { type: OrderType.Posture, unit: unit.id, posture: Posture.Screen };
    game.setDraft(0, [order]);
    const again = await device.tab('b').open(game.gameId);
    expect(again.model.drafts.get(0)).toEqual([order]);
    // No message holds the draft, so nothing can leave the device.
    expect(again.model.messages.map((line) => line.kind)).not.toContain('COMMIT');

    await again.seal(0);
    expect(again.model.drafts.has(0)).toBe(false);
    expect(again.model.sealed.get(0)).toEqual([order]);
    await again.seal(1);
    expect(again.model).toMatchObject({ unseenResult: true, counted: [['own', 'own']] });
    expect(again.model.view!.side.units.find((item) => item.id === unit.id)!.posture).toBe(
      Posture.Screen,
    );
    again.markSeen();
    expect(again.model.unseenResult).toBe(false);

    // A later tab makes the input of the closed window from the log again.
    const later = await device.tab('c').open(game.gameId);
    await later.seal(0);
    await later.seal(1);
    const replay = await later.replay(0);
    expect(replay.events).toContainEqual(
      expect.objectContaining({ type: 'posture-changed', unit: unit.id }),
    );
    await expect(later.ending()).resolves.toBeNull();
  });

  it('exports, deletes and imports a game', async () => {
    const games = new Device('save').tab();
    const game = await newGame(games, { hotSeat: true, seatCount: 2 });
    await game.seal(0);
    const save = await games.exportSave(game.gameId);
    expect(await games.openFile(save, false)).toEqual({ kind: 'exists', gameId: game.gameId });
    await games.delete(game.gameId);
    expect(await games.list()).toEqual([]);
    await expect(games.open(game.gameId)).rejects.toThrow(/no longer/);
    expect(await games.openFile(save, false)).toMatchObject({ kind: 'save', name: 'Desert' });
    const again = await games.open(game.gameId);
    await again.seal(1);
    expect(again.model.status.window).toBe(1);
  });
});

describe('the intake of a message', () => {
  it('explains a damaged link and a foreign message', async () => {
    const one = new Device('intake-1').tab();
    const two = new Device('intake-2').tab();
    expect(await one.openLink('https://example.test/')).toMatchObject({
      ok: false,
      detail: expect.stringContaining('holds no game message') as string,
    });
    const host = await newGame(one, { seatCount: 2 });
    const invite = link(host.inviteMessage());
    expect((await two.openLink(invite.slice(0, -30))).ok).toBe(false);
    expect((await two.openLink(`${invite}!!`)).detail).toContain('damaged');

    await two.openLink(invite);
    const guest = await two.open(host.gameId);
    await guest.join(1, 'Ben');
    const join = link(guest.outboxMessage());
    const stranger = new Device('intake-3').tab();
    expect(await stranger.openLink(join)).toMatchObject({
      ok: false,
      title: 'This device does not hold the game of this message',
    });
    expect(await one.openLink(join)).toMatchObject({
      ok: true,
      title: 'Ben asks for seat 2',
      gameId: host.gameId,
      gameName: 'Desert',
    });
    expect((await one.openLink(join)).detail).toContain('already holds');
  });

  it('repairs a link that a mail program broke into lines', async () => {
    const one = new Device('lines-1').tab();
    const host = await newGame(one, { seatCount: 2 });
    const broken = link(host.inviteMessage()).replace(/(.{70})/g, '$1\r\n');
    expect((await new Device('lines-2').tab().openLink(broken)).ok).toBe(true);
  });

  it('opens a message file and refuses a file of a different kind', async () => {
    const host = await newGame(new Device('file-1').tab(), { seatCount: 2 });
    const two = new Device('file-2').tab();
    const file = encodeFile(host.inviteMessage());
    expect(await two.openFile(file, false)).toMatchObject({
      kind: 'message',
      result: { ok: true, gameId: host.gameId },
    });
    expect(await two.openFile(Uint8Array.of(1, 2, 3, 4, 5, 6), false)).toMatchObject({
      kind: 'message',
      result: { ok: false, detail: 'This file is not a CFNA message file.' },
    });
  });
});
