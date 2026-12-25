import { describe, expect, it } from 'vitest';
import styles from './styles.css?raw';

/** Each pair is in the contrast table of docs/rules/14-ui.md. Text needs 4.5. A sign needs 3. */
const TEXT = 4.5;
const SIGN = 3;
const PAIRS: readonly [string, string, number][] = [
  ['ink', 'surface', TEXT],
  ['ink', 'raised', TEXT],
  ['ink', 'mark-fill', TEXT],
  ['ink', 'good-fill', TEXT],
  ['ink', 'bad-fill', TEXT],
  ['ink-soft', 'surface', TEXT],
  ['ink-soft', 'raised', TEXT],
  ['action-ink', 'action', TEXT],
  ['mark', 'surface', TEXT],
  ['mark', 'raised', TEXT],
  ['good', 'surface', TEXT],
  ['good', 'good-fill', TEXT],
  ['bad', 'surface', TEXT],
  ['bad', 'raised', TEXT],
  ['bad', 'bad-fill', TEXT],
  ['axis', 'surface', TEXT],
  ['allies', 'surface', TEXT],
  ['allies', 'raised', TEXT],
  ['allies', 'good-fill', TEXT],
  ['allies', 'bad-fill', TEXT],
  ['chart-text', 'chart-sea', TEXT],
  ['chart-text', 'chart-land-1', TEXT],
  ['chart-text', 'chart-land-3', TEXT],
  ['chart-text', 'chart-land-4', TEXT],
  ['edge', 'surface', SIGN],
  ['focus', 'surface', SIGN],
];

function tokens(block: string): Map<string, string> {
  return new Map(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map(([, name, value]) => [name!, value!]),
  );
}

const [lightBlock, darkBlock] = styles.split('@media (prefers-color-scheme: dark)');
const THEMES = { light: tokens(lightBlock!), dark: tokens(darkBlock!.split('*,')[0]!) };

/** WCAG 2.2, relative luminance and contrast ratio. */
function luminance(colour: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(colour.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
}

describe.each(['light', 'dark'] as const)('the %s colours', (theme) => {
  it.each(PAIRS)('show %s on %s with a ratio of %d or more', (front, back, minimum) => {
    const colours = THEMES[theme];
    expect(contrast(colours.get(front)!, colours.get(back)!)).toBeGreaterThanOrEqual(minimum);
  });
});

it('calculates the known limits', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
  expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
});
