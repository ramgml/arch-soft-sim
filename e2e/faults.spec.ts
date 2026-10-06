// mc-18 — fault injection from the UI: the panel edits scenario.faults, a run
// marks fault events in the log, the canvas highlights the faulted target
// (window.__praxis.faultActive), and the exported YAML round-trips the fault.
//
// Canvas geometry contract (see levels.spec.ts): block rect 120×48, top-left
// at grid slot (80 + (n%6)*150, 440 + ⌊n/6⌋*90); ports in (x, y+24), out
// (x+120, y+24).
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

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

/** source-1 → circuit-breaker-2 → service-3 → sink-4 with a service-down
 *  fault on service-3 at 1 s of virtual time. */
async function openFaultChain(page: Page): Promise<void> {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  for (const type of ['source', 'circuit-breaker', 'service', 'sink']) {
    await page.click(`[data-testid="palette-${type}"]`);
  }
  // grid slots: source (80,440), breaker (230,440), service (380,440), sink (530,440)
  await wire(page, out(80, 440), inp(230, 440));
  await wire(page, out(230, 440), inp(380, 440));
  await wire(page, out(380, 440), inp(530, 440));

  await page.selectOption('[data-testid="fault-new-action"]', 'service-down');
  await page.selectOption('[data-testid="fault-new-target"]', 'service-3');
  await page.fill('[data-testid="fault-new-at"]', '1000000');
  await page.click('[data-testid="fault-add"]');
  await expect(page.locator('[data-testid="fault-row-0"]')).toContainText('service-down');
  await expect(page.locator('[data-testid="fault-row-0"]')).toContainText('service-3');
}

async function exportYaml(page: Page): Promise<string> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('[data-testid="sandbox-export"]'),
  ]);
  const path = await download.path();
  return readFileSync(path!, 'utf8');
}

test('fault injection panel: add fault → run → marked log, active target, YAML round-trip', async ({ page }) => {
  await openFaultChain(page);

  // the exported YAML carries the fault exactly as authored (UI→YAML leg)
  const yaml = await exportYaml(page);
  expect(yaml).toMatch(/faults:\s*\n\s*- at: 1000000\s*\n\s*action: service-down\s*\n\s*target: service-3/);

  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });

  // the breaker isolates the downed service: fault events are marked; among
  // them the breaker-open transition (the outage window produces hundreds of
  // fast-fails after it, so search rather than take the first marked row)
  const marked = page.locator('[data-testid="run-log"] li[data-fault="true"]');
  await expect(marked.first()).toBeVisible();
  await expect(page.locator('[data-testid="run-log"] li[data-fault="true"]', { hasText: 'breaker-open' }).first()).toContainText('breaker-open');

  // canvas highlight: once playback crosses the fault moment the target joins
  // the active set (sticky — no service-up counterpart)
  await expect
    .poll(
      async () =>
        page.evaluate((): string[] => {
          // CanvasHost.tsx installs this test hook; it is absent from DOM lib types
          const w = window as { __praxis?: { faultActive(): string[] } };
          return w.__praxis ? w.__praxis.faultActive() : [];
        }),
      { timeout: 15_000 },
    )
    .toContain('service-3');
});

test('faults persist across reload (sandbox autosave restores the panel)', async ({ page }) => {
  await openFaultChain(page);
  await page.reload();
  // mc-44: the route is persisted — the sandbox reopens directly
  await expect(page.locator(canvas)).toBeVisible();
  await expect(page.locator('[data-testid="fault-row-0"]')).toContainText('service-down');

  // round-trip leg 2: YAML → store on reload → export again is stable
  const yaml = await exportYaml(page);
  expect(yaml).toMatch(/action: service-down\s*\n\s*target: service-3/);
});
