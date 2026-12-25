import { useCallback, useEffect, useState } from 'preact/hooks';
import type { Unit } from '../../engine/index';
import type { MapSource } from '../../render/api';
import { go, useAction, useWide } from '../hooks';
import type { GameModel, SeatId } from '../model';
import { nextAction } from '../nextAction';
import { Button, Dialog, ErrorText, Icon, Tabs } from '../parts';
import type { GamePage } from '../routes';
import type { GameHandle } from '../services';
import { ShareDialog } from '../ShareDialog';
import type { ShareRequest } from '../ShareDialog';
import {
  SIDE_NAMES,
  commandsText,
  count,
  dateText,
  phaseText,
  shortDate,
  weekText,
  windowText,
} from '../text';
import { MailPanel, mailState } from './MailPanel';
import { MapPane, NOTHING } from './MapPane';
import type { Selection } from './MapPane';
import { NextStep } from './NextStep';
import { Sheet } from './Sheet';
import type { Height } from './Sheet';
import { FormationPanel, UnitPanel } from './UnitPanels';

type Tab = 'unit' | 'orders' | 'formation' | 'supply' | 'air' | 'mail';

const TAB_NAMES: Record<Tab, string> = {
  unit: 'Unit',
  orders: 'Orders',
  formation: 'Formation',
  supply: 'Supply',
  air: 'Air',
  mail: 'Mail',
};
const PHONE_TABS: readonly Tab[] = ['unit', 'orders', 'formation', 'supply', 'air', 'mail'];
/** The desktop layout has its own places for the orders and the formations. */
const DESKTOP_TABS: readonly Tab[] = ['unit', 'supply', 'air', 'mail'];
/** Below this width the formation list starts closed, so that the map stays visible. */
const ROOMY = 1100;

export function GameScreen(props: { game: GameHandle; model: GameModel; view: GamePage }) {
  const { game, model, view: page } = props;
  const wide = useWide();
  const [tab, setTab] = useState<Tab>(page === 'mail' ? 'mail' : 'unit');
  const [height, setHeight] = useState<Height>(page === 'mail' ? 'full' : 'peek');
  const [showTree, setShowTree] = useState(() => innerWidth >= ROOMY);
  const [showSide, setShowSide] = useState(true);
  const [selection, setSelection] = useState<Selection>(NOTHING);
  const [source, setSource] = useState<MapSource | null>(null);
  const [share, setShare] = useState<ShareRequest | null>(null);
  /** The next seat of a hot-seat game, when it is on the other side. */
  const [handover, setHandover] = useState<SeatId | null>(null);
  const [result, setResult] = useState<{ window: number; text: string } | null>(null);
  const { busy, error, run } = useAction();
  const { status } = model;
  const view = model.view!;

  useEffect(() => {
    document.title = `${model.name} - A Call for North Africa`;
  }, [model.name]);

  const selectTab = useCallback(
    (next: Tab) => {
      setTab(next);
      const target: GamePage = next === 'mail' ? 'mail' : 'map';
      if (target !== page) go({ page: 'game', gameId: game.gameId, view: target });
    },
    [game, page],
  );
  // The address can change by the Back button or by a link.
  useEffect(() => {
    if (page === 'mail') setTab('mail');
    else setTab((before) => (before === 'mail' ? 'unit' : before));
  }, [page]);
  useEffect(() => {
    if (tab === 'mail') setHeight((before) => (before === 'peek' ? 'full' : before));
  }, [tab]);

  // Says that a window closed. The count changes by an own action or by a message.
  const [seen, setSeen] = useState(status.window);
  useEffect(() => {
    if (status.window === seen) return;
    setSeen(status.window);
    if (status.window > seen) {
      setResult({
        window: status.window,
        text: `Window ${status.window} is complete. The date is ${dateText(view.date)}.`,
      });
    }
  }, [status.window, seen, view.date]);

  const showUnit = (): void => {
    if (tab === 'mail' || wide) selectTab('unit');
    else setTab('unit');
    if (wide) setShowSide(true);
    else setHeight((before) => (before === 'peek' ? 'half' : before));
  };
  const selectUnit = (unit: Unit): void => {
    if (unit.hex < 0) return;
    const hex = { col: unit.hex % view.cols, row: Math.floor(unit.hex / view.cols) };
    const units = view.side.units.filter((item) => item.hex === unit.hex).map((item) => item.id);
    setSelection({ hex, units, unit: unit.id, focus: true });
    showUnit();
  };

  const postOutbox = (): void => {
    const { outbox, name } = game.model;
    if (outbox.length === 0) return;
    const ids = outbox.map((entry) => entry.id);
    const [first] = outbox;
    setShare({
      title: 'Post to the thread',
      text:
        first!.message.kind === 'COMMIT' && outbox.length === 1
          ? 'Your orders are sealed and saved on this device. Post this link to the thread. It does not show your orders.'
          : 'Post this link to the thread of all players.',
      message: game.outboxMessage(),
      fileName: `${name} ${first!.message.kind.toLowerCase()} window ${first!.message.window + 1}`,
      onPosted: () => {
        game.markPosted(ids);
      },
    });
  };

  const act = (): void => {
    const action = nextAction(model);
    if (action.kind === 'post') postOutbox();
    if (action.kind !== 'seal') return;
    setResult(null);
    void run(async () => {
      // M3 gives the bytes of the planned orders here. Empty bytes keep the standing orders.
      await game.commit(action.seat, new Uint8Array(0));
      if (!game.model.hotSeat) postOutbox();
      else await nextSeat(action.seat);
    });
  };
  /** Goes to the next seat. A curtain hides the map when that seat is on the other side. */
  const nextSeat = async (from: SeatId): Promise<void> => {
    const { seats } = game.model.status;
    const next = seats.find((seat) => seat.waitingFor === 'commit');
    if (!next || game.model.view?.over) return;
    if (next.side === seats[from]!.side) await game.setActiveSeat(next.seat);
    else setHandover(next.seat);
  };

  const missing = status.waitingOn.length;
  const covered = !wide && height === 'full';

  const orders = (
    <div class="stack">
      <NextStep model={model} onAct={act} />
      <ErrorText text={error} />
      <p class="hint">
        {view.side.standing.length > 0
          ? `${count(view.side.standing.length, 'standing order')} in force.`
          : 'No standing orders.'}{' '}
        Milestone M3 brings the order screen. Until then you seal an empty set, and your units hold.
      </p>
    </div>
  );
  const panel = (name: Tab) => {
    switch (name) {
      case 'unit':
        return (
          <UnitPanel model={model} selection={selection} source={source} onUnit={selectUnit} />
        );
      case 'orders':
        return orders;
      case 'formation':
        return <FormationPanel model={model} selected={selection.unit} onUnit={selectUnit} />;
      case 'supply':
        return (
          <p class="empty">
            Milestone M5 brings supply: ports, dumps, trucks, fuel, water and ammunition.
          </p>
        );
      case 'air':
        return (
          <p class="empty">
            Milestone M7 brings the air war: squadrons, pilots, airfields and missions.
          </p>
        );
      case 'mail':
        return (
          <>
            <ErrorText text={error} />
            <MailPanel game={game} model={model} onAct={act} />
          </>
        );
    }
  };
  const tabs = (names: readonly Tab[]) => (
    <Tabs
      name="panel"
      label="Game panels"
      items={names.map((id) => ({
        id,
        label: TAB_NAMES[id],
        ...(id === 'mail' && missing > 0 && !model.hotSeat ? { mark: String(missing) } : {}),
      }))}
      value={names.includes(tab) ? tab : 'unit'}
      onChange={(next) => {
        selectTab(next);
        if (!wide) setHeight((before) => (before === 'peek' ? 'half' : before));
      }}
    />
  );
  const shown = wide && !DESKTOP_TABS.includes(tab) ? 'unit' : tab;
  const body = (
    <div
      // A new tab starts at its top.
      key={shown}
      role="tabpanel"
      id="panel-panel"
      aria-labelledby={`panel-tab-${shown}`}
      tabIndex={0}
      class="panel-body"
    >
      {panel(shown)}
    </div>
  );

  return (
    <div class={wide ? 'game game--wide' : 'game'}>
      <div class="game__map" inert={covered}>
        <MapPane
          game={game}
          model={model}
          selection={selection}
          onSource={setSource}
          onSelect={(hex, units, focus) => {
            const unit = view.side.units.find((item) => units.includes(item.id));
            setSelection({ hex, units, unit: unit?.id ?? null, focus });
            // The keyboard moves over many hexes. Only a tap opens the panel.
            if (!focus) showUnit();
            else if (tab !== 'unit') selectTab('unit');
          }}
          onNextUnit={() => {
            const { units, unit } = selection;
            if (units.length === 0) return;
            const next = units[(units.indexOf(unit ?? -1) + 1) % units.length]!;
            setSelection({ ...selection, unit: next });
          }}
          onShortcut={(key) => {
            if (key === 'formation' && wide) setShowTree(!showTree);
            else {
              selectTab(key);
              if (wide) setShowSide(true);
              else setHeight('half');
            }
          }}
        />
      </div>

      <header class="top-bar">
        <a class="button button--quiet button--icon" href="#/" aria-label="Your games">
          <Icon name="back" />
        </a>
        <div class="top-bar__date">
          <h1 data-testid="date">{wide ? dateText(view.date) : shortDate(view.date)}</h1>
          <span>
            {wide
              ? `${weekText(view)}. ${windowText(model)}: ${phaseText(model)}`
              : phaseText(model)}
          </span>
        </div>
        <SeatControl model={model} wide={wide} onSeat={(seat) => void game.setActiveSeat(seat)} />
        {wide ? (
          <MailChips
            model={model}
            onOpen={() => {
              selectTab('mail');
              setShowSide(true);
            }}
          />
        ) : (
          <span class="top-bar__count" data-testid="post-count">
            {view.over ? 'Over' : `${missing} to post`}
          </span>
        )}
        {wide && (
          <>
            <Button
              tone="quiet"
              icon="tree"
              label="Formation list"
              aria-pressed={showTree}
              onClick={() => {
                setShowTree(!showTree);
              }}
            />
            <Button
              tone="quiet"
              icon="panel"
              label="Side panel"
              aria-pressed={showSide}
              onClick={() => {
                setShowSide(!showSide);
              }}
            />
          </>
        )}
      </header>

      <div class="toast" role="status">
        {result && (
          <p class="message message--good" data-testid="window-result">
            <Icon name="check" />
            <span>{result.text}</span>
            <Button
              tone="quiet"
              icon="close"
              label="Close this message"
              onClick={() => {
                setResult(null);
              }}
            />
          </p>
        )}
      </div>

      {wide ? (
        <>
          {showTree && (
            <nav class="left panel" aria-label="Order of battle">
              <h2 class="panel__title">Order of battle</h2>
              <div class="panel-body">{panel('formation')}</div>
            </nav>
          )}
          {showSide && (
            <aside class="right panel" aria-label="Details">
              {tabs(DESKTOP_TABS)}
              {body}
            </aside>
          )}
          <section class="bottom panel" aria-label="Orders">
            {orders}
          </section>
        </>
      ) : (
        <div class="sheet-area">
          <Sheet
            height={height}
            onHeight={setHeight}
            head={
              <>
                {height === 'peek' && nextAction(model).kind !== 'wait' && (
                  <NextStep model={model} onAct={act} compact />
                )}
                {tabs(PHONE_TABS)}
              </>
            }
          >
            {body}
          </Sheet>
        </div>
      )}

      {busy && (
        <p class="working" role="status">
          The engine works.
        </p>
      )}
      {share && (
        <ShareDialog
          request={share}
          onClose={() => {
            setShare(null);
          }}
        />
      )}
      {handover !== null && (
        <Handover
          model={model}
          seat={handover}
          onReady={() => {
            setSelection(NOTHING);
            void game.setActiveSeat(handover).then(() => {
              setHandover(null);
            });
          }}
        />
      )}
    </div>
  );
}

/** The own seat. A device with more than one seat selects the seat to look through. */
function SeatControl(props: { model: GameModel; wide: boolean; onSeat: (seat: SeatId) => void }) {
  const { model, wide } = props;
  const { ownSeats, activeSeat, seats } = model;
  const label = (seat: SeatId): string => {
    const { side, commands } = seats[seat]!.plan;
    const more = commands.length > 1 ? ` and ${commands.length - 1} more` : '';
    return wide
      ? `Seat ${seat + 1}: ${commands[0] ?? SIDE_NAMES[side]}${more}`
      : `Seat ${seat + 1}, ${SIDE_NAMES[side]}`;
  };
  if (activeSeat === null) return <span class="top-bar__seat">No seat</span>;
  if (ownSeats.length === 1) return <span class="top-bar__seat">{label(activeSeat)}</span>;
  return (
    <select
      class="top-bar__seat"
      aria-label="Your seat"
      value={activeSeat}
      onChange={(event) => {
        props.onSeat(Number(event.currentTarget.value));
      }}
    >
      {ownSeats.map((seat) => (
        <option key={seat} value={seat}>
          {label(seat)}
        </option>
      ))}
    </select>
  );
}

/** One sign for each seat. The button opens the mail panel, which has the same data in words. */
function MailChips({ model, onOpen }: { model: GameModel; onOpen: () => void }) {
  const { seats, waitingOn } = model.status;
  return (
    <button
      type="button"
      class="chips"
      aria-label={`Mail. ${count(waitingOn.length, 'seat')} to post. Open the mail panel.`}
      onClick={onOpen}
    >
      {seats.map((seat) => {
        const state = mailState(seat);
        return (
          <span
            key={seat.seat}
            class={`chip${state.good ? ' chip--good' : ''}${seat.own ? ' chip--own' : ''}`}
            title={`Seat ${seat.seat + 1}: ${state.text}`}
          >
            {seat.seat + 1}
            <Icon name={state.icon} />
          </span>
        );
      })}
    </button>
  );
}

function Handover(props: { model: GameModel; seat: SeatId; onReady: () => void }) {
  const { plan } = props.model.seats[props.seat]!;
  return (
    <Dialog curtain title="Give the device to the next player" onClose={props.onReady}>
      <p>
        Seat {props.seat + 1} is next: {SIDE_NAMES[plan.side]}, {commandsText(plan)}. The map of the
        other side stays hidden.
      </p>
      <Button tone="primary" onClick={props.onReady}>
        I play seat {props.seat + 1}
      </Button>
    </Dialog>
  );
}
