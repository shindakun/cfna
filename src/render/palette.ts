/** All colours of the map view. docs/rules/13-map-view.md section 4 lists them. */
import { Terrain } from '../engine/index';

/** An sRGB colour with parts from 0 to 1. The shaders write sRGB values with no conversion. */
export type Rgb = readonly [number, number, number];

export function rgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** Colour of each terrain class. The index is the terrain id. */
export const TERRAIN_COLOURS: Readonly<Record<Terrain, string>> = {
  [Terrain.Sea]: '#8fb8c0',
  [Terrain.Coast]: '#efe0b4',
  [Terrain.FlatDesert]: '#ead29c',
  [Terrain.StonyDesert]: '#d9bf90',
  [Terrain.SandSea]: '#f0c878',
  [Terrain.SaltMarsh]: '#b7c3b8',
  [Terrain.Rough]: '#c7a273',
  [Terrain.Hills]: '#bf9a68',
  [Terrain.Mountains]: '#a37a55',
  [Terrain.EscarpmentEdge]: '#d3b27f',
  [Terrain.Cultivated]: '#bcc47c',
  [Terrain.Urban]: '#a08d84',
  [Terrain.Delta]: '#8fb364',
  [Terrain.Wadi]: '#cdb88c',
};

export const SEA_SHALLOW = '#a9cdcf';
export const SEA_DEEP = '#6d9fb0';
export const TABLE = '#2b2418';
export const INK = '#33261a';

export interface NationColours {
  /** Counter background. */
  readonly body: string;
  /** Symbol and text. */
  readonly ink: string;
}

const LIGHT = '#fffaf0';
const DARK = '#1d1712';

/** Counter colours by nation code. */
export const NATIONS: Readonly<Record<string, NationColours>> = {
  de: { body: '#5b6870', ink: LIGHT },
  it: { body: '#3f7350', ink: LIGHT },
  uk: { body: '#b4573d', ink: LIGHT },
  us: { body: '#66702f', ink: LIGHT },
  fr: { body: '#2f5f9e', ink: LIGHT },
  au: { body: '#8a5a2b', ink: LIGHT },
  nz: { body: '#2b2f38', ink: LIGHT },
  in: { body: '#7a4a86', ink: LIGHT },
  za: { body: '#2a7f86', ink: LIGHT },
  pl: { body: '#a8324c', ink: LIGHT },
  gr: { body: '#8fc3e0', ink: DARK },
};
export const UNKNOWN_NATION: NationColours = { body: '#e9e2d2', ink: DARK };

export function nationColours(nation: string): NationColours {
  return NATIONS[nation.toLowerCase()] ?? UNKNOWN_NATION;
}

/** Borders and marks that show how a counter relates to the player. */
export const RELATION = { own: '#ffd84a', same: '#f6efdf', enemy: '#c4161c' } as const;

export const PATH_STYLES = {
  move: { core: '#1f5fbf', casing: '#ffffff' },
  attack: { core: '#c4161c', casing: '#ffffff' },
  supply: { core: '#1d7a46', casing: '#ffffff' },
  preview: { core: '#ffffff', casing: '#1d1712' },
} as const;

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast ratio of two colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
}
