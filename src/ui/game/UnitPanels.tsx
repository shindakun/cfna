import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { Formation, Order, Unit } from '../../engine/index';
import type { MapSource } from '../../render/api';
import type { GameModel, SeatId } from '../model';
import { Button, Icon } from '../parts';
import type { Places } from '../places';
import {
  BAND_NAMES,
  ECHELON_NAMES,
  FLAG_NAMES,
  KIND_NAMES,
  MOBILITY_NAMES,
  NATION_NAMES,
  POSTURE_NAMES,
  TERRAIN_NAMES,
  contactName,
  hexText,
  seenText,
} from '../text';
import type { Selection } from './MapPane';
import { orderText } from './OrdersPanel';
import type { OrderBook } from './useOrders';

/** The panels that show units and formations of the own side. */

/** False while the player writes orders for an absent seat. */
export const IsOwnSeat = createContext(true);

/** Marks whose unit it is, with a sign and with words. */
export function Relation({ unit, seat }: { unit: Pick<Unit, 'owner'>; seat: number | null }) {
  const isOwnSeat = useContext(IsOwnSeat);
  return unit.owner === seat ? (
    <span class="owner owner--own">
      <Icon name="star" />
      {isOwnSeat ? 'Your seat' : `Seat ${unit.owner + 1}`}
    </span>
  ) : (
    <span class="owner">Seat {unit.owner + 1}</span>
  );
}

export function UnitPanel(props: {
  model: GameModel;
  book: OrderBook;
  places: Places;
  selection: Selection;
  source: MapSource | null;
  onUnit: (unit: number) => void;
}) {
  const { model, book, places, selection, source } = props;
  const { hex, inHex, units: chosen } = selection;
  const { side } = model.view!;
  if (!hex && chosen.length === 0) {
    return (
      <p class="empty">
        Nothing is selected. Select a unit or a hex on the map, or a unit in the formation list.
      </p>
    );
  }
  const list = hex ? inHex : chosen;
  const units = list.flatMap((id) => side.units.find((unit) => unit.id === id) ?? []);
  const contacts = side.enemyContacts.filter((item) => list.includes(item.unit));
  const unit = chosen.length === 1 ? units.find((item) => item.id === chosen[0]) : undefined;
  return (
    <div class="stack" data-testid="unit-panel">
      {unit && <UnitFacts unit={unit} model={model} book={book} places={places} />}
      {units.length > (unit ? 1 : 0) && (
        <ul class="unit-list" aria-label={hex ? 'Units in this hex' : 'Selected units'}>
          {units.map((item) => (
            <li key={item.id}>
              <UnitButton
                unit={item}
                seat={book.seat}
                selected={chosen.includes(item.id)}
                onClick={() => {
                  props.onUnit(item.id);
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {contacts.map((contact) => (
        <article class="unit-card" key={contact.unit}>
          <h3>{contactName(contact)}</h3>
          <dl class="facts">
            <dt>Size</dt>
            <dd>
              {contact.identified
                ? ECHELON_NAMES[contact.echelon]
                : 'Not known. No unit of yours was next to it'}
            </dd>
            <dt>Sighting</dt>
            <dd>{seenText(contact, side.calendar.dayIndex)}</dd>
          </dl>
        </article>
      ))}
      {hex && (
        <div>
          <h3>Hex {hexText(hex)}</h3>
          {source && <p class="hint">{hexDescription(source, hex)}</p>}
          {list.length === 0 && <p class="hint">Your side sees no unit here.</p>}
        </div>
      )}
    </div>
  );
}

function UnitFacts(props: { unit: Unit; model: GameModel; book: OrderBook; places: Places }) {
  const { unit, model, book, places } = props;
  const { side } = model.view!;
  const names: string[] = [];
  for (let id = unit.attachedTo || unit.formation; id !== 0;) {
    const formation = side.formations.find((item) => item.id === id);
    if (!formation) break;
    names.push(formation.name);
    id = formation.parent;
  }
  const state = side.conditions.get(unit.id);
  const own = unit.owner === book.seat;
  const lines = own ? book.lines.filter((line) => orderUnitId(line.order) === unit.id) : [];
  return (
    <article class="unit-card">
      <h3>{unit.name}</h3>
      <Relation unit={unit} seat={book.seat} />
      <dl class="facts">
        <dt>Type</dt>
        <dd>
          {KIND_NAMES[unit.kind]}, {ECHELON_NAMES[unit.echelon].toLowerCase()}
          {state && `. ${MOBILITY_NAMES[state.mobility]}`}
        </dd>
        <dt>Nation</dt>
        <dd>{NATION_NAMES[unit.nation]}</dd>
        <dt>Formation</dt>
        <dd>{names.join(', ') || 'None'}</dd>
        {state && (
          <>
            <dt>Strength</dt>
            <dd>{state.strength} %</dd>
            <dt>Cohesion</dt>
            <dd>{state.cohesion} %</dd>
            <dt>Fatigue</dt>
            <dd>{state.fatigue} %</dd>
          </>
        )}
        <dt>Posture</dt>
        <dd>{POSTURE_NAMES[unit.posture]}</dd>
        {own && (
          <>
            <dt>Orders</dt>
            <dd>
              {lines.length === 0
                ? 'None. It holds'
                : lines.map((line) => (
                    <div key={line.key}>
                      {line.state === 'cancelled'
                        ? 'The move is cancelled'
                        : orderText(model, places, line.order).text}
                      {line.issue && <span class="hint--error"> {line.issue}</span>}
                    </div>
                  ))}
            </dd>
          </>
        )}
      </dl>
    </article>
  );
}

const orderUnitId = (order: Order): number | null => ('unit' in order ? order.unit : null);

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
  /** The seat that gives orders now. */
  seat: SeatId | null;
  selected: readonly number[];
  onUnit: (unit: number) => void;
  /** Selects many units for one order. */
  onUnits: (units: readonly number[]) => void;
}) {
  const { model, seat, selected } = props;
  const isOwnSeat = useContext(IsOwnSeat);
  const { side } = model.view!;
  if (side.formations.length === 0) {
    return <p class="empty">You hold no seat in this game, so the app shows no units.</p>;
  }
  const parts = (id: number): readonly Formation[] =>
    side.formations.filter((formation) => formation.parent === id);
  const unitsOf = (id: number): readonly Unit[] =>
    side.units.filter((unit) => (unit.attachedTo || unit.formation) === id);
  const ownUnits = (id: number): number[] => [
    ...unitsOf(id)
      .filter((unit) => unit.owner === seat && unit.hex >= 0)
      .map((unit) => unit.id),
    ...parts(id).flatMap((part) => ownUnits(part.id)),
  ];
  const branch = (parent: number) => (
    <ul class="tree">
      {parts(parent).map((formation) => {
        const own = ownUnits(formation.id);
        return (
          <li key={formation.id}>
            <details open>
              <summary>
                <span class="tree__name">{formation.name}</span>
                <span class="tree__meta">
                  {ECHELON_NAMES[formation.echelon]},{' '}
                  {formation.owner === seat && isOwnSeat
                    ? 'your seat'
                    : `seat ${formation.owner + 1}`}
                </span>
              </summary>
              {own.length > 1 && (
                <Button
                  icon="stack"
                  aria-label={`Select all ${own.length} own units of ${formation.name}`}
                  aria-pressed={
                    own.length === selected.length && own.every((id) => selected.includes(id))
                  }
                  onClick={() => {
                    props.onUnits(own);
                  }}
                >
                  Select all {own.length}
                </Button>
              )}
              <ul class="unit-list">
                {unitsOf(formation.id).map((unit) => (
                  <li key={unit.id}>
                    <UnitButton
                      unit={unit}
                      seat={seat}
                      selected={selected.includes(unit.id)}
                      onClick={() => {
                        props.onUnit(unit.id);
                      }}
                    />
                  </li>
                ))}
              </ul>
              {parts(formation.id).length > 0 && branch(formation.id)}
            </details>
          </li>
        );
      })}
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
