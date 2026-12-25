import { expect, test } from '@playwright/test';
import { noSideScroll, watchErrors } from './steps';

test('the home screen shows the title and the version, and loads no map code', async ({ page }) => {
  const errors = watchErrors(page);
  const files: string[] = [];
  page.on('request', (request) => files.push(request.url()));
  await page.goto('/cfna/');

  await expect(page.getByRole('heading', { name: 'A Call for North Africa' })).toBeVisible();
  await expect(page.getByTestId('build-version')).toHaveText(/^\d+\.\d+\.\d+\+\w+$/);
  await expect(page.getByText('This device holds no games.')).toBeVisible();
  await noSideScroll(page);
  // The service worker loads all files later. Its requests are not requests of the page.
  expect(files.filter((url) => /mapHost|engineHandler/.test(url))).toEqual([]);
  expect(errors).toEqual([]);
});

test('each screen fits a width of 360 px and shows its text', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 360, height: 740 });
  for (const [hash, title] of [
    ['#/new', 'New game'],
    ['#/open', 'Open a message'],
    ['#/settings', 'Settings'],
    ['#/credits', 'Credits'],
    ['#/about', 'About'],
  ] as const) {
    await page.goto(`/cfna/${hash}`);
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeFocused();
    await noSideScroll(page);
  }
  await page.goto('/cfna/#/credits');
  await expect(page.getByText(/GeoNames.*CC BY 4\.0\. Changed\./)).toBeVisible();
  await expect(page.getByText(/HYDE 3\.2\.1.*CC BY 3\.0/)).toBeVisible();
  await page.goto('/cfna/#/none');
  await expect(page.getByText('This address is not a page of the app.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the largest text size keeps the page inside the screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/cfna/#/settings');
  await page.getByLabel('Text size').selectOption('150');
  await expect(page.locator('html')).toHaveCSS('font-size', '24px');
  await noSideScroll(page);
  await page.reload();
  await expect(page.getByLabel('Text size')).toHaveValue('150');
  await page.goto('/cfna/#/new');
  await noSideScroll(page);
});

test('the app starts again with no network', async ({ page, context }) => {
  await page.goto('/cfna/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state))
    .toBe('activated');
  const scope = await page.evaluate(
    async () => (await navigator.serviceWorker.getRegistration())?.scope,
  );
  expect(new URL(scope!).pathname).toBe('/cfna/');

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'A Call for North Africa' })).toBeVisible();
  // The worker, the map code and the map files come from the cache too.
  await page.goto('/cfna/#/new');
  await page.getByLabel('Game name').fill('No network');
  await page.getByText('On this device', { exact: true }).click();
  await page.getByRole('button', { name: 'Start the game' }).click();
  await expect(page.locator('canvas.map')).toHaveAttribute('data-ready', 'yes', {
    timeout: 30_000,
  });
});
