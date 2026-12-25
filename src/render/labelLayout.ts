/**
 * Decides which labels show at each zoom. A label shows from its own zoom step and never goes
 * away at a nearer zoom. The result does not depend on the pan position, so no label blinks
 * while the map moves. This file has no DOM.
 */

/** Zoom steps in CSS pixels per hex. */
export const LABEL_STEPS: readonly number[] = Array.from(
  { length: 24 },
  (_, i) => 1.5 * 2 ** (i / 3),
);

export interface LabelItem {
  readonly x: number;
  readonly y: number;
  /** Size in CSS pixels. */
  readonly width: number;
  readonly height: number;
  /** Half size of the map symbol in CSS pixels. 0 for an area name. */
  readonly symbol: number;
  /** A larger number wins the space. */
  readonly rank: number;
  /** Lowest and highest zoom where the label can show. */
  readonly from: number;
  readonly to: number;
}

export interface LabelPlace {
  /** Offset of the label centre from the anchor at far zoom, in CSS pixels. y grows up. */
  readonly offsetX: number;
  readonly offsetY: number;
  /** The label shows from this zoom. Infinity when it never fits. */
  readonly minPx: number;
}

interface Box {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/** Sides of the symbol, in order of preference: right, left, above, below. */
const SIDES = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

function overlaps(a: Box, b: Box): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

function boxAt(item: LabelItem, offset: { x: number; y: number }, px: number): Box {
  const x = item.x * px + offset.x;
  const y = item.y * px + offset.y;
  const pad = 2;
  return {
    minX: x - item.width / 2 - pad,
    maxX: x + item.width / 2 + pad,
    minY: y - item.height / 2,
    maxY: y + item.height / 2,
  };
}

/**
 * `cost` gives a price for a label position at a zoom, for example for text over land beside a
 * port. The layout takes the free position with the lowest price. Infinity forbids a position.
 */
export function placeLabels(
  items: readonly LabelItem[],
  cost: (item: LabelItem, box: Box, px: number) => number = () => 0,
): LabelPlace[] {
  const order = items.map((_, i) => i).sort((a, b) => items[b]!.rank - items[a]!.rank || a - b);
  const places = new Map<number, LabelPlace>();
  for (const px of LABEL_STEPS) {
    const taken: Box[] = [];
    const inRange = (item: LabelItem) => px >= item.from && px <= item.to;
    for (const [i, place] of places) {
      const item = items[i]!;
      if (!inRange(item)) continue;
      taken.push(boxAt(item, { x: place.offsetX, y: place.offsetY }, px));
      if (item.symbol > 0) taken.push(symbolBox(item, px));
    }
    for (const i of order) {
      const item = items[i]!;
      if (places.has(i) || !inRange(item)) continue;
      const options =
        item.symbol === 0
          ? [{ x: 0, y: 0 }]
          : SIDES.map(([sx, sy]) => ({
              x: sx * (item.symbol + 2 + item.width / 2),
              y: sy * (item.symbol + item.height / 2),
            }));
      let best: { place: LabelPlace; box: Box; price: number } | null = null;
      options.forEach((far, preference) => {
        const box = boxAt(item, far, px);
        if (taken.some((other) => overlaps(box, other))) return;
        const price = cost(item, box, px) + preference * 0.1;
        if (price === Infinity || (best && best.price <= price)) return;
        best = { place: { offsetX: far.x, offsetY: far.y, minPx: px }, box, price };
      });
      const found = best as { place: LabelPlace; box: Box } | null;
      if (!found) continue;
      places.set(i, found.place);
      taken.push(found.box);
      if (item.symbol > 0) taken.push(symbolBox(item, px));
    }
  }
  return items.map((_, i) => places.get(i) ?? { offsetX: 0, offsetY: 0, minPx: Infinity });
}

function symbolBox(item: LabelItem, px: number): Box {
  const x = item.x * px;
  const y = item.y * px;
  const r = item.symbol * 0.8;
  return { minX: x - r, maxX: x + r, minY: y - r, maxY: y + r };
}
