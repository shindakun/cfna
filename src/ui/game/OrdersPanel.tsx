import type { Order } from '../../engine/index';
import type { GameModel } from '../model';
import { BATTLE_WEEK, MOVE, TRANSFER, pathHexes } from '../orders';
import type { OrderLine } from '../orders';
import { Button, Icon } from '../parts';
import type { Places } from '../places';
import { MARCH_NAMES, POSTURE_NAMES, count } from '../text';
import type { CheckedLine, OrderBook } from './useOrders';

const STATE_WORDS: Record<OrderLine['state'], string> = {
  new: 'New',
  changed: 'Changed',
  cancelled: 'Cancelled',
  standing: 'Standing',
};

/** What an order is about, and what it does. */
export function orderText(
  model: GameModel,
  places: Places,
  order: Order,
): { subject: string; text: string } {
  const { side } = model.view!;
  if (order.type === BATTLE_WEEK) {
    return { subject: 'Battle week', text: 'The next week has 3 windows of 2, 2 and 3 days.' };
  }
  if (order.type === TRANSFER) {
    const name = side.formations.find((item) => item.id === order.formation)?.name;
    return {
      subject: name ?? 'A formation',
      text: `Goes to seat ${order.seat + 1} after this window.`,
    };
  }
  const unit = side.units.find((item) => item.id === order.unit);
  const subject = unit?.name ?? 'A unit';
  if (order.type !== MOVE) {
    return { subject, text: `Posture: ${POSTURE_NAMES[order.posture].toLowerCase()}.` };
  }
  const end = unit && unit.hex >= 0 ? pathHexes(model.view!, unit.hex, order.path).at(-1)! : null;
  const steps = count(order.path.length, 'hex', 'hexes');
  const mode = order.mode ? MARCH_NAMES[order.mode] : MARCH_NAMES[1];
  return {
    subject,
    text: `${mode}, ${steps} to ${end === null ? 'its target' : places.name(end)}.`,
  };
}

/** All orders of the seat. A tap on a line goes to the unit. */
export function OrdersPanel(props: {
  model: GameModel;
  book: OrderBook;
  places: Places;
  onUnit: (unit: number) => void;
  onDelete: (line: OrderLine) => void;
  onIdle: () => void;
  /** Null while no window closed. */
  onReplay: (() => void) | null;
  /** Null when the seat is not the commander-in-chief. */
  onCommand: (() => void) | null;
}) {
  const { model, book, places } = props;
  const { lines, idle, units } = book;
  if (book.seat === null) return <p class="empty">You hold no seat, so you give no orders.</p>;
  const bad = lines.filter((line) => line.issue !== null).length;
  return (
    <div class="stack" data-testid="orders-panel">
      <div class="orders-head">
        <p>
          <strong>{count(lines.length, 'order')}.</strong>{' '}
          <span data-testid="idle-count">
            {idle.length === 0
              ? 'All units have orders.'
              : `${idle.length} of ${units.length} units without orders. They hold.`}
          </span>
          {bad > 0 && <span class="hint--error"> {count(bad, 'order')} with a problem.</span>}
        </p>
        <div class="actions">
          {idle.length > 0 && !book.locked && (
            <Button icon="next" onClick={props.onIdle}>
              Next unit without orders
            </Button>
          )}
          {props.onCommand && !book.locked && (
            <Button icon="star" aria-haspopup="dialog" onClick={props.onCommand}>
              Command
            </Button>
          )}
          {props.onReplay && (
            <Button icon="play" onClick={props.onReplay}>
              Replay
            </Button>
          )}
        </div>
      </div>
      {book.locked && <p class="hint">{book.locked}</p>}
      {lines.length === 0 && !book.locked && (
        <p class="empty">
          No orders yet. Select one of your units on the map. Then press Move, or select a posture.
        </p>
      )}
      {lines.length > 0 && (
        <ul class="order-list" aria-label="Orders of your seat">
          {lines.map((line) => (
            <Line
              key={line.key}
              line={line}
              {...orderText(model, places, line.order)}
              windowDays={model.view!.windowDays}
              locked={book.locked !== null}
              onUnit={props.onUnit}
              onDelete={props.onDelete}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Line(props: {
  line: CheckedLine;
  subject: string;
  text: string;
  windowDays: number;
  locked: boolean;
  onUnit: (unit: number) => void;
  onDelete: (line: OrderLine) => void;
}) {
  const { line, subject, text } = props;
  const { order, state, issue, days } = line;
  const unit = 'unit' in order ? order.unit : null;
  const body = (
    <>
      <span class="order-list__subject">{subject}</span>
      <span class={state === 'cancelled' ? 'order-list__text struck' : 'order-list__text'}>
        {text}
        {days !== null &&
          (days > props.windowDays
            ? ` Arrives on day ${days}, after this window.`
            : ` Arrives on day ${days}.`)}
      </span>
      <span class={issue ? 'order-list__state hint--error' : 'order-list__state'}>
        <Icon name={issue ? 'problem' : 'check'} />
        {issue ? `Not legal. ${issue}` : `${STATE_WORDS[state]}, legal`}
      </span>
    </>
  );
  return (
    <li class="order-list__line" data-testid="order-line">
      {unit === null ? (
        <div class="order-list__body">{body}</div>
      ) : (
        <button
          type="button"
          class="order-list__body"
          onClick={() => {
            props.onUnit(unit);
          }}
        >
          {body}
        </button>
      )}
      {!props.locked && (
        <Button
          tone="quiet"
          icon={state === 'cancelled' ? 'undo' : 'trash'}
          label={
            state === 'cancelled'
              ? `Keep the order of ${subject}`
              : `Delete the order of ${subject}`
          }
          onClick={() => {
            props.onDelete(line);
          }}
        />
      )}
    </li>
  );
}

/** "3 moves, 1 posture change, 1 transfer". */
export function orderCounts(orders: readonly Order[]): string {
  const total = (type: number): number => orders.filter((order) => order.type === type).length;
  const cancels = orders.filter((order) => order.type === MOVE && order.path.length === 0).length;
  const parts = [
    [total(MOVE) - cancels, 'move'],
    [cancels, 'cancelled move'],
    [total(2), 'posture change'],
    [total(TRANSFER), 'transfer'],
    [total(BATTLE_WEEK), 'battle week'],
  ] as const;
  return (
    parts
      .filter(([number]) => number > 0)
      .map(([number, name]) => count(number, name))
      .join(', ') || 'No new orders'
  );
}
