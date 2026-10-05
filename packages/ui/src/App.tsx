import { useStore } from './store';
import { Library } from './components/Library';
import { Workspace } from './components/Workspace';

export default function App() {
  const route = useStore((s) => s.route);
  return route.view === 'library' ? <Library /> : <Workspace />;
}
