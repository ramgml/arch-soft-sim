// mc-20 — language profile switcher: palette/canvas/inspector/log terms change
// reactively (no page reload), canvas hover tooltip names abstraction + term.
import { expect, test } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

test('profile switch changes terms without reload and shows abstraction tooltips', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // no-reload marker survives the switch (terms update reactively, § 9)
  await page.evaluate(() => {
    (window as { __noReload?: number }).__noReload = 1;
  });
  await expect(page.locator('[data-testid="palette-mutex"]')).toHaveText('mutex');

  await page.selectOption('[data-testid="profile-switch"]', 'python');
  await expect(page.locator('[data-testid="palette-mutex"]')).toHaveText('asyncio.Lock');
  await expect(page.locator('[data-testid="palette-worker-pool"]')).toHaveText('Task (asyncio)');
  expect(await page.evaluate(() => (window as { __noReload?: number }).__noReload)).toBe(1);

  // canvas block: unlabelled new block picks up the profile term; hovering it
  // shows the abstraction + term tooltip. Grid slot 1 (x=230) — slot 0 lies
  // under the palette column overlay (x<180).
  await page.click('[data-testid="palette-mutex"]');
  await page.click('[data-testid="palette-mutex"]');
  await page.mouse.move(290, 464); // center of the block at (230, 440)
  await expect(page.locator('[data-testid="block-tooltip"]')).toContainText('mutex — asyncio.Lock');
  await expect(page.locator('[data-testid="block-tooltip"]')).toContainText('cooperative, yields to the loop');

  // inspector: select the block → type id + term line
  await page.mouse.click(290, 464);
  await expect(page.locator('[data-testid="inspector-block"]')).toContainText('mutex-2 · mutex — asyncio.Lock');

  // back to raw ids
  await page.selectOption('[data-testid="profile-switch"]', '');
  await expect(page.locator('[data-testid="palette-mutex"]')).toHaveText('mutex');
});
