import type { MarchMode, Posture, Unit } from '../../engine/index';
import type { GameModel } from '../model';
import { arrival } from '../movePlan';
import type { MoveState } from '../movePlan';
import { plannedMove, plannedPosture } from '../orders';
import { Button, Icon } from '../parts';
import type { Places } from '../places';
import { pathHexes } from '../orders';
import {
  MARCH_HINTS,
  MARCH_NAMES,
  POSTURE_HINTS,
  POSTURE_NAMES,
  contactName,
  count,
} from '../text';
import type { Selection } from './MapPane';
import type { OrderBook } from './useOrders';

const MODES = Object.keys(MARCH_NAMES).map((id) => Number(id) as MarchMode);
const POSTURES = Object.keys(POSTURE_NAMES).map((id) => Number(id) as Posture);

export interface OrderActions {
  readonly startMove: () => void;
  readonly setMode: (mode: MarchMode) => void;
  readonly undo: () => void;
  readonly clear: () => void;
  readonly cancel: () => void;
  readonly confirm: () => void;
  readonly setPosture: (posture: Posture) => void;
  /** Takes the move of the selected units away. */
  readonly halt: () => void;
  readonly selectNext: () => void;
  readonly selectAll: () => void;
}

/**
 * The orders of the selected units. The phone shows it in the head of the sheet, so one thumb can
 * give a move while the map stays visible. The desktop shows it at the top of the side panel.
 */
export function OrderBar(props: {
  model: GameModel;
  book: OrderBook;
  selection: Selection;
  plan: MoveState | null;
  places: Places;
  actions: OrderActions;
}) {
  const { model, book, selection, plan, places, actions } = props;
  if (plan) return <PlanBar {...props} plan={plan} />;

  const view = model.view!;
  const chosen = selection.units;
  const units = book.units.filter((unit) => chosen.includes(unit.id));
  if (units.length === 0) {
    const reason = whyNoOrders(model, book, chosen[0]);
    return reason ? (
      <div class="order-bar" data-testid="order-bar">
        <div class="order-bar__text">
          <strong>{reason.name}</strong>
          <span>{reason.text}</span>
        </div>
        <NextInHex selection={selection} onNext={actions.selectNext} />
      </div>
    ) : null;
  }

  const [first] = units as [Unit];
  const move = plannedMove(book.draft, book.standing, first.id);
  const postures = new Set(units.map((unit) => plannedPosture(book.draft, unit)));
  const posture = postures.size === 1 ? [...postures][0]! : null;
  const mine = book.units.filter((unit) => selection.inHex.includes(unit.id));
  const line = book.lines.find((item) => item.key === `1.${first.id}`);
  const end = move && pathHexes(view, first.hex, move.path).at(-1)!;
  return (
    <div class="order-bar" data-testid="order-bar">
      <div class="order-bar__text">
        <strong>
          <Icon name="star" />
          {units.length === 1 ? first.name : count(units.length, 'unit')}
        </strong>
        <span>
          {units.length > 1
            ? 'One order goes to all of them.'
            : end !== null
              ? `Moves to ${places.name(end)}${line?.days ? `, day ${line.days}` : ''}.`
              : 'No move order. It holds its hex.'}
        </span>
      </div>
      <NextInHex selection={selection} onNext={actions.selectNext} />
      {book.locked ? (
        <p class="hint order-bar__wide">{book.locked}</p>
      ) : (
        <div class="order-bar__row">
          <Button tone="primary" icon="move" onClick={actions.startMove}>
            {move ? 'New move' : 'Move'}
          </Button>
          <select
            aria-label="Posture"
            data-shortcut="posture"
            value={posture ?? ''}
            title={posture === null ? undefined : POSTURE_HINTS[posture]}
            onChange={(event) => {
              actions.setPosture(Number(event.currentTarget.value) as Posture);
            }}
          >
            {posture === null && (
              <option value="" disabled>
                Different postures
              </option>
            )}
            {POSTURES.map((id) => (
              <option key={id} value={id}>
                {POSTURE_NAMES[id]}
              </option>
            ))}
          </select>
          {move && (
            <Button tone="quiet" icon="trash" label="Delete the move" onClick={actions.halt} />
          )}
          {mine.length > 1 && (
            <Button
              icon="stack"
              aria-pressed={units.length === mine.length}
              aria-label={`Select all ${mine.length} own units in this hex`}
              onClick={actions.selectAll}
            >
              All {mine.length}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function PlanBar(props: {
  model: GameModel;
  book: OrderBook;
  plan: MoveState;
  places: Places;
  actions: OrderActions;
}) {
  const { model, book, plan, places, actions } = props;
  const names = book.units.filter((unit) => plan.units.includes(unit.id));
  const who = names.length === 1 ? names[0]!.name : count(names.length, 'unit');
  const goal = plan.preview ? plan.target : (plan.waypoints.at(-1) ?? null);
  const stage = plan.preview ?? plan.planned;
  const days = arrival(stage);
  const windowDays = model.view!.windowDays;
  const lost = stage ? [...stage.values()].filter((route) => route === null).length : 0;
  let text = 'Tap the target hex on the map. The light hexes are in reach. The number is the day.';
  if (plan.error) text = plan.error;
  else if (goal !== null && stage) {
    text =
      days === null
        ? `No path goes to ${places.name(goal)}.`
        : `To ${places.name(goal)}, ${days > windowDays ? `day ${days}. That is after this window. The move continues` : `arrives on day ${days} of ${windowDays}`}.`;
    if (lost > 0 && days !== null) text += ` ${count(lost, 'unit')} cannot go there.`;
  }
  return (
    <div class="order-bar order-bar--plan" data-testid="order-bar">
      <div class="order-bar__text">
        <strong>
          <Icon name="move" />
          Move {who}
        </strong>
        <span role="status" data-testid="plan-text" class={plan.error ? 'hint--error' : undefined}>
          {text}
        </span>
      </div>
      <Button tone="quiet" icon="close" label="Cancel this move" onClick={actions.cancel} />
      <div class="order-bar__row">
        <select
          aria-label="March mode"
          value={plan.mode}
          title={MARCH_HINTS[plan.mode]}
          onChange={(event) => {
            actions.setMode(Number(event.currentTarget.value) as MarchMode);
          }}
        >
          {MODES.map((id) => (
            <option key={id} value={id}>
              {MARCH_NAMES[id]}
            </option>
          ))}
        </select>
        <Button
          icon="undo"
          label="Undo the last hex"
          disabled={plan.waypoints.length === 0}
          onClick={actions.undo}
        />
        <Button
          icon="trash"
          label="Clear the path"
          disabled={plan.waypoints.length === 0}
          onClick={actions.clear}
        />
        <Button
          tone="primary"
          icon="check"
          disabled={plan.waypoints.length === 0}
          onClick={actions.confirm}
        >
          Confirm
        </Button>
      </div>
      <p class="hint order-bar__wide order-bar__hint">{MARCH_HINTS[plan.mode]}</p>
    </div>
  );
}

function NextInHex({ selection, onNext }: { selection: Selection; onNext: () => void }) {
  const { inHex, units } = selection;
  if (inHex.length < 2) return null;
  const at = units.length === 1 ? inHex.indexOf(units[0]!) + 1 : 0;
  return (
    <Button
      tone="quiet"
      icon="next"
      aria-label={`Select the next unit in this hex. ${inHex.length} units are here.`}
      onClick={onNext}
    >
      {at > 0 ? `${at}/${inHex.length}` : inHex.length}
    </Button>
  );
}

/** Says why the selected unit takes no orders from this player. */
function whyNoOrders(
  model: GameModel,
  book: OrderBook,
  id: number | undefined,
): { name: string; text: string } | null {
  if (id === undefined) return null;
  const { side } = model.view!;
  const unit = side.units.find((item) => item.id === id);
  if (unit) {
    return {
      name: unit.name,
      text:
        book.seat === null
          ? 'You hold no seat, so you give no orders.'
          : `Seat ${unit.owner + 1} commands this unit. You can only look at it.`,
    };
  }
  const contact = side.enemyContacts.find((item) => item.unit === id);
  return contact
    ? { name: contactName(contact), text: 'The enemy commands this unit. You can only look at it.' }
    : null;
}
