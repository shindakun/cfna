import type { SeatId, Side } from './model';

/** Who can act for an absent seat. docs/rules/12-mail.md section 9 is the authority. */

export interface SeatRole {
  readonly side: Side;
  readonly commander: boolean;
}

export interface Authority {
  /** The commander-in-chief of the side, or the next seat for the seat of the commander. */
  readonly own: SeatId | null;
  /** The commander-in-chief of the other side. */
  readonly other: SeatId;
}

export function authorityFor(seats: readonly SeatRole[], target: SeatId): Authority {
  const { side, commander } = seats[target]!;
  const chief = (of: (spec: SeatRole) => boolean): number =>
    seats.findIndex((spec) => spec.commander && of(spec));
  const next = seats.findIndex((spec, seat) => spec.side === side && seat !== target);
  return {
    own: commander ? (next < 0 ? null : next) : chief((spec) => spec.side === side),
    other: chief((spec) => spec.side !== side),
  };
}

/** The seats that must agree to a new player. A side with one seat needs only the other side. */
export function reseatConsenters(seats: readonly SeatRole[], target: SeatId): SeatId[] {
  const { own, other } = authorityFor(seats, target);
  return own === null ? [other] : [own, other];
}

/** What the seats of one device can propose for an absent seat. */
export interface ProxyRights {
  /** The seat that can post standing orders, or null. */
  readonly standing: SeatId | null;
  /** The seat that can write orders for the absent seat, or null. */
  readonly orders: SeatId | null;
  /** The seat that must agree. Null when nobody must agree. */
  readonly consentFrom: SeatId | null;
}

export function proxyRights(
  seats: readonly SeatRole[],
  ownSeats: readonly SeatId[],
  target: SeatId,
  soleSideStanding: boolean,
): ProxyRights {
  const { own, other } = authorityFor(seats, target);
  if (own !== null && ownSeats.includes(own)) {
    return { standing: own, orders: own, consentFrom: other };
  }
  const canStand = ownSeats.includes(other) && (own !== null || soleSideStanding);
  return { standing: canStand ? other : null, orders: null, consentFrom: own };
}
