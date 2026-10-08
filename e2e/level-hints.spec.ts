// task 83 #3 — the level hint is a spoiler: it renders behind the explicit
// reveal action («Показать подсказку» / "Show hint"), empty hints (pack levels
// without one) render no box at all instead of an empty frame, and pack hints
// extend the lookup through the registerLevelHints seam (hints.ts).
import { expect, test } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

test('the hint is hidden behind the reveal action, per level', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-sequential-processing"]');
  await expect(page.locator(canvas)).toBeVisible();

  // hidden until revealed — no empty frame either
  await expect(page.locator('[data-testid="level-hint"]')).toHaveCount(0);
  const reveal = page.locator('[data-testid="reveal-hint"]');
  await expect(reveal).toHaveText('Show hint');
  await reveal.click();
  await expect(page.locator('[data-testid="level-hint"]')).toContainText('One worker:');
  await expect(reveal).toHaveCount(0);

  // a fresh level is a fresh spoiler: the state is per level
  await page.click('[data-testid="back"]');
  await page.click('[data-testid="level-worker-pool"]');
  await expect(page.locator('[data-testid="level-hint"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="reveal-hint"]')).toBeVisible();
});

test('a pack level without a hint renders no hint box and no reveal button', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-playbooks/product-cards"]');
  await expect(page.locator(canvas)).toBeVisible();
  await expect(page.locator('[data-testid="level-hint"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="reveal-hint"]')).toHaveCount(0);
});

test('pack hints extend LEVEL_HINTS through the registerLevelHints seam', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-playbooks/payment-service"]');
  await expect(page.locator(canvas)).toBeVisible();
  // no built-in hint for this pack level — no hint UI at all
  await expect(page.locator('[data-testid="reveal-hint"]')).toHaveCount(0);

  // the pack registers its hint at runtime (the same call a loaded pack's UI
  // makes through the hints.ts seam)
  await page.evaluate(() =>
    (
      window as unknown as {
        __praxis: { registerLevelHints: (hints: Record<string, { en: string; ru: string }>) => void };
      }
    ).__praxis.registerLevelHints({
      'playbooks/payment-service': { en: 'Registered pack hint', ru: 'Зарегистрированная подсказка пака' },
    }),
  );

  // the hint UI appears with the registered pair — behind the reveal action
  await page.click('[data-testid="back"]');
  await page.click('[data-testid="level-playbooks/payment-service"]');
  await expect(page.locator(canvas)).toBeVisible();
  await expect(page.locator('[data-testid="level-hint"]')).toHaveCount(0);
  await page.click('[data-testid="reveal-hint"]');
  const hint = page.locator('[data-testid="level-hint"]');
  await expect(hint).toContainText('Registered pack hint');

  // the registered pair is bilingual like the built-ins
  await page.selectOption('[data-testid="locale-switch"]', 'ru');
  await expect(hint).toContainText('Зарегистрированная подсказка пака');
});
