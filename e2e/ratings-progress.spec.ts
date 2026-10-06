// P4 DoD — ratings and progress saving (community-backend.md § /items/{id}/rate
// and § /progress, architecture.md § 7 progress saving):
//   1. win a level → the progress record reaches the community service → the
//      completion badge renders in the Library after a reload;
//   2. rate an item 1–5 → the recomputed average is visible to other devices;
//   3. stop the service → the community features degrade gracefully, local
//      results are not lost → the queued records sync when the service returns.
// The outage test owns its own service instance (temp data dir, port 4175) and
// proxies the browser's /api/v1 traffic to it, so stopping it is a real process
// stop without touching the shared service the other specs use.
import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const API = 'http://localhost:4174/api/v1';
const canvas = '[data-testid="canvas"]';

const out = (x: number, y: number) => ({ x: x + 120, y: y + 24 });
const inp = (x: number, y: number) => ({ x, y: y + 24 });

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  await page.locator(canvas).click({ position: { x, y } });
}

async function wire(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await clickPoint(page, from.x, from.y);
  await clickPoint(page, to.x, to.y);
}

/** source-1 → circuit-breaker-2 → service-3 → sink-4 with a service-down fault —
 *  the smallest publishable sandbox scene (the community.spec.ts chain). */
async function buildFaultChain(page: Page): Promise<void> {
  for (const type of ['source', 'circuit-breaker', 'service', 'sink']) {
    await page.click(`[data-testid="palette-${type}"]`);
  }
  await wire(page, out(80, 440), inp(230, 440));
  await wire(page, out(230, 440), inp(380, 440));
  await wire(page, out(380, 440), inp(530, 440));

  await page.selectOption('[data-testid="fault-new-action"]', 'service-down');
  await page.selectOption('[data-testid="fault-new-target"]', 'service-3');
  await page.fill('[data-testid="fault-new-at"]', '1000000');
  await page.click('[data-testid="fault-add"]');
}

/** Opens the level and runs it to the win (all objectives satisfied). */
async function winLevel(page: Page, levelId: string, prepare?: (page: Page) => Promise<void>): Promise<void> {
  await page.goto('/');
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

test('win → progress on the service → completion badge in Library after reload', async ({ page, request }) => {
  await winLevel(page, 'sequential-processing');

  // the run:end win reached the service: PUT /progress/sequential-processing
  await expect.poll(() => deviceToken(page), { timeout: 15_000 }).not.toBe('');
  const token = await deviceToken(page);
  await expect
    .poll(() => solvedLevels(API, request, token), { timeout: 15_000 })
    .toContain('sequential-processing');

  // the badge survives a reload (local record + service merge, architecture § 7);
  // mc-44: the reload reopens the level workspace — Library is one `back` away.
  // Probes pin down which side loses the record if this ever flakes again.
  const docBefore = await page.evaluate(() => localStorage.getItem('praxis.progress.v1'));
  await page.reload();
  const docAfter = await page.evaluate(() => localStorage.getItem('praxis.progress.v1'));
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="back"]');
  const docInLibrary = await page.evaluate(() => localStorage.getItem('praxis.progress.v1'));
  await expect(
    docInLibrary !== null && docInLibrary.includes('sequential-processing'),
    `progress doc before=${docBefore} after=${docAfter} inLibrary=${docInLibrary}`,
  ).toBe(true);
  await expect(page.locator('[data-testid="level-solved-sequential_processing"]')).toBeVisible();
});

test('rate 1–5 → the average recomputes and other devices see it', async ({ page, browser }) => {
  // the author publishes an item to rate (the § 6 triple, service assigns the id)
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await buildFaultChain(page);
  const title = `Ratings e2e ${Date.now()}`;
  await page.fill('[data-testid="publish-title"]', title);
  await page.click('[data-testid="publish-btn"]');
  const note = page.locator('[data-testid="publish-note"]');
  await expect(note).toContainText('published', { timeout: 20_000 });
  const itemId = /([0-9A-HJKMNP-TV-Z]{26})/.exec((await note.textContent()) ?? '')?.[1];
  expect(itemId).toBeTruthy();

  // the author rates 5 — the row aggregate updates from the service response
  await page.click('[data-testid="back"]');
  await page.click('[data-testid="tab-community"]');
  const row = page.locator(`[data-testid="community-item"][data-item-id="${itemId}"]`);
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row.locator('[data-testid="community-rating"]')).toContainText('★ 0.0 (0)');
  await row.locator('[data-testid="community-rate-5"]').click();
  await expect(row.locator('[data-testid="community-rating"]')).toContainText('★ 5.0 (1)');

  // another device sees the average and rates 3 → the aggregate is now 4.0 over 2
  const fresh = await browser.newContext({ viewport: { width: 1800, height: 800 } });
  const p2 = await fresh.newPage();
  await p2.goto('/');
  await p2.click('[data-testid="tab-community"]');
  const row2 = p2.locator(`[data-testid="community-item"][data-item-id="${itemId}"]`);
  await expect(row2.locator('[data-testid="community-rating"]')).toContainText('★ 5.0 (1)', { timeout: 20_000 });
  await row2.locator('[data-testid="community-rate-3"]').click();
  await expect(row2.locator('[data-testid="community-rating"]')).toContainText('★ 4.0 (2)');
  await fresh.close();

  // and back: the author's list carries the recomputed average after a reload
  await page.reload();
  await page.click('[data-testid="tab-community"]');
  await expect(row.locator('[data-testid="community-rating"]')).toContainText('★ 4.0 (2)', { timeout: 20_000 });
});

// ---- outage: a real service stop (own instance + proxied browser traffic) ---

const OUTAGE_PORT = 4175;
const OUTAGE_API = `http://localhost:${OUTAGE_PORT}/api/v1`;

function startService(dataDir: string): ChildProcess {
  // detached: the stop below kills the whole pnpm → tsx → service group
  return spawn('pnpm', ['-F', '@praxis/server', 'run', 'start'], {
    cwd: join(__dirname, '..'),
    env: { ...process.env, PRAXIS_COMMUNITY_PORT: String(OUTAGE_PORT), PRAXIS_COMMUNITY_DATA: dataDir },
    stdio: 'ignore',
    detached: true,
  });
}

async function stopService(child: ChildProcess): Promise<void> {
  const exited = new Promise((resolve) => child.once('exit', resolve));
  process.kill(-child.pid!, 'SIGTERM');
  await exited;
  // the group kill takes down the tsx server too — wait until the port is free
  await expect
    .poll(async () => {
      try {
        await fetch(`${OUTAGE_API}/items`);
        return false;
      } catch {
        return true;
      }
    }, { timeout: 15_000 })
    .toBe(true);
}

async function waitService(): Promise<void> {
  await expect
    .poll(async () => {
      try {
        return (await fetch(`${OUTAGE_API}/items`)).status;
      } catch {
        return 0;
      }
    }, { timeout: 30_000 })
    .toBe(200);
}

/** Forwards the SPA's /api/v1 traffic to the test-owned service instance. */
async function proxyToOutageService(route: Route): Promise<void> {
  const url = new URL(route.request().url());
  try {
    const response = await route.fetch({ url: `http://localhost:${OUTAGE_PORT}${url.pathname}${url.search}` });
    await route.fulfill({ response });
  } catch {
    await route.abort('connectionrefused'); // the service is down
  }
}

test('service stop → degradation, local results survive, the outbox syncs on recovery', async ({ page, request }) => {
  test.setTimeout(150_000);
  const dataDir = mkdtempSync(join(tmpdir(), 'praxis-community-'));
  let service = startService(dataDir);
  await waitService();
  await page.route('**/api/v1/**', proxyToOutageService);

  // online: a win reaches the service
  await winLevel(page, 'sequential-processing');
  await expect.poll(() => deviceToken(page), { timeout: 15_000 }).not.toBe('');
  const token = await deviceToken(page);
  await expect
    .poll(() => solvedLevels(OUTAGE_API, request, token), { timeout: 15_000 })
    .toContain('sequential-processing');

  // ---- the service stops
  await stopService(service);

  // degradation: the Community tab reports the outage, the app keeps working
  await page.click('[data-testid="back"]');
  await page.click('[data-testid="tab-community"]');
  await expect(page.locator('[data-testid="community-note"]')).toContainText('unavailable', { timeout: 20_000 });

  // local results are not lost: the earlier win still carries its badge …
  await page.click('[data-testid="tab-library"]');
  await expect(page.locator('[data-testid="level-solved-sequential-processing"]')).toBeVisible();

  // … and a win while the service is down is kept locally too
  await page.click('[data-testid="level-worker-pool"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.fill('[data-testid="param-workers"]', '16');
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible({ timeout: 30_000 });
  await page.click('[data-testid="back"]');
  await page.reload(); // an outage reload must not lose the local records
  await expect(page.locator('[data-testid="level-solved-sequential-processing"]')).toBeVisible();
  await expect(page.locator('[data-testid="level-solved-worker-pool"]')).toBeVisible();

  // ---- the service returns
  service = startService(dataDir);
  await waitService();

  // boot sync flushes the outbox: both wins land on the service
  await page.reload();
  await expect
    .poll(() => solvedLevels(OUTAGE_API, request, token), { timeout: 30_000 })
    .toEqual(expect.arrayContaining(['sequential-processing', 'worker-pool']));

  await stopService(service);
});
