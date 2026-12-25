import { expect } from '@playwright/test';
import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test';

/** Steps that more than one test uses. All of them go through the screens. */

export async function noSideScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
}

/** Collects the errors of the page. A test checks the list at its end. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

export const mapReady = (page: Page): Promise<void> =>
  expect(page.locator('canvas.map')).toHaveAttribute('data-ready', 'yes', { timeout: 30_000 });

/** The map stands still. A slow machine needs more than the normal time for a flight to a unit. */
export const mapStill = (page: Page): Promise<void> =>
  expect(page.locator('canvas.map')).not.toHaveAttribute('data-flight', 'yes', { timeout: 30_000 });

/** `test` is the small invented map. `m3-frontier` is the real map. */
export type ScenarioId = 'test' | 'm3-frontier';

export async function newHotSeatGame(
  page: Page,
  seats: number,
  scenario: ScenarioId = 'test',
): Promise<void> {
  await page.goto('/cfna/#/new');
  await page.getByLabel('Scenario').selectOption(scenario);
  await page.getByLabel('Game name').fill('Hot-seat');
  await page.getByText('On this device', { exact: true }).click();
  await page.getByRole('radio', { name: String(seats), exact: true }).check();
  await page.getByRole('button', { name: 'Start the game' }).click();
  await mapReady(page);
}

/** Reads the link in the open dialog, copies it with the button, and closes the dialog. */
export async function takeLink(page: Page): Promise<string> {
  const link = await page.getByTestId('share-link').inputValue();
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText('The link is on the clipboard.')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  return link;
}

/** Opens a link in the address bar, as a tap in a mail program does. */
export async function openLink(page: Page, link: string): Promise<void> {
  await page.goto(link);
  const result = page.getByTestId('intake-result');
  await expect(result).toBeVisible();
  await expect(result.getByRole('link', { name: 'Open the game' })).toBeVisible();
}

export const isPhone = (page: Page): boolean => page.viewportSize()!.width < 720;

export const orderBar = (page: Page) => page.getByTestId('order-bar');

/** Selects a unit in the formation list. The phone goes back to the map. */
export async function selectUnit(page: Page, name: string): Promise<void> {
  if (isPhone(page)) await page.getByRole('tab', { name: 'Formation' }).click();
  await page.getByRole('button', { name }).first().click();
  await expect(orderBar(page)).toContainText(name);
}

/** Gives a move with the keyboard only, from the selected unit. The keys move the map cursor. */
export async function moveByKeyboard(page: Page, keys: readonly string[]): Promise<void> {
  const canvas = page.locator('canvas.map');
  await canvas.focus();
  await page.keyboard.press('g');
  await expect(page.getByTestId('plan-text')).toBeVisible();
  for (const key of keys) await page.keyboard.press(key);
  await expect(page.getByTestId('plan-text')).toContainText('arrives on day');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Confirm' })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(orderBar(page)).toContainText('Moves to');
}

/** Presses the button of the next step, reads the summary, and seals. */
export async function sealOrders(page: Page): Promise<void> {
  const sheet = page.locator('.sheet');
  // A selected unit has the place of the next step on the phone. The orders tab always has it.
  if (isPhone(page)) {
    await page.getByRole('tab', { name: 'Orders' }).click();
    await expect(sheet).not.toHaveAttribute('data-height', 'peek');
  }
  await page
    .getByRole('button', { name: /^Seal orders/ })
    .first()
    .click();
  await expect(page.getByTestId('seal-summary')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Seal orders' }).click();
}

/** The options of the project for a context that a test makes itself. */
export function contextOptions(testInfo: TestInfo) {
  const { baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } =
    testInfo.project.use;
  return {
    ...(baseURL !== undefined && { baseURL }),
    ...(viewport !== undefined && { viewport }),
    ...(userAgent !== undefined && { userAgent }),
    ...(deviceScaleFactor !== undefined && { deviceScaleFactor }),
    ...(isMobile !== undefined && { isMobile }),
    ...(hasTouch !== undefined && { hasTouch }),
  };
}

export interface MailGame {
  /** One page for each player. Each page has its own browser context. */
  readonly pages: readonly [Page, Page, Page];
  readonly errors: string[];
}

/** Starts a mail game with 3 players. All messages go through links. */
export async function startMailGame(
  browser: Browser,
  testInfo: TestInfo,
  scenario: ScenarioId,
): Promise<MailGame> {
  const pages: Page[] = [];
  const errors: string[] = [];
  for (let player = 0; player < 3; player++) {
    const context = await browser.newContext(contextOptions(testInfo));
    await allowClipboard(context);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    pages.push(page);
  }
  const [host, ...guests] = pages as [Page, Page, Page];
  await host.goto('/cfna/#/new');
  await host.getByLabel('Game name').fill('By mail');
  await host.getByLabel('Scenario').selectOption(scenario);
  await host.getByRole('radio', { name: '3', exact: true }).check();
  await host.getByLabel('Your name').fill('Ada');
  await host.getByRole('button', { name: 'Make the game' }).click();
  await host.getByRole('button', { name: 'Post the invite' }).click();
  const invite = await takeLink(host);
  for (const [at, page] of guests.entries()) {
    await openLink(page, invite);
    await openGame(page);
    await page.getByLabel('Your name').fill(`Player ${at + 2}`);
    await page.getByRole('radio', { name: new RegExp(`Seat ${at + 2}`) }).check();
    await page.getByRole('button', { name: `Take seat ${at + 2}` }).click();
    await openLink(host, await takeLink(page));
  }
  await openGame(host);
  await host.getByRole('button', { name: 'Start the game' }).click();
  await host.getByRole('button', { name: 'Post the roster' }).first().click();
  const roster = await takeLink(host);
  await mapReady(host);
  for (const page of guests) {
    await openLink(page, roster);
    await openGame(page);
    await mapReady(page);
  }
  return { pages: pages as [Page, Page, Page], errors };
}

/** Opens links in one page and goes back to the map. */
export async function readLinks(page: Page, links: readonly string[]): Promise<void> {
  if (links.length === 0) return;
  for (const link of links) await openLink(page, link);
  await openGame(page);
  await mapReady(page);
}

/** Each page posts one message. Then each page opens the messages of the others. */
export async function exchange(
  pages: readonly Page[],
  post: (page: Page) => Promise<void>,
): Promise<void> {
  const links: string[] = [];
  for (const page of pages) {
    await post(page);
    links.push(await takeLink(page));
  }
  for (const [reader, page] of pages.entries()) {
    await readLinks(
      page,
      links.filter((_, writer) => writer !== reader),
    );
  }
}

export async function postOpened(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Post opened orders' }).first().click();
}

export async function positionCode(page: Page): Promise<string> {
  await page.getByRole('tab', { name: /^Mail/ }).click();
  const code = await page.getByTestId('state-hash').innerText();
  expect(code).toMatch(/^([0-9a-f]{4} ?){4}$/);
  await page.goBack();
  await mapReady(page);
  return code;
}

export async function openGame(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Open the game' }).click();
}

export async function allowClipboard(context: BrowserContext): Promise<void> {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
}
