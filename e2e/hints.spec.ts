// mc-39 — educational hints surface in the UI: palette buttons carry the
// catalog doc/docRu pair as their tooltip; selecting a placed block shows the
// block hint and the catalog parameter reference in the Inspector.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  await page.locator(canvas).click({ position: { x, y } });
}

test('palette tooltip carries the catalog hint pair (EN + RU)', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  const title = await page.getByTestId('palette-worker-pool').getAttribute('title');
  expect(title).toContain('Fixed pool of workers');
  expect(title).toContain('Пул фиксированного числа воркеров');
});

test('selecting a placed block shows its hint and parameter controls', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="palette-worker-pool"]');
  // the new block lands at the first grid slot; click its body to select
  await clickPoint(page, 140, 464);
  await expect(page.getByTestId('inspector-block-doc')).toContainText('Fixed pool of workers');
  await expect(page.getByTestId('inspector-block-doc')).toContainText('Пул фиксированного числа воркеров');
  // sandbox: editable catalog controls with the hint pair as row tooltip
  await expect(page.getByTestId('inspector-block-params')).toContainText('workers');
  await expect(page.getByTestId('block-param-workers')).toHaveAttribute('title', /Число воркеров в пуле/);
});
