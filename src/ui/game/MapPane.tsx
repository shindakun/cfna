import { useEffect, useRef, useState } from 'preact/hooks';
import type { HexRef, MapSource, MapView } from '../../render/api';
import { errorText, useServices } from '../hooks';
import type { GameModel } from '../model';
import type { GameHandle } from '../services';

/** What the player selected on the map or in a list. */
export interface Selection {
  readonly hex: HexRef | null;
  /** Units in the hex, top of the stack first. */
  readonly units: readonly number[];
  readonly unit: number | null;
  /** The map moves to the hex when the selection comes from a list or from the keyboard. */
  readonly focus: boolean;
}

export const NOTHING: Selection = { hex: null, units: [], unit: null, focus: false };

/** The first look shows a hex at this width or more, so that the counters are easy to read. */
const FIRST_HEX_PX = 46;
/** Height of a row in units of the hex width. */
const ROW_HEIGHT = Math.sqrt(3) / 2;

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

/** Puts a hex in the middle of the part of the map that no panel covers. */
function showHex(view: MapView, canvas: HTMLCanvasElement, hex: HexRef, first: boolean): void {
  const now = view.getView();
  const pixelsPerHex = first ? Math.max(now.pixelsPerHex, FIRST_HEX_PX) : now.pixelsPerHex;
  const cover = covered(canvas);
  view.setView(
    {
      centerCol: hex.col + (cover.right - cover.left) / 2 / pixelsPerHex,
      centerRow: hex.row + (cover.bottom - cover.top) / 2 / (pixelsPerHex * ROW_HEIGHT),
      pixelsPerHex,
    },
    // The map view reads the setting of the device. This is the setting of the app.
    !first && document.documentElement.dataset['motion'] !== 'reduced',
  );
}

/** The map canvas. The app layer loads the map view and the map file. */
export function MapPane(props: {
  game: GameHandle;
  model: GameModel;
  selection: Selection;
  onSelect: (hex: HexRef, units: readonly number[], focus: boolean) => void;
  onNextUnit: () => void;
  onShortcut: (key: 'unit' | 'formation' | 'mail') => void;
  onSource: (source: MapSource) => void;
}) {
  const { game, model, selection } = props;
  const { map } = useServices();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<MapView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    let mounted: MapView | null = null;
    let closed = false;
    const start = async (): Promise<void> => {
      const source = await game.mapSource();
      const next = await map.mount(canvas.current!, {
        onPick: ({ hex, units }) => {
          latest.current.onSelect(hex, units, false);
        },
      });
      if (closed) {
        next.dispose();
        return;
      }
      mounted = next;
      next.setMap(source);
      latest.current.onSource(source);
      setView(next);
    };
    start().catch((caught: unknown) => {
      setError(errorText(caught));
    });
    return () => {
      closed = true;
      mounted?.dispose();
    };
  }, [game, map]);

  // The counters follow the position and the seat that the player looks through.
  useEffect(() => {
    view?.setUnits(game.sprites());
  }, [view, game, model.position, model.activeSeat]);

  useEffect(() => {
    if (!view) return;
    view.setSelection(selection.unit === null ? [] : [selection.unit], selection.hex);
    if (selection.focus && selection.hex) showHex(view, canvas.current!, selection.hex, false);
  }, [view, selection]);

  // The first look goes to the headquarters of the player.
  useEffect(() => {
    const own = game.sprites().filter((sprite) => sprite.relation === 'own-seat');
    const first = own.find((sprite) => sprite.kind === 'headquarters') ?? own[0];
    if (view && first) showHex(view, canvas.current!, first.hex, true);
  }, [view, game, model.activeSeat]);

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!view || event.ctrlKey || event.metaKey || event.altKey) return;
    const step = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[event.key];
    const shortcut = ({ u: 'unit', f: 'formation', m: 'mail' } as const)[event.key.toLowerCase()];
    if (step) {
      const { centerCol, centerRow } = view.getView();
      const from = selection.hex ?? { col: Math.round(centerCol), row: Math.round(centerRow) };
      const limit = model.view!;
      const hex = {
        col: Math.min(Math.max(from.col + step[0]!, 0), limit.cols - 1),
        row: Math.min(Math.max(from.row + step[1]!, 0), limit.rows - 1),
      };
      const units = game
        .sprites()
        .filter((sprite) => sprite.hex.col === hex.col && sprite.hex.row === hex.row)
        .map((sprite) => sprite.id);
      props.onSelect(hex, units, true);
    } else if (event.key === 'Enter') props.onNextUnit();
    else if (shortcut) props.onShortcut(shortcut);
    else return;
    // The map view also has arrow keys. It pans with them. Here they move the selected hex.
    event.stopImmediatePropagation();
    event.preventDefault();
  };

  return (
    <>
      <canvas
        ref={canvas}
        class="map"
        tabIndex={0}
        role="application"
        aria-label="Map. The arrow keys move the selected hex. Plus and minus zoom."
        data-ready={view ? 'yes' : 'no'}
        onKeyDown={onKeyDown}
      />
      {error && (
        <p class="map-error message message--bad" role="alert">
          The map did not start. {error} The panels still work.
        </p>
      )}
    </>
  );
}
