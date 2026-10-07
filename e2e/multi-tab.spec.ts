// mc-56 — cross-tab localStorage races: two tabs of one browser context share
// praxis.progress.v1, and before the fix each tab's commit overwrote the
// other's map (last-writer-wins, storage events unread):
//   1. a win in tab A appears in tab B without a reload (storage-event merge);
//   2. tab B's own win does not erase tab A's badge — the solved maps merge
//      (earliest solvedAt wins), in memory and in storage (a reload keeps it).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';
const A = 'sequential-processing';
const B = 'worker-pool';

/** The local solved record (architecture § 7) a win writes first. */
const solvedInStorage = (page: Page, levelId: string): Promise<boolean> =>
  page.evaluate((id) => {
    try {
      const doc = JSON.parse(localStorage.getItem('praxis.progress.v1') ?? '{}') as Record<
        string,
        { solved?: boolean }
      >;
      return doc[id]?.solved === true;
    } catch {
      return false;
    }
  }, levelId);

/** Opens the level and runs it to the win (all objectives satisfied). */
async function winLevel(page: Page, levelId: string, prepare?: (page: Page) => Promise<void>): Promise<void> {
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator(canvas)).toBeVisible();
  if (prepare) await prepare(page);
  await page.click('[data-testid="run-btn"]');
  // task 71: a computed win is counted only after watching/confirming it —
  // confirm keeps the assertions deterministic (the button is gone once the
  // replay played the run out on its own)
  await page.locator('[data-testid="confirm-result"]').click({ timeout: 30_000 }).catch(() => {});
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible({ timeout: 30_000 });
}

test('a win in tab A reaches tab B live, and tab B’s own win keeps tab A’s badge', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.locator(`[data-testid="level-${A}"]`)).toBeVisible();

  // tab B shares the browser context (and localStorage) and sits on the Library
  const b = await context.newPage();
  await b.goto('/');
  await expect(b.locator(`[data-testid="level-${A}"]`)).toBeVisible();
  // a DOM marker does not survive a reload — its survival proves B never
  // reloaded when the badge arrives
  await b.evaluate(() => {
    document.body.dataset.mc56 = 'alive';
  });

  // tab A wins level A
  await winLevel(page, A);
  await expect.poll(() => solvedInStorage(page, A), { timeout: 15_000 }).toBe(true);

  // B sees the badge without a reload — the storage event merged into B's map
  await expect(b.locator(`[data-testid="level-solved-${A}"]`)).toBeVisible();
  expect(await b.evaluate(() => document.body.dataset.mc56)).toBe('alive');

  // tab B wins level B — its commit must not wipe A's record anywhere
  await winLevel(b, B, async (p) => {
    await p.fill('[data-testid="param-workers"]', '16');
  });
  await expect.poll(() => solvedInStorage(b, B), { timeout: 15_000 }).toBe(true);

  // A's badge survived B's write, and A sees B's win live too
  await page.click('[data-testid="back"]');
  await expect(page.locator(`[data-testid="level-solved-${A}"]`)).toBeVisible();
  await expect(page.locator(`[data-testid="level-solved-${B}"]`)).toBeVisible();

  // a reload reads the storage record itself — it holds the union, so the
  // badge won in A does not disappear after B's commit
  await page.reload();
  await expect(page.locator(`[data-testid="level-solved-${A}"]`)).toBeVisible();
  await expect(page.locator(`[data-testid="level-solved-${B}"]`)).toBeVisible();

  // same for tab B: both badges survive its reload
  await b.click('[data-testid="back"]');
  await b.reload();
  await expect(b.locator(`[data-testid="level-solved-${A}"]`)).toBeVisible();
  await expect(b.locator(`[data-testid="level-solved-${B}"]`)).toBeVisible();
});

test('a competing tab’s sandbox save raises a conflict note until this tab edits', async ({ page, context }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // tab B shares the context: A's navigation persisted the sandbox route, so
  // B reopens the very same sandbox workspace (route-persist) — exactly the
  // competing-editor setup the warning is for
  const b = await context.newPage();
  await b.goto('/');
  await expect(b.locator(canvas)).toBeVisible();

  // tab A edits — its autosave overwrites the shared slot; B is warned instead
  // of silently losing its copy on the next save
  await page.click('[data-testid="palette-source"]');
  await expect(b.locator('[data-testid="sandbox-conflict"]')).toBeVisible();

  // B's own edit clears the note — from here its copy is the one being saved
  await b.click('[data-testid="palette-source"]');
  await expect(b.locator('[data-testid="sandbox-conflict"]')).toHaveCount(0);
});
