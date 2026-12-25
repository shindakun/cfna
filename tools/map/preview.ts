/** Draws the finished map as a PNG for a check by eye. */
import { crc32, deflateSync } from 'node:zlib';
import { decodeTheatre, FLAG, readField, TERRAINS } from './format';
import { hexAt, hexIndex, hexToMap, inGrid, lonLatToMap, mapToHex, neighbour } from './grid';

type Colour = readonly [number, number, number];

const COLOURS: Record<(typeof TERRAINS)[number], Colour> = {
  sea: [96, 146, 190],
  coast: [232, 214, 150],
  'flat desert': [240, 226, 180],
  'stony desert': [205, 190, 165],
  'sand sea': [250, 205, 90],
  'salt marsh': [190, 160, 210],
  rough: [185, 160, 110],
  hills: [160, 125, 80],
  mountains: [110, 80, 60],
  'escarpment edge': [220, 150, 120],
  cultivated: [150, 190, 90],
  urban: [120, 120, 120],
  delta: [70, 160, 80],
  wadi: [120, 200, 200],
};

export interface PreviewArea {
  readonly west: number;
  readonly east: number;
  readonly south: number;
  readonly north: number;
  readonly pixelsPerKm: number;
}

export function drawPreview(bytes: Uint8Array, area: PreviewArea): Buffer {
  const map = decodeTheatre(bytes);
  const scale = area.pixelsPerKm;
  const origin = lonLatToMap({ lon: area.west, lat: area.north });
  const corner = lonLatToMap({ lon: area.east, lat: area.south });
  const width = Math.round((corner.x - origin.x) * scale);
  const height = Math.round((corner.y - origin.y) * scale);
  const pixels = Buffer.alloc(width * height * 3);

  const dot = (x: number, y: number, size: number, colour: Colour): void => {
    const [left, top] = [(x - origin.x) * scale, (y - origin.y) * scale];
    for (let row = Math.round(top - size); row <= top + size; row++) {
      for (let col = Math.round(left - size); col <= left + size; col++) {
        if (row < 0 || col < 0 || row >= height || col >= width) continue;
        pixels.set(colour, (row * width + col) * 3);
      }
    }
  };
  const line = (ax: number, ay: number, bx: number, by: number, size: number, colour: Colour) => {
    for (let k = 0; k <= 40; k++) {
      dot(ax + ((bx - ax) * k) / 40, ay + ((by - ay) * k) / 40, size, colour);
    }
  };

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const hex = mapToHex({
        x: origin.x + (col + 0.5) / scale,
        y: origin.y + (row + 0.5) / scale,
      });
      if (!inGrid(hex)) continue;
      const index = hexIndex(hex);
      const colour = COLOURS[TERRAINS[readField(map, index, 'terrain')]!];
      const land = readField(map, index, 'terrain') !== 0;
      const shade = land ? 1.05 - readField(map, index, 'elevation') * 0.02 : 1;
      pixels.set(
        colour.map((value) => Math.min(255, Math.round(value * shade))),
        (row * width + col) * 3,
      );
    }
  }

  for (let index = 0; index < map.cols * map.rows; index++) {
    const hex = hexAt(index);
    const { x, y } = hexToMap(hex);
    for (let side = 0; side < 6; side++) {
      const other = neighbour(hex, side);
      const to = hexToMap(other);
      const [mx, my] = [(x + to.x) / 2, (y + to.y) / 2];
      const [ex, ey] = [((to.y - y) / 10) * 2.6, (-(to.x - x) / 10) * 2.6];
      const has = (field: 'escarpment' | 'river' | 'road' | 'track' | 'rail'): boolean =>
        (readField(map, index, field) & (1 << side)) !== 0;
      if (has('escarpment')) line(mx - ex, my - ey, mx + ex, my + ey, 1, [150, 30, 20]);
      if (has('river')) line(mx - ex, my - ey, mx + ex, my + ey, 1, [20, 60, 200]);
      if (has('road')) line(x, y, mx, my, 0.5, [200, 0, 0]);
      if (has('track')) line(x, y, mx, my, 0, [120, 60, 0]);
      if (has('rail')) line(x, y + 1.5, mx, my + 1.5, 0.5, [0, 0, 0]);
    }
    const flags = readField(map, index, 'flags');
    if (flags & FLAG.town) dot(x, y, 1.5 * scale, [255, 255, 255]);
    if (flags & FLAG.port) dot(x, y, 1.1 * scale, [0, 0, 160]);
    if (flags & FLAG.airfield) dot(x + 2, y - 2, 1.1 * scale, [255, 0, 255]);
  }
  return encodePng(width, height, pixels);
}

function encodePng(width: number, height: number, rgb: Buffer): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let row = 0; row < height; row++) {
    rgb.copy(rows, row * (width * 3 + 1) + 1, row * width * 3, (row + 1) * width * 3);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
