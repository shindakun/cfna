import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  allowClipboard,
  contextOptions,
  exchange,
  isPhone,
  mapReady,
  moveByKeyboard,
  newHotSeatGame,
  openGame,
  openLink,
  orderBar,
  positionCode,
  postOpened,
  readLinks,
  sealOrders,
  selectUnit,
  startMailGame,
  takeLink,
  watchErrors,
} from './steps';

const AXIS_INFANTRY = '1st Axis Infantry Battalion';
const ALLIED_TANKS = '1st Allied Tank Battalion';
const ALLIED_INFANTRY = '1st Allied Infantry Battalion';
/** The hex number in the unit panel. */
const hexOf = (page: Page) =>
  page.getByTestId('unit-panel').getByRole('heading', { name: /^Hex \d+\.\d+$/ });

async function openUnitPanel(page: Page): Promise<void> {
  if (isPhone(page)) await page.getByRole('tab', { name: 'Unit' }).click();
}

/** The centre of the selected hex. A jump to a unit puts it in the middle of the free map. */
async function middleOfMap(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const size = (name: string, side: 'width' | 'height'): number =>
      document.querySelector(name)?.getBoundingClientRect()[side] ?? 0;
    const left = size('.left', 'width');
    const right = innerWidth - size('.right', 'width');
    const top = size('.top-bar', 'height');
    const bottom = innerHeight - (size('.sheet', 'height') || size('.bottom', 'height'));
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  });
}

test('a hot-seat game: orders by pointer and by keyboard, the window, and the replay', async ({
  page,
}) => {
  test.slow();
  const errors = watchErrors(page);
  await newHotSeatGame(page, 3, 'm3-frontier');

  // Seat 1 gives a move with the pointer.
  await selectUnit(page, AXIS_INFANTRY);
  await openUnitPanel(page);
  await expect(hexOf(page)).toHaveText('Hex 152.80');
  if (isPhone(page)) await page.locator('canvas.map').press('Escape');
  await selectUnit(page, AXIS_INFANTRY);
  // The map glides to the unit.
  await page.waitForTimeout(600);
  const start = await middleOfMap(page);
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  const text = page.getByTestId('plan-text');
  await expect(text).toContainText('light hexes are in reach');
  // The first look has a hex width of 46 px or more. Two hexes to the west.
  const target = { x: start.x - 100, y: start.y };
  if (isPhone(page)) await page.touchscreen.tap(target.x, target.y);
  else {
    await page.mouse.move(target.x, target.y, { steps: 5 });
    await expect(text).toContainText('arrives on day');
    await page.mouse.click(target.x, target.y);
  }
  await expect(page.getByRole('button', { name: 'Confirm' })).toBeEnabled();
  await expect(text).toContainText('arrives on day');
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(orderBar(page)).toContainText('Moves to');
  await sealOrders(page);

  // Seat 2 uses the keyboard only.
  await page.getByRole('button', { name: 'I play seat 2' }).click();
  await selectUnit(page, ALLIED_TANKS);
  await moveByKeyboard(page, ['ArrowRight', 'ArrowRight']);
  await sealOrders(page);
  await page.getByRole('button', { name: 'I play seat 3' }).click();
  await sealOrders(page);
  await page.getByRole('button', { name: 'I play seat 1' }).click();
  await expect(page.getByTestId('date')).toHaveText(/^16 Sep/);

  await page.getByRole('button', { name: 'Watch the replay' }).click();
  await expect(page.getByTestId('replay')).toBeVisible();
  await page.getByRole('button', { name: 'Go to the end' }).click();
  await expect(page.getByTestId('replay-day')).toHaveText('End of day 7');
  if (isPhone(page)) await page.getByRole('button', { name: /^Panel height/ }).click();
  const log = page.getByTestId('replay-log');
  await expect(log).toContainText(`${AXIS_INFANTRY} (test) marches`);
  // The axis side did not see the tanks.
  await expect(log).not.toContainText('Allied');
  await page.getByRole('button', { name: 'One day back' }).click();
  await expect(page.getByTestId('replay-day')).not.toHaveText('End of day 7');
  await page.getByRole('button', { name: 'Close the replay' }).click();

  if (isPhone(page)) await page.getByRole('button', { name: /^Panel height/ }).click();
  await selectUnit(page, AXIS_INFANTRY);
  await openUnitPanel(page);
  await expect(hexOf(page)).toHaveText('Hex 150.80');
  expect(errors).toEqual([]);
});

test('the keyboard alone gives a move, a posture and the seal', async ({ page }) => {
  test.skip(test.info().project.name === 'phone', 'A phone has no keyboard.');
  await newHotSeatGame(page, 2, 'm3-frontier');
  await page.locator('canvas.map').focus();
  await page.keyboard.press('n');
  await expect(orderBar(page)).toBeVisible();
  await moveByKeyboard(page, ['ArrowLeft', 'ArrowLeft', 'ArrowUp']);
  await page.locator('canvas.map').focus();
  await page.keyboard.press('p');
  await expect(page.getByLabel('Posture')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('order-line')).toHaveCount(2);
  await page.getByRole('button', { name: 'Seal orders of seat 1' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('seal-summary')).toContainText('1 move, 1 posture change');
  await page.getByRole('dialog').getByRole('button', { name: 'Seal orders' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'I play seat 2' })).toBeVisible();
});

test('a finger draws a move while the sheet is low', async ({ page }) => {
  test.skip(test.info().project.name !== 'phone', 'This test needs a touch screen.');
  await newHotSeatGame(page, 2, 'm3-frontier');
  await selectUnit(page, AXIS_INFANTRY);
  await page.waitForTimeout(600);
  const sheet = page.getByRole('region', { name: 'Game panels' });
  await expect(sheet).toHaveAttribute('data-height', 'peek');
  const start = await middleOfMap(page);
  await page.getByRole('button', { name: 'Move', exact: true }).tap();
  await expect(sheet).toHaveAttribute('data-height', 'peek');
  await expect(page.getByTestId('plan-text')).toContainText('light hexes');

  // A real touch drag from the unit. Playwright has no touch drag, so Chromium gets the events.
  const touch = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
    touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  await send('touchStart', start.x, start.y);
  for (let step = 1; step <= 6; step++) await send('touchMove', start.x - 24 * step, start.y);
  // The preview follows the finger before the finger goes up.
  await expect(page.getByTestId('plan-text')).toContainText('arrives on day');
  await expect(page.getByRole('button', { name: 'Confirm' })).toBeDisabled();
  await send('touchEnd', 0, 0);
  await page.getByRole('button', { name: 'Confirm' }).tap();
  await expect(orderBar(page)).toContainText('Moves to');
  await expect(sheet).toHaveAttribute('data-height', 'peek');
  // The map stays visible: the low sheet covers less than a third of the screen.
  expect((await sheet.boundingBox())!.height).toBeLessThan(844 / 3);
});

test('draft orders stay after a reload, and undo and delete work', async ({ page }) => {
  await newHotSeatGame(page, 2, 'm3-frontier');
  await selectUnit(page, AXIS_INFANTRY);
  await moveByKeyboard(page, ['ArrowLeft', 'ArrowLeft']);
  await page.getByLabel('Posture').selectOption({ label: 'Screen' });
  await page.reload();
  await mapReady(page);
  if (isPhone(page)) await page.getByRole('tab', { name: 'Orders' }).click();
  const lines = page.getByTestId('order-line');
  await expect(lines).toHaveCount(2);
  await expect(lines.first()).toContainText(AXIS_INFANTRY);
  await expect(lines.first()).toContainText('legal');
  await expect(page.getByTestId('idle-count')).toContainText('14 of 15 units');
  await page
    .getByRole('button', { name: /^Delete the order/ })
    .first()
    .click();
  await expect(lines).toHaveCount(1);
});

test('three players give orders for 3 turns by links and get the same position', async ({
  browser,
}, testInfo) => {
  testInfo.setTimeout(240_000);
  const { pages, errors } = await startMailGame(browser, testInfo, 'm3-frontier');
  const units = [AXIS_INFANTRY, ALLIED_TANKS, ALLIED_INFANTRY];
  const dates = [/^16 Sep/, /^23 Sep/, /^30 Sep/];
  const all = new Set<string>();
  for (const [turn, date] of dates.entries()) {
    await exchange(pages, async (page) => {
      const seat = pages.indexOf(page);
      // The unit of seat 3 goes to the east and back. The sea is next to its second hex.
      const key = seat === 0 || (seat === 2 && turn === 1) ? 'ArrowLeft' : 'ArrowRight';
      await selectUnit(page, units[seat]!);
      await moveByKeyboard(page, [key]);
      await sealOrders(page);
    });
    await exchange(pages, postOpened);
    const codes = new Set<string>();
    for (const page of pages) {
      await expect(page.getByTestId('date')).toHaveText(date);
      codes.add(await positionCode(page));
    }
    expect(codes.size, `turn ${turn + 1}`).toBe(1);
    all.add([...codes][0]!);
  }
  expect(all.size).toBe(3);
  // The unit made one step in each turn.
  const [axis, armour] = pages;
  await selectUnit(axis, AXIS_INFANTRY);
  await openUnitPanel(axis);
  await expect(hexOf(axis)).toHaveText('Hex 149.80');

  // Fog of war: the page of one side has no word about a hidden unit of the other side.
  for (const [page, hidden] of [
    [axis, 'Allied'],
    [armour, 'Axis Tank'],
  ] as const) {
    if (isPhone(page)) await page.getByRole('tab', { name: 'Formation' }).click();
    // The seat list names commands of both sides, for example "Allied Corps Command".
    expect(await page.locator('.game').innerHTML()).not.toMatch(
      new RegExp(`${hidden}[^<"]*Battalion`),
    );
    expect(await page.locator('[data-unit]').count()).toBe(15);
    const ids = await page
      .locator('[data-unit]')
      .evaluateAll((rows) => rows.map((row) => Number(row.getAttribute('data-unit'))));
    expect(ids.every((id) => (page === axis ? id < 100 : id > 100))).toBe(true);
  }
  expect(errors).toEqual([]);
  for (const page of pages) await page.context().close();
});

test('the commander writes orders for an absent player, and the other commander agrees', async ({
  browser,
}, testInfo) => {
  test.slow();
  const { pages, errors } = await startMailGame(browser, testInfo, 'm3-frontier');
  const [axis, allies] = pages;
  const players = [axis, allies];
  await exchange(players, sealOrders);

  // The waiting time is 2 days. The clock of the devices goes on by 3 days.
  const later = new Date(Date.now() + 3 * 24 * 3_600_000);
  await allies.getByRole('tab', { name: /^Mail/ }).click();
  await allies.getByRole('button', { name: 'Is seat 3 absent?' }).click();
  await expect(allies.getByTestId('wait-note')).toContainText('You can act from');
  await expect(allies.getByRole('button', { name: 'Write orders for seat 3' })).toBeDisabled();
  for (const page of players) {
    await page.clock.setSystemTime(later);
    await page.reload();
    await mapReady(page);
  }

  await allies.getByRole('button', { name: 'Is seat 3 absent?' }).click();
  await expect(allies.getByRole('dialog')).toContainText('Seat 1, before that seat opens');
  await allies.getByRole('button', { name: 'Write orders for seat 3' }).click();
  await expect(allies.getByTestId('writing').first()).toContainText('seat 3');
  await selectUnit(allies, ALLIED_INFANTRY);
  await moveByKeyboard(allies, ['ArrowRight']);
  if (isPhone(allies)) await allies.getByRole('tab', { name: 'Orders' }).click();
  await allies.getByRole('button', { name: 'Post the orders' }).first().click();
  await expect(allies.getByTestId('seal-summary')).toContainText('1 move');
  await allies.getByRole('dialog').getByRole('button', { name: 'Post the orders' }).click();
  const proxy = await takeLink(allies);

  await readLinks(axis, [proxy]);
  await axis.getByRole('button', { name: 'Answer a request' }).first().click();
  const request = axis.getByTestId('requests');
  await expect(request).toContainText('orders that it wrote for seat 3');
  await request.getByRole('button', { name: 'Agree' }).click();
  // The consent and the opened orders of seat 1 go out in one link.
  await readLinks(allies, [await takeLink(axis)]);
  await postOpened(allies);
  await readLinks(axis, [await takeLink(allies)]);

  const codes = new Set<string>();
  for (const page of players) {
    await expect(page.getByTestId('date')).toHaveText(/^16 Sep/);
    codes.add(await positionCode(page));
  }
  expect(codes.size).toBe(1);
  await selectUnit(allies, ALLIED_INFANTRY);
  await expect(orderBar(allies)).toContainText('Seat 3 commands this unit');
  await openUnitPanel(allies);
  await expect(hexOf(allies)).toHaveText('Hex 161.82');
  expect(errors).toEqual([]);
  for (const page of pages) await page.context().close();
});

test('a new player takes the seat of a player who stopped', async ({ browser }, testInfo) => {
  test.slow();
  const { pages, errors } = await startMailGame(browser, testInfo, 'm3-frontier');
  const [axis, allies] = pages;
  await axis.getByRole('tab', { name: /^Mail/ }).click();
  await axis.getByRole('button', { name: 'Full log' }).click();
  const log = await takeLink(axis);

  const context = await browser.newContext(contextOptions(testInfo));
  await allowClipboard(context);
  const newcomer = await context.newPage();
  const newcomerErrors = watchErrors(newcomer);
  await readLinks(newcomer, [log]);
  // A device with no seat sees no unit of a side.
  expect(await newcomer.locator('[data-unit]').count()).toBe(0);
  await newcomer.getByRole('tab', { name: /^Mail/ }).click();
  await newcomer.getByLabel('Seat', { exact: true }).selectOption({ label: 'Seat 3: Player 3' });
  await newcomer.getByLabel('Your name').fill('Dora');
  await newcomer.getByRole('button', { name: 'Ask for seat 3' }).click();
  const request = await takeLink(newcomer);

  await openLink(axis, request);
  await openGame(axis);
  await mapReady(axis);
  await axis.getByRole('tab', { name: /^Mail/ }).click();
  await axis.getByRole('button', { name: 'Propose Dora' }).click();
  // The proposal and the consent of the commander who proposes go out in one link.
  const proposal = await takeLink(axis);
  await readLinks(allies, [request, proposal]);
  await allies.getByRole('tab', { name: /^Mail/ }).click();
  await allies.getByRole('button', { name: 'Agree' }).click();
  const consent = await takeLink(allies);
  await readLinks(axis, [consent]);
  await readLinks(newcomer, [proposal, consent]);
  await selectUnit(newcomer, ALLIED_INFANTRY);
  await expect(newcomer.getByRole('button', { name: 'Move', exact: true })).toBeVisible();

  const players = [axis, allies, newcomer];
  await exchange(players, sealOrders);
  await exchange(players, postOpened);
  const codes = new Set<string>();
  for (const page of players) codes.add(await positionCode(page));
  expect(codes.size).toBe(1);
  expect([...errors, ...newcomerErrors]).toEqual([]);
  await context.close();
  for (const page of pages) await page.context().close();
});

test('the scenario ends with a result, and the units take no more orders', async ({ page }) => {
  test.slow();
  await newHotSeatGame(page, 2);
  for (let window = 1; window <= 4; window++) {
    if (window > 1) await page.getByRole('button', { name: 'I play seat 1' }).click();
    await sealOrders(page);
    await page.getByRole('button', { name: 'I play seat 2' }).click();
    await sealOrders(page);
  }
  const result = page.getByRole('dialog', { name: 'The scenario is over' });
  await expect(result.getByTestId('end-date')).toContainText('7 October 1940');
  await expect(result.getByTestId('end-seats')).toContainText('Own orders in 4 windows');
  await expect(result.getByTestId('end-seats')).toContainText('8 units on the map');
  await result.getByRole('button', { name: 'Look at the map' }).click();
  await expect(page.getByRole('button', { name: /^Seal orders/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the result' }).first().click();
  await expect(result).toBeVisible();
});

test('a commander-in-chief gives a formation away and declares a battle week', async ({ page }) => {
  test.slow();
  await newHotSeatGame(page, 3, 'm3-frontier');
  await sealOrders(page);
  await page.getByRole('button', { name: 'I play seat 2' }).click();
  if (isPhone(page)) await page.getByRole('tab', { name: 'Orders' }).click();
  await page.getByRole('button', { name: 'Command', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Commander-in-chief' });
  await dialog.getByRole('button', { name: 'Declare a battle week' }).click();
  const list = dialog.getByLabel('Formation', { exact: true });
  const name = '1st Allied Division (test)';
  const option = list.locator('option', { hasText: name });
  // Seat 3 holds the division at the start.
  await expect(option).toHaveText(/seat 3/);
  const to = 2;
  await list.selectOption({ label: `${name}, division (seat 3)` });
  await dialog.getByLabel('New seat').selectOption({ label: `Seat ${to}` });
  await dialog.getByRole('button', { name: 'Add the transfer' }).click();
  await expect(dialog).toContainText(`${name} goes to Seat ${to}`);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await sealOrders(page);
  await page.getByRole('button', { name: 'I play seat 3' }).click();
  await sealOrders(page);

  // The week after it has 3 windows, and the first one has 2 days.
  await page.getByRole('button', { name: 'I play seat 1' }).click();
  await sealOrders(page);
  await page.getByRole('button', { name: `I play seat 2` }).click();
  await expect(page.getByTestId('date')).toHaveText(/^16 Sep/);
  if (isPhone(page)) await page.getByRole('tab', { name: 'Orders' }).click();
  await page.getByRole('button', { name: 'Command', exact: true }).click();
  await expect(dialog).toContainText('only in the last window of a week');
  await expect(list.locator('option', { hasText: name })).toHaveText(new RegExp(`seat ${to}`));
});

test('a key press during the flight to a unit starts from the unit', async ({ page }) => {
  await newHotSeatGame(page, 2, 'm3-frontier');
  await page.locator('canvas.map').focus();
  // The map goes away from the unit first.
  for (let press = 0; press < 30; press++) await page.keyboard.press('ArrowRight');
  await selectUnit(page, AXIS_INFANTRY);
  await moveByKeyboard(page, ['ArrowLeft']);
  await expect(orderBar(page)).toContainText('Moves to hex 151.80');
});
