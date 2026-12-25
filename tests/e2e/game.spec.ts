import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  allowClipboard,
  mapReady,
  newHotSeatGame,
  noSideScroll,
  openGame,
  openLink,
  takeLink,
  watchErrors,
} from './steps';

test('a hot-seat game with 3 seats goes through 2 windows', async ({ page }) => {
  const errors = watchErrors(page);
  await newHotSeatGame(page, 3);
  const date = page.getByTestId('date');
  await expect(date).toHaveText(/^9 Sep/);
  for (const next of [/^16 Sep/, /^23 Sep/]) {
    for (const seat of [1, 2, 3]) {
      // A curtain hides the map when the device goes to the other side.
      const curtain = page.getByRole('button', { name: `I play seat ${seat}` });
      const seal = page.getByRole('button', { name: `Seal orders of seat ${seat}` }).first();
      await expect(curtain.or(seal).first()).toBeVisible();
      if (await curtain.isVisible()) await curtain.click();
      await seal.click();
    }
    await expect(date).toHaveText(next);
    await expect(page.getByTestId('window-result')).toContainText('is complete');
  }
  await page.getByRole('button', { name: 'I play seat 1' }).click();

  // The game is on the device, so a reload shows the same position.
  await page.reload();
  await mapReady(page);
  await expect(date).toHaveText(/^23 Sep/);
  expect(errors).toEqual([]);
});

test('three players pass links and get the same position', async ({ browser }, testInfo) => {
  test.slow();
  const { baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } =
    testInfo.project.use;
  const options = {
    ...(baseURL !== undefined && { baseURL }),
    ...(viewport !== undefined && { viewport }),
    ...(userAgent !== undefined && { userAgent }),
    ...(deviceScaleFactor !== undefined && { deviceScaleFactor }),
    ...(isMobile !== undefined && { isMobile }),
    ...(hasTouch !== undefined && { hasTouch }),
  };
  const pages: Page[] = [];
  const errors: string[][] = [];
  for (let player = 0; player < 3; player++) {
    const context = await browser.newContext(options);
    await allowClipboard(context);
    const page = await context.newPage();
    pages.push(page);
    errors.push(watchErrors(page));
  }
  const [host, second, third] = pages as [Page, Page, Page];

  await host.goto('/cfna/#/new');
  await host.getByLabel('Game name').fill('By mail');
  await host.getByRole('radio', { name: '3', exact: true }).check();
  await host.getByLabel('Your name').fill('Ada');
  await host.getByRole('button', { name: 'Make the game' }).click();
  await host.getByRole('button', { name: 'Post the invite' }).click();
  const invite = await takeLink(host);
  expect(invite).toContain('/cfna/#m=');
  await expect(host.getByRole('button', { name: 'Start the game' })).toBeDisabled();

  const joins: string[] = [];
  for (const [at, page] of [second, third].entries()) {
    await openLink(page, invite);
    await expect(page.getByText('Invite to "By mail" for 3 seats', { exact: true })).toBeVisible();
    // The payload does not stay in the address bar.
    expect(new URL(page.url()).hash).toBe('#/open');
    await openGame(page);
    await page.getByLabel('Your name').fill(`Player ${at + 2}`);
    // The invite shows seat 1 as taken. The third player selects seat 3.
    await page.getByRole('radio', { name: new RegExp(`Seat ${at + 2}`) }).check();
    await page.getByRole('button', { name: `Take seat ${at + 2}` }).click();
    joins.push(await takeLink(page));
  }

  // One request comes through the paste box. One comes through the address bar.
  await host.getByLabel('Message link').fill(joins[0]!);
  await host.getByRole('button', { name: 'Open link' }).click();
  await expect(host.getByText('Player 2 asks for seat 2')).toBeVisible();
  await openLink(host, joins[1]!);
  await openGame(host);
  await host.getByRole('button', { name: 'Start the game' }).click();
  await host.getByRole('button', { name: 'Post the roster' }).first().click();
  const roster = await takeLink(host);
  for (const page of [second, third]) {
    await openLink(page, roster);
    await openGame(page);
    await mapReady(page);
  }

  const share = async (label: string): Promise<void> => {
    const links: string[] = [];
    for (const page of pages) {
      await page.getByRole('button', { name: label }).first().click();
      links.push(await takeLink(page));
    }
    for (const [reader, page] of pages.entries()) {
      for (const [writer, link] of links.entries()) {
        if (writer !== reader) await openLink(page, link);
      }
      await openGame(page);
      await mapReady(page);
    }
  };
  await share('Seal and post orders');
  await share('Post opened orders');

  const codes: string[] = [];
  for (const page of pages) {
    await expect(page.getByTestId('date')).toHaveText(/^16 Sep/);
    await page.getByRole('tab', { name: /^Mail/ }).click();
    codes.push(await page.getByTestId('state-hash').innerText());
  }
  expect(codes[0]).toMatch(/^([0-9a-f]{4} ?){4}$/);
  expect(new Set(codes).size).toBe(1);
  expect(errors.flat()).toEqual([]);
  for (const page of pages) await page.context().close();
});

test('a damaged link gets a plain answer', async ({ page }) => {
  await page.goto('/cfna/#m=AAAA');
  const result = page.getByTestId('intake-result');
  await expect(result).toHaveAttribute('role', 'alert');
  await expect(result).toContainText('The app cannot open this message');
  await expect(result).toContainText('Copy the full link');
  await page.goto('/cfna/#m=***');
  await expect(result).toContainText('The link is damaged');
  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page.getByText('This device holds no games.')).toBeVisible();
});

test('a save file moves a game, and a delete needs a second step', async ({ page }) => {
  await newHotSeatGame(page, 2);
  await page.getByRole('button', { name: 'Seal orders of seat 1' }).first().click();
  await page.getByRole('button', { name: 'I play seat 2' }).click();
  await page.goto('/cfna/#/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Hot-seat' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Hot-seat.cfnasave');
  const path = await file.path();

  await page.getByRole('button', { name: 'Delete Hot-seat' }).click();
  await page.keyboard.press('Escape');
  // The focus goes back to the control that opened the dialog.
  await expect(page.getByRole('button', { name: 'Delete Hot-seat' })).toBeFocused();
  await page.getByRole('button', { name: 'Delete Hot-seat' }).click();
  await page.getByRole('button', { name: 'Delete the game' }).click();
  await expect(page.getByText('This device holds no games.')).toBeVisible();

  await page.goto('/cfna/#/open');
  await page.getByLabel('Message file or save file').setInputFiles(path);
  await expect(page.getByText('The save file of "Hot-seat" is on this device.')).toBeVisible();
  await page.getByRole('link', { name: 'Open the game' }).click();
  await page.getByRole('button', { name: 'Seal orders of seat 2' }).first().click();
  await expect(page.getByTestId('date')).toHaveText(/^16 Sep/);
});

test('the keyboard selects a unit on the map', async ({ page }) => {
  await newHotSeatGame(page, 2);
  const canvas = page.locator('canvas.map');
  await canvas.focus();
  await canvas.press('ArrowRight');
  await canvas.press('ArrowLeft');
  const isPhone = page.viewportSize()!.width < 720;
  if (isPhone) await canvas.press('u');
  const panel = page.getByTestId('unit-panel');
  const before = await panel.getByRole('heading').first().innerText();
  await canvas.press('ArrowDown');
  await expect(panel.getByRole('heading').first()).not.toHaveText(before);
});

test('a unit in the formation list goes to the inspector', async ({ page }) => {
  await newHotSeatGame(page, 2);
  const isPhone = page.viewportSize()!.width < 720;
  if (isPhone) await page.getByRole('tab', { name: 'Formation' }).click();
  await page.getByRole('button', { name: /Axis South Armour/ }).click();
  const panel = page.getByTestId('unit-panel');
  await expect(panel).toContainText('Hex 07.07');
  await expect(panel).toContainText('Your seat');
  await expect(panel).toContainText('Flat desert');
});

test('the bottom sheet has three heights', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'The desktop layout has no sheet.');
  await page.setViewportSize({ width: 360, height: 740 });
  await newHotSeatGame(page, 2);
  const sheet = page.getByRole('region', { name: 'Game panels' });
  const handle = page.getByRole('button', { name: /^Panel height/ });
  const area = 740 - 56;
  const heightIs = (low: number, high: number): Promise<void> =>
    expect
      .poll(async () => {
        const height = (await sheet.boundingBox())!.height;
        return height >= low && height <= high;
      })
      .toBe(true);

  await expect(sheet).toHaveAttribute('data-height', 'peek');
  await heightIs(80, 160);
  await noSideScroll(page);
  await handle.tap();
  await expect(sheet).toHaveAttribute('data-height', 'half');
  await heightIs(area / 2 - 2, area / 2 + 2);
  await noSideScroll(page);
  await handle.tap();
  await expect(sheet).toHaveAttribute('data-height', 'full');
  await heightIs(area - 2, area + 2);
  await noSideScroll(page);

  // At full height the map is not active, so the focus cannot go behind the sheet.
  await expect(page.locator('.game__map')).toHaveAttribute('inert', '');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveAttribute('data-height', 'peek');
  await expect(handle).toBeFocused();
  await handle.press('ArrowUp');
  await expect(sheet).toHaveAttribute('data-height', 'half');

  // A drag goes to the nearest height.
  await heightIs(area / 2 - 2, area / 2 + 2);
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(x, 100, { steps: 12 });
  await page.waitForTimeout(100);
  await page.mouse.move(x, 98);
  await page.mouse.up();
  await expect(sheet).toHaveAttribute('data-height', 'full');
});

test('all controls of the game screen have a size of 44 px', async ({ page }) => {
  await newHotSeatGame(page, 3);
  await page.getByRole('tab', { name: /^Mail/ }).click();
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, select, summary, a.button, textarea')]
      .filter((element) => element.checkVisibility())
      .map((element) => ({
        name: element.ariaLabel ?? element.innerText,
        box: element.getBoundingClientRect(),
      }))
      // Half a pixel goes to the rounding of the layout.
      .filter(({ box }) => box.width < 43.5 || box.height < 43.5)
      .map(({ name, box }) => `${name}: ${box.width} x ${box.height}`),
  );
  expect(small).toEqual([]);
});
