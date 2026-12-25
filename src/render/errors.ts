import type { MapViewFailure } from './api';

/** The map view cannot start. This file does not load three.js. */
export class MapViewError extends Error implements MapViewFailure {
  override readonly name = 'MapViewError';
  readonly code = 'webgl-unavailable';

  constructor(cause?: unknown) {
    super(
      'This browser cannot draw the map, because it gives no WebGL 2 context. Turn on hardware acceleration in the browser settings, or use a different browser.',
      { cause },
    );
  }
}
