// mc-14 DoD: one Playwright scenario per R-track level — select track/level →
// edit the build per the level hint → run → win criterion reached via the goal
// estimator (run:end.objectives), never a screenshot check.
//
// Canvas geometry contract (packages/ui): block rect is 120×48 with top-left
// at the scenario (x, y); port centers: in (x, y+24), out (x+120, y+24).
// All clicks below are computed from the authored content coordinates.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

async function openLevel(page: Page, levelId: string): Promise<void> {
  await page.goto('/');
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator(canvas)).toBeVisible();
}

async function run(page: Page): Promise<void> {
  await page.click('[data-testid="run-btn"]');
}

/** Task 71: a computed win is counted only after the run is watched to its
 *  end or confirmed explicitly — confirm keeps the assertions deterministic
 *  (if the replay played out first, the button is already gone). */
async function confirmWin(page: Page): Promise<void> {
  await page.locator('[data-testid="confirm-result"]').click({ timeout: 30_000 }).catch(() => {});
}

async function expectWin(page: Page): Promise<void> {
  await confirmWin(page);
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible();
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
  const objectives = page.locator('[data-testid^="objective-"]');
  const count = await objectives.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await expect(objectives.nth(i)).toHaveAttribute('data-satisfied', 'true');
  }
}

/** Clicks the point at fraction t along the straight segment between two port centers. */
function onSegment(from: { x: number; y: number }, to: { x: number; y: number }, t: number): { x: number; y: number } {
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  await page.locator(canvas).click({ position: { x, y } });
}

/** The palette appends the block at the grid slot (80 + (n%6)*150, 440 + ⌊n/6⌋*90)
 *  where n = current block count. Returns the new block's port centers. */
async function addBlock(page: Page, type: string, blockCount: number): Promise<{ inPort: { x: number; y: number }; outPort: { x: number; y: number } }> {
  await page.click(`[data-testid="palette-${type}"]`);
  const x = 80 + (blockCount % 6) * 150;
  const y = 440 + Math.floor(blockCount / 6) * 90;
  return { inPort: { x, y: y + 24 }, outPort: { x: x + 120, y: y + 24 } };
}

async function metricValue(page: Page, id: string): Promise<number> {
  const chip = page.locator(`[data-testid="metric-${id}"] .chip-value`);
  await expect(chip, `metric ${id} renders a number`).toHaveText(/^-?[\d.]+$/, { timeout: 10_000 });
  return Number(await chip.textContent());
}

async function deleteEdge(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const p = onSegment(from, to, 0.25);
  await clickPoint(page, p.x, p.y);
  await page.keyboard.press('Delete');
}

/** Wires out-port of `from` block to in-port of `to` block by port-center clicks. */
async function wire(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await clickPoint(page, from.x, from.y);
  await clickPoint(page, to.x, to.y);
}

const out = (x: number, y: number) => ({ x: x + 120, y: y + 24 });
const inp = (x: number, y: number) => ({ x, y: y + 24 });

test.describe('R-track end-to-end', () => {
  test('R1 sequential-processing wins as authored', async ({ page }) => {
    await openLevel(page, 'sequential-processing');
    await run(page);
    await expectWin(page);
  });

  test('R2 worker-pool: raise workers to clear the throughput bar', async ({ page }) => {
    await openLevel(page, 'worker-pool');
    await run(page);
    // default 4 workers = 40 tasks/s: the until bound hits first — the loss is visible
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('deadline');
    await page.fill('[data-testid="param-workers"]', '16');
    await run(page);
    await expectWin(page);
  });

  test('R3 races-and-locks: add a mutex to stop lost updates', async ({ page }) => {
    await openLevel(page, 'races-and-locks');
    // remove pool→db, then insert the mutex between them (it lands on the
    // grid slot for the 5th block: (680, 440))
    await deleteEdge(page, out(320, 200), inp(640, 200));
    const mx = await addBlock(page, 'mutex', 4);
    await wire(page, out(320, 200), mx.inPort);
    await wire(page, mx.outPort, inp(640, 200));
    await run(page);
    await expectWin(page);
  });

  test('R4 queues-backpressure: block overflow instead of drop-tail', async ({ page }) => {
    await openLevel(page, 'queues-backpressure');
    await run(page);
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');
    await page.selectOption('[data-testid="param-overflow"]', 'block');
    await run(page);
    await expectWin(page);
  });

  test('R5 event-loop: make the sync call non-blocking', async ({ page }) => {
    await openLevel(page, 'event-loop');
    await run(page);
    // 1% blocking calls × 1e6 µs saturate the loop: lag ≫ 50 000
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');
    await page.fill('[data-testid="param-blocking-share"]', '0');
    await run(page);
    await expectWin(page);
  });

  test('R6 deadlock-starvation: AB-BA deadlocks, consistent ordering completes', async ({ page }) => {
    await openLevel(page, 'deadlock-starvation');
    await run(page);
    // the authored crossed ordering deadlocks: the run ends with the wait-for cycle
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('deadlock');
    // task 74 DoD 5/1: the wait-for cycle is SHOWN — the cycle participants
    // (task ids) and the waiter→holder edges with their resource blocks
    await expect(page.locator('[data-testid="run-diagnostics"]')).toBeVisible();
    const cycle = page.locator('[data-testid="deadlock-participants"]');
    await expect(cycle).toBeVisible();
    await expect(cycle).toContainText('task-0');
    await expect(cycle).toContainText('task-1');
    const edges = page.locator('[data-testid="deadlock-edges"]');
    await expect(edges).toContainText('mutex-a');
    await expect(edges).toContainText('mutex-b');
    await expect(page.locator('[data-testid="waitfor-task-0"]')).toContainText('task-1');
    await expect(page.locator('[data-testid="waitfor-task-1"]')).toContainText('task-0');
    // rewire stream B to the same A→B order (mutex pairing is by declaration order:
    // the new edges append, so stream B stays on the k=2 pair)
    await deleteEdge(page, out(320, 360), inp(560, 240)); // eb2 pool-b → mutex-b
    await deleteEdge(page, out(560, 240), inp(560, 80)); // eb3 mutex-b → mutex-a
    await deleteEdge(page, out(560, 80), inp(880, 360)); // eb4 mutex-a → snk-b
    await wire(page, out(320, 360), inp(560, 80)); // pool-b → mutex-a
    await wire(page, out(560, 80), inp(560, 240)); // mutex-a → mutex-b
    await wire(page, out(560, 240), inp(880, 360)); // mutex-b → snk-b
    await run(page);
    await expectWin(page);
    // the fixed ordering completes — the deadlock diagnostics are gone
    await expect(page.locator('[data-testid="deadlock-participants"]')).toHaveCount(0);
  });

  test('R7 timeouts-retries-dlq: retries amplify, DLQ catches the exhausted', async ({ page }) => {
    await openLevel(page, 'timeouts-retries-dlq');
    await run(page);
    await expectWin(page);
    // the lesson is visible in metrics: backend saw ~×3+ traffic in retries
    expect(await metricValue(page, 'retries')).toBeGreaterThan(1000);
  });
});

test.describe('S-track end-to-end', () => {
  test('S1 load-balancing wins across four heterogeneous backends', async ({ page }) => {
    await openLevel(page, 'load-balancing');
    await run(page);
    await expectWin(page);
    // the strategy lever is live: least-connections keeps the same bar
    await page.selectOption('[data-testid="param-strategy"]', 'least-connections');
    await run(page);
    await expectWin(page);
  });

  test('S2 caching: write-through carries writes to the origin', async ({ page }) => {
    await openLevel(page, 'caching');
    await run(page);
    // the authored writes ride the write-through path through the cache: each
    // write commits at the origin and refreshes the entry — staleness stays
    // inside the ttl budget and the level wins as designed
    await expectWin(page);
    // the trap stays visible: divert the write stream to the sink and the
    // served entries go stale — staleness blows the ttl budget while the hit
    // ratio still looks healthy
    await deleteEdge(page, out(80, 320), inp(360, 120)); // e2 src-w → cache
    await wire(page, out(80, 320), inp(880, 120)); // src-w → Done (writes never reach the origin)
    await run(page);
    await expect(page.locator('[data-testid="objective-2"]')).toHaveAttribute('data-satisfied', 'false');
  });

  test('S3 sharding-replication: zipf keeps writing to the lost replica', async ({ page }) => {
    await openLevel(page, 'sharding-replication');
    await run(page);
    // failover drops replica 1 of shard 0; zipf scatters the record writes onto it
    await expect(page.locator('[data-testid="objective-1"]')).toHaveAttribute('data-satisfied', 'false');
    await page.selectOption('[data-testid="param-key-distribution"]', 'uniform');
    await run(page);
    await expectWin(page);
  });

  test('S4 cascading-failure: size the bulkhead and open the breaker fast', async ({ page }) => {
    await openLevel(page, 'cascading-failure');
    await run(page);
    // the pool is saturated and the slow breaker lets the outage cascade
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');
    await expect(page.locator('[data-testid="objective-1"]')).toHaveAttribute('data-satisfied', 'false');
    await page.fill('[data-testid="param-workers"]', '2');
    await page.fill('[data-testid="param-breaker-window"]', '500000');
    await run(page);
    await expectWin(page);
  });

  test('S5 consistency-cap: the chosen contract decides what you pay', async ({ page }) => {
    await openLevel(page, 'consistency-cap');
    await run(page);
    await expectWin(page); // linearizable: staleness == 0 ...
    // ... and the price is visible: the isolated minority rejects writes
    expect(await metricValue(page, 'availability')).toBeLessThan(1);
    await page.selectOption('[data-testid="param-strat"]', 'async');
    await run(page);
    await expectWin(page); // eventual: availability ≥ 0.99 inside the staleness budget
    expect(await metricValue(page, 'availability')).toBeGreaterThanOrEqual(0.99);
  });
});

// ---- companion #44 — level working-state persistence -------------------------
// openLevel used to clone the authored snapshot: a reload (route restored by
// mc-44) dropped the learner's work. The working state (scenario + paramValues
// + activeToggle) now autosaves per levelId and survives reloads; «Reset
// level» is the explicit way back to the authored snapshot and clears the
// saved bytes.

/** Working-state probes from the canvas test hook (CanvasHost `__praxis`). */
const scenarioBlocks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __praxis: { scenarioBlocks: () => number } }).__praxis.scenarioBlocks());
const scenarioEdges = (page: Page) =>
  page.evaluate(() => (window as unknown as { __praxis: { scenarioEdges: () => number } }).__praxis.scenarioEdges());
const blocksOrder = (page: Page) =>
  page.evaluate(() => (window as unknown as { __praxis: { blocksOrder: () => string[] } }).__praxis.blocksOrder());
const blockPos = (page: Page, id: string) =>
  page.evaluate(
    (bid) => (window as unknown as { __praxis: { blockPos: (id: string) => { x: number; y: number } | null } }).__praxis.blockPos(bid),
    id,
  );

/** Drags the block at top-left `from` so it lands at top-left `to` (rect
 *  center grip — 60, 24 is clear of both ports and every wire). */
async function dragBlock(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const box = await page.locator(canvas).boundingBox();
  await page.mouse.move(box!.x + from.x + 60, box!.y + from.y + 24);
  await page.mouse.down();
  await page.mouse.move(box!.x + to.x + 60, box!.y + to.y + 24, { steps: 5 });
  await page.mouse.up();
}

test.describe('level working-state persistence (companion #44)', () => {
  test('edits survive a reload: moved block, added block/edge, param values', async ({ page }) => {
    await openLevel(page, 'worker-pool');
    expect(await scenarioBlocks(page)).toBe(4);
    // the working state: a changed parameter, an added block + edge, a moved block
    await page.fill('[data-testid="param-workers"]', '16');
    const mx = await addBlock(page, 'mutex', 4);
    await wire(page, out(560, 200), mx.inPort); // pool → mutex
    await dragBlock(page, { x: 320, y: 200 }, { x: 400, y: 520 }); // q out of its row
    const moved = await blockPos(page, 'q');
    expect(moved).not.toEqual({ x: 320, y: 200 });

    await page.reload();
    await expect(page.locator(canvas)).toBeVisible();
    expect(await scenarioBlocks(page)).toBe(5);
    expect(await scenarioEdges(page)).toBe(4);
    expect(await blocksOrder(page)).toContain('mutex-5');
    expect(await blockPos(page, 'q')).toEqual(moved);
    await expect(page.locator('[data-testid="param-workers"]')).toHaveValue('16');
  });

  test('the active toggle survives a reload; «Reset level» returns the authored snapshot', async ({ page }) => {
    await openLevel(page, 'ports-adapters');
    // switch the variant first (switching re-derives from the base), then edit
    await page.selectOption('[data-testid="toggle-select"]', 'in-memory');
    await expect(page.locator('[data-testid="toggle-select"]')).toHaveValue('in-memory');
    await dragBlock(page, { x: 80, y: 200 }, { x: 200, y: 520 }); // src out of its row
    const moved = await blockPos(page, 'src');
    expect(moved).not.toEqual({ x: 80, y: 200 });

    await page.reload();
    await expect(page.locator(canvas)).toBeVisible();
    await expect(page.locator('[data-testid="toggle-select"]')).toHaveValue('in-memory');
    expect(await blocksOrder(page)).toEqual(['src', 'repo', 'snk', 'mem']);
    expect(await blockPos(page, 'src')).toEqual(moved);

    // «Reset level»: back to the authored snapshot (variant off, positions back)
    await page.click('[data-testid="reset-level"]');
    await expect(page.locator('[data-testid="toggle-select"]')).toHaveValue('');
    expect(await blocksOrder(page)).toEqual(['src', 'repo', 'pg', 'db', 'snk']);
    expect(await blockPos(page, 'src')).toEqual({ x: 80, y: 200 });

    // the cleared snapshot does not resurrect across a reload
    await page.reload();
    await expect(page.locator(canvas)).toBeVisible();
    expect(await blocksOrder(page)).toEqual(['src', 'repo', 'pg', 'db', 'snk']);
    expect(await blockPos(page, 'src')).toEqual({ x: 80, y: 200 });
  });
});
