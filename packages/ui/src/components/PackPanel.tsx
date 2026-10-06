// Extension packs in the Library (data-model § 8) — import a pack from files
// (multi-select picker or drag-and-drop), readable findings when the import is
// rejected atomically (§ 8: nothing is registered), and the registered pack
// list with removal. The registry itself is rebuilt in ../packs (persistence in
// localStorage + re-registration on every page load).
import { useState } from 'react';
import type { PackDocument } from '@praxis/schema';
import { CONTENT } from '../content';
import { useStore } from '../store';

async function docsOf(list: FileList | null): Promise<PackDocument[]> {
  const docs: PackDocument[] = [];
  for (const file of Array.from(list ?? [])) docs.push({ name: file.name, text: await file.text() });
  return docs;
}

export function PackPanel() {
  const contentVersion = useStore((s) => s.contentVersion);
  const packNote = useStore((s) => s.packNote);
  const packFindings = useStore((s) => s.packFindings);
  const importPackFiles = useStore((s) => s.importPackFiles);
  const removePack = useStore((s) => s.removePack);
  const [dragOver, setDragOver] = useState(false);
  const packs = [...CONTENT.packs.values()].map((p) => p.metadata).sort((a, b) => a.id.localeCompare(b.id));
  return (
    <section className="card" data-testid="pack-panel" data-version={contentVersion}>
      <h2>Extension packs</h2>
      <p className="muted">
        Import a pack (pack.yaml + its presets, palettes, tracks, levels, profiles) — or drop the files here.
      </p>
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
          void docsOf(e.dataTransfer.files).then(importPackFiles);
        }}
      >
        <input
          data-testid="pack-file-input"
          type="file"
          multiple
          accept=".yaml,.yml,text/yaml"
          aria-label="Import ExtensionPack files"
          onChange={(e) => {
            void docsOf(e.target.files).then(importPackFiles);
            e.target.value = '';
          }}
        />
      </div>
      {packNote !== '' && (
        <p data-testid="pack-note" className="muted">
          {packNote}
        </p>
      )}
      {packFindings.length > 0 && (
        <ul data-testid="pack-findings" className="import-errors">
          {packFindings.map((f, i) => (
            <li key={i} data-testid="pack-finding" data-rule={f.rule} data-severity={f.severity}>
              <code>{f.path}</code> [{f.rule}] {f.message}
            </li>
          ))}
        </ul>
      )}
      {packs.length > 0 && (
        <ul className="editor-list">
          {packs.map((m) => (
            <li key={m.id} data-testid={`pack-${m.id}`}>
              <span>
                {m.title} <span className="muted">({m.id})</span>
              </span>
              <button data-testid={`remove-pack-${m.id}`} onClick={() => removePack(m.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
