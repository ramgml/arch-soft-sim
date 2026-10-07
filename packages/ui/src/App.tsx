import { useStore } from './store';
import { useT } from './i18n';
import { Library } from './components/Library';
import { Glossary } from './components/Glossary';
import { Workspace } from './components/Workspace';

export default function App() {
  const route = useStore((s) => s.route);
  // a share link that failed to decode must explain itself in the UI — the
  // note is global because a dead `#s=…` link lands here on any view
  const shareNote = useStore((s) => s.shareNote);
  // multi-tab sandbox guard (store.ts): a competing tab autosaves over the
  // shared sandbox slot — global note like shareNote, dismissible
  const sandboxConflict = useStore((s) => s.sandboxConflict);
  const dismissSandboxConflict = useStore((s) => s.dismissSandboxConflict);
  const t = useT();
  return (
    <>
      {shareNote !== '' && (
        <p data-testid="share-error-note" className="muted">
          {shareNote}
        </p>
      )}
      {sandboxConflict && (
        <p data-testid="sandbox-conflict" className="muted">
          {t('sandbox.conflict')}{' '}
          <button data-testid="sandbox-conflict-dismiss" onClick={dismissSandboxConflict}>
            {t('sandbox.conflictDismiss')}
          </button>
        </p>
      )}
      {route.view === 'library' ? <Library /> : route.view === 'glossary' ? <Glossary /> : <Workspace />}
    </>
  );
}
