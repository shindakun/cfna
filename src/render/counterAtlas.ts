/** Canvas atlases for the counters: one with symbols, one with short texts. */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat } from 'three';
import type { UnitEchelon, UnitKind } from './api';

const KINDS: readonly UnitKind[] = [
  'infantry',
  'armour',
  'artillery',
  'anti-tank',
  'anti-air',
  'recon',
  'engineer',
  'supply',
  'headquarters',
  'air',
];
/** A battery has the size mark of a company, so the two share their tiles. */
const ECHELONS: readonly UnitEchelon[] = [
  'company',
  'battalion',
  'regiment',
  'brigade',
  'division',
  'corps',
  'army',
];

export const SYMBOL_COLUMNS = 8;
export const SYMBOL_ROWS = 9;
const TILE = 128;
/** The symbol box inside a tile. */
const BOX = { x: 13, y: 41, w: 102, h: 68 } as const;

export function symbolTile(kind: UnitKind, echelon: UnitEchelon): number {
  return (
    Math.max(0, KINDS.indexOf(kind)) * ECHELONS.length + Math.max(0, ECHELONS.indexOf(echelon))
  );
}

function drawKind(g: CanvasRenderingContext2D, kind: UnitKind): void {
  const { x, y, w, h } = BOX;
  const cx = x + w / 2;
  const cy = y + h / 2;
  g.beginPath();
  switch (kind) {
    case 'infantry':
      g.moveTo(x, y);
      g.lineTo(x + w, y + h);
      g.moveTo(x + w, y);
      g.lineTo(x, y + h);
      g.stroke();
      break;
    case 'armour':
      g.ellipse(cx, cy, w * 0.34, h * 0.29, 0, 0, Math.PI * 2);
      g.stroke();
      break;
    case 'artillery':
      g.arc(cx, cy, h * 0.21, 0, Math.PI * 2);
      g.fill();
      break;
    case 'anti-tank':
      g.moveTo(x, y + h);
      g.lineTo(cx, y);
      g.lineTo(x + w, y + h);
      g.stroke();
      break;
    case 'anti-air':
      g.ellipse(cx, y + h, w * 0.36, h * 0.72, 0, Math.PI, Math.PI * 2);
      g.stroke();
      break;
    case 'recon':
      g.moveTo(x, y + h);
      g.lineTo(x + w, y);
      g.stroke();
      break;
    case 'engineer':
      g.moveTo(cx - w * 0.29, cy + h * 0.24);
      g.lineTo(cx - w * 0.29, cy - h * 0.2);
      g.lineTo(cx + w * 0.29, cy - h * 0.2);
      g.lineTo(cx + w * 0.29, cy + h * 0.24);
      g.moveTo(cx, cy - h * 0.2);
      g.lineTo(cx, cy + h * 0.24);
      g.stroke();
      break;
    case 'supply':
      g.moveTo(x, y + h * 0.72);
      g.lineTo(x + w, y + h * 0.72);
      g.stroke();
      break;
    case 'headquarters':
      g.fillRect(x, y, w, h * 0.36);
      g.moveTo(x, y);
      g.lineTo(x, 118);
      g.stroke();
      break;
    case 'air':
      // A propeller.
      for (const side of [-1, 1]) {
        g.beginPath();
        g.moveTo(cx, cy);
        g.bezierCurveTo(
          cx + side * w * 0.12,
          cy - h * 0.36,
          cx + side * w * 0.38,
          cy - h * 0.3,
          cx + side * w * 0.38,
          cy,
        );
        g.bezierCurveTo(
          cx + side * w * 0.38,
          cy + h * 0.3,
          cx + side * w * 0.12,
          cy + h * 0.36,
          cx,
          cy,
        );
        g.fill();
      }
      break;
  }
}

function drawEchelon(g: CanvasRenderingContext2D, echelon: UnitEchelon): void {
  const bars = { company: 1, battalion: 2, regiment: 3 } as const;
  const crosses = { brigade: 1, division: 2, corps: 3, army: 4 } as const;
  const cx = TILE / 2;
  const top = 8;
  const bottom = 31;
  g.beginPath();
  if (echelon in bars) {
    const count = bars[echelon as keyof typeof bars];
    for (let i = 0; i < count; i++) {
      const x = cx + (i - (count - 1) / 2) * 17;
      g.moveTo(x, top);
      g.lineTo(x, bottom);
    }
  } else {
    const count = crosses[echelon as keyof typeof crosses];
    for (let i = 0; i < count; i++) {
      const x = cx + (i - (count - 1) / 2) * 29;
      g.moveTo(x - 10, top);
      g.lineTo(x + 10, bottom);
      g.moveTo(x + 10, top);
      g.lineTo(x - 10, bottom);
    }
  }
  g.stroke();
}

function mipmapped(texture: DataTexture): DataTexture {
  texture.format = RedFormat;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Copies the alpha channel of a canvas area. One byte for each pixel saves GPU memory. */
function readAlpha(g: CanvasRenderingContext2D, w: number, h: number): Uint8Array {
  const pixels = g.getImageData(0, 0, w, h).data;
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3]!;
  return alpha;
}

export function createSymbolTexture(): DataTexture {
  const canvas = document.createElement('canvas');
  const width = SYMBOL_COLUMNS * TILE;
  const height = SYMBOL_ROWS * TILE;
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  for (const kind of KINDS) {
    for (const echelon of ECHELONS) {
      const tile = symbolTile(kind, echelon);
      g.save();
      g.translate((tile % SYMBOL_COLUMNS) * TILE, Math.floor(tile / SYMBOL_COLUMNS) * TILE);
      g.lineWidth = 8;
      g.lineJoin = 'round';
      g.strokeRect(BOX.x, BOX.y, BOX.w, BOX.h);
      g.save();
      drawKind(g, kind);
      g.restore();
      g.lineCap = 'round';
      drawEchelon(g, echelon);
      g.restore();
    }
  }
  return mipmapped(new DataTexture(readAlpha(g, width, height), width, height));
}

export interface TextRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

const TEXT_WIDTH = 2048;
const TEXT_ROW = 28;
const TEXT_MAX_HEIGHT = 4096;
const FONT = '700 23px "Arial Narrow", "Roboto Condensed", "Segoe UI", Roboto, Arial, sans-serif';
/** A longer text loses its end. */
const MAX_LETTERS = 14;

/**
 * Short texts, drawn one time for each different text. The atlas keeps them, so a second
 * setUnits call draws only the new ones.
 */
export class TextAtlas {
  texture: DataTexture;
  private data = new Uint8Array(TEXT_WIDTH * TEXT_ROW * 4);
  private readonly rects = new Map<string, TextRect>();
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private x = 0;
  private row = 0;

  constructor() {
    this.canvas.width = TEXT_WIDTH;
    this.canvas.height = TEXT_ROW;
    this.g = this.canvas.getContext('2d', { willReadFrequently: true })!;
    this.g.font = FONT;
    this.g.textBaseline = 'middle';
    this.texture = this.createTexture();
  }

  static readonly width = TEXT_WIDTH;
  static readonly rowHeight = TEXT_ROW;

  get height(): number {
    return this.data.length / TEXT_WIDTH;
  }

  /** Makes sure that the atlas holds these texts. */
  add(texts: Iterable<string>): void {
    const wanted = new Set(texts);
    if (this.draw(wanted)) return;
    // The atlas is full of old texts. Start again with the wanted ones only.
    this.rects.clear();
    this.x = 0;
    this.row = 0;
    this.data = new Uint8Array(TEXT_WIDTH * TEXT_ROW * 4);
    this.draw(wanted);
  }

  /** Null when the text is empty or the atlas has no space for it. */
  rect(text: string): TextRect | null {
    return this.rects.get(text) ?? null;
  }

  private draw(texts: ReadonlySet<string>): boolean {
    const { g } = this;
    let changed = false;
    let complete = true;
    g.clearRect(0, 0, TEXT_WIDTH, TEXT_ROW);
    let rowStart = this.x;
    for (const text of texts) {
      if (text === '' || this.rects.has(text)) continue;
      const letters = [...text];
      const short =
        letters.length > MAX_LETTERS ? `${letters.slice(0, MAX_LETTERS - 1).join('')}…` : text;
      const width = Math.ceil(g.measureText(short).width) + 4;
      if (this.x + width > TEXT_WIDTH) {
        this.store(rowStart);
        if ((this.row + 2) * TEXT_ROW > TEXT_MAX_HEIGHT) {
          complete = false;
          break;
        }
        this.row += 1;
        this.x = 0;
        rowStart = 0;
      }
      g.fillText(short, this.x + 2, TEXT_ROW / 2 + 1);
      this.rects.set(text, { x: this.x, y: this.row * TEXT_ROW, width });
      this.x += width + 2;
      changed = true;
    }
    this.store(rowStart);
    if (changed) {
      this.texture.dispose();
      this.texture = this.createTexture();
    }
    return complete;
  }

  /** Moves the new part of the row from the canvas to the atlas. */
  private store(from: number): void {
    const width = Math.min(this.x, TEXT_WIDTH) - from;
    const end = (this.row + 1) * TEXT_ROW * TEXT_WIDTH;
    if (end > this.data.length) {
      const larger = new Uint8Array(Math.max(end, this.data.length * 2));
      larger.set(this.data);
      this.data = larger;
    }
    if (width > 0) {
      const pixels = this.g.getImageData(from, 0, width, TEXT_ROW).data;
      for (let y = 0; y < TEXT_ROW; y++) {
        const start = (this.row * TEXT_ROW + y) * TEXT_WIDTH + from;
        for (let x = 0; x < width; x++) {
          this.data[start + x] = pixels[(y * width + x) * 4 + 3]!;
        }
      }
    }
    this.g.clearRect(0, 0, TEXT_WIDTH, TEXT_ROW);
  }

  private createTexture(): DataTexture {
    return mipmapped(new DataTexture(this.data, TEXT_WIDTH, this.height));
  }

  dispose(): void {
    this.texture.dispose();
  }
}
