// Run identity (§ 8.3 run protocol) + the task 71 win gate: engine messages
// carry the runId of the run that produced it, and a win is COMPUTED for the
// level captured at run() start, never for the level open when `run:end` is
// delivered. A computed win is not counted blindly (task 71: `solved:true`
// requires watching the run or confirming it) — it is parked per level so a
// navigation cannot lose it:
//   1. run level A → open level B before the run ends → B is NOT marked solved
//      (it was never run) and A is not credited blindly either — nothing of
//      the orphaned run paints into B's workspace;
//   2. the parked computed win is not lost: reopening A offers the explicit
//      confirmation, and only then does A become solved;
//   3. run level A → back to the Library before the run ends → the same gate.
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

/** The local solved record (architecture § 7) a released win writes first. */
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

/** The parked computed win (task 71) run:end leaves for its level. */
const pendingWinInStorage = (page: Page, levelId: string): Promise<boolean> =>
  page.evaluate((id) => {
    try {
      const doc = JSON.parse(localStorage.getItem('praxis.pendingWin.v1') ?? '{}') as Record<string, unknown>;
      return doc[id] !== undefined;
    } catch {
      return false;
    }
  }, levelId);

test('run A → open B mid-run → nothing is solved blindly, A keeps the computed win', async ({ page }) => {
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

  // the delayed run finishes in the background: the win is COMPUTED for A (the
  // run context), never for the level open at delivery — and it is NOT counted
  // (task 71: no viewing, no confirmation → no solved:true)
  await expect.poll(() => pendingWinInStorage(page, A), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(1_000);
  expect(await solvedInStorage(page, A)).toBe(false);
  expect(await solvedInStorage(page, B)).toBe(false);
  // and nothing of the orphaned run paints into B's workspace
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('idle');

  // the computed win is not lost: reopening A offers the explicit confirmation
  await page.click('[data-testid="back"]');
  await expect(page.locator(`[data-testid="level-solved-${A}"]`)).toHaveCount(0);
  await page.click(`[data-testid="level-${A}"]`);
  await expect(page.locator('[data-testid="win-computed"]')).toBeVisible();
  await expect(page.locator('[data-testid="result-kind"]')).toHaveText('computed');
  await page.click('[data-testid="confirm-result"]');
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible();
  await expect.poll(() => solvedInStorage(page, A), { timeout: 10_000 }).toBe(true);

  await page.click('[data-testid="back"]');
  await expect(page.locator(`[data-testid="level-solved-${A}"]`)).toBeVisible();
  await expect(page.locator(`[data-testid="level-solved-${B}"]`)).toHaveCount(0);
});

test('run A → back to the Library mid-run → the computed win is kept for A', async ({ page }) => {
  await delayRunStart(page);
  await page.goto('/');
  await page.click(`[data-testid="level-${A}"]`);
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="run-btn"]');
  await page.click('[data-testid="back"]');

  // no blind credit in the background either — but the win is not lost
  await expect.poll(() => pendingWinInStorage(page, A), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(1_000);
  expect(await solvedInStorage(page, A)).toBe(false);
  await expect(page.locator(`[data-testid="level-solved-${A}"]`)).toHaveCount(0);

  // reopening A restores the computed result — confirm to count it
  await page.click(`[data-testid="level-${A}"]`);
  await expect(page.locator('[data-testid="win-computed"]')).toBeVisible();
  await page.click('[data-testid="confirm-result"]');
  await page.click('[data-testid="back"]');
  await expect(page.locator(`[data-testid="level-solved-${A}"]`)).toBeVisible();
});
