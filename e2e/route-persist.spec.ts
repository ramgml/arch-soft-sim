// mc-44 — a reload restores the persisted route: a level session survives
// page.reload() (previously the SPA reset to the Library); the sandbox keeps
// its placed blocks without a re-click; a share link still owns the location.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

const scenarioBlocks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __praxis: { scenarioBlocks: () => number } }).__praxis.scenarioBlocks());

test('reload keeps the open level', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-sequential-processing"]');
  await expect(page.locator(canvas)).toBeVisible();
  expect(await scenarioBlocks(page)).toBe(3); // R1: source, worker-pool, sink
  await page.reload();
  await expect(page.locator(canvas)).toBeVisible();
  expect(await scenarioBlocks(page)).toBe(3); // same level, no Library detour
});

test('reload keeps the sandbox and its placed blocks', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="palette-worker-pool"]');
  expect(await scenarioBlocks(page)).toBe(1);
  await page.reload();
  await expect(page.locator(canvas)).toBeVisible();
  expect(await scenarioBlocks(page)).toBe(1); // sandbox autosave + restored route, no re-click
});

test('a share link owns the location across reloads', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="share-btn"]');
  const link = await page.getByTestId('share-link').inputValue();
  expect(link).toContain('#s=');
  await page.goto(link);
  await expect(page.locator(canvas)).toBeVisible();
  await page.reload(); // route persistence must not hijack the shared route
  await expect(page.locator(canvas)).toBeVisible();
});
