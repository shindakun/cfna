/** Connects the canvas to the gestures and to the keyboard. */
import type { Point } from './geometry';
import { type GestureHandlers, GestureTracker, type PointerInput } from './gestures';

/** Used when a wheel event reports lines or pages. */
const LINE_HEIGHT_PX = 16;
const PAGE_HEIGHT_PX = 400;
const WHEEL_RATE = 0.0016;
/** A trackpad pinch arrives as a wheel event with the control key and small deltas. */
const PINCH_WHEEL_RATE = 0.01;

export interface InputHandlers extends Omit<GestureHandlers, 'schedule'> {
  onPress(): void;
  onWheelZoom(at: Point, factor: number): void;
  onContextMenu(at: Point): void;
  onHover(at: Point | null): void;
  /** Direction of a pan key. x grows to the right, y grows down. */
  onKeyPan(x: number, y: number): void;
  onKeyZoom(direction: 1 | -1): void;
}

const PAN_KEYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const ZOOM_KEYS: Readonly<Record<string, 1 | -1>> = { '+': 1, '=': 1, '-': -1, _: -1 };

/** Starts to listen. Returns a function that stops all listeners. */
export function attachInput(canvas: HTMLCanvasElement, handlers: InputHandlers): () => void {
  const stop = new AbortController();
  const options = { signal: stop.signal };
  let lastPointerWasTouch = false;

  const gestures = new GestureTracker({
    onDragStart: () => handlers.onDragStart(),
    onMove: (from, to, factor) => handlers.onMove(from, to, factor),
    onFling: (speed) => handlers.onFling(speed),
    onTap: (at) => handlers.onTap(at),
    onDoubleTap: (at) => handlers.onDoubleTap(at),
    onLongPress: (at) => handlers.onLongPress(at),
    schedule: (run, delay) => {
      const timer = setTimeout(run, delay);
      return () => clearTimeout(timer);
    },
  });

  const local = (event: MouseEvent): Point => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const read = (event: PointerEvent): PointerInput => ({
    ...local(event),
    id: event.pointerId,
    time: event.timeStamp,
    touch: event.pointerType !== 'mouse',
  });

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      lastPointerWasTouch = event.pointerType !== 'mouse';
      handlers.onPress();
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      gestures.down(read(event));
    },
    options,
  );
  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (gestures.active) gestures.move(read(event));
      else if (event.pointerType === 'mouse') handlers.onHover(local(event));
    },
    options,
  );
  canvas.addEventListener('pointerup', (event) => gestures.up(read(event)), options);
  canvas.addEventListener('pointercancel', (event) => gestures.cancel(event.pointerId), options);
  canvas.addEventListener(
    'pointerleave',
    (event) => {
      if (event.pointerType === 'mouse') handlers.onHover(null);
    },
    options,
  );
  canvas.addEventListener(
    'contextmenu',
    (event) => {
      event.preventDefault();
      // The long press timer handles touch.
      if (lastPointerWasTouch) return;
      gestures.cancel();
      handlers.onContextMenu(local(event));
    },
    options,
  );
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? LINE_HEIGHT_PX
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? PAGE_HEIGHT_PX
            : 1;
      const rate = event.ctrlKey ? PINCH_WHEEL_RATE : WHEEL_RATE;
      const change = Math.max(-0.7, Math.min(0.7, -event.deltaY * unit * rate));
      handlers.onWheelZoom(local(event), Math.exp(change));
    },
    { ...options, passive: false },
  );
  canvas.addEventListener(
    'keydown',
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const pan = PAN_KEYS[event.key];
      const zoom = ZOOM_KEYS[event.key];
      if (pan) handlers.onKeyPan(pan[0], pan[1]);
      else if (zoom) handlers.onKeyZoom(zoom);
      else return;
      event.preventDefault();
    },
    options,
  );

  return () => {
    gestures.cancel();
    stop.abort();
  };
}
