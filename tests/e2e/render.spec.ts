import { type Page, expect, test } from '@playwright/test';
import type { Lab } from '../../src/render/labTypes';

// The lab page shows the map view with synthetic counters. It must be an input of the build.
const LAB = '/cfna/render-lab.html?bare';
const TOBRUK = { col: 141, row: 76 };
const OPEN_SEA = { col: 100, row: 45 };

interface LabWindow {
  readonly lab: Lab;
}
interface Point {
  readonly x: number;
  readonly y: number;
}

const errorsOf = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  errorsOf.set(page, errors);
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(LAB);
  await expect(page.locator('canvas[data-ready]')).toBeVisible({ timeout: 20_000 });
  await setView(page, TOBRUK, 40, 0);
});

test.afterEach(({ page }) => {
  expect(errorsOf.get(page)).toEqual([]);
});

/** Shows a place with a zoom and a number of counters, and waits for the frame. */
async function setView(page: Page, hex: { col: number; row: number }, px: number, units: number) {
  await page.evaluate(
    async ([hex, px, units]) => {
      const { lab } = window as unknown as LabWindow;
      lab.setCount(units);
      lab.view.setView({ centerCol: hex.col, centerRow: hex.row, pixelsPerHex: px });
      await new Promise((resolve) => requestAnimationFrame(resolve));
    },
    [hex, px, units] as const,
  );
}

const readView = (page: Page) =>
  page.evaluate(() => (window as unknown as LabWindow).lab.view.getView());
const readPicks = (page: Page) => page.evaluate(() => (window as unknown as LabWindow).lab.picks);
const screenOf = (page: Page, hex: { col: number; row: number }): Promise<Point> =>
  page.evaluate((h) => (window as unknown as LabWindow).lab.view.hexToScreen(h), hex);

/** Sends touch events. The browser makes the pointer events from them. */
async function touch(page: Page, steps: readonly (readonly Point[])[]): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: readonly Point[]) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })),
    });
  await send('touchStart', steps[0]!);
  for (const points of steps.slice(1)) await send('touchMove', points);
  await send('touchEnd', []);
}

test('Tobruk is land and the open sea is sea', async ({ page }) => {
  const colourAt = async (hex: { col: number; row: number }, dx: number) => {
    await setView(page, hex, 40, 0);
    const at = await screenOf(page, hex);
    // Beside the centre, because a symbol covers the centre of a town.
    return page.evaluate((p) => (window as unknown as LabWindow).lab.view.readPixel(p), {
      x: at.x + dx,
      y: at.y + 4,
    });
  };
  const land = await colourAt(TOBRUK, -14);
  const sea = await colourAt(OPEN_SEA, -14);
  // Land is warm: red is above blue. The sea is the opposite.
  expect(land[0]).toBeGreaterThan(land[2] + 30);
  expect(sea[2]).toBeGreaterThan(sea[0] + 30);
});

test('the canvas on the page shows the map', async ({ page }) => {
  await setView(page, TOBRUK, 24, 0);
  const picture = (await page.screenshot()).toString('base64');
  const colours = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const g = canvas.getContext('2d')!;
    g.drawImage(image, 0, 0);
    const { data: pixels } = g.getImageData(0, 0, image.width, image.height);
    let land = 0;
    let sea = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const difference = pixels[i]! - pixels[i + 2]!;
      if (difference > 25) land += 1;
      if (difference < -25) sea += 1;
    }
    const all = pixels.length / 4;
    return { land: land / all, sea: sea / all };
  }, picture);
  expect(colours.land).toBeGreaterThan(0.25);
  expect(colours.sea).toBeGreaterThan(0.2);
});

test('a click reports the hex under the pointer', async ({ page }) => {
  for (const px of [6, 40, 90]) {
    await setView(page, TOBRUK, px, 0);
    const at = await screenOf(page, { col: 143, row: 78 });
    await page.mouse.click(at.x, at.y);
    expect((await readPicks(page)).at(-1)?.hex).toEqual({ col: 143, row: 78 });
    // The next click must not become a double click.
    await page.waitForTimeout(350);
  }
});

test('a click on a counter reports its unit first', async ({ page }) => {
  await setView(page, TOBRUK, 90, 3000);
  const target = await page.evaluate(() => {
    const { view } = (window as unknown as LabWindow).lab;
    for (let y = 100; y < innerHeight - 100; y += 11) {
      for (let x = 20; x < innerWidth - 20; x += 11) {
        const world = {
          x: view.getView().centerCol + (x - innerWidth / 2) / 90,
          y: -view.getView().centerRow * (Math.sqrt(3) / 2) - (y - innerHeight / 2) / 90,
        };
        const counter = view.counterAt(world);
        if (counter) return { x, y, id: counter.units[0]!, hex: counter.hex };
      }
    }
    return null;
  });
  expect(target).not.toBeNull();
  await page.mouse.click(target!.x, target!.y);
  const pick = (await readPicks(page)).at(-1);
  expect(pick?.units[0]).toBe(target!.id);
  expect(pick?.hex).toEqual(target!.hex);
});

test('a drag moves the map and picks nothing', async ({ page }) => {
  const from = await screenOf(page, TOBRUK);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 60, from.y + 40, { steps: 6 });
  // A pause before the release stops the glide.
  await page.waitForTimeout(150);
  await page.mouse.move(from.x - 80, from.y + 40);
  await page.waitForTimeout(150);
  await page.mouse.up();
  const to = await screenOf(page, TOBRUK);
  expect(to.x).toBeCloseTo(from.x - 80, 0);
  expect(to.y).toBeCloseTo(from.y + 40, 0);
  expect(await readPicks(page)).toHaveLength(0);
});

test('the wheel zooms about the pointer', async ({ page }) => {
  const hex = { col: 144, row: 80 };
  const before = await screenOf(page, hex);
  await page.mouse.move(before.x, before.y);
  await page.mouse.wheel(0, -300);
  // Phone emulation divides the wheel distance by the device pixel ratio.
  await expect.poll(async () => (await readView(page)).pixelsPerHex).toBeGreaterThan(46);
  const after = await screenOf(page, hex);
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
});

test('the right button reports a context event and no pick', async ({ page }) => {
  const at = await screenOf(page, TOBRUK);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const { contexts, picks } = await page.evaluate(() => {
    const { lab } = window as unknown as LabWindow;
    return { contexts: lab.contexts, picks: lab.picks };
  });
  expect(contexts.map((c) => c.hex)).toEqual([TOBRUK]);
  expect(picks).toHaveLength(0);
});

test('the keyboard moves and zooms the map', async ({ page }) => {
  const before = await readView(page);
  await page.locator('canvas').focus();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => (await readView(page)).centerCol)
    .toBeGreaterThan(before.centerCol + 2);
  await page.keyboard.press('+');
  await expect.poll(async () => (await readView(page)).pixelsPerHex).toBeGreaterThan(50);
});

test('no frame runs while nothing changes', async ({ page }) => {
  await page.waitForTimeout(300);
  const frames = () =>
    page.evaluate(() => (window as unknown as LabWindow).lab.view.stats().frames);
  const before = await frames();
  await page.waitForTimeout(500);
  expect(await frames()).toBe(before);
});

test('the map comes back after a lost context', async ({ page }) => {
  const at = await screenOf(page, TOBRUK);
  const pixel = () =>
    page.evaluate((p) => (window as unknown as LabWindow).lab.view.readPixel(p), {
      x: at.x - 14,
      y: at.y + 4,
    });
  const before = await pixel();
  await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('#map')!;
    const lose = canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    const event = (name: string) =>
      new Promise((resolve) => canvas.addEventListener(name, resolve, { once: true }));
    const lost = event('webglcontextlost');
    lose.loseContext();
    await lost;
    const restored = event('webglcontextrestored');
    // The browser permits the restore only after the lost event ends.
    setTimeout(() => lose.restoreContext(), 50);
    await restored;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(await pixel()).toEqual(before);
});

test.describe('touch', () => {
  test.beforeEach(({ hasTouch }) => {
    test.skip(!hasTouch, 'This viewport has no touch input.');
  });

  test('a pinch zooms about its centre and picks nothing', async ({ page }) => {
    const view = page.viewportSize()!;
    const x = view.width / 2;
    const y = view.height / 2;
    const step = (gap: number) => [
      { x: x - gap, y },
      { x: x + gap, y },
    ];
    await touch(page, [step(40), step(50), step(60), step(80)]);
    const { pixelsPerHex, centerCol } = await readView(page);
    expect(pixelsPerHex).toBeGreaterThan(70);
    expect(pixelsPerHex).toBeLessThan(90);
    expect(centerCol).toBeCloseTo(TOBRUK.col, 0);
    expect(await readPicks(page)).toHaveLength(0);
    // The page itself does not zoom.
    expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
  });

  test('a tap picks and a long press asks for the context menu', async ({ page }) => {
    const at = await screenOf(page, TOBRUK);
    await page.touchscreen.tap(at.x, at.y);
    await expect.poll(async () => (await readPicks(page)).length).toBe(1);
    await page.waitForTimeout(400);
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await page.waitForTimeout(700);
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const contexts = await page.evaluate(() => (window as unknown as LabWindow).lab.contexts);
    expect(contexts.map((c) => c.hex)).toEqual([TOBRUK]);
    expect(await readPicks(page)).toHaveLength(1);
  });
});
