// Extension packs in the Library (data-model § 8) — import a pack from files
// (multi-select picker or drag-and-drop), readable findings when the import is
// rejected atomically (§ 8: nothing is registered), the registered pack list
// with removal, and the quarantine list (mc-51): a pack that fails its boot
// registration keeps its persisted files and is shown here with the reason —
// recovery is re-import (displaces the quarantine) or explicit removal.
// The registry itself is rebuilt in ../packs (persistence in
// localStorage + re-registration on every page load).
import { useMemo, useState } from 'react';
import type { Finding } from '@praxis/schema';
import { CONTENT } from '../content';
import { formatMessage, localizedTitle, useT } from '../i18n';
import { documentsOf, quarantinedPacks } from '../packs';
import { useStore } from '../store';

async function docsOf(list: FileList | null) {
  return documentsOf(Array.from(list ?? []));
}

export function PackPanel() {
  const t = useT();
  const locale = useStore((s) => s.locale);
  const contentVersion = useStore((s) => s.contentVersion);
  const packNote = useStore((s) => s.packNote);
  const packFindings = useStore((s) => s.packFindings);
  const importPackFiles = useStore((s) => s.importPackFiles);
  const removePack = useStore((s) => s.removePack);
  const [dragOver, setDragOver] = useState(false);
  const packs = [...CONTENT.packs.values()].map((p) => p.metadata).sort((a, b) => a.id.localeCompare(b.id));
  // mc-51: packs that failed their boot registration stay persisted and are
  // listed here with the reason — the recovery paths are re-import (displaces
  // the quarantine) and explicit removal. contentVersion re-reads the state
  // after import/remove rewrites it.
  const quarantined = useMemo(() => quarantinedPacks(), [contentVersion]);
  // task 83 #4: `pack-read` findings carry the raw read error (a corrupt
  // `.tgz`, a missing `DecompressionStream`, an unreadable file) — rendered
  // wrapped in the localized sentence; schema findings keep their untranslated
  // messages (they come from packages/schema).
  const findingText = (f: Finding): string =>
    f.rule === 'pack-read' ? t('packs.readError', { error: f.message }) : f.message;
  return (
    <section className="card" data-testid="pack-panel" data-version={contentVersion}>
      <h2>{t('packs.title')}</h2>
      <p className="muted">{t('packs.intro')}</p>
      <div
        className={`row${dragOver ? ' clickable' : ''}`}
        data-testid="pack-drop-zone"
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void docsOf(e.dataTransfer.files).then((res) => importPackFiles(res.docs, res.findings));
        }}
      >
        <input
          data-testid="pack-file-input"
          type="file"
          multiple
          accept=".yaml,.yml,.tgz,.tar.gz,.js,.mjs,text/yaml,application/gzip"
          aria-label={t('packs.importFiles')}
          onChange={(e) => {
            void docsOf(e.target.files).then((res) => importPackFiles(res.docs, res.findings));
            e.target.value = '';
          }}
        />
      </div>
      {packNote && (
        <p data-testid="pack-note" className="muted">
          {formatMessage(packNote, locale)}
        </p>
      )}
      {packFindings.length > 0 && (
        <ul data-testid="pack-findings" className="import-errors">
          {packFindings.map((f, i) => (
            <li key={i} data-testid="pack-finding" data-rule={f.rule} data-severity={f.severity}>
              <code>{f.path}</code> [{f.rule}] {findingText(f)}
            </li>
          ))}
        </ul>
      )}
      {quarantined.length > 0 && (
        <ul className="editor-list" data-testid="broken-packs">
          {quarantined.map((p) => (
            <li key={p.packId} data-testid={`broken-pack-${p.packId}`}>
              <span>
                <span data-testid={`broken-badge-${p.packId}`}>{t('packs.broken')}</span> {p.packId}{' '}
                <span className="muted">{t('packs.brokenNote')}</span>
              </span>
              <button data-testid={`remove-pack-${p.packId}`} onClick={() => removePack(p.packId)}>
                {t('common.remove')}
              </button>
              {(p.findings ?? []).length > 0 && (
                <ul className="import-errors">
                  {/* findings (path/rule/message) come from packages/schema — untranslated */}
                  {p.findings!.slice(0, 4).map((f, i) => (
                    <li key={i} data-rule={f.rule} data-severity={f.severity}>
                      <code>{f.path}</code> [{f.rule}] {findingText(f)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {packs.length > 0 && (
        <ul className="editor-list">
          {packs.map((m) => (
            <li key={m.id} data-testid={`pack-${m.id}`}>
              <span>
                {localizedTitle(m, locale)} <span className="muted">({m.id})</span>
              </span>
              <button data-testid={`remove-pack-${m.id}`} onClick={() => removePack(m.id)}>
                {t('common.remove')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
