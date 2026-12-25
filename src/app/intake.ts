import {
  HOST,
  ProtoError,
  decodeBundle,
  decodeLink,
  decodeMessage,
  explain,
  isBundle,
  toHex,
} from '../proto/index';
import type { Message, MessageOf, ReceiveResult, SignedMessage } from '../proto/index';
import type { IntakeLine, IntakeResult } from '../ui/model';

/** Reads the messages that a player opens, and says in plain text what they are. */

export interface Intake {
  readonly gameId: string;
  readonly rulesVersion: number | null;
  readonly isBundle: boolean;
  readonly messages: readonly Uint8Array[];
  /** One entry for each message. Null when a message of a bundle does not decode. */
  readonly signed: readonly (SignedMessage | null)[];
  readonly invite: (SignedMessage & { readonly message: MessageOf<'INVITE'> }) | null;
}

/**
 * Reads a link from pasted text. A mail program can break a link into lines, so all white space
 * goes out first. When that fails, the text can have words after the link: the first word counts.
 */
export function readLink(text: string): Uint8Array {
  try {
    return decodeLink(text);
  } catch (error) {
    const word = /#m=\S+/.exec(text)?.[0];
    if (word === undefined) throw error;
    try {
      return decodeLink(word);
    } catch {
      throw error;
    }
  }
}

export function readIntake(bytes: Uint8Array): Intake {
  const bundle = isBundle(bytes);
  const messages = bundle ? decodeBundle(bytes).messages : [bytes];
  const signed = messages.map((message) => {
    if (!bundle) return decodeMessage(message);
    try {
      return decodeMessage(message);
    } catch {
      return null;
    }
  });
  const known = signed.filter((entry) => entry !== null);
  const gameId = bundle ? decodeBundle(bytes).gameId : known[0]!.message.gameId;
  const invite = known.find((entry) => entry.message.kind === 'INVITE') as Intake['invite'];
  return {
    gameId: toHex(gameId),
    rulesVersion: known[0]?.message.rulesVersion ?? null,
    isBundle: bundle,
    messages,
    signed,
    invite: invite ?? null,
  };
}

/** Players read seat and window numbers from 1. The protocol counts from 0. */
export function describeMessage(message: Message): string {
  const window = `window ${message.window + 1}`;
  const seat = message.sender === HOST ? 'the host' : `seat ${message.sender + 1}`;
  switch (message.kind) {
    case 'INVITE':
      return `Invite to "${message.setup.gameName}" for ${message.setup.seats.length} seats`;
    case 'JOIN':
      return `${message.name} asks for ${seat}`;
    case 'ROSTER':
      return 'Roster from the host. It starts the game';
    case 'COMMIT':
      return `Sealed orders from ${seat} for ${window}`;
    case 'REVEAL':
      return `Opened orders from ${seat} for ${window}`;
    case 'PROXY':
      return `Proxy from ${seat} for seat ${message.target + 1} in ${window}`;
    case 'CONSENT':
      return `Consent from ${seat} in ${window}`;
    case 'RESEAT':
      return `New player ${message.entry.name} for seat ${message.target + 1}, from ${seat}`;
  }
}

function lineFor(entry: SignedMessage | null, result: ReceiveResult): IntakeLine {
  return {
    text: entry === null ? 'A message that the app cannot read' : describeMessage(entry.message),
    status: result.status,
    explanation: result.explanation ?? null,
  };
}

const STATUS_TEXT = {
  accepted: 'The app filed the message.',
  held: 'The app holds the message. It waits for other messages.',
  duplicate: 'This device already holds the message. Nothing changed.',
  rejected: 'The message does not count.',
} as const;

export function filedResult(
  intake: Intake,
  results: readonly ReceiveResult[],
  gameName: string,
  isNew: boolean,
  resolved: readonly number[],
): IntakeResult {
  const lines = intake.signed.map((entry, at) => lineFor(entry, results[at]!));
  // The invite made the new game, so the session calls it a duplicate.
  if (isNew) {
    const at = intake.signed.findIndex((entry) => entry === intake.invite);
    lines[at] = { ...lines[at]!, status: 'accepted', explanation: null };
  }
  const count = (status: IntakeLine['status']) =>
    lines.filter((line) => line.status === status).length;
  const lobbyBundle = isNew && intake.signed.every((entry) => entry && !isTurn(entry));
  const single = lines.length === 1 ? lines[0]! : null;
  const title = lobbyBundle
    ? describeMessage(intake.invite!.message)
    : (single?.text ?? `Bundle with ${lines.length} messages`);
  const parts: string[] = [];
  if (lobbyBundle) parts.push('The game is now on this device. Select a seat in the lobby.');
  else if (single) parts.push(single.explanation ?? STATUS_TEXT[single.status]);
  else {
    parts.push(
      `${count('accepted')} new, ${count('duplicate')} already here, ${count('held')} waiting, ${count('rejected')} rejected.`,
    );
  }
  for (const window of resolved) parts.push(`Window ${window + 1} is complete.`);
  return {
    ok: lines.some((line) => line.status !== 'rejected'),
    title,
    detail: parts.join(' '),
    gameId: intake.gameId,
    gameName,
    lines: single ? [] : lines,
    otherBuild: null,
  };
}

function isTurn(entry: SignedMessage): boolean {
  return entry.message.kind !== 'INVITE' && entry.message.kind !== 'JOIN';
}

/** A message that the app cannot file. */
export function refusal(
  title: string,
  detail: string,
  extra: Partial<Pick<IntakeResult, 'gameId' | 'gameName' | 'otherBuild'>> = {},
): IntakeResult {
  return {
    ok: false,
    title,
    detail,
    gameId: null,
    gameName: null,
    lines: [],
    otherBuild: null,
    ...extra,
  };
}

/** The refusal for data that does not decode. Other errors go to the caller. */
export function refusalFor(error: unknown): IntakeResult {
  if (!(error instanceof ProtoError)) throw error;
  return refusal('The app cannot open this message', explain(error.code));
}
