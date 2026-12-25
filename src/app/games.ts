import { Side } from '../engine/types';
import type { GameEvent } from '../engine/index';
import {
  HOST,
  ProtoError,
  Session,
  chooseCarrier,
  decodeFile,
  decodeMessage,
  decodeSecrets,
  decodeSnapshot,
  encodeBundle,
  encodeSecrets,
  encodeSnapshot,
  equalBytes,
  toHex,
} from '../proto/index';
import type {
  ClientPorts,
  GameSetup,
  ReceiveResult,
  Report,
  RulesPort,
  SeatId,
  SignedMessage,
} from '../proto/index';
import { GameExistsError, exportSave, importSave } from '../store/store';
import type { GameRecord, GameStore, StoredMessage } from '../store/store';
import type { MapSource, UnitSprite } from '../render/api';
import type {
  GameModel,
  GameSummary,
  GameView,
  IntakeResult,
  MessageLine,
  ScenarioInfo,
} from '../ui/model';
import type { FileResult, GameHandle, GamesService, NewGame, Unsubscribe } from '../ui/services';
import type { ResolvedState } from './engineProtocol';
import { filedResult, readIntake, readLink, refusal, refusalFor } from './intake';
import type { Intake } from './intake';
import { decodeEngineOptions, encodeEngineOptions } from './engineOptions';
import { buildSprites } from './sprites';

/** The part of the engine host that this file uses. */
export interface GameEngine {
  scenarios(): Promise<readonly ScenarioInfo[]>;
  rules(onResolved: (window: number, result: ResolvedState) => void): RulesPort;
  view(state: Uint8Array, side: Side): Promise<GameView>;
}

export interface GameDeps {
  readonly store: GameStore;
  readonly engine: GameEngine;
  readonly rulesVersion: number;
  readonly now: () => number;
  /** Runs work while no other tab of this device works on the same game. */
  readonly lock: <T>(name: string, work: () => Promise<T>) => Promise<T>;
  /** Small notes: which messages the player posted, and the active seat. */
  readonly notes: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** Tells the other tabs that a game changed. */
  readonly announce: (gameId: string) => void;
  readonly mapSource: (state: Uint8Array) => Promise<MapSource>;
  readonly buildUrl: (rulesVersion: number) => string;
  readonly random?: ClientPorts['random'];
}

const GONE = 'This device no longer holds this game.';

class Listeners {
  private readonly all = new Set<() => void>();
  add(listener: () => void): Unsubscribe {
    this.all.add(listener);
    return () => this.all.delete(listener);
  }
  call(): void {
    for (const listener of [...this.all]) listener();
  }
}

const postedNote = (gameId: string) => `cfna.posted.${gameId}`;
const seatNote = (gameId: string) => `cfna.seat.${gameId}`;

/**
 * One game on this device. Each action runs under a lock. It reads the game again when another tab
 * changed it, does the work, and writes the log and the secrets before the lock opens. Without
 * these steps an old tab could write over the salt of a commit.
 */
class Game implements GameHandle {
  readonly gameId: string;
  private readonly deps: GameDeps;
  private readonly listeners = new Listeners();
  private session: Session | null = null;
  private record: GameRecord | null = null;
  private current: GameModel | null = null;
  private lastEvents: readonly GameEvent[] = [];

  /** Decoded messages by their bytes. The session returns the same objects each time. */
  private readonly decoded = new WeakMap<Uint8Array, SignedMessage>();
  private savedIds = new Set<string>();
  private savedPosition = '';
  /** Snapshots from this window onward are wrong. */
  private dropFrom: number | null = null;
  /** Messages that wait in the session and that its log does not export. */
  private waiting: StoredMessage[] = [];
  private viewKey = '';
  private viewCache: GameView | null = null;

  constructor(deps: GameDeps, gameId: string) {
    this.deps = deps;
    this.gameId = gameId;
  }

  get model(): GameModel {
    if (this.current === null) throw new Error('The game is not loaded.');
    return this.current;
  }

  get isLoaded(): boolean {
    return this.current !== null;
  }

  subscribe(listener: () => void): Unsubscribe {
    return this.listeners.add(listener);
  }

  /** Reads the game when another tab changed it. */
  refresh(): Promise<void> {
    return this.run(() => Promise.resolve());
  }

  /** Takes a new session that is not in the store yet. */
  async adopt(make: (ports: ClientPorts) => Promise<Session>): Promise<void> {
    this.session = await make(this.ports());
    this.record = {
      gameId: this.gameId,
      name: this.session.setup.gameName,
      rulesVersion: this.deps.rulesVersion,
      updatedAt: 0,
      secrets: new Uint8Array(0),
    };
    await this.persist();
    await this.publish();
  }

  ports(): ClientPorts {
    const { engine, rulesVersion, now, random } = this.deps;
    return {
      rules: engine.rules((_window, result) => {
        this.lastEvents = result.events;
      }),
      rulesVersion,
      now,
      ...(random ? { random } : {}),
    };
  }

  async setActiveSeat(seat: SeatId): Promise<void> {
    this.deps.notes.setItem(seatNote(this.gameId), String(seat));
    await this.publish();
  }

  join(seat: SeatId, name: string): Promise<void> {
    return this.run((session) => {
      session.createJoin(seat, name);
      this.deps.notes.setItem(seatNote(this.gameId), String(seat));
      return Promise.resolve();
    });
  }

  postRoster(choices: ReadonlyMap<SeatId, string>): Promise<void> {
    return this.run(async (session) => {
      await session.createRoster(choices);
    });
  }

  commit(seat: SeatId, orders: Uint8Array): Promise<void> {
    return this.run(async (session) => {
      if (this.current?.view?.over) throw new Error('The scenario is over.');
      await session.createCommit(seat, orders);
    });
  }

  receive(messages: readonly Uint8Array[]): Promise<Report> {
    return this.run(async (session) => {
      const report = await session.receiveMany(messages);
      if (report.rewound !== null) this.dropFrom = Math.min(report.rewound, session.currentWindow);
      this.keepWaiting(messages, report.results);
      if (session.status().changedWindows.length > 0) {
        this.session = await session.rebuild();
        this.dropFrom = 0;
      }
      // An own message that comes from the thread is in the thread.
      const ids = report.results.flatMap((result) => (result.id ? [result.id] : []));
      this.notePosted(ids);
      return report;
    });
  }

  markPosted(ids: readonly string[]): void {
    this.notePosted(ids);
    if (this.current) this.current = { ...this.current, outbox: this.outbox(this.live()) };
    this.listeners.call();
  }

  inviteMessage(): Uint8Array {
    const session = this.live();
    const full = session.exportBundle();
    // The requests show the free seats. When they make a link too long, the invite goes alone.
    return session.status().phase === 'lobby' && chooseCarrier('', full, 1700).kind === 'link'
      ? full
      : session.inviteMessage().bytes;
  }

  outboxMessage(): Uint8Array {
    const messages = this.model.outbox.map((entry) => entry.bytes);
    if (messages.length === 1) return messages[0]!;
    return encodeBundle(this.live().gameId, messages);
  }

  bundle(fromWindow?: number): Uint8Array {
    return this.live().exportBundle(fromWindow);
  }

  message(id: string): Uint8Array | null {
    return this.log(this.live()).find((entry) => entry.id === id)?.bytes ?? null;
  }

  sprites(): readonly UnitSprite[] {
    const { view, activeSeat } = this.model;
    return view ? buildSprites(view.side, view, activeSeat) : [];
  }

  mapSource(): Promise<MapSource> {
    const state = this.live().rulesState;
    if (state === null) throw new Error('The game has not started.');
    return this.deps.mapSource(state.state);
  }

  private live(): Session {
    if (this.session === null) throw new Error('The game is not loaded.');
    return this.session;
  }

  private run<T>(work: (session: Session) => Promise<T>): Promise<T> {
    return this.deps.lock(this.gameId, async () => {
      await this.load();
      let result: T;
      try {
        result = await work(this.live());
      } catch (error) {
        // An action can fail after it changed the log. The log and the secrets stay together.
        await this.settle();
        throw error;
      }
      await this.settle();
      return result;
    });
  }

  private async settle(): Promise<void> {
    try {
      await this.persist();
    } catch (error) {
      // The store and the session differ now. The next action reads the store.
      this.session = null;
      this.record = null;
      throw error;
    }
    await this.publish();
  }
  private async load(): Promise<void> {
    const record = await this.deps.store.getGame(this.gameId);
    if (record === null) throw new Error(GONE);
    if (this.session !== null && record.updatedAt === this.record?.updatedAt) return;
    const saved = await this.deps.store.load(this.gameId);
    if (saved === null) throw new Error(GONE);
    const last = saved.snapshots.at(-1);
    const snapshot = last && decodeSnapshot(last.bytes);
    this.savedIds = new Set(saved.messages.map((message) => message.id));
    this.savedPosition = snapshot ? `${snapshot.window}:${toHex(snapshot.engineHash)}` : '';
    this.record = saved.game;
    this.session = await Session.restore(
      {
        messages: saved.messages.map((message) => message.bytes),
        secrets: decodeSecrets(saved.game.secrets),
        ...(snapshot ? { snapshot } : {}),
      },
      this.ports(),
    );
  }

  /** Writes the changes in one transaction. It writes nothing when nothing changed. */
  private async persist(): Promise<void> {
    const session = this.live();
    const record = this.record!;
    const messages = [...this.log(session), ...this.waiting]
      .filter((entry) => !this.savedIds.has(entry.id))
      .map(({ id, bytes }): StoredMessage => ({ id, bytes }));
    const secrets = encodeSecrets(session.secrets());
    const snapshot = session.snapshot();
    const position = snapshot ? `${snapshot.window}:${toHex(snapshot.engineHash)}` : '';
    const hasNewState = position !== this.savedPosition;
    if (messages.length === 0 && !hasNewState && equalBytes(secrets, record.secrets)) return;

    // The time is also the revision number for the other tabs, so it always goes up.
    const updatedAt = Math.max(this.deps.now(), record.updatedAt + 1);
    const next = { ...record, updatedAt, secrets };
    await this.deps.store.save({
      game: next,
      messages,
      ...(snapshot && hasNewState
        ? { snapshot: { window: snapshot.window, bytes: encodeSnapshot(snapshot) } }
        : {}),
      ...(this.dropFrom === null ? {} : { dropSnapshotsFrom: this.dropFrom }),
    });
    this.record = next;
    for (const { id } of messages) this.savedIds.add(id);
    this.savedPosition = position;
    this.dropFrom = null;
    this.waiting = [];
    this.deps.announce(this.gameId);
  }

  /**
   * A turn message can arrive before the roster or before a reseat. The session keeps it apart
   * from the log, so the store must get it here.
   */
  private keepWaiting(messages: readonly Uint8Array[], results: readonly ReceiveResult[]): void {
    const inLog = new Set(this.log(this.live()).map((entry) => entry.id));
    results.forEach(({ id, status, code }, at) => {
      const waits = status === 'held' || code === 'bad-signature';
      if (id !== undefined && waits && !inLog.has(id)) {
        this.waiting.push({ id, bytes: messages[at]! });
      }
    });
  }

  private log(session: Session): SignedMessage[] {
    return session.exportLog().map((bytes) => {
      let entry = this.decoded.get(bytes);
      if (!entry) this.decoded.set(bytes, (entry = decodeMessage(bytes)));
      return entry;
    });
  }

  private posted(): Set<string> {
    const text = this.deps.notes.getItem(postedNote(this.gameId));
    return new Set(text ? text.split(',') : []);
  }

  private notePosted(ids: readonly string[]): void {
    const own = new Set(this.recentOwn(this.live()).map((entry) => entry.id));
    // Old ids leave the note, so it stays short.
    const kept = [...this.posted(), ...ids].filter((id) => own.has(id));
    this.deps.notes.setItem(postedNote(this.gameId), [...new Set(kept)].join(','));
  }

  /** The last reveal of a player closes the window at once, so older windows count too. */
  private recentOwn(session: Session): SignedMessage[] {
    const last = session.currentWindow;
    return [last - 2, last - 1, last]
      .filter((window) => window >= 0)
      .flatMap((window) => session.ownMessages(window));
  }

  private outbox(session: Session): SignedMessage[] {
    const { phase, seats } = session.status();
    const inLobby = phase === 'lobby';
    const isHost = session.secrets().hostKey !== null;
    if (!inLobby && seats.every((seat) => seat.own)) return [];
    const posted = this.posted();
    return this.recentOwn(session).filter(({ id, message }) => {
      if (posted.has(id) || message.kind === 'INVITE') return false;
      // The invite of the host carries the JOIN of the host.
      return message.kind === 'JOIN' ? inLobby && !isHost : true;
    });
  }

  private activeSeat(ownSeats: readonly SeatId[]): SeatId | null {
    const note = this.deps.notes.getItem(seatNote(this.gameId));
    const noted = note === null ? -1 : Number(note);
    return ownSeats.includes(noted) ? noted : (ownSeats[0] ?? null);
  }

  private async viewOf(session: Session, seat: SeatId | null): Promise<GameView | null> {
    const state = session.rulesState;
    if (state === null) return null;
    const side = seat !== null && session.setup.seats[seat]?.side === 'allies' ? 'allies' : 'axis';
    const key = `${toHex(state.hash)}:${seat === null ? 'none' : side}`;
    if (key !== this.viewKey) {
      const number = side === 'axis' ? Side.Axis : Side.Allies;
      const view = await this.deps.engine.view(state.state, number);
      // A device with no seat sees the map and the date only.
      this.viewCache =
        seat === null
          ? {
              ...view,
              side: { ...view.side, commands: [], formations: [], units: [], standing: [] },
            }
          : view;
      this.viewKey = key;
    }
    return this.viewCache;
  }

  private async publish(): Promise<void> {
    const session = this.live();
    const { setup } = session;
    const status = session.status();
    const ownSeats = status.seats.filter((seat) => seat.own).map((seat) => seat.seat);
    const activeSeat = this.activeSeat(ownSeats);
    const scenario = (await this.deps.engine.scenarios()).find(
      (item) => item.id === setup.scenarioId,
    );
    const plans = scenario?.seatLists.find((list) => list.length === setup.seats.length);
    const view = await this.viewOf(session, activeSeat);
    const own = new Set(ownSeats);
    this.current = {
      gameId: this.gameId,
      name: setup.gameName,
      scenarioName: scenario?.name ?? setup.scenarioId,
      proxyWaitHours: setup.proxyWaitHours,
      soleSideStanding: setup.soleSideStanding,
      battleWeek: decodeEngineOptions(setup.engineOptions).battleWeek,
      status,
      seats: setup.seats.map((spec, seat) => ({
        seat,
        plan: plans?.[seat] ?? { ...spec, commands: [spec.command] },
      })),
      isHost: session.secrets().hostKey !== null,
      hotSeat: status.phase !== 'lobby' && ownSeats.length === setup.seats.length,
      ownSeats,
      activeSeat,
      joins: setup.seats.flatMap((_, seat) =>
        session.joins(seat).map((entry) => ({
          id: entry.id,
          seat,
          name: entry.message.name,
          own: session.ownMessages(0).some((message) => message.id === entry.id),
        })),
      ),
      position: toHex(session.stateHash),
      view,
      outbox: this.outbox(session),
      messages: this.log(session).map(({ id, message }): MessageLine => ({
        id,
        kind: message.kind,
        sender: message.sender,
        window: message.window,
        own: message.sender === HOST ? session.secrets().hostKey !== null : own.has(message.sender),
      })),
      lastEvents: this.lastEvents,
    };
    this.listeners.call();
  }
}

/** All games of this device. */
export class Games implements GamesService {
  private readonly deps: GameDeps;
  private readonly open_ = new Map<string, Game>();
  private readonly listeners = new Listeners();

  constructor(deps: GameDeps) {
    this.deps = {
      ...deps,
      announce: (gameId) => {
        deps.announce(gameId);
        this.listeners.call();
      },
    };
  }

  subscribe(listener: () => void): Unsubscribe {
    return this.listeners.add(listener);
  }

  /** Another tab changed or deleted a game. */
  async changedElsewhere(gameId: string): Promise<void> {
    try {
      const game = this.open_.get(gameId);
      if (game?.isLoaded) await game.refresh();
    } catch {
      this.open_.delete(gameId);
    }
    this.listeners.call();
  }

  async list(): Promise<GameSummary[]> {
    const games = await this.deps.store.listGames();
    return games.map(({ gameId, name, rulesVersion, updatedAt }) => ({
      gameId,
      name,
      rulesVersion,
      supported: rulesVersion === this.deps.rulesVersion,
      updatedAt,
    }));
  }

  async open(gameId: string): Promise<GameHandle> {
    return this.game(gameId);
  }

  async create(options: NewGame): Promise<string> {
    const plans = options.scenario.seatLists.find((list) => list.length === options.seatCount);
    if (!plans) throw new Error('The scenario has no seat list for this seat count.');
    const setup: GameSetup = {
      gameName: options.name,
      scenarioId: options.scenario.id,
      proxyWaitHours: options.proxyWaitHours,
      soleSideStanding: options.soleSideStanding,
      engineOptions: encodeEngineOptions({ battleWeek: options.battleWeek }),
      seats: plans.map(({ side, commander, commands }) => ({
        side,
        commander,
        command: commandLabel(commands),
      })),
    };
    // The game id comes from the invite, so the session exists before the handle.
    const rules = this.deps.engine.rules(() => undefined);
    const { rulesVersion, now, random } = this.deps;
    const session = Session.create(setup, {
      rules,
      rulesVersion,
      now,
      ...(random ? { random } : {}),
    });
    const gameId = toHex(session.gameId);
    const seats = options.hotSeat ? plans.map((_, seat) => seat) : [options.hostSeat];
    for (const seat of seats) {
      session.createJoin(seat, options.hotSeat ? `Seat ${seat + 1}` : options.hostName);
    }
    if (options.hotSeat) await session.createRoster();
    const game = new Game(this.deps, gameId);
    if (!options.hotSeat) this.deps.notes.setItem(seatNote(gameId), String(options.hostSeat));
    await game.adopt((ports) =>
      Session.restore({ messages: session.exportLog(), secrets: session.secrets() }, ports),
    );
    this.open_.set(gameId, game);
    return gameId;
  }

  openLink(text: string): Promise<IntakeResult> {
    return this.take(() => readLink(text));
  }

  async openFile(file: Uint8Array, replace: boolean): Promise<FileResult> {
    const isSave = file.length > 3 && file[0] === 0x43 && file[1] === 0x46 && file[3] === 0x53;
    if (!isSave) return { kind: 'message', result: await this.take(() => decodeFile(file)) };
    try {
      const { gameId, name } = await importSave(this.deps.store, file, { replace });
      this.open_.delete(gameId);
      this.deps.announce(gameId);
      return { kind: 'save', gameId, name };
    } catch (error) {
      if (error instanceof GameExistsError) return { kind: 'exists', gameId: error.gameId };
      return { kind: 'message', result: refusalFor(error) };
    }
  }

  exportSave(gameId: string): Promise<Uint8Array> {
    return this.deps.lock(gameId, () => exportSave(this.deps.store, gameId));
  }

  async delete(gameId: string): Promise<void> {
    await this.deps.lock(gameId, () => this.deps.store.deleteGame(gameId));
    this.open_.delete(gameId);
    this.deps.notes.removeItem(postedNote(gameId));
    this.deps.notes.removeItem(seatNote(gameId));
    this.deps.announce(gameId);
  }

  private async game(gameId: string): Promise<Game> {
    const record = await this.deps.store.getGame(gameId);
    if (record === null) throw new Error(GONE);
    if (record.rulesVersion !== this.deps.rulesVersion) {
      throw new ProtoError('wrong-rules-version');
    }
    let game = this.open_.get(gameId);
    if (!game) this.open_.set(gameId, (game = new Game(this.deps, gameId)));
    await game.refresh();
    return game;
  }

  private async take(read: () => Uint8Array): Promise<IntakeResult> {
    let intake: Intake;
    try {
      intake = readIntake(read());
    } catch (error) {
      return refusalFor(error);
    }
    const { gameId, rulesVersion, invite, messages } = intake;
    if (rulesVersion !== null && rulesVersion !== this.deps.rulesVersion) {
      return refusal(
        'This game uses a different version of the rules',
        `The message uses rules version ${rulesVersion}. This build has rules version ${this.deps.rulesVersion}. Open the other build and paste the link there.`,
        { otherBuild: this.deps.buildUrl(rulesVersion) },
      );
    }
    let record = await this.deps.store.getGame(gameId);
    const isNew = record === null;
    if (record === null) {
      if (invite === null) {
        return refusal(
          'This device does not hold the game of this message',
          'Open the invite first, or ask a player for a bundle with the full log. Then open this message again.',
        );
      }
      const { setup } = invite.message;
      const scenarios = await this.deps.engine.scenarios();
      const scenario = scenarios.find((item) => item.id === setup.scenarioId);
      if (!scenario?.seatLists.some((list) => list.length === setup.seats.length)) {
        return refusal(
          'This build does not have the scenario of this game',
          `The invite names the scenario "${setup.scenarioId}" with ${setup.seats.length} seats. Reload the app to get the newest build.`,
        );
      }
      try {
        const game = new Game(this.deps, gameId);
        await this.deps.lock(gameId, () =>
          game.adopt((ports) => Session.open(invite.bytes, ports)),
        );
        this.open_.set(gameId, game);
      } catch (error) {
        return refusalFor(error);
      }
      record = (await this.deps.store.getGame(gameId))!;
    }
    const game = await this.game(gameId);
    const report = await game.receive(messages);
    const windows = report.resolved.map((item) => item.window);
    return filedResult(intake, report.results, record.name, isNew, windows);
  }
}

const MAX_COMMAND_BYTES = 64;

/** The invite has 64 bytes for the command list of a seat. The scenario holds the full list. */
function commandLabel(commands: readonly string[]): string {
  const [first = 'No command', ...others] = commands;
  const label = others.length === 0 ? first : `${first} and ${others.length} more`;
  const size = new TextEncoder().encode(label).length;
  return size <= MAX_COMMAND_BYTES ? label : `${commands.length} commands`;
}
