// UI-state persistence cluster (praxis.sandbox.v1 precedent):
//  1. a sandbox Inspector param keeps its edited value across page.reload()
//     (paramValues persist beside the scenario — praxis.sandbox.params.v1);
//  2. the terminology profile (data-model § 9) and the Library mode filter
//     survive a reload (praxis.prefs.v1);
//  3. an unparsable sandbox payload is backed up to praxis.sandbox.v1.bak and
//     the user is warned instead of the bytes being silently overwritten.
import { expect, test } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

test('sandbox param value survives a reload', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // declare a scenario parameter (sandbox parameter editor) and edit its value
  await page.fill('[data-testid="param-new-id"]', 'n');
  await page.fill('[data-testid="param-new-default"]', '1');
  await page.click('[data-testid="param-add"]');
  await page.fill('[data-testid="param-n"]', '7');

  await page.reload(); // mc-44: the reload reopens the sandbox directly
  await expect(page.locator(canvas)).toBeVisible();
  await expect(page.getByTestId('param-n')).toHaveValue('7'); // no re-fill
});

test('profile and mode filter survive a reload', async ({ page }) => {
  await page.goto('/');
  await page.selectOption('[data-testid="mode-filter"]', 'system');
  await page.reload();
  await expect(page.getByTestId('mode-filter')).toHaveValue('system');

  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();
  await page.selectOption('[data-testid="profile-switch"]', 'python');
  await page.reload();
  await expect(page.getByTestId('profile-switch')).toHaveValue('python'); // terms stay, not raw ids
});

test('an unparsable sandbox payload is backed up and the user is warned', async ({ page }) => {
  await page.goto('/');
  const broken = '{"apiVersion":"praxis/v1","kind":"SandboxScen'; // truncated
  await page.evaluate((raw) => localStorage.setItem('praxis.sandbox.v1', raw), broken);

  await page.reload();
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.getByTestId('sandbox-recovered')).toBeVisible();
  // the old bytes are kept in the backup slot before the fresh scenario lands
  expect(await page.evaluate(() => localStorage.getItem('praxis.sandbox.v1.bak'))).toBe(broken);
});
