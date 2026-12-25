import { expect, test } from '@playwright/test';

test('the page shows the title, the build version and the map canvas', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/cfna/');

  await expect(page.getByRole('heading', { name: 'A Call for North Africa' })).toBeVisible();
  await expect(page.getByTestId('build-version')).toHaveText(/^\d+\.\d+\.\d+\+\w+$/);

  const viewport = page.viewportSize();
  const box = await page.locator('canvas').boundingBox();
  expect(box).toEqual({ x: 0, y: 0, ...viewport });

  // The page does not scroll sideways.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);

  expect(errors).toEqual([]);
});
