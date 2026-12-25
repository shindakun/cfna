/**
 * Turns pointer events into map gestures. This file has no DOM, so the unit tests can run each
 * gesture. `input.ts` connects it to the canvas.
 */
import type { Point } from './geometry';

export const DOUBLE_TAP_MS = 300;
export const LONG_PRESS_MS = 500;
const DOUBLE_TAP_PX = 30;
/** A pointer that moves further than this is a drag, not a tap. */
const SLOP_MOUSE_PX = 4;
const SLOP_TOUCH_PX = 10;
/** The fling speed comes from the moves in this time. */
const FLING_WINDOW_MS = 80;
const FLING_MIN_SPEED = 0.08;

export interface PointerInput {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  /** Milliseconds. */
  readonly time: number;
  readonly touch: boolean;
}

export interface GestureHandlers {
  onDragStart(): void;
  /** The map point under `from` moves to `to`. A pinch also gives a zoom factor. */
  onMove(from: Point, to: Point, factor: number): void;
  /** Speed in CSS pixels for each millisecond. */
  onFling(speed: Point): void;
  onTap(at: Point): void;
  onDoubleTap(at: Point): void;
  onLongPress(at: Point): void;
  /** Calls `run` after a time. Returns a function that stops it. */
  schedule(run: () => void, delay: number): () => void;
}

interface Contact extends PointerInput {
  readonly startX: number;
  readonly startY: number;
}

export class GestureTracker {
  private readonly contacts = new Map<number, Contact>();
  private samples: PointerInput[] = [];
  private dragging = false;
  /** True when this press can no longer become a tap. */
  private spent = false;
  private lastTap: PointerInput | null = null;
  private stopLongPress: (() => void) | null = null;

  constructor(private readonly handlers: GestureHandlers) {}

  get active(): boolean {
    return this.contacts.size > 0;
  }

  down(input: PointerInput): void {
    if (this.contacts.size === 0) {
      this.dragging = false;
      this.spent = false;
      this.samples = [input];
    } else {
      // A second finger makes a pinch. No tap can follow.
      this.spent = true;
      this.lastTap = null;
    }
    this.contacts.set(input.id, { ...input, startX: input.x, startY: input.y });
    this.clearLongPress();
    if (this.contacts.size === 1 && input.touch) {
      this.stopLongPress = this.handlers.schedule(() => this.longPress(input), LONG_PRESS_MS);
    }
  }

  move(input: PointerInput): void {
    const contact = this.contacts.get(input.id);
    if (!contact) return;
    if (!this.dragging) {
      const slop = input.touch ? SLOP_TOUCH_PX : SLOP_MOUSE_PX;
      const far = Math.hypot(input.x - contact.startX, input.y - contact.startY) > slop;
      if (this.contacts.size === 1 && !far) return;
      this.dragging = true;
      this.spent = true;
      this.clearLongPress();
      this.handlers.onDragStart();
    }
    const before = this.shape();
    this.contacts.set(input.id, { ...contact, ...input });
    const after = this.shape();
    const factor = before.spread > 0 && after.spread > 0 ? after.spread / before.spread : 1;
    this.handlers.onMove(before.centre, after.centre, factor);
    if (this.contacts.size === 1) {
      this.samples.push(input);
      this.samples = this.samples.filter((s) => input.time - s.time <= FLING_WINDOW_MS);
    } else {
      this.samples = [];
    }
  }

  up(input: PointerInput): void {
    if (!this.contacts.delete(input.id)) return;
    this.clearLongPress();
    if (this.contacts.size > 0) {
      this.samples = [];
      return;
    }
    if (this.dragging) this.fling(input);
    else if (!this.spent) this.tap(input);
    this.dragging = false;
  }

  /** The browser took the pointer away, or a context menu opened. */
  cancel(id?: number): void {
    if (id === undefined) this.contacts.clear();
    else this.contacts.delete(id);
    this.clearLongPress();
    this.samples = [];
    this.spent = true;
    if (this.contacts.size === 0) this.dragging = false;
  }

  private tap(input: PointerInput): void {
    const last = this.lastTap;
    const double =
      last !== null &&
      input.time - last.time <= DOUBLE_TAP_MS &&
      Math.hypot(input.x - last.x, input.y - last.y) <= DOUBLE_TAP_PX;
    this.lastTap = double ? null : input;
    if (double) this.handlers.onDoubleTap(input);
    else this.handlers.onTap(input);
  }

  private fling(input: PointerInput): void {
    const first = this.samples[0];
    const last = this.samples.at(-1);
    if (!first || !last || input.time - last.time > FLING_WINDOW_MS) return;
    const time = last.time - first.time;
    if (time <= 0) return;
    const speed = { x: (last.x - first.x) / time, y: (last.y - first.y) / time };
    if (Math.hypot(speed.x, speed.y) >= FLING_MIN_SPEED) this.handlers.onFling(speed);
  }

  private longPress(input: PointerInput): void {
    this.stopLongPress = null;
    this.spent = true;
    this.lastTap = null;
    this.handlers.onLongPress(input);
  }

  private clearLongPress(): void {
    this.stopLongPress?.();
    this.stopLongPress = null;
  }

  /** The centre of all contacts and their mean distance from it. */
  private shape(): { centre: Point; spread: number } {
    const points = [...this.contacts.values()];
    const count = points.length;
    const x = points.reduce((sum, p) => sum + p.x, 0) / count;
    const y = points.reduce((sum, p) => sum + p.y, 0) / count;
    const spread = points.reduce((sum, p) => sum + Math.hypot(p.x - x, p.y - y), 0) / count;
    return { centre: { x, y }, spread };
  }
}
