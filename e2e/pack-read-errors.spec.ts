// task 83 #4 — pack upload read failures used to die silently: the promise in
// PackPanel rejected (a corrupt `.tgz`, a runtime without DecompressionStream)
// and the console was the only witness. The failures now land in the findings
// panel with a localized sentence (finding rule `pack-read`), and the import
// stays atomic — nothing is registered.
import { expect, test, type Page } from '@playwright/test';

const GARBAGE_TGZ = {
  name: 'broken.tgz',
  mimeType: 'application/gzip',
  buffer: Buffer.from('this is definitely not a gzip tarball'),
};

/** Drop a file set on the Library drop zone (drag-and-drop path). */
async function dropFiles(page: Page, files: { name: string; text: string }[]): Promise<void> {
  await page.evaluate((docs) => {
    const dt = new DataTransfer();
    for (const d of docs) dt.items.add(new File([d.text], d.name, { type: 'application/gzip' }));
    document
      .querySelector('[data-testid="pack-drop-zone"]')!
      .dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files);
}

test('a corrupt .tgz lands in the findings panel with localized text', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('[data-testid="pack-file-input"]', [GARBAGE_TGZ]);

  // atomic rejection + a readable finding instead of console silence
  await expect(page.locator('[data-testid="pack-note"]')).toContainText('rejected');
  const finding = page.locator('[data-testid="pack-finding"]');
  await expect(finding).toHaveCount(1);
  await expect(finding).toHaveAttribute('data-rule', 'pack-read');
  await expect(finding).toContainText('could not read the pack file');

  // localized: the RU switch re-renders the same finding in Russian
  await page.selectOption('[data-testid="locale-switch"]', 'ru');
  await expect(finding).toContainText('не удалось прочитать файл пакета');
  await expect(finding).not.toContainText('could not read');
});

test('a missing DecompressionStream is reported, not swallowed (drop path)', async ({ page }) => {
  await page.addInitScript(() => {
    delete (globalThis as { DecompressionStream?: unknown }).DecompressionStream;
  });
  await page.goto('/');
  await dropFiles(page, [{ name: 'broken.tgz', text: 'still not a tarball' }]);

  await expect(page.locator('[data-testid="pack-note"]')).toContainText('rejected');
  const finding = page.locator('[data-testid="pack-finding"]');
  await expect(finding).toHaveCount(1);
  await expect(finding).toHaveAttribute('data-rule', 'pack-read');
  await expect(finding).toContainText('could not read the pack file');
  // the underlying cause stays visible for debugging
  await expect(finding).toContainText('DecompressionStream');
});
