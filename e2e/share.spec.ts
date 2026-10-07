// P4 DoD — sharing without a backend (architecture § 6): a share link carries
// scenario snapshot + params + seed; opening it in a fresh browser context
// restores the scene and reproduces the run's event log identically (engine § 3
// determinism). YAML import is strictly validated (data-model § 6): a broken
// document shows readable findings and leaves the scene untouched.
//
// Canvas geometry contract (see levels.spec.ts): block rect 120×48, top-left
// at grid slot (80 + (n%6)*150, 440 + ⌊n/6⌋*90); ports in (x, y+24), out
// (x+120, y+24).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

/** Debug hook exposed by CanvasHost.tsx. */
type PraxisDebug = {
  blocksOrder: () => string[];
  blockPos: (id: string) => { x: number; y: number } | null;
};

const blocksOrder = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __praxis: PraxisDebug }).__praxis.blocksOrder());

const blockPos = (page: Page, id: string): Promise<{ x: number; y: number } | null> =>
  page.evaluate((bid) => (window as unknown as { __praxis: PraxisDebug }).__praxis.blockPos(bid), id);

const out = (x: number, y: number) => ({ x: x + 120, y: y + 24 });
const inp = (x: number, y: number) => ({ x, y: y + 24 });

async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  await page.locator(canvas).click({ position: { x, y } });
}

async function wire(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await clickPoint(page, from.x, from.y);
  await clickPoint(page, to.x, to.y);
}

/** source-1 → circuit-breaker-2 → service-3 → sink-4 (seed-drawn service
 *  latencies) with a service-down fault on service-3 at 1 s — the
 *  faults.spec.ts chain. */
async function buildFaultChain(page: Page): Promise<void> {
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
}

/** The rendered run-log rows — the run's event log as the UI shows it. */
const logRows = (page: Page): Promise<string[]> =>
  page.$$eval('[data-testid="run-log"] li', (rows) => rows.map((r) => r.textContent ?? ''));

async function runToCompletion(page: Page): Promise<string[]> {
  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
  await expect(page.locator('[data-testid="run-log"]')).toBeVisible();
  return logRows(page);
}

test('share link: snapshot + params + seed reproduce the run in a fresh browser context', async ({ page, browser }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // a non-default seed travels through the link (a dropped seed would silently
  // fall back to 12345 and fail the log comparison below)
  await page.fill('[data-testid="sandbox-seed"]', '4242');
  await buildFaultChain(page);
  const originalOrder = await blocksOrder(page);
  const originalLog = await runToCompletion(page);

  // share: the link appears (and is copied when the clipboard allows it)
  await page.click('[data-testid="share-btn"]');
  const link = await page.inputValue('[data-testid="share-link"]');
  expect(link).toContain('#s=s1.');
  expect(link).toMatch(/^[A-Za-z0-9:./_-]+#s=[A-Za-z0-9._-]+$/);

  // fresh browser context — no localStorage, no history: the route alone must
  // restore the scenario
  const fresh = await browser.newContext({ viewport: { width: 1800, height: 800 } });
  const shared = await fresh.newPage();
  await shared.goto(link);
  await expect(shared.locator(canvas)).toBeVisible();
  await expect.poll(() => blocksOrder(shared)).toEqual(originalOrder);
  await expect(shared.locator('[data-testid="mode-select"]')).toHaveValue('concurrency');
  expect(await blockPos(shared, 'service-3')).toEqual({ x: 380, y: 440 });

  // the same triple replays the run identically — engine § 3 determinism
  const sharedLog = await runToCompletion(shared);
  expect(sharedLog).toEqual(originalLog);
  const rerunLog = await runToCompletion(shared);
  expect(rerunLog).toEqual(originalLog);
  await fresh.close();

  // sanity of the comparison: the log IS seed-drawn, so equality above is not
  // vacuous — a different seed changes it
  await page.fill('[data-testid="sandbox-seed"]', '777');
  const otherSeedLog = await runToCompletion(page);
  expect(otherSeedLog).not.toEqual(originalLog);
});

test('importing broken YAML shows readable findings and leaves the scene untouched', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.click('[data-testid="palette-mutex"]');
  const before = await blocksOrder(page);
  expect(before).toEqual(['mutex-1']);

  const errors = page.locator('[data-testid="import-errors"] li');

  // 1. YAML syntax error
  await page.fill('[data-testid="import-text"]', 'apiVersion: praxis/v1\nkind: SandboxScenario\nblocks: [\n');
  await page.click('[data-testid="import-btn"]');
  await expect(errors.first()).toBeVisible();
  await expect(errors.first()).toHaveAttribute('data-rule', 'yaml');
  await expect(errors.first()).toContainText(/line \d+/);

  // 2. schema error (valid YAML, invalid document)
  await page.fill(
    '[data-testid="import-text"]',
    'apiVersion: praxis/v1\nkind: SandboxScenario\nmetadata: { id: bad-scenario }\n',
  );
  await page.click('[data-testid="import-btn"]');
  await expect(page.locator('[data-testid="import-errors"] li[data-rule="schema"]').first()).toBeVisible();
  await expect(page.locator('[data-testid="import-errors"]')).toContainText('metadata.title');

  // 3. graph-rule error (edge references an unknown block)
  await page.fill(
    '[data-testid="import-text"]',
    [
      'apiVersion: praxis/v1',
      'kind: SandboxScenario',
      'metadata: { id: bad-scenario, title: Bad, mode: concurrency, difficulty: 1, version: 1 }',
      'blocks: [{ id: source-1, type: source, x: 0, y: 0 }]',
      'edges: [{ id: e1, from: { block: source-1, port: out }, to: { block: ghost-9, port: in } }]',
    ].join('\n'),
  );
  await page.click('[data-testid="import-btn"]');
  await expect(page.locator('[data-testid="import-errors"] li[data-rule="edge-endpoints"]').first()).toBeVisible();

  // every rejection left the scene exactly as it was — still the sandbox with
  // the placed mutex
  expect(await blocksOrder(page)).toEqual(before);
  expect(await blockPos(page, 'mutex-1')).toEqual({ x: 80, y: 440 });
  await expect(page.locator('[data-testid="sandbox-save"]')).toBeVisible();
});

test('importing a valid scenario file opens it (unicode intact) and it runs', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  const yaml = [
    'apiVersion: praxis/v1',
    'kind: SandboxScenario',
    'metadata: { id: imported-uni, title: "Импорт 🎄", titleRu: "Импорт", mode: concurrency, difficulty: 1, version: 1 }',
    'blocks:',
    '  - { id: source-1, type: source, x: 0, y: 0 }',
    '  - { id: queue-2, type: queue, x: 120, y: 0, params: { capacity: 8 } }',
    '  - { id: sink-3, type: sink, x: 240, y: 0 }',
    'edges:',
    '  - { id: e1, from: { block: source-1, port: out }, to: { block: queue-2, port: in } }',
    '  - { id: e2, from: { block: queue-2, port: out }, to: { block: sink-3, port: in } }',
  ].join('\n');

  await page.setInputFiles('[data-testid="import-file"]', {
    name: 'scenario.yaml',
    mimeType: 'text/yaml',
    buffer: Buffer.from(yaml, 'utf8'),
  });

  // strict validation passed → the scenario opens, unicode survives
  await expect(page.locator('[data-testid="import-errors"]')).toHaveCount(0);
  await expect(page.locator('.toolbar h1')).toHaveText('Импорт 🎄');
  await expect.poll(() => blocksOrder(page)).toEqual(['source-1', 'queue-2', 'sink-3']);
  await expect(page.locator('[data-testid="mode-select"]')).toHaveValue('concurrency');

  // the imported snapshot is runnable
  await runToCompletion(page);
});

test('share link with pack blocks (agent-lab) opens while the pack is registered', async ({ page, browser }) => {
  await page.goto('/');
  await page.click('[data-testid="level-agent-lab/agent-basics"]');
  await expect(page.locator(canvas)).toBeVisible();
  const originalOrder = await blocksOrder(page);
  expect(originalOrder.length).toBeGreaterThan(0);

  await page.click('[data-testid="share-btn"]');
  const link = await page.inputValue('[data-testid="share-link"]');
  expect(link).toContain('#s=s1.');

  // fresh browser context — the agent-lab pack is registered from bundled
  // content, so a link full of `agent-lab/*` blocks and the pack track must
  // decode and open (the core-only context used to reject it silently with
  // "unknown block type"/"unresolvable track")
  const fresh = await browser.newContext({ viewport: { width: 1800, height: 800 } });
  const shared = await fresh.newPage();
  await shared.goto(link);
  await expect(shared.locator(canvas)).toBeVisible();
  await expect.poll(() => blocksOrder(shared)).toEqual(originalOrder);
  await expect(shared.locator('[data-testid="share-error-note"]')).toHaveCount(0);
  await fresh.close();
});

test('a share link that does not decode shows a dismissible error note instead of failing silently', async ({ page }) => {
  await page.goto('/#s=s1.@@@not-base64url');
  // the note explains the dead link …
  const note = page.locator('[data-testid="share-error-note"]');
  await expect(note).toBeVisible();
  await expect(note).toContainText('share link did not decode');
  // … the problems are listed as findings, not flattened into one raw blob
  await expect(page.locator('[data-testid="share-error-list"] li').first()).toBeVisible();
  // … and the app stays exactly where it was — the Library is usable
  await expect(page.locator('[data-testid="sandbox-card"]')).toBeVisible();
  // the note is dismissible — it is not permanent
  await page.click('[data-testid="share-error-dismiss"]');
  await expect(note).toHaveCount(0);
});

test('a share link with broken percent-encoding reports the decode error instead of throwing', async ({ page }) => {
  await page.goto('/#s=s1.%zz');
  const note = page.locator('[data-testid="share-error-note"]');
  await expect(note).toBeVisible();
  await expect(note).toContainText('share link did not decode');
  // the summary is i18n (en+ru) — in RU the note speaks Russian, not raw zod
  await page.selectOption('[data-testid="locale-switch"]', 'ru');
  await expect(note).toContainText(/[А-Яа-яЁё]/);
  await expect(note).not.toContainText('share link did not decode');
  // navigating away auto-clears the note — it must not follow the user around
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await expect(note).toHaveCount(0);
});

test('share refuses a mid-edit scene instead of generating a broken link', async ({ page, browser }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // mid-edit: source-1 has no outgoing edge yet (port-arity)
  await page.click('[data-testid="palette-source"]');
  await page.click('[data-testid="share-btn"]');

  // no broken link is generated — a localized summary + the problems instead
  await expect(page.locator('[data-testid="share-link"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="share-note"]')).toContainText("can't be shared");
  await expect(page.locator('[data-testid="share-errors"] li[data-rule="port-arity"]').first()).toBeVisible();

  // finish the graph → the same share now produces a link
  await page.click('[data-testid="palette-sink"]');
  await wire(page, out(80, 440), inp(230, 440));
  await page.click('[data-testid="share-btn"]');
  await expect(page.locator('[data-testid="share-errors"]')).toHaveCount(0);
  const link = await page.inputValue('[data-testid="share-link"]');
  expect(link).toContain('#s=s1.');

  // … and the link decodes in a fresh browser context — it is not broken
  const fresh = await browser.newContext({ viewport: { width: 1800, height: 800 } });
  const shared = await fresh.newPage();
  await shared.goto(link);
  await expect(shared.locator(canvas)).toBeVisible();
  await expect.poll(() => blocksOrder(shared)).toEqual(['source-1', 'sink-2']);
  await fresh.close();
});
