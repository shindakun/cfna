/**
 * A small synthetic map and scenario for tests, simulated clients and the golden record.
 * All names and positions are invented.
 */
import { ByteWriter } from './bytes';
import { type GridSize, hexCount } from './hex';
import {
  HexFlag,
  MAP_VERSION,
  type TheatreMap,
  Terrain,
  decodeMap,
  mapRef,
  registerMap,
} from './map';
import type { Scenario, ScenarioCommand, ScenarioFormation, ScenarioUnit } from './scenario';
import { CommandFunction, Echelon, Nation, Side, UnitKind } from './types';

/** The 8 bytes of one hex record, in the order of design section 6.4. */
export type HexRecord = readonly [number, number, number, number, number, number, number, number];

/** Makes the bytes of a map file. `recordAt` gives the record of each hex index. */
export function buildMapFile(grid: GridSize, recordAt: (index: number) => HexRecord): Uint8Array {
  const writer = new ByteWriter();
  for (const letter of [0x43, 0x46, 0x4e, 0x41]) writer.u8(letter);
  writer.u16(MAP_VERSION);
  writer.u16(grid.cols);
  writer.u16(grid.rows);
  for (let i = 0; i < hexCount(grid); i++) for (const byte of recordAt(i)) writer.u8(byte);
  return writer.finish();
}

export const TEST_GRID: GridSize = { cols: 20, rows: 12 };

/** 20 by 12 hexes: two rows of sea, one row of coast with a road, then desert. */
export function buildTestMap(): TheatreMap {
  // Direction bits 0 and 3: east and west.
  const eastWest = 0b001001;
  return decodeMap(
    buildMapFile(TEST_GRID, (index) => {
      const col = index % TEST_GRID.cols;
      const row = (index - col) / TEST_GRID.cols;
      if (row < 2) return [Terrain.Sea, 0, 0, 0, 0, 0, 0, 0];
      if (row > 2) return [Terrain.FlatDesert, row < 8 ? 1 : 2, 0, 0, 0, 0, 0, 0];
      const isEnd = col === 0 || col === TEST_GRID.cols - 1;
      const road = col === 0 ? 0b000001 : isEnd ? 0b001000 : eastWest;
      const flags = isEnd ? HexFlag.Port | HexFlag.Town | HexFlag.Water : 0;
      return [Terrain.Coast, 0, 0, 0, road, 0, 0, flags];
    }),
  );
}

/** Builds one side: an army with two divisions, 8 units and 5 commands. */
function buildSide(side: Side, nation: Nation, name: string, column: (offset: number) => number) {
  // Axis ids start at 1. Allied ids start at 101.
  const base = side === Side.Axis ? 0 : 100;
  const formation = (
    id: number,
    title: string,
    echelon: Echelon,
    parent: number,
    headquarters: number,
  ): ScenarioFormation => ({
    id: base + id,
    name: `${name} ${title}`,
    side,
    nation,
    echelon,
    parent: parent && base + parent,
    headquarters: headquarters && base + headquarters,
  });
  const unit = (
    id: number,
    title: string,
    kind: UnitKind,
    parent: number,
    col: number,
    row: number,
  ): ScenarioUnit => ({
    id: base + id,
    name: `${name} ${title}`,
    kind,
    echelon: Echelon.Battalion,
    formation: base + parent,
    hex: { col: column(col), row },
  });
  const command = (
    id: number,
    title: string,
    formations: number[],
    units: number[],
    functions: CommandFunction[],
  ): ScenarioCommand => ({
    id: base + id,
    name: `${name} ${title}`,
    side,
    formations: formations.map((at) => base + at),
    units: units.map((at) => base + at),
    functions,
  });
  return {
    formations: [
      formation(1, 'Army', Echelon.Army, 0, 1),
      formation(2, 'North Division', Echelon.Division, 1, 2),
      formation(3, 'South Division', Echelon.Division, 1, 5),
    ],
    units: [
      unit(1, 'Army Headquarters', UnitKind.Headquarters, 1, 1, 3),
      unit(2, 'North Headquarters', UnitKind.Headquarters, 2, 5, 3),
      unit(3, 'North Infantry', UnitKind.Infantry, 2, 7, 2),
      unit(4, 'North Artillery', UnitKind.Artillery, 2, 6, 3),
      unit(5, 'South Headquarters', UnitKind.Headquarters, 3, 5, 7),
      unit(6, 'South Armour', UnitKind.Armour, 3, 7, 7),
      unit(7, 'South Reconnaissance', UnitKind.Reconnaissance, 3, 7, 9),
      unit(8, 'Supply Column', UnitKind.Supply, 1, 2, 3),
    ],
    commands: [
      command(1, 'Theatre Command', [1], [], [CommandFunction.Sea]),
      command(2, 'North Command', [2], [], []),
      command(3, 'South Command', [3], [], []),
      command(4, 'Supply Service', [], [8], [CommandFunction.Supply]),
      command(5, 'Air Command', [], [], [CommandFunction.Air]),
    ],
  };
}

/** A 28-day scenario with 16 units and seat lists for 2, 3 and 10 seats. */
export function buildTestScenario(): Scenario {
  const map = buildTestMap();
  registerMap(map);
  const axis = buildSide(Side.Axis, Nation.Italy, 'Axis', (col) => col);
  const allies = buildSide(Side.Allies, Nation.Commonwealth, 'Allied', (col) => 19 - col);
  const axisSeat = (commanderInChief: boolean, commands: readonly number[]) => ({
    side: Side.Axis,
    commanderInChief,
    commands,
  });
  const alliedSeat = (commanderInChief: boolean, commands: readonly number[]) => ({
    side: Side.Allies,
    commanderInChief,
    commands,
  });
  return {
    id: 'test',
    name: 'Test Scenario',
    map: mapRef(map),
    startDay: 0,
    endDay: 28,
    formations: [...axis.formations, ...allies.formations],
    units: [...axis.units, ...allies.units],
    commands: [...axis.commands, ...allies.commands],
    seatLists: [
      [axisSeat(true, [1, 2, 3, 4, 5]), alliedSeat(true, [101, 102, 103, 104, 105])],
      [
        axisSeat(true, [1, 2, 3, 4, 5]),
        alliedSeat(true, [101, 102, 104]),
        alliedSeat(false, [103, 105]),
      ],
      [
        ...[1, 2, 3, 4, 5].map((id) => axisSeat(id === 1, [id])),
        ...[101, 102, 103, 104, 105].map((id) => alliedSeat(id === 101, [id])),
      ],
    ],
    control: [
      { side: Side.Axis, hexes: [{ col: 0, row: 2 }] },
      { side: Side.Allies, hexes: [{ col: 19, row: 2 }] },
    ],
  };
}
