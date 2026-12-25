import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { hexIndex, indexToOffset } from '../../engine/hex';
import type { MarchMode } from '../../engine/index';
import type { HexRef, MapSource, PathOverlay, PickResult } from '../../render/api';
import { go, useAction, useWide } from '../hooks';
import type { GameModel, SeatId } from '../model';
import { MovePlan } from '../movePlan';
import { nextAction } from '../nextAction';
import {
  cancelMove,
  dropOrder,
  pathHexes,
  plannedMove,
  putMove,
  putOrders,
  putPosture,
} from '../orders';
import type { OrderLine } from '../orders';
import { Button, Dialog, ErrorText, Icon, Tabs } from '../parts';
import { Places } from '../places';
import type { GamePage } from '../routes';
import type { GameHandle } from '../services';
import { ShareDialog } from '../ShareDialog';
import type { ShareRequest } from '../ShareDialog';
import {
  SIDE_NAMES,
  commandsText,
  contactName,
  count,
  dateText,
  phaseText,
  shortDate,
  weekText,
  windowText,
} from '../text';
import { CommandDialog } from './CommandDialog';
import { EndDialog } from './EndDialog';
import { MailPanel, mailState } from './MailPanel';
import { MapPane, NOTHING, forgetFlight, showHex } from './MapPane';
import type { MapHandle, Selection, Shortcut } from './MapPane';
import { NextStep } from './NextStep';
import { OrderBar } from './OrderBar';
import type { OrderActions } from './OrderBar';
import { OrdersPanel } from './OrdersPanel';
import { ReplayBar, ReplayLog } from './ReplayPanel';
import { SealDialog } from './SealDialog';
import { Sheet } from './Sheet';
import type { Height } from './Sheet';
import { FormationPanel, IsOwnSeat, UnitPanel } from './UnitPanels';
import { useOrders } from './useOrders';
import { useReplay } from './useReplay';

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
const TACTICAL: MarchMode = 1;

type OpenDialog = 'seal' | 'command' | 'end' | null;

/** The commander writes orders for an absent seat of the same side. */
interface Writing {
  readonly seat: SeatId;
  readonly alsoAbsent: readonly SeatId[];
}

export function GameScreen(props: { game: GameHandle; model: GameModel; view: GamePage }) {
  const { game, model, view: page } = props;
  const wide = useWide();
  const [tab, setTab] = useState<Tab>(page === 'mail' ? 'mail' : 'unit');
  const [height, setHeight] = useState<Height>(page === 'mail' ? 'full' : 'peek');
  const [showTree, setShowTree] = useState(() => innerWidth >= ROOMY);
  const [showSide, setShowSide] = useState(true);
  const [showControl, setShowControl] = useState(false);
  const [selection, setSelection] = useState<Selection>(NOTHING);
  const [source, setSource] = useState<MapSource | null>(null);
  const [map, setMap] = useState<MapHandle | null>(null);
  const [share, setShare] = useState<ShareRequest | null>(null);
  /** The next seat of a hot-seat game. A curtain hides the map until its player is ready. */
  const [handover, setHandover] = useState<SeatId | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [writing, setWriting] = useState<Writing | null>(null);
  const [replayWindow, setReplayWindow] = useState<number | null>(null);
  const { busy, error, run } = useAction();
  const { status, activeSeat, ownSeats } = model;
  const view = model.view!;
  const { cols, rows, over } = view;

  const orderSeat = writing?.seat ?? activeSeat;
  const book = useOrders(game, model, orderSeat, writing !== null);
  const places = useMemo(() => new Places({ cols, rows }, source), [cols, rows, source]);
  const player = useReplay(game, replayWindow, places, map, activeSeat);

  // The move that the player draws. MovePlan calls back after each answer of the engine.
  const [, redraw] = useState(0);
  const planRef = useRef<MovePlan | null>(null);
  const plan = planRef.current;
  const setPlan = (next: MovePlan | null): void => {
    planRef.current?.close();
    planRef.current = next;
    redraw((before) => before + 1);
  };
  useEffect(
    () => () => {
      setPlan(null);
      setSelection(NOTHING);
    },
    // A different seat or a new position makes the selection and the plan worthless.
    [game, model.position, orderSeat],
  );
  useEffect(() => {
    // The proxy counts, the window closed, or the seat came back.
    if (writing && status.seats[writing.seat]?.source !== null) setWriting(null);
  }, [writing, status]);
  useEffect(() => {
    setWriting(null);
  }, [status.window, activeSeat]);

  useEffect(() => {
    document.title = `${model.name} - A Call for North Africa`;
  }, [model.name]);
  useEffect(() => {
    if (over && handover === null) setDialog('end');
  }, [over, handover === null]);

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

  const openTab = (next: Tab): void => {
    selectTab(next);
    if (wide) setShowSide(true);
    else setHeight((before) => (before === 'peek' ? 'half' : before));
  };
  const openMail = (): void => {
    openTab('mail');
  };

  /** The units and the contacts in a hex. Own units of the seat come first. */
  const unitsAt = (hex: number): number[] => [
    ...view.side.units
      .filter((unit) => unit.hex === hex)
      .sort((a, b) => Number(b.owner === orderSeat) - Number(a.owner === orderSeat))
      .map((unit) => unit.id),
    ...view.side.enemyContacts.filter((item) => item.hex === hex).map((item) => item.unit),
  ];
  const select = (hex: number, unit: number | null, focus: boolean): void => {
    const inHex = unitsAt(hex);
    const first = unit ?? inHex[0];
    setSelection({
      hex: indexToOffset(view, hex),
      inHex,
      units: first === undefined ? [] : [first],
      focus,
    });
    if (wide) setShowSide(true);
    if (tab !== 'unit') selectTab('unit');
  };
  /** Selects a unit from a list and shows it on the map. */
  const selectUnit = (id: number): void => {
    const unit = view.side.units.find((item) => item.id === id);
    if (!unit || unit.hex < 0) return;
    setPlan(null);
    select(unit.hex, id, true);
    // The phone goes back to the map, where the player gives the order.
    if (!wide) setHeight('peek');
  };
  const selectMany = (units: readonly number[]): void => {
    setPlan(null);
    setSelection({ hex: null, inHex: [], units, focus: false });
    if (wide) setShowSide(true);
    if (tab !== 'unit') selectTab('unit');
    if (!wide) setHeight('peek');
    const hexes = view.side.units.filter((unit) => units.includes(unit.id));
    if (map) forgetFlight(map.view);
    map?.view.fitHexes?.(
      hexes.map((unit) => indexToOffset(view, unit.hex)),
      true,
    );
  };
  const nextInHex = (): void => {
    const { inHex, units } = selection;
    if (inHex.length === 0) return;
    const at = units.length === 1 ? inHex.indexOf(units[0]!) : -1;
    setSelection({ ...selection, units: [inHex[(at + 1) % inHex.length]!], focus: false });
  };
  const nextIdle = (): void => {
    if (book.idle.length === 0) return;
    const at = book.idle.findIndex((unit) => unit.id === selection.units[0]);
    selectUnit(book.idle[(at + 1) % book.idle.length]!.id);
  };

  /** Units of the selection that take orders from the seat. */
  const chosen = book.units.filter((unit) => selection.units.includes(unit.id));
  const actions: OrderActions = {
    startMove() {
      if (chosen.length === 0 || book.locked) return;
      const mode = plannedMove(book.draft, book.standing, chosen[0]!.id)?.mode ?? TACTICAL;
      const units = chosen.map((unit) => unit.id);
      setPlan(
        new MovePlan(game.planner, units, mode, () => {
          redraw((before) => before + 1);
        }),
      );
      if (wide) setShowSide(true);
      else setHeight('peek');
      map?.canvas.focus({ preventScroll: true });
    },
    setMode: (mode) => plan?.setMode(mode),
    undo: () => plan?.undo(),
    clear: () => plan?.clear(),
    cancel() {
      setPlan(null);
    },
    confirm() {
      const stage = plan?.state.planned;
      if (!plan || !stage) return;
      let { draft } = book;
      for (const [unit, route] of stage) {
        if (route) draft = putMove(draft, book.standing, unit, plan.state.mode, route.path);
      }
      book.change(draft);
      setPlan(null);
    },
    setPosture(posture) {
      book.change(chosen.reduce((draft, unit) => putPosture(draft, unit, posture), book.draft));
    },
    halt() {
      book.change(
        chosen.reduce((draft, unit) => cancelMove(draft, book.standing, unit.id), book.draft),
      );
    },
    selectNext: nextInHex,
    selectAll() {
      const mine = book.units.filter((unit) => selection.inHex.includes(unit.id));
      const all = chosen.length === mine.length;
      setSelection({
        ...selection,
        units: all ? [mine[0]!.id] : mine.map((unit) => unit.id),
        focus: false,
      });
    },
  };

  const addWaypoint = (hex: HexRef): void => {
    if (!plan) return;
    const index = hexIndex(view, hex);
    const { waypoints, units } = plan.state;
    const isStart = book.units.some((unit) => unit.id === units[0] && unit.hex === index);
    if (index === waypoints.at(-1)) actions.confirm();
    else if (!isStart || waypoints.length > 0) void plan.add(index);
  };
  const pick = ({ hex, units }: PickResult): void => {
    if (player) return;
    if (plan) {
      addWaypoint(hex);
      return;
    }
    const same = selection.hex?.col === hex.col && selection.hex.row === hex.row;
    if (same && units.length > 1) nextInHex();
    else select(hexIndex(view, hex), null, false);
  };

  const orderList = useRef<HTMLElement>(null);
  const onShortcut = (key: Shortcut): void => {
    if (player) {
      if (key === 'cancel') setReplayWindow(null);
      return;
    }
    switch (key) {
      case 'move':
        actions.startMove();
        break;
      case 'posture':
        document.querySelector<HTMLElement>('[data-shortcut=posture]')?.focus();
        break;
      case 'idle':
        nextIdle();
        break;
      case 'all':
        if (selection.inHex.length > 1 && !plan) actions.selectAll();
        break;
      case 'undo':
        actions.undo();
        break;
      case 'cancel':
        if (plan) setPlan(null);
        else setSelection(NOTHING);
        break;
      case 'orders':
        if (wide) orderList.current?.focus();
        else openTab('orders');
        break;
      case 'formation':
        if (wide) setShowTree(!showTree);
        else openTab('formation');
        break;
      default:
        openTab(key);
    }
  };

  // Counters. The replay moves the counters itself.
  const sprites = useMemo(
    () =>
      player
        ? null
        : game.sprites().map((sprite) =>
            sprite.relation === 'enemy'
              ? sprite
              : {
                  ...sprite,
                  relation: view.side.units.some(
                    (unit) => unit.id === sprite.id && unit.owner === orderSeat,
                  )
                    ? ('own-seat' as const)
                    : ('same-side' as const),
                },
          ),
    [game, model.position, activeSeat, orderSeat, player === null],
  );
  const stage = plan?.state;
  const paths = useMemo((): PathOverlay[] => {
    if (replayWindow !== null) return [];
    const result: PathOverlay[] = [];
    for (const unit of book.units) {
      const add = (
        path: Parameters<typeof pathHexes>[2] | undefined,
        style: PathOverlay['style'],
      ) => {
        if (!path || path.length === 0) return;
        const hexes = pathHexes(view, unit.hex, path).map((index) => indexToOffset(view, index));
        result.push({ id: style === 'preview' ? -unit.id : unit.id, hexes, style });
      };
      const inPlan = stage?.units.includes(unit.id);
      if (inPlan) add(stage?.planned?.get(unit.id)?.path, 'move');
      else add(plannedMove(book.draft, book.standing, unit.id)?.path, 'move');
      if (inPlan) add(stage?.preview?.get(unit.id)?.path, 'preview');
    }
    return result;
  }, [
    view,
    book.units,
    book.draft,
    book.standing,
    stage?.units,
    stage?.planned,
    stage?.preview,
    replayWindow,
  ]);

  /** The hex where the finger can take the path. */
  const lead = stage && book.units.find((unit) => unit.id === stage.units[0]);
  const endIndex = stage ? (stage.waypoints.at(-1) ?? lead?.hex) : undefined;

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
    if (writing) setDialog('seal');
    else if (action.kind === 'post') postOutbox();
    else if (action.kind === 'turn') setHandover(action.seat);
    else if (action.kind === 'agree') openMail();
    else if (action.kind === 'end') setDialog('end');
    else if (action.kind === 'seal') {
      setPlan(null);
      setDialog('seal');
    }
  };
  const seal = (): void => {
    const seat = orderSeat!;
    setDialog(null);
    setPlan(null);
    if (!writing) game.markSeen();
    void run(async () => {
      if (writing) {
        await game.proposeProxy(seat, 'draft', writing.alsoAbsent);
        setWriting(null);
      } else await game.seal(seat);
      if (!game.model.hotSeat) {
        postOutbox();
        return;
      }
      const next = game.model.status.seats.find((item) => item.waitingFor === 'commit');
      if (next && !game.model.view?.over) setHandover(next.seat);
    });
  };

  const missing = status.waitingOn.length;
  const covered = !wide && height === 'full';
  const canReplay = ownSeats.length > 0 && status.window > 0;
  const startReplay = (window: number): void => {
    setPlan(null);
    setSelection(NOTHING);
    setDialog(null);
    if (window === status.window - 1) game.markSeen();
    if (tab === 'mail') selectTab('unit');
    if (!wide) setHeight('peek');
    setReplayWindow(window);
  };

  const next = writing ? (
    <div class="next" data-testid="writing">
      <p>You write orders for seat {writing.seat + 1}. The units with a star are its units.</p>
      <Button tone="primary" icon="mail" aria-haspopup="dialog" onClick={act}>
        Post the orders
      </Button>
      <Button
        onClick={() => {
          setWriting(null);
        }}
      >
        Stop
      </Button>
    </div>
  ) : (
    <NextStep model={model} onAct={act} />
  );
  const replayBar = player && (
    <ReplayBar
      player={player}
      windows={status.window}
      onWindow={setReplayWindow}
      onClose={() => {
        setReplayWindow(null);
      }}
    />
  );
  const replayLog = player && (
    <ReplayLog
      player={player}
      onHex={(hex) => {
        if (map) showHex(map.view, map.canvas, indexToOffset(view, hex), false);
      }}
    />
  );
  const orders = (
    <div class="stack">
      {next}
      <ErrorText text={error} />
      <OrdersPanel
        model={model}
        book={book}
        places={places}
        onUnit={selectUnit}
        onDelete={(line) => {
          book.change(deleteLine(book.draft, line));
        }}
        onIdle={nextIdle}
        onReplay={
          canReplay
            ? () => {
                startReplay(status.window - 1);
              }
            : null
        }
        onCommand={
          !writing && activeSeat !== null && model.seats[activeSeat]!.plan.commander
            ? () => {
                setDialog('command');
              }
            : null
        }
      />
    </div>
  );
  const orderBar = !player && (plan !== null || selection.units.length > 0) && (
    <OrderBar
      model={model}
      book={book}
      selection={selection}
      plan={stage ?? null}
      places={places}
      actions={actions}
    />
  );
  const panel = (name: Tab) => {
    switch (name) {
      case 'unit':
        return (
          <IsOwnSeat.Provider value={writing === null}>
            <UnitPanel
              model={model}
              book={book}
              places={places}
              selection={selection}
              source={source}
              onUnit={(id) => {
                if (selection.hex) setSelection({ ...selection, units: [id], focus: false });
                else selectUnit(id);
              }}
            />
          </IsOwnSeat.Provider>
        );
      case 'orders':
        return orders;
      case 'formation':
        return (
          <IsOwnSeat.Provider value={writing === null}>
            <FormationPanel
              model={model}
              seat={orderSeat}
              selected={selection.units}
              onUnit={selectUnit}
              onUnits={selectMany}
            />
          </IsOwnSeat.Provider>
        );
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
            <MailPanel
              game={game}
              model={model}
              onAct={act}
              onMade={postOutbox}
              onReplay={startReplay}
              onWrite={(seat, alsoAbsent) => {
                setWriting({ seat, alsoAbsent });
                selectTab('unit');
                if (!wide) setHeight('peek');
              }}
            />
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
      onChange={(id) => {
        selectTab(id);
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

  const phoneHead = player ? (
    replayBar
  ) : (
    <>
      {(plan !== null || height === 'peek' || tab === 'unit') && orderBar}
      {writing && !plan && height === 'peek' && next}
      {!orderBar && !writing && height === 'peek' && nextAction(model).kind !== 'wait' && (
        <NextStep model={model} onAct={act} compact />
      )}
      {!plan && tabs(PHONE_TABS)}
    </>
  );

  return (
    <div class={wide ? 'game game--wide' : 'game'}>
      <div class="game__map" inert={covered}>
        <MapPane
          game={game}
          model={model}
          sprites={sprites}
          selection={selection}
          paths={paths}
          reach={stage?.reach ?? null}
          control={
            showControl ? (player ? player.control : view.side.control) : (player?.changes ?? null)
          }
          pathEnd={endIndex === undefined ? null : indexToOffset(view, endIndex)}
          onPick={pick}
          onContext={({ hex }) => {
            if (player || plan) return;
            select(hexIndex(view, hex), null, false);
            if (!wide) setHeight('half');
          }}
          onAim={(hex) => plan?.aim(hex && hexIndex(view, hex))}
          onDraw={(hex) => {
            // The end of a drag adds a hex. A drag back to the start changes nothing.
            const index = hexIndex(view, hex);
            if (index === endIndex) plan?.aim(null);
            else addWaypoint(hex);
          }}
          onShortcut={onShortcut}
          onSource={setSource}
          onHandle={setMap}
          cursorText={(hex) => {
            const index = hexIndex(view, hex);
            const names = unitsAt(index).map((id) => {
              const unit = view.side.units.find((item) => item.id === id);
              const contact = view.side.enemyContacts.find((item) => item.unit === id);
              return unit?.name ?? (contact ? contactName(contact) : '');
            });
            const day = stage?.reach?.get(index);
            return [
              places.name(index),
              ...names,
              ...(stage ? [day ? `day ${day}` : 'not in reach'] : []),
            ].join(', ');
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
        <SeatControl
          model={model}
          wide={wide}
          onSeat={(seat) => {
            if (seat === activeSeat) return;
            if (model.hotSeat) setHandover(seat);
            else void game.setActiveSeat(seat);
          }}
        />
        {wide ? (
          <MailChips model={model} onOpen={openMail} />
        ) : (
          !model.hotSeat && (
            <span class="top-bar__count" data-testid="post-count">
              {over ? 'Over' : `${missing} to post`}
            </span>
          )
        )}
        <Button
          tone="quiet"
          icon="flag"
          label="Show which side controls each hex"
          aria-pressed={showControl}
          onClick={() => {
            setShowControl(!showControl);
          }}
        />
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
        {model.unseenResult && !player && !plan && ownSeats.length > 0 && (
          <div class="message message--good" data-testid="window-result">
            <Icon name="check" />
            <span>
              Window {status.window} is complete. The date is {dateText(view.date)}.
            </span>
            <Button
              icon="play"
              onClick={() => {
                startReplay(status.window - 1);
              }}
            >
              Watch the replay
            </Button>
            <Button
              tone="quiet"
              icon="close"
              label="Close this message"
              onClick={() => {
                game.markSeen();
              }}
            />
          </div>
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
              {orderBar}
              {tabs(DESKTOP_TABS)}
              {body}
            </aside>
          )}
          <section
            class="bottom panel"
            aria-label={player ? 'Replay' : 'Orders'}
            tabIndex={-1}
            ref={orderList}
          >
            {player ? (
              <>
                {replayBar}
                {replayLog}
              </>
            ) : (
              orders
            )}
          </section>
        </>
      ) : (
        <div class="sheet-area">
          <Sheet height={height} onHeight={setHeight} head={phoneHead}>
            {player ? <div class="panel-body">{replayLog}</div> : body}
          </Sheet>
        </div>
      )}

      {busy && (
        <p class="working" role="status">
          The engine works.
        </p>
      )}
      {dialog === 'seal' && book.seat !== null && (
        <SealDialog
          model={model}
          book={book}
          places={places}
          proxy={writing !== null}
          onSeal={seal}
          onUnit={(unit) => {
            setDialog(null);
            selectUnit(unit);
          }}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === 'command' && (
        <CommandDialog
          model={model}
          book={book}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === 'end' && over && (
        <EndDialog
          game={game}
          model={model}
          places={places}
          onReplay={
            canReplay
              ? () => {
                  startReplay(status.window - 1);
                }
              : null
          }
          onClose={() => {
            setDialog(null);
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
      {handover !== null && (
        <Handover
          model={model}
          seat={handover}
          onReady={() => {
            setSelection(NOTHING);
            setReplayWindow(null);
            void game.setActiveSeat(handover).then(() => {
              setHandover(null);
            });
          }}
        />
      )}
    </div>
  );
}

/** Deletes a line of the list. A standing move gets a cancel order. The other lines go away. */
function deleteLine(draft: Parameters<typeof dropOrder>[0], line: OrderLine) {
  const isStandingMove = line.state === 'standing' && line.order.type === 1;
  return isStandingMove
    ? putOrders(draft, [{ ...line.order, path: [] }])
    : dropOrder(draft, line.key);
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
        Seat {props.seat + 1} is next: {SIDE_NAMES[plan.side]}, {commandsText(plan)}. The map stays
        hidden until this player is ready.
      </p>
      <Button tone="primary" onClick={props.onReady}>
        I play seat {props.seat + 1}
      </Button>
    </Dialog>
  );
}
