// mc-43 — the interface-language switch (EN ⇄ RU) end to end, on top of the
// i18n core (#41) and the translated panels + bilingual level hints (#42):
//  - the default locale is `en` — the existing English e2e asserts keep passing;
//  - data-testid="locale-switch" flips UI chrome only: the library heading,
//    panel captions and level cards (titleRu) go Russian, and the level-hint
//    box shows the RU hint of the bilingual pair;
//  - the choice survives a reload via localStorage `praxis.locale`;
//  - `document.documentElement.lang` mirrors the active locale, live and after
//    a reload (a11y — screen readers pick the voice from it);
//  - the domain layer is never translated — run statuses (completed / deadline /
//    deadlock) stay English in both locales (engine § 5.2 ids are a contract).
//
// Assertion style: domain values are pinned as exact English ids; the Russian
// chrome is checked as "actually Russian" (Cyrillic in, English default out) —
// only the two level titles are pinned, they are authored `titleRu` content.
// The track cards and Inspector captions must speak ONE locale each (task DoD
// 2/3: «сабтайтл трека не дублирует чужую локаль», «подписи параметров
// локализованы en+ru») — both directions are asserted.
import { expect, test, type Locator, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';
const cyrillic = /[А-Яа-яЁё]/;

/** Boot into the Library. `goto('/')` alone is not enough once a level has been
 *  opened: route persistence (mc-44) restores the workspace on load, so the
 *  workspace back button (the deliberate trip home) clears the record. */
async function openLibrary(page: Page): Promise<void> {
  await page.goto('/');
  const back = page.locator('[data-testid="back"]');
  if ((await back.count()) > 0) await back.click();
  await expect(page.locator('[data-testid="tab-library"]')).toBeVisible();
}

async function openLevel(page: Page, levelId: string): Promise<void> {
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator(canvas)).toBeVisible();
}

async function setLocale(page: Page, locale: 'en' | 'ru'): Promise<void> {
  await page.selectOption('[data-testid="locale-switch"]', locale);
}

const storedLocale = (page: Page): Promise<string | null> =>
  page.evaluate(() => localStorage.getItem('praxis.locale'));

/** "rendered in Russian": Cyrillic is in, the English default is out. */
async function toBeRussian(locator: Locator, english: string): Promise<void> {
  await expect(locator).toContainText(cyrillic);
  await expect(locator).not.toContainText(english);
}

test('RU switch: library chrome, level cards (titleRu) and the level hint go Russian', async ({ page }) => {
  await openLibrary(page);
  // default locale is en — the English baseline the existing suite relies on
  await expect(page.locator('.library h1')).toHaveText('Praxis — Architecture & Software Simulation');
  await expect(page.locator('[data-testid="level-sequential-processing"]')).toContainText('Sequential processing');
  await expect(page.locator('[data-testid="level-worker-pool"]')).toContainText('Worker pool');

  await setLocale(page, 'ru');
  // html lang follows the active locale (a11y)
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await toBeRussian(page.locator('.library h1'), 'Architecture & Software Simulation');
  await expect(page.locator('[data-testid="tab-library"]')).toHaveText('Библиотека');
  await expect(page.locator('[data-testid="tab-community"]')).toHaveText('Сообщество');
  await expect(page.locator('[data-testid="open-glossary"]')).toHaveText('Глоссарий');
  await expect(page.locator('[data-testid="sandbox-card"] h2')).toHaveText('Песочница');

  // level cards show the authored titleRu in place of the English title
  await expect(page.locator('[data-testid="level-sequential-processing"]')).toContainText('Последовательная обработка');
  await expect(page.locator('[data-testid="level-sequential-processing"]')).not.toContainText('Sequential processing');
  await expect(page.locator('[data-testid="level-worker-pool"]')).toContainText('Пул воркеров');
  await expect(page.locator('[data-testid="level-worker-pool"]')).not.toContainText('Worker pool');

  // the right-rail panel captions re-render too
  await openLevel(page, 'sequential-processing');
  await toBeRussian(page.locator('[data-testid="faults-panel"] h2'), 'Faults');
  await toBeRussian(page.locator('section.objectives h2'), 'Objectives');
  await toBeRussian(page.locator('section.metrics h2'), 'Metrics');

  // the hint box (behind its reveal action, task 83 #3) shows the RU variant
  // of the bilingual pair
  await expect(page.locator('[data-testid="reveal-hint"]')).toHaveText('Показать подсказку');
  await page.click('[data-testid="reveal-hint"]');
  const hint = page.locator('[data-testid="level-hint"]');
  await expect(hint).toContainText(cyrillic);
  await expect(hint).not.toContainText('One worker:');
});

test('the locale choice survives a reload (localStorage praxis.locale)', async ({ page }) => {
  await openLibrary(page);
  await setLocale(page, 'ru');
  expect(await storedLocale(page)).toBe('ru');

  await page.reload();
  await expect(page.locator('[data-testid="tab-library"]')).toBeVisible();
  // the persisted choice drives the lang attribute again on reload
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  expect(await storedLocale(page)).toBe('ru');
  await expect(page.locator('[data-testid="locale-switch"]')).toHaveValue('ru');
  await toBeRussian(page.locator('.library h1'), 'Architecture & Software Simulation');
  await expect(page.locator('[data-testid="level-sequential-processing"]')).toContainText('Последовательная обработка');
});

test('switching back to EN restores the English chrome', async ({ page }) => {
  await openLibrary(page);
  await setLocale(page, 'ru');
  await toBeRussian(page.locator('.library h1'), 'Architecture & Software Simulation');

  await setLocale(page, 'en');
  expect(await storedLocale(page)).toBe('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.library h1')).toHaveText('Praxis — Architecture & Software Simulation');
  await expect(page.locator('[data-testid="tab-library"]')).toHaveText('Library');
  await expect(page.locator('[data-testid="level-sequential-processing"]')).toContainText('Sequential processing');
  await expect(page.locator('[data-testid="level-worker-pool"]')).toContainText('Worker pool');

  // the EN choice is the persisted state after a reload
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.library h1')).toHaveText('Praxis — Architecture & Software Simulation');
  await expect(page.locator('[data-testid="locale-switch"]')).toHaveValue('en');

  // level hint back to the EN variant (behind its reveal action again)
  await openLevel(page, 'sequential-processing');
  await page.click('[data-testid="reveal-hint"]');
  await expect(page.locator('[data-testid="level-hint"]')).toContainText('One worker:');
  await expect(page.locator('[data-testid="level-hint"]')).not.toContainText(cyrillic);
});

test('track subtitles and Inspector param captions never show the other locale (DoD 2/3)', async ({ page }) => {
  await openLibrary(page);
  const track = page.locator('[data-testid="track-runtime"]');
  // EN: the card speaks English only — own-locale title + description
  await expect(track).toContainText('Concurrency & Async');
  await expect(track).toContainText('the mechanics of concurrent execution');
  await expect(track).not.toContainText(cyrillic);

  await setLocale(page, 'ru');
  // RU: the same card is fully Russian — no English title/subtitle duplicates under it
  await expect(track).toContainText('Многопоточность и асинхронность');
  await expect(track).toContainText('механика конкурентного выполнения');
  await expect(track).not.toContainText('Concurrency & Async');

  // Inspector parameter captions are localized content (label/labelRu)
  await openLevel(page, 'sequential-processing');
  const caption = page.locator('.inspector .param-label').first();
  await expect(caption).toContainText('Интенсивность поступления задач');
  await expect(caption).not.toContainText('Arrival rate');
});

test('run statuses stay English in both locales — the domain layer is not translated', async ({ page }) => {
  test.setTimeout(240_000);
  // one authored run per outcome (levels.spec R1/R2/R6 reach these as-is)
  const outcomes: Array<[string, string]> = [
    ['sequential-processing', 'completed'],
    ['worker-pool', 'deadline'],
    ['deadlock-starvation', 'deadlock'],
  ];
  for (const locale of ['en', 'ru'] as const) {
    await test.step(`locale ${locale}`, async () => {
      await openLibrary(page);
      await setLocale(page, locale);
      for (const [levelId, status] of outcomes) {
        await openLevel(page, levelId);
        await page.click('[data-testid="run-btn"]');
        // raw engine status id (engine § 5.2) in both locales — no RU churn
        await expect(page.locator('[data-testid="run-status"]')).toHaveText(status, { timeout: 30_000 });
        await page.click('[data-testid="back"]');
        await expect(page.locator('[data-testid="tab-library"]')).toBeVisible();
      }
    });
  }
});
