import { describe, expect, it } from 'vitest';
import { LABEL_STEPS, type LabelItem, placeLabels } from './labelLayout';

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
