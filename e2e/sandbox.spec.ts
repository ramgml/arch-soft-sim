// Sandbox (data-model § 11): opens on an empty canvas, saves and restores the
// scenario across reloads (localStorage), exports praxis/v1 YAML.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

async function exportYaml(page: Page): Promise<string> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('[data-testid="sandbox-export"]'),
  ]);
  const path = await download.path();
  return readFileSync(path!, 'utf8');
}

test('sandbox opens empty, persists a placed block, exports valid YAML', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // empty canvas: the export has no blocks and no track field
  const emptyYaml = await exportYaml(page);
  expect(emptyYaml).toContain('kind: SandboxScenario');
  expect(emptyYaml).not.toMatch(/^track:/m);
  expect(emptyYaml).toMatch(/blocks: \[\]/);

  // place a mutex (palette appends it to the grid), save (also autosaved),
  // reload — it must come back
  await page.click('[data-testid="palette-mutex"]');
  await expect(page.locator('[data-testid="sandbox-save"]')).toBeVisible();
  await page.click('[data-testid="sandbox-save"]');
  await page.reload();
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  const restoredYaml = await exportYaml(page);
  expect(restoredYaml).toContain('type: mutex');
});
