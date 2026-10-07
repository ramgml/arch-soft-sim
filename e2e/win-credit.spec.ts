// task 71 DoD — the instant Run gate: pressing Run computes ~100 virtual
// seconds in <100 ms of wall time, but that must NOT write solved:true or
// throw the confetti. Until the run has been WATCHED (the replay plays out to
// the end of the log) or the result is confirmed explicitly, the outcome is
// shown as COMPUTED (`result-kind` badge) and the win banner offers the
// confirmation instead of celebrating:
//   1) an instant Run writes no solved and no confetti — the result is
//      computed, not played (DoD 1 + 2);
//   2) the explicit confirmation is a release path (DoD 2);
//   3) watching the replay out to its end counts the win on its own (DoD 1:
//      the run at 1× spans its virtual duration in real time — here at 16×);
//   4) Pause/Play/Step are disabled in idle/running and live in finished
//      (DoD 3).
// The worker's `run:start` is delayed via an init script where the `running`
// state must be observable (the engine computes in ~60 ms otherwise).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';
const A = 'sequential-processing';

/** The local solved record (architecture § 7) the released win writes. */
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

/** Delays every `run:start` posted to the engine worker by 1.5 s wall time. */
async function delayRunStart(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const native = window.Worker.prototype.postMessage;
    window.Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]): void {
      setTimeout(() => (native as (...a: unknown[]) => void).apply(this, args), 1500);
    };
  });
}

async function openLevel(page: Page): Promise<void> {
  await page.goto('/');
  await page.click(`[data-testid="level-${A}"]`);
  await expect(page.locator(canvas)).toBeVisible();
}

test('an instant Run writes no solved: the win is computed until confirmed', async ({ page }) => {
  await openLevel(page);
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });

  // DoD 1: without a played-out replay the result is COMPUTED, not played
  await expect(page.locator('[data-testid="result-kind"]')).toHaveText('computed');

  // DoD 2: the computed win is not counted — no solved record, no victory
  // banner, no confetti; the banner offers the explicit confirmation instead
  await expect(page.locator('[data-testid="win-computed"]')).toBeVisible();
  await expect(page.locator('[data-testid="level-complete"]')).toHaveCount(0);
  await expect(page.locator('.confetti')).toHaveCount(0);

  // freeze the replay and keep watching: the instant result stays uncounted
  await page.click('[data-testid="playback-toggle"]');
  await page.waitForTimeout(2_000);
  expect(await solvedInStorage(page, A)).toBe(false);

  // the explicit confirmation is the release path that skips the viewing
  await page.click('[data-testid="confirm-result"]');
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible();
  await expect(page.locator('.confetti')).toHaveCount(1);
  await expect.poll(() => solvedInStorage(page, A), { timeout: 10_000 }).toBe(true);
});

test('watching the replay out to its end counts the win without a confirm', async ({ page }) => {
  await openLevel(page);
  await page.selectOption('[data-testid="playback-speed"]', '16');
  await page.click('[data-testid="run-btn"]');

  // no confirmation anywhere: the replay plays the ~100 s log out in ~6 s at
  // 16× and only then is the win counted (viewed → released)
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('[data-testid="result-kind"]')).toHaveText('played');
  await expect(page.locator('[data-testid="win-computed"]')).toHaveCount(0);
  await expect.poll(() => solvedInStorage(page, A), { timeout: 10_000 }).toBe(true);
});

test('Pause/Play/Step: disabled in idle and running, live in finished', async ({ page }) => {
  await delayRunStart(page);
  await openLevel(page);

  // idle: no log to control — the controls are visibly disabled
  await expect(page.locator('[data-testid="run-btn"]')).toBeEnabled();
  await expect(page.locator('[data-testid="playback-toggle"]')).toBeDisabled();
  await expect(page.locator('[data-testid="playback-step"]')).toBeDisabled();

  await page.click('[data-testid="run-btn"]');
  // running: still nothing to control — disabled, not dead-without-disabled
  await expect(page.locator('[data-testid="run-btn"]')).toBeDisabled();
  await expect(page.locator('[data-testid="playback-toggle"]')).toBeDisabled();
  await expect(page.locator('[data-testid="playback-step"]')).toBeDisabled();

  // finished: the controls drive the replay
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
  await expect(page.locator('[data-testid="playback-toggle"]')).toBeEnabled();
  await expect(page.locator('[data-testid="playback-step"]')).toBeEnabled();
});
