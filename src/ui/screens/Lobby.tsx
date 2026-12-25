import { useState } from 'preact/hooks';
import { useAction } from '../hooks';
import type { GameModel, JoinRequest, SeatId } from '../model';
import { MessageBox } from '../MessageBox';
import { nextAction } from '../nextAction';
import { Button, ErrorText, Field, Icon, Page, Section } from '../parts';
import { HonourNotice, ReseatNotice } from '../RuleNotices';
import type { GameHandle } from '../services';
import { ShareDialog } from '../ShareDialog';
import type { ShareRequest } from '../ShareDialog';
import { commandsText, count } from '../text';
import { SideName, nameProblem } from './NewGame';

export function Lobby({ game, model }: { game: GameHandle; model: GameModel }) {
  const [share, setShare] = useState<ShareRequest | null>(null);
  const [choices, setChoices] = useState<ReadonlyMap<SeatId, string>>(new Map());
  const { busy, error, run } = useAction();
  const { isHost, ownSeats, seats, joins } = model;
  const taken = new Set(joins.map((join) => join.seat));
  const free = seats.length - taken.size;
  const hours = model.proxyWaitHours;

  const postInvite = (): void => {
    setShare({
      title: 'Post the invite',
      text: 'Post this link to the thread of all players. Each player opens it and selects a seat.',
      message: game.inviteMessage(),
      fileName: `${model.name} invite`,
    });
  };
  const postOutbox = (title: string, text: string, name: string): void => {
    const ids = game.model.outbox.map((entry) => entry.id);
    if (ids.length === 0) return;
    setShare({
      title,
      text,
      message: game.outboxMessage(),
      fileName: `${model.name} ${name}`,
      onPosted: () => {
        game.markPosted(ids);
      },
    });
  };
  const postRequest = (): void => {
    postOutbox(
      'Post your seat request',
      'Your key is on this device. Post this link to the thread. The host then starts the game.',
      'seat request',
    );
  };

  return (
    <Page title={model.name}>
      <p class="lead">
        {model.scenarioName}, {count(seats.length, 'seat')}.{' '}
        {model.battleWeek && 'The first week is a battle week. '}A proxy is possible after{' '}
        {count(hours % 24 === 0 ? hours / 24 : hours, hours % 24 === 0 ? 'day' : 'hour')}.
        {model.soleSideStanding &&
          ' One commander can declare standing orders for a side with one seat.'}
      </p>

      {isHost && (
        <Section title="1. Post the invite">
          <p>Post the invite again when a player missed it. It shows the seats that are taken.</p>
          <Button tone={free > 0 ? 'primary' : 'plain'} icon="mail" onClick={postInvite}>
            Post the invite
          </Button>
        </Section>
      )}

      <Section title={isHost ? '2. Collect the seat requests' : 'Seats'}>
        <p role="status">{nextAction({ ...model, outbox: [] }).text}</p>
        <ul class="seat-list" data-testid="lobby-seats">
          {seats.map(({ seat, plan }) => {
            const requests = joins.filter((join) => join.seat === seat);
            return (
              <li key={seat}>
                <div class="seat-list__head">
                  <strong>
                    Seat {seat + 1}, <SideName side={plan.side} />
                  </strong>
                  <span class={requests.length > 0 ? 'state state--good' : 'state'}>
                    <Icon name={requests.length > 0 ? 'check' : 'waiting'} />
                    {requests.length > 0 ? 'Taken' : 'Free'}
                  </span>
                </div>
                <span class="hint">
                  {plan.commander && 'Commander-in-chief. '}
                  {commandsText(plan)}
                </span>
                <Requests
                  requests={requests}
                  choose={isHost}
                  chosen={choices.get(seat) ?? requests[0]?.id}
                  onChoose={(id) => {
                    setChoices(new Map(choices).set(seat, id));
                  }}
                />
              </li>
            );
          })}
        </ul>
        <MessageBox link={false} />
      </Section>

      {isHost ? (
        <Section title="3. Start the game">
          <p>The roster fixes the players. It starts the game for all of them.</p>
          <ErrorText text={error} />
          <Button
            tone="primary"
            disabled={busy || free > 0}
            onClick={() => void run(() => game.postRoster(choices))}
          >
            Start the game
          </Button>
          {free > 0 && <p class="hint">{count(free, 'seat')} without a player.</p>}
        </Section>
      ) : (
        <Section title={ownSeats.length > 0 ? 'Your seat' : 'Take a seat'}>
          {model.outbox.length > 0 && (
            <Button tone="primary" icon="mail" onClick={postRequest}>
              Post your seat request
            </Button>
          )}
          {ownSeats.length > 0 && model.outbox.length === 0 && (
            <p>
              You asked for seat {ownSeats.map((seat) => seat + 1).join(' and ')}. When the host
              posts the roster, open that link.
            </p>
          )}
          {ownSeats.length === 0 && (
            <JoinForm
              model={model}
              busy={busy}
              error={error}
              onJoin={(seat, name) => {
                void run(() => game.join(seat, name)).then((joined) => {
                  if (joined) postRequest();
                });
              }}
            />
          )}
        </Section>
      )}

      <HonourNotice />
      {seats.length === 2 && <ReseatNotice />}
      {share && (
        <ShareDialog
          request={share}
          onClose={() => {
            setShare(null);
          }}
        />
      )}
    </Page>
  );
}

/** The players that ask for one seat. With two requests, the host selects one. */
function Requests(props: {
  requests: readonly JoinRequest[];
  choose: boolean;
  chosen: string | undefined;
  onChoose: (id: string) => void;
}) {
  const { requests } = props;
  const name = (join: JoinRequest): string => `${join.name}${join.own ? ' (you)' : ''}`;
  if (requests.length === 0) return null;
  if (requests.length === 1) return <span>{name(requests[0]!)}</span>;
  if (!props.choose) return <span>{requests.map(name).join(', ')}. The host selects one.</span>;
  return (
    <fieldset class="choice">
      <legend>Two players ask for this seat. Select one.</legend>
      {requests.map((join) => (
        <label class="radio" key={join.id}>
          <input
            type="radio"
            name={`seat-${join.seat}`}
            checked={join.id === props.chosen}
            onChange={() => {
              props.onChoose(join.id);
            }}
          />
          <span class="radio__text">{name(join)}</span>
        </label>
      ))}
    </fieldset>
  );
}

function JoinForm(props: {
  model: GameModel;
  busy: boolean;
  error: string | null;
  onJoin: (seat: SeatId, name: string) => void;
}) {
  const { seats, joins } = props.model;
  const open = seats.filter(({ seat }) => !joins.some((join) => join.seat === seat));
  const [seat, setSeat] = useState<SeatId | null>(open[0]?.seat ?? null);
  const [name, setName] = useState('');
  const [tried, setTried] = useState(false);
  const problem = nameProblem(name, 'your name');
  // Another request can arrive while the form is open.
  const selected = open.some((item) => item.seat === seat) ? seat : (open[0]?.seat ?? null);
  if (selected === null) return <p>All seats have a player. Ask the host for a different game.</p>;
  return (
    <form
      class="stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (problem === null) props.onJoin(selected, name.trim());
      }}
    >
      <Field label="Your name" hint="All players see this name." error={tried ? problem : null}>
        {(ids) => (
          <input
            {...ids}
            type="text"
            value={name}
            autocomplete="nickname"
            aria-invalid={tried && problem !== null}
            onInput={(event) => {
              setName(event.currentTarget.value);
            }}
          />
        )}
      </Field>
      <fieldset class="choice">
        <legend>Free seats</legend>
        {open.map(({ seat: id, plan }) => (
          <label class="radio" key={id}>
            <input
              type="radio"
              name="join-seat"
              checked={id === selected}
              onChange={() => {
                setSeat(id);
              }}
            />
            <span class="radio__text">
              <strong>
                Seat {id + 1}, <SideName side={plan.side} />
              </strong>
              <span class="hint">{commandsText(plan)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <ErrorText text={props.error} />
      <Button type="submit" tone="primary" disabled={props.busy}>
        Take seat {selected + 1}
      </Button>
    </form>
  );
}
