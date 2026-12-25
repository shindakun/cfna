import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../parts';

export const HEIGHTS = ['peek', 'half', 'full'] as const;
export type Height = (typeof HEIGHTS)[number];

const NAMES: Record<Height, string> = { peek: 'low', half: 'half', full: 'full' };
/** A pointer that moves less than this is a tap. CSS pixels. */
const TAP_SLOP = 6;
/** A drag this fast goes to the next height. CSS pixels in each millisecond. */
const FLING = 0.5;

/** The height that a drag ends at. `speed` is positive when the sheet grows. */
export function snap(
  height: number,
  speed: number,
  stops: Readonly<Record<Height, number>>,
): Height {
  const nearest = HEIGHTS.reduce((best, item) =>
    Math.abs(stops[item] - height) < Math.abs(stops[best] - height) ? item : best,
  );
  if (Math.abs(speed) < FLING) return nearest;
  const next = speed > 0 ? HEIGHTS.find((item) => stops[item] > height) : undefined;
  if (speed > 0) return next ?? 'full';
  return [...HEIGHTS].reverse().find((item) => stops[item] < height) ?? 'peek';
}

/**
 * The bottom sheet of the phone layout. A drag, a tap or the arrow keys change its height. At full
 * height the caller makes the map inactive, so the keyboard focus stays in the sheet.
 */
export function Sheet(props: {
  height: Height;
  onHeight: (height: Height) => void;
  /** Always visible: the tabs and the next step. */
  head: ComponentChildren;
  children: ComponentChildren;
}) {
  const { height, onHeight } = props;
  const sheet = useRef<HTMLElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const drag = useRef<{
    y: number;
    start: number;
    at: number;
    speed: number;
    moved: boolean;
  } | null>(null);
  const [live, setLive] = useState<number | null>(null);

  const stops = (): Record<Height, number> => {
    const area = sheet.current!.parentElement!.clientHeight;
    const head = sheet.current!.querySelector<HTMLElement>('.sheet__head')!;
    const safe = parseFloat(getComputedStyle(sheet.current!).paddingBottom);
    return { peek: head.offsetHeight + safe, half: area * 0.5, full: area };
  };
  const move = (step: 1 | -1): void => {
    const next = HEIGHTS[HEIGHTS.indexOf(height) + step];
    if (next) onHeight(next);
  };

  useEffect(() => {
    if (height !== 'full') return;
    const opener = document.activeElement;
    if (!sheet.current!.contains(opener)) handle.current!.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected && !sheet.current?.contains(opener)) {
        opener.focus();
      }
    };
  }, [height]);

  return (
    <section
      ref={sheet}
      class={`sheet sheet--${height}${live === null ? '' : ' sheet--drag'}`}
      style={live === null ? undefined : { height: `${live}px` }}
      aria-label="Game panels"
      data-height={height}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || height === 'peek') return;
        onHeight('peek');
        handle.current!.focus();
      }}
    >
      <div class="sheet__head">
        <button
          ref={handle}
          type="button"
          class="sheet__handle"
          aria-label={`Panel height: ${NAMES[height]}. Change the height.`}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp') move(1);
            else if (event.key === 'ArrowDown') move(-1);
            else return;
            event.preventDefault();
          }}
          onClick={(event) => {
            // A drag also ends with a click. A click from the keyboard has the detail 0.
            if (event.detail !== 0 && drag.current?.moved) return;
            onHeight(height === 'full' ? 'peek' : HEIGHTS[HEIGHTS.indexOf(height) + 1]!);
          }}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              y: event.clientY,
              start: sheet.current!.offsetHeight,
              at: event.timeStamp,
              speed: 0,
              moved: false,
            };
          }}
          onPointerMove={(event) => {
            const state = drag.current;
            if (!state || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const change = state.y - event.clientY;
            if (!state.moved && Math.abs(change) < TAP_SLOP) return;
            state.moved = true;
            const { peek, full } = stops();
            const before = sheet.current!.offsetHeight;
            const next = Math.min(Math.max(state.start + change, peek), full);
            state.speed = (next - before) / Math.max(1, event.timeStamp - state.at);
            state.at = event.timeStamp;
            setLive(next);
          }}
          onPointerUp={() => {
            const state = drag.current;
            if (state?.moved) onHeight(snap(sheet.current!.offsetHeight, state.speed, stops()));
            setLive(null);
          }}
          onPointerCancel={() => {
            setLive(null);
          }}
        >
          <Icon name="back" />
        </button>
        {props.head}
      </div>
      <div class="sheet__body" inert={height === 'peek'}>
        {props.children}
      </div>
    </section>
  );
}
