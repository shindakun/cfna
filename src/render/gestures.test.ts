import { beforeEach, describe, expect, it } from 'vitest';
import { GestureTracker, LONG_PRESS_MS } from './gestures';

let log: string[];
let timer: { run: () => void; delay: number } | null;
let tracker: GestureTracker;
let factors: number[];

beforeEach(() => {
  log = [];
  factors = [];
  timer = null;
  tracker = new GestureTracker({
    onDragStart: () => log.push('drag'),
    onMove: (_from, _to, factor) => {
      log.push('move');
      factors.push(factor);
    },
    onFling: (speed) => log.push(`fling ${speed.x.toFixed(1)}`),
    onTap: () => log.push('tap'),
    onDoubleTap: () => log.push('double'),
    onLongPress: () => log.push('long'),
    schedule: (run, delay) => {
      timer = { run, delay };
      return () => {
        timer = null;
      };
    },
  });
});

const input = (id: number, x: number, y: number, time: number, touch = true) => ({
  id,
  x,
  y,
  time,
  touch,
});

describe('gestures', () => {
  it('gives a tap for a still press, also with a small tremor', () => {
    tracker.down(input(1, 100, 100, 0));
    tracker.move(input(1, 104, 103, 30));
    tracker.up(input(1, 104, 103, 60));
    expect(log).toEqual(['tap']);
  });

  it('gives no tap after a drag, even when the pointer comes back', () => {
    tracker.down(input(1, 100, 100, 0, false));
    tracker.move(input(1, 130, 100, 20, false));
    tracker.move(input(1, 100, 100, 400, false));
    tracker.up(input(1, 100, 100, 600, false));
    expect(log).toEqual(['drag', 'move', 'move']);
  });

  it('gives a fling at the end of a fast drag only', () => {
    tracker.down(input(1, 0, 0, 0));
    tracker.move(input(1, 20, 0, 20));
    tracker.move(input(1, 40, 0, 40));
    tracker.up(input(1, 40, 0, 45));
    expect(log.at(-1)).toBe('fling 1.0');
  });

  it('gives one tap and one double tap for two fast taps', () => {
    for (const time of [0, 150]) {
      tracker.down(input(1, 50, 50, time));
      tracker.up(input(1, 52, 50, time + 40));
    }
    expect(log).toEqual(['tap', 'double']);
  });

  it('gives a long press on touch and no tap after it', () => {
    tracker.down(input(1, 50, 50, 0));
    expect(timer?.delay).toBe(LONG_PRESS_MS);
    timer?.run();
    tracker.up(input(1, 50, 50, 700));
    expect(log).toEqual(['long']);
  });

  it('starts no long press for a mouse, and stops it when a drag starts', () => {
    tracker.down(input(1, 50, 50, 0, false));
    expect(timer).toBeNull();
    tracker.up(input(1, 50, 50, 10, false));
    tracker.down(input(2, 50, 50, 1000));
    tracker.move(input(2, 90, 50, 1020));
    expect(timer).toBeNull();
  });

  it('gives the zoom factor of a pinch and no tap after it', () => {
    tracker.down(input(1, 100, 100, 0));
    tracker.down(input(2, 200, 100, 5));
    tracker.move(input(2, 300, 100, 20));
    expect(factors).toEqual([2]);
    tracker.up(input(2, 300, 100, 30));
    tracker.up(input(1, 100, 100, 40));
    expect(log).toEqual(['drag', 'move']);
  });
});
