// P4 DoD: the agent-lab extension pack (data-model § 8) is visible in the
// Library and its levels play to their win criteria — the pack presets run as
// their base catalog types via RunConfig.presets, no engine changes involved.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

async function openLevel(page: Page, levelId: string): Promise<void> {
  await page.goto('/');
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator(canvas)).toBeVisible();
}

async function run(page: Page): Promise<void> {
  await page.click('[data-testid="run-btn"]');
}

/** Task 71: a computed win is counted only after the run is watched to its
 *  end or confirmed explicitly — confirm keeps the assertions deterministic
 *  (if the replay played out first, the button is already gone). */
async function confirmWin(page: Page): Promise<void> {
  await page.locator('[data-testid="confirm-result"]').click({ timeout: 30_000 }).catch(() => {});
}

async function expectWin(page: Page): Promise<void> {
  await confirmWin(page);
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible();
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed');
  const objectives = page.locator('[data-testid^="objective-"]');
  const count = await objectives.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await expect(objectives.nth(i)).toHaveAttribute('data-satisfied', 'true');
  }
}

test.describe('agent-lab extension pack', () => {
  test('the pack track and all four levels are visible in the Library', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('[data-testid="track-agent-lab/agents-track"]')).toBeVisible();
    for (const id of ['agent-basics', 'graph-flow', 'crew-scaling', 'handoff-pipeline']) {
      await expect(page.locator(`[data-testid="level-agent-lab/${id}"]`)).toBeVisible();
    }
  });

  test('agent-lab/agent-basics (LangChain preset) wins as authored', async ({ page }) => {
    await openLevel(page, 'agent-lab/agent-basics');
    await run(page);
    await expectWin(page);
  });

  test('agent-lab/graph-flow (LangGraph preset): make the tool call non-blocking', async ({ page }) => {
    await openLevel(page, 'agent-lab/graph-flow');
    await run(page);
    // 1% blocking calls × 1e6 µs saturate the flow loop: lag ≫ 50 000
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');
    await page.fill('[data-testid="param-blocking-share"]', '0');
    await run(page);
    await expectWin(page);
  });

  test('agent-lab/crew-scaling (CrewAI preset): cut the LLM step time', async ({ page }) => {
    await openLevel(page, 'agent-lab/crew-scaling');
    await run(page);
    // 3 role agents × 100 ms cap the crew at 30 tasks/s — the 10 s bound hits first
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');
    await page.fill('[data-testid="param-step-time"]', '20000');
    await run(page);
    await expectWin(page);
  });

  test('agent-lab/handoff-pipeline wins as authored', async ({ page }) => {
    await openLevel(page, 'agent-lab/handoff-pipeline');
    await run(page);
    await expectWin(page);
  });
});
