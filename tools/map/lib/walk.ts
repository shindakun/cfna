/** Walks along a line of longitude and latitude in short equal steps. */
import { lonLatToMap, mapToHex, type Hex, type MapPoint } from '../grid';
import type { Ring } from './readers';

export interface Step extends MapPoint {
  readonly hex: Hex;
}

export function* walk(line: Ring, stepKm: number): Generator<Step> {
  for (let i = 1; i < line.length; i++) {
    const a = lonLatToMap({ lon: line[i - 1]![0], lat: line[i - 1]![1] });
    const b = lonLatToMap({ lon: line[i]![0], lat: line[i]![1] });
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / stepKm));
    for (let k = 0; k <= steps; k++) {
      const x = a.x + ((b.x - a.x) * k) / steps;
      const y = a.y + ((b.y - a.y) * k) / steps;
      yield { x, y, hex: mapToHex({ x, y }) };
    }
  }
}
