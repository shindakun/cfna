import { useState } from 'preact/hooks';
import type { GameModel, SeatId } from '../model';
import { BATTLE_WEEK, TRANSFER, dropOrder, orderKey, putOrders } from '../orders';
import type { Order } from '../../engine/index';
import { Button, Dialog, Field, Icon } from '../parts';
import { ECHELON_NAMES } from '../text';
import type { OrderBook } from './useOrders';

const DAYS_PER_WEEK = 7;

/** The orders that only the commander-in-chief can give. docs/rules/02-units.md section 3. */
export function CommandDialog(props: { model: GameModel; book: OrderBook; onClose: () => void }) {
  const { model, book } = props;
  const { side, week, weeks } = model.view!;
  const { calendar } = side;
  const others = side.seats.filter((seat) => seat.side === side.side);
  const [formation, setFormation] = useState(0);
  const [target, setTarget] = useState<SeatId | null>(null);

  const battle: Order = { type: BATTLE_WEEK };
  const declared = book.draft.some((order) => order.type === BATTLE_WEEK);
  const dayOfWeek = (calendar.dayIndex - calendar.startDay) % DAYS_PER_WEEK;
  const isLast = dayOfWeek + model.view!.windowDays >= DAYS_PER_WEEK;
  const whyNot = !isLast
    ? 'You can declare it only in the last window of a week.'
    : week >= weeks
      ? 'The scenario ends with this week.'
      : null;

  const chosen = side.formations.find((item) => item.id === formation);
  const seats = others.filter((seat) => seat.id !== chosen?.owner);
  const to = seats.find((seat) => seat.id === target)?.id ?? seats[0]?.id;
  const transfers = book.draft.filter((order) => order.type === TRANSFER);
  const seatName = (seat: SeatId): string => {
    const name = model.hotSeat ? null : model.status.seats[seat]!.name;
    return `Seat ${seat + 1}${name ? `, ${name}` : ''}`;
  };

  return (
    <Dialog title="Commander-in-chief" onClose={props.onClose}>
      <p>
        You command the {model.seats[book.seat!]!.plan.side === 'axis' ? 'Axis' : 'Allied'} side.
        These orders go with your other orders when you seal.
      </p>
      <section class="remedy">
        <h3>Battle week</h3>
        <p>
          The next week gets 3 windows, for days 1 to 2, 3 to 4 and 5 to 7. All players then post
          three times in that week. One commander is enough. Both sides see it.
        </p>
        {whyNot && !declared ? (
          <p class="hint">{whyNot}</p>
        ) : (
          <Button
            tone={declared ? 'plain' : 'primary'}
            aria-pressed={declared}
            onClick={() => {
              book.change(
                declared
                  ? dropOrder(book.draft, orderKey(battle))
                  : putOrders(book.draft, [battle]),
              );
            }}
          >
            {declared ? 'Take the declaration back' : 'Declare a battle week'}
          </Button>
        )}
      </section>

      <section class="remedy">
        <h3>Give a formation to another seat</h3>
        {others.length < 2 ? (
          <p class="hint">Your side has one seat, so it holds all formations.</p>
        ) : (
          <>
            <p>
              The new seat commands the formation, its parts and its units from the next window. In
              this window the units obey their old seat.
            </p>
            <Field label="Formation">
              {(ids) => (
                <select
                  {...ids}
                  value={formation}
                  onChange={(event) => {
                    setFormation(Number(event.currentTarget.value));
                  }}
                >
                  <option value={0}>Select a formation</option>
                  {side.formations.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}, {ECHELON_NAMES[item.echelon].toLowerCase()} (seat{' '}
                      {item.owner + 1})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="New seat">
              {(ids) => (
                <select
                  {...ids}
                  value={to ?? ''}
                  disabled={!chosen}
                  onChange={(event) => {
                    setTarget(Number(event.currentTarget.value));
                  }}
                >
                  {seats.map((seat) => (
                    <option key={seat.id} value={seat.id}>
                      {seatName(seat.id)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Button
              tone="primary"
              disabled={!chosen || to === undefined}
              onClick={() => {
                book.change(putOrders(book.draft, [{ type: TRANSFER, formation, seat: to! }]));
                setFormation(0);
              }}
            >
              Add the transfer
            </Button>
          </>
        )}
        {transfers.length > 0 && (
          <ul class="data-list">
            {transfers.map((order) => (
              <li key={orderKey(order)}>
                <span>
                  <Icon name="check" />{' '}
                  {side.formations.find((item) => item.id === order.formation)?.name} goes to{' '}
                  {seatName(order.seat)}
                </span>
                <Button
                  tone="quiet"
                  icon="trash"
                  label="Delete this transfer"
                  onClick={() => {
                    book.change(dropOrder(book.draft, orderKey(order)));
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      <Button tone="primary" onClick={props.onClose}>
        Done
      </Button>
    </Dialog>
  );
}
