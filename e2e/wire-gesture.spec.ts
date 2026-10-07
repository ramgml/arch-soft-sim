// task 77 — wire gestures on the canvas:
//  1. the hover tooltip trails the cursor but never intercepts clicks
//     (`pointer-events: none`): wiring an in-port the tooltip covers works
//     on the first click;
//  2. the pending-wire rubber band starts at the out-port center, never at
//     the world origin (0, 0);
//  3. the gesture is abandoned when its source block is deleted or a block
//     drag starts — a broken edge (dangling endpoint) is impossible.
//
// Canvas geometry contract (see dependency-rule.spec.ts): block rect 120×48,
// top-left at grid slot (80 + (n%6)*150, 440 + ⌊n/6⌋*90); ports in (x, y+24),
// out (x+120, y+24). Slots 0/1: mutex-1 (80, 440), mutex-2 (230, 440).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

/** Debug hooks exposed by CanvasHost (see `__praxis` in CanvasHost.tsx). */
type PraxisDebug = {
  pendingWire: () => { blockId: string } | null;
  edgeList: () => { from: string; to: string }[];
  rubberBand: () => { from: { x: number; y: number }; to: { x: number; y: number } } | null;
};

const pendingWire = (page: Page) =>
  page.evaluate(() => (window as unknown as { __praxis: PraxisDebug }).__praxis.pendingWire());
const edgeList = (page: Page) =>
  page.evaluate(() => (window as unknown as { __praxis: PraxisDebug }).__praxis.edgeList());
const rubberBand = (page: Page) =>
  page.evaluate(() => (window as unknown as { __praxis: PraxisDebug }).__praxis.rubberBand());

/** Sandbox with two mutex blocks in grid slots 0/1; returns the canvas origin. */
async function twoBlocks(page: Page): Promise<{ x: number; y: number }> {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="palette-mutex"]');
  await page.click('[data-testid="palette-mutex"]');
  return (await page.locator(canvas).boundingBox())!;
}

test('ports connect under the hover tooltip on the first click', async ({ page }) => {
  const box = await twoBlocks(page);
  const P = (x: number, y: number) => ({ x: box.x + x, y: box.y + y });

  // the out-port of mutex-1 (200, 464) starts the gesture
  await page.mouse.click(P(200, 464).x, P(200, 464).y);
  expect(await pendingWire(page)).toEqual({ blockId: 'mutex-1' });

  // hover mutex-1 near its top-right corner (200, 442): the mc-20 tooltip
  // trails +14/+14 and lands right over mutex-2's in-port (230, 464)
  await page.mouse.move(P(200, 442).x, P(200, 442).y);
  const tt = await page.locator('[data-testid="block-tooltip"]').boundingBox();
  expect(tt).not.toBeNull();
  const port = P(230, 464);
  expect(tt!.x).toBeLessThan(port.x);
  expect(tt!.x + tt!.width).toBeGreaterThan(port.x);
  expect(tt!.y).toBeLessThan(port.y);
  expect(tt!.y + tt!.height).toBeGreaterThan(port.y);

  // the tooltip is click-through: hit-testing at the covered port still
  // resolves to the canvas, not to the tooltip
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.getAttribute('data-testid') ?? null,
    [port.x, port.y],
  );
  expect(hit).toBe('canvas');

  // the completing click lands under the tooltip and wires on the first try
  await page.mouse.click(port.x, port.y);
  expect(await pendingWire(page)).toBeNull();
  expect(await edgeList(page)).toEqual([{ from: 'mutex-1', to: 'mutex-2' }]);
});

test('the rubber band starts at the out-port, not at the world origin', async ({ page }) => {
  const box = await twoBlocks(page);

  // start the gesture without a single canvas pointermove (a tap-style
  // pointerdown) — before the first mouse movement the band must already
  // leave the port center (200, 464), never the world corner (0, 0)
  await page.locator(canvas).dispatchEvent('pointerdown', {
    clientX: box.x + 200,
    clientY: box.y + 464,
    button: 0,
    bubbles: true,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
  });
  expect(await pendingWire(page)).toEqual({ blockId: 'mutex-1' });
  expect(await rubberBand(page)).toEqual({ from: { x: 200, y: 464 }, to: { x: 200, y: 464 } });

  // once the mouse moves, the band end follows the pointer
  await page.mouse.move(box.x + 300, box.y + 600);
  expect(await rubberBand(page)).toEqual({ from: { x: 200, y: 464 }, to: { x: 300, y: 600 } });
});

test('a block drag supersedes the gesture: pendingWire dies on drag start', async ({ page }) => {
  const box = await twoBlocks(page);
  const P = (x: number, y: number) => ({ x: box.x + x, y: box.y + y });

  await page.mouse.click(P(200, 464).x, P(200, 464).y); // start the wire
  expect(await pendingWire(page)).toEqual({ blockId: 'mutex-1' });

  // pressing on a block body starts a drag — the gesture is dropped right
  // there, before the block ever moves
  await page.mouse.move(P(290, 464).x, P(290, 464).y);
  await page.mouse.down();
  expect(await pendingWire(page)).toBeNull();
  await page.mouse.move(P(320, 520).x, P(320, 520).y, { steps: 3 });
  await page.mouse.up();

  // the wire never completes against the moved block
  expect(await edgeList(page)).toEqual([]);
});

test('deleting the wire source abandons the gesture — no broken edge', async ({ page }) => {
  const box = await twoBlocks(page);
  const P = (x: number, y: number) => ({ x: box.x + x, y: box.y + y });

  // select mutex-1 first (a body click selects), then start a wire from it
  await page.mouse.click(P(140, 464).x, P(140, 464).y);
  await page.mouse.click(P(200, 464).x, P(200, 464).y);
  expect(await pendingWire(page)).toEqual({ blockId: 'mutex-1' });

  // Delete removes the selected source block — the gesture dies with it
  await page.keyboard.press('Delete');
  expect(await pendingWire(page)).toBeNull();

  // a later in-port click has nothing to complete: the document must not
  // gain an edge from the deleted block
  await page.mouse.click(P(230, 464).x, P(230, 464).y);
  expect(await pendingWire(page)).toBeNull();
  expect(await edgeList(page)).toEqual([]);
});
