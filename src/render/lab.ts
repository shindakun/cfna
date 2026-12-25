/**
 * Entry of render-lab.html: the map view with synthetic counters. The e2e test and the
 * measurements use it. The game does not load it. Add `?bare` to hide the controls.
 */
import {
  DIRECTIONS,
  type Offset,
  Terrain,
  type TheatreMap,
  axialToOffset,
  decodeMap,
  hexIndex,
  inBounds,
  indexToOffset,
  neighbourIndex,
  offsetToAxial,
  range,
} from '../engine/index';
import type {
  HexRef,
  OverlayKind,
  PathOverlay,
  PickResult,
  UnitEchelon,
  UnitKind,
  UnitSprite,
} from './api';
import { lattice } from './fields';
import { IndexedDbStore, exportSave, importSave } from '../store/index';
import { createMapView } from './index';
import './labTypes';
import { ThreeMapView } from './view';

const KINDS: readonly UnitKind[] = [
  'infantry',
  'infantry',
  'infantry',
  'armour',
  'armour',
  'artillery',
  'anti-tank',
  'recon',
  'engineer',
  'anti-air',
  'supply',
  'headquarters',
];
const ECHELONS: readonly UnitEchelon[] = [
  'battalion',
  'battalion',
  'battalion',
  'company',
  'regiment',
];
const LABELS: Readonly<Partial<Record<UnitKind, string>>> = {
  infantry: 'Bn',
  armour: 'Tk',
  artillery: 'Arty',
  'anti-tank': 'AT',
  'anti-air': 'AA',
  recon: 'Rec',
  engineer: 'Eng',
  supply: 'Sup',
  headquarters: 'HQ',
};
const UNITS_PER_FORMATION = 12;
/** The synthetic front line is at Gazala. */
const FRONT_COL = 135;

/** Land hexes within a distance of the coast road, by column. */
function roadHexes(map: TheatreMap, distance: number): HexRef[][] {
  const near = new Set<number>();
  map.road.forEach((bits, index) => {
    if (bits === 0) return;
    const centre = offsetToAxial(indexToOffset(map, index));
    for (const hex of range(centre, distance).map(axialToOffset)) {
      if (!inBounds(map, hex)) continue;
      const other = hexIndex(map, hex);
      if (map.terrain[other] !== Terrain.Sea) near.add(other);
    }
  });
  const columns: HexRef[][] = Array.from({ length: map.cols }, () => []);
  for (const index of near) {
    const hex = indexToOffset(map, index);
    columns[hex.col]!.push(hex);
  }
  return columns;
}

/** Two armies along the coast road. The same count always gives the same units. */
function createUnits(map: TheatreMap, count: number): UnitSprite[] {
  const columns = roadHexes(map, 5);
  return Array.from({ length: count }, (_, i): UnitSprite => {
    const isAllied = i % 2 === 1;
    const formation = Math.floor(i / 2 / UNITS_PER_FORMATION) * 2 + (isAllied ? 1 : 0);
    // Formations are denser near the front. The rear reaches Tripoli and Alexandria.
    const depth = lattice(formation, 1, 7) ** 2.2;
    const middle = isAllied ? FRONT_COL + 3 + depth * 58 : FRONT_COL - 4 - depth * 90;
    const col = Math.round(middle + (lattice(i, 2, 7) - 0.5) * 7);
    const limited = isAllied ? Math.max(col, FRONT_COL + 1) : Math.min(col, FRONT_COL - 1);
    const list = columns[limited]!;
    const hex = list[Math.floor(lattice(i, 9, 7) * list.length)]!;
    const kind = KINDS[Math.floor(lattice(i, 3, 7) * KINDS.length)]!;
    const nation = isAllied
      ? ['uk', 'uk', 'au', 'nz', 'in', 'za', 'us', 'fr'][Math.floor(lattice(formation, 4, 7) * 8)]!
      : lattice(formation, 4, 7) < 0.45
        ? 'de'
        : 'it';
    return {
      id: i + 1,
      hex,
      kind,
      echelon: ECHELONS[Math.floor(lattice(i, 5, 7) * ECHELONS.length)]!,
      nation,
      relation: isAllied ? (formation % 4 === 1 ? 'own-seat' : 'same-side') : 'enemy',
      label: `${1 + Math.floor(lattice(i, 6, 7) * 180)} ${LABELS[kind] ?? ''}`,
      strength: 20 + Math.floor(lattice(i, 8, 7) * 81),
      formation,
      formationLabel: `${1 + (formation % 90)} ${['Armd', 'Inf', 'Mot', 'Bde'][formation % 4]!}`,
    };
  });
}

function overlayValues(map: TheatreMap, kind: OverlayKind): Uint8Array {
  const values = new Uint8Array(map.terrain.length);
  for (let i = 0; i < values.length; i++) {
    const { col, row } = indexToOffset(map, i);
    const isSea = map.terrain[i] === Terrain.Sea;
    if (kind === 'control') values[i] = isSea ? 0 : col + (row % 7) * 0.4 < FRONT_COL ? 1 : 2;
    if (kind === 'supply')
      values[i] = isSea || col < 60 ? 0 : Math.max(1, 255 - Math.abs(col - 141) * 5);
    if (kind === 'air-range') values[i] = Math.max(0, 255 - Math.hypot(col - 140, row - 79) * 7);
    if (kind === 'weather') values[i] = Math.floor(col / 24 + row / 40) % 4;
  }
  return values;
}

/** A path along the road from one column to the next. */
function roadPath(map: TheatreMap, from: Offset, steps: number): HexRef[] {
  const path: HexRef[] = [from];
  const seen = new Set([hexIndex(map, from)]);
  let index = hexIndex(map, from);
  for (let i = 0; i < steps; i++) {
    const next = DIRECTIONS.filter((d) => (map.road[index]! >> d) & 1)
      .map((d) => neighbourIndex(map, index, d))
      .find((other) => other >= 0 && !seen.has(other));
    if (next === undefined) break;
    seen.add(next);
    path.push(indexToOffset(map, next));
    index = next;
  }
  return path;
}

function demoPaths(map: TheatreMap): PathOverlay[] {
  const line = (cells: readonly (readonly [number, number])[]) =>
    cells.map(([col, row]) => ({ col, row }));
  return [
    { id: 1, style: 'move', hexes: roadPath(map, { col: 141, row: 76 }, 7) },
    {
      id: 2,
      style: 'attack',
      hexes: line([
        [137, 78],
        [136, 78],
        [135, 78],
        [134, 77],
      ]),
    },
    { id: 3, style: 'supply', hexes: roadPath(map, { col: 152, row: 83 }, 8) },
    {
      id: 4,
      style: 'preview',
      hexes: line([
        [140, 81],
        [139, 82],
        [138, 82],
        [137, 82],
        [136, 81],
      ]),
    },
  ];
}

async function start(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#map')!;
  const status = document.querySelector<HTMLElement>('#status')!;
  const panel = document.querySelector<HTMLElement>('#panel')!;
  const query = new URLSearchParams(location.search);
  document.body.classList.toggle('bare', query.has('bare'));
  const base = import.meta.env.BASE_URL;
  const [bin, json] = await Promise.all([
    fetch(`${base}map/theatre.bin`).then(async (r) => new Uint8Array(await r.arrayBuffer())),
    fetch(`${base}map/theatre.json`).then((r) => r.json() as Promise<unknown>),
  ]);
  const map = decodeMap(bin);

  const picks: PickResult[] = [];
  const contexts: PickResult[] = [];
  const hovers: (PickResult | null)[] = [];
  const cursors: HexRef[] = [];
  let readyCount = 0;
  let sawReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => (sawReady = resolve));
  let hover: PickResult | null = null;
  const report = (): void => {
    const { centerCol, centerRow, pixelsPerHex } = view.getView();
    const { drawCalls, level, counters } = view.stats();
    const last = picks.at(-1);
    status.textContent =
      `${pixelsPerHex.toFixed(1)} px/hex  centre ${centerCol.toFixed(1)}, ${centerRow.toFixed(1)}  ` +
      `${level} ${counters}  calls ${drawCalls}` +
      (hover ? `  hover ${hover.hex.col}, ${hover.hex.row}` : '') +
      (last ? `  pick ${last.hex.col}, ${last.hex.row} [${last.units.length}]` : '');
  };
  const created = performance.now();
  const view = new ThreeMapView(canvas, {
    onPick: (pick) => {
      picks.push(pick);
      view.setSelection(pick.units.slice(0, 1), pick.hex);
      report();
    },
    onContext: (pick) => {
      contexts.push(pick);
      report();
    },
    onHover: (pick) => {
      hovers.push(pick);
      hover = pick;
      report();
    },
    onViewChange: () => report(),
    onCursor: (hex) => cursors.push(hex),
    onReady: () => {
      readyCount += 1;
      sawReady();
    },
  });
  const construct = performance.now() - created;
  const before = performance.now();
  view.setMap({ bin, json });
  const decodeAndBuild = performance.now() - before;
  // `?sync` measures a first frame that does not wait for the shader compiler.
  if (query.has('sync')) view.drawAndWait();
  const syncFrame = performance.now() - before;
  await ready;
  const firstFrame = performance.now() - before;

  const setCount = (count: number): void => view.setUnits(createUnits(map, count));
  const setOverlay = (kind: OverlayKind): void =>
    view.setOverlay(kind, kind === 'none' ? undefined : overlayValues(map, kind));
  const setDemo = (on: boolean): void => {
    view.setPaths(on ? demoPaths(map) : []);
    view.setHighlight(
      on
        ? range(offsetToAxial({ col: 140, row: 79 }), 4)
            .map(axialToOffset)
            .filter((hex) => inBounds(map, hex))
            .filter((hex) => map.terrain[hexIndex(map, hex)] !== Terrain.Sea)
        : [],
    );
  };

  const button = (text: string, action: () => void): void => {
    const element = document.createElement('button');
    element.textContent = text;
    element.addEventListener('click', () => {
      action();
      report();
    });
    panel.append(element);
  };
  const tobruk = { centerCol: 141, centerRow: 76 };
  button('Whole map', () => view.setView({ ...tobruk, pixelsPerHex: 1 }, true));
  button('Middle', () => view.setView({ ...tobruk, pixelsPerHex: 36 }, true));
  button('Near', () => view.setView({ ...tobruk, pixelsPerHex: 90 }, true));
  for (const count of [0, 300, 1000, 3000]) button(`${count} units`, () => setCount(count));
  for (const kind of ['none', 'control', 'supply', 'air-range', 'weather'] as const) {
    button(kind === 'none' ? 'No overlay' : kind, () => setOverlay(kind));
  }
  let demo = false;
  button('Paths', () => setDemo((demo = !demo)));

  if (!query.has('first')) setCount(3000);
  window.lab = {
    createMapView,
    store: { open: (name) => IndexedDbStore.open({ name }), exportSave, importSave },
    cursors,
    readyCount: () => readyCount,
    view,
    map,
    picks,
    contexts,
    hovers,
    times: { construct, decodeAndBuild, syncFrame, firstFrame },
    setCount,
    setOverlay,
    setDemo,
  };
  report();
  canvas.dataset.ready = 'true';
}

void start();
