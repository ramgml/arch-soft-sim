// P4 DoD — UI import of an ExtensionPack from files (data-model § 8): user
// packs and levels arrive as uploads in the Library (multi-select file picker
// or drag-and-drop), register atomically — a broken YAML, an unknown block
// type or an id conflict shows readable findings and registers nothing — and
// installed packs persist across reloads (localStorage, the praxis.sandbox.v1
// precedent). Removal persists too.
//
// The import payload is the REAL agent-lab pack (task 30, content/packs/agent-lab),
// uploaded as flat files like a user's file-picker selection; the Library
// classifier routes each document to its § 1 pack slot by `kind`, and the
// `provides.visualizers` UI ESM chunk (engine § 9) rides along as a code file.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const PACK_DIR = join(process.cwd(), 'content/packs/agent-lab');
const TRACK = 'track-agent-lab/agents-track';
const LEVEL = 'level-agent-lab/agent-basics';

type Upload = { name: string; mimeType: string; buffer: Buffer };

/** The real agent-lab pack as flat uploads (pack.yaml + presets/palettes/tracks/levels/profiles + the visualizer chunk). */
function agentLabFiles(): Upload[] {
  const out: Upload[] = [];
  for (const entry of readdirSync(PACK_DIR, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.(?:ya?ml|m?js)$/.test(entry.name)) continue;
    out.push({ name: entry.name, mimeType: 'text/yaml', buffer: readFileSync(join(entry.parentPath, entry.name)) });
  }
  return out;
}

const upload = (name: string, text: string): Upload => ({ name, mimeType: 'text/yaml', buffer: Buffer.from(text) });

/** A minimal valid pack manifest + palette + track + level, with patchable level block type. */
const testPack = (id: string, levelBlockType: string): Upload[] => [
  upload('pack.yaml', `apiVersion: praxis/v1
kind: ExtensionPack
metadata:
  id: ${id}
  title: "Test pack ${id}"
  version: 1
  requiresEngine: ">=1"
  requiresPack: []
provides:
  palettes: [palettes/palette.yaml]
  tracks: [tracks/track.yaml]
  levels: [levels/level.yaml]
`),
  upload('palette.yaml', `apiVersion: praxis/v1
kind: Palette
metadata:
  id: palette
  title: "Test palette"
  version: 1
  requiresEngine: ">=1"
blocks: [source, sink]
`),
  upload('track.yaml', `apiVersion: praxis/v1
kind: Track
metadata:
  id: ${id}/track
  title: "Test track"
  version: 1
  requiresEngine: ">=1"
palettes: [${id}/palette]
modes: [concurrency]
levels: [${id}/level]
metrics: []
terms: []
visualizers: []
`),
  upload('level.yaml', `apiVersion: praxis/v1
kind: Level
metadata:
  id: level
  track: ${id}/track
  title: "Test level"
  mode: concurrency
  difficulty: 1
  version: 1
blocks:
  - { id: src, type: ${levelBlockType}, x: 80, y: 160 }
  - { id: out, type: sink, x: 320, y: 160 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: out, port: in } }
objective:
  - { kind: metric, metric: { metric: completed_tasks, comparator: ">=", threshold: 1 } }
until: 1000000
`),
];

const trackIds = (page: Page): Promise<(string | null)[]> =>
  page.$$eval('[data-testid^="track-"]', (els) => els.map((e) => e.getAttribute('data-testid')));

/** Drop a file set on the Library drop zone (drag-and-drop path). */
async function dropFiles(page: Page, files: Upload[]): Promise<void> {
  await page.evaluate((docs) => {
    const dt = new DataTransfer();
    for (const d of docs) dt.items.add(new File([d.text], d.name, { type: 'text/yaml' }));
    document
      .querySelector('[data-testid="pack-drop-zone"]')!
      .dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files.map((f) => ({ name: f.name, text: f.buffer.toString('utf8') })));
}

test.describe('ExtensionPack import from files (§ 8)', () => {
  test('import agent-lab → its track in the Library → reload → still there', async ({ page }) => {
    await page.goto('/');
    // the demo pack ships bundled (task 30); the user-pack path below removes
    // it and installs it from uploaded files instead
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toBeVisible();
    await page.click('[data-testid="remove-pack-agent-lab"]');
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toHaveCount(0);

    await page.setInputFiles('[data-testid="pack-file-input"]', agentLabFiles());
    await expect(page.locator('[data-testid="pack-note"]')).toContainText('installed');
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toBeVisible();
    await expect(page.locator(`[data-testid="${LEVEL}"]`)).toBeVisible();

    await page.reload();
    await expect(page.locator('[data-testid="pack-note"]')).toHaveCount(0);
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toBeVisible();
    await expect(page.locator(`[data-testid="${LEVEL}"]`)).toBeVisible();
    // the re-registered pack plays like any other level
    await page.click(`[data-testid="${LEVEL}"]`);
    await expect(page.locator('[data-testid="canvas"]')).toBeVisible();
  });

  test('drag-and-drop import registers the pack too', async ({ page }) => {
    await page.goto('/');
    await page.click('[data-testid="remove-pack-agent-lab"]');
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toHaveCount(0);

    await dropFiles(page, agentLabFiles());
    await expect(page.locator('[data-testid="pack-note"]')).toContainText('installed');
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toBeVisible();
    await expect(page.locator(`[data-testid="pack-agent-lab"]`)).toBeVisible();
  });

  test('a broken YAML file rejects the import — nothing is registered', async ({ page }) => {
    await page.goto('/');
    const before = await trackIds(page);
    await page.setInputFiles('[data-testid="pack-file-input"]', [
      ...testPack('broken-pack', 'source'),
      upload('broken.yaml', 'kind: [Level'),
    ]);
    await expect(page.locator('[data-testid="pack-note"]')).toContainText('rejected');
    await expect(page.locator('[data-testid="pack-findings"] [data-rule="yaml"]').first()).toBeVisible();
    expect(await trackIds(page)).toEqual(before);
    await expect(page.locator('[data-testid="pack-broken-pack"]')).toHaveCount(0);
  });

  test('an unknown block type rejects the import — nothing is registered', async ({ page }) => {
    await page.goto('/');
    const before = await trackIds(page);
    await page.setInputFiles('[data-testid="pack-file-input"]', testPack('type-mistake', 'no-such-type'));
    await expect(page.locator('[data-testid="pack-note"]')).toContainText('rejected');
    await expect(page.locator('[data-testid="pack-findings"] [data-rule="block-type-allowed"]').first()).toBeVisible();
    expect(await trackIds(page)).toEqual(before);
    await expect(page.locator('[data-testid="pack-type-mistake"]')).toHaveCount(0);
  });

  test('an id conflict rejects the import — loaded content wins (§ 8)', async ({ page }) => {
    await page.goto('/');
    const before = await trackIds(page);
    // agent-lab is already loaded (bundled) — the same pack cannot displace it
    await page.setInputFiles('[data-testid="pack-file-input"]', agentLabFiles());
    await expect(page.locator('[data-testid="pack-note"]')).toContainText('rejected');
    await expect(page.locator('[data-testid="pack-findings"] [data-rule="id-uniqueness"]').first()).toBeVisible();
    expect(await trackIds(page)).toEqual(before);
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toBeVisible();
  });

  test('removing a pack persists across reloads', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toBeVisible();
    await page.click('[data-testid="remove-pack-agent-lab"]');
    await expect(page.locator('[data-testid="pack-note"]')).toContainText('removed');
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toHaveCount(0);
    await expect(page.locator('[data-testid="pack-agent-lab"]')).toHaveCount(0);

    await page.reload();
    await expect(page.locator(`[data-testid="${TRACK}"]`)).toHaveCount(0);
    await expect(page.locator('[data-testid="pack-agent-lab"]')).toHaveCount(0);
  });
});
