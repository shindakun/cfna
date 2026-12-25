import type { Order, SeatId } from '../engine/index';
import { MAX_SEATS } from '../engine/types';
import type { GameNotes } from './state';

/**
 * Draft orders on this device. Local storage writes them before the call returns, so a reload
 * right after a tap keeps them. A draft belongs to one position: after the window closes, the
 * draft counts for nothing.
 */

const draftNote = (gameId: string, seat: SeatId) => `cfna.draft.${gameId}.${seat}`;

interface StoredDraft {
  readonly position: string;
  readonly orders: readonly Order[];
}

export function readDraft(
  notes: GameNotes,
  gameId: string,
  seat: SeatId,
  position: string,
): readonly Order[] {
  try {
    const stored = JSON.parse(
      notes.getItem(draftNote(gameId, seat)) ?? 'null',
    ) as StoredDraft | null;
    return stored?.position === position && stored.orders instanceof Array ? stored.orders : [];
  } catch {
    // Damaged text gives an empty draft.
    return [];
  }
}

export function writeDraft(
  notes: GameNotes,
  gameId: string,
  seat: SeatId,
  position: string,
  orders: readonly Order[],
): void {
  if (orders.length === 0) notes.removeItem(draftNote(gameId, seat));
  else
    notes.setItem(
      draftNote(gameId, seat),
      JSON.stringify({ position, orders } satisfies StoredDraft),
    );
}

export function clearDrafts(notes: GameNotes, gameId: string): void {
  for (let seat = 0; seat < MAX_SEATS; seat++) notes.removeItem(draftNote(gameId, seat));
}
