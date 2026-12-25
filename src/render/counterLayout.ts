/**
 * Decides which counters show at each zoom, and where. This file has no DOM and no three.js.
 * See docs/rules/13-map-view.md section 6.
 */
import type { HexRef, UnitEchelon, UnitKind, UnitRelation, UnitSprite } from './api';
import { hexToWorld } from './geometry';

export type DetailLevel = 'far' | 'middle' | 'near';

/** Zoom limits of the levels in CSS pixels per hex. */
export const MIDDLE_FROM = 24;
export const NEAR_FROM = 60;

/** Size of a formation marker in CSS pixels. */
export const MARKER_PX = 25;
/** Markers of one relation that are closer than this become one marker. */
const CLUSTER_PX = 27;
/** Two markers of different relations move apart to this distance. */
const APART_PX = 27;
const APART_LIMIT_PX = 26;

const MIDDLE_SIZE = 0.8;
const NEAR_SIZE = 0.68;
/** Side of the square in a hex that holds the counters of a stack at near zoom. */
const NEAR_SQUARE = 0.86;

export interface CounterSprite {
  /** Anchor in world units. */
  readonly x: number;
  readonly y: number;
  /** Offset and size. CSS pixels at the far level, hex widths at the other levels. */
  readonly dx: number;
  readonly dy: number;
  readonly size: number;
  readonly kind: UnitKind;
  readonly echelon: UnitEchelon;
  readonly nation: string;
  readonly relation: UnitRelation;
  readonly strength: number;
  readonly label: string;
  /** Number of counters that this one stands for. */
  readonly count: number;
  readonly selected: boolean;
  /** A blank counter below the top of a stack. */
  readonly blank: boolean;
  /** Ids of the units that this counter stands for. */
  readonly units: readonly number[];
  readonly hex: HexRef;
}

export function detailLevel(pixelsPerHex: number): DetailLevel {
  if (pixelsPerHex < MIDDLE_FROM) return 'far';
  return pixelsPerHex < NEAR_FROM ? 'middle' : 'near';
}

const key = (hex: HexRef): number => hex.row * 4096 + hex.col;

/** Units by hex. The first unit of a hex in the list is the top of the stack. */
export class UnitIndex {
  private readonly byHex = new Map<number, UnitSprite[]>();
  readonly units: readonly UnitSprite[];

  constructor(units: readonly UnitSprite[]) {
    this.units = units;
    for (const unit of units) {
      const stack = this.byHex.get(key(unit.hex));
      if (stack) stack.push(unit);
      else this.byHex.set(key(unit.hex), [unit]);
    }
  }

  at(hex: HexRef): readonly UnitSprite[] {
    return this.byHex.get(key(hex)) ?? [];
  }

  /** North to south, so that a south counter covers the edge of a north counter. */
  stacks(): UnitSprite[][] {
    return [...this.byHex.entries()].sort((a, b) => a[0] - b[0]).map(([, stack]) => stack);
  }
}

function faceOf(unit: UnitSprite, selected: ReadonlySet<number>) {
  const { x, y } = hexToWorld(unit.hex);
  return {
    x,
    y,
    kind: unit.kind,
    echelon: unit.echelon,
    nation: unit.nation,
    relation: unit.relation,
    strength: unit.strength,
    label: unit.label,
    count: 1,
    selected: selected.has(unit.id),
    blank: false,
    units: [unit.id],
    hex: unit.hex,
  };
}

/** One counter for each hex. Blank counters behind it show a stack. */
export function layoutMiddle(index: UnitIndex, selected: ReadonlySet<number>): CounterSprite[] {
  const result: CounterSprite[] = [];
  for (const stack of index.stacks()) {
    const top = stack.find((unit) => selected.has(unit.id)) ?? stack[0]!;
    const face = faceOf(top, selected);
    const behind = Math.min(stack.length - 1, 2);
    const size = MIDDLE_SIZE - 0.05 * behind;
    const step = 0.055;
    for (let i = behind; i > 0; i--) {
      const offset = step * (i - behind / 2);
      const below = stack.filter((unit) => unit !== top)[i - 1]!;
      result.push({
        ...faceOf(below, selected),
        dx: offset,
        dy: offset,
        size,
        blank: true,
        selected: false,
      });
    }
    const offset = (-step * behind) / 2;
    result.push({
      ...face,
      dx: offset,
      dy: offset,
      size,
      count: stack.length,
      units: stack.map((unit) => unit.id),
    });
  }
  return result;
}

/** Every counter. The counters of a stack fill a small square from the top left. */
export function layoutNear(index: UnitIndex, selected: ReadonlySet<number>): CounterSprite[] {
  const result: CounterSprite[] = [];
  for (const stack of index.stacks()) {
    const across = Math.ceil(Math.sqrt(stack.length));
    const down = Math.ceil(stack.length / across);
    const cell = NEAR_SQUARE / across;
    const size = Math.min(NEAR_SIZE, cell * 0.95);
    stack.forEach((unit, i) => {
      const row = Math.floor(i / across);
      const inRow = Math.min(across, stack.length - row * across);
      result.push({
        ...faceOf(unit, selected),
        dx: ((i % across) - (inRow - 1) / 2) * cell,
        dy: ((down - 1) / 2 - row) * cell,
        size,
      });
    });
  }
  return result;
}

interface Group {
  x: number;
  y: number;
  readonly relation: UnitRelation;
  units: UnitSprite[];
}

/** The most frequent value. The first one wins when two have the same count. */
function most<T extends string>(values: readonly T[]): T {
  const counts = new Map<T, number>();
  let best = values[0]!;
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count > (counts.get(best) ?? 0)) best = value;
  }
  return best;
}

const ECHELONS: readonly UnitEchelon[] = [
  'company',
  'battalion',
  'regiment',
  'brigade',
  'division',
  'corps',
];

/** Units of a formation that are further apart than this get their own marker, in hexes. */
const FORMATION_SPREAD = 6;

/**
 * One marker for each formation. Markers that would cover each other become one. Units of
 * different relations never share a marker.
 */
export function layoutFar(
  index: UnitIndex,
  selected: ReadonlySet<number>,
  pixelsPerHex: number,
): CounterSprite[] {
  const formations = new Map<string, Group[]>();
  for (const unit of index.units) {
    const { x, y } = hexToWorld(unit.hex);
    const id = `${unit.relation}:${unit.formation}`;
    const parts = formations.get(id) ?? [];
    if (parts.length === 0) formations.set(id, parts);
    const near = parts.find((g) => Math.hypot(g.x - x, g.y - y) <= FORMATION_SPREAD);
    if (near) join(near, { x, y, relation: unit.relation, units: [unit] });
    else parts.push({ x, y, relation: unit.relation, units: [unit] });
  }

  const groups = [...formations.values()].flat().sort((a, b) => b.units.length - a.units.length);
  const reach = CLUSTER_PX / pixelsPerHex;
  const clusters: Group[] = [];
  for (const group of groups) {
    const near = clusters.find(
      (c) => c.relation === group.relation && Math.hypot(c.x - group.x, c.y - group.y) < reach,
    );
    if (near) join(near, group);
    else clusters.push(group);
  }
  // A join moves the centre, so two clusters can now be too close.
  for (let i = 0; i < clusters.length; i++) {
    for (let j = clusters.length - 1; j > i; j--) {
      const a = clusters[i]!;
      const b = clusters[j]!;
      if (a.relation !== b.relation || Math.hypot(a.x - b.x, a.y - b.y) >= reach) continue;
      join(a, b);
      clusters.splice(j, 1);
    }
  }

  const markers = clusters.map((cluster) => {
    const lead = cluster.units.reduce((best, unit) => {
      const at = hexToWorld(unit.hex);
      const old = hexToWorld(best.hex);
      const distance = Math.hypot(at.x - cluster.x, at.y - cluster.y);
      return distance < Math.hypot(old.x - cluster.x, old.y - cluster.y) ? unit : best;
    });
    const { units } = cluster;
    const strength = units.reduce((sum, unit) => sum + unit.strength, 0) / units.length;
    const echelon = Math.max(...units.map((unit) => ECHELONS.indexOf(unit.echelon)));
    return {
      ...faceOf(lead, selected),
      kind: most(units.map((unit) => unit.kind)),
      nation: most(units.map((unit) => unit.nation)),
      echelon: ECHELONS[echelon] ?? lead.echelon,
      strength: Math.round(strength),
      dx: 0,
      dy: 0,
      size: MARKER_PX,
      label: '',
      count: units.length,
      selected: units.some((unit) => selected.has(unit.id)),
      units: units.map((unit) => unit.id),
    };
  });
  moveApart(markers, pixelsPerHex);
  // Own units go on top.
  const order = { enemy: 0, 'same-side': 1, 'own-seat': 2 } as const;
  return markers.sort((a, b) => order[a.relation] - order[b.relation] || b.y - a.y);
}

function join(target: Group, other: Group): void {
  const a = target.units.length;
  const b = other.units.length;
  target.x = (target.x * a + other.x * b) / (a + b);
  target.y = (target.y * a + other.y * b) / (a + b);
  for (const unit of other.units) target.units.push(unit);
}

/** Pushes close markers apart by a few pixels. */
function moveApart(markers: { x: number; y: number; dx: number; dy: number }[], px: number): void {
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = 0; i < markers.length; i++) {
      const a = markers[i]!;
      for (let j = i + 1; j < markers.length; j++) {
        const b = markers[j]!;
        const x = (b.x - a.x) * px + b.dx - a.dx;
        const y = (b.y - a.y) * px + b.dy - a.dy;
        const gapX = APART_PX - Math.abs(x);
        const gapY = APART_PX - Math.abs(y);
        if (gapX <= 0.5 || gapY <= 0.5) continue;
        moved = true;
        // Move along the axis with the smaller overlap.
        if (gapX < gapY) shift(a, b, (gapX / 2) * (x < 0 ? -1 : 1), 0);
        else shift(a, b, 0, (gapY / 2) * (y < 0 ? -1 : 1));
      }
    }
    if (!moved) return;
  }
}

function shift(
  a: { dx: number; dy: number },
  b: { dx: number; dy: number },
  x: number,
  y: number,
): void {
  const limit = (value: number) => Math.min(Math.max(value, -APART_LIMIT_PX), APART_LIMIT_PX);
  a.dx = limit(a.dx - x);
  a.dy = limit(a.dy - y);
  b.dx = limit(b.dx + x);
  b.dy = limit(b.dy + y);
}

/** The counter under a world point, or null. The last counter in the list is on top. */
export function counterAt(
  counters: readonly CounterSprite[],
  level: DetailLevel,
  pixelsPerHex: number,
  point: { x: number; y: number },
): CounterSprite | null {
  const unit = level === 'far' ? 1 / pixelsPerHex : 1;
  for (let i = counters.length - 1; i >= 0; i--) {
    const c = counters[i]!;
    if (c.blank) continue;
    const half = (c.size * unit) / 2;
    if (
      Math.abs(point.x - c.x - c.dx * unit) <= half &&
      Math.abs(point.y - c.y - c.dy * unit) <= half
    ) {
      return c;
    }
  }
  return null;
}
