/** Public interface of the map view. The contract is in api.ts. */
import type { CreateMapView } from './api';
import { ThreeMapView } from './view';

export type * from './api';

export const createMapView: CreateMapView = (canvas, events) => new ThreeMapView(canvas, events);
