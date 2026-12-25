import { useState } from 'preact/hooks';
import { proxyRights, reseatConsenters } from '../authority';
import { useAction, useNow } from '../hooks';
import type { GameModel, SeatId } from '../model';
import { Button, Check, Dialog, ErrorText, Field, Icon } from '../parts';
import type { GameHandle } from '../services';
import { count, hoursText, momentText, seatList } from '../text';

/** The remedies for a player who stopped. docs/rules/12-mail.md section 9 has the rules. */
export function AbsentDialog(props: {
  game: GameHandle;
  model: GameModel;
  seat: SeatId;
  /** Opens the order screen for the absent seat. */
  onWrite: (seat: SeatId, alsoAbsent: readonly SeatId[]) => void;
  onShareLog: () => void;
  /** An action made a message. The caller shows it. */
  onMade: () => void;
  onClose: () => void;
}) {
  const { game, model, seat } = props;
  const { status, ownSeats } = model;
  const { busy, error, run } = useAction();
  const [alsoAbsent, setAlsoAbsent] = useState<readonly SeatId[]>([]);
  const now = useNow();
  const target = status.seats[seat]!;
  const rights = proxyRights(status.seats, ownSeats, seat, model.soleSideStanding);
  const early = now < status.proxyFrom;
  const revealing = status.seats.some((item) => item.reveal === 'held');
  const open = revealing
    ? []
    : status.seats.filter(
        (item) => item.seat !== seat && item.commit === 'missing' && item.source === null,
      );
  // An own seat is not absent. Its player seals first.
  const own = open.filter((item) => item.own);
  const others = open.filter((item) => !item.own);
  const unnamed = [...own, ...others.filter((item) => !alsoAbsent.includes(item.seat))];
  const blocked = early || unnamed.length > 0;
  const name = target.name ? `${target.name} (seat ${seat + 1})` : `Seat ${seat + 1}`;
  const act = (work: () => Promise<void>): void => {
    void run(work).then((done) => {
      if (done) props.onMade();
    });
  };

  return (
    <Dialog title={`Seat ${seat + 1} does not answer`} onClose={props.onClose}>
      <p>
        {name} {target.commit === 'held' ? 'sealed orders and did not open them' : 'sent no orders'}{' '}
        for window {status.window + 1}. The game waits. You have three ways to continue.
      </p>
      <WaitNote model={model} now={now} />
      {own.length > 0 && (
        <p class="message">
          <Icon name="sealed" />
          <span>Seal your own orders first. Then you can act for an absent seat.</span>
        </p>
      )}
      {others.length > 0 && (rights.standing ?? rights.orders) !== null && (
        <AlsoAbsent
          seats={others.map((item) => item.seat)}
          chosen={alsoAbsent}
          onChange={setAlsoAbsent}
        />
      )}

      <section class="remedy">
        <h3>1. Keep the standing orders of the seat</h3>
        <p>Its units continue the moves and the postures that they have. They get no new orders.</p>
        <Facts
          who={standingAuthors(model, seat)}
          agree={agreeText(model, seat, rights.consentFrom)}
          others="All players see that standing orders counted for this seat. A late message from the seat does not count in this window."
        />
        <Button
          tone="primary"
          disabled={busy || blocked || rights.standing === null}
          onClick={() => {
            act(() => game.proposeProxy(seat, 'standing', alsoAbsent));
          }}
        >
          Propose standing orders
        </Button>
        {rights.standing === null && <p class="hint">This device cannot propose it.</p>}
      </section>

      <section class="remedy">
        <h3>2. Write new orders for the seat</h3>
        <p>
          The commander of the same side gives the orders. The game takes them only after all other
          seats sealed, and before anyone opens orders.
        </p>
        <Facts
          who={ordersAuthor(model, seat)}
          agree={agreeText(model, seat, rights.consentFrom)}
          others="The orders are public from the moment that you post them. The screens of the other side do not show them, but a changed app can read them."
        />
        <Button
          disabled={
            busy || blocked || revealing || rights.orders === null || target.commit === 'held'
          }
          onClick={() => {
            props.onWrite(seat, alsoAbsent);
          }}
        >
          Write orders for seat {seat + 1}
        </Button>
        {revealing && (
          <p class="hint">
            Orders are open in this window. Only standing orders are permitted now.
          </p>
        )}
        {rights.orders === null && <p class="hint">This device cannot write them.</p>}
      </section>

      <section class="remedy">
        <h3>3. Give the seat to a new player</h3>
        <ol class="steps">
          <li>Send the full log to the new player.</li>
          <li>
            The new player opens it, asks for seat {seat + 1} in the Mail panel, and posts the
            request.
          </li>
          <li>
            You open the request. It then shows in your Mail panel, with a button to propose the
            player.
          </li>
          <li>{capital(seatList(reseatConsenters(status.seats, seat)))} must agree.</li>
        </ol>
        {status.seats.length === 2 && (
          <p class="message message--bad">
            <Icon name="problem" />
            <span>
              This game has 2 seats. You alone can give the seat to a new key. The former player
              cannot stop it, and sees the message that does it. Ask that player first.
            </span>
          </p>
        )}
        <Button icon="share" onClick={props.onShareLog}>
          Share the full log
        </Button>
      </section>
      <ErrorText text={error} />
    </Dialog>
  );
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** When the players can act for an absent seat. The clocks of the devices can differ. */
export function WaitNote({ model, now }: { model: GameModel; now: number }) {
  const { proxyFrom } = model.status;
  const wait = `The players agreed to wait ${hoursText(model.proxyWaitHours)} in each window.`;
  return (
    <p class="message" data-testid="wait-note">
      <Icon name="waiting" />
      <span>
        {now < proxyFrom
          ? `${wait} You can act from ${momentText(proxyFrom)}. That is in ${leftText(proxyFrom - now)}.`
          : `${wait} This time is over, so you can act now.`}
      </span>
    </p>
  );
}

function leftText(milliseconds: number): string {
  const hours = Math.floor(milliseconds / 3_600_000);
  return hours < 1
    ? count(Math.max(1, Math.ceil(milliseconds / 60_000)), 'minute')
    : hoursText(hours);
}

function Facts(props: { who: string; agree: string; others: string }) {
  return (
    <dl class="facts">
      <dt>Who posts it</dt>
      <dd>{props.who}</dd>
      <dt>Who agrees</dt>
      <dd>{props.agree}</dd>
      <dt>What others see</dt>
      <dd>{props.others}</dd>
    </dl>
  );
}

function standingAuthors(model: GameModel, target: SeatId): string {
  const { seats } = model.status;
  const authors = seats
    .map((item) => item.seat)
    .filter((seat) => proxyRights(seats, [seat], target, model.soleSideStanding).standing !== null);
  if (authors.length === 0) {
    return 'Nobody. This side has one seat, and the invite did not permit that the other side acts alone.';
  }
  return capital(authors.map((seat) => `seat ${seat + 1}`).join(' or ')) + '.';
}

function ordersAuthor(model: GameModel, target: SeatId): string {
  const { seats } = model.status;
  const author = seats.find(
    (item) => proxyRights(seats, [item.seat], target, false).orders !== null,
  );
  return author ? `Seat ${author.seat + 1} only.` : 'Nobody. This side has one seat.';
}

function agreeText(model: GameModel, target: SeatId, consentFrom: SeatId | null): string {
  if (consentFrom !== null) return `Seat ${consentFrom + 1}, before that seat opens its orders.`;
  const { seats } = model.status;
  const side = seats[target]!.side;
  return seats.filter((item) => item.side === side).length === 1
    ? 'Nobody. This side has one seat.'
    : 'The commander of the other side.';
}

/** The protocol wants the names of all absent seats, so that the author does not skip a player. */
function AlsoAbsent(props: {
  seats: readonly SeatId[];
  chosen: readonly SeatId[];
  onChange: (seats: readonly SeatId[]) => void;
}) {
  return (
    <fieldset>
      <legend>Is a different seat absent too?</legend>
      <p class="hint">
        These seats sent no orders. Wait for them, or mark each one that is absent. You can act only
        when no seat is left.
      </p>
      <div class="check-grid">
        {props.seats.map((seat) => (
          <Check
            key={seat}
            label={`Seat ${seat + 1} is absent`}
            checked={props.chosen.includes(seat)}
            onChange={(on) => {
              props.onChange(
                on ? [...props.chosen, seat] : props.chosen.filter((item) => item !== seat),
              );
            }}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** Requests that need the answer of a seat on this device. */
export function Requests(props: { game: GameHandle; model: GameModel; onMade: () => void }) {
  const { game, model } = props;
  const { ownSeats, status } = model;
  const { busy, error, run } = useAction();
  const now = useNow();
  const act = (work: () => Promise<void>): void => {
    void run(work).then((done) => {
      if (done) props.onMade();
    });
  };
  const proxies = model.proxies.filter(
    (item) => !item.agreed && item.consentFrom !== null && ownSeats.includes(item.consentFrom),
  );
  const reseats = model.reseats.filter((item) =>
    item.missing.some((seat) => ownSeats.includes(seat)),
  );
  const newcomers = model.joins.filter((join) => {
    const mayPropose =
      model.isHost ||
      reseatConsenters(status.seats, join.seat).some((seat) => ownSeats.includes(seat));
    return !join.used && !join.own && mayPropose;
  });
  if (proxies.length + reseats.length + newcomers.length === 0) return null;
  return (
    <section class="stack" aria-label="Requests" data-testid="requests">
      <h3>Requests for you</h3>
      {proxies.map((item) => (
        <article class="note stack" key={item.id}>
          <h4>
            Seat {item.author + 1} asks: do you agree to{' '}
            {item.mode === 'orders' ? 'orders that it wrote' : 'standing orders'} for seat{' '}
            {item.target + 1}?
          </h4>
          <p>
            {item.mode === 'orders'
              ? `Seat ${item.target + 1} is absent. Its commander wrote the orders for this window after all other seats sealed.`
              : `Seat ${item.target + 1} is absent. Its units continue the orders that they have.`}{' '}
            If you agree, a late message of seat {item.target + 1} does not count in window{' '}
            {status.window + 1}. If you do not agree, do nothing. The game then waits.
          </p>
          {now < status.proxyFrom && <WaitNote model={model} now={now} />}
          <Button
            tone="primary"
            disabled={busy || now < status.proxyFrom}
            onClick={() => {
              act(() => game.consent(item.id));
            }}
          >
            Agree
          </Button>
        </article>
      ))}
      {reseats.map((item) => (
        <article class="note stack" key={item.id}>
          <h4>
            Do you agree that {item.name} takes seat {item.target + 1}?
          </h4>
          <p>
            {item.name} then plays the seat from window {item.fromWindow + 1}. The former key counts
            for nothing after that. {capital(seatList(item.missing))} must still agree.
          </p>
          <Button
            tone="primary"
            disabled={busy}
            onClick={() => {
              act(() => game.consent(item.id));
            }}
          >
            Agree
          </Button>
        </article>
      ))}
      {newcomers.map((join) => (
        <article class="note stack" key={join.id}>
          <h4>
            {join.name} asks for seat {join.seat + 1}
          </h4>
          <p>
            {status.seats[join.seat]!.name ?? 'Another player'} holds this seat now. Propose the new
            player only when the former player stopped, or lost the device.{' '}
            {capital(seatList(reseatConsenters(status.seats, join.seat)))} must agree.
          </p>
          <Button
            disabled={busy}
            onClick={() => {
              act(() => game.proposeReseat(join.id));
            }}
          >
            Propose {join.name}
          </Button>
        </article>
      ))}
      <ErrorText text={error} />
    </section>
  );
}

/** A device with no seat asks for a seat in a game that runs. */
export function AskForSeat(props: { game: GameHandle; model: GameModel; onMade: () => void }) {
  const { game, model } = props;
  const [seat, setSeat] = useState<SeatId>(0);
  const [name, setName] = useState('');
  const { busy, error, run } = useAction();
  const asked = model.joins.find((join) => join.own && !join.used);
  if (asked) {
    return (
      <p class="message">
        <Icon name="waiting" />
        <span>
          You asked for seat {asked.seat + 1}. The commanders must propose you and agree. Open each
          message that they post.
        </span>
      </p>
    );
  }
  return (
    <form
      class="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() === '') return;
        void run(() => game.join(seat, name.trim())).then((done) => {
          if (done) props.onMade();
        });
      }}
    >
      <h3>Take over a seat</h3>
      <p>
        You hold no seat. You can ask for the seat of a player who stopped, or for your own seat
        after you lost the device. The commanders of the two sides decide.
      </p>
      <Field label="Seat">
        {(ids) => (
          <select
            {...ids}
            value={seat}
            onChange={(event) => {
              setSeat(Number(event.currentTarget.value));
            }}
          >
            {model.status.seats.map((item) => (
              <option key={item.seat} value={item.seat}>
                Seat {item.seat + 1}: {item.name ?? 'no player'}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Your name" hint="All players see this name.">
        {(ids) => (
          <input
            {...ids}
            type="text"
            value={name}
            autocomplete="nickname"
            onInput={(event) => {
              setName(event.currentTarget.value);
            }}
          />
        )}
      </Field>
      <ErrorText text={error} />
      <Button type="submit" tone="primary" disabled={busy || name.trim() === ''}>
        Ask for seat {seat + 1}
      </Button>
    </form>
  );
}
