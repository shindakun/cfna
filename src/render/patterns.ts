/**
 * Terrain patterns. Each class has one repeating tile, drawn on a canvas. The shader shows them
 * at near zoom, so that colour is not the only signal of a class.
 */
import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
} from 'three';
import { TERRAIN_COUNT, Terrain } from '../engine/index';
import { lattice } from './fields';

const TILE = 256;
/** World width and height of a tile, in hex widths. */
export const TILE_WORLD = 3;
const PX = TILE / TILE_WORLD;

type Draw = (g: CanvasRenderingContext2D) => void;

/** Calls `mark` at jittered places. The marks repeat over the tile edges. */
function scatter(cells: number, seed: number, mark: (x: number, y: number, r: number) => void) {
  const step = TILE / cells;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const x = (i + (j % 2) / 2 + 0.25 + 0.5 * lattice(i, j, seed)) * step;
      const y = (j + 0.25 + 0.5 * lattice(i, j, seed + 1)) * step;
      const r = lattice(i, j, seed + 2);
      for (const dx of [-TILE, 0, TILE]) {
        for (const dy of [-TILE, 0, TILE]) mark(x + dx, y + dy, r);
      }
    }
  }
}

const DRAW: Readonly<Partial<Record<Terrain, Draw>>> = {
  [Terrain.StonyDesert]: (g) => {
    scatter(9, 40, (x, y, r) => {
      const size = PX * (0.018 + 0.022 * r);
      g.beginPath();
      g.moveTo(x - size, y + size * 0.7);
      g.lineTo(x - size * 0.2, y - size);
      g.lineTo(x + size, y + size * 0.7);
      g.closePath();
      g.fill();
    });
  },
  [Terrain.SandSea]: (g) => {
    // Dune crests: long curves with a soft slip face.
    g.lineWidth = PX * 0.028;
    scatter(4, 50, (x, y, r) => {
      const w = PX * (0.26 + 0.1 * r);
      g.globalAlpha = 0.9;
      g.beginPath();
      g.moveTo(x - w, y);
      g.bezierCurveTo(x - w * 0.4, y - w * 0.55, x + w * 0.1, y + w * 0.3, x + w, y - w * 0.2);
      g.stroke();
      g.globalAlpha = 0.35;
      g.beginPath();
      g.moveTo(x - w * 0.6, y + w * 0.12);
      g.bezierCurveTo(
        x - w * 0.2,
        y - w * 0.2,
        x + w * 0.2,
        y + w * 0.5,
        x + w * 0.8,
        y + w * 0.06,
      );
      g.stroke();
    });
  },
  [Terrain.SaltMarsh]: (g) => {
    g.lineWidth = PX * 0.026;
    scatter(5, 60, (x, y, r) => {
      const w = PX * (0.1 + 0.05 * r);
      g.beginPath();
      g.moveTo(x - w, y);
      g.lineTo(x + w, y);
      g.moveTo(x - w * 0.5, y + PX * 0.07);
      g.lineTo(x + w * 0.6, y + PX * 0.07);
      for (const side of [-0.35, 0, 0.35]) {
        g.moveTo(x + side * w * 0.6, y - PX * 0.015);
        g.lineTo(x + side * w * 1.3, y - PX * 0.095);
      }
      g.stroke();
    });
  },
  [Terrain.Rough]: (g) => {
    g.lineWidth = PX * 0.028;
    scatter(6, 70, (x, y, r) => {
      const w = PX * (0.05 + 0.04 * r);
      g.beginPath();
      g.moveTo(x - w, y + w * 0.6);
      g.lineTo(x - w * 0.2, y - w * 0.7);
      g.lineTo(x + w * 0.5, y + w * 0.5);
      g.stroke();
    });
  },
  [Terrain.Hills]: (g) => {
    // Rounded tops.
    g.lineWidth = PX * 0.03;
    scatter(4, 80, (x, y, r) => {
      const w = PX * (0.1 + 0.05 * r);
      g.beginPath();
      g.arc(x, y + w * 0.4, w, Math.PI * 1.08, Math.PI * 1.92);
      g.stroke();
      g.globalAlpha = 0.6;
      for (const side of [0.35, 0.65]) {
        g.beginPath();
        g.moveTo(x + w * side, y - w * (0.62 - side * 0.35));
        g.lineTo(x + w * (side + 0.12), y + w * 0.1);
        g.stroke();
      }
      g.globalAlpha = 1;
    });
  },
  [Terrain.Mountains]: (g) => {
    // Sharp peaks with a dark east face.
    g.lineWidth = PX * 0.03;
    g.lineJoin = 'round';
    scatter(4, 90, (x, y, r) => {
      const w = PX * (0.11 + 0.07 * r);
      g.beginPath();
      g.moveTo(x - w, y + w * 0.7);
      g.lineTo(x, y - w * 0.8);
      g.lineTo(x + w, y + w * 0.7);
      g.stroke();
      g.globalAlpha = 0.6;
      g.beginPath();
      g.moveTo(x, y - w * 0.8);
      g.lineTo(x + w, y + w * 0.7);
      g.lineTo(x + w * 0.1, y + w * 0.7);
      g.lineTo(x + w * 0.25, y);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
    });
  },
  [Terrain.Cultivated]: (g) => {
    // Rows of small crops.
    scatter(5, 100, (x, y, r) => {
      const turn = r < 0.5 ? 0.35 : -0.35;
      g.save();
      g.translate(x, y);
      g.rotate(turn);
      for (let row = -1; row <= 1; row++) {
        for (let k = -2; k <= 2; k++) {
          g.beginPath();
          g.arc(k * PX * 0.055, row * PX * 0.06, PX * 0.014, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.restore();
    });
  },
  [Terrain.Delta]: (g) => {
    // Palms and wet fields.
    g.lineWidth = PX * 0.024;
    g.lineCap = 'round';
    scatter(5, 110, (x, y) => {
      const h = PX * 0.12;
      g.beginPath();
      g.moveTo(x, y + h * 0.6);
      g.lineTo(x, y - h * 0.3);
      for (const [dx, dy] of [
        [-0.55, 0.1],
        [-0.4, -0.35],
        [0.4, -0.35],
        [0.55, 0.1],
      ] as const) {
        g.moveTo(x, y - h * 0.3);
        g.quadraticCurveTo(x + dx * h * 0.6, y - h * 0.7, x + dx * h, y - h * 0.3 + dy * h);
      }
      g.stroke();
    });
  },
  [Terrain.Urban]: (g) => {
    scatter(8, 120, (x, y, r) => {
      const w = PX * (0.09 + 0.07 * r);
      const h = PX * (0.15 - 0.06 * r);
      g.globalAlpha = 0.85;
      g.fillRect(x - w / 2, y - h / 2, w, h);
      g.globalAlpha = 1;
    });
  },
  [Terrain.Wadi]: (g) => {
    g.lineWidth = PX * 0.024;
    g.setLineDash([PX * 0.08, PX * 0.05]);
    scatter(3, 130, (x, y, r) => {
      const w = PX * 0.35;
      g.beginPath();
      g.moveTo(x - w, y);
      g.quadraticCurveTo(x - w * 0.3, y - w * (0.3 + 0.4 * r), x, y);
      g.quadraticCurveTo(x + w * 0.3, y + w * 0.5, x + w, y);
      g.stroke();
    });
  },
};

export function createPatternTexture(): DataArrayTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TILE;
  canvas.height = TILE;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  const data = new Uint8Array(TILE * TILE * TERRAIN_COUNT);
  for (const [terrain, draw] of Object.entries(DRAW)) {
    g.clearRect(0, 0, TILE, TILE);
    g.save();
    draw(g);
    g.restore();
    const pixels = g.getImageData(0, 0, TILE, TILE).data;
    const offset = Number(terrain) * TILE * TILE;
    for (let i = 0; i < TILE * TILE; i++) data[offset + i] = pixels[i * 4 + 3]!;
  }
  const texture = new DataArrayTexture(data, TILE, TILE, TERRAIN_COUNT);
  texture.format = RedFormat;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
