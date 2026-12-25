import { useEffect, useRef } from 'preact/hooks';
import type { ReplayLine } from '../replay';
import { Button, ErrorText, Icon } from '../parts';
import type { IconName } from '../parts';
import { count } from '../text';
import { SPEEDS } from './useReplay';
import type { ReplayPlayer } from './useReplay';

const LINE_ICONS: Record<ReplayLine['kind'], IconName> = {
  order: 'check',
  move: 'move',
  stop: 'pause',
  contact: 'problem',
  control: 'panel',
  note: 'waiting',
};

/** The controls of the turn replay. The phone shows them in the head of the sheet. */
export function ReplayBar(props: {
  player: ReplayPlayer;
  /** Count of closed windows. */
  windows: number;
  onWindow: (window: number) => void;
  onClose: () => void;
}) {
  const { player, windows } = props;
  const { replay, at, playing } = player;
  const frame = replay?.frames[at];
  const last = (replay?.frames.length ?? 0) - 1;
  const day = frame?.day ?? 0;
  // The last line stays until the next one, so the player has the time to read it.
  const line = replay?.frames
    .slice(0, at + 1)
    .findLast((item) => item.lines.length > 0)
    ?.lines.at(-1);
  return (
    <div class="replay-bar" data-testid="replay" role="group" aria-label="Turn replay">
      <div class="replay-bar__head">
        <select
          aria-label="Window of the replay"
          value={player.window}
          onChange={(event) => {
            props.onWindow(Number(event.currentTarget.value));
          }}
        >
          {Array.from({ length: windows }, (_, window) => (
            <option key={window} value={window}>
              Window {window + 1}
            </option>
          ))}
        </select>
        <strong data-testid="replay-day">
          {!replay
            ? 'The replay loads'
            : at < 0
              ? `Start, ${count(replay.days, 'day')}`
              : at >= last
                ? `End of day ${replay.days}`
                : `Day ${day} of ${replay.days}${frame?.pulse ? `, pulse ${frame.pulse} of 4` : ''}`}
        </strong>
        <Button icon="close" tone="quiet" label="Close the replay" onClick={props.onClose} />
      </div>
      <ErrorText text={player.error} />
      <p class="replay-bar__line" data-testid="replay-line">
        {line?.text ?? (last < 0 && replay ? 'Your side saw no movement in this window.' : ' ')}
      </p>
      <div class="replay-bar__row">
        <Button
          icon="back"
          label="One day back"
          disabled={at < 0}
          onClick={() => {
            player.stepDay(-1);
          }}
        />
        <Button
          tone="primary"
          icon={playing ? 'pause' : 'play'}
          disabled={!replay || last < 0}
          onClick={playing ? player.pause : player.play}
        >
          {playing ? 'Pause' : at >= last && last >= 0 ? 'Again' : 'Play'}
        </Button>
        <Button
          icon="next"
          label="One day forward"
          disabled={!replay || at >= last}
          onClick={() => {
            player.stepDay(1);
          }}
        />
        <Button
          icon="end"
          label="Go to the end"
          disabled={!replay || at >= last}
          onClick={() => {
            player.goTo(last);
          }}
        />
        <select
          aria-label="Speed"
          value={player.speed}
          onChange={(event) => {
            player.setSpeed(Number(event.currentTarget.value));
          }}
        >
          {SPEEDS.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** The full text of the replay. A line that did not happen yet is pale. */
export function ReplayLog(props: { player: ReplayPlayer; onHex: (hex: number) => void }) {
  const { player } = props;
  const { replay, at, playing } = player;
  const list = useRef<HTMLDivElement>(null);
  const days = Array.from({ length: replay?.days ?? 0 }, (_, day) => day + 1);
  const frames = replay?.frames ?? [];
  useEffect(() => {
    if (!playing) return;
    // Only the log scrolls. The page around it stays.
    const now = list.current?.querySelector<HTMLElement>('[data-now=yes]');
    const box = list.current?.closest<HTMLElement>('.panel-body, .bottom');
    if (!now || !box) return;
    const gap = now.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
    if (gap > 0) box.scrollTop += gap;
  }, [at, playing]);
  if (!replay) return null;
  const linesOf = (day: number) =>
    frames.flatMap((frame, index) =>
      frame.day === day ? frame.lines.map((line) => ({ line, index })) : [],
    );
  return (
    <div class="stack" ref={list} data-testid="replay-log">
      {days.map((day) => {
        const items = linesOf(day);
        // One line tells about all quiet days that follow each other.
        if (items.length === 0 && day > 1 && linesOf(day - 1).length === 0) return null;
        const until =
          days.find((later) => later > day && linesOf(later).length > 0) ?? days.length + 1;
        const title =
          items.length > 0 || until === day + 1 ? `Day ${day}` : `Days ${day} to ${until - 1}`;
        return (
          <section key={day}>
            <h3>{title}</h3>
            {items.length === 0 ? (
              <p class="hint">Nothing that your side can see.</p>
            ) : (
              <ul class="replay-log">
                {items.map(({ line, index }, key) => (
                  <li
                    key={key}
                    class={index > at ? 'replay-log__later' : undefined}
                    data-now={index === at ? 'yes' : undefined}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        player.goTo(index);
                        if (line.hex !== null) props.onHex(line.hex);
                      }}
                    >
                      <Icon name={LINE_ICONS[line.kind]} />
                      <span>{line.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
