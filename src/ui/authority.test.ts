import { describe, expect, it } from 'vitest';
import { authorityFor, proxyRights, reseatConsenters } from './authority';
import type { SeatRole } from './authority';

const seat = (side: SeatRole['side'], commander = false): SeatRole => ({ side, commander });
/** Axis: seat 0. Allies: seats 1 and 2. */
const THREE = [seat('axis', true), seat('allies', true), seat('allies')];
const FIVE = [seat('axis', true), seat('axis'), seat('axis'), ...THREE.slice(1)];

describe('the authority for an absent seat', () => {
  it('is the commander-in-chief of each side', () => {
    expect(authorityFor(FIVE, 2)).toEqual({ own: 0, other: 3 });
    expect(authorityFor(FIVE, 4)).toEqual({ own: 3, other: 0 });
  });

  it('goes to the next seat when the commander is absent', () => {
    expect(authorityFor(FIVE, 0)).toEqual({ own: 1, other: 3 });
    expect(authorityFor(THREE, 0)).toEqual({ own: null, other: 1 });
  });

  it('needs both sides for a new player, or one side when the other has one seat', () => {
    expect(reseatConsenters(FIVE, 2)).toEqual([0, 3]);
    expect(reseatConsenters(THREE, 0)).toEqual([1]);
  });
});

describe('the proxy rights of a device', () => {
  it('lets the own commander write orders or keep the standing orders', () => {
    expect(proxyRights(THREE, [1], 2, false)).toEqual({ standing: 1, orders: 1, consentFrom: 0 });
  });

  it('lets the other commander propose standing orders only', () => {
    expect(proxyRights(THREE, [0], 2, false)).toEqual({
      standing: 0,
      orders: null,
      consentFrom: 1,
    });
  });

  it('waits for a side with one seat, unless the invite permits more', () => {
    expect(proxyRights(THREE, [1], 0, false).standing).toBeNull();
    expect(proxyRights(THREE, [1], 0, true)).toEqual({
      standing: 1,
      orders: null,
      consentFrom: null,
    });
  });

  it('gives nothing to a seat with no authority', () => {
    expect(proxyRights(THREE, [2], 0, true)).toMatchObject({ standing: null, orders: null });
  });
});
