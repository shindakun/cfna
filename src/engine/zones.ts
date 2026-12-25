/** Zones of influence. See docs/rules/03-movement.md section 6.1. */
import { hexCount } from './hex';
import type { TheatreMap } from './map';
import { neighbourTable, zoneSides } from './marchTable';
import { type GameState, OFF_MAP, Posture, Side, type Unit, UnitKind } from './types';
import { conditionOf } from './units';

export const ZoneLevel = { None: 0, Light: 1, Full: 2 } as const;
export type ZoneLevel = (typeof ZoneLevel)[keyof typeof ZoneLevel];

/** The influence of a unit on the adjacent hexes. */
export function zoneLevel(state: GameState, unit: Unit): ZoneLevel {
  if (unit.hex === OFF_MAP || conditionOf(state, unit).strength === 0) return ZoneLevel.None;
  switch (unit.kind) {
    case UnitKind.Headquarters:
    case UnitKind.Supply:
      return ZoneLevel.None;
    case UnitKind.Artillery:
    case UnitKind.AntiAircraft:
      return ZoneLevel.Light;
    default:
      return unit.posture === Posture.Screen || unit.posture === Posture.FallBackIfPressed
        ? ZoneLevel.Light
        : ZoneLevel.Full;
  }
}

/** Counts, for each hex and side, the units that influence it. It follows each move. */
export class ZoneField {
  private readonly neighbours: Int32Array;
  private readonly sides: Uint8Array;
  /** Index: hex * 4 + side code. The side code is 0 or 1 for full and 2 or 3 for light. */
  private readonly counts: Uint16Array;

  constructor(map: TheatreMap) {
    this.neighbours = neighbourTable(map);
    this.sides = zoneSides(map);
    this.counts = new Uint16Array(hexCount(map) * 4);
  }

  /** Adds (`change` = 1) or removes (`change` = -1) the zone of a unit in a hex. */
  change(hex: number, side: Side, level: ZoneLevel, change: 1 | -1): void {
    if (level === ZoneLevel.None) return;
    const sides = this.sides[hex]!;
    const code = zoneCode(side, level);
    for (let direction = 0; direction < 6; direction++) {
      if (((sides >>> direction) & 1) === 0) continue;
      const at = this.neighbours[hex * 6 + direction]! * 4 + code;
      this.counts[at] = this.counts[at]! + change;
    }
  }

  isFull(hex: number, side: Side): boolean {
    return this.counts[hex * 4 + zoneCode(side, ZoneLevel.Full)]! > 0;
  }

  isLight(hex: number, side: Side): boolean {
    return this.counts[hex * 4 + zoneCode(side, ZoneLevel.Light)]! > 0;
  }
}

function zoneCode(side: Side, level: ZoneLevel): number {
  return (side === Side.Axis ? 0 : 1) + (level === ZoneLevel.Full ? 0 : 2);
}
