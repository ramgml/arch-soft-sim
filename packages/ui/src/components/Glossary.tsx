// Glossary view (mc-21) — the Concept matrix (glossary.md § 2) as an
// interactive panel: one row per abstraction, one column per language. Data
// comes from content/profiles (the same loader the profile switcher uses).
// A term click opens the sandbox with the related palette blocks highlighted
// and the sandbox mode switched so those blocks are actually in the palette.
import { useState } from 'react';
import { CONTENT } from '../content';
import { useStore } from '../store';
import { filterGlossaryRows } from '../profiles';

export function Glossary() {
  const [query, setQuery] = useState('');
  const openLibrary = useStore((s) => s.openLibrary);
  const openFromGlossary = useStore((s) => s.openFromGlossary);
  const rows = filterGlossaryRows(query);
  return (
    <div className="library glossary" data-testid="glossary-view">
      <div className="toolbar">
        <button data-testid="glossary-back" onClick={openLibrary}>
          ← Library
        </button>
        <h1>Glossary — 4 languages</h1>
      </div>
      <p className="muted">
        One row per abstraction, one column per language (glossary § 2 matrix, served from
        content/profiles). Click a term to open the related blocks in the sandbox palette.
      </p>
      <input
        data-testid="glossary-search"
        type="search"
        placeholder="Filter: goroutine, asyncio, мьютекс, aggregate…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Filter glossary"
      />
      <table className="glossary-table" data-testid="glossary-table">
        <thead>
          <tr>
            <th>abstraction</th>
            <th>Go</th>
            <th>Java</th>
            <th>Python</th>
            <th>Rust</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.abstraction} data-testid={`glossary-row-${r.abstraction}`}>
              <th scope="row">
                <code>{r.abstraction}</code>
                {r.ru && <span className="muted ru-name">{r.ru}</span>}
              </th>
              {r.cells.map((c) => {
                const profile = CONTENT.profiles.get(`profiles/${c.lang}.yaml`);
                const known = !!profile?.terms[r.abstraction];
                return (
                  <td key={c.lang}>
                    {known ? (
                      <button
                        data-testid={`glossary-cell-${r.abstraction}-${c.lang}`}
                        title={c.hint}
                        onClick={() => openFromGlossary(r.abstraction)}
                      >
                        {c.term}
                      </button>
                    ) : (
                      <span className="muted">{c.term || '—'}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && (
        <p className="muted" data-testid="glossary-empty">
          Nothing matches “{query}”.
        </p>
      )}
    </div>
  );
}
