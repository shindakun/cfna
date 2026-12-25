import { describe, expect, it } from 'vitest';
import type { GameModel } from './model';
import { nextAction } from './nextAction';
import { hashText, messageText, seatList } from './text';

type Seat = GameModel['status']['seats'][number];

const seat = (number: number, change: Partial<Seat> = {}): Seat => ({
  seat: number,
  side: number === 0 ? 'axis' : 'allies',
  commander: number < 2,
  name: `Player ${number}`,
  own: number === 0,
  commit: 'missing',
  reveal: 'missing',
  source: null,
  proposals: [],
  waitingFor: 'commit',
  ...change,
});

function model(seats: Seat[], change: Partial<GameModel> = {}): GameModel {
  return {
    outbox: [],
    proxies: [],
    reseats: [],
    ownSeats: seats.filter((item) => item.own).map((item) => item.seat),
    activeSeat: 0,
    hotSeat: false,
    view: { over: false },
    status: { phase: 'commit', window: 0, seats },
    ...change,
  } as unknown as GameModel;
}

describe('the next step', () => {
  it('asks for the orders of the own seat', () => {
    expect(nextAction(model([seat(0), seat(1)]))).toMatchObject({ kind: 'seal', seat: 0 });
  });

  it('posts a waiting message before it seals new orders', () => {
    const outbox = [{ message: { kind: 'REVEAL' } }] as unknown as GameModel['outbox'];
    expect(nextAction(model([seat(0), seat(1)], { outbox }))).toMatchObject({
      kind: 'post',
      label: 'Post opened orders',
    });
  });

  it('names the seats that block the window', () => {
    const own = seat(0, { commit: 'held', waitingFor: null });
    expect(nextAction(model([own, seat(1), seat(2)]))).toEqual({
      kind: 'wait',
      text: 'The game waits for sealed orders from seats 2 and 3.',
    });
    const mismatch = seat(1, { commit: 'state-mismatch', waitingFor: 'resync' });
    expect(nextAction(model([own, mismatch]))).toMatchObject({
      text: 'Seat 2 has a different position. Exchange full logs.',
    });
  });

  it('goes to the next seat of a hot-seat game', () => {
    const seats = [seat(0, { waitingFor: null }), seat(1, { own: true }), seat(2, { own: true })];
    expect(nextAction(model(seats, { hotSeat: true, activeSeat: 2 }))).toMatchObject({ seat: 2 });
    expect(nextAction(model(seats, { hotSeat: true }))).toMatchObject({
      seat: 1,
      label: 'Go to seat 2',
    });
  });

  it('asks the player to answer a request after the own orders', () => {
    const proxies = [
      { id: 'x', target: 1, mode: 'standing', author: 1, consentFrom: 0, agreed: false },
    ] as GameModel['proxies'];
    const sealed = seat(0, { commit: 'held', waitingFor: null });
    expect(nextAction(model([seat(0), seat(1)], { proxies })).kind).toBe('seal');
    expect(nextAction(model([sealed, seat(1)], { proxies })).kind).toBe('agree');
    const agreed = [{ ...proxies[0]!, agreed: true }];
    expect(nextAction(model([sealed, seat(1)], { proxies: agreed })).kind).toBe('wait');
  });

  it('asks for no orders after the scenario', () => {
    const view = { over: true } as GameModel['view'];
    expect(nextAction(model([seat(0), seat(1)], { view }))).toMatchObject({ kind: 'end' });
  });
});

describe('the texts', () => {
  it('count seats and windows from 1', () => {
    expect(seatList([0])).toBe('seat 1');
    expect(seatList([0, 1, 9])).toBe('seats 1, 2 and 10');
    expect(messageText({ id: '', kind: 'COMMIT', sender: 1, window: 0, own: false })).toBe(
      'Seat 2: sealed orders',
    );
  });

  it('shows a hash in groups', () => {
    expect(hashText('0123456789abcdef0123')).toBe('0123 4567 89ab cdef');
  });
});
