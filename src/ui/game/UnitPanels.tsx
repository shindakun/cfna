import type { SideView, Unit } from '../../engine/index';
import type { MapSource } from '../../render/api';
import type { GameModel } from '../model';
import { Icon } from '../parts';
import {
  BAND_NAMES,
  ECHELON_NAMES,
  FLAG_NAMES,
  KIND_NAMES,
  NATION_NAMES,
  POSTURE_NAMES,
  TERRAIN_NAMES,
  count,
  hexText,
  standingText,
} from '../text';
import type { Selection } from './MapPane';

/** The panels that show units and formations of the own side. */

/** Marks whose unit it is, with a sign and with words. */
export function Relation({ unit, seat }: { unit: Pick<Unit, 'owner'>; seat: number | null }) {
  return unit.owner === seat ? (
    <span class="owner owner--own">
      <Icon name="star" />
      Your seat
    </span>
  ) : (
    <span class="owner">Seat {unit.owner + 1}</span>
  );
}

export function UnitPanel(props: {
  model: GameModel;
  selection: Selection;
  source: MapSource | null;
  onUnit: (unit: Unit) => void;
}) {
  const { model, selection, source } = props;
  const { hex } = selection;
  const view = model.view!;
  if (!hex) {
    return (
      <p class="empty">
        Nothing is selected. Select a hex on the map, or a unit in the formation list.
      </p>
    );
  }
  const units = selection.units.flatMap(
    (id) => view.side.units.find((unit) => unit.id === id) ?? [],
  );
  const contacts = view.side.enemyContacts.filter((item) => selection.units.includes(item.unit));
  const unit = units.find((item) => item.id === selection.unit);
  return (
    <div class="stack" data-testid="unit-panel">
      <div>
        <h3>Hex {hexText(hex)}</h3>
        {source && <p class="hint">{hexDescription(source, hex)}</p>}
      </div>
      {units.length === 0 && contacts.length === 0 && <p class="empty">No known unit is here.</p>}
      {contacts.length > 0 && <p>{count(contacts.length, 'enemy unit')} seen here.</p>}
      {units.length > 1 && (
        <ul class="unit-list" aria-label="Units in this hex">
          {units.map((item) => (
            <li key={item.id}>
              <UnitButton
                unit={item}
                seat={model.activeSeat}
                selected={item.id === selection.unit}
                onClick={() => {
                  props.onUnit(item);
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {unit && <UnitFacts unit={unit} side={view.side} seat={model.activeSeat} />}
    </div>
  );
}

function UnitFacts({ unit, side, seat }: { unit: Unit; side: SideView; seat: number | null }) {
  const names: string[] = [];
  for (let id = unit.attachedTo || unit.formation; id !== 0;) {
    const formation = side.formations.find((item) => item.id === id);
    if (!formation) break;
    names.push(formation.name);
    id = formation.parent;
  }
  const orders = side.standing.filter((order) => order.unit === unit.id);
  return (
    <article class="unit-card">
      <h3>{unit.name}</h3>
      <Relation unit={unit} seat={seat} />
      <dl class="facts">
        <dt>Type</dt>
        <dd>
          {KIND_NAMES[unit.kind]}, {ECHELON_NAMES[unit.echelon].toLowerCase()}
        </dd>
        <dt>Nation</dt>
        <dd>{NATION_NAMES[unit.nation]}</dd>
        <dt>Formation</dt>
        <dd>{names.join(', ')}</dd>
        <dt>Posture</dt>
        <dd>{POSTURE_NAMES[unit.posture]}</dd>
        <dt>Standing orders</dt>
        <dd>{orders.length > 0 ? orders.map(standingText).join(', ') : 'None'}</dd>
      </dl>
      <p class="hint">Milestones M3 and M4 add movement, personnel, tanks and guns.</p>
    </article>
  );
}

function UnitButton(props: {
  unit: Unit;
  seat: number | null;
  selected: boolean;
  onClick: () => void;
}) {
  const { unit } = props;
  return (
    <button
      type="button"
      class="unit-row"
      aria-pressed={props.selected}
      onClick={props.onClick}
      data-unit={unit.id}
    >
      <span class="unit-row__name">{unit.name}</span>
      <span class="unit-row__kind">{KIND_NAMES[unit.kind]}</span>
      <Relation unit={unit} seat={props.seat} />
    </button>
  );
}

/** The order of battle of the own side, as a tree. */
export function FormationPanel(props: {
  model: GameModel;
  selected: number | null;
  onUnit: (unit: Unit) => void;
}) {
  const { model } = props;
  const { side } = model.view!;
  if (side.formations.length === 0) {
    return <p class="empty">You hold no seat in this game, so the app shows no units.</p>;
  }
  const branch = (parent: number) => (
    <ul class="tree">
      {side.formations
        .filter((formation) => formation.parent === parent)
        .map((formation) => (
          <li key={formation.id}>
            <details open>
              <summary>
                <span class="tree__name">{formation.name}</span>
                <span class="tree__meta">
                  {ECHELON_NAMES[formation.echelon]},{' '}
                  {formation.owner === model.activeSeat
                    ? 'your seat'
                    : `seat ${formation.owner + 1}`}
                </span>
              </summary>
              <ul class="unit-list">
                {side.units
                  .filter((unit) => (unit.attachedTo || unit.formation) === formation.id)
                  .map((unit) => (
                    <li key={unit.id}>
                      <UnitButton
                        unit={unit}
                        seat={model.activeSeat}
                        selected={unit.id === props.selected}
                        onClick={() => {
                          props.onUnit(unit);
                        }}
                      />
                    </li>
                  ))}
              </ul>
              {side.formations.some((item) => item.parent === formation.id) && branch(formation.id)}
            </details>
          </li>
        ))}
    </ul>
  );
  return branch(0);
}

/** Reads one record of the map file. See design section 6.4. */
function hexDescription(source: MapSource, hex: { col: number; row: number }): string {
  const { bin, json } = source;
  const cols = new DataView(bin.buffer, bin.byteOffset).getUint16(6, true);
  const at = 10 + (hex.row * cols + hex.col) * 8;
  const terrain = bin[at]!;
  const flags = bin[at + 7]!;
  const parts = [TERRAIN_NAMES[terrain] ?? 'Unknown terrain'];
  const { features } = json as { features?: { name: string; col: number; row: number }[] };
  const names = (features ?? []).filter((item) => item.col === hex.col && item.row === hex.row);
  const known = FLAG_NAMES.filter((_, bit) => (flags & (1 << bit)) !== 0);
  const text = [parts[0], ...(terrain === 0 ? [] : [BAND_NAMES[bin[at + 1]!]]), ...known].join(
    ', ',
  );
  return names.length > 0 ? `${names.map((item) => item.name).join(', ')}. ${text}.` : `${text}.`;
}
