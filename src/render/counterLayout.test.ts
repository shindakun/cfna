import { describe, expect, it } from 'vitest';
import type { UnitSprite } from './api';
import {
  CAPTION_PX,
  MARKER_PX,
  UnitIndex,
  counterAt,
  detailLevel,
  driftMarkers,
  layoutCaptions,
  layoutFar,
  layoutMiddle,
  layoutMove,
  layoutNear,
} from './counterLayout';
import { hexToWorld } from './geometry';

const unit = (id: number, col: number, extra: Partial<UnitSprite> = {}): UnitSprite => ({
  id,
  hex: { col, row: 10 },
  kind: 'infantry',
  echelon: 'battalion',
  nation: 'uk',
  relation: 'own-seat',
  label: `${id}`,
  strength: 100,
  formation: 1,
  ...extra,
});
const NONE: ReadonlySet<number> = new Set();

describe('counter layouts', () => {
  it('has three levels of detail', () => {
    expect([5, 23.9, 24, 59, 60, 160].map(detailLevel)).toEqual([
      'far',
      'far',
      'middle',
      'middle',
      'near',
      'near',
    ]);
  });

  it('shows each unit one time at near zoom, inside its hex', () => {
    const units = Array.from({ length: 23 }, (_, i) => unit(i + 1, i < 11 ? 5 : 6 + i));
    const counters = layoutNear(new UnitIndex(units), NONE);
    expect(counters.map((c) => c.units[0]).sort((a, b) => a! - b!)).toEqual(units.map((u) => u.id));
    for (const c of counters) {
      expect(Math.abs(c.dx) + c.size / 2).toBeLessThanOrEqual(0.5);
      expect(Math.abs(c.dy) + c.size / 2).toBeLessThanOrEqual(0.5);
    }
  });

  it('shows one stack with a count at middle zoom, with a selected unit on top', () => {
    const index = new UnitIndex([unit(1, 5), unit(2, 5), unit(3, 5), unit(4, 8)]);
    const faces = layoutMiddle(index, new Set([3])).filter((c) => !c.blank);
    expect(faces.map((c) => c.count)).toEqual([3, 1]);
    expect(faces[0]!.label).toBe('3');
    expect(faces[0]!.selected).toBe(true);
  });

  it('counts each unit in one marker at far zoom and never mixes relations', () => {
    const units = Array.from({ length: 400 }, (_, i) =>
      unit(i + 1, (i * 13) % 90, {
        formation: i % 40,
        relation: (['own-seat', 'same-side', 'enemy'] as const)[(i % 40) % 3]!,
      }),
    );
    const byId = new Map(units.map((u) => [u.id, u]));
    const markers = layoutFar(new UnitIndex(units), NONE, 6);
    expect(markers.reduce((sum, m) => sum + m.count, 0)).toBe(400);
    for (const m of markers) {
      expect(new Set(m.units.map((id) => byId.get(id)!.relation))).toEqual(new Set([m.relation]));
    }
    const same = markers.filter((m) => m.relation === 'enemy');
    for (const a of same) {
      for (const b of same) {
        if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y) * 6).toBeGreaterThan(MARKER_PX);
      }
    }
  });

  it('anchors a marker on a hex that has units of the marker', () => {
    const units = [unit(1, 5), unit(2, 7), unit(3, 9)];
    const [marker] = layoutFar(new UnitIndex(units), NONE, 6);
    expect(marker!.hex.col).toBe(7);
    expect(counterAt([marker!], 'far', 6, hexToWorld(marker!.hex))).toBe(marker);
  });

  it('finds the counter under a point', () => {
    const counters = layoutNear(new UnitIndex([unit(1, 5), unit(2, 5)]), NONE);
    const centre = hexToWorld({ col: 5, row: 10 });
    expect(counterAt(counters, 'near', 90, { x: centre.x + 0.2, y: centre.y })?.units).toEqual([2]);
    expect(counterAt(counters, 'near', 90, { x: centre.x, y: centre.y + 0.4 })).toBeNull();
  });
});

describe('markers with names and moves', () => {
  const far = (units: UnitSprite[], px = 6) => layoutFar(new UnitIndex(units), NONE, px);

  it('names a marker after its largest formation', () => {
    const units = [
      unit(1, 5, { formation: 1, formationLabel: '7 Armd', echelon: 'army' }),
      unit(2, 5, { formation: 1, formationLabel: '7 Armd', echelon: 'battery' }),
      unit(3, 5, { formation: 2, formationLabel: '4 Ind' }),
    ];
    const [marker] = far(units);
    expect(marker).toMatchObject({ caption: '7 Armd +1', echelon: 'army', count: 3 });
    expect(far([unit(1, 5)])[0]!.caption).toBe('');
  });

  it('never puts a name plate over a marker or a different plate', () => {
    const units = Array.from({ length: 300 }, (_, i) =>
      unit(i + 1, (i * 7) % 90, {
        hex: { col: (i * 7) % 90, row: 10 + (i % 5) },
        formation: i % 60,
        formationLabel: `${i % 60} Inf`,
      }),
    );
    const markers = far(units);
    const captions = layoutCaptions(markers, 6, (text) => text.length * 6);
    expect(captions.length).toBeGreaterThan(3);
    const boxes = [
      ...markers.map((m) => ({ x: m.x * 6 + m.dx, y: m.y * 6 + m.dy, w: m.size, h: m.size })),
      ...captions.map((c) => ({
        x: c.marker.x * 6 + c.dx,
        y: c.marker.y * 6 + c.dy,
        w: c.width,
        h: CAPTION_PX,
      })),
    ];
    for (const plate of boxes.slice(markers.length)) {
      for (const other of boxes) {
        if (other === plate) continue;
        const clear =
          Math.abs(plate.x - other.x) >= (plate.w + other.w) / 2 - 0.001 ||
          Math.abs(plate.y - other.y) >= (plate.h + other.h) / 2 - 0.001;
        expect(clear).toBe(true);
      }
    }
  });

  it('starts moved counters at their old hexes and keeps the others', () => {
    const index = new UnitIndex([unit(1, 9), unit(2, 5), unit(3, 9)]);
    const origins = new Map([[1, { col: 5, row: 10 }]]);
    const counters = layoutMove(index, origins, (part) => layoutMiddle(part, NONE));
    expect(counters).toHaveLength(3);
    const moved = counters.find((c) => c.units[0] === 1)!;
    expect(moved.hex.col).toBe(9);
    expect(moved.drift).toEqual({ x: -4, y: 0 });
    expect(counters.filter((c) => c.drift)).toHaveLength(1);
  });

  it('starts a far marker at the marker that had most of its units', () => {
    const before = far([unit(1, 5), unit(2, 6)]);
    const after = far([unit(1, 25), unit(2, 26)]);
    const [marker] = driftMarkers(before, after, 6);
    expect(marker!.drift).toEqual({ x: -20, y: 0 });
    expect(driftMarkers(before, before, 6)[0]!.drift).toBeUndefined();
  });
});
