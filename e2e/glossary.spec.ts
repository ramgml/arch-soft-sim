// mc-21 DoD — glossary: full 18×4 matrix renders, EN/RU filter works, a term
// click opens the related blocks highlighted in the sandbox palette.
import { expect, test } from '@playwright/test';

test('glossary matrix, EN/RU filter and term → palette highlight', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="open-glossary"]');
  await expect(page.locator('[data-testid="glossary-view"]')).toBeVisible();

  // full matrix: 18 rows × 4 language cells each
  const rows = page.locator('[data-testid="glossary-table"] tbody tr');
  await expect(rows).toHaveCount(18);
  for (const lang of ['go', 'java', 'python', 'rust']) {
    await expect(page.locator(`[data-testid="glossary-cell-mutex-${lang}"]`)).toBeVisible();
  }

  // EN filter: goroutine → the execution-unit row only
  await page.fill('[data-testid="glossary-search"]', 'goroutine');
  await expect(page.locator('[data-testid="glossary-row-execution-unit"]')).toBeVisible();
  await expect(rows).toHaveCount(1);

  // RU filter: мьютекс → the mutex row
  await page.fill('[data-testid="glossary-search"]', 'мьютекс');
  await expect(page.locator('[data-testid="glossary-row-mutex"]')).toBeVisible();
  await expect(rows).toHaveCount(1);

  // term click → sandbox opens, related palette blocks highlighted, rest dimmed
  await page.click('[data-testid="glossary-cell-mutex-python"]');
  await expect(page.locator('[data-testid="palette-mutex"]')).toHaveClass(/palette-hit/);
  await expect(page.locator('[data-testid="palette-worker-pool"]')).toHaveClass(/palette-dim/);

  // architecture abstraction → sandbox mode switched so its blocks appear
  await page.click('[data-testid="back"]');
  await page.click('[data-testid="open-glossary"]');
  await page.fill('[data-testid="glossary-search"]', 'domain-event');
  await page.click('[data-testid="glossary-cell-domain-event-go"]');
  await expect(page.locator('[data-testid="palette-domain-event"]')).toHaveClass(/palette-hit/);

  // adding a block clears the highlight (the pick was acted upon)
  await page.click('[data-testid="palette-domain-event"]');
  await expect(page.locator('[data-testid="palette-domain-event"]')).not.toHaveClass(/palette-hit/);
});
