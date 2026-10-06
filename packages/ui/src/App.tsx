import { useStore } from './store';
import { Library } from './components/Library';
import { Glossary } from './components/Glossary';
import { Workspace } from './components/Workspace';

export default function App() {
  const route = useStore((s) => s.route);
  // a share link that failed to decode must explain itself in the UI — the
  // note is global because a dead `#s=…` link lands here on any view
  const shareNote = useStore((s) => s.shareNote);
  return (
    <>
      {shareNote !== '' && (
        <p data-testid="share-error-note" className="muted">
          {shareNote}
        </p>
      )}
      {route.view === 'library' ? <Library /> : route.view === 'glossary' ? <Glossary /> : <Workspace />}
    </>
  );
}
