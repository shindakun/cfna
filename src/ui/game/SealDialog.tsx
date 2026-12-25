import type { GameModel, SeatId } from '../model';
import { Button, Dialog, Icon } from '../parts';
import type { Places } from '../places';
import { count } from '../text';
import { orderCounts, orderText } from './OrdersPanel';
import type { OrderBook } from './useOrders';

/** The last look before the orders are fixed. Design section 12.4. */
export function SealDialog(props: {
  model: GameModel;
  book: OrderBook;
  places: Places;
  /** The orders are for an absent seat and go into a proxy. */
  proxy: boolean;
  onSeal: () => void;
  onUnit: (unit: number) => void;
  onClose: () => void;
}) {
  const { model, book, places, proxy } = props;
  const { lines, idle, units, draft } = book;
  const seat = book.seat as SeatId;
  const standing = lines.filter((line) => line.state === 'standing');
  const bad = lines.filter((line) => line.issue !== null);
  const title = proxy
    ? `Post orders for seat ${seat + 1}?`
    : `Seal the orders of seat ${seat + 1}?`;
  return (
    <Dialog title={title} onClose={props.onClose}>
      <dl class="facts" data-testid="seal-summary">
        <dt>New orders</dt>
        <dd>{orderCounts(draft)}</dd>
        <dt>Standing orders</dt>
        <dd>
          {standing.length === 0 ? 'None' : `${count(standing.length, 'order')} stay in force`}
        </dd>
        <dt>No orders</dt>
        <dd>
          {idle.length === 0
            ? 'All units have orders'
            : `${idle.length} of ${units.length} units. They hold their hexes`}
        </dd>
      </dl>
      {bad.length > 0 && (
        <div class="message message--bad" role="alert">
          <Icon name="problem" />
          <div class="stack">
            <strong>
              {count(bad.length, 'order')} {bad.length === 1 ? 'is' : 'are'} not legal. The rules
              drop {bad.length === 1 ? 'it' : 'them'}.
            </strong>
            <ul class="plain-list">
              {bad.map((line) => (
                <li key={line.key}>
                  {orderText(model, places, line.order).subject}: {line.issue}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {idle.length > 0 && (
        <details>
          <summary>Show the units without orders</summary>
          <ul class="unit-list">
            {idle.map((unit) => (
              <li key={unit.id}>
                <button
                  type="button"
                  class="unit-row"
                  onClick={() => {
                    props.onUnit(unit.id);
                  }}
                >
                  <span class="unit-row__name">{unit.name}</span>
                  <span class="unit-row__kind">{places.name(unit.hex)}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p>
        {proxy
          ? 'The orders are public when you post them. The commander of the other side must agree. You cannot change them after this step.'
          : model.hotSeat
            ? 'You cannot change the orders after this step. The window resolves when all seats sealed.'
            : 'You cannot change the orders after this step. The app then gives you a link for the thread. The link does not show your orders.'}
      </p>
      <div class="actions actions--end">
        <Button onClick={props.onClose}>Back to the map</Button>
        <Button tone="primary" icon="sealed" onClick={props.onSeal}>
          {proxy ? 'Post the orders' : 'Seal orders'}
        </Button>
      </div>
    </Dialog>
  );
}
