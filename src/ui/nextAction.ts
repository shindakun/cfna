import type { GameModel, SeatId, SessionStatus } from './model';
import { count, seatList } from './text';

/** What the player does next in a running game. */
export type NextAction =
  /** Own messages wait for the thread. */
  | { readonly kind: 'post'; readonly label: string; readonly text: string }
  /** An own seat has no sealed orders. */
  | { readonly kind: 'seal'; readonly seat: SeatId; readonly label: string; readonly text: string }
  /** Hot-seat: a different seat of this device is due. */
  | { readonly kind: 'turn'; readonly seat: SeatId; readonly label: string; readonly text: string }
  /** A player asks an own seat to agree. */
  | { readonly kind: 'agree'; readonly label: string; readonly text: string }
  | { readonly kind: 'end'; readonly label: string; readonly text: string }
  | { readonly kind: 'wait'; readonly text: string };

const POST_LABELS: Partial<Record<string, string>> = {
  COMMIT: 'Post sealed orders',
  REVEAL: 'Post opened orders',
  ROSTER: 'Post the roster',
  JOIN: 'Post your seat request',
};

export function nextAction(model: GameModel): NextAction {
  const { outbox, status, view, hotSeat, ownSeats, activeSeat } = model;
  if (outbox.length > 0) {
    const kinds = new Set(outbox.map((entry) => entry.message.kind));
    const [kind] = kinds;
    const label = (kinds.size === 1 && kind && POST_LABELS[kind]) || 'Post your messages';
    return {
      kind: 'post',
      label,
      text: `${count(outbox.length, 'message')} of yours ${outbox.length === 1 ? 'is' : 'are'} not in the thread.`,
    };
  }
  if (status.phase === 'lobby') return { kind: 'wait', text: lobbyWait(model) };
  if (view?.over) {
    return {
      kind: 'end',
      label: 'Show the result',
      text: 'The scenario is over. No more orders are due.',
    };
  }
  if (ownSeats.length === 0) {
    return { kind: 'wait', text: `You hold no seat. ${waitText(status)}` };
  }
  const due = status.seats
    .filter((seat) => seat.own && seat.waitingFor === 'commit')
    .map((seat) => seat.seat);
  const seat = activeSeat !== null && due.includes(activeSeat) ? activeSeat : due[0];
  if (seat !== undefined && seat !== activeSeat) {
    return {
      kind: 'turn',
      seat,
      label: `Go to seat ${seat + 1}`,
      text: `${count(due.length, 'seat')} on this device ${due.length === 1 ? 'has' : 'have'} no sealed orders.`,
    };
  }
  if (seat !== undefined) {
    return {
      kind: 'seal',
      seat,
      label: hotSeat ? `Seal orders of seat ${seat + 1}` : 'Seal orders',
      text: 'Give orders to your units. Then seal them. Nobody can read sealed orders.',
    };
  }
  // A player who does not agree does nothing, so this step must not hide the seal step.
  if (asksOwnSeat(model)) {
    return {
      kind: 'agree',
      label: 'Answer a request',
      text: 'A player asks for your agreement.',
    };
  }
  return { kind: 'wait', text: waitText(status) };
}

/** True when a proxy or a new player waits for the consent of an own seat. */
function asksOwnSeat({ proxies, reseats, ownSeats }: GameModel): boolean {
  return (
    proxies.some(
      (item) => !item.agreed && item.consentFrom !== null && ownSeats.includes(item.consentFrom),
    ) || reseats.some((item) => item.missing.some((seat) => ownSeats.includes(seat)))
  );
}

function lobbyWait(model: GameModel): string {
  const open = model.status.seats.filter((seat) => seat.waitingFor === 'join');
  if (open.length > 0)
    return `The game waits for players for ${seatList(open.map((s) => s.seat))}.`;
  return model.isHost
    ? 'All seats have a player. Start the game.'
    : 'The host must post the roster.';
}

/** Names the seats that block the window, in plain words. */
export function waitText(status: SessionStatus): string {
  const parts: string[] = [];
  const waits = (kind: string): SeatId[] =>
    status.seats.filter((seat) => seat.waitingFor === kind).map((seat) => seat.seat);
  const commits = waits('commit');
  const reveals = waits('reveal');
  const other = status.seats.filter(
    (seat) => seat.waitingFor && !['commit', 'reveal'].includes(seat.waitingFor),
  );
  if (commits.length > 0) parts.push(`The game waits for sealed orders from ${seatList(commits)}.`);
  if (reveals.length > 0) parts.push(`The game waits for opened orders from ${seatList(reveals)}.`);
  for (const seat of other) parts.push(`Seat ${seat.seat + 1} ${PROBLEMS[seat.waitingFor!]}.`);
  return parts.join(' ') || 'The game waits for no one.';
}

export const PROBLEMS: Record<string, string> = {
  consent: 'has a proxy that needs consent',
  dispute: 'sent two different sealed orders. The commanders must agree on a proxy',
  resync: 'has a different position. Exchange full logs',
  join: 'has no player',
  roster: 'waits for the roster',
};
