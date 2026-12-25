import { useEffect, useRef, useState } from 'preact/hooks';
import { hexIndex, indexToOffset } from '../../engine/hex';
import type {
  HexRef,
  MapSource,
  MapView,
  PathOverlay,
  PickResult,
  UnitSprite,
  ViewState,
} from '../../render/api';
import { hexAtPoint } from '../hexPoint';
import { errorText, useServices } from '../hooks';
import type { GameModel } from '../model';
import { Button } from '../parts';
import type { GameHandle } from '../services';

/** What the player selected on the map or in a list. */
export interface Selection {
  readonly hex: HexRef | null;
  /** Units in the hex, top of the stack first. */
  readonly inHex: readonly number[];
  /** The units that take the next order. The first one shows in the panel. */
  readonly units: readonly number[];
  /** The map moves to the hex when the selection comes from a list. */
  readonly focus: boolean;
}

export const NOTHING: Selection = { hex: null, inHex: [], units: [], focus: false };

export const SHORTCUTS = {
  u: 'unit',
  o: 'orders',
  f: 'formation',
  m: 'mail',
  g: 'move',
  p: 'posture',
  n: 'idle',
  a: 'all',
  Backspace: 'undo',
  Escape: 'cancel',
} as const;
export type Shortcut = (typeof SHORTCUTS)[keyof typeof SHORTCUTS];

/** The first look shows a hex at this width or more, so that the counters are easy to read. */
export const FIRST_HEX_PX = 46;
/** Height of a row in units of the hex width. */
const ROW_HEIGHT = Math.sqrt(3) / 2;
/** Day numbers need this hex width. */
const LABEL_HEX_PX = 24;
/** A finger this near to the end of the path takes the path, not the map. CSS pixels. */
const GRAB_PX = 30;

/** How much of the map each panel covers, in CSS pixels. */
function covered(canvas: HTMLCanvasElement) {
  const game = canvas.closest('.game')!;
  const size = (name: string, side: 'offsetWidth' | 'offsetHeight'): number =>
    game.querySelector<HTMLElement>(name)?.[side] ?? 0;
  const sheet = game.querySelector<HTMLElement>('.sheet');
  // The sheet moves for a short time. The height that it goes to counts.
  const low = sheet?.dataset['height'] === 'peek';
  const sheetHeight = low
    ? size('.sheet__head', 'offsetHeight')
    : size('.sheet-area', 'offsetHeight') / 2;
  return {
    left: size('.left', 'offsetWidth'),
    right: size('.right', 'offsetWidth'),
    top: size('.top-bar', 'offsetHeight'),
    bottom: sheet ? sheetHeight : size('.bottom', 'offsetHeight'),
  };
}

interface Flight {
  readonly hex: HexRef;
  readonly target: ViewState;
  readonly canvas: HTMLCanvasElement;
}

/**
 * The animated moves of the map that did not arrive yet. The map view needs frames for them, and a
 * slow device gives few frames, so no clock can tell the end. `data-flight` on the canvas shows it.
 */
const flights = new WeakMap<MapView, Flight>();

export function forgetFlight(view: MapView): void {
  flights.get(view)?.canvas.removeAttribute('data-flight');
  flights.delete(view);
}

function isAt(now: ViewState, target: ViewState): boolean {
  const near = 0.01;
  return (
    Math.abs(now.centerCol - target.centerCol) < near &&
    Math.abs(now.centerRow - target.centerRow) < near &&
    Math.abs(now.pixelsPerHex - target.pixelsPerHex) < near
  );
}

/**
 * Ends the flight to a hex that is not on the screen yet. The map view starts a key press in the
 * middle of the screen when the cursor is off the screen, and a fast player then gets a wrong hex.
 */
function endFlight(view: MapView): void {
  const flight = flights.get(view);
  forgetFlight(view);
  if (!flight || view.hexToScreen(flight.hex)) return;
  view.setView(flight.target, false);
}

/** Puts a hex in the middle of the part of the map that no panel covers. */
export function showHex(
  view: MapView,
  canvas: HTMLCanvasElement,
  hex: HexRef,
  first: boolean,
): void {
  const now = view.getView();
  const pixelsPerHex = first ? Math.max(now.pixelsPerHex, FIRST_HEX_PX) : now.pixelsPerHex;
  const cover = covered(canvas);
  const wanted: ViewState = {
    centerCol: hex.col + (cover.right - cover.left) / 2 / pixelsPerHex,
    centerRow: hex.row + (cover.bottom - cover.top) / 2 / (pixelsPerHex * ROW_HEIGHT),
    pixelsPerHex,
  };
  // The map view reads the setting of the device. This is the setting of the app.
  const animate = !first && document.documentElement.dataset['motion'] !== 'reduced';
  forgetFlight(view);
  view.setView(wanted, false);
  if (!animate) return;
  // The map view keeps the map on the screen, so the end can differ from the wanted view.
  const target = view.getView();
  if (isAt(now, target)) return;
  view.setView(now, false);
  flights.set(view, { hex, target, canvas });
  canvas.dataset['flight'] = 'yes';
  view.setView(target, true);
}

/** Shows a hex only when a panel covers it, or when it is off the screen. */
export function revealHex(view: MapView, canvas: HTMLCanvasElement, hex: HexRef): void {
  const point = view.hexToScreen(hex);
  const cover = covered(canvas);
  const margin = 24;
  const isClear =
    point !== null &&
    point.x > cover.left + margin &&
    point.x < canvas.clientWidth - cover.right - margin &&
    point.y > cover.top + margin &&
    point.y < canvas.clientHeight - cover.bottom - margin;
  if (!isClear) showHex(view, canvas, hex, false);
}

export interface MapHandle {
  readonly view: MapView;
  readonly canvas: HTMLCanvasElement;
}

/** The map canvas. The app layer loads the map view and the map file. */
export function MapPane(props: {
  game: GameHandle;
  model: GameModel;
  /** Null while the replay moves the counters itself. */
  sprites: readonly UnitSprite[] | null;
  selection: Selection;
  paths: readonly PathOverlay[];
  /** Hexes in reach, with the day of arrival. */
  reach: ReadonlyMap<number, number> | null;
  control: Uint8Array | null;
  /** The player draws a move. A finger can drag the path from this hex. */
  pathEnd: HexRef | null;
  onPick: (pick: PickResult) => void;
  onContext: (pick: PickResult) => void;
  /** The hex under the pointer or the cursor while the player draws a move. */
  onAim: (hex: HexRef | null) => void;
  /** A finger drew the path to this hex. */
  onDraw: (hex: HexRef) => void;
  onShortcut: (key: Shortcut) => void;
  onSource: (source: MapSource) => void;
  onHandle: (handle: MapHandle | null) => void;
  /** Says the hex under the keyboard cursor. */
  cursorText: (hex: HexRef) => string;
}) {
  const { game, model, selection, sprites, paths, reach, control } = props;
  const { map } = useServices();
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLCanvasElement>(null);
  const [handle, setHandle] = useState<MapHandle | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [spoken, setSpoken] = useState('');
  const occupied = useRef<ReadonlySet<number>>(new Set());
  const latest = useRef(props);
  latest.current = props;
  const grid = model.view!;

  useEffect(() => {
    let mounted: MapView | null = null;
    let closed = false;
    setState('loading');
    const start = async (): Promise<void> => {
      const source = await game.mapSource();
      const element = canvas.current!;
      const next = await map.mount(element, {
        onPick: (pick) => {
          latest.current.onPick(pick);
        },
        onContext: (pick) => {
          latest.current.onContext(pick);
        },
        onHover: (pick) => {
          latest.current.onAim(pick?.hex ?? null);
        },
        onCursor: (hex) => {
          setSpoken(latest.current.cursorText(hex));
          latest.current.onAim(hex);
        },
        onReady: () => {
          if (!closed) setState('ready');
        },
        onViewChange: (now) => {
          const flight = mounted && flights.get(mounted);
          if (mounted && flight && isAt(now, flight.target)) forgetFlight(mounted);
          drawLabels.current();
        },
      });
      if (closed) {
        next.dispose();
        return;
      }
      mounted = next;
      next.setMap(source);
      latest.current.onSource(source);
      const made = { view: next, canvas: element };
      setHandle(made);
      latest.current.onHandle(made);
    };
    start().catch((caught: unknown) => {
      if (closed) return;
      setError(errorText(caught));
      setState('failed');
    });
    return () => {
      closed = true;
      mounted?.dispose();
      setHandle(null);
      latest.current.onHandle(null);
    };
  }, [game, map, attempt]);

  const view = handle?.view ?? null;
  useEffect(() => {
    if (sprites) {
      view?.setUnits(sprites);
      occupied.current = new Set(sprites.map((sprite) => hexIndex(grid, sprite.hex)));
    }
  }, [view, sprites]);
  useEffect(() => {
    view?.setPaths(paths);
  }, [view, paths]);
  useEffect(() => {
    view?.setOverlay(control ? 'control' : 'none', control ?? undefined);
  }, [view, control]);
  useEffect(() => {
    view?.setSelection(selection.units, selection.hex);
    if (view && selection.focus && selection.hex) {
      showHex(view, canvas.current!, selection.hex, false);
    }
  }, [view, selection]);

  // The first look goes to the headquarters of the seat.
  useEffect(() => {
    const own = game.sprites().filter((sprite) => sprite.relation === 'own-seat');
    const first = own.find((sprite) => sprite.kind === 'headquarters') ?? own[0];
    if (view && first) showHex(view, canvas.current!, first.hex, true);
  }, [view, game, model.activeSeat]);

  // The light area shows where the units can go. The numbers show the day of arrival.
  const drawLabels = useRef<() => void>(() => undefined);
  useEffect(() => {
    view?.setHighlight(reach ? [...reach.keys()].map((index) => indexToOffset(grid, index)) : []);
    drawLabels.current = () => {
      if (view && labels.current) drawDays(labels.current, view, grid, reach, occupied.current);
    };
    drawLabels.current();
  }, [view, reach, grid.cols, grid.rows]);

  const drag = useDrawnPath(props, handle);

  return (
    <div
      class="map-frame"
      onWheelCapture={() => {
        if (view) forgetFlight(view);
      }}
      onPointerDownCapture={(event) => {
        // The finger takes the map out of its flight.
        if (view) forgetFlight(view);
        drag.down(event);
      }}
      onPointerMoveCapture={drag.move}
      onPointerUpCapture={drag.up}
      onPointerCancelCapture={drag.cancel}
      onTouchStartCapture={drag.hold}
      onKeyDownCapture={(event) => {
        if (!view) return;
        if (event.key.startsWith('Arrow') || event.key === 'Enter') endFlight(view);
        else if (event.key === '+' || event.key === '-') forgetFlight(view);
      }}
    >
      <canvas
        // A canvas that lost its drawing context cannot get a new one.
        key={attempt}
        ref={canvas}
        class="map"
        tabIndex={0}
        role="application"
        aria-label="Map. The arrow keys move the cursor. Enter selects the hex. Plus and minus zoom."
        aria-describedby="map-cursor"
        data-ready={state === 'ready' ? 'yes' : 'no'}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
          const shortcut = (SHORTCUTS as Partial<Record<string, Shortcut>>)[key];
          if (!shortcut) return;
          event.preventDefault();
          props.onShortcut(shortcut);
        }}
      />
      <canvas ref={labels} class="map-labels" aria-hidden="true" />
      <p id="map-cursor" class="sr-only" role="status">
        {spoken}
      </p>
      {state === 'loading' && (
        <p class="map-wait" role="status">
          <span class="spinner" aria-hidden="true" />
          The map loads.
        </p>
      )}
      {state === 'failed' && (
        <div class="map-error message message--bad" role="alert">
          <div class="stack">
            <strong>The map did not start.</strong>
            <span>{error} The panels still work, and the game is safe on this device.</span>
            <div class="actions">
              <Button
                onClick={() => {
                  setAttempt(attempt + 1);
                }}
              >
                Try again
              </Button>
              <a class="button button--plain" href="#/">
                Go to your games
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Writes the day of arrival on each hex in reach. The canvas has the size of the map. */
function drawDays(
  canvas: HTMLCanvasElement,
  view: MapView,
  grid: { readonly cols: number; readonly rows: number },
  reach: ReadonlyMap<number, number> | null,
  /** A counter fills its hex, so these hexes get no number. */
  occupied: ReadonlySet<number>,
): void {
  const { clientWidth: width, clientHeight: height } = canvas;
  const context = canvas.getContext('2d');
  if (!context) return;
  const ratio = devicePixelRatio;
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const { pixelsPerHex } = view.getView();
  if (reach === null || pixelsPerHex < LABEL_HEX_PX) return;
  const size = Math.min(16, Math.max(11, pixelsPerHex * 0.3));
  context.font = `700 ${size}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineWidth = 3;
  context.lineJoin = 'round';
  // The map has light colours in both themes.
  context.strokeStyle = 'rgb(255 255 255 / 0.85)';
  context.fillStyle = '#17212a';
  for (const [index, day] of reach) {
    const point = view.hexToScreen(indexToOffset(grid, index));
    if (point === null || occupied.has(index)) continue;
    // The number stands below the counter of the hex.
    const y = point.y + pixelsPerHex * 0.36;
    context.strokeText(String(day), point.x, y);
    context.fillText(String(day), point.x, y);
  }
}

/** A finger, or a mouse, takes the end of the path and draws it over the map. */
function useDrawnPath(
  props: {
    pathEnd: HexRef | null;
    model: GameModel;
    onAim: (hex: HexRef | null) => void;
    onDraw: (hex: HexRef) => void;
  },
  handle: MapHandle | null,
) {
  const pointer = useRef<number | null>(null);
  const last = useRef<HexRef | null>(null);
  const at = (event: PointerEvent): HexRef | null => {
    const box = handle!.canvas.getBoundingClientRect();
    const grid = props.model.view!;
    return hexAtPoint(handle!.view, grid, event.clientX - box.left, event.clientY - box.top);
  };
  return {
    down: (event: PointerEvent & { currentTarget: HTMLElement }) => {
      if (!handle || !props.pathEnd || event.button !== 0 || event.target !== handle.canvas) return;
      if (pointer.current !== null) {
        // A second finger is a pinch. The map view gets it, and the path stays as it was.
        pointer.current = null;
        props.onAim(null);
        return;
      }
      const end = handle.view.hexToScreen(props.pathEnd);
      const box = handle.canvas.getBoundingClientRect();
      if (!end) return;
      const away = Math.hypot(event.clientX - box.left - end.x, event.clientY - box.top - end.y);
      if (away > Math.max(GRAB_PX, handle.view.getView().pixelsPerHex / 2)) return;
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      pointer.current = event.pointerId;
      last.current = null;
    },
    move: (event: PointerEvent) => {
      if (pointer.current !== event.pointerId) return;
      event.stopPropagation();
      const hex = at(event);
      if (!hex || (hex.col === last.current?.col && hex.row === last.current.row)) return;
      last.current = hex;
      props.onAim(hex);
    },
    up: (event: PointerEvent) => {
      if (pointer.current !== event.pointerId) return;
      event.stopPropagation();
      pointer.current = null;
      const hex = at(event);
      if (hex) props.onDraw(hex);
    },
    /** Without this, a fast drag starts a fling, and the browser drops the next tap. */
    hold: (event: TouchEvent) => {
      if (pointer.current !== null) event.preventDefault();
    },
    cancel: (event: PointerEvent) => {
      if (pointer.current !== event.pointerId) return;
      pointer.current = null;
      props.onAim(null);
    },
  };
}
