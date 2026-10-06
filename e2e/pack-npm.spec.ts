// P4 DoD — npm distribution of packs and UI visualizers:
//   - the BUILT npm tarball of templates/praxis-pack installs through the UI
//     file picker (`.tgz` upload) — no CDN, no backend (architecture § 5);
//   - the pack's `provides.visualizers` ESM chunk (engine § 9) renders in the
//     run panel during a run and stays a pure event-log consumer: two runs of
//     the same (snapshot, params, seed) produce identical logs and identical
//     visualizer output (the engine is untouched, engine § 3);
//   - the bundled agent-lab pack ships `agent-lab/graph-view` the same way.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const TEMPLATE = join(process.cwd(), 'templates/praxis-pack');
const out = mkdtempSync(join(tmpdir(), 'praxis-pack-e2e-'));
execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: TEMPLATE, stdio: 'pipe' });
const tarballName = execFileSync('npm', ['pack', '--pack-destination', out], { cwd: TEMPLATE, stdio: 'pipe' })
  .toString()
  .trim()
  .split('\n')
  .pop()!;
const tarball = readFileSync(join(out, tarballName));
test.afterAll(() => rmSync(out, { recursive: true, force: true }));

const TRACK = 'track-acme-lab/acme-track';
const LEVEL = 'level-acme-lab/flow-basics';
const VIZ = 'visualizer-acme-lab/flow-view';

async function importTarball(page: Page): Promise<void> {
  await page.goto('/');
  await page.setInputFiles('[data-testid="pack-file-input"]', [{ name: tarballName, mimeType: 'application/gzip', buffer: tarball }]);
  await expect(page.locator('[data-testid="pack-note"]')).toContainText('installed');
}

test.describe('npm pack distribution + visualizers (Phase 4)', () => {
  test('the built tarball imports as a pack from the file picker (no CDN)', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toHaveCount(0);
    await importTarball(page);
    await expect(page.locator(`[data-testid="pack-acme-lab"]`)).toBeVisible();
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toBeVisible();
    await expect(page.locator(`[data-testid="${LEVEL}"]`)).toBeVisible();
  });

  test('the pack visualizer renders during a run — and the run stays deterministic', async ({ page }) => {
    await importTarball(page);
    await page.click(`[data-testid="${LEVEL}"]`);
    await expect(page.locator('[data-testid="canvas"]')).toBeVisible();
    await page.click('[data-testid="run-btn"]');
    // mounted for the run (engine § 9) and fed the event log
    await expect(page.locator(`[data-testid="${VIZ}"]`)).toBeVisible();
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
    const viz = page.locator(`[data-testid="${VIZ}"] .visualizer-host`);
    await expect(viz).toContainText(/events: \d+/);
    await expect(viz).toContainText('status: completed');
    const firstViz = await viz.innerText();
    const firstLog = await page.locator('[data-testid="run-log"]').innerText();
    expect(firstViz).toMatch(/tasks: \d+/);

    // same (snapshot, params, seed) → identical event log and identical
    // visualizer output: the visualizer changed nothing (engine § 3)
    await page.click('[data-testid="run-btn"]');
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
    await expect(viz).toContainText('status: completed');
    expect(await viz.innerText()).toBe(firstViz);
    expect(await page.locator('[data-testid="run-log"]').innerText()).toBe(firstLog);
  });

  test('agent-lab ships its graph-view visualizer (bundled pack)', async ({ page }) => {
    await page.goto('/');
    await page.click('[data-testid="level-agent-lab/agent-basics"]');
    await page.click('[data-testid="run-btn"]');
    const viz = page.locator('[data-testid="visualizer-agent-lab/graph-view"] .visualizer-host');
    await expect(viz).toBeVisible();
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
    await expect(viz).toContainText(/events: \d+/);
    await expect(viz).toContainText('status: completed');
    await expect(viz).toContainText('started'); // per-block counts render
  });
});
