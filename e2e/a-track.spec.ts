// P3 Architecture track smoke (Task 27 DoD): the Library shows the Architecture
// track from content/tracks/architecture.yaml (manifest captions per data-model
// § 12), A1 opens from it, and a run counts its objectives — the shared-kernel
// trap: one context < minContexts 3, so the context-isolation check evaluates
// to value 1 and stays unsatisfied.
import { expect, test, type Page } from '@playwright/test';

const canvas = '[data-testid="canvas"]';

test('Library показывает Architecture track; A1 открыт, objectives считаются', async ({ page }) => {
  await page.goto('/');
  const track = page.locator('[data-testid="track-architecture"]');
  await expect(track).toBeVisible();
  // the card speaks one locale («сабтайтл трека не дублирует чужую локаль»):
  // the EN card carries the EN title + description — the manifest titleRu
  // appears only after switching the interface locale to ru
  await expect(track).toContainText('Bounded contexts, aggregates, ports and adapters');
  await expect(track).not.toContainText('Архитектура');
  await page.selectOption('[data-testid="locale-switch"]', 'ru');
  await expect(track).toContainText('Архитектура');
  await page.selectOption('[data-testid="locale-switch"]', 'en');
  await expect(track.locator('[data-testid="level-bounded-contexts"]')).toBeVisible();

  await page.click('[data-testid="level-bounded-contexts"]');
  await expect(page.locator(canvas)).toBeVisible();

  await page.click('[data-testid="run-btn"]');
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
  const objectives = page.locator('[data-testid^="objective-"]');
  await expect(objectives).toHaveCount(1);
  await expect(objectives.first()).toContainText('check: context-isolation');
  await expect(objectives.first()).toContainText('value:');
  await expect(objectives.first()).toHaveAttribute('data-satisfied', 'false');
});

// ---- A-track end-to-end (Task 28 DoD) — the mirror of levels.spec.ts
// § R/S-track: every A level is won through the editor itself — open → run (the
// authored trap is visible) → fix the build the way levels.md § A1–A5 teaches →
// run → win (all objectives satisfied: check rules dependency-rule /
// context-isolation and the invariant_violations metric green).
//
// Canvas geometry contract (see levels.spec.ts): block rect is 120×48 with
// top-left at the scenario (x, y); port centers in (x, y+24), out (x+120,
// y+24); the palette appends a block on grid slot (80 + (n%6)*150, 440 +
// ⌊n/6⌋*90) where n = block count before the click. Canvas points and palette
// buttons are hit with raw mouse input at those deterministic coordinates —
// locator actionability waits cost seconds per action on this workload.

const out = (x: number, y: number) => ({ x: x + 120, y: y + 24 });
const inp = (x: number, y: number) => ({ x, y: y + 24 });

async function openLevel(page: Page, levelId: string): Promise<void> {
  await page.goto('/');
  await page.click(`[data-testid="level-${levelId}"]`);
  await expect(page.locator(canvas)).toBeVisible();
}

async function run(page: Page): Promise<void> {
  await page.click('[data-testid="run-btn"]');
}

/** Task 71: a computed win is counted only after the run is watched to its
 *  end or confirmed explicitly — confirm keeps the assertions deterministic
 *  (if the replay played out first, the button is already gone). */
async function confirmWin(page: Page): Promise<void> {
  await page.locator('[data-testid="confirm-result"]').click({ timeout: 30_000 }).catch(() => {});
}

async function expectWin(page: Page): Promise<void> {
  await confirmWin(page);
  await expect(page.locator('[data-testid="level-complete"]')).toBeVisible();
  await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
  const objectives = page.locator('[data-testid^="objective-"]');
  const count = await objectives.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await expect(objectives.nth(i)).toHaveAttribute('data-satisfied', 'true');
  }
}

async function metricValue(page: Page, id: string): Promise<number> {
  const chip = page.locator(`[data-testid="metric-${id}"] .chip-value`);
  await expect(chip, `metric ${id} renders a number`).toHaveText(/^-?[\d.]+$/, { timeout: 10_000 });
  return Number(await chip.textContent());
}

/** Scene → viewport: the canvas sits at the palette column's right edge (180px). */
const origins = new WeakMap<Page, { x: number; y: number }>();
async function clickPoint(page: Page, x: number, y: number): Promise<void> {
  let o = origins.get(page);
  if (!o) {
    const box = await page.locator(canvas).boundingBox();
    o = { x: box!.x, y: box!.y };
    origins.set(page, o);
  }
  await page.mouse.click(o.x + x, o.y + y);
}

/** Palette-adds `type` by clicking its button (the block lands on grid slot n). */
async function paletteAdd(page: Page, type: string): Promise<void> {
  const box = await page.locator(`[data-testid="palette-${type}"]`).boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

/** Selects the block at its rect center and removes it (its edges drop too). */
async function deleteBlock(page: Page, x: number, y: number): Promise<void> {
  await clickPoint(page, x + 60, y + 24);
  await page.keyboard.press('Delete');
}

/** Removes the edge between two port centers (clicks the quarter point + Del). */
async function deleteEdge(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await clickPoint(page, from.x + (to.x - from.x) * 0.25, from.y + (to.y - from.y) * 0.25);
  await page.keyboard.press('Delete');
}

/** Wires out-port `from` to in-port `to` by port-center clicks. */
async function wire(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await clickPoint(page, from.x, from.y);
  await clickPoint(page, to.x, to.y);
}

/** Palette-adds `type` on the grid slot for the current block count n. */
function slot(n: number): { x: number; y: number } {
  return { x: 80 + (n % 6) * 150, y: 440 + Math.floor(n / 6) * 90 };
}

test.describe('A-track end-to-end', () => {
  test('A1 bounded-contexts: carve the shared kernel into three bounded contexts', async ({ page }) => {
    // ~50 editor actions on top of the two runs. Must be test.setTimeout — the
    // test() third-arg timeout is silently ignored by the pinned Playwright, so
    // the config's 90s used to cut this test off mid-fix.
    test.setTimeout(180_000);
    await openLevel(page, 'bounded-contexts');
    await run(page);
    await expect(page.locator('[data-testid="run-status"]')).toHaveText('completed', { timeout: 30_000 });
    // authored trap: every sticker lives in ONE shared kernel — minContexts 3 fails
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');

    // The fix (levels.md § A1): group the 20 stickers into Ordering / Payment /
    // Logistics and connect the contexts only via domain-events. Group
    // membership is DECLARATION order (data-model § 2), so the player clears
    // the shared kernel with its stickers and re-places them from the palette under
    // three bounded-context markers (the regrouping pinned by the engine golden
    // fix, packages/engine/test/atrack-replay.test.ts — [4, 4, 12]). Palette
    // markers carry the catalog default name, so the check counts the three
    // contexts by marker.
    await deleteBlock(page, 80, 60); // the shared kernel marker
    for (const y of [120, 320, 520, 720]) {
      for (const x of [280, 430, 580, 730, 880]) await deleteBlock(page, x, y); // the 20 stickers
    }
    let n = 2; // only src and snk remain: adds start on grid slot 2
    const ev: { x: number; y: number }[] = []; // sticker slots in placement order
    for (const group of [4, 4, 12]) {
      await paletteAdd(page, 'bounded-context');
      n += 1;
      for (let k = 0; k < group; k++) {
        const at = slot(n);
        await paletteAdd(page, 'domain-event');
        ev.push(at);
        n += 1;
      }
    }
    // the use case crosses both context boundaries through one published event
    // per context (≤ maxCrossCallsPerUseCase 2); the 23rd add lands on grid slot
    // (80, 800) — below the canvas — and stays unconnected
    await wire(page, out(80, 240), inp(ev[0].x, ev[0].y)); // src → Ordering
    await wire(page, out(ev[0].x, ev[0].y), inp(ev[4].x, ev[4].y)); // Ordering → Payment
    await wire(page, out(ev[4].x, ev[4].y), inp(ev[8].x, ev[8].y)); // Payment → Logistics
    await wire(page, out(ev[8].x, ev[8].y), inp(1030, 720)); // Logistics → Done

    await run(page);
    await expectWin(page);
    await expect(page.locator('[data-testid="objective-0"]')).toContainText('check: context-isolation');
  });

  test('A2 aggregates-invariants: route the bypass through the aggregate', async ({ page }) => {
    await openLevel(page, 'aggregates-invariants');
    await run(page);
    // authored trap: the legacy edits bypass the aggregate and lose updates
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');
    expect(await metricValue(page, 'invariant_violations')).toBeGreaterThan(0);

    // the fix (levels.md § A2): every edit goes through the aggregate boundary
    await deleteEdge(page, out(80, 380), inp(320, 380)); // e3 legacy → db
    await wire(page, out(80, 380), inp(320, 160)); // legacy → Order aggregate
    await run(page);
    await expectWin(page);
    await expect(page.locator('[data-testid="objective-0"]')).toContainText('invariant_violations');
    expect(await metricValue(page, 'invariant_violations')).toBe(0);
  });

  test('A3 ports-adapters: swap in InMemoryAdapter behind the same port', async ({ page }) => {
    await openLevel(page, 'ports-adapters');
    await run(page);
    // authored trap: the wiring calls outward — dependency-rule lists e1 (domain
    // → port) and e2 (port → adapter)
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');
    await expect(page.locator('[data-testid="check-violation-edge"]')).toHaveCount(2);

    // the swap (levels.md § A3): a different adapter behind the same OrdersRepo
    // port, domain blocks untouched; the outward call leaves with the old binding
    await deleteEdge(page, out(80, 200), inp(320, 200)); // e1 src → repo
    await deleteEdge(page, out(320, 200), inp(560, 200)); // e2 repo → pg
    const mem = slot(5); // the palette appends the adapter on grid slot 5: (830, 440)
    await paletteAdd(page, 'adapter');
    await wire(page, out(80, 200), inp(mem.x, mem.y)); // src → InMemoryAdapter
    await wire(page, out(mem.x, mem.y), inp(320, 200)); // InMemoryAdapter → OrdersRepo
    await wire(page, out(320, 200), inp(1040, 200)); // OrdersRepo → Done
    await run(page);
    await expectWin(page);
    await expect(page.locator('[data-testid="objective-0"]')).toContainText('check: dependency-rule');
    expect(await metricValue(page, 'invariant_violations')).toBe(0);
  });

  test('A4 dependency-rule: re-route the wrong edges inward/downward', async ({ page }) => {
    await openLevel(page, 'dependency-rule');
    await run(page);
    // authored trap: three deliberately wrong edges — e3 (svc → model, level 2
    // → 3), e7 (ord → dto, domain → port), e8 (dto → fw, port → adapter)
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');
    await expect(page.locator('[data-testid="check-violation-edge"]')).toHaveCount(3);

    // the fix (levels.md § A4): everything points inward/downward
    await deleteEdge(page, out(560, 120), inp(800, 120)); // e3 svc → model
    await deleteEdge(page, out(320, 340), inp(560, 340)); // e7 ord → dto
    await deleteEdge(page, out(560, 340), inp(800, 340)); // e8 dto → fw
    await deleteEdge(page, out(800, 340), inp(1520, 120)); // e9 fw → snk
    await wire(page, out(560, 120), inp(1040, 120)); // svc → api (downward)
    await wire(page, out(320, 340), inp(320, 120)); // ord → dom (inward)
    await wire(page, out(560, 340), inp(320, 120)); // dto → dom (inward)
    await wire(page, out(800, 340), inp(560, 340)); // fw → dto (adapter → port)
    await run(page);
    await expectWin(page);
    await expect(page.locator('[data-testid="objective-0"]')).toContainText('check: dependency-rule');
    await expect(page.locator('[data-testid="check-violation-edge"]')).toHaveCount(0);
  });

  test('A5 anti-corruption-layer: meet the other context through the published language', async ({ page }) => {
    await openLevel(page, 'anti-corruption-layer');
    await run(page);
    // authored trap: the ACL feeds the Payments aggregate directly —
    // context-isolation lists e5
    await expect(page.locator('[data-testid="objective-0"]')).toHaveAttribute('data-satisfied', 'false');
    await expect(page.locator('[data-testid="check-violation-edge"]')).toHaveCount(1);

    // the fix (levels.md § A5): the cross-context call goes through the
    // published-language domain-event
    await deleteEdge(page, out(1040, 120), inp(1280, 120)); // e5 acl → payment
    await wire(page, out(1040, 120), inp(1040, 340)); // acl → PaymentRequested
    await run(page);
    await expectWin(page);
    await expect(page.locator('[data-testid="objective-0"]')).toContainText('check: context-isolation');
    expect(await metricValue(page, 'invariant_violations')).toBe(0);
  });
});
