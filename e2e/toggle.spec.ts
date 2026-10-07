// P3 DoD: the level-toggle control in the Workspace switches the scenario
// BEFORE the run — the A3 lesson (levels.md § A3 `ports-adapters`): swapping
// PostgresAdapter for InMemoryAdapter without editing domain blocks. The base
// snapshot is the authored trap (dependency-rule fails); the variant wins.
//
// Canvas geometry contract (packages/ui): block rect is 120×48 with top-left
// at the scenario (x, y); a click at the rect center selects the block and the
// Inspector renders `id · type` (no language profile active).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

async function openLevel(page: Page, levelId: string): Promise<void> {
  await page.goto('/');
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator(canvas)).toBeVisible();
}

/** Clicks the center of the block rect at scenario top-left (x, y). `dy` lifts
 * the point off horizontal wires (a click within ~6px of a segment selects the
 * edge — the variant's e2 runs through the block center at y+24). */
async function selectBlock(page: Page, x: number, y: number, dy = 24): Promise<void> {
  await page.locator(canvas).click({ position: { x: x + 60, y: y + dy } });
}

async function expectSelected(page: Page, text: string): Promise<void> {
  await expect(page.locator('[data-testid="inspector-block"]')).toHaveText(text);
}

/** Waits until the Pixi layer reflects the switched scenario (no click/render race). */
async function expectCanvasSynced(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const w = window as { __praxis?: { blocksOrder(): string[]; renderedBlocks(): number } };
    const p = w.__praxis;
    return !!p && p.renderedBlocks() === p.blocksOrder().length;
  }, undefined, { timeout: 5000 });
}

test.describe('level toggle (P3)', () => {
  test('the toggle swaps the adapter without editing the domain blocks', async ({ page }) => {
    await openLevel(page, 'ports-adapters');
    // base snapshot ("as authored"): PostgresAdapter over a database
    await selectBlock(page, 800, 200);
    await expectSelected(page, 'db · database');
    await selectBlock(page, 560, 200);
    await expectSelected(page, 'pg · adapter');
    // flip the variant: the InMemoryAdapter materializes in the adapter slot,
    // the database leaves with the old binding
    await page.selectOption('[data-testid="toggle-select"]', 'in-memory');
    await expect(page.locator('[data-testid="toggle-select"]')).toHaveValue('in-memory');
    await expectCanvasSynced(page);
    await selectBlock(page, 560, 200, 10); // (620,210): inside mem, 14px off the e1/e2 wires at y=224
    await expectSelected(page, 'mem · adapter');
    await selectBlock(page, 800, 200); // empty spot now — click just deselects
    await expect(page.locator('[data-testid="inspector-block"]')).toHaveCount(0);
    // the domain side is untouched: the same source block is still there
    await selectBlock(page, 80, 200);
    await expectSelected(page, 'src · source');
    // switching back restores the authored snapshot
    await page.selectOption('[data-testid="toggle-select"]', '');
    await expectCanvasSynced(page);
    await selectBlock(page, 800, 200);
    await expectSelected(page, 'db · database');
  });

  test('base is the trap, the variant wins (the toggle is a snapshot, not a mode)', async ({ page }) => {
    await openLevel(page, 'ports-adapters');
    await page.click('[data-testid="run-btn"]');
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
    // the authored trap: dependency-rule violated, both edges listed (mc-26)
    await expect(page.locator('[data-testid="check-violation-edge"]')).toHaveCount(2);
    await expect(page.locator('[data-testid="level-complete"]')).toHaveCount(0);
    // flip the variant and win: same seed, different snapshot
    await page.selectOption('[data-testid="toggle-select"]', 'in-memory');
    await page.click('[data-testid="run-btn"]');
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
    // task 71: the computed win is counted only after watching/confirming it
    await page.locator('[data-testid="confirm-result"]').click({ timeout: 30_000 }).catch(() => {});
    await expect(page.locator('[data-testid="level-complete"]')).toBeVisible();
  });
});
