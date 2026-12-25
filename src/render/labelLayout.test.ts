import { describe, expect, it } from 'vitest';
import { LABEL_STEPS, type LabelItem, avoidCounters, placeLabels } from './labelLayout';

const item = (x: number, rank: number, extra: Partial<LabelItem> = {}): LabelItem => ({
  x,
  y: 0,
  width: 60,
  height: 16,
  symbol: 6,
  rank,
  from: 1.5,
  to: Infinity,
  ...extra,
});

describe('placeLabels', () => {
  it('shows the more important label first', () => {
    const crowd = Array.from({ length: 12 }, (_, i) => item(i, i));
    const places = placeLabels(crowd);
    expect(places[11]!.minPx).toBe(LABEL_STEPS[0]);
    expect(places[0]!.minPx).toBeGreaterThan(places[11]!.minPx);
  });

  it('puts no label over a label that shows at the same zoom step', () => {
    const items = Array.from({ length: 30 }, (_, i) => item((i * 7) % 40, i, { y: (i % 5) * 2 }));
    const places = placeLabels(items);
    const px = LABEL_STEPS[9]!;
    const first = places.flatMap((p, i) => (p.minPx === px ? [i] : []));
    const box = (i: number) => ({
      x: items[i]!.x * px + places[i]!.offsetX,
      y: items[i]!.y * px + places[i]!.offsetY,
    });
    expect(first.length).toBeGreaterThan(0);
    for (const i of first) {
      for (let j = 0; j < items.length; j++) {
        if (i === j || places[j]!.minPx > px) continue;
        const a = box(i);
        const b = box(j);
        expect(Math.abs(a.x - b.x) >= 60 || Math.abs(a.y - b.y) >= 16).toBe(true);
      }
    }
  });

  it('takes the side with the lowest price', () => {
    const [place] = placeLabels([item(0, 1)], (_, box) => (box.minX < -10 ? 0 : 1));
    expect(place!.offsetX).toBeLessThan(0);
  });
});

describe('avoidCounters', () => {
  const name = {
    x: 0,
    y: 0,
    width: 40,
    height: 10,
    isKey: false,
    options: [
      { x: 30, y: 0 },
      { x: -30, y: 0 },
      { x: 0, y: 20 },
    ],
    last: -1,
  };
  const at = (x: number, y: number) => ({ minX: x - 12, maxX: x + 12, minY: y - 12, maxY: y + 12 });

  it('takes the first free position, and keeps the last one', () => {
    expect(avoidCounters([name], [], 10)).toEqual([0]);
    expect(avoidCounters([name], [at(30, 0)], 10)).toEqual([1]);
    expect(avoidCounters([{ ...name, last: 2 }], [], 10)).toEqual([2]);
  });

  it('hides a minor name with no free position and always shows a key name', () => {
    const all = [at(30, 0), at(-30, 0), at(0, 20)];
    expect(avoidCounters([name], all, 10)).toEqual([-1]);
    expect(avoidCounters([{ ...name, isKey: true }], all, 10)[0]).toBeGreaterThanOrEqual(0);
  });

  it('gives the space to the first name', () => {
    expect(avoidCounters([name, name, name, name], [], 10)).toEqual([0, 1, 2, -1]);
  });
});
