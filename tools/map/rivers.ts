/** Moves river lines onto hexsides. */
import {
  HEX_KM,
  hexAt,
  hexIndex,
  hexToMap,
  inGrid,
  neighbour,
  opposite,
  type Hex,
  type MapPoint,
} from './grid';
import { FIELD, RECORD_BYTES } from './format';
import type { Ring } from './lib/readers';
import { walk } from './lib/walk';

/** Two corners of a hex, the ends of each side. Map y grows south. */
function corners(hex: Hex): MapPoint[] {
  const centre = hexToMap(hex);
  const radius = HEX_KM / Math.sqrt(3);
  // Corner k is the start of side k in counter-clockwise order. Corner 0 is south-east.
  return Array.from({ length: 6 }, (_, k) => {
    const angle = ((k * 60 - 30) * Math.PI) / 180;
    return { x: centre.x + radius * Math.cos(angle), y: centre.y - radius * Math.sin(angle) };
  });
}

function cornerKey(point: MapPoint): string {
  return `${Math.round(point.x * 10)},${Math.round(point.y * 10)}`;
}

interface Edge {
  readonly to: string;
  readonly hex: number;
  readonly side: number;
}

/** Sets the river bit on both sides of each hexside that a river line follows. */
export function traceRivers(
  lines: readonly Ring[],
  records: Uint8Array,
  isLand: (hex: number) => boolean,
): void {
  for (const line of lines) {
    // The nearest hex corner of each point on the line.
    const chain: string[] = [];
    for (const step of walk(line, 0.5)) {
      if (!inGrid(step.hex)) continue;
      let best = '';
      let bestDistance = Infinity;
      for (const corner of corners(step.hex)) {
        const distance = Math.hypot(corner.x - step.x, corner.y - step.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = cornerKey(corner);
        }
      }
      if (chain[chain.length - 1] === best) continue;
      // A return to an earlier corner is a loop. Remove the loop.
      const seen = chain.indexOf(best);
      if (seen >= 0) chain.length = seen;
      chain.push(best);
    }
    const edges = edgesNear(line);
    for (let i = 1; i < chain.length; i++) {
      for (const edge of shortest(edges, chain[i - 1]!, chain[i]!)) {
        const other = neighbour(hexAt(edge.hex), edge.side);
        if (!inGrid(other) || !isLand(edge.hex) || !isLand(hexIndex(other))) continue;
        records[edge.hex * RECORD_BYTES + FIELD.river]! |= 1 << edge.side;
        records[hexIndex(other) * RECORD_BYTES + FIELD.river]! |= 1 << opposite(edge.side);
      }
    }
  }
}

/** The graph of hexsides around the line. */
function edgesNear(line: Ring): Map<string, Edge[]> {
  const hexes = new Set<number>();
  for (const { hex } of walk(line, 1)) {
    for (const near of [hex, ...[0, 1, 2, 3, 4, 5].map((side) => neighbour(hex, side))]) {
      if (inGrid(near)) hexes.add(hexIndex(near));
    }
  }
  const graph = new Map<string, Edge[]>();
  for (const hex of [...hexes].sort((a, b) => a - b)) {
    const points = corners(hexAt(hex)).map(cornerKey);
    for (let side = 0; side < 6; side++) {
      const from = points[side]!;
      const to = points[(side + 1) % 6]!;
      graph.set(from, [...(graph.get(from) ?? []), { to, hex, side }]);
      graph.set(to, [...(graph.get(to) ?? []), { to: from, hex, side }]);
    }
  }
  return graph;
}

function shortest(graph: Map<string, Edge[]>, from: string, to: string): Edge[] {
  const cameBy = new Map<string, { edge: Edge; from: string } | null>([[from, null]]);
  const queue = [from];
  for (const at of queue) {
    if (at === to) break;
    for (const edge of graph.get(at) ?? []) {
      if (cameBy.has(edge.to)) continue;
      cameBy.set(edge.to, { edge, from: at });
      queue.push(edge.to);
    }
  }
  const path: Edge[] = [];
  for (let at = cameBy.get(to); at; at = cameBy.get(at.from)) path.push(at.edge);
  return path;
}
