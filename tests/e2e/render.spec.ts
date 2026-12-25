import { type Page, expect, test } from '@playwright/test';
import type { Lab } from '../../src/render/labTypes';

// The lab page shows the map view with synthetic counters. It must be an input of the build.
const LAB = '/cfna/render-lab.html?bare';
/** CFNA_SLOW=6 makes the page 6 times slower. The CI runners have no GPU, so they are slow too. */
const CPU_RATE = Number(process.env.CFNA_SLOW ?? 1);
const TOBRUK = { col: 141, row: 76 };
const OPEN_SEA = { col: 100, row: 45 };

interface LabWindow {
  readonly lab: Lab;
}
interface Point {
  readonly x: number;
  readonly y: number;
}

// The CI runners draw WebGL in software. One test then takes up to 20 seconds.
test.describe.configure({ timeout: 90_000 });

const errorsOf = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  errorsOf.set(page, errors);
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  if (CPU_RATE > 1) {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
  }
  await page.goto(LAB);
  await expect(page.locator('canvas[data-ready]')).toBeVisible({ timeout: 45_000 });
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
  page.evaluate((h) => {
    const at = (window as unknown as LabWindow).lab.view.hexToScreen(h);
    if (!at) throw new Error('The hex is not on the screen.');
    return at;
  }, hex);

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

test('Shift and an arrow key pan the map, and plus zooms', async ({ page }) => {
  const before = await readView(page);
  await page.locator('canvas').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(async () => (await readView(page)).centerCol)
    .toBeGreaterThan(before.centerCol + 2);
  await page.keyboard.press('+');
  await expect.poll(async () => (await readView(page)).pixelsPerHex).toBeGreaterThan(50);
  expect(await page.evaluate(() => (window as unknown as LabWindow).lab.cursors)).toEqual([]);
});

test('the keyboard cursor moves, picks, and asks for the context menu', async ({ page }) => {
  const read = () =>
    page.evaluate(() => {
      const { cursors, picks, contexts, view } = (window as unknown as LabWindow).lab;
      return { cursors, picks, contexts, shown: view.cursorHex, view: view.getView() };
    });
  await page.locator('canvas').focus();
  const { view } = await read();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const target = { col: TOBRUK.col + 1, row: TOBRUK.row + 1 };
  const moved = await read();
  expect(moved.cursors).toEqual([{ col: TOBRUK.col + 1, row: TOBRUK.row }, target]);
  expect(moved.shown).toEqual(target);
  // The cursor is in the middle of the screen, so the map does not move.
  expect(moved.view).toEqual(view);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('ContextMenu');
  const used = await read();
  expect(used.picks.map((pick) => pick.hex)).toEqual([target, target]);
  expect(used.contexts.map((pick) => pick.hex)).toEqual([target, target]);

  // At the edge the map follows the cursor.
  for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowLeft');
  const far = await read();
  expect(far.shown).toEqual({ col: target.col - 25, row: target.row });
  expect(far.view.centerCol).toBeLessThan(view.centerCol);
  const at = await screenOf(page, far.shown!);
  expect(at.x).toBeGreaterThan(40);
  // The cursor goes away with the focus.
  await page.evaluate(() => document.querySelector('canvas')!.blur());
  expect((await read()).shown).toBeNull();
});

test('the map leaves a key alone when the app used it', async ({ page }) => {
  await page.evaluate(() => {
    document.addEventListener('keydown', (event) => event.preventDefault(), { capture: true });
  });
  await page.locator('canvas').focus();
  const before = await readView(page);
  for (const key of ['ArrowRight', 'Shift+ArrowRight', '+', 'Enter'])
    await page.keyboard.press(key);
  await page.waitForTimeout(400);
  expect(await readView(page)).toEqual(before);
  expect(await page.evaluate(() => (window as unknown as LabWindow).lab.cursors)).toEqual([]);
  expect(await readPicks(page)).toHaveLength(0);
});

test('a hex goes to the screen and back', async ({ page }) => {
  for (const px of [6, 40, 90]) {
    await setView(page, TOBRUK, px, 0);
    const wrong = await page.evaluate(() => {
      const { view } = (window as unknown as LabWindow).lab;
      const { centerCol, centerRow } = view.getView();
      const bad: unknown[] = [];
      for (let col = Math.round(centerCol) - 1; col <= centerCol + 1; col++) {
        for (let row = Math.round(centerRow) - 2; row <= centerRow + 2; row++) {
          const at = view.hexToScreen({ col, row });
          const back = at && view.hexAt(at);
          if (back?.col !== col || back.row !== row) bad.push({ col, row, at, back });
        }
      }
      return bad;
    });
    expect(wrong).toEqual([]);
  }
  const outside = await page.evaluate(() =>
    (window as unknown as LabWindow).lab.view.hexToScreen({ col: 20, row: 20 }),
  );
  expect(outside).toBeNull();
});

test('fitHexes shows all hexes', async ({ page }) => {
  const hexes = [
    { col: 120, row: 60 },
    { col: 160, row: 88 },
    { col: 140, row: 70 },
  ];
  await page.evaluate((h) => (window as unknown as LabWindow).lab.view.fitHexes(h), hexes);
  const size = page.viewportSize()!;
  for (const hex of hexes) {
    const at = await screenOf(page, hex);
    expect(Math.min(at.x, size.width - at.x)).toBeGreaterThan(30);
    expect(Math.min(at.y, size.height - at.y)).toBeGreaterThan(30);
  }
  const fitted = await readView(page);
  await page.evaluate(() => (window as unknown as LabWindow).lab.view.fitHexes([]));
  expect(await readView(page)).toEqual(fitted);
});

/** Puts three units on the map. Two of them stand in one hex. */
async function threeUnits(page: Page): Promise<void> {
  await page.evaluate(() => {
    const unit = (id: number, col: number) =>
      ({
        id,
        hex: { col, row: 80 },
        kind: 'infantry',
        echelon: 'battalion',
        nation: 'uk',
        relation: 'own-seat',
        label: `${id} Bn`,
        strength: 80,
        formation: id,
        formationLabel: `${id} Inf`,
      }) as const;
    (window as unknown as LabWindow).lab.view.setUnits([unit(1, 141), unit(2, 141), unit(3, 143)]);
  });
}

test('moveUnits slides a counter from the old hex to the new hex', async ({ page }) => {
  const from = { col: 141, row: 79 };
  const to = { col: 145, row: 82 };
  for (const px of [12, 40, 90]) {
    await setView(page, from, px, 0);
    await threeUnits(page);
    const pointOf = (id: number) =>
      page.evaluate((unit) => (window as unknown as LabWindow).lab.view.unitPoint(unit), id);
    await expect.poll(() => pointOf(1)).not.toBeNull();
    const start = (await pointOf(1))!;
    // The slide is much longer than the test, so a slow computer also sees the counter on its way.
    await page.evaluate((target) => {
      const { view } = (window as unknown as LabWindow).lab;
      const state = window as unknown as { moveEnded: boolean };
      state.moveEnded = false;
      void view.moveUnits([{ id: 1, to: target }], 60_000).then(() => (state.moveEnded = true));
    }, to);
    const ended = () =>
      page.evaluate(() => (window as unknown as { moveEnded: boolean }).moveEnded);
    await expect.poll(async () => (await pointOf(1))!.x).toBeGreaterThan(start.x);
    const early = (await pointOf(1))!;
    await expect.poll(async () => (await pointOf(1))!.x).toBeGreaterThan(early.x);
    expect(await ended()).toBe(false);

    // The next call stops the slide. The old promise resolves and the counter is at its new hex.
    await page.evaluate(() => (window as unknown as LabWindow).lab.view.moveUnits([], 0));
    await expect.poll(ended).toBe(true);
    const last = (await pointOf(1))!;
    expect(last.x).toBeCloseTo(to.col, 5);
    expect(last.y).toBeCloseTo((-to.row * Math.sqrt(3)) / 2, 5);
    expect(early.x).toBeLessThan(last.x);
  }
});

test('moveUnits resolves at the end, with an unknown unit and with a new move', async ({
  page,
}) => {
  await setView(page, { col: 141, row: 79 }, 40, 0);
  await threeUnits(page);
  await page.evaluate(async () => {
    const { view } = (window as unknown as LabWindow).lab;
    const moves = [
      { id: 1, to: { col: 145, row: 82 } },
      { id: 99, to: { col: 1, row: 1 } },
    ];
    await view.moveUnits(moves, 300);
    // A new move stops the old one, and the old promise resolves.
    const first = view.moveUnits([{ id: 2, to: { col: 139, row: 78 } }], 60_000);
    const second = view.moveUnits([{ id: 3, to: { col: 140, row: 82 } }], 0);
    await Promise.all([first, second]);
  });
  for (const [id, hex] of [
    [1, { col: 145, row: 82 }],
    [2, { col: 139, row: 78 }],
    [3, { col: 140, row: 82 }],
  ] as const) {
    const at = await screenOf(page, hex);
    await page.mouse.click(at.x, at.y);
    await expect.poll(async () => (await readPicks(page)).at(-1)).toEqual({ hex, units: [id] });
    await page.waitForTimeout(350);
  }
});

test('moveUnits resolves when the browser draws no frames', async ({ page }) => {
  await threeUnits(page);
  const units = await page.evaluate(async () => {
    const { view } = (window as unknown as LabWindow).lab;
    // The frame that waits now can still come. No later one does, as in a hidden tab.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const real = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = () => 1;
    const { frames } = view.stats();
    await view.moveUnits([{ id: 1, to: { col: 145, row: 82 } }], 200);
    const drawn = view.stats().frames - frames;
    Object.assign(window, { requestAnimationFrame: real });
    return { drawn, at: view.unitsIn({ col: 145, row: 82 }) };
  });
  expect(units).toEqual({ drawn: 0, at: [1] });
});

test('reduced motion makes the counters jump', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await threeUnits(page);
  const time = await page.evaluate(async () => {
    const start = performance.now();
    const { view } = (window as unknown as LabWindow).lab;
    await view.moveUnits([{ id: 1, to: { col: 145, row: 82 } }], 60_000);
    return performance.now() - start;
  });
  expect(time).toBeLessThan(5000);
});

test('a flash shows for one second and then costs no frames', async ({ page }) => {
  const at = await screenOf(page, { col: 142, row: 80 });
  const pixel = () =>
    page.evaluate((p) => (window as unknown as LabWindow).lab.view.readPixel(p), {
      x: at.x + 9,
      y: at.y - 6,
    });
  const before = await pixel();
  // One call does all steps, because a flash can end before a slow browser answers the test.
  const seen = await page.evaluate(
    async ({ p, old }) => {
      const { view } = (window as unknown as LabWindow).lab;
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      for (let attempt = 0; attempt < 10; attempt++) {
        view.flash({ col: 142, row: 80 }, 'stop');
        while (view.stats().flashes > 0) {
          await nextFrame();
          if (view.readPixel(p).some((value, i) => value !== old[i])) return true;
        }
      }
      return false;
    },
    { p: { x: at.x + 9, y: at.y - 6 }, old: before },
  );
  expect(seen).toBe(true);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as LabWindow).lab.view.stats().flashes))
    .toBe(0);
  await expect.poll(pixel).toEqual(before);
});

test('the view reports the first frame one time for each map', async ({ page }) => {
  const count = () => page.evaluate(() => (window as unknown as LabWindow).lab.readyCount());
  expect(await count()).toBe(1);
  await page.evaluate(async () => {
    const { view } = (window as unknown as LabWindow).lab;
    const [bin, json] = await Promise.all([
      fetch('map/theatre.bin').then((r) => r.arrayBuffer()),
      fetch('map/theatre.json').then((r) => r.json() as Promise<unknown>),
    ]);
    view.setMap({ bin: new Uint8Array(bin), json });
  });
  await expect.poll(count).toBe(2);
});

test('the first frame uses the shaders that the view compiled before', async ({ page }) => {
  // The view has eight shader programs. One more means that a frame waited for the compiler.
  await setView(page, TOBRUK, 12, 300);
  await page.evaluate(() => {
    const { lab } = window as unknown as LabWindow;
    lab.setDemo(true);
    lab.view.setSelection([1], { col: 141, row: 76 });
    lab.view.flash({ col: 141, row: 76 }, 'contact');
    lab.view.drawAndWait();
  });
  const programs = await page.evaluate(
    () => (window as unknown as LabWindow).lab.view.stats().programs,
  );
  expect(programs).toBe(8);
});

test('the first view shows the side of the player on a phone', async ({ page }) => {
  await page.goto(`${LAB}&first`);
  await expect(page.locator('canvas[data-ready]')).toBeVisible({ timeout: 45_000 });
  await page.evaluate(() => (window as unknown as LabWindow).lab.setCount(300));
  const { pixelsPerHex } = await readView(page);
  if (page.viewportSize()!.width < 720) expect(pixelsPerHex).toBeGreaterThan(7);
  else expect(pixelsPerHex).toBeCloseTo(5.56, 1);
  // The synthetic side of the player is east of column 136.
  expect((await readView(page)).centerCol).toBeGreaterThan(110);
});

test('a browser with no WebGL gives a plain error', async ({ page }) => {
  const error = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.getContext = () => null;
    try {
      (window as unknown as LabWindow).lab.createMapView(canvas, {});
    } catch (caught) {
      const { name, message, code } = caught as Error & { code: string };
      return { name, message, code };
    }
    return null;
  });
  expect(error).toMatchObject({ name: 'MapViewError', code: 'webgl-unavailable' });
  expect(error!.message).toContain('hardware acceleration');
  // three.js writes its own line to the console.
  const errors = errorsOf.get(page)!;
  expect(errors.splice(0)).toEqual([expect.stringContaining('Error creating WebGL context')]);
});

test('the store keeps a game in the IndexedDB of the browser', async ({ page }) => {
  const bytes = (seed: number, length: number) =>
    Array.from({ length }, (_, i) => (seed * 31 + i * 7) % 256);
  const saved = {
    id: 'ab'.repeat(16),
    secrets: bytes(1, 40),
    messages: [
      { id: '01'.repeat(32), bytes: bytes(2, 300) },
      { id: `${'01'.repeat(32)}:${'cd'.repeat(16)}`, bytes: bytes(3, 300) },
    ],
    snapshot: bytes(4, 100_000),
    draft: { seat: 2, position: 'p1', bytes: bytes(5, 60) },
  };
  const read = () =>
    page.evaluate(async (id) => {
      const { store } = (window as unknown as LabWindow).lab;
      const db = await store.open('e2e');
      const game = await db.load(id);
      const latest = await db.latestSnapshot(id);
      db.close();
      return (
        game && {
          name: game.game.name,
          secrets: [...game.game.secrets],
          messages: game.messages.map((m) => ({ id: m.id, bytes: [...m.bytes] })),
          drafts: game.drafts?.map((d) => ({ ...d, bytes: [...d.bytes] })),
          snapshot: latest && { window: latest.window, bytes: [...latest.bytes] },
        }
      );
    }, saved.id);
  const expected = {
    name: 'Tobruk by mail',
    secrets: saved.secrets,
    messages: saved.messages,
    drafts: [saved.draft],
    snapshot: { window: 3, bytes: saved.snapshot },
  };

  await page.evaluate(async ({ id, secrets, messages, snapshot, draft }) => {
    const db = await (window as unknown as LabWindow).lab.store.open('e2e');
    await db.save({
      game: {
        gameId: id,
        name: 'Tobruk by mail',
        rulesVersion: 2,
        updatedAt: 5,
        secrets: Uint8Array.from(secrets),
      },
      messages: messages.map((m) => ({ id: m.id, bytes: Uint8Array.from(m.bytes) })),
      snapshot: { window: 3, bytes: Uint8Array.from(snapshot) },
    });
    await db.saveDraft(id, { ...draft, bytes: Uint8Array.from(draft.bytes) });
    db.close();
  }, saved);
  await page.reload();
  await expect(page.locator('canvas[data-ready]')).toBeVisible({ timeout: 45_000 });
  expect(await read()).toEqual(expected);

  // Export, delete, import.
  const gone = await page.evaluate(async (id) => {
    const { store } = (window as unknown as LabWindow).lab;
    const db = await store.open('e2e');
    const file = await store.exportSave(db, id);
    const refusal = await store.importSave(db, file).catch((error: Error) => error.name);
    await db.deleteGame(id);
    const after = await db.load(id);
    await store.importSave(db, file);
    db.close();
    return { refusal, after };
  }, saved.id);
  expect(gone).toEqual({ refusal: 'GameExistsError', after: null });
  expect(await read()).toEqual(expected);

  // A newer build in a second tab upgrades the database. This build closes its connection.
  const upgrade = await page.evaluate(async (id) => {
    const { store } = (window as unknown as LabWindow).lab;
    const db = await store.open('e2e');
    const request = indexedDB.open('e2e', 3);
    const newer = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('The upgrade failed.'));
      request.onblocked = () => reject(new Error('The old connection stayed open.'));
    });
    const count = await new Promise<number>((resolve) => {
      const all = newer.transaction('messages').objectStore('messages').count();
      all.onsuccess = () => resolve(all.result);
    });
    newer.close();
    const old = await db.load(id).then(
      () => 'still open',
      (error: Error) => error.name,
    );
    const again = await store.open('e2e').then(
      () => 'opened',
      (error: Error) => error.name,
    );
    return { count, old, again };
  }, saved.id);
  expect(upgrade).toEqual({ count: 2, old: 'InvalidStateError', again: 'StoreVersionError' });
});

test('the store upgrades the database of the M3 build', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const id = 'cd'.repeat(16);
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('e2e-m3', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('games', { keyPath: 'gameId' });
        request.result.createObjectStore('messages', { keyPath: ['gameId', 'id'] });
        request.result.createObjectStore('snapshots', { keyPath: ['gameId', 'window'] });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('The M3 database did not open.'));
    });
    const transaction = old.transaction(['games', 'messages', 'snapshots'], 'readwrite');
    const game = {
      gameId: id,
      name: 'M3',
      rulesVersion: 2,
      updatedAt: 1,
      secrets: Uint8Array.of(1),
    };
    transaction.objectStore('games').put(game);
    transaction.objectStore('messages').put({ gameId: id, id: '01', bytes: Uint8Array.of(2) });
    transaction.objectStore('snapshots').put({ gameId: id, window: 4, bytes: Uint8Array.of(3) });
    await new Promise((resolve) => (transaction.oncomplete = resolve));
    // The connection closes itself when the new build asks for the upgrade, as the M3 build does.
    old.onversionchange = () => old.close();
    const db = await (window as unknown as LabWindow).lab.store.open('e2e-m3');
    await db.saveDraft(id, { seat: 1, position: 'p', bytes: Uint8Array.of(9) });
    const all = await db.load(id);
    db.close();
    return (
      all && {
        name: all.game.name,
        messages: all.messages.map((m) => [m.id, ...m.bytes]),
        snapshots: all.snapshots.map((s) => [s.window, ...s.bytes]),
        drafts: all.drafts?.map((d) => [d.seat, d.position, ...d.bytes]),
      }
    );
  });
  expect(result).toEqual({
    name: 'M3',
    messages: [['01', 2]],
    snapshots: [[4, 3]],
    drafts: [[1, 'p', 9]],
  });
});

test('no frame runs while nothing changes', async ({ page }) => {
  const frames = () =>
    page.evaluate(() => (window as unknown as LabWindow).lab.view.stats().frames);
  // A slow browser can still draw the last change. A view with an endless loop never passes.
  await expect(async () => {
    const before = await frames();
    await page.waitForTimeout(500);
    expect(await frames()).toBe(before);
  }).toPass({ timeout: 15_000 });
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
