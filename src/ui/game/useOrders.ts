import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Order, Unit } from '../../engine/index';
import type { GameModel, SeatId } from '../model';
import { idleUnits, orderKey, orderLines } from '../orders';
import type { Draft, OrderLine } from '../orders';
import type { ReviewedOrder } from '../planning';
import type { GameHandle } from '../services';

export interface CheckedLine extends OrderLine {
  readonly issue: string | null;
  /** The day of arrival of a move, or null. */
  readonly days: number | null;
}

/** The orders of one seat, with the answers of the engine. */
export interface OrderBook {
  readonly seat: SeatId | null;
  /** Units on the map that take orders from the seat. */
  readonly units: readonly Unit[];
  readonly draft: Draft;
  /** Standing orders of the units of the seat. */
  readonly standing: readonly Order[];
  readonly lines: readonly CheckedLine[];
  readonly idle: readonly Unit[];
  /** Why the player cannot change orders now, or null. */
  readonly locked: string | null;
  change(draft: Draft): void;
}

const NONE: Draft = [];

/** `seat` is the active seat, or an absent seat that the player writes orders for. */
export function useOrders(
  game: GameHandle,
  model: GameModel,
  seat: SeatId | null,
  writing: boolean,
): OrderBook {
  const view = model.view!;
  const sealed = seat === null ? undefined : model.sealed.get(seat);
  const draft = sealed ?? (seat === null ? undefined : model.drafts.get(seat)) ?? NONE;
  const [review, setReview] = useState<ReadonlyMap<string, ReviewedOrder>>(new Map());

  const book = useMemo(() => {
    const units = view.side.units.filter((unit) => unit.owner === seat && unit.hex >= 0);
    const ids = new Set(units.map((unit) => unit.id));
    const standing = view.side.standing.filter((order) => 'unit' in order && ids.has(order.unit));
    return {
      units,
      standing,
      lines: orderLines(draft, standing, ids),
      idle: idleUnits(units, draft, standing),
    };
  }, [view, seat, draft]);

  useEffect(() => {
    if (seat === null) return;
    let current = true;
    const changed = new Set(draft.map(orderKey));
    const orders = [...draft, ...book.standing.filter((order) => !changed.has(orderKey(order)))];
    game.planner.review(seat, orders).then(
      (answers) => {
        if (current) setReview(new Map(answers.map((item) => [orderKey(item.order), item])));
      },
      () => {
        // The list shows the orders without the answers. The engine checks them again later.
        if (current) setReview(new Map());
      },
    );
    return () => {
      current = false;
    };
  }, [game, seat, draft, book, model.position]);

  const state = seat === null ? undefined : model.status.seats[seat];
  const locked = view.over
    ? 'The scenario is over.'
    : seat === null
      ? 'You hold no seat.'
      : writing
        ? null
        : state?.commit !== 'missing'
          ? 'Your orders are sealed. You cannot change them.'
          : state.source !== null
            ? 'Proxy or standing orders count for this seat in this window.'
            : null;

  return {
    seat,
    draft,
    locked,
    units: book.units,
    standing: book.standing,
    idle: book.idle,
    lines: book.lines.map((line) => {
      const answer = review.get(line.key);
      // The answer belongs to the order that the list shows, or it is too old.
      const fits = answer !== undefined && line.state !== 'cancelled';
      return { ...line, issue: fits ? answer.issue : null, days: fits ? answer.days : null };
    }),
    change(next) {
      if (seat !== null && locked === null) game.setDraft(seat, next);
    },
  };
}
