import { describe, expect, it } from 'vitest';
import { Places } from './places';

describe('the name of a hex', () => {
  const json = { features: [{ name: 'Tobruk', kinds: ['port'], col: 10, row: 4 }] };
  const places = new Places({ cols: 40, rows: 20 }, { bin: new Uint8Array(0), json });
  const at = (col: number, row: number): string => places.name(row * 40 + col);

  it('uses a place in the hex or a place that is near', () => {
    expect(at(10, 4)).toBe('Tobruk (10.04)');
    expect(at(12, 4)).toBe('hex 12.04 near Tobruk');
    expect(at(13, 4)).toBe('hex 13.04');
  });

  it('works before the map file loads', () => {
    expect(new Places({ cols: 40, rows: 20 }, null).name(41)).toBe('hex 01.01');
  });
});
