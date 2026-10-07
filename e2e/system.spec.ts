// Task 17 DoD — system mode: switching mode changes the level list and the
// palette without a page reload, the chosen mode is saved in the scenario,
// the three system demo scenarios win as authored, and the run inspector
// features the mode metrics (saturation, queue depth, breaker state).
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

async function openLevel(page: Page, levelId: string): Promise<void> {
  await page.goto('/');
  // mc-44: goto restores the persisted route — leave the workspace if open
  const back = page.locator('[data-testid="back"]');
  if (await back.isVisible()) await back.click();
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator(canvas)).toBeVisible();
}

test.describe('system mode (Task 17)', () => {
  test('mode switch changes the level list and the palette without a reload', async ({ page }) => {
    await page.goto('/');
    // default (all modes): the R-track levels are listed
    await expect(page.locator('[data-testid="level-sequential-processing"]')).toBeVisible();

    // switching to system swaps the available level list in place — no reload
    await page.selectOption('[data-testid="mode-filter"]', 'system');
    await expect(page.locator('[data-testid="track-system-design"]')).toBeVisible();
    await expect(page.locator('[data-testid="level-load-balancing"]')).toBeVisible();
    await expect(page.locator('[data-testid="level-cache-heat"]')).toBeVisible();
    await expect(page.locator('[data-testid="level-circuit-breaker-trip"]')).toBeVisible();
    await expect(page.locator('[data-testid="level-sequential-processing"]')).toBeHidden();
    await expect(page.locator('[data-testid="level-event-loop"]')).toBeHidden();

    // the chosen mode carries into the sandbox: the palette shows the system
    // blocks + transport (mode → categories table, data-model § 6 rule 6)
    await page.click('[data-testid="sandbox-card"]');
    await expect(page.locator(canvas)).toBeVisible();
    for (const id of ['load-balancer', 'cache', 'database', 'circuit-breaker', 'rate-limiter', 'queue']) {
      await expect(page.locator(`[data-testid="palette-${id}"]`)).toBeVisible();
    }
    await expect(page.locator('[data-testid="palette-bounded-context"]')).toBeHidden();
    await expect(page.locator('[data-testid="palette-event-loop"]')).toBeHidden();

    // switching mode in the editor re-filters the palette and is saved in the scenario
    await page.selectOption('[data-testid="mode-select"]', 'ddd');
    await expect(page.locator('[data-testid="palette-bounded-context"]')).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="sandbox-export"]'),
    ]);
    expect(readFileSync((await download.path())!, 'utf8')).toMatch(/mode: ddd/);
  });

  test('the three system demo scenarios run and win as authored', async ({ page }) => {
    for (const id of ['load-balancing', 'cache-heat', 'circuit-breaker-trip']) {
      await openLevel(page, id);
      await page.click('[data-testid="run-btn"]');
      // task 71: confirm the computed win (it is counted only after
      // watching/confirming — see win-credit.spec.ts)
      await page.locator('[data-testid="confirm-result"]').click({ timeout: 30_000 }).catch(() => {});
      await expect(page.locator('[data-testid="level-complete"]')).toBeVisible();
      await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
      const objectives = page.locator('[data-testid^="objective-"]');
      const count = await objectives.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        await expect(objectives.nth(i)).toHaveAttribute('data-satisfied', 'true');
      }
    }
  });

  test('run inspector features the mode metrics: saturation, queue depth, breaker state', async ({ page }) => {
    await openLevel(page, 'circuit-breaker-trip');
    await page.click('[data-testid="run-btn"]');
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
    // saturation + queue depth render as numbers from the core 17
    await expect(page.locator('[data-testid="run-metric-saturation"] .chip-value')).toHaveText(/^-?[\d.]+$/);
    await expect(page.locator('[data-testid="run-metric-queue-depth"] .chip-value')).toHaveText(/^-?[\d.]+$/);
    // breaker state is derived from the run log: the breaker tripped during the
    // outage and closed again after the dependency recovered
    const breaker = page.locator('[data-testid="run-metric-breaker-state"]');
    await expect(breaker).toContainText('brk: closed');
    await expect(breaker).toContainText(/trips: [1-9]/);
  });
});
