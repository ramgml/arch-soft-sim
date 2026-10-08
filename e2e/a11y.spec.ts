// Task 84 — a11y package (keyboard access, contrast, prefers-reduced-motion).
// DoD (behavioral half): the tab order reaches every library action and the
// sandbox card gets a real :focus-visible ring; the canvas is a labelled,
// focusable widget with a basic keyboard path (arrows select a block, Delete
// removes it) whose tooltip and live status follow the keyboard; icon buttons
// carry aria-labels; the disabled mode select's hint is real text, not an
// unreachable title; prefers-reduced-motion stops the pulse/confetti/transform
// motion in the live CSS. The contrast half of the DoD is pinned by
// packages/ui/test/a11y-styles.test.ts (computed against the stylesheet).
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

type PraxisDebug = {
  blocksOrder: () => string[];
  selection: () => { kind: string; id: string } | null;
};

const praxis = (page: Page, fn: keyof PraxisDebug): Promise<unknown> =>
  page.evaluate((name) => (window as unknown as { __praxis: PraxisDebug }).__praxis[name](), fn);

test('tab order reaches every library action; the sandbox card is keyboard-operable', async ({ page }) => {
  await page.goto('/');

  // walk the tab order and collect what focus lands on
  const seen: string[] = [];
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return 'body';
      return el.getAttribute('data-testid') ?? el.tagName.toLowerCase();
    });
    if (!seen.includes(id)) seen.push(id);
    if (id === 'sandbox-card') break;
  }
  for (const id of ['tab-library', 'tab-community', 'open-glossary', 'locale-switch', 'mode-filter']) {
    expect(seen, `${id} reachable by Tab`).toContain(id);
  }
  expect(seen.some((s) => s.startsWith('level-')), 'level buttons reachable by Tab').toBe(true);
  expect(seen, 'sandbox card reachable by Tab').toContain('sandbox-card');

  // the focused card shows the :focus-visible ring (task item 7)
  const ring = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="sandbox-card"]')!;
    if (!el.matches(':focus-visible')) return null;
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
  });
  expect(ring, 'sandbox card matches :focus-visible when tabbed to').not.toBeNull();
  expect(ring!.style).toBe('solid');
  expect(ring!.width).toBeGreaterThanOrEqual(2);

  // role=button activates from the keyboard (Enter on the card)
  await page.keyboard.press('Enter');
  await expect(page.locator(canvas)).toBeVisible();
});

test('canvas keyboard path: arrows select a block, Delete removes it, tooltip + status follow', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator(canvas)).toBeVisible();

  // the canvas is a labelled, focusable widget (task items 1)
  await expect(page.locator(canvas)).toHaveAttribute('role', 'application');
  await expect(page.locator(canvas)).toHaveAttribute('tabindex', '0');
  expect((await page.locator(canvas).getAttribute('aria-label')) ?? '').not.toBe('');

  // two blocks to navigate between
  await page.click('[data-testid="palette-source"]');
  await page.click('[data-testid="palette-source"]');
  expect(await praxis(page, 'blocksOrder')).toEqual(['source-1', 'source-2']);

  // keyboard-only: select, walk, delete
  await page.locator(canvas).focus();
  await page.keyboard.press('ArrowRight');
  expect(await praxis(page, 'selection')).toEqual({ kind: 'block', id: 'source-1' });
  // the hover tooltip content is reachable from the keyboard (not hover-only)
  await expect(page.locator('[data-testid="block-tooltip"]')).toBeVisible();
  await expect(page.locator('[data-testid="canvas-a11y-status"]')).not.toHaveText('');
  await page.keyboard.press('ArrowRight');
  expect(await praxis(page, 'selection')).toEqual({ kind: 'block', id: 'source-2' });
  await page.keyboard.press('Delete');
  expect(await praxis(page, 'blocksOrder')).toEqual(['source-1']);
  await expect(page.locator('[data-testid="canvas-a11y-status"]')).toContainText(/Deleted|Удалено/);
});

test('icon buttons carry aria-labels; the disabled mode select hint is real text', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="level-sequential-processing"]');
  await expect(page.locator(canvas)).toBeVisible();

  // undo/redo are icon-only — the title alone is not an accessible name
  for (const id of ['undo-btn', 'redo-btn']) {
    const label = await page.locator(`[data-testid="${id}"]`).getAttribute('aria-label');
    expect(label, `${id} aria-label`).toBeTruthy();
  }

  // level route: the mode is fixed — the hint is visible text, not a title on
  // a disabled control (unreachable for keyboard/screen-reader users)
  await expect(page.locator('[data-testid="mode-select"]')).toBeDisabled();
  const hint = page.locator('[data-testid="mode-hint"]');
  await expect(hint).toBeVisible();
  expect((await hint.textContent())?.trim() ?? '').not.toBe('');

  // sandbox route: the select is editable and the fixed-mode note is gone
  await page.click('[data-testid="back"]');
  await page.click('[data-testid="sandbox-card"]');
  await expect(page.locator('[data-testid="mode-select"]')).toBeEnabled();
  await expect(page.locator('[data-testid="mode-hint"]')).toHaveCount(0);
});

test('prefers-reduced-motion stops pulse, confetti and transform motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);

  const probe = await page.evaluate(() => {
    const mk = (cls: string) => {
      const el = document.createElement('div');
      el.className = cls;
      document.body.appendChild(el);
      return el;
    };
    const pulse = mk('status-running');
    const confetti = mk('confetti');
    const ps = getComputedStyle(pulse);
    const out = {
      pulseIterations: ps.animationIterationCount,
      pulseDuration: parseFloat(ps.animationDuration),
      confettiDisplay: getComputedStyle(confetti).display,
    };
    pulse.remove();
    confetti.remove();
    return out;
  });
  expect(probe.pulseIterations, 'status pulse stops looping').toBe('1');
  expect(probe.pulseDuration, 'status pulse effectively ends').toBeLessThan(0.01);
  expect(probe.confettiDisplay, 'no victory confetti').toBe('none');

  // hover transforms are off — the card stays put under the cursor
  await page.hover('[data-testid="sandbox-card"]');
  expect(
    await page.locator('[data-testid="sandbox-card"]').evaluate((n) => getComputedStyle(n).transform),
  ).toBe('none');
});
