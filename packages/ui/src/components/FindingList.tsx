// Validation findings rendered as the readable list shared by the share/import
// panel and the app-wide share-error note: path + rule + message (+ YAML line).
// The finding values themselves are load-bearing contract data (i18n.ts scope —
// rule codes, paths and schema messages): they pass through untranslated, only
// the surrounding chrome is localized.
import type { Finding } from '@praxis/schema';
import { useT } from '../i18n';

export function FindingList({ testid, findings }: { testid: string; findings: Finding[] }) {
  const t = useT();
  if (findings.length === 0) return null;
  return (
    <ul data-testid={testid} className="import-errors">
      {findings.map((f, i) => (
        <li key={i} data-rule={f.rule}>
          <code>{f.path}</code> [{f.rule}] {f.message}
          {f.line !== undefined ? t('share.findingLine', { line: f.line, col: f.col ?? 1 }) : ''}
        </li>
      ))}
    </ul>
  );
}
