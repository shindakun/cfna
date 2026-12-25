import { expect } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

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

export async function newHotSeatGame(page: Page, seats: number): Promise<void> {
  await page.goto('/cfna/#/new');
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

export async function openGame(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Open the game' }).click();
}

export async function allowClipboard(context: BrowserContext): Promise<void> {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
}
