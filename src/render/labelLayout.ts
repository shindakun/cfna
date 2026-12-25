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

export interface Box {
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

function boxAt(
  item: Pick<LabelItem, 'x' | 'y' | 'width' | 'height'>,
  offset: { readonly x: number; readonly y: number },
  px: number,
): Box {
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

export interface NameItem {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** A key name always shows. A minor name goes away when it has no free position. */
  readonly isKey: boolean;
  /** Offsets of the centre in CSS pixels, in order of preference. */
  readonly options: readonly { readonly x: number; readonly y: number }[];
  /** The option of the last layout. It stays when the change is small. */
  readonly last: number;
}

/** A minor name can lose this share of its area to a counter. */
const COVER_LIMIT = 0.08;
/** Price of each step down the list of options, and the bonus of the option of the last layout. */
const STEP_PRICE = 0.015;
const LAST_BONUS = 0.1;

/**
 * Moves names away from counters at one zoom. `names` is in order of importance. The result has the
 * chosen option of each name, or -1 for a name that does not show.
 */
export function avoidCounters(
  names: readonly NameItem[],
  obstacles: readonly Box[],
  px: number,
): number[] {
  const taken: Box[] = [];
  const share = (box: Box, others: readonly Box[]): number => {
    let area = 0;
    for (const other of others) {
      const w = Math.min(box.maxX, other.maxX) - Math.max(box.minX, other.minX);
      const h = Math.min(box.maxY, other.maxY) - Math.max(box.minY, other.minY);
      if (w > 0 && h > 0) area += w * h;
    }
    return area / ((box.maxX - box.minX) * (box.maxY - box.minY));
  };
  return names.map((name) => {
    let best = -1;
    let bestBox: Box | null = null;
    let lowest = Infinity;
    const test = (i: number, price: number) => {
      const box = boxAt(name, name.options[i]!, px);
      const crowded = share(box, taken);
      if (!name.isKey && crowded > 0) return;
      const covered = share(box, obstacles);
      if (!name.isKey && covered > COVER_LIMIT) return;
      const total = price + covered + 2 * crowded;
      if (total >= lowest) return;
      lowest = total;
      best = i;
      bestBox = box;
    };
    if (name.options[name.last]) test(name.last, STEP_PRICE * name.last - LAST_BONUS);
    // A later option costs more, so the search stops when no later option can win.
    for (let i = 0; i < name.options.length && STEP_PRICE * i < lowest; i++)
      test(i, STEP_PRICE * i);
    if (bestBox) taken.push(bestBox);
    return best;
  });
}
