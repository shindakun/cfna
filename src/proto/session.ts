import { sha256 } from '@noble/hashes/sha2.js';
import { concat, equalBytes, fromHex, toHex } from './bytes';
import {
  HASH_BYTES,
  SALT_BYTES,
  commitHash,
  makeKeyPair,
  positionHash,
  publicKeyOf,
  secureRandom,
  verifyBytes,
  windowSeed,
} from './crypto';
import type { OrderSource, RandomBytes, SeedEntry } from './crypto';
import { ProtoError, explain } from './errors';
import type { DecodeCode, MessageCode, ProtoCode } from './errors';
import {
  HOST,
  MAX_ORDERS_BYTES,
  MAX_WINDOW,
  checkSeats,
  decodeBundle,
  decodeMessage,
  encodeBundle,
  inviteGameId,
  isBundle,
  joinFromEntry,
  signMessage,
} from './messages';
import type {
  Body,
  GameSetup,
  Kind,
  RosterEntry,
  SeatId,
  Side,
  SignedKind,
  SignedMessage,
} from './messages';
import { MessagePool, isKind } from './pool';
import type { Entry } from './pool';
import { DIGEST_BYTES } from './records';
import type { HistoryEntry, PendingOrders, Secrets, Snapshot } from './records';
import type { RulesPort, RulesState } from './rules';
import type { SignatureCheck, SignatureVerifier } from './verifier';

export interface ClientPorts {
  readonly rules: RulesPort;
  /** Rules version of this build. The session refuses all others. */
  readonly rulesVersion: number;
  /** Local time in milliseconds. */
  readonly now?: () => number;
  readonly random?: RandomBytes;
  /**
   * Checks the signatures of a batch before the session reads it, for example in a worker. With no
   * verifier the session checks each signature on its own thread. It also does that for a result
   * that the verifier did not give.
   */
  readonly verifier?: SignatureVerifier;
}

/** One message of the exported log. */
export interface LogEntry {
  readonly bytes: Uint8Array;
  readonly id: string;
  /**
   * A key for a store. Two copies of one content with different signatures have one id. The key of a
   * verified message is its id. The key of an unverified message also names the signature.
   */
  readonly key: string;
  /** False while the message waits for a roster or a reseat that shows its key. */
  readonly verified: boolean;
}

/**
 * accepted: the message is in the log and it is valid now.
 * held: the message is in the log. It waits for other messages, or for a decision.
 * duplicate: the log has the message.
 * rejected: the message does not count.
 */
export type ReceiveStatus = 'accepted' | 'held' | 'duplicate' | 'rejected';

export interface ReceiveResult {
  readonly status: ReceiveStatus;
  readonly id?: string;
  readonly kind?: Kind;
  readonly sender?: number;
  readonly window?: number;
  readonly code?: ProtoCode;
  readonly explanation?: string;
}

export interface ResolvedWindow extends HistoryEntry {
  /** Engine state after the window. */
  readonly state: Uint8Array;
}

export interface Report {
  readonly results: readonly ReceiveResult[];
  /** New messages of this client. Save them, then post them to the thread. */
  readonly outgoing: readonly SignedMessage[];
  readonly resolved: readonly ResolvedWindow[];
  /** The window that the session opened again, because a late agreement changed its result. */
  readonly rewound: number | null;
}

export type WaitingFor = 'join' | 'roster' | 'commit' | 'reveal' | 'consent' | 'dispute' | 'resync';

export interface SeatStatus {
  readonly seat: SeatId;
  readonly side: Side;
  readonly commander: boolean;
  readonly name: string | null;
  /** This device holds the key of the seat. */
  readonly own: boolean;
  readonly commit: 'missing' | 'held' | 'disputed' | 'state-mismatch';
  readonly reveal: 'missing' | 'held';
  /** What counts for the seat now. */
  readonly source: OrderSource | null;
  /** Proposed proxies that wait for consent, and the seat that can consent. */
  readonly proposals: readonly { readonly id: string; readonly consentFrom: SeatId | null }[];
  readonly waitingFor: WaitingFor | null;
}

export interface SessionStatus {
  readonly gameId: string;
  readonly phase: 'lobby' | 'commit' | 'reveal';
  readonly window: number;
  readonly openedAt: number;
  /** Local time when a proxy is permitted. */
  readonly proxyFrom: number;
  readonly seats: readonly SeatStatus[];
  /** Seats that block the game. */
  readonly waitingOn: readonly SeatId[];
  /** Closed windows whose result a later message changes. Call `rebuild`. */
  readonly changedWindows: readonly number[];
  readonly evidence: number;
  /** Messages that wait for a key. `exportLog` includes them. */
  readonly unverified: number;
  /**
   * The rules engine reported the end of the game. No seat has to post a message, and the session
   * accepts none for `window`. The session always sets this field.
   */
  readonly over?: boolean;
}

interface Verdict {
  readonly status: ReceiveStatus;
  readonly code?: MessageCode;
}

const ACCEPTED: Verdict = { status: 'accepted' };
const HELD: Verdict = { status: 'held' };
const reject = (code: MessageCode): Verdict => ({ status: 'rejected', code });
const hold = (code: MessageCode): Verdict => ({ status: 'held', code });

const HOUR = 3_600_000;
/**
 * Limits against a player who floods the log. A message over a limit gets `log-full`, and the
 * session does not keep it. No limit applies to a message that counts now, so an honest client can
 * always take that message later.
 */
const MAX_UNVERIFIED = 256;
const MAX_UNVERIFIED_PER_SENDER = 64;
const MAX_UNVERIFIED_BYTES = 8 * 1024 * 1024;
const MAX_LATE_EVIDENCE = 64;
/** Two commits for one state are the full proof. */
const MAX_COMMITS = 2;
const MAX_EARLY_REVEALS = 4;
/** Commits or reveals of one seat in one window, for states that are not the current state. */
const MAX_OTHER_STATES = 8;
const MAX_PROPOSALS = 8;
const MAX_CONSENTS = 16;
const MAX_JOINS_IN_BATCH = 32;
const MAX_JOINS = 256;
/** Bad signatures that the session checks in one batch. Each check takes about 2 ms. */
const MAX_BAD_SIGNATURES = 300;
const VERIFY_CHUNK = 128;
const ZERO_HASH = new Uint8Array(HASH_BYTES);

/** Order for a batch: keys first, then authority, then turn messages. */
const RANK: Record<SignedKind, number> = {
  INVITE: 0,
  ROSTER: 1,
  JOIN: 2,
  RESEAT: 3,
  CONSENT: 4,
  PROXY: 5,
  COMMIT: 6,
  REVEAL: 7,
};

function compareEntries(a: SignedMessage, b: SignedMessage): number {
  return (
    RANK[a.message.kind] - RANK[b.message.kind] ||
    a.message.window - b.message.window ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

function lowestId<T extends { readonly id: string }>(items: readonly T[]): T | undefined {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : 1))[0];
}

/**
 * One client in one game. The state is a function of the message log: the order of arrival does
 * not matter. The client that holds more than one seat uses one session for all of them.
 */
export class Session {
  readonly gameId: Uint8Array;
  readonly setup: GameSetup;
  private readonly invite: Entry<'INVITE'>;
  private readonly ports: ClientPorts & Required<Omit<ClientPorts, 'verifier'>>;

  private readonly pool = new MessagePool();
  /** Second messages for a closed window. They count for nothing, so the exported log omits them. */
  private readonly lateEvidence = new Map<string, SignedMessage>();
  /** Messages with no known key, by id and signature. A roster or a reseat starts a new check. */
  private readonly unverified = new Map<string, SignedMessage>();

  private hostKey: Uint8Array | null = null;
  private readonly seatKeys: { seat: SeatId; privateKey: Uint8Array; publicKey: Uint8Array }[] = [];
  private pending: PendingOrders[] = [];

  private roster: Entry<'ROSTER'> | null = null;
  private reseats: Entry<'RESEAT'>[] = [];
  private window = 0;
  private openedAt = 0;
  private current: RulesState | null = null;
  /** The state before the last closed window. A rewind uses it. */
  private previous: RulesState | null = null;
  private position: Uint8Array = ZERO_HASH;
  private history: HistoryEntry[] = [];
  private changed = new Set<number>();
  /** While a restore runs: digests of the messages that this client checked before. */
  private trusted = new Set<string>();
  /** Results of signature checks, by message object and key. */
  private readonly checks = new WeakMap<SignedMessage, Map<string, boolean>>();
  /** Results of the injected verifier for the current batch. */
  private readonly prechecked = new Map<string, boolean>();
  private readonly digests = new WeakMap<SignedMessage, Uint8Array>();
  private batchSize = 1;
  private badLeft = Infinity;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(invite: SignedMessage, ports: ClientPorts) {
    if (!isKind(invite, 'INVITE')) throw new ProtoError('malformed', 'not an invite');
    if (invite.message.rulesVersion !== ports.rulesVersion) {
      throw new ProtoError('wrong-rules-version', `rules ${invite.message.rulesVersion}`);
    }
    if (
      invite.message.sender !== HOST ||
      invite.message.window !== 0 ||
      !verifyBytes(invite.unsigned, invite.signature, invite.message.hostKey)
    ) {
      throw new ProtoError('bad-signature');
    }
    this.invite = invite;
    this.gameId = invite.message.gameId;
    this.setup = invite.message.setup;
    this.ports = { now: () => Date.now(), random: secureRandom, ...ports };
    this.pool.add(invite);
  }

  // Construction

  /** The host makes a game. Post the INVITE that `inviteMessage` returns. */
  static create(setup: GameSetup, ports: ClientPorts): Session {
    checkSeats(setup.seats);
    const random = ports.random ?? secureRandom;
    const host = makeKeyPair(random);
    const body = {
      kind: 'INVITE',
      nonce: random(16),
      hostKey: host.publicKey,
      setup,
    } as const;
    const gameId = inviteGameId(ports.rulesVersion, body);
    const header = { gameId, rulesVersion: ports.rulesVersion, window: 0, sender: HOST };
    const session = new Session(signMessage({ ...header, ...body }, host.privateKey), ports);
    session.hostKey = host.privateKey;
    // The decoder has the limits. This call stops an invite that other clients refuse.
    decodeMessage(session.invite.bytes);
    return session;
  }

  /** Opens a game from an INVITE, or from a bundle that holds one. */
  static async open(bytes: Uint8Array, ports: ClientPorts): Promise<Session> {
    const messages = isBundle(bytes) ? decodeBundle(bytes).messages : [bytes];
    return Session.restore({ messages }, ports);
  }

  /**
   * Builds a session from a message log, with the private data and a snapshot when they exist.
   * A snapshot must come from the local store or from the save file of the player. The snapshot
   * names the messages whose signatures this client checked. The session checks all others.
   */
  static async restore(
    saved: {
      readonly messages: readonly Uint8Array[];
      readonly secrets?: Secrets;
      readonly snapshot?: Snapshot;
    },
    ports: ClientPorts,
  ): Promise<Session> {
    const invite = saved.messages.map(tryDecode).find((entry) => entry?.message.kind === 'INVITE');
    if (invite === undefined || invite === null) throw new ProtoError('no-payload', 'no invite');
    const session = new Session(invite, ports);
    const { secrets, snapshot } = saved;
    if (secrets) {
      session.hostKey = secrets.hostKey;
      for (const key of secrets.seatKeys) {
        session.seatKeys.push({ ...key, publicKey: publicKeyOf(key.privateKey) });
      }
      session.pending = [...secrets.pending];
    }
    if (snapshot) {
      if (!equalBytes(snapshot.gameId, session.gameId)) throw new ProtoError('wrong-game');
      session.window = snapshot.window;
      session.openedAt = snapshot.openedAt;
      session.current = {
        state: snapshot.state,
        hash: snapshot.engineHash,
        over: snapshot.over === true,
      };
      session.history = [...snapshot.history];
      const verified = toHex(snapshot.verified ?? new Uint8Array(0));
      for (let at = 0; at < verified.length; at += 2 * DIGEST_BYTES) {
        session.trusted.add(verified.slice(at, at + 2 * DIGEST_BYTES));
      }
    }
    await session.takeBatch(saved.messages, false);
    session.trusted = new Set();
    return session;
  }

  /** Replays the full log from window 0. The result is the same on each client with the same log. */
  async rebuild(): Promise<Session> {
    return Session.restore({ messages: this.exportLog(), secrets: this.secrets() }, this.ports);
  }

  // Export

  inviteMessage(): SignedMessage {
    return this.invite;
  }

  /**
   * All messages in a stable order: the log, the evidence, and the messages that wait for
   * verification. `logEntries` shows which messages wait.
   */
  exportLog(): Uint8Array[] {
    return this.logEntries().map((entry) => entry.bytes);
  }

  /** The same messages in the same order as `exportLog`, with a mark on each unverified message. */
  logEntries(): LogEntry[] {
    const parked = new Set(this.unverified.values());
    return [...this.pool.all(), ...parked].sort(compareEntries).map((entry): LogEntry => {
      const { bytes, id } = entry;
      const verified = !parked.has(entry);
      return { bytes, id, key: verified ? id : storeKey(entry), verified };
    });
  }
  /**
   * One bundle with all verified messages, or with those from one window onward. A message that
   * waits for verification can be false, so this client does not pass it on.
   */
  exportBundle(fromWindow?: number): Uint8Array {
    const entries = this.pool.all().sort(compareEntries);
    const chosen =
      fromWindow === undefined
        ? entries
        : entries.filter(
            (entry) => entry.message.window >= fromWindow && this.isSeatMessage(entry),
          );
    return encodeBundle(
      this.gameId,
      chosen.map((entry) => entry.bytes),
    );
  }

  secrets(): Secrets {
    return {
      hostKey: this.hostKey,
      seatKeys: this.seatKeys.map(({ seat, privateKey }) => ({ seat, privateKey })),
      pending: this.pending,
    };
  }

  /** Null in the lobby. */
  snapshot(): Snapshot | null {
    if (this.current === null || this.roster === null) return null;
    return {
      gameId: this.gameId,
      window: this.window,
      state: this.current.state,
      engineHash: this.current.hash,
      openedAt: this.openedAt,
      history: this.history,
      over: this.isOver,
      verified: concat(
        ...this.pool
          .all()
          .filter((entry) => this.isSeatMessage(entry) && entry.message.window < this.window)
          .map((entry) => this.digestOf(entry)),
      ),
    };
  }

  /** Messages that this client signed in one window. Use it to post them again. */
  ownMessages(window: number): SignedMessage[] {
    return this.pool
      .all()
      .filter((entry) => entry.message.window === window && this.signedHere(entry))
      .sort(compareEntries);
  }

  get currentWindow(): number {
    return this.window;
  }

  /** The hash that the messages of the current window carry. */
  get stateHash(): Uint8Array {
    return this.position;
  }

  get rulesState(): RulesState | null {
    return this.current;
  }

  /** The rules engine reported the end of the game. */
  get isOver(): boolean {
    return this.current?.over === true;
  }

  get resolvedWindows(): readonly HistoryEntry[] {
    return this.history;
  }

  // Receive

  /** Takes one message or one bundle. */
  receive(bytes: Uint8Array): Promise<Report> {
    let messages: readonly Uint8Array[];
    try {
      if (!isBundle(bytes)) return this.receiveMany([bytes]);
      const bundle = decodeBundle(bytes);
      if (!equalBytes(bundle.gameId, this.gameId)) throw new ProtoError('wrong-game');
      messages = bundle.messages;
    } catch (error) {
      return Promise.resolve({
        results: [failure(error)],
        outgoing: [],
        resolved: [],
        rewound: null,
      });
    }
    return this.receiveMany(messages);
  }

  /** Takes all messages first, then moves the game forward. Results follow the input order. */
  receiveMany(messages: readonly Uint8Array[]): Promise<Report> {
    return this.takeBatch(messages, true);
  }

  /** `limited` is false for the log of this client. Its messages passed the limits before. */
  private takeBatch(messages: readonly Uint8Array[], limited: boolean): Promise<Report> {
    return this.exclusive(async () => {
      const results = new Array<ReceiveResult>(messages.length);
      const entries: { index: number; entry: SignedMessage }[] = [];
      messages.forEach((bytes, index) => {
        try {
          entries.push({ index, entry: decodeMessage(bytes) });
        } catch (error) {
          results[index] = failure(error);
        }
      });
      entries.sort((a, b) => compareEntries(a.entry, b.entry));
      this.batchSize = messages.length;
      this.badLeft = limited ? MAX_BAD_SIGNATURES : Infinity;
      await this.precheck(entries.map(({ entry }) => entry));
      for (const { index, entry } of entries) results[index] = describe(entry, this.take(entry));
      this.prechecked.clear();
      this.badLeft = Infinity;
      for (const window of [...this.changed]) this.checkHistory(window);
      const rewound = this.rewind();
      const moved = await this.advance();
      // `take` reads each message before the game moves. A full log therefore shows its messages as
      // waiting, or as messages for a different state. The state of each window is known only now.
      for (const { index, entry } of entries) {
        const { status, code } = results[index]!;
        if (status !== 'held' || (code !== undefined && code !== 'state-mismatch')) continue;
        const verdict = this.settledVerdict(entry);
        if (verdict !== null) results[index] = describe(entry, verdict);
      }
      return { results, rewound, ...moved };
    });
  }
  // Lobby actions

  /** Asks for a seat with a new key pair. The same call asks for a seat that needs a new holder. */
  createJoin(seat: SeatId, name: string): SignedMessage {
    this.seatSpec(seat);
    const keys = makeKeyPair(this.ports.random);
    const entry = signMessage(
      { ...this.header(seat, 0), kind: 'JOIN', name, publicKey: keys.publicKey },
      keys.privateKey,
    );
    // The decoder has the text limits. This call stops a name that other clients refuse.
    const join = decodeMessage(entry.bytes);
    this.seatKeys.push({ seat, ...keys });
    this.batchSize = 1;
    this.take(join);
    return join;
  }

  /** All JOIN messages for a seat, in id order. */
  joins(seat: SeatId): Entry<'JOIN'>[] {
    return this.pool
      .of('JOIN')
      .filter((entry) => entry.message.sender === seat)
      .sort(compareEntries);
  }

  /** The host starts the game. `choices` gives the JOIN id for a seat with more than one JOIN. */
  createRoster(choices: ReadonlyMap<SeatId, string> = new Map()): Promise<Report> {
    return this.act(() => {
      if (this.hostKey === null) throw new ProtoError('not-your-seat');
      if (this.roster !== null) throw new ProtoError('roster-exists');
      const entries = this.setup.seats.map((_, seat): RosterEntry => {
        const choice = choices.get(seat);
        const arrived = this.pool.of('JOIN').filter((entry) => entry.message.sender === seat);
        const join =
          choice === undefined ? arrived[0] : arrived.find((entry) => entry.id === choice);
        if (join === undefined) throw new ProtoError('seat-open', `seat ${seat}`);
        return entryFromJoin(join);
      });
      return [signMessage({ ...this.header(HOST, 0), kind: 'ROSTER', entries }, this.hostKey)];
    });
  }

  // Turn actions

  /** Seals the orders of one own seat. Save the secrets before you post the message. */
  createCommit(seat: SeatId, orders: Uint8Array): Promise<Report> {
    return this.act(() => {
      this.requireOpenWindow();
      if (orders.length > MAX_ORDERS_BYTES) throw new ProtoError('too-large');
      const key = this.ownKey(seat, this.window);
      if (this.proxyFor(seat) !== null) throw new ProtoError('proxy-counts');
      if (this.commitFor(seat) !== 'missing') throw new ProtoError('already-committed');
      const pending: PendingOrders = {
        seat,
        window: this.window,
        stateHash: this.position,
        salt: this.ports.random(SALT_BYTES),
        orders: orders.slice(),
      };
      this.pending.push(pending);
      const commit = commitHash({ gameId: this.gameId, ...pending });
      return [this.sign(seat, key, { kind: 'COMMIT', stateHash: this.position, commit })];
    });
  }

  /**
   * Proposes orders for an absent seat. `orders: null` proposes standing orders.
   * `alsoAbsent` names other seats that sent nothing and that also need a proxy.
   */
  createProxy(
    target: SeatId,
    orders: Uint8Array | null,
    alsoAbsent: readonly SeatId[] = [],
  ): Promise<Report> {
    return this.act(() => {
      this.requireOpenWindow();
      if (orders !== null && orders.length > MAX_ORDERS_BYTES) throw new ProtoError('too-large');
      this.seatSpec(target);
      this.requireWaitOver();
      const own = this.ownAuthority(target);
      const other = this.otherAuthority(target);
      const candidates =
        orders === null && (own !== null || this.setup.soleSideStanding) ? [own, other] : [own];
      const author = candidates.find((seat) => seat !== null && this.holdsSeat(seat));
      if (author === undefined || author === null) throw new ProtoError('not-your-seat');
      const revealsOut = this.anyReveal();
      if (revealsOut && orders !== null) throw new ProtoError('reveals-out');
      // A seat can reveal too early. That must not stop a proxy for a seat that sent nothing.
      const sent = this.commitFor(target) !== 'missing';
      const mode = orders !== null ? 'orders' : revealsOut && sent ? 'withheld' : 'standing';
      if (mode !== 'withheld') {
        const missing = this.seatIds().filter(
          (seat) =>
            seat !== target &&
            !alsoAbsent.includes(seat) &&
            this.commitFor(seat) === 'missing' &&
            this.proxyFor(seat) === null,
        );
        if (missing.length > 0)
          throw new ProtoError('seats-missing', `seats ${missing.join(', ')}`);
      }
      if (this.revealFor(target) !== null && !this.marksUnknownProxy(target)) {
        throw new ProtoError('seat-active');
      }
      return [
        this.sign(author, this.ownKey(author, this.window), {
          kind: 'PROXY',
          stateHash: this.position,
          target,
          mode,
          salt: orders === null ? new Uint8Array(SALT_BYTES) : this.ports.random(SALT_BYTES),
          orders: orders === null ? new Uint8Array(0) : orders.slice(),
        }),
      ];
    });
  }

  /** Agrees to a PROXY or a RESEAT with each own seat that has the authority. */
  createConsent(targetId: string): Promise<Report> {
    return this.act(() => {
      this.requireRoster();
      const target = this.pool.get(targetId);
      if (target === undefined) throw new ProtoError('unknown-message');
      let needed: SeatId[];
      if (isKind(target, 'PROXY')) {
        if (target.message.window !== this.window) throw new ProtoError('wrong-window');
        if (!equalBytes(target.message.stateHash, this.position)) {
          throw new ProtoError('state-mismatch');
        }
        this.requireOpenWindow();
        this.requireWaitOver();
        const consenter = this.consenterOf(target);
        const { mode, target: seat } = target.message;
        if (mode === 'withheld') {
          if (this.revealFor(seat) !== null && !this.marksUnknownProxy(seat)) {
            throw new ProtoError('seat-active');
          }
        } else if (
          mode === 'orders'
            ? this.anyReveal()
            : consenter !== null && this.releasedMask(consenter) !== null
        ) {
          throw new ProtoError('reveals-out');
        }
        needed = consenter === null ? [] : [consenter];
      } else if (isKind(target, 'RESEAT')) {
        const { target: seat, fromWindow } = target.message;
        const reopens = fromWindow === this.window && this.canReplaceNow(seat);
        if (this.hasCommitAt(seat, fromWindow) && !reopens) {
          throw new ProtoError('seat-active');
        }
        needed = this.reseatConsenters(target.message.target);
      } else {
        throw new ProtoError('unknown-message');
      }
      const seats = needed.filter((seat) => this.holdsSeat(seat));
      if (seats.length === 0) throw new ProtoError('not-your-seat');
      return seats.map((seat) =>
        this.sign(seat, this.ownKey(seat, this.window), {
          kind: 'CONSENT',
          stateHash: this.position,
          targetId: fromHex(targetId),
        }),
      );
    });
  }

  /** Proposes a new holder for a seat. The new holder posted the JOIN with id `joinId`. */
  createReseat(joinId: string): Promise<Report> {
    return this.act(() => {
      const roster = this.requireRoster();
      const join = this.pool.get(joinId);
      if (join === undefined || !isKind(join, 'JOIN')) throw new ProtoError('unknown-message');
      const target = join.message.sender;
      const used = [...roster.message.entries, ...this.reseats.map((r) => r.message.entry)];
      if (used.some((entry) => equalBytes(entry.publicKey, join.message.publicKey))) {
        throw new ProtoError('seat-taken');
      }
      const body: Body = {
        kind: 'RESEAT',
        stateHash: this.position,
        target,
        fromWindow:
          this.hasCommitAt(target, this.window) && !this.canReplaceNow(target)
            ? this.window + 1
            : this.window,
        entry: entryFromJoin(join),
      };
      if (this.hostKey !== null) return [this.sign(HOST, this.hostKey, body)];
      const author = this.reseatConsenters(target).find((seat) => this.holdsSeat(seat));
      if (author === undefined) throw new ProtoError('not-your-seat');
      return [this.sign(author, this.ownKey(author, this.window), body)];
    });
  }

  // Status

  status(): SessionStatus {
    const over = this.isOver;
    const seats = this.setup.seats.map((spec, seat): SeatStatus => {
      const status = this.seatStatus(seat, spec);
      return over ? { ...status, proposals: [], waitingFor: null } : status;
    });
    const revealing = this.roster !== null && !over && this.sealed();
    return {
      gameId: toHex(this.gameId),
      phase: this.roster === null ? 'lobby' : revealing ? 'reveal' : 'commit',
      window: this.window,
      openedAt: this.openedAt,
      proxyFrom: this.openedAt + this.setup.proxyWaitHours * HOUR,
      seats,
      waitingOn: seats.filter((seat) => seat.waitingFor !== null).map((seat) => seat.seat),
      changedWindows: [...this.changed].sort((a, b) => a - b),
      evidence: this.pool.evidenceCount + this.lateEvidence.size,
      unverified: this.unverified.size,
      over,
    };
  }

  private seatStatus(seat: SeatId, spec: GameSetup['seats'][number]): SeatStatus {
    const base = { seat, side: spec.side, commander: spec.commander };
    if (this.roster === null) {
      const join = this.joins(seat)[0];
      return {
        ...base,
        name: join?.message.name ?? null,
        own: this.seatKeys.some((key) => key.seat === seat),
        commit: 'missing',
        reveal: 'missing',
        source: null,
        proposals: [],
        waitingFor: join === undefined ? 'join' : 'roster',
      };
    }
    const proxy = this.proxyFor(seat);
    const commit = this.commitFor(seat);
    const reveal = this.revealFor(seat);
    const mismatch = this.pool
      .of('COMMIT', this.window)
      .some(
        (entry) =>
          entry.message.sender === seat &&
          this.signedByCurrentHolder(entry) &&
          !equalBytes(entry.message.stateHash, this.position),
      );
    const proposals = this.pool
      .of('PROXY', this.window)
      .filter((entry) => entry.message.target === seat && this.countsNow(entry))
      .filter((entry) => entry.id !== proxy?.id && this.isAuthor(entry))
      .map((entry) => ({ id: entry.id, consentFrom: this.consenterOf(entry) }));
    const commitState =
      commit === 'disputed'
        ? 'disputed'
        : commit !== 'missing'
          ? 'held'
          : mismatch
            ? 'state-mismatch'
            : 'missing';
    let waitingFor: WaitingFor | null = null;
    if (proxy === null) {
      const blocked = commitState !== 'held' || (reveal === null && this.sealed());
      if (this.expectedProxies().has(seat) || (proposals.length > 0 && blocked)) {
        waitingFor = 'consent';
      } else if (commitState === 'disputed') waitingFor = 'dispute';
      else if (commitState === 'state-mismatch') waitingFor = 'resync';
      else if (commitState === 'missing') waitingFor = 'commit';
      else if (reveal === null && this.sealed()) waitingFor = 'reveal';
    }
    return {
      ...base,
      name: this.holder(seat, this.window)?.name ?? null,
      own: this.holdsSeat(seat),
      commit: commitState,
      reveal: reveal === null ? 'missing' : 'held',
      source: proxy !== null ? sourceOf(proxy) : reveal !== null ? 'own' : null,
      proposals,
      waitingFor,
    };
  }

  // Intake

  private take(entry: SignedMessage): Verdict {
    const { message, id } = entry;
    if (!equalBytes(message.gameId, this.gameId)) return reject('wrong-game');
    if (message.rulesVersion !== this.ports.rulesVersion) return reject('wrong-rules-version');
    if (this.pool.get(id) !== undefined || this.lateEvidence.has(id))
      return { status: 'duplicate' };
    if (message.window > MAX_WINDOW) return reject('wrong-window');
    switch (message.kind) {
      case 'INVITE':
        // The game id binds the invite, so a valid second invite has the same message id.
        return reject('bad-signature');
      case 'JOIN':
        return this.takeJoin(entry as Entry<'JOIN'>);
      case 'ROSTER':
        return this.takeRoster(entry as Entry<'ROSTER'>);
      default: {
        const verdict = this.takeSeatMessage(entry);
        // The log keeps the message: a late agreement can open the last window again.
        const late = this.isOver && message.window >= this.window && message.kind !== 'RESEAT';
        return late && verdict.status !== 'rejected' ? reject('game-over') : verdict;
      }
    }
  }

  private takeJoin(entry: Entry<'JOIN'>): Verdict {
    const { sender: seat, publicKey, window } = entry.message;
    if (seat >= this.setup.seats.length) return reject('unknown-seat');
    if (window !== 0) return reject('wrong-window');
    const others = this.pool.of('JOIN');
    const rivals = others.filter((other) => other.message.sender === seat).length;
    // Any person with the invite can make a JOIN. A link that the player opens alone has more space.
    if (
      rivals >= (this.batchSize === 1 ? MAX_JOINS : MAX_JOINS_IN_BATCH) &&
      this.badLeft < Infinity
    ) {
      return reject('log-full');
    }
    if (!this.spendCheck(entry, publicKey)) return reject('bad-signature');
    if (others.some((other) => equalBytes(other.message.publicKey, publicKey))) {
      this.pool.add(entry, true);
      return reject('equivocation');
    }
    const taken = rivals > 0;
    this.pool.add(entry);
    if (this.roster === null) return taken ? hold('seat-taken') : ACCEPTED;
    const holder = this.roster.message.entries[seat];
    return holder && equalBytes(holder.publicKey, publicKey) ? ACCEPTED : hold('seat-taken');
  }

  private takeRoster(entry: Entry<'ROSTER'>): Verdict {
    const { message } = entry;
    if (message.sender !== HOST) return reject('not-allowed');
    if (message.window !== 0) return reject('wrong-window');
    if (!this.spendCheck(entry, this.invite.message.hostKey)) return reject('bad-signature');
    if (this.roster !== null) {
      // The exported log omits it. A restart would else select between the two by their ids.
      this.addLateEvidence(entry);
      return reject('equivocation');
    }
    const keys = new Set(message.entries.map((item) => toHex(item.publicKey)));
    if (
      message.entries.length !== this.setup.seats.length ||
      keys.size !== message.entries.length ||
      !message.entries.every((item, seat) => this.validJoin(message, seat, item))
    ) {
      return reject('bad-roster');
    }
    this.pool.add(entry);
    this.roster = entry;
    this.retryUnverified();
    return ACCEPTED;
  }

  private takeSeatMessage(entry: SignedMessage): Verdict {
    const { message } = entry;
    const byHost = message.sender === HOST;
    if (byHost && message.kind !== 'RESEAT') return reject('not-allowed');
    if (!byHost && message.sender >= this.setup.seats.length) return reject('unknown-seat');
    if (this.roster === null) return this.park(entry) ? HELD : reject('log-full');
    if (this.isFull(entry) || this.badLeft <= 0) return reject('log-full');
    if (!this.signedByCurrentHolder(entry)) {
      this.badLeft -= 1;
      this.park(entry);
      const former =
        !byHost &&
        this.holders(message.sender).some((holder) => this.verify(entry, holder.publicKey));
      if (!former) return reject('bad-signature');
      // The former holder can sign for a reseat that came first. See `refreshReseats`.
      if (message.kind === 'RESEAT' || message.kind === 'CONSENT') {
        const verdict = this.refreshReseats();
        if (this.pool.get(entry.id) !== undefined) return verdict ?? ACCEPTED;
      }
      return reject('seat-replaced');
    }
    this.unpark(entry.id);
    switch (message.kind) {
      case 'COMMIT':
        return this.takeCommit(entry as Entry<'COMMIT'>);
      case 'REVEAL':
        return this.takeReveal(entry as Entry<'REVEAL'>);
      case 'PROXY':
        return this.takeProxy(entry as Entry<'PROXY'>);
      case 'CONSENT':
        return this.takeConsent(entry as Entry<'CONSENT'>);
      default:
        return this.takeReseat(entry as Entry<'RESEAT'>);
    }
  }

  private takeCommit(entry: Entry<'COMMIT'>): Verdict {
    const { sender: seat, window, stateHash } = entry.message;
    const rival = this.slot('COMMIT', entry).length > 0;
    if (rival) {
      this.addEvidence(entry);
      return reject('equivocation');
    }
    this.pool.add(entry);
    // A reveal can arrive before its commit.
    for (const reveal of this.slot('REVEAL', entry)) {
      if (!this.matches(reveal, entry)) this.pool.add(reveal, true);
    }
    if (window < this.window) return this.lateVerdict(seat, window);
    if (window > this.window) return HELD;
    if (!this.atPosition(stateHash)) return hold('state-mismatch');
    return this.proxyFor(seat) === null ? ACCEPTED : reject('proxy-counts');
  }

  private takeReveal(entry: Entry<'REVEAL'>): Verdict {
    const { sender: seat, window, stateHash } = entry.message;
    const commits = this.slot('COMMIT', entry);
    const fits = (reveal: Entry<'REVEAL'>) =>
      commits.some((commit) => this.matches(reveal, commit));
    const others = this.slot('REVEAL', entry);
    if (commits.length > 0 && !fits(entry)) {
      // One false reveal is the full proof.
      if (others.every(fits)) this.addEvidence(entry);
      return reject('reveal-mismatch');
    }
    const rivals = commits.length > 0 ? others.filter(fits) : others;
    if (rivals.length > 0) {
      // The two copies can differ in their mask. A cleared bit can void a proxy, also later.
      const held = rivals.reduce((mask, other) => mask & other.message.proxiedMask, -1);
      const clearsBit = (held & ~entry.message.proxiedMask) !== 0;
      if (window < this.window && clearsBit) {
        this.pool.add(entry, true);
        return this.checkHistory(window) ? hold('history-changed') : reject('equivocation');
      }
      if (commits.length === 0 || clearsBit) this.pool.add(entry, true);
      return reject('equivocation');
    }
    this.pool.add(entry);
    if (window < this.window) return this.lateVerdict(seat, window);
    if (window > this.window) return HELD;
    if (!this.atPosition(stateHash)) return hold('state-mismatch');
    if (this.proxyFor(seat) !== null) return reject('proxy-counts');
    return commits.length > 0 ? ACCEPTED : HELD;
  }

  private takeProxy(entry: Entry<'PROXY'>): Verdict {
    const { window, target, sender, stateHash } = entry.message;
    if (target >= this.setup.seats.length) return reject('unknown-seat');
    if (!this.isAuthor(entry)) return reject('not-allowed');
    const rival = this.pool
      .of('PROXY', window)
      .some(
        ({ message }) =>
          message.sender === sender &&
          message.target === target &&
          message.mode === entry.message.mode &&
          equalBytes(message.stateHash, stateHash),
      );
    // A consent selects one proposal. It can select this one, so the evidence stays available.
    this.pool.add(entry, rival);
    if (window < this.window) return this.lateAuthorityVerdict(window);
    if (rival) return reject('equivocation');
    if (window > this.window) return HELD;
    if (!this.atPosition(stateHash)) return hold('state-mismatch');
    return this.proxyFor(target)?.id === entry.id ? ACCEPTED : HELD;
  }

  private takeConsent(entry: Entry<'CONSENT'>): Verdict {
    const { window, sender, targetId, stateHash } = entry.message;
    const target = this.pool.get(toHex(targetId));
    if (target !== undefined && isKind(target, 'RESEAT')) {
      if (!this.reseatConsenters(target.message.target).includes(sender)) {
        return reject('not-allowed');
      }
      this.pool.add(entry);
      return this.refreshReseats() ?? ACCEPTED;
    }
    if (target !== undefined) {
      if (!isKind(target, 'PROXY') || this.consenterOf(target) !== sender) {
        return reject('not-allowed');
      }
      if (target.message.window !== window) return reject('wrong-window');
    }
    const rival = this.pool.of('CONSENT', window).some((other) => {
      const chosen = this.pool.get(toHex(other.message.targetId));
      return (
        target !== undefined &&
        isKind(target, 'PROXY') &&
        chosen !== undefined &&
        isKind(chosen, 'PROXY') &&
        chosen.id !== target.id &&
        other.message.sender === sender &&
        chosen.message.window === window &&
        chosen.message.target === target.message.target &&
        equalBytes(chosen.message.stateHash, target.message.stateHash) &&
        equalBytes(other.message.stateHash, stateHash)
      );
    });
    this.pool.add(entry, rival);
    if (window < this.window) return this.lateAuthorityVerdict(window);
    if (rival) return reject('equivocation');
    if (window > this.window || target === undefined) return HELD;
    if (!this.atPosition(stateHash)) return hold('state-mismatch');
    if (this.voided(target, true)) return reject('consent-too-late');
    return this.proxyFor(target.message.target) !== null ? ACCEPTED : HELD;
  }

  private takeReseat(entry: Entry<'RESEAT'>): Verdict {
    const { message } = entry;
    if (message.target >= this.setup.seats.length) return reject('unknown-seat');
    const problem = this.reseatProblem(entry);
    if (problem !== null) return reject(problem);
    this.pool.add(entry);
    return this.refreshReseats() ?? (this.reseats.includes(entry) ? ACCEPTED : HELD);
  }

  private reseatProblem({ message }: Entry<'RESEAT'>): MessageCode | null {
    const { sender, target, window, fromWindow } = message;
    if (target >= this.setup.seats.length) return 'unknown-seat';
    if (sender !== HOST && !this.reseatConsenters(target).includes(sender)) return 'not-allowed';
    if (fromWindow < window || fromWindow > window + 1) return 'wrong-window';
    return this.validJoin(message, target, message.entry) ? null : 'bad-signature';
  }

  /** A valid COMMIT or REVEAL that arrives after its window closed. */
  private lateVerdict(seat: SeatId, window: number): Verdict {
    const counted = this.history[window]?.counted[seat];
    return reject(counted?.startsWith('own') === false ? 'proxy-counts' : 'wrong-window');
  }

  /** A PROXY or CONSENT for a closed window. It can change what counted there. */
  private lateAuthorityVerdict(window: number): Verdict {
    return this.checkHistory(window) ? hold('history-changed') : reject('wrong-window');
  }

  /**
   * The verdict on a held message after the game moved. It compares the message with the position of
   * its own window, so a real state mismatch keeps its code. Null keeps the first verdict.
   */
  private settledVerdict(entry: SignedMessage): Verdict | null {
    if (this.roster === null || this.pool.get(entry.id) === undefined) return null;
    if (isKind(entry, 'RESEAT')) {
      return this.reseats.some(({ id }) => id === entry.id) ? ACCEPTED : null;
    }
    const isTurn =
      isKind(entry, 'COMMIT') ||
      isKind(entry, 'REVEAL') ||
      isKind(entry, 'PROXY') ||
      isKind(entry, 'CONSENT');
    if (!isTurn) return null;
    const { window, sender, stateHash } = entry.message;
    if (this.isOver && window >= this.window) return reject('game-over');
    if (window > this.window) return HELD;
    const position = window === this.window ? this.position : this.history[window]?.position;
    if (position === undefined) return null;
    if (!equalBytes(stateHash, position)) return hold('state-mismatch');
    if (isKind(entry, 'PROXY')) {
      const { target } = entry.message;
      return this.proxyFor(target, window, position)?.id === entry.id ? ACCEPTED : HELD;
    }
    if (isKind(entry, 'CONSENT')) {
      const target = this.pool.get(toHex(entry.message.targetId));
      if (target === undefined || !isKind(target, 'PROXY')) return HELD;
      if (this.voided(target, true)) return reject('consent-too-late');
      const counts = this.proxyFor(target.message.target, window, position) !== null;
      return counts ? ACCEPTED : HELD;
    }
    if (this.proxyFor(sender, window, position) !== null) return reject('proxy-counts');
    if (isKind(entry, 'COMMIT')) return ACCEPTED;
    const commits = this.slot('COMMIT', entry);
    if (commits.length === 0) return HELD;
    const opens = commits.some((commit) => this.matches(entry, commit));
    return opens ? ACCEPTED : reject('reveal-mismatch');
  }

  /** Returns false when the waiting list has no space for this sender. */
  private park(entry: SignedMessage): boolean {
    const key = copyKey(entry);
    if (this.unverified.has(key)) return true;
    const waiting = [...this.unverified.values()];
    const { sender } = entry.message;
    const bytes = waiting.reduce((sum, item) => sum + item.bytes.length, entry.bytes.length);
    if (
      waiting.length >= MAX_UNVERIFIED ||
      bytes > MAX_UNVERIFIED_BYTES ||
      waiting.filter((item) => item.message.sender === sender).length >= MAX_UNVERIFIED_PER_SENDER
    ) {
      return false;
    }
    this.unverified.set(key, entry);
    return true;
  }

  /** The log holds a verified copy now. Other copies with this id are false. */
  private unpark(id: string): void {
    for (const [key, entry] of this.unverified) if (entry.id === id) this.unverified.delete(key);
  }

  private retryUnverified(): void {
    const badLeft = this.badLeft;
    this.badLeft = Infinity;
    for (const [key, entry] of [...this.unverified].sort((a, b) => compareEntries(a[1], b[1]))) {
      // `take` puts the message back when it still has no key.
      if (this.unverified.delete(key)) this.take(entry);
    }
    this.badLeft = badLeft;
  }

  private addLateEvidence(entry: SignedMessage): void {
    if (this.lateEvidence.size < MAX_LATE_EVIDENCE) this.lateEvidence.set(entry.id, entry);
  }

  /**
   * True when the log holds enough messages of this kind from this seat. This check comes before the
   * signature check, so a flood costs no time.
   */
  private isFull(entry: SignedMessage): boolean {
    const { message } = entry;
    const { kind, window, sender } = message;
    if (this.trusted.size > 0 || this.badLeft === Infinity) return false;
    if (isKind(entry, 'COMMIT') || isKind(entry, 'REVEAL')) {
      const { stateHash } = entry.message;
      const slot = this.slot(entry.message.kind, entry).length;
      if (isKind(entry, 'COMMIT') && slot >= MAX_COMMITS) return true;
      if (isKind(entry, 'REVEAL') && slot >= MAX_EARLY_REVEALS) {
        // A reveal that opens the commit always counts.
        if (!this.slot('COMMIT', entry).some((commit) => this.matches(entry, commit))) return true;
      }
      if (window === this.window && this.atPosition(stateHash)) return false;
      return this.pool.from(entry.message.kind, window, sender).length >= MAX_OTHER_STATES;
    }
    const isNamed = () =>
      [...this.pool.of('CONSENT'), ...this.parkedOf('CONSENT')].some(
        (consent) => toHex(consent.message.targetId) === entry.id,
      );
    if (isKind(entry, 'PROXY')) {
      const { target } = entry.message;
      const held = this.pool.from('PROXY', window, sender);
      return (
        held.filter((other) => other.message.target === target).length >= MAX_PROPOSALS &&
        !isNamed()
      );
    }
    if (isKind(entry, 'RESEAT')) {
      return this.pool.from('RESEAT', window, sender).length >= MAX_PROPOSALS && !isNamed();
    }
    if (isKind(entry, 'CONSENT')) {
      const held = this.pool.from(kind as 'CONSENT', window, sender);
      const isKnown = this.pool.get(toHex(entry.message.targetId)) !== undefined;
      const sameTarget = held.filter((other) =>
        equalBytes(other.message.targetId, entry.message.targetId),
      );
      return isKnown ? sameTarget.length >= MAX_PROPOSALS : held.length >= MAX_CONSENTS;
    }
    return false;
  }

  private parkedOf<K extends SignedKind>(kind: K): Entry<K>[] {
    return [...this.unverified.values()].filter((entry): entry is Entry<K> => isKind(entry, kind));
  }

  // Signatures

  /** Checks a signature with one key. It remembers the result. */
  private verify(entry: SignedMessage, publicKey: Uint8Array): boolean {
    const name = toHex(publicKey);
    let known = this.checks.get(entry);
    if (known === undefined) this.checks.set(entry, (known = new Map<string, boolean>()));
    let result = known.get(name);
    if (result === undefined) {
      result =
        this.prechecked.get(`${copyKey(entry)}:${name}`) ??
        verifyBytes(entry.unsigned, entry.signature, publicKey);
      known.set(name, result);
    }
    return result;
  }

  /** The same check, inside the limit of bad signatures of the batch. */
  private spendCheck(entry: SignedMessage, publicKey: Uint8Array): boolean {
    if (this.badLeft <= 0) return false;
    const good = this.verify(entry, publicKey);
    if (!good) this.badLeft -= 1;
    return good;
  }

  private validJoin(
    header: { gameId: Uint8Array; rulesVersion: number; window: number; sender: number },
    seat: SeatId,
    entry: RosterEntry,
  ): boolean {
    return this.verify(joinFromEntry(header, seat, entry), entry.publicKey);
  }

  /** 16 bytes that name one copy of a message: its content and its signature. */
  private digestOf(entry: SignedMessage): Uint8Array {
    let digest = this.digests.get(entry);
    if (digest === undefined) {
      digest = sha256(concat(fromHex(entry.id), entry.signature)).slice(0, DIGEST_BYTES);
      this.digests.set(entry, digest);
    }
    return digest;
  }

  /**
   * Gives the signatures of a batch to the injected verifier. The results only save time: `verify`
   * checks each signature that has no result here.
   */
  private async precheck(entries: readonly SignedMessage[]): Promise<void> {
    const { verifier } = this.ports;
    if (verifier === undefined) return;
    const rosters = entries.filter((entry) => isKind(entry, 'ROSTER'));
    const reseats = entries.filter((entry) => isKind(entry, 'RESEAT'));
    const keysOf = (seat: SeatId): Uint8Array[] =>
      [
        ...this.holders(seat),
        ...rosters.map((entry) => entry.message.entries[seat]),
        ...[...this.pool.of('RESEAT'), ...this.parkedOf('RESEAT'), ...reseats]
          .filter((entry) => entry.message.target === seat)
          .map((entry) => entry.message.entry),
      ]
        .flatMap((entry) => (entry === undefined ? [] : [entry.publicKey]))
        // A flood of false rosters and reseats must not multiply the work.
        .slice(0, 3);
    const wanted = new Map<string, SignatureCheck>();
    const want = (entry: SignedMessage, publicKey: Uint8Array): void => {
      const { unsigned, signature } = entry;
      wanted.set(`${copyKey(entry)}:${toHex(publicKey)}`, { unsigned, signature, publicKey });
    };
    const keys = new Map(this.seatIds().map((seat) => [seat, keysOf(seat)]));
    const wantAll = (entry: SignedMessage): void => {
      const { message } = entry;
      if (!equalBytes(message.gameId, this.gameId) || this.pool.get(entry.id) !== undefined) return;
      if (isKind(entry, 'JOIN')) want(entry, entry.message.publicKey);
      else if (message.sender === HOST) want(entry, this.invite.message.hostKey);
      else if (!this.isTrusted(entry)) {
        for (const key of keys.get(message.sender) ?? []) want(entry, key);
      }
      const joins: [SeatId, RosterEntry][] = isKind(entry, 'ROSTER')
        ? entry.message.entries.map((item, seat) => [seat, item])
        : isKind(entry, 'RESEAT')
          ? [[entry.message.target, entry.message.entry]]
          : [];
      for (const [seat, item] of joins) want(joinFromEntry(message, seat, item), item.publicKey);
    };
    entries.forEach(wantAll);
    if (rosters.length > 0 || reseats.length > 0) [...this.unverified.values()].forEach(wantAll);

    const names = [...wanted.keys()];
    let bad = 0;
    for (let at = 0; at < names.length && bad <= 3 * this.badLeft; at += VERIFY_CHUNK) {
      const chunk = names.slice(at, at + VERIFY_CHUNK);
      let results: readonly unknown[];
      try {
        results = await verifier(chunk.map((name) => wanted.get(name)!));
      } catch {
        // The worker stopped. This thread does the work.
        return;
      }
      chunk.forEach((name, i) => {
        const result = results[i];
        if (typeof result !== 'boolean') return;
        this.prechecked.set(name, result);
        if (!result) bad += 1;
      });
    }
  }

  // Keys and authority

  private seatIds(): SeatId[] {
    return this.setup.seats.map((_, seat) => seat);
  }

  private seatSpec(seat: SeatId): GameSetup['seats'][number] {
    const spec = this.setup.seats[seat];
    if (spec === undefined) throw new ProtoError('unknown-seat');
    return spec;
  }

  private commander(side: Side): SeatId {
    return this.setup.seats.findIndex((spec) => spec.side === side && spec.commander);
  }

  /** The commander-in-chief, or the first other seat of the side when the target is the commander. */
  private ownAuthority(target: SeatId): SeatId | null {
    const { side, commander } = this.seatSpec(target);
    if (!commander) return this.commander(side);
    const next = this.setup.seats.findIndex((spec, seat) => spec.side === side && seat !== target);
    return next < 0 ? null : next;
  }

  private otherAuthority(target: SeatId): SeatId {
    return this.commander(this.seatSpec(target).side === 'axis' ? 'allies' : 'axis');
  }

  private reseatConsenters(target: SeatId): SeatId[] {
    const own = this.ownAuthority(target);
    const other = this.otherAuthority(target);
    return own === null ? [other] : [own, other];
  }

  private isAuthor(entry: Entry<'PROXY'>): boolean {
    const { sender, target, mode } = entry.message;
    const own = this.ownAuthority(target);
    if (sender === own) return true;
    if (mode === 'orders' || sender !== this.otherAuthority(target)) return false;
    return own !== null || this.setup.soleSideStanding;
  }

  /** The seat whose consent the proxy needs. Null when the game options remove the need. */
  private consenterOf(entry: Entry<'PROXY'>): SeatId | null {
    const { sender, target } = entry.message;
    const own = this.ownAuthority(target);
    return sender === own ? this.otherAuthority(target) : own;
  }

  /** All holders of a seat: the roster entry, then the reseats that count. */
  private holders(seat: SeatId): RosterEntry[] {
    const first = this.roster?.message.entries[seat];
    const later = this.reseats
      .filter((entry) => entry.message.target === seat)
      .map((entry) => entry.message.entry);
    return first === undefined ? later : [first, ...later];
  }

  private holder(seat: SeatId, window: number): RosterEntry | undefined {
    const candidates = this.reseats
      .filter(({ message }) => message.target === seat && message.fromWindow <= window)
      .sort((a, b) => b.message.fromWindow - a.message.fromWindow || (a.id < b.id ? -1 : 1));
    return candidates[0]?.message.entry ?? this.roster?.message.entries[seat];
  }

  /** Checks the signature with the key that held the seat in the message window. */
  private signedByCurrentHolder(entry: SignedMessage): boolean {
    const { sender, window } = entry.message;
    const key =
      sender === HOST ? this.invite.message.hostKey : this.holder(sender, window)?.publicKey;
    if (key === undefined) return false;
    if (this.isTrusted(entry)) {
      this.checks.set(entry, new Map([[toHex(key), true]]));
      return true;
    }
    return this.verify(entry, key);
  }

  /**
   * True while a restore runs, for a message that this client checked before. A seat with a reseat
   * has more than one key, so its messages always get a full check.
   */
  private isTrusted(entry: SignedMessage): boolean {
    const { sender } = entry.message;
    return (
      this.trusted.size > 0 &&
      sender !== HOST &&
      this.trusted.has(toHex(this.digestOf(entry))) &&
      ![...this.pool.of('RESEAT'), ...this.parkedOf('RESEAT')].some(
        (reseat) => reseat.message.target === sender,
      )
    );
  }

  private ownKey(seat: SeatId, window: number): Uint8Array {
    const holder = this.holder(seat, window);
    const own = this.seatKeys.find(
      (key) => holder !== undefined && equalBytes(key.publicKey, holder.publicKey),
    );
    if (own === undefined) throw new ProtoError('not-your-seat', `seat ${seat}`);
    return own.privateKey;
  }

  private holdsSeat(seat: SeatId): boolean {
    const holder = this.holder(seat, this.window);
    return (
      holder !== undefined &&
      this.seatKeys.some((key) => equalBytes(key.publicKey, holder.publicKey))
    );
  }

  private signedHere(entry: SignedMessage): boolean {
    const { sender, kind } = entry.message;
    if (sender === HOST) return this.hostKey !== null;
    const key =
      kind === 'JOIN'
        ? (entry as Entry<'JOIN'>).message.publicKey
        : this.holder(sender, entry.message.window)?.publicKey;
    return key !== undefined && this.seatKeys.some((own) => equalBytes(own.publicKey, key));
  }

  /**
   * Finds the reseats that count. It starts from the roster each time and works in rounds, so the
   * order of arrival does not matter. A new holder can sign the consent for the next round. The
   * waiting list takes part, because a reseat can replace the key that signed for another reseat.
   */
  private refreshReseats(): Verdict | null {
    const before = this.reseats;
    const proposals = [...this.pool.of('RESEAT'), ...this.parkedOf('RESEAT')]
      .filter((entry) => this.reseatProblem(entry) === null)
      .sort(compareEntries);
    const consents = [...this.pool.of('CONSENT'), ...this.parkedOf('CONSENT')];
    const signed: SignedMessage[] = [];
    this.reseats = [];
    for (let found: Entry<'RESEAT'>[] = proposals; found.length > 0;) {
      found = proposals.filter((proposal) => {
        if (this.reseats.includes(proposal) || !this.signedByCurrentHolder(proposal)) return false;
        const agreed = this.reseatConsenters(proposal.message.target).map((seat) =>
          consents.find(
            (consent) =>
              consent.message.sender === seat &&
              toHex(consent.message.targetId) === proposal.id &&
              this.signedByCurrentHolder(consent),
          ),
        );
        if (agreed.includes(undefined)) return false;
        signed.push(proposal, ...agreed.filter((consent) => consent !== undefined));
        return true;
      });
      this.reseats = [...this.reseats, ...found];
    }
    const differs = (list: readonly SignedMessage[], other: readonly SignedMessage[]) =>
      list.filter((entry) => !other.some(({ id }) => id === entry.id));
    const changes = [...differs(this.reseats, before), ...differs(before, this.reseats)];
    if (changes.length === 0) return null;
    for (const entry of signed) {
      this.unpark(entry.id);
      this.pool.add(entry);
    }
    this.retryUnverified();
    let changed = false;
    const from = Math.min(
      ...changes.map(({ message }) => (message as { fromWindow: number }).fromWindow),
    );
    for (let window = from; window < this.window; window++) {
      changed = this.checkHistory(window) || changed;
    }
    return changed ? hold('history-changed') : null;
  }

  /**
   * A side with one seat has no proxy. When its player lost the device between commit and reveal,
   * the new key can start in the open window. Only the other commander agrees, and only that
   * commander has a loss from it: the new holder can read the released orders first.
   */
  private canReplaceNow(seat: SeatId): boolean {
    return this.ownAuthority(seat) === null && this.waitIsOver() && this.revealFor(seat) === null;
  }

  // What counts. Each method is a function of the log, not of the order of arrival.

  /** Messages of one kind from the same holder, for the same window and state. */
  private slot<K extends 'COMMIT' | 'REVEAL'>(
    kind: K,
    entry: Entry<'COMMIT' | 'REVEAL'>,
  ): Entry<K>[] {
    const { sender, window, stateHash } = entry.message;
    return this.pool.of(kind, window).filter((other: SignedMessage) => {
      const { message } = other;
      return (
        message.sender === sender &&
        'stateHash' in message &&
        equalBytes(message.stateHash, stateHash) &&
        this.signedByCurrentHolder(other)
      );
    });
  }

  /** Proof for an open window blocks the seat. Proof for a closed window changes nothing. */
  private addEvidence(entry: SignedMessage): void {
    if (entry.message.window < this.window) this.addLateEvidence(entry);
    else this.pool.add(entry, true);
  }

  private isSeatMessage(entry: SignedMessage): boolean {
    return RANK[entry.message.kind] >= RANK.RESEAT;
  }

  private atPosition(stateHash: Uint8Array): boolean {
    return equalBytes(stateHash, this.position);
  }

  private matches(reveal: Entry<'REVEAL'>, commit: Entry<'COMMIT'>): boolean {
    const { sender: seat, window, salt, orders } = reveal.message;
    const input = { gameId: this.gameId, window, seat, salt, orders };
    return equalBytes(commitHash(input), commit.message.commit);
  }

  private countsNow(entry: Entry<'COMMIT' | 'REVEAL' | 'PROXY' | 'CONSENT'>): boolean {
    return this.countsAt(entry, this.window, this.position);
  }

  private countsAt(
    entry: Entry<'COMMIT' | 'REVEAL' | 'PROXY' | 'CONSENT'>,
    window: number,
    position: Uint8Array,
  ): boolean {
    return (
      entry.message.window === window &&
      equalBytes(entry.message.stateHash, position) &&
      this.signedByCurrentHolder(entry)
    );
  }

  private commitFor(
    seat: SeatId,
    window = this.window,
    position = this.position,
  ): Entry<'COMMIT'> | 'missing' | 'disputed' {
    const commits = this.pool
      .of('COMMIT', window)
      .filter((entry) => entry.message.sender === seat && this.countsAt(entry, window, position));
    if (commits.length > 1) return 'disputed';
    return commits[0] ?? 'missing';
  }

  private revealFor(
    seat: SeatId,
    window = this.window,
    position = this.position,
  ): Entry<'REVEAL'> | null {
    const commit = this.commitFor(seat, window, position);
    if (typeof commit === 'string') return null;
    const reveals = this.pool
      .of('REVEAL', window)
      .filter(
        (entry) =>
          entry.message.sender === seat &&
          this.countsAt(entry, window, position) &&
          this.matches(entry, commit),
      );
    return lowestId(reveals) ?? null;
  }

  private anyReveal(): boolean {
    return this.pool.of('REVEAL', this.window).some((entry) => this.countsNow(entry));
  }

  /** The seat with the last word on a proxy: the consenter, or the author when no consent is due. */
  private arbiterOf(entry: Entry<'PROXY'>): SeatId {
    return this.consenterOf(entry) ?? entry.message.sender;
  }

  /**
   * The proxied mask that a seat released, or null before its reveal. A seat can sign two reveals of
   * one commit with different masks. Then only the bits of both count, in each order of arrival.
   */
  private releasedMask(
    seat: SeatId,
    window = this.window,
    position = this.position,
    withoutCommit = false,
  ): number | null {
    const at = (entry: Entry<'COMMIT' | 'REVEAL'>) => this.countsAt(entry, window, position);
    const commits = this.pool.from('COMMIT', window, seat).filter(at);
    const reveals = this.pool
      .from('REVEAL', window, seat)
      .filter(
        (entry) =>
          at(entry) &&
          ((withoutCommit && commits.length === 0) ||
            commits.some((commit) => this.matches(entry, commit))),
      );
    if (reveals.length === 0) return null;
    return reveals.reduce((mask, entry) => mask & entry.message.proxiedMask, -1);
  }

  /**
   * The arbiter released orders and did not count the proxy. The later agreement is void.
   * `withoutCommit` also reads a reveal that came before its commit. Use it for a report only.
   */
  private voided(entry: Entry<'PROXY'>, withoutCommit = false): boolean {
    if (entry.message.mode === 'withheld') return false;
    const { window, target, stateHash } = entry.message;
    const mask = this.releasedMask(this.arbiterOf(entry), window, stateHash, withoutCommit);
    return mask !== null && (mask & (1 << target)) === 0;
  }

  private proxyFor(
    seat: SeatId,
    window = this.window,
    position = this.position,
  ): Entry<'PROXY'> | null {
    const agreed = this.agreedProxies(seat, window, position);
    return lowestId(agreed.filter((entry) => !this.voided(entry))) ?? null;
  }

  /** The proxies with the necessary consent. The arbiter can still void them. */
  private agreedProxies(seat: SeatId, window: number, position: Uint8Array): Entry<'PROXY'>[] {
    return this.pool.of('PROXY', window).filter((entry) => {
      const { target, mode } = entry.message;
      if (target !== seat || !this.countsAt(entry, window, position)) return false;
      if (!this.isAuthor(entry)) return false;
      if (mode === 'withheld' && this.commitFor(seat, window, position) === 'missing') return false;
      const consenter = this.consenterOf(entry);
      return (
        consenter === null ||
        this.pool
          .of('CONSENT', window)
          .some(
            (consent) =>
              consent.message.sender === consenter &&
              toHex(consent.message.targetId) === entry.id &&
              this.countsAt(consent, window, position),
          )
      );
    });
  }

  /** Seats that this seat marked as proxied in its reveal, and for which it has authority. */
  private markedBy(sender: SeatId): SeatId[] {
    const mask = this.releasedMask(sender) ?? 0;
    return this.seatIds().filter(
      (seat) => (mask & (1 << seat)) !== 0 && this.reseatConsenters(seat).includes(sender),
    );
  }

  /**
   * The seat marked a proxy that this client does not hold. When the proxy does not exist, all
   * clients wait for it. The authorities can then agree on standing orders for the seat that made
   * the mark, and its marks do not count.
   */
  private marksUnknownProxy(sender: SeatId): boolean {
    const expected = this.expectedProxies();
    return this.markedBy(sender).some((seat) => expected.has(seat) && this.proxyFor(seat) === null);
  }

  /**
   * Seats that an authority marked as proxied in its reveal. The client waits for those proxies. It
   * does not wait for a proxy that it holds and that is void.
   */
  private expectedProxies(): Set<SeatId> {
    const senders = this.seatIds().filter((seat) => this.proxyFor(seat) === null);
    const marked = new Set(senders.flatMap((sender) => this.markedBy(sender)));
    for (const seat of marked) {
      const isVoid = this.agreedProxies(seat, this.window, this.position).some((entry) =>
        this.voided(entry),
      );
      if (isVoid) marked.delete(seat);
    }
    return marked;
  }

  /** Each seat has one commit or a proxy. Own orders can become public. */
  private sealed(): boolean {
    return this.seatIds().every(
      (seat) => this.proxyFor(seat) !== null || typeof this.commitFor(seat) !== 'string',
    );
  }

  private hasCommitAt(seat: SeatId, window: number): boolean {
    return this.pool
      .of('COMMIT', window)
      .some((entry) => entry.message.sender === seat && this.signedByCurrentHolder(entry));
  }

  private countedAt(window: number, position: Uint8Array): (SeedEntry & { tag: string })[] | null {
    const counted: (SeedEntry & { tag: string })[] = [];
    for (const seat of this.seatIds()) {
      const proxy = this.proxyFor(seat, window, position);
      const chosen = proxy ?? this.revealFor(seat, window, position);
      if (chosen === null) return null;
      const source = proxy === null ? 'own' : sourceOf(proxy);
      const { salt, orders } = chosen.message;
      // The commit fixes own orders and salt. Two reveals of one commit give the same result.
      const commit = this.commitFor(seat, window, position);
      const id = proxy === null && typeof commit !== 'string' ? commit.id : chosen.id;
      counted.push({ seat, source, salt, orders, tag: `${source}:${id}` });
    }
    return counted;
  }

  /** Returns true when the log gives a different result for a closed window. */
  private checkHistory(window: number): boolean {
    const entry = this.history[window];
    if (entry === undefined) return false;
    const now = this.countedAt(window, entry.position);
    const same = now !== null && now.every((item, seat) => item.tag === entry.counted[seat]);
    if (same) this.changed.delete(window);
    else this.changed.add(window);
    return !same;
  }

  // Progress

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private act(make: () => readonly SignedMessage[]): Promise<Report> {
    return this.exclusive(async () => {
      this.batchSize = 1;
      const made = make();
      const results = made.map((entry) => describe(entry, this.take(entry)));
      const moved = await this.advance();
      return {
        results,
        rewound: null,
        outgoing: [...made, ...moved.outgoing],
        resolved: moved.resolved,
      };
    });
  }

  /**
   * Opens the last closed window again when its result changed. A player who opens links one by one
   * can close a window before the agreed proxy arrives. An older window needs `rebuild`.
   */
  private rewind(): number | null {
    const window = this.window - 1;
    if (this.changed.size !== 1 || !this.changed.has(window) || this.previous === null) return null;
    this.changed.clear();
    this.history.pop();
    this.current = this.previous;
    this.previous = null;
    this.window = window;
    return window;
  }

  private async advance(): Promise<Pick<Report, 'outgoing' | 'resolved'>> {
    const outgoing: SignedMessage[] = [];
    const resolved: ResolvedWindow[] = [];
    if (this.roster === null) return { outgoing, resolved };
    if (this.current === null) {
      this.current = checkState(await this.ports.rules.initial(this.setup));
      this.openedAt = this.ports.now();
    }
    for (;;) {
      this.position = positionHash(
        this.gameId,
        this.window,
        fromHex(this.roster.id),
        this.current.hash,
      );
      if (this.isOver || this.window > MAX_WINDOW || !this.sealed()) break;
      outgoing.push(...this.releaseOwn());
      const expected = this.expectedProxies();
      if ([...expected].some((seat) => this.proxyFor(seat) === null)) break;
      const counted = this.countedAt(this.window, this.position);
      if (counted === null) break;
      const seed = windowSeed(this.gameId, this.window, counted);
      const next = checkState(
        await this.ports.rules.resolve({
          window: this.window,
          state: this.current.state,
          orders: new Map(counted.map(({ seat, source, orders }) => [seat, { source, orders }])),
          seed,
        }),
      );
      const entry: HistoryEntry = {
        window: this.window,
        position: this.position,
        seed,
        engineHash: next.hash,
        counted: counted.map((item) => item.tag),
      };
      this.history.push(entry);
      resolved.push({ ...entry, state: next.state });
      this.pending = this.pending.filter((item) => item.window !== this.window);
      this.previous = this.current;
      this.current = next;
      this.window += 1;
      this.openedAt = this.ports.now();
    }
    return { outgoing, resolved };
  }

  /** Makes the REVEAL of each own seat. Call it only when `sealed` is true. */
  private releaseOwn(): SignedMessage[] {
    let proxiedMask = 0;
    for (const seat of this.seatIds()) {
      const proxy = this.proxyFor(seat);
      if (proxy !== null && proxy.message.mode !== 'withheld') proxiedMask |= 1 << seat;
    }
    const made: SignedMessage[] = [];
    for (const item of this.pending) {
      if (item.window !== this.window || !this.atPosition(item.stateHash)) continue;
      if (!this.holdsSeat(item.seat) || this.proxyFor(item.seat) !== null) continue;
      if (this.revealFor(item.seat) !== null) continue;
      const { stateHash, salt, orders } = item;
      const body: Body = { kind: 'REVEAL', stateHash, proxiedMask, salt, orders };
      made.push(this.sign(item.seat, this.ownKey(item.seat, this.window), body));
    }
    for (const entry of made) this.take(entry);
    return made;
  }

  private header(sender: number, window: number) {
    return { gameId: this.gameId, rulesVersion: this.ports.rulesVersion, window, sender };
  }

  private sign(sender: number, key: Uint8Array, body: Body): SignedMessage {
    return signMessage({ ...this.header(sender, this.window), ...body }, key);
  }

  private requireRoster(): Entry<'ROSTER'> {
    if (this.roster === null) throw new ProtoError('no-roster');
    return this.roster;
  }

  /** The game started, and it is not over. */
  private requireOpenWindow(): void {
    this.requireRoster();
    if (this.isOver) throw new ProtoError('game-over');
  }

  private waitIsOver(): boolean {
    return this.ports.now() >= this.openedAt + this.setup.proxyWaitHours * HOUR;
  }

  private requireWaitOver(): void {
    if (!this.waitIsOver()) throw new ProtoError('too-early');
  }
}

function tryDecode(bytes: Uint8Array): SignedMessage | null {
  try {
    return decodeMessage(bytes);
  } catch {
    return null;
  }
}

function describe(entry: SignedMessage, verdict: Verdict): ReceiveResult {
  const { kind, sender, window } = entry.message;
  const base = { status: verdict.status, id: entry.id, kind, sender, window };
  return verdict.code === undefined
    ? base
    : { ...base, code: verdict.code, explanation: explain(verdict.code) };
}

function failure(error: unknown): ReceiveResult {
  if (!(error instanceof ProtoError)) throw error;
  const code = error.code as DecodeCode | MessageCode;
  return { status: 'rejected', code, explanation: explain(code) };
}

function sourceOf(proxy: Entry<'PROXY'>): OrderSource {
  return proxy.message.mode === 'orders' ? 'proxy' : 'standing';
}

function entryFromJoin(join: Entry<'JOIN'>): RosterEntry {
  const { name, publicKey } = join.message;
  return { name, publicKey, joinSignature: join.signature };
}

function copyKey(entry: SignedMessage): string {
  return `${entry.id}:${toHex(entry.signature)}`;
}

function storeKey(entry: SignedMessage): string {
  return `${entry.id}:${toHex(sha256(entry.signature)).slice(0, 32)}`;
}

function checkState(state: RulesState): RulesState {
  if (state.hash.length !== HASH_BYTES) throw new RangeError('the engine hash must have 32 bytes');
  return state;
}
