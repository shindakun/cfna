import { describe, expect, it } from 'vitest';
import {
  BOX,
  COLS,
  EARTH_RADIUS_KM,
  hexAt,
  hexIndex,
  hexToLonLat,
  hexToMap,
  inGrid,
  KM_PER_DEG_LAT,
  KM_PER_DEG_LON,
  lonLatToHex,
  lonLatToMap,
  mapToHex,
  mapToLonLat,
  neighbour,
  opposite,
  ROWS,
  STANDARD_PARALLEL,
} from './grid';

const ALL = Array.from({ length: COLS * ROWS }, (_, index) => hexAt(index));

describe('hex grid', () => {
  it('gives each hex back from its own centre', () => {
    for (const hex of ALL) {
      expect(mapToHex(hexToMap(hex))).toEqual(hex);
      expect(lonLatToHex(hexToLonLat(hex))).toEqual(hex);
    }
  });

  it('gives each hex back from points near its corners', () => {
    for (const hex of ALL) {
      const centre = hexToMap(hex);
      for (let k = 0; k < 6; k++) {
        const angle = ((k * 60 + 30) * Math.PI) / 180;
        const point = { x: centre.x + 5.7 * Math.cos(angle), y: centre.y + 5.7 * Math.sin(angle) };
        expect(mapToHex(point)).toEqual(hex);
      }
    }
  });

  it('puts the six neighbours at 10 km and in counter-clockwise order from east', () => {
    for (const hex of [
      { col: 10, row: 10 },
      { col: 10, row: 11 },
    ]) {
      const centre = hexToMap(hex);
      for (let side = 0; side < 6; side++) {
        const other = neighbour(hex, side);
        const point = hexToMap(other);
        expect(Math.hypot(point.x - centre.x, point.y - centre.y)).toBeCloseTo(10, 4);
        const angle = (Math.atan2(centre.y - point.y, point.x - centre.x) * 180) / Math.PI;
        expect((angle + 360) % 360).toBeCloseTo(side * 60, 4);
        expect(neighbour(other, opposite(side))).toEqual(hex);
      }
    }
  });

  it('states scale factors that agree with the earth radius', () => {
    const degree = (EARTH_RADIUS_KM * Math.PI) / 180;
    expect(KM_PER_DEG_LAT).toBeCloseTo(degree, 6);
    expect(KM_PER_DEG_LON).toBeCloseTo(degree * Math.cos((STANDARD_PARALLEL * Math.PI) / 180), 6);
  });

  it('converts coordinates both ways', () => {
    const point = { lon: 23.95385, lat: 32.08963 };
    const back = mapToLonLat(lonLatToMap(point));
    expect(back.lon).toBeCloseTo(point.lon, 10);
    expect(back.lat).toBeCloseTo(point.lat, 10);
  });

  it('covers the four corners of the map box', () => {
    expect(lonLatToHex({ lon: BOX.west, lat: BOX.north })).toEqual({ col: 0, row: 0 });
    for (const lon of [BOX.west, BOX.east]) {
      for (const lat of [BOX.south, BOX.north]) {
        const hex = lonLatToHex({ lon, lat });
        expect(inGrid(hex)).toBe(true);
        expect(hexAt(hexIndex(hex))).toEqual(hex);
      }
    }
  });
});
