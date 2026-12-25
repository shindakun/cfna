import type { CreateMapView } from '../render/api';
import { createMapView } from '../render/index';

/** The one place that loads the map view. The app imports this file on demand, with three.js. */
export const mapView: CreateMapView = createMapView;
