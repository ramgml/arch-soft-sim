// Sandbox (data-model § 11): opens on an empty canvas, saves and restores the
// scenario across reloads (localStorage), exports praxis/v1 YAML.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

/** Debug hook exposed by CanvasHost (rendered/scenario counts, selection, positions). */
type PraxisDebug = {
  selection: () => { kind: string; id: string } | null;
  blockPos: (id: string) => { x: number; y: number } | null;
};

const selection = (page: Page): Promise<{ kind: string; id: string } | null> =>
  page.evaluate(() => (window as unknown as { __praxis: PraxisDebug }).__praxis.selection());

const blockPos = (page: Page, id: string): Promise<{ x: number; y: number } | null> =>
  page.evaluate((bid) => (window as unknown as { __praxis: PraxisDebug }).__praxis.blockPos(bid), id);

async function exportYaml(page: Page): Promise<string> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('[data-testid="sandbox-export"]'),
  ]);
  const path = await download.path();
  return readFileSync(path!, 'utf8');
}

test('sandbox opens empty, persists a placed block, exports valid YAML', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // empty canvas: the export has no blocks and no track field
  const emptyYaml = await exportYaml(page);
  expect(emptyYaml).toContain('kind: SandboxScenario');
  expect(emptyYaml).not.toMatch(/^track:/m);
  expect(emptyYaml).toMatch(/blocks: \[\]/);

  // place a mutex (palette appends it to the grid), save (also autosaved),
  // reload — it must come back
  await page.click('[data-testid="palette-mutex"]');
  await expect(page.locator('[data-testid="sandbox-save"]')).toBeVisible();
  await page.click('[data-testid="sandbox-save"]');
  await page.reload();
  // mc-44: the route itself is persisted — reload reopens the sandbox directly
  await expect(page.locator(canvas)).toBeVisible();

  const restoredYaml = await exportYaml(page);
  expect(restoredYaml).toContain('type: mutex');
});

test('grid slot 0 (x=80) is clickable: select, drag and hover tooltip on the canvas', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // the first block lands on grid slot 0: rect (80, 440) 120×48, center (140, 464)
  await page.click('[data-testid="palette-mutex"]');
  const box = await page.locator(canvas).boundingBox();
  expect(box).not.toBeNull();
  const cx = box!.x + 140;
  const cy = box!.y + 464;

  // the palette must not cover slot 0: elementFromPoint at the block center
  // resolves to the canvas, never the palette
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.getAttribute('data-testid') ?? null,
    [cx, cy],
  );
  expect(hit).toBe('canvas');

  // hover shows the mc-20 tooltip (abstraction + profile term)
  await page.mouse.move(cx, cy);
  await expect(page.locator('[data-testid="block-tooltip"]')).toHaveText('mutex');

  // click selects the block
  await page.mouse.click(cx, cy);
  expect(await selection(page)).toEqual({ kind: 'block', id: 'mutex-1' });

  // mouse drag moves it: scene coords == CSS px within the canvas, so the
  // block center follows the pointer (offset 60,24 kept from the grab point)
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 100, cy + 60, { steps: 5 });
  await page.mouse.up();
  expect(await blockPos(page, 'mutex-1')).toEqual({ x: 180, y: 500 });
});
