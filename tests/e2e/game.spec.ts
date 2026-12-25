import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  allowClipboard,
  contextOptions,
  isPhone,
  mapReady,
  newHotSeatGame,
  noSideScroll,
  openGame,
  openLink,
  sealOrders,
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
      // A curtain hides the map when the device goes to the next player.
      const curtain = page.getByRole('button', { name: `I play seat ${seat}` });
      if (seat > 1) await curtain.click();
      await sealOrders(page);
    }
    await page.getByRole('button', { name: 'I play seat 1' }).click();
    await expect(date).toHaveText(next);
    await expect(page.getByTestId('window-result')).toContainText('is complete');
  }

  // The game is on the device, so a reload shows the same position.
  await page.reload();
  await mapReady(page);
  await expect(date).toHaveText(/^23 Sep/);
  expect(errors).toEqual([]);
});

test('a guest sees the taken seats, and the paste box takes a link', async ({
  browser,
}, testInfo) => {
  const pages: Page[] = [];
  for (let player = 0; player < 2; player++) {
    const context = await browser.newContext(contextOptions(testInfo));
    await allowClipboard(context);
    pages.push(await context.newPage());
  }
  const [host, guest] = pages as [Page, Page];
  await host.goto('/cfna/#/new');
  await host.getByLabel('Game name').fill('By mail');
  await host.getByLabel('Scenario').selectOption('test');
  await host.getByRole('radio', { name: '3', exact: true }).check();
  await host.getByLabel('Your name').fill('Ada');
  await host.getByRole('button', { name: 'Make the game' }).click();
  await host.getByRole('button', { name: 'Post the invite' }).click();
  const invite = await takeLink(host);
  expect(invite).toContain('/cfna/#m=');
  await expect(host.getByRole('button', { name: 'Start the game' })).toBeDisabled();

  await openLink(guest, invite);
  await expect(guest.getByText('Invite to "By mail" for 3 seats', { exact: true })).toBeVisible();
  // The payload does not stay in the address bar.
  expect(new URL(guest.url()).hash).toBe('#/open');
  await openGame(guest);
  await guest.getByLabel('Your name').fill('Ben');
  await guest.getByRole('radio', { name: /Seat 2/ }).check();
  await guest.getByRole('button', { name: 'Take seat 2' }).click();
  await host.getByLabel('Message link').fill(await takeLink(guest));
  await host.getByRole('button', { name: 'Open link' }).click();
  await expect(host.getByText('Ben asks for seat 2')).toBeVisible();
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
  await sealOrders(page);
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
  // Seat 1 sealed already, so the next step goes to seat 2.
  await page.getByRole('button', { name: 'Go to seat 2' }).first().click();
  await page.getByRole('button', { name: 'I play seat 2' }).click();
  await sealOrders(page);
  await page.getByRole('button', { name: 'I play seat 1' }).click();
  await expect(page.getByTestId('date')).toHaveText(/^16 Sep/);
});

test('the keyboard selects a unit on the map', async ({ page }) => {
  await newHotSeatGame(page, 2);
  const canvas = page.locator('canvas.map');
  await canvas.focus();
  await canvas.press('ArrowRight');
  await canvas.press('ArrowLeft');
  // The cursor speaks its hex. Enter selects it.
  await expect(page.locator('#map-cursor')).toContainText('hex');
  await canvas.press('Enter');
  if (isPhone(page)) await canvas.press('u');
  const panel = page.getByTestId('unit-panel');
  await expect(panel).toBeVisible();
  const before = await panel.innerText();
  await canvas.press('ArrowDown');
  await canvas.press('Enter');
  await expect(panel).not.toHaveText(before);
});

test('a unit in the formation list goes to the inspector', async ({ page }) => {
  await newHotSeatGame(page, 2);
  if (isPhone(page)) await page.getByRole('tab', { name: 'Formation' }).click();
  await page.getByRole('button', { name: /Axis South Armour/ }).click();
  const panel = page.getByTestId('unit-panel');
  if (isPhone(page)) await page.getByRole('tab', { name: 'Unit' }).click();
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
