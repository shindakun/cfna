/** Reads the places and names of theatre.json, and gives each one a rank and a symbol. */
import type { HexRef } from './api';

export type PlaceSymbol = 'fortress' | 'port' | 'town' | 'airfield' | 'named';

export interface Place {
  readonly id: string;
  readonly name: string;
  readonly hex: HexRef;
  readonly symbol: PlaceSymbol;
  /** More functions of the place. The label shows them as small marks. */
  readonly extras: readonly PlaceSymbol[];
  readonly rank: number;
  /** Position in the list of places of the same hex. */
  readonly stack: number;
}

export interface AreaName {
  readonly name: string;
  readonly hex: HexRef;
  readonly kind: 'sea' | 'country' | 'province' | 'region';
  readonly rank: number;
}

const SYMBOLS: readonly PlaceSymbol[] = ['fortress', 'port', 'town', 'airfield', 'named'];
const SYMBOL_RANK = { fortress: 60, port: 50, town: 30, airfield: 20, named: 10 } as const;

/** Places that a player looks for first. The list only sets the order of the labels. */
const KEY_PLACES = [
  'tobruk',
  'tripoli',
  'alexandria',
  'benghazi',
  'tunis',
  'cairo',
  'el-agheila',
  'el-alamein',
  'mersa-matruh',
  'derna',
  'sirte',
  'bardia',
  'valletta',
  'gabes',
  'suez',
  'port-said',
  'sidi-barrani',
  'agedabia',
  'misurata',
  'sfax',
  'siwa',
  'gazala',
  'mechili',
  'bir-hacheim',
  'mersa-brega',
  'mareth',
];

/** Names of seas and countries. They are decoration. No rule uses them. */
const DECORATION: readonly AreaName[] = [
  { name: 'MEDITERRANEAN SEA', hex: { col: 97, row: 43 }, kind: 'sea', rank: 95 },
  { name: 'Gulf of Sirte', hex: { col: 86, row: 80 }, kind: 'sea', rank: 58 },
  { name: 'Gulf of Gabes', hex: { col: 21, row: 48 }, kind: 'sea', rank: 28 },
  { name: 'LIBYA', hex: { col: 80, row: 113 }, kind: 'country', rank: 90 },
  { name: 'EGYPT', hex: { col: 186, row: 114 }, kind: 'country', rank: 90 },
  { name: 'TUNISIA', hex: { col: 8, row: 36 }, kind: 'province', rank: 57 },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readEntries(json: unknown, key: string): (Record<string, unknown> & { hex: HexRef })[] {
  const list = isRecord(json) ? json[key] : undefined;
  if (!Array.isArray(list)) return [];
  return list.filter(isRecord).flatMap((entry) => {
    const { col, row, name } = entry;
    if (typeof col !== 'number' || typeof row !== 'number' || typeof name !== 'string') return [];
    return [{ ...entry, hex: { col, row } }];
  });
}

export function readPlaces(json: unknown): Place[] {
  const found = readEntries(json, 'features').map((entry) => {
    const kinds: unknown[] = Array.isArray(entry.kinds) ? entry.kinds : [];
    const symbols = SYMBOLS.filter((s) => kinds.includes(s));
    const symbol = symbols[0] ?? 'named';
    const id = String(entry.id);
    const key = KEY_PLACES.indexOf(id);
    return {
      id,
      name: String(entry.name),
      hex: entry.hex,
      symbol,
      extras: symbols.slice(1).filter((s) => s === 'port' || s === 'airfield'),
      rank: SYMBOL_RANK[symbol] + (key < 0 ? 0 : 40 - key),
    };
  });
  const used = new Map<string, number>();
  return found
    .sort((a, b) => b.rank - a.rank || (a.id < b.id ? -1 : 1))
    .map((place) => {
      const hex = `${place.hex.col},${place.hex.row}`;
      const stack = used.get(hex) ?? 0;
      used.set(hex, stack + 1);
      return { ...place, stack };
    });
}

export function readAreas(json: unknown): AreaName[] {
  const regions = readEntries(json, 'names')
    .filter((entry) => entry.kind === 'region')
    .map((entry) => ({
      name: String(entry.name),
      hex: entry.hex,
      kind: 'region' as const,
      rank: 45,
    }));
  return regions.length > 0 ? [...DECORATION, ...regions] : [];
}
