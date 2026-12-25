import type { GameModel } from '../model';
import type { Places } from '../places';
import { Button, Dialog, ErrorText } from '../parts';
import { useLoaded } from '../hooks';
import { SideName } from '../screens/NewGame';
import type { GameHandle } from '../services';
import { SIDE_NAMES, commandsText, count, dateText } from '../text';

/** The end of the scenario. M9 adds the victory conditions of each scenario. */
export function EndDialog(props: {
  game: GameHandle;
  model: GameModel;
  places: Places;
  /** Null for a device with no seat. */
  onReplay: (() => void) | null;
  onClose: () => void;
}) {
  const { game, model, places } = props;
  const view = model.view!;
  const { control } = view.side;
  const ending = useLoaded(() => game.ending(), model.position);
  const held = (side: number) => places.all.filter((place) => control[place.index] === side);
  const groups = [
    { title: SIDE_NAMES.axis, places: held(1) },
    { title: SIDE_NAMES.allies, places: held(2) },
  ];
  const hexes = (side: number): number =>
    control.reduce((sum, at) => sum + (at === side ? 1 : 0), 0);
  return (
    <Dialog title="The scenario is over" onClose={props.onClose}>
      <p data-testid="end-date">
        {model.scenarioName} ended on {dateText(view.date)}, after{' '}
        {count(model.status.window, 'window')}. The scenario has no victory conditions yet. Compare
        the places that each side holds.
      </p>
      <section class="stack">
        <h3>Control</h3>
        <table class="table" data-testid="end-control">
          <thead>
            <tr>
              <th scope="col">Side</th>
              <th scope="col">Places</th>
              <th scope="col">Hexes</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group, at) => (
              <tr key={group.title}>
                <th scope="row">{group.title}</th>
                <td>
                  {group.places.length === 0
                    ? 'None'
                    : group.places.map((place) => place.name).join(', ')}
                </td>
                <td>{hexes(at + 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section class="stack">
        <h3>Record of each seat</h3>
        {ending.state === 'failed' && <ErrorText text={ending.error} />}
        <ul class="seat-list" data-testid="end-seats">
          {model.seats.map(({ seat, plan }) => {
            const record =
              ending.state === 'ready'
                ? ending.value?.seats.find((item) => item.seat === seat)
                : null;
            const played = (what: string): number =>
              model.counted.filter((window) => window[seat] === what).length;
            const missed = played('proxy') + played('standing');
            const name = model.hotSeat ? null : model.status.seats[seat]!.name;
            return (
              <li key={seat}>
                <div class="seat-list__head">
                  <strong>
                    Seat {seat + 1}
                    {name ? `: ${name}` : ''}
                  </strong>
                  <SideName side={plan.side} />
                </div>
                <span class="hint">{commandsText(plan)}</span>
                <span>
                  Own orders in {count(played('own'), 'window')}
                  {missed > 0 ? `, absent in ${missed}` : ''}.
                  {record &&
                    ` ${count(record.units, 'unit')} on the map at the end, in ${count(record.formations, 'formation')}.`}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      <div class="actions actions--end">
        {props.onReplay && (
          <Button icon="play" onClick={props.onReplay}>
            Replay the last window
          </Button>
        )}
        <Button tone="primary" onClick={props.onClose}>
          Look at the map
        </Button>
      </div>
    </Dialog>
  );
}
