/** The counters: instanced squares, one draw call. The shader draws each face. */
import {
  InstancedBufferAttribute,
  type InstancedBufferGeometry,
  type Mesh,
  type ShaderMaterial,
} from 'three';
import type { HexRef, UnitMove, UnitSprite } from './api';
import {
  SYMBOL_COLUMNS,
  SYMBOL_ROWS,
  TextAtlas,
  type TextRect,
  createSymbolTexture,
  symbolTile,
} from './counterAtlas';
import {
  type Caption,
  type CounterSprite,
  type DetailLevel,
  UnitIndex,
  counterAt,
  detailLevel,
  driftMarkers,
  layoutCaptions,
  layoutFar,
  layoutMiddle,
  layoutMove,
  layoutNear,
  stepPixels,
  zoomStep,
} from './counterLayout';
import type { Point } from './geometry';
import { CaptionLayer } from './marks';
import { createQuad } from './quad';
import { RELATION, nationColours, rgb } from './palette';
import { LayerOrder, type SharedUniforms, createLayerMaterial, createLayerMesh } from './uniforms';

const VERTEX = /* glsl */ `
in vec2 aAt;
in vec2 aDrift;    // world distance to the start of a move
in vec3 aBox;      // offset x, offset y, size
in vec4 aBody;     // colour, strength
in vec4 aInk;      // colour, 1 for a count badge
in vec4 aMeta;     // relation, symbol tile, selected, blank
in vec4 aLabel;    // atlas texels: x, y, width
in vec4 aTag;
uniform float uPx;
uniform float uDpr;
uniform float uMove;
uniform vec2 uScreen;
uniform bool uFar;
flat out vec4 vBody;
flat out vec4 vInk;
flat out ivec4 vMeta;
flat out vec4 vLabel;
flat out vec4 vTag;
flat out float vHalf;   // CSS pixels
out vec2 vAt;           // CSS pixels from the middle of the counter
void main() {
  float unit = uFar ? 1.0 : uPx;
  float halfSize = aBox.z * unit * 0.5;
  // Space for the shadow, the selection ring and the badge.
  float extent = halfSize + max(6.0, halfSize * 0.35);
  vAt = (position.xy * 2.0 - 1.0) * extent;
  vHalf = halfSize;
  vBody = aBody;
  vInk = aInk;
  vMeta = ivec4(aMeta + 0.5);
  vLabel = aLabel;
  vTag = aTag;
  vec4 clip = projectionMatrix * viewMatrix * vec4(aAt + aDrift * uMove + aBox.xy * unit / uPx, 0.0, 1.0);
  vec2 middle = floor((clip.xy * 0.5 + 0.5) * uScreen + 0.5);
  gl_Position = vec4((middle + vAt * uDpr) / uScreen * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
flat in vec4 vBody;
flat in vec4 vInk;
flat in ivec4 vMeta;
flat in vec4 vLabel;
flat in vec4 vTag;
flat in float vHalf;
in vec2 vAt;
uniform float uDpr;
uniform vec3 uRelation[3];
uniform sampler2D uSymbols;
uniform sampler2D uText;
out vec4 outColour;

const float TEXT_ROW = ${TextAtlas.rowHeight.toFixed(1)};
const vec3 DARK = vec3(0.10, 0.08, 0.06);

float inside(float distance) { return clamp(0.5 - distance * uDpr, 0.0, 1.0); }

float roundBox(vec2 p, float size, float radius) {
  vec2 q = abs(p) - size + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

// An enemy counter has cut corners.
float cutBox(vec2 p, float size) {
  vec2 q = abs(p);
  return max(max(q.x, q.y) - size, (q.x + q.y - size * 1.56) * 0.7071);
}

float counterShape(vec2 p, float size) {
  return vMeta.x == 2 ? cutBox(p, size) : roundBox(p, size, vHalf * 0.16);
}

// Text in a box with a given middle and height. Long text gets narrower.
float text(vec4 rect, vec2 p, float height, float widest) {
  if (rect.z < 0.5) return 0.0;
  float width = min(height * rect.z / TEXT_ROW, widest);
  vec2 at = vec2(p.x / width + 0.5, 0.5 - p.y / height);
  vec2 atlas = vec2(textureSize(uText, 0));
  float value = textureLod(uText, (rect.xy + at * vec2(rect.z, TEXT_ROW)) / atlas,
    max(0.0, log2(TEXT_ROW / (height * uDpr)) - 0.35)).r;
  return any(greaterThan(abs(at - 0.5), vec2(0.5))) ? 0.0 : value;
}

void main() {
  float h = vHalf;
  vec2 p = vAt;
  bool own = vMeta.x == 0;
  bool enemy = vMeta.x == 2;
  bool full = h > 18.5;   // space for a label
  float shape = counterShape(p, h);

  // Shadow.
  float shadow = 0.42 * (1.0 - smoothstep(-1.0, 3.0 + h * 0.06, counterShape(p - vec2(0.8, -1.4) * (1.0 + h * 0.02), h)));
  vec4 result = vec4(vec3(0.05, 0.03, 0.02) * shadow, shadow);

  // Selection: a white ring outside the counter.
  if (vMeta.z == 1) {
    float ring = inside(shape - 4.2);
    result = mix(result, vec4(DARK, 1.0), ring);
    result = mix(result, vec4(1.0), inside(shape - 3.2));
  }

  float body = inside(shape);
  float border = own ? clamp(h * 0.13, 1.8, 3.6) : enemy ? clamp(h * 0.12, 1.6, 3.2) : clamp(h * 0.06, 0.9, 1.6);
  vec3 face = vBody.rgb * (1.06 - 0.10 * (0.5 - 0.5 * p.y / h));
  if (vMeta.w == 1) face *= 0.82;

  // Relation: border colour and width. Own counters also have a corner mark.
  vec3 colour = mix(uRelation[vMeta.x], face, inside(shape + border + 0.8));
  colour = mix(DARK, colour, inside(shape + 0.8));
  float seam = inside(abs(shape + border + 0.8) - 0.35);
  colour = mix(colour, DARK, seam * (enemy || own ? 0.75 : 0.25));
  if (own && vMeta.w == 0) {
    float wedge = inside(((-p.x + p.y) * -0.7071) + (2.0 * h - h * 0.62) * 0.7071);
    colour = mix(colour, uRelation[0], wedge);
  }

  if (vMeta.w == 0) {
    vec3 ink = vInk.rgb;
    float inner = h - border - 0.8;

    // Symbol.
    float symbolHalf = full ? h * 0.60 : h * 0.80;
    vec2 at = (p - vec2(0.0, full ? h * 0.19 : h * 0.10)) / symbolHalf;
    vec2 tile = vec2(mod(float(vMeta.y), ${SYMBOL_COLUMNS}.0), floor(float(vMeta.y) / ${SYMBOL_COLUMNS}.0));
    vec2 uv = (tile + vec2(at.x, -at.y) * 0.5 + 0.5) / vec2(${SYMBOL_COLUMNS}.0, ${SYMBOL_ROWS}.0);
    float lod = max(0.0, log2(128.0 / (symbolHalf * 2.0 * uDpr)) - 0.5);
    float symbol = textureLod(uSymbols, uv, lod).r;
    if (any(greaterThan(abs(at), vec2(0.99)))) symbol = 0.0;
    colour = mix(colour, ink, min(symbol * 1.15, 1.0));

    // Strength bar.
    float barHeight = max(h * 0.10, 2.0);
    float barHalf = inner * 0.86;
    vec2 bar = p - vec2(0.0, -inner + barHeight * 0.5 + max(h * 0.04, 0.6));
    float track = inside(max(abs(bar.x) - barHalf, abs(bar.y) - barHeight * 0.5));
    float level = vBody.a;
    vec3 fill = level > 0.66 ? vec3(0.45, 0.85, 0.35) : level > 0.33 ? vec3(0.98, 0.80, 0.22) : vec3(1.0, 0.42, 0.25);
    colour = mix(colour, DARK, track);
    float filled = inside(max(abs(bar.x) - barHalf + 0.5, abs(bar.y) - barHeight * 0.5 + 0.5));
    colour = mix(colour, fill, filled * inside(bar.x + barHalf - 2.0 * barHalf * level));

    if (full) {
      colour = mix(colour, ink, text(vLabel, p - vec2(0.0, -h * 0.53), h * 0.42, inner * 1.88));
      if (vInk.a < 0.5) {
        colour = mix(colour, ink, 0.92 * text(vTag, p - vec2(h * (enemy ? 0.42 : 0.64), h * 0.70), h * 0.30, h * 0.5));
      }
    }
  }
  result = mix(result, vec4(colour, 1.0), body);

  // Count badge on the top right corner.
  if (vInk.a > 0.5 && vMeta.w == 0) {
    float radius = clamp(h * 0.42, 6.5, 13.0);
    float wide = vTag.z > 30.0 ? radius * 0.45 : 0.0;
    vec2 q = p - vec2(h * 0.86, h * 0.86);
    float d = length(vec2(max(abs(q.x) - wide, 0.0), q.y)) - radius;
    result = mix(result, vec4(DARK, 1.0), inside(d));
    result = mix(result, vec4(vec3(1.0, 0.97, 0.90), 1.0), inside(abs(d + 0.7) - 0.4) * 0.9);
    float number = text(vTag, q, radius * 1.75, (radius + wide) * 1.7);
    result = mix(result, vec4(1.0), number);
  }
  if (result.a <= 0.003) discard;
  outColour = result;
}`;

const RELATION_IDS = { 'own-seat': 0, 'same-side': 1, enemy: 2 } as const;
/** Height of the text of a name plate, in CSS pixels. */
const CAPTION_TEXT_PX = 14;

export class UnitLayer {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly captionLayer: CaptionLayer;
  index = new UnitIndex([]);
  counters: readonly CounterSprite[] = [];
  captions: readonly Caption[] = [];
  /** The units that move now: their old positions. */
  private move: { readonly before: UnitIndex; readonly origins: Map<number, HexRef> } | null = null;
  private level: DetailLevel = 'far';
  private layoutKey = '';
  /** Far markers by zoom step, for the current units and selection. */
  private readonly farLayouts = new Map<number, CounterSprite[]>();
  private selected: ReadonlySet<number> = new Set();
  private readonly symbols = createSymbolTexture();
  private readonly text = new TextAtlas();
  private texts: ReadonlySet<string> = new Set();

  constructor(shared: SharedUniforms) {
    const material = createLayerMaterial(
      shared,
      {
        uFar: { value: true },
        uRelation: {
          value: [RELATION.own, RELATION.same, RELATION.enemy].flatMap((c) => [...rgb(c)]),
        },
        uSymbols: { value: this.symbols },
        uText: { value: this.text.texture },
      },
      VERTEX,
      FRAGMENT,
    );
    this.mesh = createLayerMesh(createQuad(), material, LayerOrder.Units);
    this.mesh.visible = false;
    this.captionLayer = new CaptionLayer(shared);
  }

  setUnits(units: readonly UnitSprite[]): void {
    this.index = new UnitIndex(units);
    this.move = null;
    this.texts = new Set(units.flatMap((unit) => [unit.label, unit.nation.toUpperCase()]));
    this.reset();
  }

  setSelected(unitIds: readonly number[]): void {
    this.selected = new Set(unitIds);
    this.reset();
  }

  private reset(): void {
    this.layoutKey = '';
    this.farLayouts.clear();
  }

  /** Gives units new hexes. The counters go from the old hexes while uMove goes from 1 to 0. */
  startMove(moves: readonly UnitMove[]): boolean {
    const targets = new Map(moves.map(({ id, to }) => [id, to]));
    const origins = new Map<number, HexRef>();
    const before = this.index;
    const units = before.units.map((unit) => {
      const to = targets.get(unit.id);
      if (!to || (to.col === unit.hex.col && to.row === unit.hex.row)) return unit;
      origins.set(unit.id, unit.hex);
      return { ...unit, hex: to };
    });
    if (origins.size === 0) return false;
    this.index = new UnitIndex(units);
    this.move = { before, origins };
    this.reset();
    return true;
  }

  endMove(): void {
    if (!this.move) return;
    this.move = null;
    this.reset();
  }

  /** Builds the counters again only when the level of detail changes. Then it returns true. */
  update(pixelsPerHex: number): boolean {
    const level = detailLevel(pixelsPerHex);
    const step = zoomStep(pixelsPerHex);
    const key = level === 'far' ? `far ${step}` : level;
    if (key === this.layoutKey) return false;
    this.layoutKey = key;
    this.level = level;
    // The layout uses the low end of the step. Markers are then never too close.
    this.counters = this.layout(level, stepPixels(step));
    this.upload(stepPixels(step));
    return true;
  }

  private layout(level: DetailLevel, px: number): CounterSprite[] {
    const { index, move, selected } = this;
    if (level === 'far') {
      // A zoom goes over the same steps many times.
      const markers = this.farLayouts.get(px) ?? layoutFar(index, selected, px);
      this.farLayouts.set(px, markers);
      return move ? driftMarkers(layoutFar(move.before, selected, px), markers, px) : markers;
    }
    const layout = level === 'middle' ? layoutMiddle : layoutNear;
    return move
      ? layoutMove(index, move.origins, (part) => layout(part, selected))
      : layout(index, selected);
  }

  /** The counter under a world point at the current zoom. */
  counterAt(point: Point, pixelsPerHex: number): CounterSprite | null {
    return counterAt(this.counters, this.level, pixelsPerHex, point);
  }

  get detail(): { level: DetailLevel; counters: number } {
    return { level: this.level, counters: this.counters.length };
  }

  private upload(px: number): void {
    const { counters } = this;
    const n = counters.length;
    const at = new Float32Array(n * 2);
    const drift = new Float32Array(n * 2);
    const box = new Float32Array(n * 3);
    const body = new Uint8Array(n * 4);
    const ink = new Uint8Array(n * 4);
    const meta = new Uint8Array(n * 4);
    const label = new Uint16Array(n * 4);
    const tag = new Uint16Array(n * 4);
    const numbers = counters.filter((c) => c.count > 1).map((c) => String(c.count));
    const names = counters.flatMap((c) => (c.caption ? [c.caption] : []));
    this.text.add([...this.texts, ...numbers, ...names]);
    this.captions = layoutCaptions(
      counters,
      px,
      (text) => ((this.text.rect(text)?.width ?? 0) * CAPTION_TEXT_PX) / TextAtlas.rowHeight,
    );
    this.captionLayer.set(this.captions, this.text);
    const put = (target: Uint16Array, i: number, rect: TextRect | null) => {
      if (rect) target.set([rect.x, rect.y, rect.width], i * 4);
    };
    const colours = new Map<string, { body: number[]; ink: number[] }>();
    counters.forEach((c, i) => {
      let nation = colours.get(c.nation);
      if (!nation) {
        const pair = nationColours(c.nation);
        const bytes = (hex: string) => rgb(hex).map((v) => Math.round(v * 255));
        nation = { body: bytes(pair.body), ink: bytes(pair.ink) };
        colours.set(c.nation, nation);
      }
      const badge = c.count > 1;
      at.set([c.x, c.y], i * 2);
      if (c.drift) drift.set([c.drift.x, c.drift.y], i * 2);
      box.set([c.dx, c.dy, c.size], i * 3);
      body.set(nation.body, i * 4);
      body[i * 4 + 3] = Math.round(Math.min(Math.max(c.strength, 0), 100) * 2.55);
      ink.set(nation.ink, i * 4);
      ink[i * 4 + 3] = badge ? 255 : 0;
      meta.set(
        [
          RELATION_IDS[c.relation],
          symbolTile(c.kind, c.echelon),
          c.selected ? 1 : 0,
          c.blank ? 1 : 0,
        ],
        i * 4,
      );
      put(label, i, this.text.rect(c.label));
      put(tag, i, this.text.rect(badge ? String(c.count) : c.nation.toUpperCase()));
    });

    // A new geometry: three keeps the instance limit of the first upload.
    this.mesh.geometry.dispose();
    const geometry = createQuad();
    geometry.setAttribute('aAt', new InstancedBufferAttribute(at, 2));
    geometry.setAttribute('aDrift', new InstancedBufferAttribute(drift, 2));
    geometry.setAttribute('aBox', new InstancedBufferAttribute(box, 3));
    geometry.setAttribute('aBody', new InstancedBufferAttribute(body, 4, true));
    geometry.setAttribute('aInk', new InstancedBufferAttribute(ink, 4, true));
    geometry.setAttribute('aMeta', new InstancedBufferAttribute(meta, 4));
    geometry.setAttribute('aLabel', new InstancedBufferAttribute(label, 4));
    geometry.setAttribute('aTag', new InstancedBufferAttribute(tag, 4));
    geometry.instanceCount = n;
    this.mesh.geometry = geometry;
    this.mesh.visible = n > 0;
    const { uniforms } = this.mesh.material;
    uniforms.uFar!.value = this.level === 'far';
    uniforms.uText!.value = this.text.texture;
  }

  get textureBytes(): number {
    const mip = 4 / 3;
    return mip * (this.symbols.image.data!.length + TextAtlas.width * this.text.height);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.captionLayer.dispose();
    this.symbols.dispose();
    this.text.dispose();
  }
}
