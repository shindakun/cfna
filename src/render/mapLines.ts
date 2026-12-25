/** Rivers, the canal, escarpments, railways, roads and tracks: one mesh, one draw call. */
import type { BufferGeometry, Mesh, ShaderMaterial } from 'three';
import {
  DIRECTIONS,
  type Direction,
  type TheatreMap,
  hasHexside,
  indexToOffset,
  neighbourIndex,
} from '../engine/index';
import { type Point, directionVector, hexCorner, hexToWorld } from './geometry';
import { RibbonBuilder, type RibbonSample, curve, middle } from './ribbon';
import { LayerOrder, type SharedUniforms, createLayerMaterial, createLayerMesh } from './uniforms';

const Style = { River: 0, Canal: 1, Escarpment: 2, PlainEscarpment: 3, Rail: 4, Road: 5, Track: 6 };

/** Escarpment teeth on half a hexside. A whole number keeps the marks continuous. */
const TEETH = 2;
const TIES = 6;
const TRACK_DASHES = 5;
/** Distance between a road and a railway that cross the same hexside, in hex widths. */
const RAIL_SHIFT = 0.13;

const VERTEX = /* glsl */ `
in vec2 aAt;
in vec2 aNormal;
in vec4 aParam;   // side, phase, shift, style
uniform float uPx;
flat out int vStyle;
out float vAcross;   // CSS pixels from the middle of the line
out float vPhase;
flat out float vHalf;
void main() {
  int style = int(aParam.w + 0.5);
  float halfWidth =
    style == 0 ? clamp(uPx * 0.055, 0.7, 5.0) :
    style == 1 ? clamp(uPx * 0.045, 0.8, 4.0) :
    style <= 3 ? clamp(uPx * 0.10, 1.4, 10.0) :
    style == 4 ? clamp(uPx * 0.05, 0.9, 5.0) :
    style == 5 ? clamp(uPx * 0.036, 0.65, 3.4) :
                 clamp(uPx * 0.022, 0.5, 2.0);
  float extent = halfWidth + 1.0;
  vec2 at = aAt + aNormal * (aParam.x * extent / uPx + aParam.z);
  vStyle = style;
  vAcross = aParam.x * extent;
  vPhase = aParam.y;
  vHalf = halfWidth;
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
flat in int vStyle;
in float vAcross;
in float vPhase;
flat in float vHalf;
uniform float uPx;
uniform float uDpr;
out vec4 outColour;

float inside(float distance) { return clamp(0.5 - distance * uDpr, 0.0, 1.0); }

void main() {
  float across = abs(vAcross);
  float phasePx = max(fwidth(vPhase), 0.00001);   // phase in one device pixel
  float body = inside(across - vHalf);
  vec3 colour;
  float alpha = body;
  if (vStyle == 0) {
    float bank = clamp(vHalf * 0.3, 0.0, 1.0);
    colour = mix(vec3(0.17, 0.38, 0.49), vec3(0.44, 0.68, 0.76), inside(across - vHalf + bank) * smoothstep(8.0, 20.0, uPx));
  } else if (vStyle == 1) {
    float bank = clamp(vHalf * 0.45, 0.0, 1.6);
    colour = mix(vec3(0.13, 0.25, 0.33), vec3(0.62, 0.84, 0.90), inside(across - vHalf + bank) * smoothstep(5.0, 14.0, uPx));
  } else if (vStyle <= 3) {
    // A crest line, and teeth that point down to the low ground.
    colour = vec3(0.35, 0.19, 0.09);
    float crest = inside(across - clamp(uPx * 0.014, 0.55, 1.5));
    float saw = abs(fract(vPhase) - 0.5) * 2.0;   // 0 in the middle of a tooth
    float reach = clamp(vAcross / vHalf, 0.0, 1.0);
    float tooth = clamp(((1.0 - reach) * 0.62 - saw) / (2.0 * phasePx) + 0.5, 0.0, 1.0);
    tooth *= step(0.0, vAcross) * step(reach, 0.999) * smoothstep(9.0, 18.0, uPx);
    if (vStyle == 3) tooth = 0.0;
    alpha = max(crest * mix(0.25, 0.95, smoothstep(5.0, 18.0, uPx)), tooth * 0.85);
  } else if (vStyle == 4) {
    colour = vec3(0.10, 0.09, 0.09);
    float line = inside(across - clamp(uPx * 0.012, 0.6, 1.4));
    float tie = abs(fract(vPhase) - 0.5);
    float ties = clamp((0.09 - tie) / phasePx + 0.5, 0.0, 1.0) * smoothstep(14.0, 24.0, uPx);
    alpha = max(line, ties * body);
  } else if (vStyle == 5) {
    float edge = clamp(vHalf * 0.38, 0.0, 1.0);
    colour = mix(vec3(0.27, 0.12, 0.08), vec3(0.86, 0.33, 0.20), inside(across - vHalf + edge) * smoothstep(6.0, 16.0, uPx));
    colour = mix(vec3(0.55, 0.16, 0.10), colour, smoothstep(5.0, 14.0, uPx));
  } else {
    colour = vec3(0.35, 0.20, 0.12);
    float dash = abs(fract(vPhase) - 0.5);
    alpha *= clamp((0.3 - dash) / phasePx + 0.5, 0.0, 1.0);
  }
  if (alpha <= 0.0) discard;
  outColour = vec4(colour * alpha, alpha);
}`;

interface Edge {
  readonly ends: readonly [Point, Point];
  readonly middle: Point;
  /** Unit vector to the low side. Null when the data does not show which side is low. */
  readonly low: Point | null;
}
interface Corner {
  readonly at: Point;
  readonly edges: Edge[];
}

/** Hex corners lie on a grid of half columns and thirds of a row step. */
function cornerKey({ x, y }: Point): string {
  return `${Math.round(x * 2)},${Math.round(y * 2 * Math.sqrt(3))}`;
}

/** Mean elevation band of a hex and its neighbours. It decides when two bands are equal. */
function ringMean(map: TheatreMap, index: number): number {
  let sum = map.elevation[index]! * 2;
  let count = 2;
  for (const direction of DIRECTIONS) {
    const other = neighbourIndex(map, index, direction);
    if (other < 0) continue;
    sum += map.elevation[other]!;
    count += 1;
  }
  return sum / count;
}

/** The low side of an escarpment hexside: 1 is the neighbour, -1 is the hex, 0 is unknown. */
export function lowSide(map: TheatreMap, index: number, direction: Direction): -1 | 0 | 1 {
  const other = neighbourIndex(map, index, direction);
  if (other < 0) return 0;
  const step = map.elevation[index]! - map.elevation[other]!;
  const slope = step !== 0 ? step : ringMean(map, index) - ringMean(map, other);
  return slope > 0 ? 1 : slope < 0 ? -1 : 0;
}

/** The corners of all hexsides of a layer, with the hexsides that meet there. */
export function cornerGraph(
  map: TheatreMap,
  layer: 'escarpment' | 'watercourse',
): Map<string, Corner> {
  const corners = new Map<string, Corner>();
  map[layer].forEach((bits, index) => {
    // Directions 0 to 2 visit each inner hexside one time.
    for (const direction of [0, 1, 2] as const) {
      if (!((bits >> direction) & 1)) continue;
      const hex = indexToOffset(map, index);
      const a = hexCorner(hex, direction);
      const b = hexCorner(hex, direction + 1);
      const side = layer === 'escarpment' ? lowSide(map, index, direction) : 0;
      const to = directionVector(direction);
      const low = side === 0 ? null : { x: to.x * side, y: to.y * side };
      const edge: Edge = { ends: [a, b], middle: middle(a, b), low };
      for (const at of [a, b]) {
        const key = cornerKey(at);
        const corner = corners.get(key);
        if (corner) corner.edges.push(edge);
        else corners.set(key, { at, edges: [edge] });
      }
    }
  });
  return corners;
}

/** Corners of the watercourse that joins Port Said and Suez: the canal. */
function canalCorners(corners: Map<string, Corner>, ends: readonly Point[]): Set<string> {
  const byEdge = new Map<Edge, string[]>();
  for (const [key, corner] of corners) {
    for (const edge of corner.edges) byEdge.set(edge, [...(byEdge.get(edge) ?? []), key]);
  }
  const seen = new Set<string>();
  for (const start of corners.keys()) {
    if (seen.has(start)) continue;
    const part = new Set([start]);
    for (const key of part) {
      seen.add(key);
      for (const edge of corners.get(key)!.edges) byEdge.get(edge)!.forEach((k) => part.add(k));
    }
    const touches = (end: Point) =>
      [...part].some((key) => {
        const { at } = corners.get(key)!;
        return Math.hypot(at.x - end.x, at.y - end.y) < 2.5;
      });
    if (ends.length === 2 && ends.every(touches)) return part;
  }
  return new Set();
}

/** Passes of the smoothing filter, and the largest distance from the hexside in hex widths. */
const RIVER_SMOOTH = { passes: 4, reach: 0.3 } as const;
const CANAL_SMOOTH = { passes: 40, reach: 0.55 } as const;

/** Lines of corners from one end or junction to the next. A closed line has its start two times. */
export function watercourseChains(corners: ReadonlyMap<string, Corner>): string[][] {
  const seen = new Set<Edge>();
  const walk = (start: string, first: Edge): string[] => {
    const chain = [start];
    let edge: Edge | undefined = first;
    while (edge) {
      seen.add(edge);
      const [a, b] = edge.ends.map(cornerKey) as [string, string];
      const next: string = a === chain.at(-1) ? b : a;
      chain.push(next);
      const { edges } = corners.get(next)!;
      edge = edges.length === 2 ? edges.find((other) => !seen.has(other)) : undefined;
    }
    return chain;
  };
  const chains: string[][] = [];
  const visit = (isStart: (corner: Corner) => boolean) => {
    for (const [key, corner] of corners) {
      if (!isStart(corner)) continue;
      for (const edge of corner.edges) if (!seen.has(edge)) chains.push(walk(key, edge));
    }
  };
  visit((corner) => corner.edges.length !== 2);
  // Only closed lines remain.
  visit(() => true);
  return chains;
}

/**
 * Makes a hexside line smooth. The two ends stay. Each point stays inside `reach` of its place on
 * the hexsides, so the line still shows which hexsides it follows.
 */
export function smoothLine(
  points: readonly Point[],
  { passes, reach }: { readonly passes: number; readonly reach: number },
): Point[] {
  // The middle of a hexside is on the smooth line already, so it takes part.
  const base = points.flatMap((p, i) => (i === 0 ? [p] : [middle(points[i - 1]!, p), p]));
  let line = base;
  for (let pass = 0; pass < passes; pass++) {
    line = line.map((p, i) => {
      const a = line[i - 1];
      const b = line[i + 1];
      if (!a || !b) return p;
      const x = (a.x + 2 * p.x + b.x) / 4;
      const y = (a.y + 2 * p.y + b.y) / 4;
      const home = base[i]!;
      const distance = Math.hypot(x - home.x, y - home.y);
      const pull = distance > reach ? reach / distance : 1;
      return { x: home.x + (x - home.x) * pull, y: home.y + (y - home.y) * pull };
    });
  }
  return line;
}

function addWatercourses(
  builder: RibbonBuilder,
  corners: Map<string, Corner>,
  canal: ReadonlySet<string>,
): void {
  for (const chain of watercourseChains(corners)) {
    const isCanal = chain.every((key) => canal.has(key));
    const points = chain.map((key) => corners.get(key)!.at);
    const line = smoothLine(points, isCanal ? CANAL_SMOOTH : RIVER_SMOOTH);
    const samples = line.map((p, i): RibbonSample => {
      const a = line[i - 1] ?? p;
      const b = line[i + 1] ?? p;
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { ...p, nx: -(b.y - a.y) / length, ny: (b.x - a.x) / length, phase: i / 2, extra: 0 };
    });
    builder.add(samples, isCanal ? Style.Canal : Style.River);
  }
}

function addHexsideLines(
  builder: RibbonBuilder,
  corners: Map<string, Corner>,
  styleOf: (edge: Edge) => number,
  teeth: number,
): void {
  for (const { at, edges } of corners.values()) {
    const [first, second] = edges;
    // Two hexsides make one smooth curve. Other counts make straight lines to the corner.
    const parts =
      edges.length === 2 && first && second
        ? [
            { from: first.middle, to: second.middle, edge: first, start: 0, end: 0.5 },
            { from: first.middle, to: second.middle, edge: second, start: 0.5, end: 1 },
          ]
        : edges.map((edge) => ({ from: edge.middle, to: at, edge, start: 0, end: 1 }));
    for (const { from, to, edge, start, end } of parts) {
      const control = edges.length === 2 ? at : middle(from, to);
      const marks = { phase: (t: number) => (teeth * (t - start)) / (end - start) };
      const samples = curve(from, control, to, { steps: 4, from: start, to: end, ...marks });
      const mid = samples[2]!;
      // The side with teeth is the left side. Turn the ribbon when the low side is the right side.
      const turn = edge.low && mid.nx * edge.low.x + mid.ny * edge.low.y < 0 ? -1 : 1;
      builder.add(
        samples.map((s) => ({ ...s, nx: s.nx * turn, ny: s.ny * turn })),
        styleOf(edge),
      );
    }
  }
}

/** A fixed normal for each side, to the south, so that a railway stays on one side of its road. */
function sideNormal(direction: number): Point {
  const to = directionVector(direction % 3);
  return direction % 3 === 2 ? { x: -to.y, y: to.x } : { x: to.y, y: -to.x };
}

function addTransport(
  builder: RibbonBuilder,
  map: TheatreMap,
  layer: 'road' | 'track' | 'rail',
  style: number,
  marks: number,
): void {
  map[layer].forEach((bits, index) => {
    if (bits === 0) return;
    const centre = hexToWorld(indexToOffset(map, index));
    const sides = DIRECTIONS.filter((d) => (bits >> d) & 1);
    const edge = (d: number): Point => {
      const to = directionVector(d);
      return { x: centre.x + to.x / 2, y: centre.y + to.y / 2 };
    };
    /** The shift at a side, along the normal of the curve there. */
    const shift = (d: Direction, nx: number, ny: number): number => {
      if (layer !== 'rail' || !hasHexside(map, 'road', index, d)) return 0;
      const fixed = sideNormal(d);
      return Math.sign(nx * fixed.x + ny * fixed.y) * RAIL_SHIFT;
    };
    const emit = (from: Direction, to: Direction | null) => {
      const a = edge(from);
      const b = to === null ? centre : edge(to);
      const control = to === null ? middle(a, b) : centre;
      // A line that stops at the centre has half the length and half the marks.
      const length = to === null ? marks / 2 : marks;
      const plain = curve(a, control, b, { steps: 8, phase: (t) => t * length });
      const first = plain[0]!;
      const last = plain.at(-1)!;
      const start = shift(from, first.nx, first.ny);
      const end = to === null ? 0 : shift(to, last.nx, last.ny);
      const n = plain.length - 1;
      builder.add(
        plain.map((s, i) => ({ ...s, extra: start + ((end - start) * i) / n })),
        style,
      );
    };
    const [first, second] = sides;
    if (sides.length === 2 && first !== undefined && second !== undefined) emit(first, second);
    else sides.forEach((side) => emit(side, null));
  });
}

export function buildMapLines(map: TheatreMap, canalEnds: readonly Point[]): RibbonBuilder {
  const builder = new RibbonBuilder();
  const water = cornerGraph(map, 'watercourse');
  const canal = canalCorners(water, canalEnds);
  addWatercourses(builder, water, canal);
  addHexsideLines(
    builder,
    cornerGraph(map, 'escarpment'),
    (edge) => (edge.low ? Style.Escarpment : Style.PlainEscarpment),
    TEETH,
  );
  addTransport(builder, map, 'track', Style.Track, TRACK_DASHES);
  addTransport(builder, map, 'rail', Style.Rail, TIES);
  addTransport(builder, map, 'road', Style.Road, 1);
  return builder;
}

export function createMapLines(
  map: TheatreMap,
  canalEnds: readonly Point[],
  shared: SharedUniforms,
): Mesh<BufferGeometry, ShaderMaterial> {
  const geometry = buildMapLines(map, canalEnds).build();
  return createLayerMesh(geometry, createLineMaterial(shared), LayerOrder.Lines);
}

export function createLineMaterial(shared: SharedUniforms): ShaderMaterial {
  return createLayerMaterial(shared, {}, VERTEX, FRAGMENT);
}
