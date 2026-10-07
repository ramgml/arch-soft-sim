// Track-aware palette (data-model § 6 rule 5, § 12) — the palette of a level is
// the union of its track's palettes from the loaded CONTENT (core palettes +
// loaded pack palettes; pack tracks use their own manifests). The sandbox is
// unchanged: mode → categories (§ 2/§ 6) plus the union of the loaded packs'
// palettes. The mode selector is fixed outside the sandbox (level/shared) —
// metadata.mode belongs to the snapshot (§ 2).
//
// Palette order contract: the buttons render in catalog order for the core
// types, then the pack types; sets are compared sorted below.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

const paletteTypes = (page: Page): Promise<string[]> =>
  page.$$eval('[data-testid^="palette-"]', (els) =>
    els.map((e) => (e.getAttribute('data-testid') ?? '').slice('palette-'.length)),
  );

const sorted = (ids: string[]): string[] => [...ids].sort();

// content/palettes/system-design.yaml — the § 12 union of the track
const SYSTEM_DESIGN = [
  'source', 'sink', 'worker-pool', 'queue', 'load-balancer', 'cache', 'circuit-breaker', 'database', 'service',
];
// content/palettes/runtime.yaml
const RUNTIME = [
  'source', 'sink', 'worker-pool', 'queue', 'mutex', 'event-loop', 'timeout-retry', 'database', 'service',
];
// content/packs/agent-lab/palettes/ai-agents.yaml — the pack track's own manifest
const AGENT_LAB = [
  'source', 'sink', 'queue', 'timeout-retry',
  'agent-lab/langchain-agent', 'agent-lab/langgraph-flow', 'agent-lab/crewai-crew',
];

test('a system-design level shows exactly its track palette union', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-load-balancing"]');
  await expect(page.locator(canvas)).toBeVisible();
  expect(await paletteTypes(page)).toEqual(SYSTEM_DESIGN);
  // nothing outside the union: runtime-only and architecture-only blocks are gone
  await expect(page.locator('[data-testid="palette-mutex"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="palette-domain-event"]')).toHaveCount(0);
});

test('a runtime level shows the runtime union (no system-design-only blocks)', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-races-and-locks"]');
  await expect(page.locator(canvas)).toBeVisible();
  expect(await paletteTypes(page)).toEqual(RUNTIME);
  await expect(page.locator('[data-testid="palette-cache"]')).toHaveCount(0);
});

test('a pack-track level uses the pack manifest and its blocks are addable', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-agent-lab/agent-basics"]');
  await expect(page.locator(canvas)).toBeVisible();
  expect(await paletteTypes(page)).toEqual(AGENT_LAB);
  await expect(page.locator('[data-testid="palette-mutex"]')).toHaveCount(0);

  // a pack preset lands on the canvas like any core block
  await page.click('[data-testid="palette-agent-lab/langchain-agent"]');
  const order = await page.evaluate(
    () => (window as unknown as { __praxis: { blocksOrder(): string[] } }).__praxis.blocksOrder(),
  );
  expect(order.some((id) => id.startsWith('langchain-agent-'))).toBe(true);
});

test('the sandbox palette is unchanged: mode → categories + loaded pack palettes', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  // default `concurrency`: the 13 mode → categories core types (§ 6 rule 6)
  // plus the bundled packs' blocks (agent-lab, playbooks)
  expect(sorted(await paletteTypes(page))).toEqual(sorted([
    'source', 'sink', 'worker-pool', 'queue', 'channel', 'mutex', 'timeout-retry', 'rate-limiter',
    'load-balancer', 'cache', 'database', 'circuit-breaker', 'service',
    'agent-lab/langchain-agent', 'agent-lab/langgraph-flow', 'agent-lab/crewai-crew',
    'playbooks/api-gateway', 'playbooks/payment-worker', 'playbooks/acquirer',
    'playbooks/card-copywriter', 'playbooks/brand-guard',
  ]));
  // the mode selector stays live in the sandbox and still re-filters (§ 2/§ 6)
  await expect(page.locator('[data-testid="mode-select"]')).toBeEnabled();
  await page.selectOption('[data-testid="mode-select"]', 'ddd');
  await expect(page.locator('[data-testid="palette-domain-event"]')).toBeVisible();
  await page.selectOption('[data-testid="mode-select"]', 'concurrency');
  await expect(page.locator('[data-testid="palette-domain-event"]')).toHaveCount(0);
});

test('the mode selector is fixed in level and shared workspaces', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-load-balancing"]');
  await expect(page.locator(canvas)).toBeVisible();
  await expect(page.locator('[data-testid="mode-select"]')).toBeDisabled();
  await expect(page.locator('[data-testid="mode-select"]')).toHaveValue('system');

  // a shared/imported snapshot carries its own metadata.mode (§ 2) — fixed too
  await page.setInputFiles('[data-testid="import-file"]', {
    name: 'scenario.yaml',
    mimeType: 'text/yaml',
    buffer: Buffer.from(
      [
        'apiVersion: praxis/v1',
        'kind: SandboxScenario',
        'metadata: { id: shared-mode, title: Shared, mode: queues, difficulty: 1, version: 1 }',
        'blocks: [{ id: src, type: source, x: 0, y: 0 }, { id: snk, type: sink, x: 200, y: 0 }]',
        'edges: [{ id: e1, from: { block: src, port: out }, to: { block: snk, port: in } }]',
      ].join('\n'),
      'utf8',
    ),
  });
  await expect(page.locator('[data-testid="share-note"]')).toHaveText('scenario imported');
  await expect(page.locator('[data-testid="import-errors"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="mode-select"]')).toHaveValue('queues');
  await expect(page.locator('[data-testid="mode-select"]')).toBeDisabled();
  // a shared sandbox snapshot still offers the sandbox palette
  await expect(page.locator('[data-testid="palette-mutex"]')).toBeVisible();
});

test('the Library track card carries the palette composition badge', async ({ page }) => {
  await page.goto('/');
  const badge = page.locator('[data-testid="track-palette-system-design"]');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText('9 blocks');
  await expect(badge).toHaveAttribute('title', /circuit-breaker/);
});
