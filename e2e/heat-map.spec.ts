// mc-62 DoD: heat map — "see the bottleneck" on the diagram. An overloaded
// worker gets a hot fill after enabling the toggle; disabling restores the
// base look; selection and drag keep working (presentation only).
//
// Canvas geometry contract: block rect 120×48, top-left at scenario (x, y);
// sequential-processing blocks: src (80, 200), w (400, 200), snk (720, 200).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

async function openLevel(page: Page, levelId: string): Promise<void> {
  await page.goto('/');
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator(canvas)).toBeVisible();
}

async function heat(page: Page): Promise<Record<string, number> | null> {
  return page.evaluate(() => (window as { __praxis?: { heat?: () => Record<string, number> | null } }).__praxis?.heat?.() ?? null);
}

test.describe('heat map (mc-62)', () => {
  test('overloaded worker goes hot after the toggle; off restores the base look', async ({ page }) => {
    await openLevel(page, 'sequential-processing');
    // default off: no overlay, no legend
    expect(await heat(page)).toBeNull();
    await expect(page.locator('[data-testid="heat-legend"]')).toHaveCount(0);

    await page.click('[data-testid="run-btn"]');
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');

    await page.click('[data-testid="heat-toggle"]');
    await expect(page.locator('[data-testid="heat-legend"]')).toBeVisible();
    const map = await heat(page);
    expect(map).not.toBeNull();
    // the single worker is saturated: 1000 × 100 ms of work over ~100 s of
    // simulation — hot by any threshold; source/sink never start a task and
    // must stay out of the map (base look)
    expect(map!['w']).toBeGreaterThan(0.9);
    expect(map!['src']).toBeUndefined();
    expect(map!['snk']).toBeUndefined();

    await page.click('[data-testid="heat-toggle"]');
    await expect(page.locator('[data-testid="heat-legend"]')).toHaveCount(0);
    expect(await heat(page)).toBeNull();
  });

  test('selection and drag keep working with the overlay on', async ({ page }) => {
    await openLevel(page, 'sequential-processing');
    await page.click('[data-testid="run-btn"]');
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
    await page.click('[data-testid="heat-toggle"]');
    await expect(page.locator('[data-testid="heat-legend"]')).toBeVisible();

    // select the worker block (center of w at 400,200 → 460,224)
    const box = (await page.locator(canvas).boundingBox())!;
    await page.mouse.click(box.x + 460, box.y + 224);
    let selection = await page.evaluate(() => (window as { __praxis?: { selection?: () => { kind: string; id: string } | null } }).__praxis?.selection?.() ?? null);
    expect(selection).toEqual({ kind: 'block', id: 'w' });

    // drag it by +40 px and release — still selected, scenario intact
    await page.mouse.move(box.x + 460, box.y + 224);
    await page.mouse.down();
    await page.mouse.move(box.x + 500, box.y + 224, { steps: 4 });
    await page.mouse.up();
    selection = await page.evaluate(() => (window as { __praxis?: { selection?: () => { kind: string; id: string } | null } }).__praxis?.selection?.() ?? null);
    expect(selection).toEqual({ kind: 'block', id: 'w' });
    const pos = await page.evaluate(() => (window as { __praxis?: { blockPos?: (id: string) => { x: number; y: number } | null } }).__praxis?.blockPos?.('w') ?? null);
    expect(pos!.x).toBe(440);
    const count = await page.evaluate(() => (window as { __praxis?: { scenarioBlocks?: () => number } }).__praxis?.scenarioBlocks?.() ?? 0);
    expect(count).toBe(3);
  });
});
