// task 76 DoD — auto-fit camera on narrow viewports:
// (1) on level open the whole scene is visible without manual zoom, and the
//     e2e coordinate clicks keep working: at the config viewport
//     (playwright.config.ts) every authored scenario fits the canvas at 1:1,
//     so the fit-on-open camera must resolve to the IDENTITY view — the
//     contract the raw-mouse specs (levels, a-track, …) rely on;
// (2) on window resize the scene never ends up hidden under the right panel
//     (the camera re-fits while it is still auto-managed);
// (3) at 1280×800 every scenario block sits inside the canvas — the bug this
//     task fixes (reproduced on cascading-failure: the world is 1280px, the
//     canvas ~760px, the right half of the scene used to hide under the
//     panel).
// Geometry: block rect is 120×48 with top-left at the scenario (x, y); a
// block maps to canvas px as world * view.scale + view.x/y — the mapping
// `__praxis.view/blockPos` exposes.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

const LEVELS = [
  'aggregates-invariants',
  'anti-corruption-layer',
  'bounded-contexts',
  'cache-heat',
  'caching',
  'cascading-failure',
  'circuit-breaker-trip',
  'consistency-cap',
  'deadlock-starvation',
  'dependency-rule',
  'event-loop',
  'load-balancing',
  'ports-adapters',
  'queues-backpressure',
  'races-and-locks',
  'sequential-processing',
  'sharding-replication',
  'timeouts-retries-dlq',
  'worker-pool',
];

interface View {
  x: number;
  y: number;
  scale: number;
}

// functions do not survive page.evaluate serialization — invoke them inside
// the page and return plain data
const getView = (page: Page): Promise<View> =>
  page.evaluate(() => (window as { __praxis?: { view: () => View } }).__praxis!.view());

/** Blocks whose canvas-px rect escapes the canvas — task 76 DoD 3. */
const outOfBounds = (page: Page): Promise<{ id: string; left: number; top: number; right: number; bottom: number }[]> =>
  page.evaluate(() => {
    const api = (window as {
      __praxis?: {
        view: () => View;
        blocksOrder: () => string[];
        blockPos: (id: string) => { x: number; y: number } | null;
      };
    }).__praxis!;
    const v = api.view();
    const el = document.querySelector('[data-testid="canvas"]') as HTMLElement;
    const bad = [];
    for (const id of api.blocksOrder()) {
      const p = api.blockPos(id);
      if (!p) continue;
      const r = {
        id,
        left: p.x * v.scale + v.x,
        top: p.y * v.scale + v.y,
        right: (p.x + 120) * v.scale + v.x,
        bottom: (p.y + 48) * v.scale + v.y,
      };
      if (r.left < -0.5 || r.top < -0.5 || r.right > el.clientWidth + 0.5 || r.bottom > el.clientHeight + 0.5) {
        bad.push(r);
      }
    }
    return bad;
  });

/** Opens `id`; after the first call navigates via the back button (the route
 *  persists across goto() — a plain reload would restore the old workspace). */
async function openLevel(page: Page, id: string, first: boolean): Promise<void> {
  if (first) await page.goto('/');
  else await page.click('[data-testid="back"]');
  await page.click(`[data-testid="level-${id}"]`);
  await expect(page.locator(canvas)).toBeVisible();
  await page.waitForFunction(() => Boolean((window as { __praxis?: unknown }).__praxis));
}

test.describe('auto-fit camera (task 76)', () => {
  test('every level opens at the identity camera — coordinate clicks keep working', async ({ page }) => {
    // 19 opens + assertions — way past the 90s config timeout
    test.setTimeout(240_000);
    // DoD 1: no manual zoom needed AND the e2e contract holds — at the config
    // viewport every authored scenario is fully inside the canvas at 1:1, so
    // the fit-on-open camera must leave the identity view (screen px == world
    // px) exactly like the pre-task-76 camera did
    let first = true;
    for (const id of LEVELS) {
      await openLevel(page, id, first);
      first = false;
      expect(await getView(page), `view on open: ${id}`).toEqual({ x: 0, y: 0, scale: 1 });
      expect(await outOfBounds(page), `visible on open: ${id}`).toEqual([]);
    }
  });

  test('window resize keeps the whole scene inside the canvas', async ({ page }) => {
    // DoD 2: open wide (identity) → narrow the window (the fit follows, the
    // scene does not hide under the panel) → widen it back (still
    // auto-managed: the identity camera returns)
    await page.goto('/');
    await page.click('[data-testid="level-cascading-failure"]');
    await expect(page.locator(canvas)).toBeVisible();
    await page.waitForFunction(() => Boolean((window as { __praxis?: unknown }).__praxis));
    expect(await getView(page)).toEqual({ x: 0, y: 0, scale: 1 });

    await page.setViewportSize({ width: 1024, height: 768 });
    await expect.poll(() => outOfBounds(page), { timeout: 15_000 }).toEqual([]);

    await page.setViewportSize({ width: 2440, height: 800 });
    await expect.poll(() => getView(page), { timeout: 15_000 }).toEqual({ x: 0, y: 0, scale: 1 });
    expect(await outOfBounds(page)).toEqual([]);
  });

  test.describe('narrow viewport 1280×800', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('every scenario block is inside the canvas without manual zoom', async ({ page }) => {
      test.setTimeout(240_000);
      // DoD 3: the bug viewport (the bug was reproduced on cascading-failure)
      let first = true;
      for (const id of LEVELS) {
        await openLevel(page, id, first);
        first = false;
        expect(await outOfBounds(page), `inside the canvas at 1280×800: ${id}`).toEqual([]);
      }
    });
  });
});
