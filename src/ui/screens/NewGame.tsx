import { useEffect, useState } from 'preact/hooks';
import { go, useAction, useLoaded, useServices } from '../hooks';
import type { ScenarioInfo, SeatPlan } from '../model';
import { Button, Check, ErrorText, Field, Page, Section } from '../parts';
import { HonourNotice, ReseatNotice } from '../RuleNotices';
import { SIDE_NAMES, commandsText, count, dateText } from '../text';

const SEAT_COUNTS = [2, 3, 4, 5, 6, 7, 8, 9, 10];
const WAITS = [
  { hours: 24, label: '1 day' },
  { hours: 48, label: '2 days' },
  { hours: 72, label: '3 days' },
  { hours: 168, label: '1 week' },
];
const MAX_BYTES = 64;

/** Names go into messages. The limits are in docs/rules/12-mail.md section 6.1. */
export function nameProblem(name: string, what: string): string | null {
  if (name.trim() === '') return `Enter ${what}.`;
  if (new TextEncoder().encode(name.trim()).length > MAX_BYTES) return 'This name is too long.';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'This name has a character that is not permitted.';
  return null;
}

export function NewGame() {
  const services = useServices();
  const scenarios = useLoaded(() => services.scenarios(), 'scenarios');
  return (
    <Page title="New game">
      {scenarios.state === 'loading' && <p class="hint">The scenario list loads.</p>}
      {scenarios.state === 'failed' && <ErrorText text={scenarios.error} />}
      {scenarios.state === 'ready' && <Setup scenarios={scenarios.value} />}
    </Page>
  );
}

function Setup({ scenarios }: { scenarios: readonly ScenarioInfo[] }) {
  const { games } = useServices();
  const [scenarioId, setScenarioId] = useState(scenarios[0]!.id);
  const scenario = scenarios.find((item) => item.id === scenarioId)!;
  const [seatCount, setSeatCount] = useState(scenario.seatLists[0]!.length);
  const [name, setName] = useState('');
  const [hotSeat, setHotSeat] = useState(false);
  const [hostName, setHostName] = useState('');
  const [hostSeat, setHostSeat] = useState(0);
  const [waitHours, setWaitHours] = useState(48);
  const [soleSide, setSoleSide] = useState(false);
  const [battleWeek, setBattleWeek] = useState(false);
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useAction();

  const plans = scenario.seatLists.find((list) => list.length === seatCount);
  const hasSoleSide = (['axis', 'allies'] as const).some(
    (side) => plans?.filter((plan) => plan.side === side).length === 1,
  );
  useEffect(() => {
    if (!plans) setSeatCount(scenario.seatLists[0]!.length);
    else if (hostSeat >= seatCount) setHostSeat(0);
  }, [plans, scenario, hostSeat, seatCount]);

  const nameError = nameProblem(name, 'a name for the game');
  const hostError = hotSeat ? null : nameProblem(hostName, 'your name');

  const create = (): void => {
    setTried(true);
    if (nameError || hostError) {
      document.querySelector<HTMLElement>('[aria-invalid=true]')?.focus();
      return;
    }
    void run(async () => {
      const gameId = await games.create({
        name: name.trim(),
        scenario,
        seatCount,
        hotSeat,
        hostName: hostName.trim(),
        hostSeat,
        proxyWaitHours: waitHours,
        soleSideStanding: hasSoleSide && soleSide,
        battleWeek,
      });
      go({ page: 'game', gameId, view: 'map' });
    });
  };

  return (
    <form
      class="stack stack--wide"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        create();
      }}
    >
      <Section title="Game">
        <Field label="Game name" error={tried ? nameError : null}>
          {(ids) => (
            <input
              {...ids}
              type="text"
              value={name}
              autocomplete="off"
              aria-invalid={tried && nameError !== null}
              onInput={(event) => {
                setName(event.currentTarget.value);
              }}
            />
          )}
        </Field>
        <Field
          label="Scenario"
          hint={`Starts on ${dateText(scenario.start)}. ${count(scenario.days / 7, 'week')}, ${count(scenario.units, 'unit')}. ${scenario.invented ? 'The names and the map are invented. It is good for a first try.' : 'The map is the real theatre. The units are invented.'}`}
        >
          {(ids) => (
            <select
              {...ids}
              value={scenarioId}
              onChange={(event) => {
                setScenarioId(event.currentTarget.value);
              }}
            >
              {scenarios.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <fieldset class="choice">
          <legend>How do you play?</legend>
          <Radio
            name="mode"
            checked={!hotSeat}
            label="By mail"
            hint="Each player uses a different device. You post links to one shared thread."
            onChange={() => {
              setHotSeat(false);
            }}
          />
          <Radio
            name="mode"
            checked={hotSeat}
            label="On this device"
            hint="Hot-seat: all seats use this device. No message is necessary."
            onChange={() => {
              setHotSeat(true);
            }}
          />
        </fieldset>
      </Section>

      <Section title="Seats">
        <fieldset class="seat-count">
          <legend>Number of seats</legend>
          <div class="seat-count__row">
            {SEAT_COUNTS.map((number) => {
              const known = scenario.seatLists.some((list) => list.length === number);
              return (
                <label key={number} class="pill">
                  <input
                    type="radio"
                    name="seats"
                    checked={number === seatCount}
                    disabled={!known}
                    onChange={() => {
                      setSeatCount(number);
                    }}
                  />
                  <span>{number}</span>
                </label>
              );
            })}
          </div>
          <p class="hint">
            This scenario has seat lists for {listText(scenario.seatLists.map((l) => l.length))}{' '}
            seats.
          </p>
        </fieldset>
        {plans && (
          <SeatPlans
            plans={plans}
            selected={hotSeat ? null : hostSeat}
            onSelect={(seat) => {
              setHostSeat(seat);
            }}
          />
        )}
        {!hotSeat && (
          <Field
            label="Your name"
            hint="All players see this name."
            error={tried ? hostError : null}
          >
            {(ids) => (
              <input
                {...ids}
                type="text"
                value={hostName}
                autocomplete="nickname"
                aria-invalid={tried && hostError !== null}
                onInput={(event) => {
                  setHostName(event.currentTarget.value);
                }}
              />
            )}
          </Field>
        )}
      </Section>

      <Section title="Options">
        <Check
          label="Start with a battle week"
          hint="The first week has 3 order windows: 2, 2 and 3 days. A normal week has 1 window."
          checked={battleWeek}
          onChange={setBattleWeek}
        />
        {!hotSeat && (
          <Field
            label="Waiting time before a proxy"
            hint="After this time, the commanders can agree on orders for an absent player."
          >
            {(ids) => (
              <select
                {...ids}
                value={waitHours}
                onChange={(event) => {
                  setWaitHours(Number(event.currentTarget.value));
                }}
              >
                {WAITS.map(({ hours, label }) => (
                  <option key={hours} value={hours}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {!hotSeat && hasSoleSide && (
          <Check
            label="One commander can declare standing orders for a side with one seat"
            hint="Without this option, the game waits for that player. With it, the enemy commander acts alone when the player is absent, and can test the random result before the orders are sealed."
            checked={soleSide}
            onChange={setSoleSide}
          />
        )}
      </Section>

      <HonourNotice />
      {!hotSeat && seatCount === 2 && <ReseatNotice />}
      <ErrorText text={error} />
      <Button type="submit" tone="primary" disabled={busy}>
        {hotSeat ? 'Start the game' : 'Make the game'}
      </Button>
    </form>
  );
}

function listText(numbers: readonly number[]): string {
  return numbers.length < 2
    ? numbers.join('')
    : `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`;
}

function Radio(props: {
  name: string;
  checked: boolean;
  label: string;
  hint: string;
  onChange: () => void;
}) {
  return (
    <label class="radio">
      <input type="radio" name={props.name} checked={props.checked} onChange={props.onChange} />
      <span class="radio__text">
        <strong>{props.label}</strong>
        <span class="hint">{props.hint}</span>
      </span>
    </label>
  );
}

/** The command list of each seat. In a mail game the host selects a seat here. */
function SeatPlans(props: {
  plans: readonly SeatPlan[];
  selected: number | null;
  onSelect: (seat: number) => void;
}) {
  return (
    <fieldset class="seat-plans">
      <legend>{props.selected === null ? 'Seats and commands' : 'Select your seat'}</legend>
      {props.plans.map((plan, seat) => {
        const text = (
          <span class="radio__text">
            <strong>
              Seat {seat + 1}, <SideName side={plan.side} />
              {plan.commander && ', commander-in-chief'}
            </strong>
            <span class="hint">{commandsText(plan)}</span>
          </span>
        );
        return props.selected === null ? (
          <div class="radio" key={seat}>
            {text}
          </div>
        ) : (
          <label class="radio" key={seat}>
            <input
              type="radio"
              name="host-seat"
              checked={seat === props.selected}
              onChange={() => {
                props.onSelect(seat);
              }}
            />
            {text}
          </label>
        );
      })}
    </fieldset>
  );
}

export function SideName({ side }: { side: SeatPlan['side'] }) {
  return <span class={`side side--${side}`}>{SIDE_NAMES[side]}</span>;
}
