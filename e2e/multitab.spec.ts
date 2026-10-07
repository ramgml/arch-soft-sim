// Multi-tab consistency (fix(ui) мульти-таб): browser tabs share the
// localStorage slots and raw writes are last-writer-wins — without a `storage`-
// event merge a win made in tab A is clobbered by the next write from tab B and
// its badge disappears forever after a reload. Two pages of ONE context share
// the storage, so they are exactly the two competing tabs:
//   1. concurrent wins in both tabs → each tab sees BOTH badges without a
//      reload, and a reload loses neither — the solved maps merged, they did
//      not overwrite each other;
//   2. the wins land under ONE device identity (ensureDevice single-flight +
//      Web Locks) — one history, not two half-histories;
//   3. two tabs in the sandbox surface the competing-tab warning instead of
//      silently autosaving over each other.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const API = 'http://localhost:4174/api/v1';
const canvas = '[data-testid="canvas"]';

/** Opens the level and runs it to the win (all objectives satisfied). */
async function winLevel(page: Page, levelId: string, prepare?: (page: Page) => Promise<void>): Promise<void> {
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator(canvas)).toBeVisible();
  if (prepare) await prepare(page);
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible({ timeout: 30_000 });
}

/** The anonymous device token (§ Identification) the SPA keeps in localStorage. */
const deviceToken = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const raw = localStorage.getItem('praxis.device.v1');
    return raw ? (JSON.parse(raw) as { token?: string }).token ?? '' : '';
  });

/** Solved level ids held by the service for the device token. */
async function solvedLevels(base: string, request: APIRequestContext, token: string): Promise<string[]> {
  const res = await request.get(`${base}/progress`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok()) return [];
  const body = (await res.json()) as { items: { levelId: string; solved: boolean }[] };
  return body.items.filter((r) => r.solved).map((r) => r.levelId);
}

test('wins in two tabs merge: both badges live in both tabs and survive reloads', async ({ page, context, request }) => {
  test.setTimeout(150_000);
  const pageB = await context.newPage();
  await Promise.all([page.goto('/'), pageB.goto('/')]);
  await expect(page.locator('[data-testid="sandbox-card"]')).toBeVisible();
  await expect(pageB.locator('[data-testid="sandbox-card"]')).toBeVisible();

  // concurrent wins — the racy localStorage writes this fix is about (both
  // tabs also race for the device identity: it must end up shared, not doubled)
  await Promise.all([
    winLevel(page, 'sequential-processing'),
    winLevel(pageB, 'worker-pool', (p) => p.fill('[data-testid="param-workers"]', '16')),
  ]);

  // tab B sees tab A's win WITHOUT a reload — the storage event merged it in
  await pageB.click('[data-testid="back"]');
  await expect(pageB.locator('[data-testid="level-solved-worker-pool"]')).toBeVisible();
  await expect(pageB.locator('[data-testid="level-solved-sequential-processing"]')).toBeVisible({ timeout: 15_000 });

  // …and tab A keeps its own badge while seeing the one from tab B
  await page.click('[data-testid="back"]');
  await expect(page.locator('[data-testid="level-solved-sequential-processing"]')).toBeVisible();
  await expect(page.locator('[data-testid="level-solved-worker-pool"]')).toBeVisible({ timeout: 15_000 });

  // one identity, one history: the service holds both wins under the same
  // token (split identities would leave each half under a different device)
  const token = await deviceToken(page);
  expect(token).not.toBe('');
  expect(await deviceToken(pageB)).toBe(token);
  await expect
    .poll(() => solvedLevels(API, request, token), { timeout: 15_000 })
    .toEqual(expect.arrayContaining(['sequential-processing', 'worker-pool']));

  // the merge is persisted, not just rendered — a reload keeps both badges in
  // both tabs (the bug: tab B's write erased tab A's win forever)
  await Promise.all([page.reload(), pageB.reload()]);
  await expect(page.locator('[data-testid="level-solved-sequential-processing"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-testid="level-solved-worker-pool"]')).toBeVisible();
  await expect(pageB.locator('[data-testid="level-solved-sequential-processing"]')).toBeVisible();
  await expect(pageB.locator('[data-testid="level-solved-worker-pool"]')).toBeVisible();
});

test('two tabs editing the sandbox warn instead of silently overwriting each other', async ({ page, context }) => {
  test.setTimeout(120_000);
  const pageB = await context.newPage();
  await Promise.all([page.goto('/'), pageB.goto('/')]);
  await Promise.all([
    page.click('[data-testid="sandbox-card"]'),
    pageB.click('[data-testid="sandbox-card"]'),
  ]);
  await expect(page.locator(canvas)).toBeVisible();
  await expect(pageB.locator(canvas)).toBeVisible();

  // a mutation autosaves the shared sandbox slot in tab A — tab B must not
  // silently lose edits to it: the competing-tab warning shows (dismissible)
  await page.click('[data-testid="palette-source"]');
  await expect(pageB.locator('[data-testid="sandbox-conflict"]')).toBeVisible({ timeout: 15_000 });
  await expect(pageB.locator('[data-testid="sandbox-conflict-dismiss"]')).toBeVisible();
});
