// Glossary view (mc-21) — the Concept matrix (glossary.md § 2) as an
// interactive panel: one row per abstraction, one column per language. Data
// comes from content/profiles (the same loader the profile switcher uses).
// A term click opens the sandbox with the related palette blocks highlighted
// and the sandbox mode switched so those blocks are actually in the palette.
import { useState } from 'react';
import { CONTENT } from '../content';
import { useT } from '../i18n';
import { useStore } from '../store';
import { filterGlossaryRows, modeOfAbstraction } from '../profiles';

export function Glossary() {
  const t = useT();
  const [query, setQuery] = useState('');
  const openLibrary = useStore((s) => s.openLibrary);
  const openFromGlossary = useStore((s) => s.openFromGlossary);
  const rows = filterGlossaryRows(query);
  return (
    <div className="library glossary" data-testid="glossary-view">
      <div className="toolbar">
        <button data-testid="glossary-back" onClick={openLibrary}>
          {t('common.back')}
        </button>
        <h1>{t('glossary.title')}</h1>
      </div>
      <p className="muted">{t('glossary.intro')}</p>
      <input
        data-testid="glossary-search"
        type="search"
        placeholder={t('glossary.placeholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label={t('glossary.filter')}
      />
      <table className="glossary-table" data-testid="glossary-table">
        <thead>
          <tr>
            <th>{t('glossary.abstraction')}</th>
            {/* language names are language names in every locale */}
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
                        onClick={() =>
                          openFromGlossary(r.abstraction, () =>
                            // task 83 #2: dropping the saved sandbox parameter
                            // values is only ever done knowingly (setToggle precedent)
                            window.confirm(t('glossary.confirm', { mode: modeOfAbstraction(r.abstraction) })),
                          )
                        }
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
          {t('glossary.empty', { query })}
        </p>
      )}
    </div>
  );
}
