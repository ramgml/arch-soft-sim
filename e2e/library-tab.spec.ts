// task 83 #1 — the Library's Community tab used to live in a local useState
// (Library.tsx) and reset on every glossary/workspace trip and reload, while
// every other pref persisted. The tab is a store pref now (praxis.prefs.v1),
// so it survives navigation churn and comes back after a reload.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

/** Publish a minimal VALID sandbox scenario so the Community tab has an item
 *  to open — opening replays the share-link mechanism, which validates the
 *  snapshot (port-arity: the source needs its outgoing edge). */
async function publishScenario(page: Page): Promise<void> {
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="palette-source"]');
  await page.click('[data-testid="palette-sink"]');
  // grid slots: source (80,440), sink (230,440) — wire source.out → sink.in
  await page.locator(canvas).click({ position: { x: 200, y: 464 } });
  await page.locator(canvas).click({ position: { x: 230, y: 464 } });
  await page.fill('[data-testid="publish-title"]', `Library tab e2e ${Date.now()}`);
  await page.click('[data-testid="publish-btn"]');
  await expect(page.locator('[data-testid="publish-note"]')).toContainText('published', { timeout: 20_000 });
}

test('the Community tab survives navigation round trips and a reload', async ({ page }) => {
  await page.goto('/');
  await publishScenario(page);

  // the Library lists the published item in the Community tab
  await page.click('[data-testid="back"]');
  await page.click('[data-testid="tab-community"]');
  await expect(page.locator('[data-testid="community-panel"]')).toBeVisible();
  await expect(page.locator('[data-testid="community-item"]').first()).toBeVisible({ timeout: 20_000 });

  // the active tab is persisted as a pref (praxis.prefs.v1)
  const storedTab = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('praxis.prefs.v1') ?? '{}').libraryTab ?? null);
  expect(await storedTab()).toBe('community');

  // a reload restores the same tab from the prefs record
  await page.reload();
  await expect(page.locator('[data-testid="community-panel"]')).toBeVisible();
  await expect(page.locator('[data-testid="tab-library"]')).not.toHaveClass(/storm-on/);
  expect(await storedTab()).toBe('community');

  // glossary round trip (the Library unmounts and remounts) keeps the tab too
  await page.click('[data-testid="open-glossary"]');
  await expect(page.locator('[data-testid="glossary-view"]')).toBeVisible();
  await page.click('[data-testid="glossary-back"]');
  await expect(page.locator('[data-testid="community-panel"]')).toBeVisible();

  // workspace round trip: opening a community item and coming back keeps it
  await page.locator('[data-testid="community-open"]').first().click();
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="back"]');
  await expect(page.locator('[data-testid="community-panel"]')).toBeVisible();
  expect(await storedTab()).toBe('community');
});
