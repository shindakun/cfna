import { RULES_VERSION } from '../engine/version';
import { IndexedDbStore, MemoryStore, StoreVersionError } from '../store/index';
import type { GameStore } from '../store/store';
import type { Services } from '../ui/services';
import { EngineHost } from './engineHost';
import { Games } from './games';
import type { GameEngine } from './games';
import { MapData } from './mapData';
import { makeSharing } from './sharing';
import { Notices, SettingsStore, safeStorage } from './state';

/** Connects the engine, the protocol, the store and the browser to the UI. */

export interface App {
  readonly services: Services;
  readonly notices: Notices;
}

type Lock = <T>(name: string, work: () => Promise<T>) => Promise<T>;

/** Web Locks work across tabs. Without them, a queue in this tab keeps the order. */
function makeLock(): Lock {
  const { locks } = navigator as Partial<Navigator>;
  if (locks) return (name, work) => locks.request(`cfna.game.${name}`, work);
  const tails = new Map<string, Promise<unknown>>();
  return (name, work) => {
    const next = (tails.get(name) ?? Promise.resolve()).then(work, work);
    tails.set(
      name,
      next.catch(() => undefined),
    );
    return next;
  };
}

async function openStore(notices: Notices): Promise<GameStore> {
  try {
    return await IndexedDbStore.open();
  } catch (error) {
    notices.add({
      id: 'store',
      text:
        error instanceof StoreVersionError
          ? `${error.message} Until then this window shows no games. They are safe.`
          : 'This browser window cannot store games. They go away when you close it. Export a save file, or use a normal window.',
    });
    return new MemoryStore();
  }
}

/** Asks the browser to keep the games when the disk is full. The browser can refuse. */
function keepStorage(): void {
  const { storage } = navigator as Partial<Navigator>;
  storage?.persist?.().catch(() => undefined);
}

/** The engine for the games. The map goes to the engine before the first question about a state. */
function withMap(
  engine: EngineHost,
  maps: MapData,
  scenarios: () => ReturnType<EngineHost['scenarios']>,
): GameEngine {
  const rules = engine.rules();
  return {
    scenarios,
    rules: () => ({
      initial: (setup) => maps.ready().then(() => rules.initial(setup)),
      resolve: (input) => maps.ready().then(() => rules.resolve(input)),
    }),
    view: (state, side) => engine.view(state, side),
    encodeOrders: (orders) => engine.encodeOrders(orders),
    decodeOrders: (bytes) => engine.decodeOrders(bytes),
    reachable: (at, unit, mode) => maps.ready().then(() => engine.reachable(at, unit, mode)),
    route: (at, request) => maps.ready().then(() => engine.route(at, request)),
    review: (at, seat, orders) => maps.ready().then(() => engine.review(at, seat, orders)),
    replay: (input, side) => maps.ready().then(() => engine.replay(input, side)),
    ending: (state) => maps.ready().then(() => engine.ending(state)),
  };
}

export async function startApp(): Promise<App> {
  const base = import.meta.env.BASE_URL;
  const address = new URL(base, location.href).href;
  const notes = safeStorage(() => localStorage);
  const notices = new Notices();
  const settings = new SettingsStore(notes);
  const store = await openStore(notices);

  const engine = new EngineHost({
    createWorker: () =>
      new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }),
    loadFallback: () => import('./engineHandler').then((module) => module.handleRequest),
    onFallback: (text) => {
      notices.add({ id: 'worker', text });
    },
  });
  const maps = new MapData({
    base,
    files: __MAP_FILES__,
    fetch: (input, init) => fetch(input, init),
    register: (file) => engine.registerMap(file),
    mapFile: (state) => engine.mapFile(state),
  });

  const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('cfna') : null;
  let scenarios: ReturnType<EngineHost['scenarios']> | null = null;
  const readScenarios = () => (scenarios ??= engine.scenarios());
  const games = new Games({
    store,
    engine: withMap(engine, maps, readScenarios),
    verifier: (checks) => engine.verify(checks),
    rulesVersion: RULES_VERSION,
    now: () => Date.now(),
    lock: makeLock(),
    notes,
    announce: (gameId) => {
      keepStorage();
      channel?.postMessage(gameId);
    },
    mapSource: (state) => maps.sourceFor(state),
    buildUrl: (version) => new URL(`v/${version}/`, address).href,
  });
  channel?.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (typeof data === 'string') void games.changedElsewhere(data);
  });

  return {
    notices,
    services: {
      buildVersion: __BUILD_VERSION__,
      rulesVersion: RULES_VERSION,
      scenarios: readScenarios,
      games,
      sharing: makeSharing({
        base: address,
        budget: () => settings.value.linkBudget,
        navigator,
        document,
      }),
      settings,
      notices,
      map: {
        mount: async (canvas, events) => (await import('./mapHost')).mapView(canvas, events),
        theatre: () => maps.theatre(),
      },
    },
  };
}
