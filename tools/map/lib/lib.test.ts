import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { inflate64 } from './inflate64';
import { cellLat, cellLon, fillPolygons, WIDTH } from './raster';
import { readAsciiGrid, readDods } from './readers';

describe('inflate64', () => {
  // DEFLATE and DEFLATE64 agree while no match is longer than 257 bytes.
  const text = Array.from({ length: 5000 }, (_, i) => `${(i * i * 7919) % 99991} `).join('');

  it.each([0, 1, 9])('decodes stored, fixed and dynamic blocks at level %i', (level) => {
    const input = Buffer.from(text);
    const output = inflate64(deflateRawSync(input, { level }), input.length);
    expect(Buffer.from(output).equals(input)).toBe(true);
  });

  it('decodes a short fixed block', () => {
    const input = Buffer.from('CFNA CFNA');
    expect(Buffer.from(inflate64(deflateRawSync(input), 9)).toString()).toBe('CFNA CFNA');
  });

  it('decodes length code 285 with its 16 extra bits', () => {
    // Fixed block: literal "a", length code 285 with extra 997, distance code 0, end of block.
    const bits: number[] = [1, 1, 0];
    const code = (value: number, size: number): void => {
      for (let i = size - 1; i >= 0; i--) bits.push((value >> i) & 1);
    };
    code(0x30 + 97, 8);
    code(0xc0 + 285 - 280, 8);
    for (let i = 0; i < 16; i++) bits.push((997 >> i) & 1);
    code(0, 5);
    code(0, 7);
    const input = new Uint8Array(Math.ceil(bits.length / 8));
    bits.forEach((bit, i) => (input[i >> 3]! |= bit << (i & 7)));
    expect(Buffer.from(inflate64(input, 1001)).toString()).toBe('a'.repeat(1001));
  });

  it('rejects a stream that ends too early', () => {
    const packed = deflateRawSync(Buffer.from(text));
    expect(() => inflate64(packed.subarray(0, 100), text.length)).toThrow('too early');
  });
});

describe('readers', () => {
  it('reads a .dods grid and turns it north up', () => {
    const head = 'Dataset {\n Float32 z[latitude = 2][longitude = 3];\n};\n\nData:\n';
    const body = Buffer.alloc(8 + 24 + 8 + 16 + 8 + 24);
    let at = 0;
    const count = (n: number): void => {
      at = body.writeUInt32BE(n, at);
      at = body.writeUInt32BE(n, at);
    };
    count(6);
    for (const value of [1, 2, 3, 4, 5, 6]) at = body.writeFloatBE(value, at);
    count(2);
    for (const value of [28, 29]) at = body.writeDoubleBE(value, at);
    count(3);
    for (const value of [9, 10, 11]) at = body.writeDoubleBE(value, at);
    const grid = readDods(Buffer.concat([Buffer.from(head), body]));
    expect([...grid.data]).toEqual([4, 5, 6, 1, 2, 3]);
    expect([grid.x0, grid.y0, grid.stepX, grid.stepY]).toEqual([9, 29, 1, 1]);
  });

  it('reads an ASCII grid and sets NODATA to 0', () => {
    const grid = readAsciiGrid(
      'ncols 4\nnrows 2\nxllcorner -180\nyllcorner -90\ncellsize 90\nNODATA_value -9999\n' +
        '1 2 3 4\n-9999 6 7 8\n',
    );
    expect([...grid.data]).toEqual([1, 2, 3, 4, 0, 6, 7, 8]);
    expect([grid.x0, grid.y0]).toEqual([-135, 45]);
  });
});

describe('fillPolygons', () => {
  it('fills a square and leaves its hole empty', () => {
    const square = (west: number, south: number, size: number): [number, number][] => [
      [west, south],
      [west + size, south],
      [west + size, south + size],
      [west, south + size],
      [west, south],
    ];
    const mask = fillPolygons([[square(10, 30, 1), square(10.4, 30.4, 0.2)]]);
    expect(mask.reduce((sum, cell) => sum + cell, 0)).toBe(100 * 100 - 20 * 20);
    const at = (lon: number, lat: number): number =>
      mask[Math.round((cellLat(0) - lat) / 0.01) * WIDTH + Math.round((lon - cellLon(0)) / 0.01)]!;
    expect(at(10.105, 30.105)).toBe(1);
    expect(at(10.505, 30.505)).toBe(0);
    expect(at(9.905, 30.105)).toBe(0);
  });
});
