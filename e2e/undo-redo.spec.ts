// mc-60 — undo/redo (DoD): place → wire → delete edge; Ctrl+Z steps back one
// gesture at a time, Ctrl+Shift+Z redoes; a level switch clears the stacks;
// a run start clears them too (history never rolls a run back).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

type PraxisDebug = {
  blocksOrder: () => string[];
  edgeList: () => { from: string; to: string }[];
  selection: () => { kind: string; id: string } | null;
};

const praxis = (page: Page, fn: keyof PraxisDebug): Promise<unknown> =>
  page.evaluate((name) => (window as unknown as { __praxis: PraxisDebug }).__praxis[name](), fn);

const blockIds = (page: Page): Promise<string[]> => praxis(page, 'blocksOrder') as Promise<string[]>;

const edgePairs = (page: Page): Promise<{ from: string; to: string }[]> =>
  praxis(page, 'edgeList') as Promise<{ from: string; to: string }[]>;

/** Grid slot n: block top-left (80+(n%6)*150, 440+⌊n/6⌋*90); out = right-mid,
 *  inp = left-mid. Palette overlays canvas x < 180 (#23) — clicks stay right of it. */
const slot = (n: number): { x: number; y: number } => ({ x: 80 + (n % 6) * 150, y: 440 + Math.floor(n / 6) * 90 });
const out = (x: number, y: number): { x: number; y: number } => ({ x: x + 120, y: y + 24 });
const inp = (x: number, y: number): { x: number; y: number } => ({ x, y: y + 24 });

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  const box = await page.locator(canvas).boundingBox();
  await page.mouse.click(box!.x + x, box!.y + y);
}

test('Ctrl+Z undoes place/wire/delete one gesture at a time; Ctrl+Shift+Z redoes', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await expect(page.locator('[data-testid="undo-btn"]')).toBeDisabled();

  // place source, place sink, wire them, delete the edge — four commands
  await page.click('[data-testid="palette-source"]');
  await page.click('[data-testid="palette-sink"]');
  const s = slot(0);
  const t = slot(1);
  await clickPoint(page, out(s.x, s.y).x, out(s.x, s.y).y);
  await clickPoint(page, inp(t.x, t.y).x, inp(t.x, t.y).y);
  expect(await edgePairs(page)).toEqual([{ from: 'source-1', to: 'sink-2' }]);
  await clickPoint(page, s.x + 120 + (t.x - s.x - 120) * 0.5, s.y + 24);
  expect((await praxis(page, 'selection'))?.kind).toBe('edge');
  await page.keyboard.press('Delete');
  expect(await edgePairs(page)).toEqual([]);

  // four undos: edge back, wire gone, sink gone, source gone
  await page.keyboard.press('Control+z');
  expect(await edgePairs(page)).toEqual([{ from: 'source-1', to: 'sink-2' }]);
  await page.keyboard.press('Control+z');
  expect(await edgePairs(page)).toEqual([]);
  expect((await blockIds(page)).length).toBe(2);
  await page.keyboard.press('Control+z');
  expect((await blockIds(page)).length).toBe(1);
  await expect(page.locator('[data-testid="redo-btn"]')).toBeEnabled();
  await page.keyboard.press('Control+z');
  expect(await blockIds(page)).toEqual([]);
  await expect(page.locator('[data-testid="undo-btn"]')).toBeDisabled();

  // redo rebuilds history step by step: three redos restore the wire, the
  // fourth re-applies the edge deletion (it is part of the recorded history)
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+Shift+z');
  expect((await blockIds(page)).sort()).toEqual(['sink-2', 'source-1']);
  expect(await edgePairs(page)).toEqual([{ from: 'source-1', to: 'sink-2' }]);
  await page.keyboard.press('Control+Shift+z');
  expect(await edgePairs(page)).toEqual([]);
  await expect(page.locator('[data-testid="redo-btn"]')).toBeDisabled();

  // the toolbar buttons do the same as the hotkeys
  await page.click('[data-testid="undo-btn"]'); // undo the re-applied delete
  expect(await edgePairs(page)).toEqual([{ from: 'source-1', to: 'sink-2' }]);
});

test('a level switch and a run start clear the stacks; undo never rolls a run back', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="palette-source"]');
  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();

  // run start is a load-equivalent boundary: the fresh run owns the store
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="undo-btn"]')).toBeDisabled({ timeout: 15_000 });
  const blocksAfterRun = await blockIds(page);
  // undo on the empty stack is a no-op (dispatchEvent: the button is disabled)
  await page.locator('[data-testid="undo-btn"]').dispatchEvent('click');
  expect(await blockIds(page)).toEqual(blocksAfterRun);

  // level switch clears again (nothing accumulated since the run, place one)
  await page.click('[data-testid="palette-sink"]');
  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();
  // the route is persisted (mc-44) — goto would restore the sandbox; use the UI
  await page.click('[data-testid="back"]');
  await page.click('[data-testid="level-sequential-processing"]');
  await expect(page.locator(canvas)).toBeVisible();
  await expect(page.locator('[data-testid="undo-btn"]')).toBeDisabled();
  await expect(page.locator('[data-testid="redo-btn"]')).toBeDisabled();
});
