// P3 Architecture track smoke (Task 27 DoD): the Library shows the Architecture
// track from content/tracks/architecture.yaml (manifest titleRu per data-model
// § 12), A1 opens from it, and a run counts its objectives — the shared-kernel
// trap: one context < minContexts 3, so the context-isolation check evaluates
// to value 1 and stays unsatisfied.
import { expect, test } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

test('Library показывает Architecture track; A1 открыт, objectives считаются', async ({ page }) => {
  await page.goto('/');
  const track = page.locator('[data-testid="track-architecture"]');
  await expect(track).toBeVisible();
  await expect(track).toContainText('Архитектура');
  await expect(track.locator('[data-testid="level-bounded-contexts"]')).toBeVisible();

  await page.click('[data-testid="level-bounded-contexts"]');
  await expect(page.locator(canvas)).toBeVisible();

  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
  const objectives = page.locator('[data-testid^="objective-"]');
  await expect(objectives).toHaveCount(1);
  await expect(objectives.first()).toContainText('check: context-isolation');
  await expect(objectives.first()).toContainText('value:');
  await expect(objectives.first()).toHaveAttribute('data-satisfied', 'false');
});
