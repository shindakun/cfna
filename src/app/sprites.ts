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

const ECHELONS: Record<Echelon, UnitEchelon> = {
  [Echelon.Army]: 'army',
  [Echelon.Corps]: 'corps',
  [Echelon.Division]: 'division',
  [Echelon.Brigade]: 'brigade',
  [Echelon.Regiment]: 'regiment',
  [Echelon.Battalion]: 'battalion',
  [Echelon.Company]: 'company',
  [Echelon.Battery]: 'battery',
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
export function shortLabel(fullName: string): string {
  // "(test)" marks an invented unit. The counter has no room for it.
  const name = fullName.replace(/\s*\([^)]*\)/g, '');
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
  const formations = new Map(view.formations.map((item) => [item.id, item.name]));
  const own = view.units
    .filter((unit) => unit.hex >= 0)
    .map((unit): UnitSprite => {
      const formation = unit.attachedTo || unit.formation;
      const name = formations.get(formation);
      return {
        id: unit.id,
        hex: indexToOffset(grid, unit.hex),
        kind: KINDS[unit.kind],
        echelon: ECHELONS[unit.echelon],
        nation: NATIONS[unit.nation],
        relation: unit.owner === activeSeat ? 'own-seat' : 'same-side',
        label: shortLabel(unit.name),
        strength: view.conditions.get(unit.id)?.strength ?? 100,
        formation,
        ...(name === undefined ? {} : { formationLabel: shortLabel(name) }),
      };
    });
  // The label of a contact is a question mark until an own unit was next to it.
  const enemy = view.enemyContacts.map((contact): UnitSprite => ({
    id: contact.unit,
    hex: indexToOffset(grid, contact.hex),
    kind: KINDS[contact.kind],
    echelon: ECHELONS[contact.echelon],
    nation: NATIONS[contact.nation],
    relation: 'enemy',
    label: contact.identified ? 'Enemy' : '?',
    strength: 100,
    formation: 0,
  }));
  return [...own, ...enemy];
}
