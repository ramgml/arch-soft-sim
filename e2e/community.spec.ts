// P4 DoD — community backend + library (community-backend.md): publish from
// the sandbox -> a fresh browser context finds it in the Community tab ->
// opening it replays through the shareable-link mechanism (mc-31) with the
// same seed, and the run reproduces identically (engine § 3 determinism).
// The published blob is the § 6 triple: snapshot + params + seed.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';
const API = 'http://localhost:4174/api/v1';

type PraxisDebug = {
  blocksOrder: () => string[];
  seed: () => number;
};

const blocksOrder = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __praxis: PraxisDebug }).__praxis.blocksOrder());

const effectiveSeed = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __praxis: PraxisDebug }).__praxis.seed());

const out = (x: number, y: number) => ({ x: x + 120, y: y + 24 });
const inp = (x: number, y: number) => ({ x, y: y + 24 });

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  await page.locator(canvas).click({ position: { x, y } });
}

async function wire(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await clickPoint(page, from.x, from.y);
  await clickPoint(page, to.x, to.y);
}

/** source-1 → circuit-breaker-2 → service-3 → sink-4 with a service-down
 *  fault on service-3 at 1 s — the seed-drawn chain of share.spec.ts. */
async function buildFaultChain(page: Page): Promise<void> {
  for (const type of ['source', 'circuit-breaker', 'service', 'sink']) {
    await page.click(`[data-testid="palette-${type}"]`);
  }
  await wire(page, out(80, 440), inp(230, 440));
  await wire(page, out(230, 440), inp(380, 440));
  await wire(page, out(380, 440), inp(530, 440));

  await page.selectOption('[data-testid="fault-new-action"]', 'service-down');
  await page.selectOption('[data-testid="fault-new-target"]', 'service-3');
  await page.fill('[data-testid="fault-new-at"]', '1000000');
  await page.click('[data-testid="fault-add"]');
}

const logRows = (page: Page): Promise<string[]> =>
  page.$$eval('[data-testid="run-log"] li', (rows) => rows.map((r) => r.textContent ?? ''));

async function runToCompletion(page: Page): Promise<string[]> {
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
  await expect(page.locator('[data-testid="run-log"]')).toBeVisible();
  return logRows(page);
}

test('publish from sandbox → fresh context finds it in Community → open → replay with the same seed', async ({
  page,
  browser,
  request,
}) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  await page.fill('[data-testid="sandbox-seed"]', '4242');
  await buildFaultChain(page);
  const originalOrder = await blocksOrder(page);
  const originalLog = await runToCompletion(page);

  // publish (Опубликовать) — the service issues the item id
  const title = `Community e2e ${Date.now()}`;
  await page.fill('[data-testid="publish-title"]', title);
  await page.click('[data-testid="publish-btn"]');
  const note = page.locator('[data-testid="publish-note"]');
  await expect(note).toContainText('published', { timeout: 20_000 });
  const itemId = /([0-9A-HJKMNP-TV-Z]{26})/.exec((await note.textContent()) ?? '')?.[1];
  expect(itemId).toBeTruthy();

  // the published blob is the § 6 triple: snapshot + params + seed
  const full = await request.get(`${API}/items/${itemId}`);
  expect(full.ok()).toBe(true);
  const item = await full.json();
  expect(item.payload.run.seed).toBe(4242);
  expect(item.payload.run.params).toEqual({});
  expect(item.payload.run.snapshot.kind).toBe('SandboxScenario');
  expect(item.payload.pack.format).toBe('praxis/pack+zip');
  expect(typeof item.payload.pack.sha256).toBe('string');

  // fresh browser context — no localStorage, no device identity of the author
  const fresh = await browser.newContext({ viewport: { width: 1800, height: 800 } });
  const p2 = await fresh.newPage();
  await p2.goto('/');
  await p2.click('[data-testid="tab-community"]');
  const row = p2.locator(`[data-testid="community-item"][data-item-id="${itemId}"]`);
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText(title);
  await row.locator('[data-testid="community-open"]').click();

  // opening = replaying a share link: the workspace restores the scene …
  await expect(p2.locator(canvas)).toBeVisible();
  await expect.poll(() => blocksOrder(p2)).toEqual(originalOrder);
  // … with the published seed, and the run reproduces bit-for-bit
  expect(await effectiveSeed(p2)).toBe(4242);
  const replayLog = await runToCompletion(p2);
  expect(replayLog).toEqual(originalLog);
  const rerunLog = await runToCompletion(p2);
  expect(rerunLog).toEqual(originalLog);
  await fresh.close();
});
