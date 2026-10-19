import { useStore } from './store';
import { formatMessage, useT } from './i18n';
import { FindingList } from './components/FindingList';
import { Library } from './components/Library';
import { Glossary } from './components/Glossary';
import { Workspace } from './components/Workspace';

export default function App() {
  const t = useT();
  const locale = useStore((s) => s.locale);
  const route = useStore((s) => s.route);
  // a share link that failed to decode (or a share refused as mid-edit) must
  // explain itself in the UI — the note is global because a dead `#s=…` link
  // lands here on any view. It is dismissible (close button) and the next
  // navigation auto-clears it (CLEAR_SHARE_NOTE in the store).
  const shareNote = useStore((s) => s.shareNote);
  const shareErrors = useStore((s) => s.shareErrors);
  const dismissShareNote = useStore((s) => s.dismissShareNote);
  return (
    <>
      {shareNote && (
        <div data-testid="share-error-note" className="error-note" role="alert">
          <button
            data-testid="share-error-dismiss"
            className="error-note-dismiss"
            aria-label={t('share.dismiss')}
            onClick={dismissShareNote}
          >
            ×
          </button>
          <p>{formatMessage(shareNote, locale)}</p>
          <FindingList testid="share-error-list" findings={shareErrors} />
        </div>
      )}
      {route.view === 'library' ? <Library /> : route.view === 'glossary' ? <Glossary /> : <Workspace />}
    </>
  );
}
