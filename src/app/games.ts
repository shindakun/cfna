import { Side } from '../engine/types';
import type { MarchMode, Order, ReachableHex, SideView, UnitId } from '../engine/index';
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
  Report,
  RulesPort,
  SeatId,
  SignatureVerifier,
  SignedMessage,
  WindowInput,
} from '../proto/index';
import { GameExistsError, exportSave, importSave } from '../store/store';
import type { GameRecord, GameStore, StoredMessage } from '../store/store';
import type { MapSource, UnitSprite } from '../render/api';
import type {
  GameModel,
  GameSummary,
  GameView,
  IntakeResult,
  JoinRequest,
  MessageLine,
  ProxyProposal,
  ReseatProposal,
  ScenarioInfo,
} from '../ui/model';
import { reseatConsenters } from '../ui/authority';
import type { Planner, ReviewedOrder, Route, RouteRequest } from '../ui/planning';
import type { Ending, ReplayData } from '../ui/replay';
import type { FileResult, GameHandle, GamesService, NewGame, Unsubscribe } from '../ui/services';
import { clearDrafts, readDraft, writeDraft } from './drafts';
import type { Position } from './engineProtocol';
import { filedResult, readIntake, readLink, refusal, refusalFor } from './intake';
import type { Intake } from './intake';
import { decodeEngineOptions, encodeEngineOptions } from './engineOptions';
import { buildSprites } from './sprites';

/** The part of the engine host that this file uses. */
export interface GameEngine {
  scenarios(): Promise<readonly ScenarioInfo[]>;
  rules(): RulesPort;
  view(state: Uint8Array, side: Side): Promise<GameView>;
  encodeOrders(orders: readonly Order[]): Promise<Uint8Array>;
  /** Bytes that do not decode give no orders. */
  decodeOrders(bytes: Uint8Array): Promise<readonly Order[]>;
  reachable(at: Position, unit: UnitId, mode: MarchMode): Promise<readonly ReachableHex[]>;
  route(at: Position, request: RouteRequest): Promise<Route | null>;
  review(at: Position, seat: SeatId, orders: readonly Order[]): Promise<readonly ReviewedOrder[]>;
  replay(input: WindowInput, side: Side): Promise<ReplayData>;
  ending(state: Uint8Array): Promise<Ending | null>;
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
  /** Checks signatures off the page thread. */
  readonly verifier?: SignatureVerifier;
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
/** The last window whose result the player of a seat saw. */
const seenNote = (gameId: string) => `cfna.seen.${gameId}`;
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

  /** Decoded messages by their bytes. The session returns the same objects each time. */
  private readonly decoded = new WeakMap<Uint8Array, SignedMessage>();
  private savedIds = new Set<string>();
  private savedPosition = '';
  /** Snapshots from this window onward are wrong. */
  private dropFrom: number | null = null;
  private readonly inputs = new Map<number, WindowInput>();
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
    const { engine, rulesVersion, now, random, verifier } = this.deps;
    return {
      rules: engine.rules(),
      rulesVersion,
      now,
      ...(random ? { random } : {}),
      ...(verifier ? { verifier } : {}),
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

  setDraft(seat: SeatId, orders: readonly Order[]): void {
    writeDraft(this.deps.notes, this.gameId, seat, this.model.position, orders);
    const drafts = new Map(this.model.drafts).set(seat, orders);
    this.current = { ...this.model, drafts };
    this.listeners.call();
  }

  markSeen(): void {
    const { activeSeat, status } = this.model;
    const seen = this.seen();
    seen[activeSeat ?? 0] = status.window;
    this.deps.notes.setItem(seenNote(this.gameId), JSON.stringify(seen));
    this.current = { ...this.model, unseenResult: false };
    this.listeners.call();
  }

  /** The count of closed windows that each seat of this device looked at. */
  private seen(): number[] {
    const seen: unknown = JSON.parse(this.deps.notes.getItem(seenNote(this.gameId)) ?? '[]');
    return Array.isArray(seen) ? (seen as number[]) : [];
  }

  seal(seat: SeatId): Promise<void> {
    return this.run(async (session) => {
      await session.createCommit(seat, await this.draftBytes(session, seat));
    });
  }

  proposeProxy(
    target: SeatId,
    use: 'draft' | 'standing',
    alsoAbsent: readonly SeatId[],
  ): Promise<void> {
    return this.run(async (session) => {
      const orders = use === 'draft' ? await this.draftBytes(session, target) : null;
      await session.createProxy(target, orders, alsoAbsent);
    });
  }

  consent(id: string): Promise<void> {
    return this.run(async (session) => {
      await session.createConsent(id);
    });
  }

  proposeReseat(joinId: string): Promise<void> {
    return this.run(async (session) => {
      const report = await session.createReseat(joinId);
      const ids = new Set(report.outgoing.map((message) => message.id));
      const proposal = this.reseats(session).find((item) => ids.has(item.id));
      // The host key does not speak for a seat. The commander who proposes also agrees.
      if (proposal?.missing.some((seat) => session.status().seats[seat]?.own)) {
        await session.createConsent(proposal.id);
      }
    });
  }

  readonly planner: Planner = {
    reachable: (unit, mode) => this.deps.engine.reachable(this.position(), unit, mode),
    route: (request) => this.deps.engine.route(this.position(), request),
    review: (seat, orders) => this.deps.engine.review(this.position(), seat, orders),
  };

  async replay(window: number): Promise<ReplayData> {
    const { view, activeSeat } = this.model;
    if (view === null || activeSeat === null) {
      throw new Error('Only a player with a seat can see the replay.');
    }
    let input = this.inputs.get(window);
    if (!input) {
      input = await this.findInput(window);
      this.inputs.set(window, input);
    }
    return this.deps.engine.replay(input, view.side.side);
  }

  ending(): Promise<Ending | null> {
    return this.deps.engine.ending(this.position().state);
  }

  /** What went into the engine for a closed window. The log and the snapshots give it again. */
  private async findInput(window: number): Promise<WindowInput> {
    const saved = await this.deps.store.load(this.gameId);
    if (saved === null) throw new Error(GONE);
    const messages = saved.messages.filter(({ bytes }) => {
      const { message } = decodeMessage(bytes);
      const isTurn = ['COMMIT', 'REVEAL', 'PROXY'].includes(message.kind);
      return !isTurn || message.window <= window;
    });
    const start = saved.snapshots.filter((item) => item.window <= window).at(-1);
    let found: WindowInput | null = null;
    const ports = this.ports();
    const { rules } = ports;
    await Session.restore(
      {
        messages: messages.map((message) => message.bytes),
        ...(start ? { snapshot: decodeSnapshot(start.bytes) } : {}),
      },
      {
        ...ports,
        rules: {
          ...rules,
          resolve(input) {
            if (input.window === window) found = input;
            return rules.resolve(input);
          },
        },
      },
    );
    if (found === null) throw new Error('The message log does not have all orders of this window.');
    return found;
  }

  private position(): Position {
    const state = this.live().rulesState;
    if (state === null) throw new Error('The game has not started.');
    return { state: state.state, key: toHex(state.hash) };
  }

  private draftBytes(session: Session, seat: SeatId): Promise<Uint8Array> {
    const position = toHex(session.stateHash);
    const orders = readDraft(this.deps.notes, this.gameId, seat, position);
    // Empty bytes keep the standing orders. The message stays short.
    return orders.length === 0
      ? Promise.resolve(new Uint8Array(0))
      : this.deps.engine.encodeOrders(orders);
  }

  receive(messages: readonly Uint8Array[]): Promise<Report> {
    return this.run(async (session) => {
      const report = await session.receiveMany(messages);
      if (report.rewound !== null || report.resolved.length > 0) this.inputs.clear();
      if (report.rewound !== null) this.dropFrom = Math.min(report.rewound, session.currentWindow);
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

  sprites(side?: SideView): readonly UnitSprite[] {
    const { view, activeSeat } = this.model;
    return view ? buildSprites(side ?? view.side, view, activeSeat) : [];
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
    const messages = session
      .logEntries()
      .filter((entry) => !this.savedIds.has(entry.key))
      .map(({ key, bytes }): StoredMessage => ({ id: key, bytes }));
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
    this.deps.announce(this.gameId);
  }

  /** The messages that count or can count. A message with no valid signature is not in the list. */
  private log(session: Session): SignedMessage[] {
    return session
      .logEntries()
      .filter((entry) => entry.verified)
      .map(({ bytes }) => {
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
    const windows = [last - 2, last - 1, last].filter((window) => window > 0);
    // A request for a seat can come at any time. It always has the number of the first window.
    const first = session.ownMessages(0);
    return [
      ...(last > 2 ? first.filter((entry) => entry.message.kind === 'JOIN') : first),
      ...windows.flatMap((window) => session.ownMessages(window)),
    ];
  }

  private outbox(session: Session): SignedMessage[] {
    const { phase, seats } = session.status();
    const inLobby = phase === 'lobby';
    const isHost = session.secrets().hostKey !== null;
    if (!inLobby && seats.every((seat) => seat.own)) return [];
    const posted = this.posted();
    const used = new Set(this.joins(session).flatMap((join) => (join.used ? [join.id] : [])));
    return this.recentOwn(session).filter(({ id, message }) => {
      if (posted.has(id) || message.kind === 'INVITE') return false;
      // The invite of the host carries the JOIN of the host.
      return message.kind === 'JOIN' ? !isHost && !used.has(id) : true;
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
              side: {
                ...view.side,
                commands: [],
                formations: [],
                units: [],
                conditions: new Map(),
                standing: [],
                enemyContacts: [],
              },
            }
          : view;
      this.viewKey = key;
    }
    return this.viewCache;
  }

  /** The drafts of the own seats, and of absent seats that an own seat writes orders for. */
  private drafts(session: Session, ownSeats: readonly SeatId[]): GameModel['drafts'] {
    const { seats } = session.status();
    const position = toHex(session.stateHash);
    return new Map(
      seats
        .filter(({ seat, commit }) => !ownSeats.includes(seat) || commit === 'missing')
        .map(({ seat }) => [seat, readDraft(this.deps.notes, this.gameId, seat, position)] as const)
        .filter(([, orders]) => orders.length > 0),
    );
  }

  private async sealed(
    session: Session,
    ownSeats: readonly SeatId[],
  ): Promise<GameModel['sealed']> {
    const pending = session
      .secrets()
      .pending.filter(
        ({ seat, window, stateHash }) =>
          ownSeats.includes(seat) &&
          window === session.currentWindow &&
          equalBytes(stateHash, session.stateHash),
      );
    const orders = await Promise.all(
      pending.map((item) =>
        item.orders.length === 0 ? Promise.resolve([]) : this.deps.engine.decodeOrders(item.orders),
      ),
    );
    return new Map(pending.map((item, at) => [item.seat, orders[at]!]));
  }

  private joins(session: Session): JoinRequest[] {
    const log = this.log(session);
    const keys = new Set(
      log.flatMap(({ message }) => {
        if (message.kind === 'ROSTER') return message.entries.map((item) => toHex(item.publicKey));
        return message.kind === 'RESEAT' ? [toHex(message.entry.publicKey)] : [];
      }),
    );
    const own = new Set(session.ownMessages(0).map((entry) => entry.id));
    return session.setup.seats.flatMap((_, seat) =>
      session.joins(seat).map(({ id, message }) => ({
        id,
        seat,
        name: message.name,
        own: own.has(id),
        used: keys.has(toHex(message.publicKey)),
      })),
    );
  }

  private consents(session: Session): { sender: SeatId; target: string }[] {
    return this.log(session).flatMap(({ message }) =>
      message.kind === 'CONSENT'
        ? [{ sender: message.sender, target: toHex(message.targetId) }]
        : [],
    );
  }

  private proxies(session: Session): ProxyProposal[] {
    const consents = this.consents(session);
    const { seats } = session.status();
    return this.log(session).flatMap(({ id, message }) => {
      if (message.kind !== 'PROXY' || message.window !== session.currentWindow) return [];
      const { target, mode, sender } = message;
      const waiting = seats[target]?.proposals.find((item) => item.id === id);
      const source = seats[target]?.source;
      const agreed = !waiting && (source === 'proxy' || source === 'standing');
      const consenter = consents.find((item) => item.target === id)?.sender ?? null;
      const consentFrom = waiting ? waiting.consentFrom : consenter;
      return waiting || agreed
        ? [{ id, target, mode, author: sender, consentFrom, agreed } satisfies ProxyProposal]
        : [];
    });
  }

  private reseats(session: Session): ReseatProposal[] {
    const consents = this.consents(session);
    return this.log(session).flatMap(({ id, message }) => {
      if (message.kind !== 'RESEAT') return [];
      const agreed = consents.filter((item) => item.target === id).map((item) => item.sender);
      return [
        {
          id,
          target: message.target,
          name: message.entry.name,
          fromWindow: message.fromWindow,
          author: message.sender,
          missing: reseatConsenters(session.setup.seats, message.target).filter(
            (seat) => !agreed.includes(seat),
          ),
        },
      ];
    });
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
      joins: this.joins(session),
      proxies: this.proxies(session),
      reseats: this.reseats(session),
      position: toHex(session.stateHash),
      counted: session.resolvedWindows.map((entry) =>
        entry.counted.map((tag) => tag.slice(0, tag.indexOf(':'))),
      ),
      view,
      outbox: this.outbox(session),
      messages: this.log(session).map(({ id, message }): MessageLine => ({
        id,
        kind: message.kind,
        sender: message.sender,
        window: message.window,
        own: message.sender === HOST ? session.secrets().hostKey !== null : own.has(message.sender),
      })),
      unseenResult: status.window > (this.seen()[activeSeat ?? 0] ?? 0),
      drafts: this.drafts(session, ownSeats),
      sealed: await this.sealed(session, ownSeats),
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
    const rules = this.deps.engine.rules();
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
    this.deps.notes.removeItem(seenNote(gameId));
    clearDrafts(this.deps.notes, gameId);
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
