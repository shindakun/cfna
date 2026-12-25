import { describe, expect, it } from 'vitest';
import { decodeMap } from '../engine/index';
import { cornerGraph, smoothLine, watercourseChains } from './mapLines';

// The browser code has no Node types, so the import has a type here.
const moduleName: string = 'node:fs';
const { readFileSync } = (await import(moduleName)) as {
  readFileSync: (path: string) => Uint8Array;
};
const map = decodeMap(new Uint8Array(readFileSync('public/map/theatre.bin')));
const corners = cornerGraph(map, 'watercourse');
const chains = watercourseChains(corners);

describe('watercourses', () => {
  it('puts each hexside in one line, and each line stops at an end or a junction', () => {
    const sides = new Set([...corners.values()].flatMap((corner) => corner.edges));
    expect(chains.reduce((sum, chain) => sum + chain.length - 1, 0)).toBe(sides.size);
    for (const chain of chains) {
      for (const key of [chain[0]!, chain.at(-1)!]) {
        const isClosed = chain[0] === chain.at(-1);
        expect(isClosed || corners.get(key)!.edges.length !== 2).toBe(true);
      }
    }
  });

  it('smooths a line, keeps its ends, and stays near the hexsides', () => {
    const turn = (line: readonly { x: number; y: number }[]) =>
      line.slice(2).reduce((most, c, i) => {
        const [a, b] = [line[i]!, line[i + 1]!];
        const angle = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
        return Math.max(most, Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle))));
      }, 0);
    for (const chain of chains.filter(({ length }) => length > 6)) {
      const points = chain.map((key) => corners.get(key)!.at);
      const line = smoothLine(points, { passes: 40, reach: 0.55 });
      expect(line[0]).toEqual(points[0]);
      expect(line.at(-1)).toEqual(points.at(-1));
      points.forEach((p, i) => {
        const q = line[i * 2]!;
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThanOrEqual(0.5501);
      });
      // A hexside line turns by 60 degrees at each corner.
      expect(turn(points)).toBeCloseTo(Math.PI / 3, 5);
      expect(turn(line)).toBeLessThan(0.45);
    }
  });
});
