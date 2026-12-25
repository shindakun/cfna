import { ByteReader, ByteWriter, equalBytes } from './bytes';
import {
  GAME_ID_BYTES,
  HASH_BYTES,
  KEY_BYTES,
  SALT_BYTES,
  SIGNATURE_BYTES,
  gameIdOf,
  messageIdOf,
  signBytes,
} from './crypto';
import { ProtoError } from './errors';

/** Version of the binary message format. It is the first byte of each message. */
export const WIRE_VERSION = 1;

export const KIND = {
  INVITE: 1,
  JOIN: 2,
  ROSTER: 3,
  COMMIT: 4,
  REVEAL: 5,
  PROXY: 6,
  CONSENT: 7,
  RESEAT: 8,
  BUNDLE: 9,
} as const;
export type Kind = keyof typeof KIND;
export type SignedKind = Exclude<Kind, 'BUNDLE'>;

/** Seat number 0 to 9. */
export type SeatId = number;
export type Side = 'axis' | 'allies';

export const MIN_SEATS = 2;
export const MAX_SEATS = 10;
/** Sender number of the host key. The host key is not a seat key. */
export const HOST = 15;
/** Highest window number. A 140-turn campaign with 3 windows in each turn uses 420. */
export const MAX_WINDOW = 4095;
export const MAX_TEXT_BYTES = 64;
/** Limits on what one message can hold. A player can sign any bytes. */
export const MAX_ORDERS_BYTES = 1024 * 1024;
export const MAX_OPTIONS_BYTES = 4096;
export const MAX_WAIT_HOURS = 8760;
/** A campaign of 420 windows with 10 seats has 8,400 turn messages. */
export const MAX_BUNDLE_MESSAGES = 20_000;

export interface SeatSpec {
  readonly side: Side;
  readonly commander: boolean;
  /** Name of the command list in the scenario. The protocol does not read it. */
  readonly command: string;
}

export interface GameSetup {
  readonly gameName: string;
  readonly scenarioId: string;
  /** Hours before a client permits a proxy or a consent. */
  readonly proxyWaitHours: number;
  /** Permits standing orders for a side with one seat, on the word of the other commander. */
  readonly soleSideStanding: boolean;
  /** Options for the rules engine. The protocol does not read them. */
  readonly engineOptions: Uint8Array;
  /** The index is the seat id. */
  readonly seats: readonly SeatSpec[];
}

export interface RosterEntry {
  readonly name: string;
  readonly publicKey: Uint8Array;
  /** The signature of the JOIN of this player. It proves that the player took the seat. */
  readonly joinSignature: Uint8Array;
}

/** orders: written by the author. standing: before reveals. withheld: a sealed seat does not reveal. */
export const PROXY_MODE = { orders: 0, standing: 1, withheld: 2 } as const;
export type ProxyMode = keyof typeof PROXY_MODE;

export type Body =
  | {
      readonly kind: 'INVITE';
      readonly nonce: Uint8Array;
      readonly hostKey: Uint8Array;
      readonly setup: GameSetup;
    }
  | { readonly kind: 'JOIN'; readonly name: string; readonly publicKey: Uint8Array }
  | { readonly kind: 'ROSTER'; readonly entries: readonly RosterEntry[] }
  | { readonly kind: 'COMMIT'; readonly stateHash: Uint8Array; readonly commit: Uint8Array }
  | {
      readonly kind: 'REVEAL';
      readonly stateHash: Uint8Array;
      /** Bit s is set when proxy or standing orders counted for seat s at release. */
      readonly proxiedMask: number;
      readonly salt: Uint8Array;
      readonly orders: Uint8Array;
    }
  | {
      readonly kind: 'PROXY';
      readonly stateHash: Uint8Array;
      readonly target: SeatId;
      readonly mode: ProxyMode;
      /** Zero bytes when the mode is not `orders`. */
      readonly salt: Uint8Array;
      readonly orders: Uint8Array;
    }
  | {
      readonly kind: 'CONSENT';
      readonly stateHash: Uint8Array;
      /** Id of the PROXY or RESEAT. */
      readonly targetId: Uint8Array;
    }
  | {
      readonly kind: 'RESEAT';
      readonly stateHash: Uint8Array;
      readonly target: SeatId;
      readonly fromWindow: number;
      readonly entry: RosterEntry;
    };

export interface Header {
  readonly gameId: Uint8Array;
  readonly rulesVersion: number;
  readonly window: number;
  readonly sender: number;
}

export type Message = Header & Body;
export type MessageOf<K extends SignedKind> = Extract<Message, { kind: K }>;

export interface SignedMessage {
  readonly message: Message;
  /** Hex of the message id. */
  readonly id: string;
  readonly unsigned: Uint8Array;
  readonly signature: Uint8Array;
  /** The unsigned bytes, then the signature. */
  readonly bytes: Uint8Array;
}

const KIND_NAMES = new Map<number, Kind>(
  Object.entries(KIND).map(([name, value]) => [value, name as Kind]),
);
const MODE_NAMES = new Map<number, ProxyMode>(
  Object.entries(PROXY_MODE).map(([name, value]) => [value, name as ProxyMode]),
);

function writeEntry(writer: ByteWriter, entry: RosterEntry): void {
  writer
    .text(entry.name)
    .fixed(entry.publicKey, KEY_BYTES)
    .fixed(entry.joinSignature, SIGNATURE_BYTES);
}

function readName(reader: ByteReader): string {
  const name = reader.text(MAX_TEXT_BYTES);
  // A name with invisible characters only looks empty.
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(name)) throw new ProtoError('malformed', 'empty name');
  return name;
}

function readEntry(reader: ByteReader): RosterEntry {
  return {
    name: readName(reader),
    publicKey: reader.fixed(KEY_BYTES),
    joinSignature: reader.fixed(SIGNATURE_BYTES),
  };
}

function readSeat(reader: ByteReader): SeatId {
  const seat = reader.u8();
  if (seat >= MAX_SEATS) throw new ProtoError('unknown-seat');
  return seat;
}

/** Each side has 1 to 9 seats and one commander-in-chief. */
export function checkSeats(seats: readonly SeatSpec[]): void {
  if (seats.length < MIN_SEATS || seats.length > MAX_SEATS) {
    throw new ProtoError('malformed', 'seat count');
  }
  for (const side of ['axis', 'allies'] as const) {
    if (seats.filter((seat) => seat.side === side && seat.commander).length !== 1) {
      throw new ProtoError('malformed', 'one commander-in-chief on each side');
    }
  }
}

function writeInvite(writer: ByteWriter, body: Extract<Body, { kind: 'INVITE' }>): void {
  const { setup } = body;
  checkSeats(setup.seats);
  writer
    .fixed(body.nonce, 16)
    .fixed(body.hostKey, KEY_BYTES)
    .text(setup.gameName)
    .text(setup.scenarioId)
    .varint(setup.proxyWaitHours)
    .u8(setup.soleSideStanding ? 1 : 0)
    .blob(setup.engineOptions)
    .u8(setup.seats.length);
  for (const seat of setup.seats) {
    writer.u8((seat.side === 'allies' ? 1 : 0) | (seat.commander ? 2 : 0)).text(seat.command);
  }
}

function readInvite(reader: ByteReader): Extract<Body, { kind: 'INVITE' }> {
  const nonce = reader.fixed(16);
  const hostKey = reader.fixed(KEY_BYTES);
  const gameName = reader.text(MAX_TEXT_BYTES);
  const scenarioId = reader.text(MAX_TEXT_BYTES);
  const proxyWaitHours = reader.varint();
  if (proxyWaitHours > MAX_WAIT_HOURS) throw new ProtoError('malformed', 'waiting time');
  const flags = reader.u8();
  if (flags > 1) throw new ProtoError('malformed', 'invite flags');
  const engineOptions = reader.blob(MAX_OPTIONS_BYTES);
  const seatCount = reader.u8();
  if (seatCount > MAX_SEATS) throw new ProtoError('malformed', 'seat count');
  const seats = Array.from({ length: seatCount }, (): SeatSpec => {
    const bits = reader.u8();
    if (bits > 3) throw new ProtoError('malformed', 'seat flags');
    return {
      side: (bits & 1) === 1 ? 'allies' : 'axis',
      commander: (bits & 2) === 2,
      command: reader.text(MAX_TEXT_BYTES),
    };
  });
  checkSeats(seats);
  const soleSideStanding = flags === 1;
  return {
    kind: 'INVITE',
    nonce,
    hostKey,
    setup: { gameName, scenarioId, proxyWaitHours, soleSideStanding, engineOptions, seats },
  };
}

function encodeBody(body: Body): Uint8Array {
  const writer = new ByteWriter();
  switch (body.kind) {
    case 'INVITE':
      writeInvite(writer, body);
      break;
    case 'JOIN':
      writer.text(body.name).fixed(body.publicKey, KEY_BYTES);
      break;
    case 'ROSTER':
      writer.u8(body.entries.length);
      for (const entry of body.entries) writeEntry(writer, entry);
      break;
    case 'COMMIT':
      writer.fixed(body.commit, HASH_BYTES);
      break;
    case 'REVEAL':
      writer.varint(body.proxiedMask).fixed(body.salt, SALT_BYTES).blob(body.orders);
      break;
    case 'PROXY':
      writer.u8(body.target).u8(PROXY_MODE[body.mode]);
      if (body.mode === 'orders') writer.fixed(body.salt, SALT_BYTES).blob(body.orders);
      break;
    case 'CONSENT':
      writer.fixed(body.targetId, HASH_BYTES);
      break;
    case 'RESEAT':
      writer.u8(body.target).varint(body.fromWindow);
      writeEntry(writer, body.entry);
      break;
  }
  return writer.finish();
}

/** Returns the bytes that the signature covers. */
export function encodeUnsigned(message: Message): Uint8Array {
  const writer = new ByteWriter()
    .u8(WIRE_VERSION)
    .u8(KIND[message.kind])
    .fixed(message.gameId, GAME_ID_BYTES)
    .varint(message.rulesVersion)
    .varint(message.window)
    .u8(message.sender);
  if ('stateHash' in message) writer.fixed(message.stateHash, HASH_BYTES);
  return writer.raw(encodeBody(message)).finish();
}

export function assemble(
  message: Message,
  unsigned: Uint8Array,
  signature: Uint8Array,
): SignedMessage {
  const bytes = new ByteWriter().raw(unsigned).fixed(signature, SIGNATURE_BYTES).finish();
  const id = Array.from(messageIdOf(unsigned), (b) => b.toString(16).padStart(2, '0')).join('');
  return { message, id, unsigned, signature, bytes };
}

export function signMessage(message: Message, privateKey: Uint8Array): SignedMessage {
  const unsigned = encodeUnsigned(message);
  return assemble(message, unsigned, signBytes(unsigned, privateKey));
}

/** Makes an INVITE header field. The id depends on the body, so it comes first. */
export function inviteGameId(
  rulesVersion: number,
  body: Extract<Body, { kind: 'INVITE' }>,
): Uint8Array {
  return gameIdOf(rulesVersion, encodeBody(body));
}

function readBody(kind: SignedKind, reader: ByteReader): Body {
  if (kind === 'INVITE') return readInvite(reader);
  if (kind === 'JOIN') {
    return { kind, name: readName(reader), publicKey: reader.fixed(KEY_BYTES) };
  }
  if (kind === 'ROSTER') {
    const count = reader.u8();
    if (count > MAX_SEATS) throw new ProtoError('malformed', 'seat count');
    return { kind, entries: Array.from({ length: count }, () => readEntry(reader)) };
  }
  const stateHash = reader.fixed(HASH_BYTES);
  switch (kind) {
    case 'COMMIT':
      return { kind, stateHash, commit: reader.fixed(HASH_BYTES) };
    case 'REVEAL': {
      const proxiedMask = reader.varint();
      if (proxiedMask >= 1 << MAX_SEATS) throw new ProtoError('malformed', 'seat mask');
      return {
        kind,
        stateHash,
        proxiedMask,
        salt: reader.fixed(SALT_BYTES),
        orders: reader.blob(MAX_ORDERS_BYTES),
      };
    }
    case 'PROXY': {
      const target = readSeat(reader);
      const mode = MODE_NAMES.get(reader.u8());
      if (mode === undefined) throw new ProtoError('malformed', 'proxy mode');
      const written = mode === 'orders';
      const salt = written ? reader.fixed(SALT_BYTES) : new Uint8Array(SALT_BYTES);
      const orders = written ? reader.blob(MAX_ORDERS_BYTES) : new Uint8Array(0);
      return { kind, stateHash, target, mode, salt, orders };
    }
    case 'CONSENT':
      return { kind, stateHash, targetId: reader.fixed(HASH_BYTES) };
    case 'RESEAT': {
      const target = readSeat(reader);
      return { kind, stateHash, target, fromWindow: reader.varint(), entry: readEntry(reader) };
    }
  }
}

function readKind(reader: ByteReader): Kind {
  if (reader.u8() !== WIRE_VERSION) throw new ProtoError('wrong-wire-version');
  const kind = KIND_NAMES.get(reader.u8());
  if (kind === undefined) throw new ProtoError('malformed', 'message kind');
  return kind;
}

/** Decodes one signed message. It does not check the signature. */
export function decodeMessage(bytes: Uint8Array): SignedMessage {
  const reader = new ByteReader(bytes);
  const kind = readKind(reader);
  if (kind === 'BUNDLE') throw new ProtoError('malformed', 'bundle in place of a message');
  const gameId = reader.fixed(GAME_ID_BYTES);
  const rulesVersion = reader.varint();
  const window = reader.varint();
  const sender = reader.u8();
  const bodyStart = reader.offset;
  const body = readBody(kind, reader);
  const bodyEnd = reader.offset;
  const signature = reader.fixed(SIGNATURE_BYTES);
  reader.end();
  if (sender >= MAX_SEATS && sender !== HOST) throw new ProtoError('unknown-seat');
  if (
    kind === 'INVITE' &&
    !equalBytes(gameIdOf(rulesVersion, bytes.slice(bodyStart, bodyEnd)), gameId)
  ) {
    throw new ProtoError('bad-game-id');
  }
  const message: Message = { gameId, rulesVersion, window, sender, ...body };
  return assemble(message, bytes.slice(0, bodyEnd), signature);
}

export function isBundle(bytes: Uint8Array): boolean {
  return readKind(new ByteReader(bytes)) === 'BUNDLE';
}

/** Puts signed messages of one game in one bundle. The bundle has no signature of its own. */
export function encodeBundle(gameId: Uint8Array, messages: readonly Uint8Array[]): Uint8Array {
  const writer = new ByteWriter()
    .u8(WIRE_VERSION)
    .u8(KIND.BUNDLE)
    .fixed(gameId, GAME_ID_BYTES)
    .varint(messages.length);
  for (const bytes of messages) writer.blob(bytes);
  return writer.finish();
}

export interface Bundle {
  readonly gameId: Uint8Array;
  readonly messages: readonly Uint8Array[];
}

export function decodeBundle(bytes: Uint8Array): Bundle {
  const reader = new ByteReader(bytes);
  if (readKind(reader) !== 'BUNDLE') throw new ProtoError('malformed', 'not a bundle');
  const gameId = reader.fixed(GAME_ID_BYTES);
  const count = reader.varint();
  if (count > MAX_BUNDLE_MESSAGES) throw new ProtoError('too-large');
  if (count > reader.remaining) throw new ProtoError('truncated');
  const messages = Array.from({ length: count }, () => reader.blob());
  reader.end();
  // The bundle has no signature. A header with the id of a different game must not file an invite
  // under that id.
  for (const bytes of messages) {
    const isMessage = bytes[0] === WIRE_VERSION && bytes.length >= 2 + GAME_ID_BYTES;
    if (isMessage && !equalBytes(bytes.subarray(2, 2 + GAME_ID_BYTES), gameId)) {
      throw new ProtoError('wrong-game');
    }
  }
  return { gameId, messages };
}

/** Rebuilds the JOIN from a roster entry, so a client can check the signature of the player. */
export function joinFromEntry(header: Header, seat: SeatId, entry: RosterEntry): SignedMessage {
  const message: Message = {
    gameId: header.gameId,
    rulesVersion: header.rulesVersion,
    window: 0,
    sender: seat,
    kind: 'JOIN',
    name: entry.name,
    publicKey: entry.publicKey,
  };
  return assemble(message, encodeUnsigned(message), entry.joinSignature);
}
