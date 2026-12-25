/** Codes for data that does not decode. */
export const DECODE_CODES = [
  'no-payload',
  'bad-base64',
  'bad-inflate',
  'too-large',
  'wrong-magic',
  'wrong-wire-version',
  'truncated',
  'malformed',
] as const;

/** Codes for a message that decodes but does not count, or does not count yet. */
export const MESSAGE_CODES = [
  'wrong-game',
  'wrong-rules-version',
  'wrong-window',
  'bad-game-id',
  'bad-signature',
  'bad-roster',
  'unknown-seat',
  'seat-taken',
  'seat-replaced',
  'not-allowed',
  'equivocation',
  'reveal-mismatch',
  'state-mismatch',
  'proxy-counts',
  'consent-too-late',
  'history-changed',
  'game-over',
  'log-full',
] as const;

/** Codes for an action that this client refuses to do. */
export const ACTION_CODES = [
  'no-roster',
  'roster-exists',
  'seat-open',
  'not-your-seat',
  'already-committed',
  'too-early',
  'seats-missing',
  'reveals-out',
  'seat-active',
  'unknown-message',
] as const;

export type DecodeCode = (typeof DECODE_CODES)[number];
export type MessageCode = (typeof MESSAGE_CODES)[number];
export type ActionCode = (typeof ACTION_CODES)[number];
export type ProtoCode = DecodeCode | MessageCode | ActionCode;

const EXPLANATIONS: Record<ProtoCode, string> = {
  'no-payload': 'This link holds no game message. Copy the full link and try again.',
  'bad-base64': 'The link is damaged. A mail or chat program changed it. Ask for the file.',
  'bad-inflate':
    'The message data is damaged. Ask the sender to post it again, or ask for the file.',
  'too-large': 'The message is larger than the limit. The app did not open it.',
  'wrong-magic': 'This file is not a CFNA message file.',
  'wrong-wire-version':
    'A different version of the app made this message. Open the matching build.',
  truncated: 'The end of the message is missing. Copy the full link, or ask for the file.',
  malformed: 'The message does not follow the CFNA format.',
  'wrong-game': 'This message belongs to a different game.',
  'wrong-rules-version':
    'This message uses a different rules version. Open the build for that version.',
  'wrong-window': 'This message is for a turn window that is closed or out of range.',
  'bad-game-id': 'The invite does not match its game id. Someone changed it.',
  'bad-signature':
    'The signature does not match the key of this seat. If a new player took the seat, open the reseat messages. The app then checks this message again.',
  'bad-roster': 'The roster does not match the invite, or a player did not sign for a seat.',
  'unknown-seat': 'This seat is not in the game.',
  'seat-taken': 'Another player asked for this seat first. The host decides who holds it.',
  'seat-replaced': 'A new player holds this seat. The message comes from the former holder.',
  'not-allowed': 'The sender does not have the authority for this action.',
  equivocation:
    'This seat sent two different messages for the same step. The app keeps both as evidence.',
  'reveal-mismatch': 'The revealed orders do not match the sealed orders of this seat.',
  'state-mismatch':
    'The sender has a different game state. Exchange full log files to find the cause.',
  'proxy-counts':
    'Proxy or standing orders count for this seat in this window. The late message does not count.',
  'consent-too-late':
    'The consent came after its sender released orders. The consent does not count.',
  'history-changed':
    'This message changes the result of a closed window. Rebuild the game from the message log.',
  'game-over': 'The game is over. The message does not count.',
  'log-full':
    'The app holds too many messages of this kind from this sender. It did not keep this one. Open it again later.',
  'no-roster': 'The game has not started. The host must post the roster first.',
  'roster-exists': 'The game already has a roster.',
  'seat-open': 'A seat has no player.',
  'not-your-seat': 'This device does not hold the key for the necessary seat.',
  'already-committed': 'This seat already sent its orders for this window.',
  'too-early': 'The agreed waiting time is not over.',
  'seats-missing':
    'Other seats have not sent sealed orders. Wait for them, or name them as absent.',
  'reveals-out':
    'Orders are already public in this window. Only standing orders are permitted now.',
  'seat-active': 'The current holder of this seat already sent the message for this window.',
  'unknown-message': 'The app does not hold the message that this action names.',
};

/** Returns the plain explanation that the player reads. */
export function explain(code: ProtoCode): string {
  return EXPLANATIONS[code];
}

/** An error with a stable code. `message` starts with the plain explanation. */
export class ProtoError extends Error {
  readonly code: ProtoCode;

  constructor(code: ProtoCode, detail?: string) {
    super(detail === undefined ? explain(code) : `${explain(code)} (${detail})`);
    this.name = 'ProtoError';
    this.code = code;
  }
}
