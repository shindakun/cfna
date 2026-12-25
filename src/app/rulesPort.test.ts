import { describe, expect, it } from 'vitest';
import {
  OrderType,
  Posture,
  type Order,
  deserialize,
  encodeOrders,
  hashState,
} from '../engine/index';
import { Session, toHex } from '../proto/index';
import type { ClientPorts, GameSetup } from '../proto/index';
import {
  TestClock,
  client,
  commitAll,
  post,
  shuffle,
  sync,
  testRandom,
  type TestGame,
} from '../proto/testkit';
import { decodeEngineOptions, encodeEngineOptions } from './engineOptions';
import {
  RULES_VERSION,
  TEST_SCENARIO,
  allScenarios,
  engineRules,
  initialState,
  protoSide,
} from './rulesPort';

function setupFor(seatCount: number, battleWeek = false): GameSetup {
  const scenario = allScenarios().find((item) => item.id === TEST_SCENARIO)!;
  const seats = scenario.seatLists.find((list) => list.length === seatCount)!;
  return {
    gameName: 'Adapter test',
    scenarioId: scenario.id,
    proxyWaitHours: 48,
    soleSideStanding: false,
    engineOptions: encodeEngineOptions({ battleWeek }),
    seats: seats.map((seat, id) => ({
      side: protoSide(seat.side),
      commander: seat.commanderInChief,
      command: `Seat ${id}`,
    })),
  };
}

/** Each client gets the thread in a new random order, with each message two times. */
async function start(seatCount: number, battleWeek = false) {
  const clock = new TestClock();
  const ports = (label: string): ClientPorts => ({
    rules: engineRules,
    rulesVersion: RULES_VERSION,
    now: clock.now,
    random: testRandom(`engine/${seatCount}/${label}`),
  });
  const host = Session.create(setupFor(seatCount, battleWeek), ports('host'));
  const invite = host.inviteMessage().bytes;
  const game: TestGame = { clients: [host], clock, ports, thread: [invite] };
  for (let seat = 1; seat < seatCount; seat++) {
    game.clients.push(await Session.open(invite, ports(`client-${seat}`)));
  }
  game.clients.forEach((item, seat) => {
    game.thread.push(item.createJoin(seat, `Player ${seat}`).bytes);
  });
  const random = testRandom(`order/${seatCount}`);
  const mail = () => sync(game, game.clients, (all) => shuffle([...all, ...all], random));
  await host.receiveMany(game.thread);
  post(game, await host.createRoster());
  await mail();
  return { game, mail };
}

function hashes(game: TestGame): Set<string> {
  return new Set(game.clients.map((item) => toHex(item.stateHash)));
}

function stateOf(game: TestGame, seat: number) {
  return deserialize(client(game, seat).rulesState!.state);
}

describe('the engine behind the mail protocol', () => {
  it.each([2, 3, 10])(
    'gives %i clients one state after 3 windows',
    async (seatCount) => {
      const { game, mail } = await start(seatCount);
      const seats = game.clients.map((_, seat) => seat);
      const { units } = stateOf(game, 0);
      const axisUnit = [...units.values()].find((unit) => unit.owner === 0)!;
      const allied = [...units.values()].find((unit) => unit.owner === seatCount - 1);
      const orders = new Map<number, Order[]>([
        [0, [{ type: OrderType.Move, unit: axisUnit.id, path: [0, 0, 5] }]],
      ]);
      // In the 10-seat game the last seat is the air command. It has no unit.
      const postureUnit = allied ?? [...units.values()].find((unit) => unit.owner === 5)!;
      orders.set(postureUnit.owner, [
        { type: OrderType.Posture, unit: postureUnit.id, posture: Posture.Screen },
      ]);

      for (let window = 0; window < 3; window++) {
        await commitAll(game, seats, (seat) =>
          window === 0 && orders.has(seat)
            ? encodeOrders({ orders: orders.get(seat)! })
            : new Uint8Array(0),
        );
        await mail();
        expect(game.clients.map((item) => item.currentWindow)).toEqual(seats.map(() => window + 1));
        expect(hashes(game).size).toBe(1);
      }

      const end = stateOf(game, seatCount - 1);
      expect(end.calendar.dayIndex).toBe(21);
      // The unit completed its move in the first window, so no standing order is left.
      expect(end.standing).toEqual([]);
      expect(end.units.get(axisUnit.id)!.hex).not.toBe(axisUnit.hex);
      expect(end.units.get(postureUnit.id)!.posture).toBe(Posture.Screen);
      // The hash of the protocol state is the hash of the engine state.
      expect(client(game, 0).rulesState!.hash).toEqual(hashState(end));
      // Ten clients check each signature. That takes 2 s alone, and more beside the other tests.
    },
    30_000,
  );

  it('counts undecodable bytes as no orders on each client', async () => {
    const { game, mail } = await start(3);
    await commitAll(game, [0, 1, 2], (seat) =>
      seat === 1 ? Uint8Array.of(9, 255, 255, 7) : new Uint8Array(0),
    );
    await mail();
    expect(game.clients.map((item) => item.currentWindow)).toEqual([1, 1, 1]);
    expect(hashes(game).size).toBe(1);
    expect(stateOf(game, 2).standing).toEqual([]);
  });

  it('ends the game after the last window of the scenario', async () => {
    const { game, mail } = await start(2);
    for (let window = 0; window < 4; window++) {
      await commitAll(game, [0, 1]);
      await mail();
    }
    expect(game.clients.map((item) => item.currentWindow)).toEqual([4, 4]);
    expect(client(game, 0).status()).toMatchObject({ over: true, waitingOn: [] });
    await expect(client(game, 0).createCommit(0, new Uint8Array(0))).rejects.toThrow();
    expect(stateOf(game, 0).calendar).toMatchObject({ dayIndex: 28, windowIndex: 4 });
    expect(hashes(game).size).toBe(1);
  });

  it('gives a battle week windows of 2, 2 and 3 days', async () => {
    const { game, mail } = await start(2, true);
    const days: number[] = [];
    for (let window = 0; window < 3; window++) {
      await commitAll(game, [0, 1]);
      await mail();
      days.push(stateOf(game, 1).calendar.dayIndex);
    }
    expect(days).toEqual([2, 4, 7]);
  });
});

describe('the setup', () => {
  it('refuses seats that do not agree with the scenario', () => {
    const setup = setupFor(3);
    const seats = setup.seats.map((seat, id) =>
      id === 0 ? seat : { ...seat, commander: id === 2 },
    );
    expect(() => initialState({ ...setup, seats })).toThrow(/does not agree/);
    expect(() => initialState({ ...setup, scenarioId: 'other' })).toThrow(/does not have/);
  });

  it('reads the engine options', () => {
    expect(decodeEngineOptions(new Uint8Array(0))).toEqual({ battleWeek: false });
    expect(decodeEngineOptions(encodeEngineOptions({ battleWeek: true }))).toEqual({
      battleWeek: true,
    });
    expect(() => decodeEngineOptions(Uint8Array.of(2, 0))).toThrow();
  });
});
