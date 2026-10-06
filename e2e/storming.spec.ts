// mc-24 — event storming workbench: the sandbox mode selector rebuilds the
// palette per the § 6 mode → categories table; the Storm tool drops a
// domain-event sticker on an empty-canvas click and groups it — into an
// aggregate by wiring (event.out → aggregate.in), into a bounded-context by
// declaration order (data-model § 2). The membership semantics themselves are
// pinned by the engine's context-isolation check; here we pin the UI flow.
//
// Canvas geometry contract (see faults.spec.ts): block rect 120×48, ports in
// (x, y+24), out (x+120, y+24). The palette overlays canvas x < 180 (#23), so
// storm clicks and empty-canvas probes stay right of that.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

const out = (x: number, y: number) => ({ x: x + 120, y: y + 24 });
const inp = (x: number, y: number) => ({ x, y: y + 24 });

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  await page.locator(canvas).click({ position: { x, y } });
}

async function openSandbox(page: Page): Promise<void> {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
}

async function order(page: Page): Promise<string[]> {
  return (await page.evaluate(() => {
    const w = window as { __praxis?: { blocksOrder(): string[] } };
    return w.__praxis ? w.__praxis.blocksOrder() : [];
  })) as string[];
}

async function edges(page: Page): Promise<{ from: string; to: string }[]> {
  return (await page.evaluate(() => {
    const w = window as { __praxis?: { edgeList(): { from: string; to: string }[] } };
    return w.__praxis ? w.__praxis.edgeList() : [];
  })) as { from: string; to: string }[];
}

test('sandbox mode switch rebuilds the palette per the § 6 table', async ({ page }) => {
  await openSandbox(page);
  // concurrency → categories concurrency/queues/system: no ddd blocks
  await expect(page.locator('[data-testid="palette-worker-pool"]')).toBeVisible();
  await expect(page.locator('[data-testid="palette-domain-event"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="storm-toggle"]')).toHaveCount(0);

  // ddd → all six categories, including the ddd palette
  await page.selectOption('[data-testid="mode-select"]', 'ddd');
  await expect(page.locator('[data-testid="palette-worker-pool"]')).toBeVisible();
  await expect(page.locator('[data-testid="palette-domain-event"]')).toBeVisible();
  await expect(page.locator('[data-testid="palette-bounded-context"]')).toBeVisible();
  await expect(page.locator('[data-testid="palette-aggregate"]')).toBeVisible();
  await expect(page.locator('[data-testid="storm-toggle"]')).toBeVisible();

  // switching back hides the ddd palette again (and the storm tool with it)
  await page.selectOption('[data-testid="mode-select"]', 'concurrency');
  await expect(page.locator('[data-testid="palette-domain-event"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="storm-toggle"]')).toHaveCount(0);
  // the chosen mode is saved in the scenario
  await page.click('[data-testid="sandbox-save"]');
});

test('storming: sticker placement and grouping into a bounded-context and an aggregate', async ({ page }) => {
  await openSandbox(page);
  await page.selectOption('[data-testid="mode-select"]', 'ddd');

  // palette adds: context at slot 0 (80,440), aggregate at slot 1 (230,440)
  await page.click('[data-testid="palette-bounded-context"]');
  await page.click('[data-testid="palette-aggregate"]');

  await page.click('[data-testid="storm-toggle"]');
  await page.selectOption('[data-testid="storm-group"]', 'bounded-context-1');

  // empty-canvas clicks drop stickers INTO the group: each lands directly
  // after the context (declaration-order membership, § 2)
  await clickPoint(page, 300, 200);
  await clickPoint(page, 300, 300);
  expect(await order(page)).toEqual(['bounded-context-1', 'domain-event-4', 'domain-event-3', 'aggregate-2']);

  // wire the fresh sticker into its aggregate: event.out → aggregate.in
  await wireInto(page, 300, 200, 230, 440);
  const es = await edges(page);
  expect(es).toContainEqual({ from: 'domain-event-3', to: 'aggregate-2' });

  // regrouping to "no group" appends new stickers at the end
  await page.selectOption('[data-testid="storm-group"]', '');
  await clickPoint(page, 500, 380);
  expect(await order(page)).toEqual([
    'bounded-context-1', 'domain-event-4', 'domain-event-3', 'aggregate-2', 'domain-event-5',
  ]);

  // the autosaved scenario stays a valid SandboxScenario (strict schema on load)
  await page.reload();
  // mc-44: the route is persisted — the sandbox reopens directly
  await expect(page.locator(canvas)).toBeVisible();
  expect(await order(page)).toEqual([
    'bounded-context-1', 'domain-event-4', 'domain-event-3', 'aggregate-2', 'domain-event-5',
  ]);
});

async function wireInto(page: Page, ex: number, ey: number, tx: number, ty: number): Promise<void> {
  await clickPoint(page, out(ex, ey).x, out(ex, ey).y);
  await clickPoint(page, inp(tx, ty).x, inp(tx, ty).y);
}
