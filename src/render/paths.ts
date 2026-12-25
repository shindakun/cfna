/** Planned paths with arrow heads, and the ring round the selected hex. */
import { BufferGeometry, type Mesh, type ShaderMaterial } from 'three';
import type { HexRef, PathOverlay } from './api';
import { CORNER_RADIUS, type Point, hexCorner, hexToWorld } from './geometry';
import { PATH_STYLES, rgb } from './palette';
import { RibbonBuilder, type RibbonSample, curve, middle } from './ribbon';
import { LayerOrder, type SharedUniforms, createLayerMaterial, createLayerMesh } from './uniforms';

const STYLE_IDS = { move: 0, attack: 1, supply: 2, preview: 3 } as const;
const RING_STYLE = 4;
const CURSOR_STYLE = 5;
const HEAD = 10;
/** The cursor stays this large at far zoom, in CSS pixels from its centre to a corner. */
const CURSOR_MIN_PX = 13;
/** A path starts at the edge of the counter, so that the counter stays legible. */
const START_GAP = 0.36;
/** The arrow point stops at the edge of a counter in the last hex. */
const END_GAP = 0.36;

const VERTEX = /* glsl */ `
in vec2 aAt;
in vec2 aNormal;
in vec4 aParam;   // side, phase, pull or along, style
uniform float uPx;
flat out int vStyle;
flat out float vHalf;
out vec2 vLocal;   // CSS pixels: across, along
out float vHead;
void main() {
  int style = int(aParam.w + 0.5);
  bool head = style >= ${HEAD};
  if (head) style -= ${HEAD};
  float halfWidth =
    style == 1 ? clamp(uPx * 0.055, 2.0, 5.0) :
    style == 4 ? clamp(uPx * 0.03, 1.4, 3.0) :
    style == 5 ? clamp(uPx * 0.05, 2.0, 4.0) :
                 clamp(uPx * 0.04, 1.6, 3.6);
  float headSize = halfWidth * 3.4 + 2.0;
  vec2 tangent = vec2(aNormal.y, -aNormal.x);
  vec2 at = aAt;
  if (head) {
    vLocal = vec2(aParam.x, aParam.z) * headSize;
    // The point of the arrow is at the end of the path.
    at += (aNormal * vLocal.x + tangent * (vLocal.y - headSize * 0.8)) / uPx;
  } else {
    float extent = halfWidth + 2.5;
    vLocal = vec2(aParam.x * extent, aParam.y * uPx);
    at += (aNormal * vLocal.x - tangent * aParam.z * headSize * 1.1) / uPx;
  }
  vStyle = style;
  vHalf = halfWidth;
  vHead = head ? headSize : 0.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
flat in int vStyle;
flat in float vHalf;
in vec2 vLocal;
in float vHead;
uniform float uDpr;
uniform vec3 uCore[6];
uniform vec3 uCasing[6];
out vec4 outColour;

float inside(float distance) { return clamp(0.5 - distance * uDpr, 0.0, 1.0); }

void main() {
  float d;
  if (vHead > 0.0) {
    // A triangle: the point at +0.8, the base at -0.7.
    vec2 p = vec2(abs(vLocal.x), vLocal.y) / vHead;
    d = max(dot(p - vec2(0.0, 0.8), normalize(vec2(1.5, 0.72))), -0.7 - p.y) * vHead + 1.0;
  } else {
    d = abs(vLocal.x) - vHalf;
    if (vStyle == 2) {
      // Long dashes.
      float along = abs(mod(vLocal.y, 18.0) - 9.0);
      d = max(d, along - 5.6);
    } else if (vStyle == 3) {
      // Round dots.
      d = length(vec2(vLocal.x, mod(vLocal.y, 11.0) - 5.5)) - vHalf;
    }
  }
  float core = inside(d);
  float casing = inside(d - (vStyle == ${CURSOR_STYLE} ? 2.2 : 1.4));
  if (casing <= 0.0) discard;
  outColour = vec4(mix(uCasing[vStyle], uCore[vStyle], core) * casing, casing);
}`;

function addPath(builder: RibbonBuilder, path: PathOverlay): void {
  const points = path.hexes.map(hexToWorld);
  if (points.length < 2) return;
  const style = STYLE_IDS[path.style];
  const samples: RibbonSample[] = [];
  let travelled = 0;
  const append = (part: RibbonSample[]) => {
    for (const s of part) {
      const last = samples.at(-1);
      const step = last ? Math.hypot(s.x - last.x, s.y - last.y) : 0;
      if (last && step < 1e-6) continue;
      travelled += step;
      samples.push({ ...s, phase: travelled });
    }
  };
  const straight = (a: Point, b: Point) => curve(a, middle(a, b), b, { steps: 1 });
  const toward = (a: Point, b: Point, distance: number): Point => {
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return {
      x: a.x + ((b.x - a.x) * distance) / length,
      y: a.y + ((b.y - a.y) * distance) / length,
    };
  };
  const last = points.length - 1;
  const end = toward(points[last]!, points[last - 1]!, END_GAP);
  let from = toward(points[0]!, points[1]!, START_GAP);
  for (let i = 1; i < last; i++) {
    const enter = middle(points[i - 1]!, points[i]!);
    const leave = middle(points[i]!, points[i + 1]!);
    append(straight(from, enter));
    append(curve(enter, points[i]!, leave, { steps: 8 }));
    from = leave;
  }
  append(straight(from, end));

  const tip = samples.at(-1)!;
  // The line stops under the arrow head.
  samples[samples.length - 1] = { ...tip, extra: 1 };
  builder.add(samples, style);
  builder.add(
    [
      { ...tip, extra: -1 },
      { ...tip, extra: 1 },
    ],
    style + HEAD,
  );
}

export function buildPaths(paths: readonly PathOverlay[]): RibbonBuilder {
  const builder = new RibbonBuilder();
  for (const path of paths) addPath(builder, path);
  return builder;
}

export function buildRing(hex: HexRef): RibbonBuilder {
  const builder = new RibbonBuilder();
  const centre = hexToWorld(hex);
  const samples = Array.from({ length: 7 }, (_, i) => {
    const corner = hexCorner(hex, i);
    // A normal of length 2 / sqrt(3) gives the ring a constant width at its corners.
    return {
      x: centre.x + (corner.x - centre.x) * 0.97,
      y: centre.y + (corner.y - centre.y) * 0.97,
      nx: (corner.x - centre.x) * 2,
      ny: (corner.y - centre.y) * 2,
      phase: 0,
      extra: 0,
    };
  });
  builder.add(samples, RING_STYLE);
  return builder;
}

/** How much larger than its hex the cursor is at a zoom. */
export function cursorScale(pixelsPerHex: number): number {
  return Math.max(1.05, CURSOR_MIN_PX / (pixelsPerHex * CORNER_RADIUS));
}

/** The keyboard cursor: a bracket at each corner of the hex. The selection ring is a full line. */
export function buildCursor(hex: HexRef, scale: number): RibbonBuilder {
  const builder = new RibbonBuilder();
  const centre = hexToWorld(hex);
  const corner = (i: number): Point => {
    const at = hexCorner(hex, i);
    return {
      x: centre.x + (at.x - centre.x) * scale,
      y: centre.y + (at.y - centre.y) * scale,
    };
  };
  const mix = (a: Point, b: Point, t: number): Point => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  for (let i = 0; i < 6; i++) {
    const at = corner(i);
    const normal = {
      nx: (2 * (at.x - centre.x)) / scale,
      ny: (2 * (at.y - centre.y)) / scale,
      phase: 0,
      extra: 0,
    };
    const arm = (other: Point) => {
      const end = mix(at, other, 0.27);
      const middlePoint = middle(at, other);
      const length = Math.hypot(middlePoint.x - centre.x, middlePoint.y - centre.y);
      return {
        ...end,
        nx: (middlePoint.x - centre.x) / length,
        ny: (middlePoint.y - centre.y) / length,
        phase: 0,
        extra: 0,
      };
    };
    builder.add([arm(corner(i + 5)), { ...at, ...normal }, arm(corner(i + 1))], CURSOR_STYLE);
  }
  return builder;
}

/** A layer of ribbons that the app can change at any time. */
export class PathLayer {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;

  constructor(shared: SharedUniforms, order: number = LayerOrder.Paths) {
    const styles = [
      ...Object.keys(STYLE_IDS).map((key) => PATH_STYLES[key as keyof typeof STYLE_IDS]),
      { core: '#ffd21f', casing: '#1d1712' },
      { core: '#ffffff', casing: '#0b2f6b' },
    ];
    const material = createLayerMaterial(
      shared,
      {
        uCore: { value: styles.flatMap((s) => [...rgb(s.core)]) },
        uCasing: { value: styles.flatMap((s) => [...rgb(s.casing)]) },
      },
      VERTEX,
      FRAGMENT,
    );
    this.mesh = createLayerMesh(new BufferGeometry(), material, order);
    this.mesh.visible = false;
  }

  set(builder: RibbonBuilder): void {
    this.mesh.geometry.dispose();
    this.mesh.visible = !builder.empty;
    if (!builder.empty) this.mesh.geometry = builder.build();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
