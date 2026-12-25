import { describe, expect, it, vi } from 'vitest';
import { Side, decodeMap, deserialize, findMap } from '../engine/index';
import type { GameSetup } from '../proto/index';
import { encodeMapFile, handleRequest, transferables } from './engineHandler';
import { EngineHost, FALLBACK_MESSAGE } from './engineHost';
import type { EnginePort } from './engineHost';
import type { EngineRequest, EngineResponse } from './engineProtocol';
import { allScenarios, protoSide } from './rulesPort';

const mapFile = encodeMapFile(findMap(allScenarios()[0]!.map));

function setup(): GameSetup {
  const scenario = allScenarios()[0]!;
  return {
    gameName: 'Worker test',
    scenarioId: scenario.id,
    proxyWaitHours: 48,
    soleSideStanding: false,
    engineOptions: new Uint8Array(0),
    seats: scenario.seatLists[0]!.map((seat) => ({
      side: protoSide(seat.side),
      commander: seat.commanderInChief,
      command: 'All',
    })),
  };
}

/** Copies each message as a real worker does. */
class FakeWorker implements EnginePort {
  onmessage: EnginePort['onmessage'] = null;
  onerror: EnginePort['onerror'] = null;
  onmessageerror: EnginePort['onmessageerror'] = null;
  readonly terminate = vi.fn();
  broken = false;

  postMessage(message: EngineRequest, transfer: Transferable[]): void {
    const request = structuredClone(message, { transfer: transfer as ArrayBuffer[] });
    if (this.broken) {
      queueMicrotask(() => this.onerror?.({} as ErrorEvent));
      return;
    }
    void handleRequest(request).then((response) => {
      const data = structuredClone(response, { transfer: transferables(response) });
      this.onmessage?.({ data } as MessageEvent<EngineResponse>);
    });
  }
}

function hostWith(worker: FakeWorker) {
  const onFallback = vi.fn();
  const host = new EngineHost({
    createWorker: () => worker,
    loadFallback: () => Promise.resolve(handleRequest),
    onFallback,
  });
  return { host, onFallback };
}

describe('the engine worker', () => {
  it('starts a game, resolves a window and gives a side view', async () => {
    const { host, onFallback } = hostWith(new FakeWorker());
    const onResolved = vi.fn();
    const rules = host.rules(onResolved);
    const first = await rules.initial(setup());
    const next = await rules.resolve({
      window: 0,
      state: first.state,
      orders: new Map([
        [0, { source: 'own', orders: new Uint8Array(0) }],
        [1, { source: 'standing', orders: new Uint8Array(0) }],
      ]),
      seed: new Uint8Array(32),
    });
    // The host did not detach the state that the session holds.
    expect(first.state.length).toBeGreaterThan(0);
    expect(deserialize(next.state).calendar.dayIndex).toBe(7);
    const [window, result] = onResolved.mock.calls[0]! as [number, { events: { type: string }[] }];
    expect(window).toBe(0);
    expect(result.events[0]!.type).toBe('window-started');

    const view = await host.view(next.state, Side.Allies);
    expect(view).toMatchObject({ week: 2, weeks: 4, windowDays: 7, over: false, cols: 20 });
    expect(view.date).toEqual({ year: 1940, month: 9, day: 16 });
    expect(view.side.units.every((unit) => unit.side === Side.Allies)).toBe(true);
    expect(onFallback).not.toHaveBeenCalled();
  });

  it('registers a map and keeps the bytes of the caller', async () => {
    const { host } = hostWith(new FakeWorker());
    const id = await host.registerMap(mapFile);
    expect(id).toEqual(decodeMap(mapFile).id);
    expect(mapFile.length).toBeGreaterThan(0);
  });

  it('writes the map file of a state with the hash that the state names', async () => {
    const { host } = hostWith(new FakeWorker());
    const { state } = await host.rules(() => undefined).initial(setup());
    const map = decodeMap(await host.mapFile(state));
    expect(map.id).toEqual(deserialize(state).map.id);
  });

  it('describes the scenarios', async () => {
    const [scenario] = await hostWith(new FakeWorker()).host.scenarios();
    expect(scenario!.seatLists.map((list) => list.length)).toEqual([2, 3, 10]);
    expect(scenario!.seatLists[1]![2]).toEqual({
      side: 'allies',
      commander: false,
      commands: ['Allied South Command', 'Allied Air Command'],
    });
  });

  it('returns an engine error as a rejected promise', async () => {
    const { host } = hostWith(new FakeWorker());
    await expect(host.mapFile(Uint8Array.of(1, 2, 3))).rejects.toThrow();
  });

  it('runs the engine in the page when the worker fails, and says so', async () => {
    const worker = new FakeWorker();
    worker.broken = true;
    const { host, onFallback } = hostWith(worker);
    const [id, scenarios] = await Promise.all([host.registerMap(mapFile), host.scenarios()]);
    expect(id).toEqual(decodeMap(mapFile).id);
    expect(scenarios).toHaveLength(1);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(onFallback).toHaveBeenCalledExactlyOnceWith(FALLBACK_MESSAGE);
  });

  it('reports the error when the fallback does not load', async () => {
    const host = new EngineHost({
      createWorker: () => {
        throw new Error('no workers');
      },
      loadFallback: () => Promise.reject(new Error('offline')),
      onFallback: () => undefined,
    });
    await expect(host.scenarios()).rejects.toThrow(/did not load/);
  });
});
