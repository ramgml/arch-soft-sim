// mc-45 — sandbox block parameter editing: a placed block's catalog params are
// editable in the Inspector (catalog-driven controls, store clamps to § 3
// ranges), flow into runs and the YAML export; levels keep authored params.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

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

async function completedTasks(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __praxis?: { metrics: () => Record<string, number> } }).__praxis?.metrics()['completed_tasks'] ?? -1,
  );
}

async function buildPipeline(page: Page): Promise<void> {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  for (const t of ['source', 'queue', 'worker-pool', 'sink']) {
    await page.click(`[data-testid="palette-${t}"]`);
  }
  // grid slots: source (80), queue (230), worker-pool (380), sink (530); y=440
  await wire(page, out(80, 440), inp(230, 440));
  await wire(page, out(230, 440), inp(380, 440));
  await wire(page, out(380, 440), inp(530, 440));
}

async function runToCompletion(page: Page): Promise<void> {
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
}

test('edited params flow into the run: queue drops shrink with more workers', async ({ page }) => {
  await buildPipeline(page);
  // source(rate=1000, 1000 tasks) -> queue(capacity=50, drop-new) -> workers -> sink:
  // the pool cannot keep up while the burst lasts, so arrivals are dropped once
  // the buffer is full; faster pools (more workers) drain earlier and drop less.
  await clickPoint(page, 140, 478); // select source
  await page.getByTestId('block-param-rate').fill('1000');
  await clickPoint(page, 290, 478); // select queue
  await page.getByTestId('block-param-capacity').fill('50');
  await page.getByTestId('block-param-overflow').selectOption('drop-new');
  await runToCompletion(page);
  const withFour = await completedTasks(page);
  expect(withFour).toBeGreaterThan(0);
  expect(withFour).toBeLessThan(1000); // drops happened

  // select the worker-pool, set workers to 16, rerun (same seed)
  await clickPoint(page, 440, 478);
  const workers = page.getByTestId('block-param-workers');
  await expect(workers).toBeVisible();
  await workers.fill('16');
  const params = await page.evaluate(
    () =>
      (
        window as unknown as {
          __praxis?: { blockParams: (id: string) => Record<string, number | boolean | string> | null };
        }
      ).__praxis?.blockParams('worker-pool-3') ?? null,
  );
  expect(params?.workers).toBe(16);
  await runToCompletion(page);
  const withSixteen = await completedTasks(page);
  expect(withSixteen).toBeGreaterThan(withFour);
});

test('edited params survive the YAML export', async ({ page }) => {
  await buildPipeline(page);
  await clickPoint(page, 440, 478); // select the worker-pool (third slot)
  await page.getByTestId('block-param-workers').fill('16');
  const downloadPromise = page.waitForEvent('download');
  await page.click('[data-testid="sandbox-export"]');
  const download = await downloadPromise;
  const yaml = readFileSync((await download.path()) ?? '', 'utf8');
  expect(yaml).toContain('workers: 16');
});

test('scenario param values survive a reload (mc-54)', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // a custom scenario parameter + a non-default Inspector value
  await page.fill('[data-testid="param-new-id"]', 'throughput');
  await page.click('[data-testid="param-add"]');
  const input = page.locator('[data-testid="param-throughput"]');
  await expect(input).toBeVisible();
  await input.fill('42');

  // reload: the persisted route reopens the sandbox and the autosaved
  // envelope (scenario + params) restores the value — not the default 0
  await page.reload();
  await expect(page.locator(canvas)).toBeVisible();
  await expect(page.locator('[data-testid="param-throughput"]')).toHaveValue('42');
});

test('level blocks keep authored params (no editor)', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-sequential-processing"]');
  await expect(page.locator(canvas)).toBeVisible();
  // R1 ships a worker-pool with the authored id "w" — select it by position
  const pos = (await page.evaluate(
    () =>
      (
        window as unknown as {
          __praxis?: { blockPos: (id: string) => { x: number; y: number } | null };
        }
      ).__praxis?.blockPos('w') ?? null,
  )) as { x: number; y: number } | null;
  expect(pos).toBeTruthy();
  await clickPoint(page, pos.x + 60, pos.y + 40);
  await expect(page.getByTestId('inspector-block-params')).toContainText('defaults');
  expect(await page.locator('[data-testid^="block-param-"]').count()).toBe(0);
});
