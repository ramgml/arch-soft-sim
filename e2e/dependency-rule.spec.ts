// P3 — check-rule report (engine § 8.3 `run:end.objectives[].details`,
// data-model § 7 dependency-rule): a violating edge reaches the UI — the canvas
// highlights it and the Inspector lists it; a legal graph shows an empty list
// and no highlight.
//
// Canvas geometry contract (see faults.spec.ts): block rect 120×48, top-left at
// grid slot (80 + (n%6)*150, 440 + ⌊n/6⌋*90); ports in (x, y+24), out (x+120, y+24).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

const out = (x: number, y: number) => ({ x: x + 120, y: y + 24 });
const inp = (x: number, y: number) => ({ x, y: y + 24 });

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  await page.locator(canvas).click({ position: { x, y } });
}

/** Sandbox in `clean` mode (port/adapter in the palette): place the two blocks
 *  in grid slots 0/1, wire first.out → second.in (edge `e1`), add a
 *  `dependency-rule` check objective and run to completion. */
async function buildWiredPair(page: Page, first: string, second: string): Promise<void> {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.selectOption('[data-testid="mode-select"]', 'clean');
  await page.click(`[data-testid="palette-${first}"]`);
  await page.click(`[data-testid="palette-${second}"]`);
  await clickPoint(page, out(80, 440).x, out(80, 440).y);
  await clickPoint(page, inp(230, 440).x, inp(230, 440).y);
  await page.selectOption('[data-testid="obj-rule"]', 'dependency-rule');
  await page.click('[data-testid="obj-add-check"]');
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
}

const renderedViolatingEdges = (page: Page): Promise<number> =>
  page.evaluate(() => {
    // CanvasHost.tsx installs this test hook; it is absent from DOM lib types
    const w = window as { __praxis?: { renderedViolatingEdges(): number } };
    return w.__praxis ? w.__praxis.renderedViolatingEdges() : -1;
  });

test('port → adapter violation: highlighted on the canvas and listed in the Inspector', async ({ page }) => {
  await buildWiredPair(page, 'port', 'adapter');

  // Inspector list: exactly the violating edge (id + both endpoints)
  const items = page.locator('[data-testid="check-violation-edge"]');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('e1');
  await expect(items.first()).toContainText('port-1');
  await expect(items.first()).toContainText('adapter-2');

  // canvas highlight: the violating edge is rendered with the violation style
  await expect.poll(() => renderedViolatingEdges(page), { timeout: 15_000 }).toBe(1);
});

test('legal graph (adapter → port): empty list, nothing highlighted', async ({ page }) => {
  await buildWiredPair(page, 'adapter', 'port');

  await expect(page.locator('[data-testid="check-violation-edge"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="check-violations"]')).toContainText('No violating edges.');
  await expect.poll(() => renderedViolatingEdges(page), { timeout: 15_000 }).toBe(0);
});
