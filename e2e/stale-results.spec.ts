// task 79 — stale run results (DoD 1/3): the run output (win banner, metrics,
// objectives, heat) belongs to the scenario it was computed from. Any edit —
// blocks, edges, params, faults — marks those results STALE and drops the win
// celebration, so "Level complete" is never shown as current over an edited
// document:
//   1) after an edge edit the Level complete banner is gone (no confetti, no
//      confirm offer) and the surviving results carry the explicit stale marks;
//   2) block/param/fault edits mark the results stale the same way, and a
//      fresh run clears the mark.
// The worker computes in ~60 ms; the waits are dominated by the run-status
// expectations. Canvas geometry contract (see a-track.spec.ts): block rect
// 120×48, top-left at the scenario (x, y); ports in (x, y+24), out (x+120,
// y+24).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  const box = await page.locator(canvas).boundingBox();
  await page.mouse.click(box!.x + x, box!.y + y);
}

async function runToCompletion(page: Page): Promise<void> {
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
}

test('после правки ребра Level complete не показывается как актуальный', async ({ page }) => {
  // two full runs + a released win + editor gestures
  test.setTimeout(180_000);
  await page.goto('/');
  await page.click('[data-testid="level-sequential-processing"]');
  await expect(page.locator(canvas)).toBeVisible();
  await runToCompletion(page);

  // release the computed win explicitly — the celebration is on
  await page.click('[data-testid="confirm-result"]');
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible();
  await expect(page.locator('.confetti')).toHaveCount(1);
  await expect(page.locator('[data-testid="results-stale"]')).toHaveCount(0);

  // DoD 3: an edge edit (delete e1: src.out (200, 224) → w.in (400, 224)) puts
  // an edited scenario under the old result — the banner must not look current
  await clickPoint(page, 250, 224);
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-testid="level-complete"]')).toHaveCount(0);
  await expect(page.locator('.confetti')).toHaveCount(0);
  await expect(page.locator('[data-testid="win-computed"]')).toHaveCount(0);

  // DoD 1: the surviving results are explicitly marked stale, never presented
  // as current (banner + per-panel badges + data-stale marks)
  await expect(page.locator('[data-testid="results-stale"]')).toBeVisible();
  await expect(page.locator('[data-testid="objectives-stale"]')).toBeVisible();
  await expect(page.locator('[data-testid="metrics-stale"]')).toBeVisible();
  await expect(page.locator('[data-testid="run-status"]')).toHaveAttribute('data-stale', 'true');
  await expect(page.locator('[data-testid="result-kind"]')).toHaveAttribute('data-stale', 'true');
  await expect(page.locator('[data-testid="objectives"]')).toHaveAttribute('data-stale', 'true');

  // the stale result keeps showing what it measured — just not as current
  await expect(page.locator('[data-testid="objective-0"]')).toBeVisible();

  // restore the edge (undo) and rerun: the fresh result matches THIS document
  await page.keyboard.press('Control+z');
  await runToCompletion(page);
  await expect(page.locator('[data-testid="results-stale"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="objectives-stale"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="win-computed"]')).toBeVisible();
});

test('параметры, блоки и фолты помечают прогонные результаты устаревшими', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="palette-source"]');
  await page.click('[data-testid="palette-sink"]');
  await clickPoint(page, 200, 464); // source.out
  await clickPoint(page, 230, 464); // sink.in
  await page.selectOption('[data-testid="obj-metric"]', 'completed_tasks');
  await page.selectOption('[data-testid="obj-comparator"]', '>=');
  await page.fill('[data-testid="obj-threshold"]', '1');
  await page.click('[data-testid="obj-add-metric"]');
  await runToCompletion(page);
  await expect(page.locator('[data-testid="results-stale"]')).toHaveCount(0);

  // block param edit
  await clickPoint(page, 140, 464); // select source
  await page.fill('[data-testid="block-param-rate"]', '500');
  await expect(page.locator('[data-testid="results-stale"]')).toBeVisible();
  await expect(page.locator('[data-testid="metrics-stale"]')).toBeVisible();
  await runToCompletion(page);
  await expect(page.locator('[data-testid="results-stale"]')).toHaveCount(0);

  // fault edit
  await page.selectOption('[data-testid="fault-new-action"]', 'service-down');
  await page.selectOption('[data-testid="fault-new-target"]', 'source-1');
  await page.fill('[data-testid="fault-new-at"]', '1000000');
  await page.click('[data-testid="fault-add"]');
  await expect(page.locator('[data-testid="fault-row-0"]')).toBeVisible();
  await expect(page.locator('[data-testid="results-stale"]')).toBeVisible();
  await runToCompletion(page);
  await expect(page.locator('[data-testid="results-stale"]')).toHaveCount(0);

  // scenario parameter edit
  await page.fill('[data-testid="param-new-id"]', 'throughput');
  await page.click('[data-testid="param-add"]');
  await page.fill('[data-testid="param-throughput"]', '42');
  await expect(page.locator('[data-testid="results-stale"]')).toBeVisible();
  await runToCompletion(page);
  await expect(page.locator('[data-testid="results-stale"]')).toHaveCount(0);

  // block edit
  await page.click('[data-testid="palette-queue"]');
  await expect(page.locator('[data-testid="results-stale"]')).toBeVisible();
  await expect(page.locator('[data-testid="objectives-stale"]')).toBeVisible();
});
