/** The object that render-lab.html puts on the window for the e2e tests. */
import type { TheatreMap } from '../engine/index';
import type { OverlayKind, PickResult } from './api';
import type { ThreeMapView } from './view';

export interface Lab {
  readonly view: ThreeMapView;
  readonly map: TheatreMap;
  readonly picks: PickResult[];
  readonly contexts: PickResult[];
  readonly hovers: (PickResult | null)[];
  readonly times: { decodeAndBuild: number; firstFrame: number };
  setCount(count: number): void;
  setOverlay(kind: OverlayKind): void;
  setDemo(on: boolean): void;
}
declare global {
  interface Window {
    lab?: Lab;
  }
}
