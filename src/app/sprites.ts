// The page takes the id tables only. The rules engine loads in the worker.
import type { GridSize, SeatId, SideView } from '../engine/index';
import { indexToOffset } from '../engine/hex';
import { Echelon, Nation, UnitKind } from '../engine/types';
import type { UnitEchelon, UnitKind as SpriteKind, UnitSprite } from '../render/api';

/** Builds the counters of the map from the view of one side. The view holds the fog of war. */

const KINDS: Record<UnitKind, SpriteKind> = {
  [UnitKind.Headquarters]: 'headquarters',
  [UnitKind.Infantry]: 'infantry',
  [UnitKind.Armour]: 'armour',
  [UnitKind.Reconnaissance]: 'recon',
  [UnitKind.Artillery]: 'artillery',
  [UnitKind.AntiTank]: 'anti-tank',
  [UnitKind.AntiAircraft]: 'anti-air',
  [UnitKind.Engineer]: 'engineer',
  [UnitKind.Supply]: 'supply',
};

/** The map view has no mark for an army or a battery. The nearest mark stands in. */
const ECHELONS: Record<Echelon, UnitEchelon> = {
  [Echelon.Army]: 'corps',
  [Echelon.Corps]: 'corps',
  [Echelon.Division]: 'division',
  [Echelon.Brigade]: 'brigade',
  [Echelon.Regiment]: 'regiment',
  [Echelon.Battalion]: 'battalion',
  [Echelon.Company]: 'company',
  [Echelon.Battery]: 'company',
};

const NATIONS: Record<Nation, string> = {
  [Nation.Italy]: 'it',
  [Nation.Germany]: 'de',
  [Nation.Commonwealth]: 'uk',
  [Nation.UnitedStates]: 'us',
  [Nation.France]: 'fr',
};

const MAX_LABEL = 8;

/** A short name for a counter: the full name when it fits, or numbers and first letters. */
export function shortLabel(name: string): string {
  if (name.length <= MAX_LABEL) return name;
  return name
    .split(/\s+/)
    .map((word) => (/^\d/.test(word) ? `${word} ` : word.charAt(0).toUpperCase()))
    .join('')
    .trim()
    .slice(0, MAX_LABEL);
}

/** `activeSeat` is the seat that the player looks through. Null gives no seat of its own. */
export function buildSprites(
  view: SideView,
  grid: GridSize,
  activeSeat: SeatId | null,
): UnitSprite[] {
  const own = view.units
    .filter((unit) => unit.hex >= 0)
    .map((unit): UnitSprite => ({
      id: unit.id,
      hex: indexToOffset(grid, unit.hex),
      kind: KINDS[unit.kind],
      echelon: ECHELONS[unit.echelon],
      nation: NATIONS[unit.nation],
      relation: unit.owner === activeSeat ? 'own-seat' : 'same-side',
      label: shortLabel(unit.name),
      // M4 adds strength to the engine. Each unit is complete until then.
      strength: 100,
      formation: unit.attachedTo || unit.formation,
    }));
  // A contact names a unit and a hex only. M10 adds the kind and the nation.
  const enemy = view.enemyContacts.map((contact): UnitSprite => ({
    id: contact.unit,
    hex: indexToOffset(grid, contact.hex),
    kind: 'infantry',
    echelon: 'battalion',
    nation: '',
    relation: 'enemy',
    label: '?',
    strength: 100,
    formation: 0,
  }));
  return [...own, ...enemy];
}
