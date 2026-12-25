import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { indexToOffset } from '../../engine/hex';
import { errorText } from '../hooks';
import type { Places } from '../places';
import { Replay, sceneSide } from '../replay';
import type { Frame } from '../replay';
import type { GameHandle } from '../services';
import type { MapHandle } from './MapPane';
import { FIRST_HEX_PX, forgetFlight, revealHex, showHex } from './MapPane';

/** Milliseconds for one frame at each speed. A frame is one beat of the march. */
export const SPEEDS = [
  { id: 1, label: 'Slow', ms: 900 },
  { id: 2, label: 'Normal', ms: 420 },
  { id: 3, label: 'Fast', ms: 150 },
] as const;

/** A frame with a stop or a contact stays longer, so the player can read its line. */
const READ_FACTOR = 3;
/** The part of a frame in which the counters move. */
const GLIDE = 0.8;

export interface ReplayPlayer {
  readonly window: number;
  readonly replay: Replay | null;
  readonly error: string | null;
  /** Index of the frame that shows. -1 is the start. */
  readonly at: number;
  readonly playing: boolean;
  readonly speed: number;
  /** Control of each hex at this moment. */
  readonly control: Uint8Array | null;
  /** The same for the hexes that changed in the window. The other hexes have 0. */
  readonly changes: Uint8Array | null;
  readonly play: () => void;
  readonly pause: () => void;
  readonly stepDay: (step: 1 | -1) => void;
  readonly goTo: (frame: number) => void;
  readonly setSpeed: (speed: number) => void;
}

/** The first contact or stop. A change of control is too frequent to slow the replay. */
function eventMark(frame: Frame): Frame['marks'][number] | undefined {
  return frame.marks.find((mark) => mark.kind !== 'control');
}

function isReduced(): boolean {
  return (
    document.documentElement.dataset['motion'] === 'reduced' ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Loads the replay of a window, plays it and moves the counters. Null as the window stops it.
 * `seat` is the active seat. The replay shows what its side saw.
 */
export function useReplay(
  game: GameHandle,
  window: number | null,
  places: Places,
  map: MapHandle | null,
  seat: number | null,
): ReplayPlayer | null {
  const [replay, setReplay] = useState<Replay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const names = useRef(places);
  names.current = places;

  useEffect(() => {
    setReplay(null);
    setError(null);
    setAt(-1);
    setPlaying(false);
    if (window === null) return;
    let current = true;
    game.replay(window).then(
      (data) => {
        if (!current) return;
        setReplay(new Replay(data, (hex) => names.current.name(hex)));
        setPlaying(true);
      },
      (caught: unknown) => {
        if (current) setError(errorText(caught));
      },
    );
    return () => {
      current = false;
    };
  }, [game, window, seat]);

  const frame = replay?.frames[at];
  const base = SPEEDS.find((item) => item.id === speed)!.ms;
  // The cleanup of useEffect waits for a frame. On a slow machine the old timer could fire before it
  // and take the replay back from the frame that the player selected.
  useLayoutEffect(() => {
    if (!playing || !replay) return;
    if (at >= replay.frames.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(
      () => {
        setAt((now) => (now === at ? at + 1 : now));
      },
      frame && eventMark(frame) ? base * READ_FACTOR : base,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [playing, replay, at, base]);

  // One step forward glides the counters and shows the marks. Each other change sets the map.
  const shown = useRef<{ replay: Replay | null; at: number }>({ replay: null, at: -1 });
  useEffect(() => {
    if (!map || !replay) return;
    const { view, canvas } = map;
    const hex = (index: number) => indexToOffset(replay.data.before, index);
    const show = (): void => {
      view.setUnits(game.sprites(sceneSide(replay, replay.scene(at))));
    };
    const isStep = shown.current.replay === replay && shown.current.at === at - 1;
    const isFirst = shown.current.replay !== replay;
    shown.current = { replay, at };
    if (isFirst) {
      show();
      const area = replay.frames.flatMap((item) => item.moves.map((move) => hex(move.to)));
      if (area.length === 0) return;
      forgetFlight(view);
      view.fitHexes?.(area, false);
      const fit = view.getView();
      view.setView({ ...fit, pixelsPerHex: Math.min(fit.pixelsPerHex, FIRST_HEX_PX) });
      // The panels cover a part of the map. The middle goes to the free part.
      const middle = { col: Math.round(fit.centerCol), row: Math.round(fit.centerRow) };
      showHex(view, canvas, middle, false);
      return;
    }
    if (!isStep || !frame) {
      show();
      return;
    }
    let current = true;
    for (const { hex: index, kind } of frame.marks) view.flash?.(hex(index), kind);
    const mark = eventMark(frame);
    if (playing && mark) revealHex(view, canvas, hex(mark.hex));
    const moves = frame.moves.map(({ unit, to }) => ({ id: unit, to: hex(to) }));
    if (view.moveUnits && moves.length > 0 && !isReduced()) {
      void view.moveUnits(moves, base * GLIDE).then(() => {
        if (current) show();
      });
    } else show();
    return () => {
      current = false;
    };
  }, [map, replay, at]);

  // The tint changes only in some frames. The map view gets no new tint for the other frames.
  const tint = replay?.frames.findLastIndex((item, i) => i <= at && item.control.length > 0) ?? -1;
  const { control, changes } = useMemo(() => {
    if (!replay) return { control: null, changes: null };
    const now = replay.scene(tint).control;
    const before = replay.data.before.side.control;
    return { control: now, changes: now.map((side, hex) => (side === before[hex] ? 0 : side)) };
  }, [replay, tint]);

  return useMemo(() => {
    if (window === null) return null;
    const last = (replay?.frames.length ?? 0) - 1;
    const goTo = (next: number): void => {
      setPlaying(false);
      setAt(Math.max(-1, Math.min(next, last)));
    };
    return {
      window,
      replay,
      error,
      at,
      playing,
      speed,
      control,
      changes,
      play: () => {
        if (at >= last) setAt(-1);
        setPlaying(true);
      },
      pause: () => {
        setPlaying(false);
      },
      stepDay: (step) => {
        if (replay) goTo(replay.stepDay(at, step));
      },
      goTo,
      setSpeed,
    };
  }, [window, replay, error, at, playing, speed, control, changes]);
}
