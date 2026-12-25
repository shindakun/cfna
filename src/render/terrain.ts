/**
 * The terrain layer: one rectangle and one shader. The shader finds the hex of each pixel, so
 * 29,283 hexes cost two triangles. See docs/rules/13-map-view.md section 3.
 */
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Mesh,
  RepeatWrapping,
  RGBAFormat,
  type ShaderMaterial,
  Vector2,
  Vector4,
} from 'three';
import { TERRAIN_COUNT, type Terrain, type TheatreMap } from '../engine/index';
import type { HexRef, OverlayKind } from './api';
import { NOISE_SIZE, buildFields, buildNoise } from './fields';

import { INK, SEA_DEEP, SEA_SHALLOW, TERRAIN_COLOURS, rgb } from './palette';
import { TILE_WORLD, createPatternTexture } from './patterns';
import { LayerOrder, type SharedUniforms, createLayerMaterial, createLayerMesh } from './uniforms';

const OVERLAY_IDS: Readonly<Record<OverlayKind, number>> = {
  none: 0,
  control: 1,
  supply: 2,
  'air-range': 3,
  weather: 4,
};

const VERTEX = /* glsl */ `
out vec2 vWorld;
void main() {
  vWorld = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
in vec2 vWorld;
out vec4 outColour;

uniform float uPx;
uniform float uDpr;
uniform vec4 uBounds;     // minX, minY, maxX, maxY
uniform vec2 uGrid;       // columns, rows
uniform vec3 uTerrain[${TERRAIN_COUNT}];
uniform vec3 uSeaShallow;
uniform vec3 uSeaDeep;
uniform vec3 uInk;
uniform int uOverlay;
uniform bool uHasHighlight;
uniform sampler2D uHexes;   // r terrain, g overlay value, b highlight
uniform sampler2D uFields;
uniform sampler2D uNoise;
uniform sampler2DArray uPatterns;

const float ROW = 0.8660254;
const vec2 AXIS_0 = vec2(1.0, 0.0);
const vec2 AXIS_1 = vec2(0.5, ROW);
const vec2 AXIS_2 = vec2(-0.5, ROW);

// Centre of the hex that contains a point.
vec2 hexCentre(vec2 p) {
  float r = -p.y / ROW;
  float q = p.x - r * 0.5;
  float s = -q - r;
  vec3 whole = floor(vec3(q, r, s) + 0.5);
  vec3 error = abs(whole - vec3(q, r, s));
  if (error.x > error.y && error.x > error.z) whole.x = -whole.y - whole.z;
  else if (error.y > error.z) whole.y = -whole.x - whole.z;
  return vec2(whole.x + whole.y * 0.5, -whole.y * ROW);
}

ivec2 hexCell(vec2 centre) {
  float row = floor(-centre.y / ROW + 0.5);
  float col = floor(centre.x - 0.5 * mod(row, 2.0) + 0.5);
  return ivec2(clamp(vec2(col, row), vec2(0.0), uGrid - 1.0));
}

// The centre of the second nearest neighbour, and the distance to its shared side in z.
vec3 secondSide(vec2 p, vec2 centre) {
  vec2 d = p - centre;
  vec3 along = vec3(dot(d, AXIS_0), dot(d, AXIS_1), dot(d, AXIS_2));
  vec3 size = abs(along);
  float largest = max(size.x, max(size.y, size.z));
  if (size.x == largest) size.x = -1.0;
  else if (size.y == largest) size.y = -1.0;
  else size.z = -1.0;
  if (size.x > size.y && size.x > size.z) return vec3(centre + sign(along.x) * AXIS_0, 0.5 - size.x);
  if (size.y > size.z) return vec3(centre + sign(along.y) * AXIS_1, 0.5 - size.y);
  return vec3(centre + sign(along.z) * AXIS_2, 0.5 - size.z);
}

// The centre of the nearest neighbour, and the distance to the shared side in z.
vec3 nearestSide(vec2 p, vec2 centre) {
  vec2 d = p - centre;
  vec3 along = vec3(dot(d, AXIS_0), dot(d, AXIS_1), dot(d, AXIS_2));
  vec3 size = abs(along);
  if (size.x > size.y && size.x > size.z) return vec3(centre + sign(along.x) * AXIS_0, 0.5 - size.x);
  if (size.y > size.z) return vec3(centre + sign(along.y) * AXIS_1, 0.5 - size.y);
  return vec3(centre + sign(along.z) * AXIS_2, 0.5 - size.z);
}

vec4 hexAt(ivec2 cell) { return floor(texelFetch(uHexes, cell, 0) * 255.0 + 0.5); }

// A sea hex can hold a strip of land beside the shore. It has the coast colour.
int landClass(vec4 hex) { return int(max(hex.r, 1.0)); }

float stripes(float phase, float duty) {
  float width = fwidth(phase);
  float wave = abs(fract(phase) - 0.5) * 2.0;
  return smoothstep(1.0 - duty - width, 1.0 - duty + width, wave);
}

// Colour in rgb and strength in a. The marks differ, so that colour is not the only signal.
vec4 overlayTint(float value, vec2 p) {
  float px = uPx * 0.06;
  float up = stripes((p.x + p.y) * 1.5, 0.3);
  float down = stripes((p.x - p.y) * 1.5, 0.3);
  vec2 dotCell = fract(vec2(p.x * 2.0, p.y * 2.0)) - 0.5;
  float dots = 1.0 - smoothstep(0.16, 0.22, length(dotCell));
  if (value < 0.5) return vec4(0.0);
  if (uOverlay == 1) {
    if (value < 1.5) return vec4(0.27, 0.33, 0.38, 0.36 + 0.26 * up);
    return vec4(0.72, 0.24, 0.13, 0.30 + 0.24 * dots);
  }
  if (uOverlay == 2) {
    // Supply level: poor is red with dense marks, full is green with none.
    float level = value / 255.0;
    vec3 colour = level < 0.5
      ? mix(vec3(0.76, 0.16, 0.10), vec3(0.90, 0.66, 0.14), level * 2.0)
      : mix(vec3(0.90, 0.66, 0.14), vec3(0.12, 0.50, 0.28), level * 2.0 - 1.0);
    return vec4(colour, 0.40 + 0.35 * up * (1.0 - smoothstep(0.3, 0.7, level)));
  }
  if (uOverlay == 3) return vec4(0.13, 0.33, 0.62, 0.20 + 0.32 * value / 255.0 + 0.12 * down);
  // Weather: 1 hot, 2 sandstorm, 3 rain.
  if (value < 1.5) return vec4(0.93, 0.45, 0.10, 0.28 + 0.2 * dots);
  if (value < 2.5) return vec4(0.55, 0.33, 0.12, 0.40 + 0.3 * stripes(p.y * 2.0 + 0.15 * sin(p.x * 5.0), 0.35));
  return vec4(0.16, 0.30, 0.52, 0.34 + 0.32 * stripes(p.x * 2.4 + p.y * 0.8, 0.3));
}

void main() {
  vec2 p = vWorld;
  vec2 low = uBounds.xy;
  vec2 high = uBounds.zw;
  float hairline = 1.0 / (uPx * uDpr);   // one device pixel in world units

  vec4 noiseBroad = texture(uNoise, p * 0.021);
  vec4 noiseFine = texture(uNoise, p * 0.083 + 0.37);
  vec2 bend = (noiseBroad.rg - 0.5) * 0.34 + (noiseFine.rg - 0.5) * 0.17;

  // Shore, relief and sea depth.
  vec2 uv = vec2(p.x - low.x, high.y - p.y) / (high - low);
  vec2 uvBent = vec2(p.x + bend.x - low.x, high.y - p.y - bend.y) / (high - low);
  vec4 bent = texture(uFields, uvBent);
  float shore = bent.r - 0.5;
  float shoreWidth = max(fwidth(shore), 0.0005);
  float land = clamp(shore / shoreWidth + 0.5, 0.0, 1.0);

  // Terrain class. The borders bend a little and blend over a short distance.
  vec2 q = p + bend * 0.8;
  vec2 centre = hexCentre(q);
  vec3 side = nearestSide(q, centre);
  vec4 here = hexAt(hexCell(centre));
  vec4 there = hexAt(hexCell(side.xy));
  int classHere = landClass(here);
  int classThere = landClass(there);
  float soft = mix(0.42, 0.2, smoothstep(6.0, 16.0, uPx));
  // Three hexes meet at a corner, so three colours blend.
  vec3 side2 = secondSide(q, centre);
  int classThird = landClass(hexAt(hexCell(side2.xy)));
  float weight1 = 1.0 - smoothstep(0.0, soft, side.z);
  float weight2 = 1.0 - smoothstep(0.0, soft, side2.z);
  vec3 ground = (uTerrain[classHere] + uTerrain[classThere] * weight1 + uTerrain[classThird] * weight2)
    / (1.0 + weight1 + weight2);

  // Mottle and relief. High ground is a little darker and redder.
  ground *= 0.965 + 0.09 * (noiseBroad.b - 0.15);
  ground *= mix(vec3(1.0), vec3(0.94, 0.89, 0.83), smoothstep(0.35, 0.9, bent.b));
  float light = (texture(uFields, uv).g - 0.502) * 2.0;
  ground *= light > 0.0 ? 1.0 + 0.24 * light : 1.0 + 0.52 * light;

  // Pattern marks fade in with the zoom.
  float marks = smoothstep(15.0, 34.0, uPx);
  float ink = texture(uPatterns, vec3(p.x, -p.y, 0.0) * ${(1 / TILE_WORLD).toFixed(6)} + vec3(0.0, 0.0, float(classHere))).r;
  float same = classHere == classThere ? 1.0 : smoothstep(0.03, 0.2, side.z);
  vec3 markColour = ground * vec3(0.52, 0.46, 0.40);
  if (classHere == ${10} || classHere == ${12}) markColour = ground * vec3(0.40, 0.56, 0.34);
  ground = mix(ground, markColour, ink * marks * same * 0.62);

  // Sea: a tint by distance from land, and thin lines that follow the shore.
  float depth = smoothstep(0.0, 1.0, bent.a);
  vec3 sea = mix(uSeaShallow, uSeaDeep, depth);
  sea *= 0.985 + 0.05 * (noiseBroad.b - 0.2);
  float reach = clamp(-shore * 2.0, 0.0, 1.0);
  float ring = reach * 4.0;
  float ringWidth = max(fwidth(ring), 0.0001);
  float ringLine = 1.0 - smoothstep(0.0, 1.0, abs(fract(ring) - 0.5) / ringWidth - 0.1);
  sea = mix(sea, sea * vec3(0.72, 0.80, 0.84), ringLine * (1.0 - reach) * 0.55 * smoothstep(6.0, 16.0, uPx) * step(0.03, reach) * step(reach, 0.97));

  vec3 colour = mix(sea, ground, land);
  float shorePx = abs(shore) / shoreWidth / uDpr;
  float shoreLine = 1.0 - smoothstep(0.35, 1.15 + 0.012 * uPx, shorePx);
  colour = mix(colour, vec3(0.20, 0.29, 0.33), shoreLine * mix(0.55, 0.8, smoothstep(3.0, 12.0, uPx)));

  // Paper grain.
  colour *= 0.985 + 0.03 * texture(uNoise, p * 0.31).a;

  // Exact hex: overlay, highlight and grid.
  vec2 cellCentre = hexCentre(p);
  vec3 cellSide = nearestSide(p, cellCentre);
  if (uOverlay != 0 || uHasHighlight) {
    vec4 hex = hexAt(hexCell(cellCentre));
    vec4 next = hexAt(hexCell(cellSide.xy));
    float edgePx = cellSide.z * uPx;
    if (uOverlay != 0) {
      vec4 tint = overlayTint(hex.g, p);
      colour = mix(colour, tint.rgb, tint.a);
      // Control and weather have areas. Air range has one outer limit. Supply has no line.
      bool border = uOverlay == 3 ? (hex.g > 0.0) != (next.g > 0.0) : uOverlay != 2 && hex.g != next.g;
      if (border) {
        float line = 1.0 - smoothstep(1.0, 1.0 + 1.0 / uDpr, edgePx);
        colour = mix(colour, mix(uInk, tint.rgb * 0.6, step(0.5, hex.g)), line * 0.75);
      }
    }
    if (uHasHighlight) {
      if (hex.b > 0.5) colour = mix(colour, vec3(1.0, 0.96, 0.66), 0.42);
      if (hex.b != next.b) {
        float width = clamp(uPx * 0.045, 1.0, 3.0);
        float line = 1.0 - smoothstep(width - 0.5 / uDpr, width + 0.5 / uDpr, edgePx);
        colour = mix(colour, hex.b > 0.5 ? vec3(0.10, 0.27, 0.55) : vec3(1.0), line * 0.92);
      }
    }
  }
  float gridHalf = 0.5 * max(1.0 / uDpr, 0.009 * uPx);
  float gridLine = 1.0 - smoothstep(gridHalf - 0.5 / uDpr, gridHalf + 0.5 / uDpr, cellSide.z * uPx);
  float gridFade = smoothstep(9.0, 26.0, uPx);
  colour = mix(colour, mix(vec3(0.17, 0.33, 0.40), uInk, land), gridLine * gridFade * mix(0.22, 0.34, land));

  // Neat line round the map.
  vec2 inside = min(p - low, high - p);
  float edge = min(inside.x, inside.y) * uPx;
  float rim = 0.5 / uDpr;
  colour = mix(colour, uInk, 1.0 - smoothstep(1.0 - rim, 1.0 + rim, edge));
  colour = mix(colour, vec3(0.90, 0.84, 0.70), 1.0 - smoothstep(-rim, rim, edge));
  colour = mix(colour, uInk, 1.0 - smoothstep(-6.0 - rim, -6.0 + rim, edge));
  float alpha = smoothstep(-8.0 - rim, -8.0 + rim, edge);
  outColour = vec4(colour * alpha, alpha);
}`;

export function createTerrainMaterial(shared: SharedUniforms): ShaderMaterial {
  const colours = Array.from({ length: TERRAIN_COUNT }, (_, id) => {
    const [r, g, b] = rgb(TERRAIN_COLOURS[id as Terrain]);
    return [r, g, b];
  }).flat();
  return createLayerMaterial(
    shared,
    {
      uBounds: { value: new Vector4() },
      uGrid: { value: new Vector2() },
      uTerrain: { value: colours },
      uSeaShallow: { value: rgb(SEA_SHALLOW) },
      uSeaDeep: { value: rgb(SEA_DEEP) },
      uInk: { value: rgb(INK) },
      uOverlay: { value: 0 },
      uHasHighlight: { value: false },
      uHexes: { value: null },
      uFields: { value: null },
      uNoise: { value: null },
      uPatterns: { value: null },
    },
    VERTEX,
    FRAGMENT,
  );
}

export class TerrainLayer {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly hexes: Uint8Array;
  private readonly hexTexture: DataTexture;
  private readonly fieldTexture: DataTexture;
  private readonly noiseTexture: DataTexture;
  private readonly patterns = createPatternTexture();

  constructor(
    private readonly map: TheatreMap,
    shared: SharedUniforms,
  ) {
    const { cols, rows } = map;
    this.hexes = new Uint8Array(cols * rows * 4);
    map.terrain.forEach((terrain, i) => (this.hexes[i * 4] = terrain));
    this.hexTexture = new DataTexture(this.hexes, cols, rows, RGBAFormat);
    this.hexTexture.needsUpdate = true;

    const fields = buildFields(map);
    const { minX, minY, maxX, maxY } = fields.bounds;
    this.fieldTexture = new DataTexture(fields.data, fields.width, fields.height, RGBAFormat);
    this.fieldTexture.magFilter = LinearFilter;
    this.fieldTexture.minFilter = LinearMipmapLinearFilter;
    this.fieldTexture.generateMipmaps = true;
    this.fieldTexture.needsUpdate = true;

    this.noiseTexture = new DataTexture(buildNoise(), NOISE_SIZE, NOISE_SIZE, RGBAFormat);
    this.noiseTexture.wrapS = this.noiseTexture.wrapT = RepeatWrapping;
    this.noiseTexture.magFilter = LinearFilter;
    this.noiseTexture.minFilter = LinearMipmapLinearFilter;
    this.noiseTexture.generateMipmaps = true;
    this.noiseTexture.needsUpdate = true;

    // The rectangle has space for the frame. The shader makes the frame constant in pixels, so
    // it needs more world space at far zoom.
    const pad = 9;
    const geometry = new BufferGeometry();
    const corners = [
      [minX - pad, minY - pad],
      [maxX + pad, minY - pad],
      [maxX + pad, maxY + pad],
      [minX - pad, maxY + pad],
    ];
    const positions = new Float32Array(corners.flatMap(([x, y]) => [x!, y!, 0]));
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);

    const material = createTerrainMaterial(shared);
    const { uniforms } = material;
    (uniforms.uBounds!.value as Vector4).set(minX, minY, maxX, maxY);
    (uniforms.uGrid!.value as Vector2).set(cols, rows);
    uniforms.uHexes!.value = this.hexTexture;
    uniforms.uFields!.value = this.fieldTexture;
    uniforms.uNoise!.value = this.noiseTexture;
    uniforms.uPatterns!.value = this.patterns;
    this.mesh = createLayerMesh(geometry, material, LayerOrder.Terrain);
  }

  setOverlay(kind: OverlayKind, values?: Uint8Array): void {
    const visible = kind !== 'none' && values !== undefined;
    this.mesh.material.uniforms.uOverlay!.value = visible ? OVERLAY_IDS[kind] : 0;
    const count = this.map.terrain.length;
    for (let i = 0; i < count; i++) this.hexes[i * 4 + 1] = visible ? (values[i] ?? 0) : 0;
    this.hexTexture.needsUpdate = true;
  }

  setHighlight(hexes: readonly HexRef[]): void {
    const { cols, rows, terrain } = this.map;
    for (let i = 0; i < terrain.length; i++) this.hexes[i * 4 + 2] = 0;
    for (const { col, row } of hexes) {
      if (col >= 0 && col < cols && row >= 0 && row < rows) {
        this.hexes[(row * cols + col) * 4 + 2] = 1;
      }
    }
    this.mesh.material.uniforms.uHasHighlight!.value = hexes.length > 0;
    this.hexTexture.needsUpdate = true;
  }

  /** Bytes of texture memory. Mip levels add one third. */
  get textureBytes(): number {
    const mip = 4 / 3;
    const size = (t: { image: { data: ArrayLike<number> | null } }) => t.image.data?.length ?? 0;
    return (
      size(this.hexTexture) +
      mip * (size(this.fieldTexture) + size(this.noiseTexture) + size(this.patterns))
    );
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    for (const t of [this.hexTexture, this.fieldTexture, this.noiseTexture, this.patterns]) {
      t.dispose();
    }
  }
}
