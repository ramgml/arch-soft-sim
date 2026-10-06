// Playback replay (engine § 6.1): after a Run the event log replays on the
// canvas — a dot per task in flight animates between block ports at the
// selected speed (0.25×–16×), Pause freezes it, Step advances one frame, and
// every dot is gone by the end of the log.
//
// Regression: the worker bursts log:events + run:end in one go (§ 8.3) and
// run:end used to wipe the playback timeline the moment it loaded — the dots
// never animated, virtual time teleported to the end of the log, and
// Speed/Pause/Step were dead controls. faults.spec.ts passed instantly off
// that teleport. The timeline must survive run:end: the dots animate on and
// go out at the end of the log (not instantly).
//
// Canvas geometry contract (see levels.spec.ts): block rect 120×48, top-left
// at grid slot (80 + (n%6)*150, 440 + ⌊n/6⌋*90); ports in (x, y+24), out
// (x+120, y+24).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

const out = (x: number, y: number) => ({ x: x + 120, y: y + 24 });
const inp = (x: number, y: number) => ({ x, y: y + 24 });

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  await page.locator(canvas).click({ position: { x, y } });
}

async function wire(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await clickPoint(page, from.x, from.y);
  await clickPoint(page, to.x, to.y);
}

/** Playback state from the canvas test hook (CanvasHost.tsx `__praxis`). */
interface Sample {
  dots: { x: number; y: number }[];
  vt: number;
}

function sample(page: Page): Promise<Sample> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __praxis?: { dots(): { x: number; y: number }[]; virtualTime(): number };
    };
    return { dots: w.__praxis?.dots() ?? [], vt: w.__praxis?.virtualTime() ?? -1 };
  });
}

/** source(rate 200, 200 tasks) → worker-pool(4 workers) → sink: the pool can
 *  serve 40 tasks/s, so ~160 dots queue up and the replay lasts ~5 s at 1×. */
async function buildChain(page: Page): Promise<void> {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  for (const type of ['source', 'worker-pool', 'sink']) {
    await page.click(`[data-testid="palette-${type}"]`);
  }
  // grid slots: source (80,440), worker-pool (230,440), sink (380,440)
  await wire(page, out(80, 440), inp(230, 440));
  await wire(page, out(230, 440), inp(380, 440));

  await clickPoint(page, 140, 478); // select source
  await page.getByTestId('block-param-rate').fill('200');
  await page.getByTestId('block-param-taskCount').fill('200');
}

async function runToCompletion(page: Page): Promise<void> {
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
}

test('after Run the dots animate and go out by the end of the log — not instantly', async ({ page }) => {
  await buildChain(page);
  await runToCompletion(page);

  // the burst delivers log:events + run:end together: the replay must survive
  // run:end — dots on the canvas and vt NOT teleported to the end of the log
  await expect.poll(async () => (await sample(page)).dots.length, { timeout: 15_000 }).toBeGreaterThan(0);
  const first = await sample(page);

  // the dots animate: virtual time advances and the dot positions move
  await page.waitForTimeout(300);
  const second = await sample(page);
  expect(second.dots.length).toBeGreaterThan(0);
  expect(second.vt).toBeGreaterThan(first.vt);
  expect(second.dots).not.toEqual(first.dots);

  // …and every dot is gone by the end of the log
  await expect.poll(async () => (await sample(page)).dots.length, { timeout: 30_000 }).toBe(0);
  const last = await sample(page);
  // replaying the log took real time — run:end did not wipe/teleport it
  expect(last.vt).toBeGreaterThan(first.vt + 1_000_000);
});

test('Pause / Step / Speed control the replay (they used to be dead)', async ({ page }) => {
  await buildChain(page);
  await runToCompletion(page);
  await expect.poll(async () => (await sample(page)).dots.length, { timeout: 15_000 }).toBeGreaterThan(0);

  // explicit Pause freezes the replay — nothing may auto-play over it
  await page.click('[data-testid="playback-toggle"]');
  const paused = await sample(page);
  await page.waitForTimeout(400);
  expect((await sample(page)).vt).toBe(paused.vt);

  // Step advances one frame of sim time at the current speed, staying paused
  await page.click('[data-testid="playback-step"]');
  const stepped = await sample(page);
  expect(stepped.vt).toBeGreaterThan(paused.vt);
  await page.waitForTimeout(400);
  expect((await sample(page)).vt).toBe(stepped.vt);

  // Speed scales the step (the ticker uses the same multiplier): 16× moves far
  // more sim time per step than 1× — deterministic, no wall-clock involved
  await page.selectOption('[data-testid="playback-speed"]', '16');
  await page.click('[data-testid="playback-step"]');
  const fastStep = (await sample(page)).vt - stepped.vt;
  expect(fastStep).toBeGreaterThan((stepped.vt - paused.vt) * 8);

  // resume — the replay runs on towards the end of the log
  const beforeResume = stepped.vt + fastStep; // vt right before resuming
  await page.click('[data-testid="playback-toggle"]');
  await expect
    .poll(async () => (await sample(page)).vt, { timeout: 15_000 })
    .toBeGreaterThan(beforeResume);
});
