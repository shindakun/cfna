import { useState } from 'preact/hooks';
import type { GameModel, SeatId, SessionStatus } from '../model';
import { MessageBox } from '../MessageBox';
import { PROBLEMS, nextAction, waitText } from '../nextAction';
import { Button, Icon } from '../parts';
import type { IconName } from '../parts';
import type { GameHandle } from '../services';
import { ShareDialog } from '../ShareDialog';
import type { ShareRequest } from '../ShareDialog';
import { count, hashText, messageText } from '../text';
import { SideName } from '../screens/NewGame';
import { AbsentDialog, AskForSeat, Requests } from './AbsentDialog';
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
export function MailPanel(props: {
  game: GameHandle;
  model: GameModel;
  onAct: () => void;
  /** An action made a message. The caller shows it. */
  onMade: () => void;
  /** Opens the order screen for an absent seat. */
  onWrite: (seat: SeatId, alsoAbsent: readonly SeatId[]) => void;
  onReplay: (window: number) => void;
}) {
  const { game, model } = props;
  const { status, ownSeats } = model;
  const [absent, setAbsent] = useState<SeatId | null>(null);
  const [share, setShare] = useState<ShareRequest | null>(null);
  const shareBundle = (title: string, text: string, message: Uint8Array): void => {
    setShare({ title, text, message, fileName: `${model.name} ${title}` });
  };

  const shareLog = (): void => {
    shareBundle(
      'Bundle of the full game',
      'It holds each message from the invite to now. A new player, or a player who lost the game, starts from it.',
      game.bundle(),
    );
  };

  return (
    <div class="stack stack--wide">
      {/* The seat list below names the seats that the game waits for. */}
      {nextAction(model).kind !== 'wait' && (
        <section aria-label="Your next step">
          <NextStep model={model} onAct={props.onAct} />
        </section>
      )}

      <Requests game={game} model={model} onMade={props.onMade} />

      <section class="stack">
        <h3>Window {status.window + 1}</h3>
        <PhaseSteps model={model} />
        <p data-testid="waiting">{model.view?.over ? 'The scenario is over.' : waitText(status)}</p>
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
                <span class="seat-list__head">
                  <span class={state.good ? 'state state--good' : 'state'}>
                    <Icon name={state.icon} />
                    {state.text}
                  </span>
                  {ownSeats.length > 0 && !seat.own && seat.waitingFor !== null && (
                    <Button
                      tone="quiet"
                      aria-haspopup="dialog"
                      onClick={() => {
                        setAbsent(seat.seat);
                      }}
                    >
                      Is seat {seat.seat + 1} absent?
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {!model.hotSeat && (
        <section class="stack">
          <h3>Open a message</h3>
          <MessageBox link={false} />
        </section>
      )}

      {ownSeats.length === 0 && (
        <section>
          <AskForSeat game={game} model={model} onMade={props.onMade} />
        </section>
      )}

      {ownSeats.length > 0 && status.window > 0 && (
        <section class="stack">
          <h3>Replay</h3>
          <p>The replay shows what your side saw in a closed window.</p>
          <div class="actions">
            {Array.from({ length: status.window }, (_, window) => (
              <Button
                key={window}
                icon="play"
                onClick={() => {
                  props.onReplay(window);
                }}
              >
                Window {window + 1}
              </Button>
            )).reverse()}
          </div>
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
              shareLog();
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
      {absent !== null && (
        <AbsentDialog
          game={game}
          model={model}
          seat={absent}
          onWrite={(seat, alsoAbsent) => {
            setAbsent(null);
            props.onWrite(seat, alsoAbsent);
          }}
          onShareLog={() => {
            setAbsent(null);
            shareLog();
          }}
          onMade={() => {
            setAbsent(null);
            props.onMade();
          }}
          onClose={() => {
            setAbsent(null);
          }}
        />
      )}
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

/** Where the window is: all players seal, then all open, then each device computes the result. */
function PhaseSteps({ model }: { model: GameModel }) {
  const { status, view, hotSeat } = model;
  if (view?.over || hotSeat) return null;
  const revealing = status.phase === 'reveal';
  const total = status.seats.length;
  const sealed = status.seats.filter((seat) => seat.commit === 'held' || seat.source).length;
  const opened = status.seats.filter((seat) => seat.reveal === 'held' || seat.source).length;
  const steps = [
    { name: 'Seal', note: revealing ? 'Complete' : `${sealed} of ${total}`, now: !revealing },
    { name: 'Open', note: revealing ? `${opened} of ${total}` : 'Next', now: revealing },
    { name: 'Result', note: 'Automatic', now: false },
  ];
  return (
    <ol class="phases" aria-label="Steps of this window">
      {steps.map((step) => (
        <li key={step.name} aria-current={step.now ? 'step' : undefined}>
          <strong>{step.name}</strong>
          <span>{step.note}</span>
        </li>
      ))}
    </ol>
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
