// task 83 #2 — a glossary term click used to silently overwrite the sandbox
// metadata.mode AND reset the saved parameter values (store.openFromGlossary).
// The reset is an explicit choice now (the setToggle confirm precedent): the
// jump warns that a reset is offered, declining keeps the saved values, and
// with nothing to lose the jump is prompt-free like before.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

/** Sandbox with one non-default saved parameter (the mc-54 envelope). */
async function sandboxWithSavedParams(page: Page): Promise<void> {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.fill('[data-testid="param-new-id"]', 'throughput');
  await page.click('[data-testid="param-add"]');
  await page.fill('[data-testid="param-throughput"]', '42');
  await page.click('[data-testid="back"]');
  await page.click('[data-testid="open-glossary"]');
}

test('the jump warns before losing saved sandbox params — declining keeps them', async ({ page }) => {
  await sandboxWithSavedParams(page);
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });

  await page.click('[data-testid="glossary-cell-domain-event-go"]');
  // the jump still opens the sandbox with the abstraction highlighted and the
  // mode switched (the reason it opens the sandbox at all)
  await expect(page.locator('[data-testid="palette-domain-event"]')).toHaveClass(/palette-hit/);
  await expect(page.locator('[data-testid="mode-select"]')).toHaveValue('ddd');
  // …but only after a warning named the reset
  expect(dialogs).toHaveLength(1);
  expect(dialogs[0]).toContain('Reset the saved parameter values');
  // declined → the saved values are untouched
  await expect(page.locator('[data-testid="param-throughput"]')).toHaveValue('42');

  // the kept values are the persisted state after a reload — nothing was lost
  await page.reload();
  await expect(page.locator(canvas)).toBeVisible();
  await expect(page.locator('[data-testid="param-throughput"]')).toHaveValue('42');
});

test('accepting the warning resets the values knowingly', async ({ page }) => {
  await sandboxWithSavedParams(page);
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.accept();
  });

  await page.click('[data-testid="glossary-cell-domain-event-go"]');
  await expect(page.locator('[data-testid="palette-domain-event"]')).toHaveClass(/palette-hit/);
  expect(dialogs).toHaveLength(1);
  await expect(page.locator('[data-testid="param-throughput"]')).toHaveValue('0');
});

test('nothing to lose → the jump stays prompt-free', async ({ page }) => {
  await page.goto('/');
  let dialogCount = 0;
  page.on('dialog', (d) => {
    dialogCount += 1;
    void d.dismiss();
  });
  await page.click('[data-testid="open-glossary"]');
  await page.click('[data-testid="glossary-cell-domain-event-go"]');
  await expect(page.locator('[data-testid="palette-domain-event"]')).toHaveClass(/palette-hit/);
  expect(dialogCount).toBe(0);
});
