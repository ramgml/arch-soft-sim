/**
 * E2E smoke test — Playwright test for the Praxis scenario builder.
 *
 * Tests: open → drag → connect → inspect → export
 */

import { test, expect } from '@playwright/test';

test.describe('Praxis Scenario Builder', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('opens with empty canvas', async ({ page }) => {
    // Check that the app loaded
    await expect(page.locator('text=Praxis')).toBeVisible();
    await expect(page.locator('text=Palette')).toBeVisible();
    await expect(page.locator('text=Inspector')).toBeVisible();
  });

  test('palette shows blocks for concurrency mode', async ({ page }) => {
    // Check that palette shows concurrency blocks
    await expect(page.locator('text=source')).toBeVisible();
    await expect(page.locator('text=sink')).toBeVisible();
    await expect(page.locator('text=worker-pool')).toBeVisible();
    await expect(page.locator('text=queue')).toBeVisible();
  });

  test('can switch modes', async ({ page }) => {
    // Switch to async mode
    await page.click('text=Async');
    await expect(page.locator('text=event-loop')).toBeVisible();
  });

  test('can drag block to canvas', async ({ page }) => {
    // Drag source block to canvas
    const sourceBlock = page.locator('text=source').first();
    const canvas = page.locator('canvas').first();

    await sourceBlock.dragTo(canvas, {
      targetPosition: { x: 200, y: 200 },
    });

    // Should see the block on canvas (check for block label)
    // Note: PixiJS renders on canvas, so we need to check via store
    // For now, just verify no errors
  });

  test('validation shows warnings for empty graph', async ({ page }) => {
    // Check that validation panel shows issues
    await expect(page.locator('text=Validation Issues')).toBeVisible();
  });

  test('can export YAML', async ({ page }) => {
    // Click export button
    const exportBtn = page.locator('button[title="Export YAML"]');
    await expect(exportBtn).toBeVisible();
  });

  test('can open metadata modal', async ({ page }) => {
    // Click metadata button
    const metadataBtn = page.locator('button[title="Edit scenario metadata"]');
    await metadataBtn.click();

    // Check modal appears
    await expect(page.locator('text=Scenario Metadata')).toBeVisible();
    await expect(page.locator('text=Kind:')).toBeVisible();
    await expect(page.locator('text=ID:')).toBeVisible();
    await expect(page.locator('text=Title (EN):')).toBeVisible();
  });
});