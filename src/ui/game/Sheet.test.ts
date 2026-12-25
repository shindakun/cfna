import { describe, expect, it } from 'vitest';
import { snap } from './Sheet';

const stops = { peek: 100, half: 400, full: 800 };

describe('the bottom sheet', () => {
  it.each([
    [120, 0, 'peek'],
    [300, 0, 'half'],
    [590, 0, 'half'],
    [700, 0, 'full'],
    // A fast drag goes on in its direction.
    [150, 1, 'half'],
    [420, 1, 'full'],
    [800, 1, 'full'],
    [780, -1, 'half'],
    [390, -1, 'peek'],
    [100, -1, 'peek'],
  ])('ends a drag at %i px and speed %i at %s', (height, speed, stop) => {
    expect(snap(height, speed, stops)).toBe(stop);
  });
});
