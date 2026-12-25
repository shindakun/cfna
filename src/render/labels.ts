/**
 * Place symbols and names. A canvas atlas holds each one at the device resolution. The shader
 * puts each one on whole device pixels, so the text is as sharp as text on the page.
 */
import {
  CanvasTexture,
  InstancedBufferAttribute,
  type InstancedBufferGeometry,
  LinearFilter,
  type Mesh,
  type ShaderMaterial,
} from 'three';
import { Terrain, type TheatreMap } from '../engine/index';
import type { HexRef } from './api';
import { hexToWorld, worldToGridHex } from './geometry';
import {
  CAPTION_PX,
  type Caption,
  type CounterSprite,
  type DetailLevel,
  type Leader,
  NEAR_FROM,
  type UnitIndex,
} from './counterLayout';
import { type Box, type LabelItem, avoidCounters, placeLabels } from './labelLayout';
import { type AreaName, type Place, type PlaceSymbol, readAreas, readPlaces } from './places';
import { createQuad } from './quad';
import { LayerOrder, type SharedUniforms, createLayerMaterial, createLayerMesh } from './uniforms';

const SANS = '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';
const SERIF = 'Georgia, "Noto Serif", "Times New Roman", serif';
const TEXT = '#1f1710';
const HALO = 'rgba(250, 240, 214, 0.92)';
const ATLAS_WIDTH = 1024;

/** Half size of each symbol in CSS pixels, and the lowest zoom where it shows. */
const SYMBOL_SIZE: Readonly<Record<PlaceSymbol, { half: number; from: number }>> = {
  fortress: { half: 9, from: 4 },
  port: { half: 8, from: 6 },
  town: { half: 6, from: 8 },
  airfield: { half: 8, from: 12 },
  named: { half: 4, from: 13 },
};
/** Below this zoom a place shows as a small dot, because symbols would cover each other. */
const DOT_HALF = 3;
const SYMBOL_ZOOM = 11;
/** The layout chooses the side of a label for this zoom or a nearer one. */
const COST_ZOOM = 9;

/** Distance from the hex centre to a moved name and a moved symbol, in hex widths. */
const NAME_DROP = 0.35;
const SYMBOL_RISE = 0.44;
/** A name with this rank or more always shows. */
const KEY_RANK = 75;
/** Half size of a counter at middle zoom, in hex widths. */
const COUNTER_HALF = 0.42;
/** Distances of a name that stands away from its place, in CSS pixels, and the directions. */
const AWAY_PX = [30, 48, 68];
const AWAY_ANGLES = [90, 45, 135, 270, 315, 225].map((degrees) => (degrees * Math.PI) / 180);
/** A name further than this from the edge of its symbol or counter has a line. */
const LEADER_GAP_PX = 12;

const VERTEX = /* glsl */ `
in vec2 aAt;
in vec3 aOffset;   // x, y, and y below the counter, in CSS pixels
in vec2 aState;    // hex widths to move when units are in the hex, 1 to show
in vec2 aSize;
in vec4 aUv;
in vec2 aRange;    // lowest and highest zoom
uniform float uPx;
uniform float uDpr;
uniform vec2 uScreen;
out vec2 vUv;
out float vAlpha;
void main() {
  // A symbol goes up only at near zoom. Before that the counter covers it.
  float t = aState.x < 0.0 ? 1.0
    : aState.x > 0.0 ? smoothstep(${NEAR_FROM.toFixed(1)}, ${(1.15 * NEAR_FROM).toFixed(1)}, uPx) : 0.0;
  vec2 offset = mix(aOffset.xy, vec2(0.0, aOffset.z + aState.x * uPx), t);
  vec4 clip = projectionMatrix * viewMatrix * vec4(aAt, 0.0, 1.0);
  // Whole device pixels keep the text sharp.
  vec2 size = floor(aSize * uDpr + 0.5);
  vec2 low = floor((clip.xy * 0.5 + 0.5) * uScreen + offset * uDpr - size * 0.5 + 0.5);
  vec2 at = low + position.xy * size;
  vAlpha = smoothstep(aRange.x * 0.97, aRange.x * 1.06, uPx) * (1.0 - smoothstep(aRange.y, aRange.y * 1.2, uPx));
  vAlpha *= aState.y;
  vUv = vec2(mix(aUv.x, aUv.z, position.x), mix(aUv.w, aUv.y, position.y));
  gl_Position = vAlpha <= 0.0 ? vec4(2.0, 2.0, 0.0, 1.0) : vec4(at / uScreen * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
in vec2 vUv;
in float vAlpha;
uniform sampler2D uAtlas;
out vec4 outColour;
void main() {
  outColour = texture(uAtlas, vUv) * vAlpha;
}`;

interface Sprite {
  readonly hex: HexRef;
  readonly width: number;
  readonly height: number;
  readonly draw: (g: CanvasRenderingContext2D) => void;
  readonly offset: readonly [number, number, number];
  readonly rank: number;
  /** False for an area name. */
  readonly moves: boolean;
  readonly from: number;
  readonly to: number;
}

/** Draws a map symbol round the origin. `r` is its half size. */
export function drawPlaceSymbol(g: CanvasRenderingContext2D, symbol: PlaceSymbol, r: number): void {
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const halo = (path: () => void, width: number) => {
    path();
    g.strokeStyle = HALO;
    g.lineWidth = width;
    g.stroke();
  };
  if (symbol === 'fortress') {
    const star = () => {
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const angle = (Math.PI * i) / 5 - Math.PI / 2;
        const radius = (i % 2 === 0 ? 0.92 : 0.58) * r;
        g.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
      }
      g.closePath();
    };
    halo(star, 3);
    g.fillStyle = '#8f1d1d';
    g.fill();
    g.strokeStyle = TEXT;
    g.lineWidth = 1.2;
    g.stroke();
    g.fillStyle = '#fff6dc';
    g.fillRect(-r * 0.2, -r * 0.2, r * 0.4, r * 0.4);
    return;
  }
  if (symbol === 'port') {
    const circle = () => {
      g.beginPath();
      g.arc(0, 0, r * 0.86, 0, Math.PI * 2);
    };
    halo(circle, 3);
    g.fillStyle = '#1e4f70';
    g.fill();
    g.strokeStyle = TEXT;
    g.lineWidth = 1;
    g.stroke();
    // An anchor.
    g.strokeStyle = '#fff6dc';
    g.lineWidth = Math.max(1.1, r * 0.17);
    g.beginPath();
    g.arc(0, -r * 0.43, r * 0.13, 0, Math.PI * 2);
    g.moveTo(0, -r * 0.28);
    g.lineTo(0, r * 0.5);
    g.moveTo(-r * 0.27, -r * 0.1);
    g.lineTo(r * 0.27, -r * 0.1);
    g.moveTo(-r * 0.46, r * 0.12);
    g.quadraticCurveTo(-r * 0.36, r * 0.5, 0, r * 0.5);
    g.quadraticCurveTo(r * 0.36, r * 0.5, r * 0.46, r * 0.12);
    g.stroke();
    return;
  }
  if (symbol === 'airfield') {
    const circle = () => {
      g.beginPath();
      g.arc(0, 0, r * 0.84, 0, Math.PI * 2);
    };
    halo(circle, 3);
    g.fillStyle = '#fff6dc';
    g.fill();
    g.strokeStyle = TEXT;
    g.lineWidth = 1.3;
    g.stroke();
    // An aircraft from above.
    g.fillStyle = TEXT;
    g.save();
    g.rotate(Math.PI / 4);
    g.beginPath();
    g.ellipse(0, 0, r * 0.11, r * 0.6, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(0, -r * 0.12, r * 0.6, r * 0.13, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(0, r * 0.45, r * 0.25, r * 0.08, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
    return;
  }
  if (symbol === 'town') {
    const square = () => {
      g.beginPath();
      g.rect(-r * 0.62, -r * 0.62, r * 1.24, r * 1.24);
    };
    halo(square, 3);
    g.fillStyle = '#fff6dc';
    g.fill();
    g.strokeStyle = TEXT;
    g.lineWidth = 1.5;
    g.stroke();
    g.fillStyle = TEXT;
    g.fillRect(-r * 0.24, -r * 0.24, r * 0.48, r * 0.48);
    return;
  }
  g.beginPath();
  g.arc(0, 0, r * 0.62, 0, Math.PI * 2);
  g.strokeStyle = HALO;
  g.lineWidth = 2.4;
  g.stroke();
  g.fillStyle = TEXT;
  g.fill();
}

/** Draws text one letter at a time. Not every browser has canvas letter spacing. */
function drawSpaced(g: CanvasRenderingContext2D, text: string, x: number, gap: number): void {
  let at = x;
  for (const letter of text) {
    g.strokeText(letter, at, 0);
    at += g.measureText(letter).width + gap;
  }
  at = x;
  for (const letter of text) {
    g.fillText(letter, at, 0);
    at += g.measureText(letter).width + gap;
  }
}

const AREA_STYLE = {
  sea: { size: 15, gap: 3, colour: '#2d5668', halo: 'rgba(176, 209, 211, 0.55)' },
  country: { size: 19, gap: 9, colour: 'rgba(92, 58, 28, 0.82)', halo: 'rgba(250, 236, 200, 0.4)' },
  province: {
    size: 14,
    gap: 3,
    colour: 'rgba(92, 58, 28, 0.82)',
    halo: 'rgba(250, 236, 200, 0.4)',
  },
  region: { size: 13, gap: 1.5, colour: '#5c3a1c', halo: 'rgba(250, 236, 200, 0.75)' },
} as const;

function areaText(g: CanvasRenderingContext2D, area: AreaName) {
  const style = AREA_STYLE[area.kind];
  const font = `${area.kind === 'country' || area.kind === 'province' ? '700' : 'italic 600'} ${style.size}px ${SERIF}`;
  g.font = font;
  const letters = [...area.name];
  const width =
    letters.reduce((sum, c) => sum + g.measureText(c).width, 0) + style.gap * (letters.length - 1);
  return {
    width: Math.ceil(width) + 6,
    height: style.size + 8,
    draw: (target: CanvasRenderingContext2D) => {
      target.font = font;
      target.lineJoin = 'round';
      target.textBaseline = 'middle';
      target.strokeStyle = style.halo;
      target.lineWidth = 3;
      target.fillStyle = style.colour;
      drawSpaced(target, area.name, -width / 2, style.gap);
    },
  };
}

function placeText(g: CanvasRenderingContext2D, place: Place) {
  const big = place.rank >= 75;
  const size = big ? 13 : place.symbol === 'named' || place.symbol === 'airfield' ? 11 : 12;
  const font = `${big ? 700 : 600} ${size}px ${SANS}`;
  g.font = font;
  const text = Math.ceil(g.measureText(place.name).width);
  const badge = 12;
  const width = text + place.extras.length * (badge + 2) + 6;
  return {
    width,
    height: size + 5,
    draw: (target: CanvasRenderingContext2D) => {
      target.font = font;
      target.lineJoin = 'round';
      target.textBaseline = 'middle';
      target.strokeStyle = HALO;
      target.lineWidth = 3.2;
      const left = -width / 2 + 3;
      target.strokeText(place.name, left, 0);
      target.fillStyle = TEXT;
      target.fillText(place.name, left, 0);
      place.extras.forEach((symbol, i) => {
        target.save();
        target.translate(left + text + 2 + badge / 2 + i * (badge + 2), 0);
        drawPlaceSymbol(target, symbol, badge / 2);
        target.restore();
      });
    },
  };
}

export function createLabelMaterial(shared: SharedUniforms): ShaderMaterial {
  return createLayerMaterial(shared, { uAtlas: { value: null } }, VERTEX, FRAGMENT);
}

export class LabelLayer {
  /** Symbols go under the counters. Names go over them. */
  readonly symbols: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly names: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly symbolSprites: Sprite[] = [];
  private readonly nameSprites: Sprite[] = [];
  private readonly material: ShaderMaterial;
  private texture: CanvasTexture | null = null;
  private dpr = 0;
  private readonly lastOption = new Map<Sprite, number>();
  private lastPx = 0;

  constructor(map: TheatreMap, json: unknown, shared: SharedUniforms) {
    this.material = createLabelMaterial(shared);
    this.createSprites(map, readPlaces(json), readAreas(json));
    this.symbols = createLayerMesh(createQuad(), this.material, LayerOrder.Symbols);
    this.names = createLayerMesh(createQuad(), this.material, LayerOrder.Labels);
  }

  private createSprites(map: TheatreMap, places: Place[], areas: AreaName[]): void {
    const g = document.createElement('canvas').getContext('2d')!;
    const texts = [
      ...areas.map((area) => ({ area, hex: area.hex, rank: area.rank, ...areaText(g, area) })),
      ...places.map((place) => ({
        place,
        hex: place.hex,
        rank: place.rank,
        ...placeText(g, place),
      })),
    ];
    const items = texts.map((entry): LabelItem => {
      const place = 'place' in entry ? entry.place : null;
      const area = 'area' in entry ? entry.area : null;
      return {
        ...hexToWorld(entry.hex),
        width: entry.width,
        height: entry.height,
        symbol: place ? SYMBOL_SIZE[place.symbol].half : 0,
        rank: entry.rank,
        from: area ? 1.5 : place!.rank >= 75 ? 1.5 : 4,
        to: area && area.kind !== 'region' ? 34 : Infinity,
      };
    });

    /** The share of the text that is over land. Text over the sea does not hide the terrain. */
    const cost = (
      item: LabelItem,
      box: { minX: number; maxX: number; minY: number; maxY: number },
      px: number,
    ) => {
      // The frame of the map cuts a name that goes out of it.
      const isOut = box.minX / px < -0.5 || box.maxX / px > map.cols;
      if (isOut) return Infinity;
      if (item.symbol === 0) return 0;
      const centreX = (box.minX + box.maxX) / 2 - item.x * px;
      const centreY = (box.minY + box.maxY) / 2 - item.y * px;
      const scale = Math.max(px, COST_ZOOM);
      let land = 0;
      for (let i = 0; i <= 4; i++) {
        const x = item.x + (centreX + (i / 4 - 0.5) * item.width) / scale;
        const y = item.y + centreY / scale;
        const hex = worldToGridHex(map, { x, y });
        if (!hex) land += 1;
        else if (map.terrain[hex.row * map.cols + hex.col] !== Terrain.Sea) land += 0.2;
      }
      return land;
    };
    const layout = placeLabels(items, cost);

    texts.forEach((entry, i) => {
      const spot = layout[i]!;
      const item = items[i]!;
      if (spot.minPx < Infinity) {
        this.nameSprites.push({
          ...entry,
          offset: [
            spot.offsetX,
            spot.offsetY,
            -item.height * (0.5 + ('place' in entry ? entry.place.stack : 0)),
          ],
          moves: item.symbol > 0,
          from: spot.minPx,
          to: item.to === Infinity ? 1e6 : item.to,
        });
      }
      if (!('place' in entry) || entry.place.stack > 0) return;
      const { symbol } = entry.place;
      const { half, from } = SYMBOL_SIZE[symbol];
      const size = 2 * half + 4;
      const start = Math.max(SYMBOL_ZOOM, from);
      this.symbolSprites.push({
        hex: entry.hex,
        width: size,
        height: size,
        draw: (target) => drawPlaceSymbol(target, symbol, half),
        offset: [0, 0, 0],
        rank: entry.rank,
        moves: true,
        from: start,
        to: 1e6,
      });
      this.symbolSprites.push({
        hex: entry.hex,
        width: 2 * DOT_HALF + 4,
        height: 2 * DOT_HALF + 4,
        draw: (target) => {
          target.beginPath();
          target.arc(0, 0, DOT_HALF, 0, Math.PI * 2);
          target.fillStyle =
            symbol === 'fortress' ? '#8f1d1d' : symbol === 'port' ? '#1e4f70' : TEXT;
          target.strokeStyle = HALO;
          target.lineWidth = 2;
          target.stroke();
          target.fill();
        },
        offset: [0, 0, 0],
        rank: entry.rank,
        moves: true,
        from: Math.min(spot.minPx, Math.max(from, 5)),
        to: start * 0.97,
      });
    });
  }

  /** Draws the atlas again when the device pixel ratio changes. */
  setPixelRatio(dpr: number): void {
    if (dpr === this.dpr) return;
    this.dpr = dpr;
    const sprites = [...this.symbolSprites, ...this.nameSprites].sort(
      (a, b) => b.height - a.height,
    );
    const spots = new Map<Sprite, { x: number; y: number; w: number; h: number }>();
    const atlasWidth = Math.ceil(ATLAS_WIDTH * Math.max(1, dpr));
    let x = 0;
    let y = 0;
    let shelf = 0;
    for (const sprite of sprites) {
      const w = Math.floor(sprite.width * dpr + 0.5);
      const h = Math.floor(sprite.height * dpr + 0.5);
      if (x + w > atlasWidth) {
        x = 0;
        y += shelf + 1;
        shelf = 0;
      }
      spots.set(sprite, { x, y, w, h });
      x += w + 1;
      shelf = Math.max(shelf, h);
    }
    const canvas = document.createElement('canvas');
    canvas.width = atlasWidth;
    canvas.height = Math.max(1, y + shelf);
    const g = canvas.getContext('2d')!;
    for (const [sprite, spot] of spots) {
      g.save();
      g.beginPath();
      g.rect(spot.x, spot.y, spot.w, spot.h);
      g.clip();
      g.translate(spot.x + spot.w / 2, spot.y + spot.h / 2);
      g.scale(dpr, dpr);
      sprite.draw(g);
      g.restore();
    }

    this.texture?.dispose();
    this.texture = new CanvasTexture(canvas);
    this.texture.flipY = false;
    this.texture.premultiplyAlpha = true;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = this.texture.magFilter = LinearFilter;
    this.material.uniforms.uAtlas!.value = this.texture;

    for (const [mesh, list] of [
      [this.symbols, this.symbolSprites],
      [this.names, this.nameSprites],
    ] as const) {
      mesh.geometry.dispose();
      mesh.geometry = createQuad();
      const set = (name: string, size: number, read: (s: Sprite) => readonly number[]) =>
        mesh.geometry.setAttribute(
          name,
          new InstancedBufferAttribute(new Float32Array(list.flatMap(read)), size),
        );
      set('aAt', 2, (s) => {
        const at = hexToWorld(s.hex);
        return [at.x, at.y];
      });
      set('aOffset', 3, (s) => s.offset);
      set('aState', 2, () => [0, 1]);
      set('aSize', 2, (s) => [s.width, s.height]);
      set('aRange', 2, (s) => [s.from, s.to]);
      set('aUv', 4, (s) => {
        const { x, y, w, h } = spots.get(s)!;
        return [
          x / canvas.width,
          y / canvas.height,
          (x + w) / canvas.width,
          (y + h) / canvas.height,
        ];
      });
      mesh.geometry.instanceCount = list.length;
      mesh.visible = list.length > 0;
    }
  }

  /** Offsets of the centre of a name, in order of preference. */
  private optionsFor(s: Sprite, occupied: boolean, level: DetailLevel, px: number) {
    const [x, y, z] = s.offset;
    const isMiddle = occupied && level === 'middle';
    const base = isMiddle ? { x: 0, y: z - NAME_DROP * px } : { x, y };
    if (!s.moves) return [base];
    // The name stands beside the symbol, or beside the counter that covers the symbol.
    const half = isMiddle ? COUNTER_HALF * px : SYMBOL_SIZE.port.half;
    const besideX = half + 2 + s.width / 2;
    const besideY = half + s.height / 2;
    return [
      base,
      { x: 0, y: besideY },
      { x: 0, y: -besideY },
      { x: besideX, y: 0 },
      { x: -besideX, y: 0 },
      ...AWAY_PX.flatMap((distance) =>
        AWAY_ANGLES.map((angle) => {
          const across = Math.cos(angle);
          return {
            x: across * (half + distance) + (Math.sign(Math.round(across * 9)) * s.width) / 2,
            y: Math.sin(angle) * (half + distance),
          };
        }),
      ),
    ];
  }

  /**
   * Makes space for the counters. `px` is the zoom of the counter layout. At far and middle zoom a
   * name moves to a free position near its place. A minor name with no free position goes away.
   * Returns the lines from the places to the names that stand away.
   */
  arrange(
    index: UnitIndex,
    counters: readonly CounterSprite[],
    captions: readonly Caption[],
    level: DetailLevel,
    px: number,
  ): Leader[] {
    const occupied = (s: Sprite) => index.at(s.hex).length > 0;
    // A name keeps its position while units move, but not when the zoom changes.
    if (px !== this.lastPx) this.lastOption.clear();
    this.lastPx = px;
    const chosen = new Map<Sprite, { x: number; y: number } | null>();
    const leaders: Leader[] = [];
    if (level !== 'near' && index.units.length > 0) {
      const unit = level === 'far' ? 1 : px;
      const box = (x: number, y: number, halfX: number, halfY: number): Box => ({
        minX: x - halfX,
        maxX: x + halfX,
        minY: y - halfY,
        maxY: y + halfY,
      });
      const obstacles = [
        ...counters
          .filter((c) => !c.blank)
          .map((c) => {
            const half = (c.size * unit) / 2 - 1;
            return box(c.x * px + c.dx * unit, c.y * px + c.dy * unit, half, half);
          }),
        ...captions.map((c) =>
          box(c.marker.x * px + c.dx, c.marker.y * px + c.dy, c.width / 2, CAPTION_PX / 2),
        ),
      ];
      const sprites = this.nameSprites
        .filter((s) => {
          // A name comes in at a step. A name that fades in would have a line with no text.
          const shows = s.from <= px * 1.03;
          if (!shows) chosen.set(s, null);
          return shows && s.to >= px;
        })
        .sort((a, b) => b.rank - a.rank);
      const names = sprites.map((s) => ({
        ...hexToWorld(s.hex),
        width: s.width,
        height: s.height,
        isKey: s.rank >= KEY_RANK && s.moves,
        options: this.optionsFor(s, occupied(s), level, px),
        last: this.lastOption.get(s) ?? -1,
      }));
      avoidCounters(names, obstacles, px).forEach((option, i) => {
        const sprite = sprites[i]!;
        const name = names[i]!;
        this.lastOption.set(sprite, option);
        const to = name.options[option] ?? null;
        chosen.set(sprite, to);
        if (!to || option === 0) return;
        const gapX = Math.max(0, Math.abs(to.x) - name.width / 2);
        const gapY = Math.max(0, Math.abs(to.y) - name.height / 2);
        const inner = occupied(sprite) && level === 'middle' ? COUNTER_HALF * px : 4;
        if (Math.hypot(gapX, gapY) < inner + LEADER_GAP_PX) return;
        // The line goes to the nearest point of the name.
        const near = { x: Math.sign(to.x) * gapX, y: Math.sign(to.y) * gapY };
        leaders.push({ x: name.x, y: name.y, from: { x: 0, y: 0 }, to: near });
      });
    }
    const offsets = this.names.geometry.getAttribute('aOffset');
    if (offsets) {
      this.nameSprites.forEach((s, i) => {
        const to = chosen.get(s);
        offsets.setXY(i, to?.x ?? s.offset[0], to?.y ?? s.offset[1]);
      });
      offsets.needsUpdate = true;
    }
    const write = (
      mesh: LabelLayer['names'],
      sprites: readonly Sprite[],
      read: (s: Sprite) => readonly [number, number],
    ) => {
      const state = mesh.geometry.getAttribute('aState');
      if (!state) return;
      sprites.forEach((s, i) => state.setXY(i, ...read(s)));
      state.needsUpdate = true;
    };
    const drops = (s: Sprite) =>
      s.moves &&
      occupied(s) &&
      (level === 'near' || (level === 'middle' && (this.lastOption.get(s) ?? 0) === 0));
    write(this.names, this.nameSprites, (s) => [
      drops(s) ? -NAME_DROP : 0,
      chosen.get(s) === null ? 0 : 1,
    ]);
    write(this.symbols, this.symbolSprites, (s) => [
      occupied(s) ? SYMBOL_RISE : 0,
      // A dot with no name beside it says nothing.
      level !== 'far' && occupied(s) && s.width < 13 ? 0 : 1,
    ]);
    return leaders;
  }

  get textureBytes(): number {
    const canvas = this.texture?.image;
    return canvas ? canvas.width * canvas.height * 4 : 0;
  }

  dispose(): void {
    this.symbols.geometry.dispose();
    this.names.geometry.dispose();
    this.material.dispose();
    this.texture?.dispose();
  }
}
