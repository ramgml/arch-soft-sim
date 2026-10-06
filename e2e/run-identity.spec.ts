// Run identity (§ 8.3 run protocol) — engine messages carry the runId of the
// run that produced it, and a win is credited to the level captured at run()
// start, never to the level open when `run:end` is delivered:
//   1. run level A → open level B before the run ends → B is NOT marked solved
//      (it was never run) and A keeps the win; nothing of the orphaned run
//      paints into B's workspace;
//   2. run level A → back to the Library before the run ends → the win is not
//      lost.
// The worker's `run:start` is delayed via an init script (the engine runs in a
// Web Worker), so the navigation is deterministically mid-run — no timing race
// with a fast level.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';
const A = 'sequential-processing';
const B = 'worker-pool';

/** Delays every `run:start` posted to the engine worker by 1.5 s wall time. */
async function delayRunStart(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const native = window.Worker.prototype.postMessage;
    window.Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]): void {
      setTimeout(() => (native as (...a: unknown[]) => void).apply(this, args), 1500);
    };
  });
}

/** The local solved record (architecture § 7) the run:end win writes first. */
const solvedInStorage = (page: Page, levelId: string): Promise<boolean> =>
  page.evaluate((id) => {
    try {
      const doc = JSON.parse(localStorage.getItem('praxis.progress.v1') ?? '{}') as Record<
        string,
        { solved?: boolean }
      >;
      return doc[id]?.solved === true;
    } catch {
      return false;
    }
  }, levelId);

test('run A → open B mid-run → B not solved, A keeps the win', async ({ page }) => {
  await delayRunStart(page);
  await page.goto('/');
  await page.click(`[data-testid="level-${A}"]`);
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-btn"]')).toBeDisabled();

  // navigate away before the run ends — B was never run at all
  await page.click('[data-testid="back"]');
  await page.click(`[data-testid="level-${B}"]`);
  await expect(page.locator(canvas)).toBeVisible();

  // the delayed run finishes in the background: its win lands on A (the run
  // context), never on the level open at delivery
  await expect.poll(() => solvedInStorage(page, A), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => solvedInStorage(page, B), { timeout: 5_000 }).toBe(false);
  // and nothing of the orphaned run paints into B's workspace
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('idle');

  await page.click('[data-testid="back"]');
  await expect(page.locator(`[data-testid="level-solved-${A}"]`)).toBeVisible();
  await expect(page.locator(`[data-testid="level-solved-${B}"]`)).toHaveCount(0);
});

test('run A → back to the Library mid-run → the win is not lost', async ({ page }) => {
  await delayRunStart(page);
  await page.goto('/');
  await page.click(`[data-testid="level-${A}"]`);
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="run-btn"]');
  await page.click('[data-testid="back"]');

  await expect.poll(() => solvedInStorage(page, A), { timeout: 30_000 }).toBe(true);
  await expect(page.locator(`[data-testid="level-solved-${A}"]`)).toBeVisible();
});
