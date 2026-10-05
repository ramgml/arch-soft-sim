// Share & import — architecture § 6 (shareable URL = scenario snapshot + params
// + seed, no backend) and YAML import with strict schema validation: every
// finding is listed, and a rejected document leaves the scene untouched.
import { useState } from 'react';
import { encodeShare } from '@praxis/schema';
import type { Finding } from '@praxis/schema';
import { useStore } from '../store';
import { shareUrl } from '../shareRoute';

export function SharePanel() {
  const sharePayload = useStore((s) => s.sharePayload);
  const importScenario = useStore((s) => s.importScenario);
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<Finding[]>([]);

  const share = async () => {
    const payload = sharePayload();
    if (!payload) return;
    const url = shareUrl(await encodeShare(payload));
    setLink(url);
    try {
      await navigator.clipboard.writeText(url);
      setNote('link copied to clipboard');
    } catch {
      setNote('clipboard unavailable — copy the link below');
    }
  };

  const runImport = (source: string) => {
    const res = importScenario(source);
    setErrors(res.errors);
    if (res.ok) {
      setText('');
      setNote('scenario imported');
    } else {
      setNote('import rejected — see the findings below');
    }
  };

  return (
    <section data-testid="share-panel" className="editor">
      <h2>Share &amp; import</h2>
      <div className="row">
        <button data-testid="share-btn" onClick={share}>
          Share
        </button>
      </div>
      {link !== '' && (
        <input data-testid="share-link" readOnly value={link} aria-label="Share link" onFocus={(e) => e.target.select()} />
      )}
      <h3>Import YAML</h3>
      <textarea
        data-testid="import-text"
        rows={4}
        placeholder="paste a praxis/v1 scenario YAML here"
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Scenario YAML"
      />
      <div className="row">
        <input
          data-testid="import-file"
          type="file"
          accept=".yaml,.yml,text/yaml"
          aria-label="Import YAML file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            void file.text().then((source) => {
              setText(source);
              runImport(source);
            });
            e.target.value = '';
          }}
        />
        <button data-testid="import-btn" onClick={() => runImport(text)}>
          Import
        </button>
      </div>
      {note !== '' && (
        <p data-testid="share-note" className="muted">
          {note}
        </p>
      )}
      {errors.length > 0 && (
        <ul data-testid="import-errors" className="import-errors">
          {errors.map((f, i) => (
            <li key={i} data-rule={f.rule}>
              <code>{f.path}</code> [{f.rule}] {f.message}
              {f.line !== undefined ? ` (line ${f.line}, col ${f.col ?? 1})` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
