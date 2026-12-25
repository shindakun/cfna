import { useState } from 'preact/hooks';
import type { GameModel, SessionStatus } from '../model';
import { MessageBox } from '../MessageBox';
import { PROBLEMS, waitText } from '../nextAction';
import { Button, Icon } from '../parts';
import type { IconName } from '../parts';
import type { GameHandle } from '../services';
import { ShareDialog } from '../ShareDialog';
import type { ShareRequest } from '../ShareDialog';
import { count, hashText, messageText } from '../text';
import { SideName } from '../screens/NewGame';
import { NextStep } from './NextStep';

type SeatState = SessionStatus['seats'][number];

/** The mail state of a seat, as a sign and as words. */
export function mailState(seat: SeatState): { icon: IconName; text: string; good: boolean } {
  if (seat.waitingFor && seat.waitingFor in PROBLEMS) {
    return { icon: 'problem', text: `This seat ${PROBLEMS[seat.waitingFor]}.`, good: false };
  }
  if (seat.source === 'proxy') return { icon: 'check', text: 'Proxy orders count', good: true };
  if (seat.source === 'standing')
    return { icon: 'check', text: 'Standing orders count', good: true };
  if (seat.reveal === 'held') return { icon: 'opened', text: 'Orders opened', good: true };
  if (seat.commit === 'held') return { icon: 'sealed', text: 'Orders sealed', good: true };
  return { icon: 'waiting', text: 'No orders yet', good: false };
}

/** What each seat posted, the next step of the player, bundles, the paste box and the history. */
export function MailPanel(props: { game: GameHandle; model: GameModel; onAct: () => void }) {
  const { game, model } = props;
  const { status } = model;
  const [share, setShare] = useState<ShareRequest | null>(null);
  const shareBundle = (title: string, text: string, message: Uint8Array): void => {
    setShare({ title, text, message, fileName: `${model.name} ${title}` });
  };

  return (
    <div class="stack stack--wide">
      <section aria-label="Your next step">
        <NextStep model={model} onAct={props.onAct} />
      </section>

      <section class="stack">
        <h3>Window {status.window + 1}</h3>
        <p data-testid="waiting">{waitText(status)}</p>
        <ul class="seat-list">
          {status.seats.map((seat) => {
            const state = mailState(seat);
            return (
              <li key={seat.seat}>
                <div class="seat-list__head">
                  <strong>
                    Seat {seat.seat + 1}
                    {model.hotSeat ? '' : `: ${seat.name ?? 'no player'}`}
                  </strong>
                  <SideName side={seat.side} />
                </div>
                <span class={state.good ? 'state state--good' : 'state'}>
                  <Icon name={state.icon} />
                  {state.text}
                </span>
              </li>
            );
          })}
        </ul>
        {!model.hotSeat && (
          <p class="hint">
            The screens for a proxy, a consent and a new player come in milestone M3.
          </p>
        )}
      </section>

      {!model.hotSeat && (
        <section class="stack">
          <h3>Open a message</h3>
          <MessageBox link={false} />
        </section>
      )}

      <section class="stack">
        <h3>Position check</h3>
        <p>All players must have the same code before each window.</p>
        <output class="code" data-testid="state-hash" title={model.position}>
          {hashText(model.position)}
        </output>
      </section>

      <section class="stack">
        <h3>Bundle</h3>
        <p>A bundle holds many messages. A player who missed messages opens one bundle.</p>
        <div class="actions">
          <Button
            icon="share"
            onClick={() => {
              shareBundle(
                'Bundle of this window',
                'Post it for a player who missed messages of this window.',
                game.bundle(Math.max(0, status.window - 1)),
              );
            }}
          >
            Last 2 windows
          </Button>
          <Button
            icon="share"
            onClick={() => {
              shareBundle(
                'Bundle of the full game',
                'It holds each message from the invite to now. A player who lost the game can start from it.',
                game.bundle(),
              );
            }}
          >
            Full log
          </Button>
        </div>
      </section>

      <History
        game={game}
        model={model}
        onShare={(id, name) => {
          const message = game.message(id);
          if (message) shareBundle(name, 'The thread can hold a message two times.', message);
        }}
      />
      {share && (
        <ShareDialog
          request={share}
          onClose={() => {
            setShare(null);
          }}
        />
      )}
    </div>
  );
}

function History(props: {
  game: GameHandle;
  model: GameModel;
  onShare: (id: string, name: string) => void;
}) {
  const { model } = props;
  const isLobby = (kind: string): boolean => ['INVITE', 'JOIN', 'ROSTER'].includes(kind);
  const windows = [...new Set(model.messages.map((line) => line.window))].sort((a, b) => b - a);
  const groups = [
    ...windows.map((window) => ({
      title: `Window ${window + 1}`,
      open: window === model.status.window,
      lines: model.messages.filter((line) => line.window === window && !isLobby(line.kind)),
    })),
    {
      title: 'Lobby',
      open: false,
      lines: model.messages.filter((line) => isLobby(line.kind)),
    },
  ].filter((group) => group.lines.length > 0);
  return (
    <section class="stack">
      <h3>History</h3>
      {groups.map((group) => (
        <details key={group.title} open={group.open}>
          <summary>
            {group.title}, {count(group.lines.length, 'message')}
          </summary>
          <ul class="history">
            {group.lines.map((line) => (
              <li key={line.id}>
                <span>{messageText(line)}</span>
                {line.own && !model.hotSeat && line.kind !== 'INVITE' && (
                  <Button
                    tone="quiet"
                    onClick={() => {
                      props.onShare(line.id, messageText(line));
                    }}
                  >
                    Post again
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </section>
  );
}
