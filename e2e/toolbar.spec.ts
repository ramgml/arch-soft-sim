// Task 75 — workspace toolbar overflow: the right panel is 340px wide (315px
// content box) while a level workspace stacks 10-12 controls (back, title, HUD
// chips, Terms/Locale switchers, mode, undo/redo/reset, Variant) into one
// toolbar. As a single nowrap row it measured 1049px scrollWidth —
// Undo/Redo/Reset/Variant went under a horizontal scrollbar and the difficulty
// stars were clipped. DoD: scrollWidth <= clientWidth at 340px/1800x800, every
// control is reachable without horizontal scrolling, stars render uncut.
import { expect, test, type Page } from '@playwright/test';

async function openLevel(page: Page, levelId: string): Promise<void> {
  await page.goto('/');
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator('[data-testid="canvas"]')).toBeVisible();
}

test('toolbar wraps inside the 340px panel — no horizontal overflow, controls reachable', async ({ page }) => {
  // ports-adapters is a level workspace with a Variant (toggle-select) — the
  // fullest toolbar in the app
  await openLevel(page, 'ports-adapters');

  // DoD condition is stated at panel width exactly 340px — pin it (the panel
  // is `flex: 1 0 340px`, so leftover viewport space may stretch it a few px)
  await page.addStyleTag({ content: '.right-panel { flex: 0 0 340px !important; }' });
  const panel = page.locator('.right-panel');
  const toolbar = page.locator('.toolbar');

  const panelBox = await panel.boundingBox();
  expect(panelBox).not.toBeNull();
  expect(Math.round(panelBox!.width)).toBe(340);

  // DoD 1: no horizontal overflow anywhere along the panel
  for (const [name, el] of [
    ['toolbar', toolbar],
    ['right-panel', panel],
  ] as const) {
    const m = await el.evaluate((n) => ({ scrollWidth: n.scrollWidth, clientWidth: n.clientWidth }));
    expect(m.scrollWidth, `${name} overflow-x`).toBeLessThanOrEqual(m.clientWidth);
  }

  // DoD 1: every toolbar control sits inside the panel's horizontal span —
  // reachable without horizontal scrolling
  const ids = [
    'back',
    'profile-switch',
    'locale-switch',
    'mode-select',
    'undo-btn',
    'redo-btn',
    'reset-level',
    'toggle-select',
  ];
  for (const id of ids) {
    const box = await page.locator(`[data-testid="${id}"]`).boundingBox();
    expect(box, `${id} rendered`).not.toBeNull();
    expect(box!.x, `${id} left edge`).toBeGreaterThanOrEqual(panelBox!.x - 1);
    expect(box!.x + box!.width, `${id} right edge`).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1);
  }

  // DoD 3: difficulty stars render uncut — all five inside the chip, the chip
  // fully inside the panel, nothing clipped by its own box
  const chip = page.locator('.diff-chip');
  await expect(chip).toHaveText('★★★★★');
  const chipBox = await chip.boundingBox();
  expect(chipBox!.x).toBeGreaterThanOrEqual(panelBox!.x - 1);
  expect(chipBox!.x + chipBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1);
  const chipFit = await chip.evaluate((n) => ({ scrollWidth: n.scrollWidth, clientWidth: n.clientWidth }));
  expect(chipFit.scrollWidth).toBeLessThanOrEqual(chipFit.clientWidth);
});
