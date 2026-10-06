// Share & import — architecture § 6 (shareable URL = scenario snapshot + params
// + seed, no backend) and YAML import with strict schema validation: every
// finding is listed, and a rejected document leaves the scene untouched.
import { useState } from 'react';
import { encodeShare } from '@praxis/schema';
import type { Finding } from '@praxis/schema';
import { formatMessage, useT } from '../i18n';
import type { Message } from '../i18n';
import { useStore } from '../store';
import { shareUrl } from '../shareRoute';

export function SharePanel() {
  const t = useT();
  const locale = useStore((s) => s.locale);
  const sharePayload = useStore((s) => s.sharePayload);
  const importScenario = useStore((s) => s.importScenario);
  const [link, setLink] = useState('');
  const [note, setNote] = useState<Message | null>(null);
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<Finding[]>([]);

  const share = async () => {
    const payload = sharePayload();
    if (!payload) return;
    const url = shareUrl(await encodeShare(payload));
    setLink(url);
    try {
      await navigator.clipboard.writeText(url);
      setNote({ key: 'share.copied' });
    } catch {
      setNote({ key: 'share.noClipboard' });
    }
  };

  const runImport = (source: string) => {
    const res = importScenario(source);
    setErrors(res.errors);
    if (res.ok) {
      setText('');
      setNote({ key: 'share.imported' });
    } else {
      setNote({ key: 'share.importRejected' });
    }
  };

  return (
    <section data-testid="share-panel" className="editor">
      <h2>{t('share.title')}</h2>
      <div className="row">
        <button data-testid="share-btn" onClick={share}>
          {t('share.share')}
        </button>
      </div>
      {link !== '' && (
        <input data-testid="share-link" readOnly value={link} aria-label={t('share.link')} onFocus={(e) => e.target.select()} />
      )}
      <h3>{t('share.importYaml')}</h3>
      <textarea
        data-testid="import-text"
        rows={4}
        placeholder={t('share.placeholder')}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={t('share.yaml')}
      />
      <div className="row">
        <input
          data-testid="import-file"
          type="file"
          accept=".yaml,.yml,text/yaml"
          aria-label={t('share.file')}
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
          {t('share.import')}
        </button>
      </div>
      {note && (
        <p data-testid="share-note" className="muted">
          {formatMessage(note, locale)}
        </p>
      )}
      {errors.length > 0 && (
        <ul data-testid="import-errors" className="import-errors">
          {/* findings (path/rule/message) come from packages/schema — untranslated */}
          {errors.map((f, i) => (
            <li key={i} data-rule={f.rule}>
              <code>{f.path}</code> [{f.rule}] {f.message}
              {f.line !== undefined ? t('share.findingLine', { line: f.line, col: f.col ?? 1 }) : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
