// mc-22 DoD — смена языкового профиля достаёт экраны системного трека.
// S1–S5 end-to-end покрыты e2e/levels.spec.ts § S-track (mc-19); здесь —
// единственный непокрытый пункт брифа: профиль действует на Workspace
// системного уровня, RU-заголовок трека в Library и термин в Glossary.
import { expect, test, type Page } from '@playwright/test';

async function openLevel(page: Page, levelId: string): Promise<void> {
  await page.goto('/');
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator('[data-testid="canvas"]')).toBeVisible();
}

test('языковой профиль достаёт экраны системного трека', async ({ page }) => {
  await openLevel(page, 'cascading-failure');
  await page.selectOption('[data-testid="profile-switch"]', 'python');
  // палитра уровня mode=system переключилась на термины профиля
  await expect(page.locator('[data-testid="palette-circuit-breaker"]')).toHaveText('none in stdlib');
  // Library: манифест трека несёт RU-заголовок — карточка не дублирует чужую
  // локаль, поэтому сначала переключаем интерфейс на ru
  await page.click('[data-testid="back"]');
  await page.selectOption('[data-testid="locale-switch"]', 'ru');
  await expect(page.locator('[data-testid="track-system-design"]')).toContainText('Системный дизайн');
  // Glossary: термин системного трека ищется, RU-имя отрисовывается
  await page.click('[data-testid="open-glossary"]');
  await page.fill('[data-testid="glossary-search"]', 'circuit');
  await expect(page.locator('[data-testid="glossary-row-circuit-breaker"]')).toBeVisible();
  await expect(page.locator('[data-testid="glossary-row-circuit-breaker"]')).toContainText('предохранитель');
});
