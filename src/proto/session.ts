import { equalBytes, fromHex, toHex } from './bytes';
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
import type { HistoryEntry, PendingOrders, Secrets, Snapshot } from './records';
import type { RulesPort, RulesState } from './rules';

export interface ClientPorts {
  readonly rules: RulesPort;
  /** Rules version of this build. The session refuses all others. */
  readonly rulesVersion: number;
  /** Local time in milliseconds. */
  readonly now?: () => number;
  readonly random?: RandomBytes;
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
  readonly unverified: number;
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
const MAX_UNVERIFIED = 256;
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
  private readonly ports: Required<ClientPorts>;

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
  /** While a restore runs: closed windows below this number come from the local store. */
  private trustBefore = 0;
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
    return session;
  }

  /** Opens a game from an INVITE, or from a bundle that holds one. */
  static async open(bytes: Uint8Array, ports: ClientPorts): Promise<Session> {
    const messages = isBundle(bytes) ? decodeBundle(bytes).messages : [bytes];
    return Session.restore({ messages }, ports);
  }

  /**
   * Builds a session from a message log, with the private data and a snapshot when they exist.
   * A snapshot must come from the local store or from the save file of the player. With a snapshot,
   * the session does not check the signatures of closed windows again.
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
      session.current = { state: snapshot.state, hash: snapshot.engineHash };
      session.history = [...snapshot.history];
      session.trustBefore = snapshot.window;
    }
    await session.receiveMany(saved.messages);
    session.trustBefore = 0;
    return session;
  }

  /** Replays the full log from window 0. The result is the same on each client with the same log. */
  async rebuild(): Promise<Session> {
    const messages = [...this.exportLog(), ...[...this.unverified.values()].map((m) => m.bytes)];
    return Session.restore({ messages, secrets: this.secrets() }, this.ports);
  }

  // Export

  inviteMessage(): SignedMessage {
    return this.invite;
  }

  /** All messages in a stable order: the log and the evidence. */
  exportLog(): Uint8Array[] {
    return this.pool
      .all()
      .sort(compareEntries)
      .map((entry) => entry.bytes);
  }

  /** One bundle with all messages, or with the messages from one window onward. */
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
      for (const { index, entry } of entries) results[index] = describe(entry, this.take(entry));
      for (const window of [...this.changed]) this.checkHistory(window);
      const rewound = this.rewind();
      return { results, rewound, ...(await this.advance()) };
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
    decodeMessage(entry.bytes);
    this.seatKeys.push({ seat, ...keys });
    this.take(entry);
    return entry;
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
      this.requireRoster();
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
      this.requireRoster();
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
      if (!revealsOut) {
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
      if (this.revealFor(target) !== null) throw new ProtoError('seat-active');
      return [
        this.sign(author, this.ownKey(author, this.window), {
          kind: 'PROXY',
          stateHash: this.position,
          target,
          mode: orders !== null ? 'orders' : revealsOut ? 'withheld' : 'standing',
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
        this.requireWaitOver();
        if (target.message.mode === 'withheld') {
          if (this.revealFor(target.message.target) !== null) throw new ProtoError('seat-active');
        } else if (this.anyReveal()) {
          throw new ProtoError('reveals-out');
        }
        const consenter = this.consenterOf(target);
        needed = consenter === null ? [] : [consenter];
      } else if (isKind(target, 'RESEAT')) {
        if (this.hasCommitAt(target.message.target, target.message.fromWindow)) {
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
        fromWindow: this.hasCommitAt(target, this.window) ? this.window + 1 : this.window,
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
    const seats = this.setup.seats.map((spec, seat) => this.seatStatus(seat, spec));
    const revealing = this.roster !== null && this.sealed();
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
      default:
        return this.takeSeatMessage(entry);
    }
  }

  private takeJoin(entry: Entry<'JOIN'>): Verdict {
    const { sender: seat, publicKey, window } = entry.message;
    if (seat >= this.setup.seats.length) return reject('unknown-seat');
    if (window !== 0) return reject('wrong-window');
    if (!verifyBytes(entry.unsigned, entry.signature, publicKey)) return reject('bad-signature');
    const others = this.pool.of('JOIN');
    if (others.some((other) => equalBytes(other.message.publicKey, publicKey))) {
      this.pool.add(entry, true);
      return reject('equivocation');
    }
    const taken = others.some((other) => other.message.sender === seat);
    this.pool.add(entry);
    if (this.roster === null) return taken ? hold('seat-taken') : ACCEPTED;
    const holder = this.roster.message.entries[seat];
    return holder && equalBytes(holder.publicKey, publicKey) ? ACCEPTED : hold('seat-taken');
  }

  private takeRoster(entry: Entry<'ROSTER'>): Verdict {
    const { message } = entry;
    if (message.sender !== HOST) return reject('not-allowed');
    if (message.window !== 0) return reject('wrong-window');
    if (!verifyBytes(entry.unsigned, entry.signature, this.invite.message.hostKey)) {
      return reject('bad-signature');
    }
    if (this.roster !== null) {
      this.pool.add(entry, true);
      return reject('equivocation');
    }
    const keys = new Set(message.entries.map((item) => toHex(item.publicKey)));
    if (
      message.entries.length !== this.setup.seats.length ||
      keys.size !== message.entries.length ||
      !message.entries.every((item, seat) => validJoin(message, seat, item))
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
    if (this.roster === null) {
      this.park(entry);
      return HELD;
    }
    if (!this.signedByCurrentHolder(entry)) {
      this.park(entry);
      const former =
        !byHost &&
        this.holders(message.sender).some((holder) =>
          verifyBytes(entry.unsigned, entry.signature, holder.publicKey),
        );
      return reject(former ? 'seat-replaced' : 'bad-signature');
    }
    this.unverified.delete(copyKey(entry));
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
    if (commits.length > 0 && !commits.some((commit) => this.matches(entry, commit))) {
      this.addEvidence(entry);
      return reject('reveal-mismatch');
    }
    const rivals = this.slot('REVEAL', entry);
    if (rivals.some((other) => commits.length === 0 || this.matches(other, commits[0]!))) {
      this.addEvidence(entry);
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
    if (this.proxyFor(target.message.target) !== null) return ACCEPTED;
    return this.voided(target) ? reject('consent-too-late') : HELD;
  }

  private takeReseat(entry: Entry<'RESEAT'>): Verdict {
    const { message } = entry;
    if (message.target >= this.setup.seats.length) return reject('unknown-seat');
    if (
      message.sender !== HOST &&
      !this.reseatConsenters(message.target).includes(message.sender)
    ) {
      return reject('not-allowed');
    }
    if (message.fromWindow < message.window || message.fromWindow > message.window + 1) {
      return reject('wrong-window');
    }
    if (!validJoin(message, message.target, message.entry)) return reject('bad-signature');
    this.pool.add(entry);
    return this.refreshReseats() ?? (this.reseats.includes(entry) ? ACCEPTED : HELD);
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

  private park(entry: SignedMessage): void {
    if (this.unverified.size < MAX_UNVERIFIED) this.unverified.set(copyKey(entry), entry);
  }

  private retryUnverified(): void {
    const waiting = [...this.unverified.values()].sort(compareEntries);
    this.unverified.clear();
    for (const entry of waiting) this.take(entry);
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

  /** The key that verified each message. The key is the object, because the id omits the signature. */
  private readonly verified = new WeakMap<SignedMessage, string>();

  /** Checks the signature with the key that held the seat in the message window. */
  private signedByCurrentHolder(entry: SignedMessage): boolean {
    const { sender, window } = entry.message;
    const key =
      sender === HOST ? this.invite.message.hostKey : this.holder(sender, window)?.publicKey;
    if (key === undefined) return false;
    const keyHex = toHex(key);
    const known = this.verified.get(entry);
    if (known !== undefined) return known === keyHex;
    if (!this.isTrusted(entry) && !verifyBytes(entry.unsigned, entry.signature, key)) return false;
    this.verified.set(entry, keyHex);
    return true;
  }

  /** A seat with a reseat has more than one key, so its messages always get a full check. */
  private isTrusted({ message }: SignedMessage): boolean {
    return (
      message.window < this.trustBefore &&
      message.sender !== HOST &&
      !this.pool.of('RESEAT').some((reseat) => reseat.message.target === message.sender)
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

  /** Finds the reseats that count. A new holder can sign the consent for another reseat. */
  private refreshReseats(): Verdict | null {
    const before = this.reseats.length;
    const proposals = this.pool.of('RESEAT').sort(compareEntries);
    const consents = this.pool.of('CONSENT');
    for (let grown = true; grown;) {
      grown = false;
      for (const proposal of proposals) {
        if (this.reseats.includes(proposal)) continue;
        const complete = this.reseatConsenters(proposal.message.target).every((seat) =>
          consents.some(
            (consent) =>
              consent.message.sender === seat &&
              toHex(consent.message.targetId) === proposal.id &&
              this.signedByCurrentHolder(consent),
          ),
        );
        if (complete) {
          this.reseats.push(proposal);
          grown = true;
        }
      }
    }
    if (this.reseats.length === before) return null;
    this.retryUnverified();
    let changed = false;
    for (const reseat of this.reseats.slice(before)) {
      for (let window = reseat.message.fromWindow; window < this.window; window++) {
        changed = this.checkHistory(window) || changed;
      }
    }
    return changed ? hold('history-changed') : null;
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
    if (entry.message.window < this.window) this.lateEvidence.set(entry.id, entry);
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

  /** The arbiter released orders and did not count the proxy. The later agreement is void. */
  private voided(entry: Entry<'PROXY'>): boolean {
    if (entry.message.mode === 'withheld') return false;
    const { window, target, stateHash } = entry.message;
    const arbiter = this.arbiterOf(entry);
    return this.pool
      .of('REVEAL', window)
      .some(
        (reveal) =>
          reveal.message.sender === arbiter &&
          this.countsAt(reveal, window, stateHash) &&
          (reveal.message.proxiedMask & (1 << target)) === 0,
      );
  }

  private proxyFor(
    seat: SeatId,
    window = this.window,
    position = this.position,
  ): Entry<'PROXY'> | null {
    const candidates = this.pool.of('PROXY', window).filter((entry) => {
      const { target, mode } = entry.message;
      if (target !== seat || !this.countsAt(entry, window, position)) return false;
      if (!this.isAuthor(entry)) return false;
      if (mode === 'withheld' && this.commitFor(seat, window, position) === 'missing') return false;
      const consenter = this.consenterOf(entry);
      const agreed =
        consenter === null ||
        this.pool
          .of('CONSENT', window)
          .some(
            (consent) =>
              consent.message.sender === consenter &&
              toHex(consent.message.targetId) === entry.id &&
              this.countsAt(consent, window, position),
          );
      return agreed && !this.voided(entry);
    });
    return lowestId(candidates) ?? null;
  }

  /** Seats that an authority marked as proxied in its reveal. The client waits for those proxies. */
  private expectedProxies(): Set<SeatId> {
    const expected = new Set<SeatId>();
    for (const reveal of this.pool.of('REVEAL', this.window)) {
      if (!this.countsNow(reveal)) continue;
      const { sender, proxiedMask } = reveal.message;
      for (const seat of this.seatIds()) {
        const marked = (proxiedMask & (1 << seat)) !== 0;
        if (marked && this.reseatConsenters(seat).includes(sender)) expected.add(seat);
      }
    }
    return expected;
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
      counted.push({ seat, source, salt, orders, tag: `${source}:${chosen.id}` });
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
      if (this.window > MAX_WINDOW || !this.sealed()) break;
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

  private requireWaitOver(): void {
    if (this.ports.now() < this.openedAt + this.setup.proxyWaitHours * HOUR) {
      throw new ProtoError('too-early');
    }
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

function validJoin(
  header: { gameId: Uint8Array; rulesVersion: number; window: number; sender: number },
  seat: SeatId,
  entry: RosterEntry,
): boolean {
  const join = joinFromEntry(header, seat, entry);
  return verifyBytes(join.unsigned, join.signature, entry.publicKey);
}

function copyKey(entry: SignedMessage): string {
  return `${entry.id}:${toHex(entry.signature)}`;
}

function checkState(state: RulesState): RulesState {
  if (state.hash.length !== HASH_BYTES) throw new RangeError('the engine hash must have 32 bytes');
  return state;
}
