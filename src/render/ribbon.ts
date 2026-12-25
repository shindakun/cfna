/**
 * Lines with a width in screen pixels. A ribbon is a strip of triangles. The vertex shader moves
 * its two edges apart, so the geometry stays the same at every zoom.
 */
import { BufferAttribute, BufferGeometry } from 'three';
import type { Point } from './geometry';

export interface RibbonSample {
  readonly x: number;
  readonly y: number;
  /** Unit normal, 90 degrees counter-clockwise from the line direction. */
  readonly nx: number;
  readonly ny: number;
  /** Position along the line, for dashes and marks. */
  readonly phase: number;
  /** A value for the shader of the layer. */
  readonly extra: number;
}

export class RibbonBuilder {
  private readonly at: number[] = [];
  private readonly normal: number[] = [];
  private readonly param: number[] = [];
  private readonly index: number[] = [];

  get empty(): boolean {
    return this.index.length === 0;
  }

  add(samples: readonly RibbonSample[], style: number): void {
    const base = this.at.length / 2;
    samples.forEach((s, i) => {
      for (const side of [-1, 1]) {
        this.at.push(s.x, s.y);
        this.normal.push(s.nx, s.ny);
        this.param.push(side, s.phase, s.extra, style);
      }
      if (i === 0) return;
      const v = base + i * 2;
      this.index.push(v - 2, v - 1, v, v, v - 1, v + 1);
    });
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('aAt', new BufferAttribute(new Float32Array(this.at), 2));
    geometry.setAttribute('aNormal', new BufferAttribute(new Float32Array(this.normal), 2));
    geometry.setAttribute('aParam', new BufferAttribute(new Float32Array(this.param), 4));
    geometry.setIndex(new BufferAttribute(new Uint32Array(this.index), 1));
    return geometry;
  }
}

export interface CurveOptions {
  readonly steps?: number;
  readonly from?: number;
  readonly to?: number;
  readonly phase?: (t: number) => number;
  readonly extra?: (t: number) => number;
}

/** Samples a quadratic curve. Two curves that meet at a hexside have the same direction there. */
export function curve(a: Point, control: Point, b: Point, options: CurveOptions = {}) {
  const { steps = 6, from = 0, to = 1, phase = (t) => t, extra = () => 0 } = options;
  const samples: RibbonSample[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = from + ((to - from) * i) / steps;
    const u = 1 - t;
    const dx = u * (control.x - a.x) + t * (b.x - control.x);
    const dy = u * (control.y - a.y) + t * (b.y - control.y);
    const length = Math.hypot(dx, dy) || 1;
    samples.push({
      x: u * u * a.x + 2 * u * t * control.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * control.y + t * t * b.y,
      nx: -dy / length,
      ny: dx / length,
      phase: phase(t),
      extra: extra(t),
    });
  }
  return samples;
}

export function middle(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
