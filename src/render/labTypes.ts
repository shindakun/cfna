/** The object that render-lab.html puts on the window for the e2e tests. */
import type { TheatreMap } from '../engine/index';
import type { GameRecord, GameStore } from '../store/index';
import type { CreateMapView, HexRef, OverlayKind, PickResult } from './api';
import type { ThreeMapView } from './view';

export interface Lab {
  readonly view: ThreeMapView;
  readonly map: TheatreMap;
  readonly picks: PickResult[];
  readonly contexts: PickResult[];
  readonly hovers: (PickResult | null)[];
  readonly cursors: HexRef[];
  readyCount(): number;
  /** Milliseconds. `firstFrame` goes from setMap to onReady. */
  readonly times: {
    readonly construct: number;
    readonly decodeAndBuild: number;
    readonly syncFrame: number;
    readonly firstFrame: number;
  };
  readonly createMapView: CreateMapView;
  /** The store of the game, so that a test can use the IndexedDB of a real browser. */
  readonly store: {
    open(name: string): Promise<GameStore>;
    exportSave(store: GameStore, gameId: string): Promise<Uint8Array>;
    importSave(
      store: GameStore,
      file: Uint8Array,
      options?: { readonly replace?: boolean },
    ): Promise<GameRecord>;
  };
  setCount(count: number): void;
  setOverlay(kind: OverlayKind): void;
  setDemo(on: boolean): void;
}
declare global {
  interface Window {
    lab?: Lab;
  }
}
