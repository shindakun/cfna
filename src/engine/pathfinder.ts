/** Cheapest paths on the map, for planning only. No rule of the resolution uses this file. */
import { type Direction, distance, hexCount, indexToAxial } from './hex';
import type { TheatreMap } from './map';
import { NO_STEP, neighbourTable } from './marchTable';

/** A binary heap of hexes. The lowest key comes first. A tie goes to the lower hex index. */
class HexHeap {
  private readonly keys: number[] = [];
  private readonly hexes: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, hex: number): void {
    const { keys, hexes } = this;
    let at = keys.length;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (!isBefore(key, hex, keys[parent]!, hexes[parent]!)) break;
      keys[at] = keys[parent]!;
      hexes[at] = hexes[parent]!;
      at = parent;
    }
    keys[at] = key;
    hexes[at] = hex;
  }

  pop(): number {
    const { keys, hexes } = this;
    const top = hexes[0]!;
    const key = keys.pop()!;
    const hex = hexes.pop()!;
    const size = keys.length;
    if (size === 0) return top;
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= size) break;
      const right = child + 1;
      if (right < size && isBefore(keys[right]!, hexes[right]!, keys[child]!, hexes[child]!)) {
        child = right;
      }
      if (!isBefore(keys[child]!, hexes[child]!, key, hex)) break;
      keys[at] = keys[child]!;
      hexes[at] = hexes[child]!;
      at = child;
    }
    keys[at] = key;
    hexes[at] = hex;
    return top;
  }
}

function isBefore(keyA: number, hexA: number, keyB: number, hexB: number): boolean {
  return keyA < keyB || (keyA === keyB && hexA < hexB);
}

export interface Search {
  readonly map: TheatreMap;
  /** The cost table of the unit. See marchTable.ts. */
  readonly costs: Uint16Array;
  readonly from: number;
  /** Minutes that the unit saved for the first step in one direction. */
  readonly saved: { readonly direction: Direction; readonly minutes: number } | null;
}

const UNREACHED = -1;

/** The cost of the step from the start. A saved minute makes it cheaper, but not free. */
export function firstStepCost(cost: number, direction: number, saved: Search['saved']): number {
  return saved?.direction === direction ? Math.max(1, cost - saved.minutes) : cost;
}

/** Calls `visit` for each hex within `limit` minutes, nearest first. The start is not in it. */
export function floodCosts(
  { map, costs, from, saved }: Search,
  limit: number,
  visit: (hex: number, cost: number) => void,
): void {
  const neighbours = neighbourTable(map);
  const best = new Int32Array(hexCount(map)).fill(UNREACHED);
  const closed = new Uint8Array(best.length);
  const heap = new HexHeap();
  best[from] = 0;
  heap.push(0, from);
  while (heap.size > 0) {
    const hex = heap.pop();
    if (closed[hex]) continue;
    closed[hex] = 1;
    const base = best[hex]!;
    if (hex !== from) visit(hex, base);
    for (let direction = 0; direction < 6; direction++) {
      const step = hex * 6 + direction;
      const cost = costs[step]!;
      if (cost === NO_STEP) continue;
      const to = neighbours[step]!;
      const total = base + (hex === from ? firstStepCost(cost, direction, saved) : cost);
      if (total > limit || (best[to] !== UNREACHED && best[to]! <= total)) continue;
      best[to] = total;
      heap.push(total, to);
    }
  }
}

/** The path with the lowest cost, or null. A* with the straight distance as the estimate. */
export function findPath(
  { map, costs, from, saved }: Search,
  to: number,
  lowestCost: number,
): Direction[] | null {
  const neighbours = neighbourTable(map);
  const best = new Int32Array(hexCount(map)).fill(UNREACHED);
  const closed = new Uint8Array(best.length);
  const arrival = new Uint8Array(best.length);
  const goal = indexToAxial(map, to);
  // The first step can cost less than the estimate. The search closes the start before all other
  // hexes, so this does not change the result.
  const estimate = (hex: number): number => distance(indexToAxial(map, hex), goal) * lowestCost;
  const heap = new HexHeap();
  best[from] = 0;
  heap.push(estimate(from), from);
  while (heap.size > 0) {
    const hex = heap.pop();
    if (hex === to) return tracePath(neighbours, arrival, from, to);
    if (closed[hex]) continue;
    closed[hex] = 1;
    const base = best[hex]!;
    for (let direction = 0; direction < 6; direction++) {
      const step = hex * 6 + direction;
      const cost = costs[step]!;
      if (cost === NO_STEP) continue;
      const next = neighbours[step]!;
      if (closed[next]) continue;
      const total = base + (hex === from ? firstStepCost(cost, direction, saved) : cost);
      if (best[next] !== UNREACHED && best[next]! <= total) continue;
      best[next] = total;
      arrival[next] = direction;
      heap.push(total + estimate(next), next);
    }
  }
  return null;
}

function tracePath(
  neighbours: Int32Array,
  arrival: Uint8Array,
  from: number,
  to: number,
): Direction[] {
  const path: Direction[] = [];
  for (let hex = to; hex !== from;) {
    const direction = arrival[hex]! as Direction;
    path.push(direction);
    hex = neighbours[hex * 6 + ((direction + 3) % 6)]!;
  }
  return path.reverse();
}
