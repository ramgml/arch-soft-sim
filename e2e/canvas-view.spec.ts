// task 59 DoD — canvas camera and responsive host:
// (a) the whole workspace fits a 1366×768 window without horizontal clipping;
// (b) wheel zooms to the cursor; empty-space drag pans; reset returns to the
//     identity camera (the identity camera is the contract coordinate-based
//     clicks in the older specs rely on);
// (c) a block dragged beyond the visible edge comes back with the fit button.
//
// The camera never touches the store: hit testing and scenario coordinates
// stay in world space; `__praxis.view/blockPos` expose the mapping for
// assertions.
import { expect, test, type Page } from '@playwright/test';

// task 76 (согласование): the coordinate math below is written for the
// canonical layout where the canvas column is EXACTLY the 1280×800 world
// (palette 180 + scene 1280 + right panel 340 at 1800×800 — see the
// playwright.config.ts layout comment): view = (−160, −100) at 1.25 and the
// block landing at (1084, 688) follow from it. The config's default viewport
// is wider (task 76 keeps every level at the identity camera there), so pin
// this file to the layout its numbers assume. Nothing about the app differs —
// only the window size.
test.use({ viewport: { width: 1800, height: 800 } });

const canvas = '[data-testid="canvas"]';

interface View {
  x: number;
  y: number;
  scale: number;
}

// functions do not survive page.evaluate serialization — invoke them inside
// the page and return plain data
const getView = (page: Page): Promise<View> =>
  page.evaluate(() => (window as { __praxis?: { view: () => View } }).__praxis!.view());

const getBlockPos = (page: Page, id: string): Promise<{ x: number; y: number } | null> =>
  page.evaluate(
    (blockId) => (window as { __praxis?: { blockPos: (id: string) => { x: number; y: number } | null } }).__praxis!.blockPos(blockId),
    id,
  );

async function openLevel(page: Page): Promise<void> {
  await page.goto('/');
  await page.click('[data-testid="level-sequential-processing"]');
  await expect(page.locator(canvas)).toBeVisible();
}

test.describe('canvas camera (task 59)', () => {
  test('wheel zooms to the cursor', async ({ page }) => {
    await openLevel(page);
    await page.locator(canvas).hover({ position: { x: 400, y: 300 } });
    await page.mouse.wheel(0, -240);
    const v = await getView(page);
    // zoom-to-cursor: the world point under the cursor stays put
    expect(v.scale).toBeCloseTo(1.1, 5);
    expect(v.x).toBeCloseTo(400 - 400 * 1.1, 5);
    expect(v.y).toBeCloseTo(300 - 300 * 1.1, 5);
    await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('110%');

    await page.mouse.wheel(0, 240);
    const back = await getView(page);
    expect(back.scale).toBeCloseTo(1, 5);
    expect(back.x).toBeCloseTo(0, 5);
    expect(back.y).toBeCloseTo(0, 5);
  });

  test('empty-space drag pans; reset returns to identity', async ({ page }) => {
    await openLevel(page);
    const box = await page.locator(canvas).boundingBox();
    // empty spot: below the authored row (y 200–248) and left of the wire
    await page.mouse.move(box!.x + 200, box!.y + 600);
    await page.mouse.down();
    await page.mouse.move(box!.x + 320, box!.y + 660, { steps: 5 });
    await page.mouse.up();
    expect(await getView(page)).toEqual({ x: 120, y: 60, scale: 1 });

    await page.click('[data-testid="zoom-reset"]');
    expect(await getView(page)).toEqual({ x: 0, y: 0, scale: 1 });
    await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('100%');
  });

  test('fit brings a block dragged beyond the visible edge back into view', async ({ page }) => {
    await openLevel(page);
    // zoom-in centers on the canvas: view = (-160, -100) at 1.25 — the
    // visible world window shrinks to x 128…1152, y 80…720
    await page.click('[data-testid="zoom-in"]');
    await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('125%');
    const v1 = await getView(page);
    expect(v1.scale).toBeCloseTo(1.25, 5);

    // drag the sink block (world center 780, 224 → CSS 815, 180) to the
    // bottom-right of the CANVAS (CSS 1270, 790 = world center 1144, 712)
    const box = await page.locator(canvas).boundingBox();
    await page.mouse.move(box!.x + 780 * v1.scale + v1.x, box!.y + 224 * v1.scale + v1.y);
    await page.mouse.down();
    await page.mouse.move(box!.x + 1270, box!.y + 790, { steps: 8 });
    await page.mouse.up();
    expect(await getBlockPos(page, 'snk')).toEqual({ x: 1084, y: 688 });

    // the block's right/bottom edge is beyond the visible world window
    const pos = (await getBlockPos(page, 'snk'))!;
    expect(pos.x + 120).toBeGreaterThan((box!.width - v1.x) / v1.scale);
    expect(pos.y + 48).toBeGreaterThan((box!.height - v1.y) / v1.scale);

    // fit must bring the whole world back into view, block included
    await page.click('[data-testid="zoom-fit"]');
    const v2 = await getView(page);
    const box2 = await page.locator(canvas).boundingBox();
    const left = pos.x * v2.scale + v2.x;
    const top = pos.y * v2.scale + v2.y;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left + 120 * v2.scale).toBeLessThanOrEqual(box2!.width);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + 48 * v2.scale).toBeLessThanOrEqual(box2!.height);
  });
});

test.describe('responsive host (task 59)', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test('the workspace fits a 1366×768 window without clipping', async ({ page }) => {
    await openLevel(page);
    // no horizontal page scroll — the fixed 1800px min-width is gone
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1366);
    // the right panel (run controls) is fully inside the viewport
    const runBox = await page.locator('[data-testid="run-btn"]').boundingBox();
    expect(runBox).not.toBeNull();
    expect(runBox!.x + runBox!.width).toBeLessThanOrEqual(1366);
    // and the canvas host took the remaining column
    const box = await page.locator(canvas).boundingBox();
    expect(box!.width).toBeGreaterThan(800);
    await expect(page.locator('[data-testid="canvas-controls"]')).toBeVisible();
  });
});
